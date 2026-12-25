#include "recorder.hpp"
#include "cJSON.h"
#include "esp_attr.h"
#include "esp_heap_caps.h"
#include "esp_littlefs.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/idf_additions.h"
#include "freertos/message_buffer.h"
#include "freertos/task.h"
#include "hub.hpp"
#include "mbedtls/base64.h"
#include "microphone.hpp"
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <dirent.h>
#include <mutex>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

using fredo::Ui;
using End = Ui::Recorder::End;
static const char *TAG = "recorder";
constexpr const char *disk = "/data", *folder = "/data/meetings", *appsFile = "/data/apps.json",
                      *copyFile = "/data/memory.txt";
// 16 kbps in packets of 60 ms, each with its length in two bytes, and what the disk adds.
constexpr size_t bytesPerSecond = 2050;
constexpr size_t spare = 512 * 1024; // for everything else that lives there
constexpr int emptyBattery = 3;      // %
constexpr int64_t second = 1000000;

static TaskHandle_t task;
static MessageBufferHandle_t pieces; // 20 s of it, if the disk is busy
static std::mutex lock;              // guards what follows
static Ui::Recorder now_;
static bool wanted, over, broken; // the person's wish; the microphone finished; by itself
static End why = End::Saved;
static Ui::Battery charge;
static std::string newApps; // not on the disk yet
static std::string asked;   // the last thing the computer said about its copy
static struct { std::string name; size_t have = 0; bool kept = false, news = false; } answer;

// Only the microphone's task.
static uint8_t block[2048];
static size_t filled;

static void wake() { if (task) xTaskNotifyGive(task); }

static void flush() {
    if (filled && !xMessageBufferSend(pieces, block, filled, 0)) ESP_LOGW(TAG, "the disk is too slow: some is lost");
    filled = 0;
    wake();
}
void recorder::hear(const void *packet, size_t bytes) {
    if (bytes + 2 > sizeof block) return;
    if (filled + bytes + 2 > sizeof block) flush();
    block[filled++] = uint8_t(bytes);
    block[filled++] = uint8_t(bytes >> 8);
    std::memcpy(block + filled, packet, bytes);
    filled += bytes;
}
void recorder::ended(bool failed) {
    flush();
    {
        std::lock_guard guard(lock);
        over = true;
        broken = failed;
    }
    wake();
}

static int count(std::string *first = nullptr) {
    int all = 0;
    if (DIR *dir = opendir(folder)) {
        while (const auto *entry = readdir(dir)) {
            const std::string name = entry->d_name;
            if (name.size() <= 5 || name.compare(name.size() - 5, 5, ".opus")) continue;
            if (first && !all) *first = name.substr(0, name.size() - 5);
            ++all;
        }
        closedir(dir);
    }
    return all;
}
// Goes over the whole disk: not while it records.
static size_t left() {
    size_t total = 0, used = 0;
    if (esp_littlefs_info("storage", &total, &used) != ESP_OK) return 0;
    return total > used + spare ? total - used - spare : 0;
}

// All of it or nothing: until it is complete, the one before stays.
static bool replace(const char *path, const std::string &text) {
    const std::string part = std::string(path) + ".new";
    FILE *file = fopen(part.c_str(), "wb");
    bool good = file && fwrite(text.data(), 1, text.size(), file) == text.size();
    if (file) good = !fclose(file) && good;
    return good && !rename(part.c_str(), path);
}
static std::string read(const char *path) {
    std::string text;
    if (FILE *file = fopen(path, "rb")) {
        char piece[512];
        while (const size_t got = fread(piece, 1, sizeof piece, file)) text.append(piece, got);
        fclose(file);
    }
    return text;
}

static void saveApps() {
    std::string text;
    {
        std::lock_guard guard(lock);
        text.swap(newApps);
    }
    if (text.empty()) return;
    if (!replace(appsFile, text)) ESP_LOGW(TAG, "apps not saved");
}

// Its tag in the first line, then the copy. It says which one it has, so the computer knows
// if this one was kept.
static void carryCopy() {
    std::string message;
    {
        std::lock_guard guard(lock);
        message.swap(asked);
    }
    if (message.empty()) return;
    cJSON *json = cJSON_Parse(message.c_str());
    std::string().swap(message);
    const char *tag = cJSON_GetStringValue(cJSON_GetObjectItem(json, "tag"));
    const char *data = cJSON_GetStringValue(cJSON_GetObjectItem(json, "data"));
    const bool give = cJSON_IsTrue(cJSON_GetObjectItem(json, "give"));
    if (tag && data) {
        const bool good = replace(copyFile, std::string(tag) + '\n' + data);
        ESP_LOGI(TAG, "copy %s: %u KB%s", tag, unsigned(std::strlen(data) / 1024), good ? "" : ", not saved");
    }
    cJSON_Delete(json);
    const std::string kept = read(copyFile);
    const size_t line = kept.find('\n');
    const bool some = line != std::string::npos;
    std::string reply = R"({"type":"backup","tag":")" + (some ? kept.substr(0, line) : "") + '"';
    if (give && some) reply.append(R"(,"data":")").append(kept, line + 1).append("\"");
    hub::send(reply + '}');
}
void recorder::carry(std::string &&message) {
    {
        std::lock_guard guard(lock);
        asked = std::move(message);
    }
    wake();
}
void recorder::keepApps(const std::string &text) {
    {
        std::lock_guard guard(lock);
        newApps = text;
    }
    wake();
}
std::string recorder::apps() {
    return read(appsFile);
}

// One recording, from the first packet to the last.
static void keep() {
    const std::time_t began = std::time(nullptr);
    char name[64];
    snprintf(name, sizeof name, "%s/%lld-%08x", folder, began > 1700000000 ? (long long)began : 0LL, unsigned(esp_random()));
    const std::string audio = std::string(name) + ".opus", notes = std::string(name) + ".txt";
    const size_t room = left();
    FILE *file = fopen(audio.c_str(), "wb");
    if (!file) {
        ESP_LOGE(TAG, "no file");
        closeMicrophone(true);
    }
    EXT_RAM_BSS_ATTR static uint8_t piece[sizeof block];
    size_t written = 0;
    bool failed = !file;
    const int64_t start = esp_timer_get_time();
    int64_t saved = start, noted = 0;
    auto note = [&](int64_t at) {
        Ui::Battery level;
        {
            std::lock_guard guard(lock);
            level = charge;
        }
        // Seconds, percent and whether it was on the cable.
        if (FILE *log = fopen(notes.c_str(), "a")) {
            fprintf(log, "%lld %d %d\n", (long long)((at - start) / second), level.level, level.plugged);
            fclose(log);
        }
        noted = at;
    };
    note(start);
    auto stop = [&](End end) {
        std::lock_guard guard(lock);
        if (!wanted) return;
        wanted = false;
        why = end;
        closeMicrophone(true);
    };
    for (;;) {
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(500));
        while (const size_t got = xMessageBufferReceive(pieces, piece, sizeof piece, 0)) {
            if (failed) continue;
            if (fwrite(piece, 1, got, file) != got) {
                ESP_LOGE(TAG, "the disk does not take more");
                failed = true;
                stop(End::Failed);
            }
            written += got;
        }
        saveApps();
        const int64_t at = esp_timer_get_time();
        // What is synced survives a power cut.
        if (!failed && at - saved > 5 * second) {
            fflush(file);
            fsync(fileno(file));
            saved = at;
        }
        if (at - noted > 300 * second) note(at);
        const int seconds = written < room ? int((room - written) / bytesPerSecond) : 0;
        if (!seconds) stop(End::Full);
        bool low;
        {
            std::lock_guard guard(lock);
            now_.room = seconds;
            low = charge.level >= 0 && !charge.plugged && charge.level <= emptyBattery;
            if (over && xMessageBufferIsEmpty(pieces)) break;
        }
        if (low) stop(End::Battery);
    }
    note(esp_timer_get_time());
    if (file) failed = fclose(file) || failed;
    if (!written) {
        unlink(audio.c_str());
        unlink(notes.c_str());
        failed = true;
    }
    const size_t after = left();
    const int waiting = count();
    std::lock_guard guard(lock);
    ESP_LOGI(TAG, "%u KB in %d s, %u KB left%s", unsigned(written / 1024), int((esp_timer_get_time() - start) / second),
             unsigned(after / 1024), failed || broken ? ", cut short" : "");
    wanted = false;
    now_ = {false, int(after / bytesPerSecond), waiting, failed || broken ? End::Failed : why};
}

// Gives one to the computer, a piece at a time, and deletes it once it is safe there. False:
// the link broke, or someone wants to record. It goes on later from where it was.
static bool give(const std::string &name) {
    constexpr size_t pieceSize = 3000, ahead = 2 * pieceSize;
    const std::string path = std::string(folder) + "/" + name, audio = path + ".opus", notes = path + ".txt";
    struct stat about;
    if (stat(audio.c_str(), &about) || !about.st_size) { // cut off before its first sound
        unlink(audio.c_str());
        unlink(notes.c_str());
        return true;
    }
    const size_t bytes = about.st_size;
    std::string message = "{\"type\":\"recording\",\"name\":\"" + name + "\",\"at\":" + std::to_string(atoll(name.c_str())) +
                          ",\"bytes\":" + std::to_string(bytes) + ",\"battery\":\"";
    if (FILE *log = fopen(notes.c_str(), "r")) {
        for (int c, n = 0; (c = fgetc(log)) != EOF && n < 8000; ++n) c == '\n' ? message += "\\n" : message += char(c);
        fclose(log);
    }
    auto listen = [&](size_t &have, bool &kept) {
        for (int i = 0; i < 100; ++i) {
            saveApps();
            {
                std::lock_guard guard(lock);
                if (now_.on) return false;
                if (answer.news && answer.name == name) {
                    answer.news = false;
                    have = answer.have;
                    kept = answer.kept;
                    return true;
                }
            }
            if (!hub::linked()) return false;
            ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(100));
        }
        return false;
    };
    {
        std::lock_guard guard(lock);
        answer = {};
    }
    hub::send(message + "\"}");
    size_t have = 0;
    bool kept = false;
    if (!listen(have, kept)) return false;
    FILE *file = kept ? nullptr : fopen(audio.c_str(), "rb");
    if (!kept && !file) return false;
    const int64_t start = esp_timer_get_time();
    const size_t before = have;
    bool good = true;
    auto tell = [&] {
        std::lock_guard guard(lock);
        now_.sent = int(uint64_t(std::min(have, bytes)) * 100 / bytes);
    };
    tell();
    for (size_t sent = have; good && !kept;) {
        while (sent < bytes && sent < have + ahead) {
            EXT_RAM_BSS_ATTR static uint8_t sound[pieceSize];
            EXT_RAM_BSS_ATTR static unsigned char text[pieceSize * 4 / 3 + 8];
            size_t length = 0;
            fseek(file, long(sent), SEEK_SET);
            const size_t got = fread(sound, 1, std::min(pieceSize, bytes - sent), file);
            if (!got || mbedtls_base64_encode(text, sizeof text, &length, sound, got)) break;
            hub::send("{\"type\":\"piece\",\"name\":\"" + name + "\",\"from\":" + std::to_string(sent) + ",\"data\":\"" +
                      std::string(reinterpret_cast<char *>(text), length) + "\"}");
            sent += got;
        }
        const size_t last = have;
        good = listen(have, kept);
        tell();
        if (have < last) sent = have; // it lost some
    }
    if (file) fclose(file);
    if (!kept) return false;
    unlink(audio.c_str());
    unlink(notes.c_str());
    ESP_LOGI(TAG, "the computer has %s: %u KB in %.1f s", name.c_str(), unsigned((bytes - before) / 1024), (esp_timer_get_time() - start) / 1e6);
    return true;
}
// Every one. False: later.
static bool giveAll() {
    std::string name;
    while (count(&name)) {
        if (!give(name)) {
            std::lock_guard guard(lock);
            now_.sent = -1;
            return false;
        }
        const size_t room = left();
        const int waiting = count();
        std::lock_guard guard(lock);
        now_.waiting = waiting;
        now_.sent = -1;
        if (!now_.on) now_.room = int(room / bytesPerSecond);
    }
    return true;
}
void recorder::told(const std::string &message) {
    cJSON *json = cJSON_Parse(message.c_str());
    const char *name = cJSON_GetStringValue(cJSON_GetObjectItem(json, "name"));
    const cJSON *have = cJSON_GetObjectItem(json, "have");
    if (name && cJSON_IsNumber(have) && have->valuedouble >= 0) {
        std::lock_guard guard(lock);
        answer = {name, size_t(have->valuedouble), bool(cJSON_IsTrue(cJSON_GetObjectItem(json, "kept"))), true};
    }
    cJSON_Delete(json);
    wake();
}

static bool open() {
    esp_vfs_littlefs_conf_t config = {};
    config.base_path = disk;
    config.partition_label = "storage";
    config.format_if_mount_failed = true; // the first time
    if (const auto err = esp_vfs_littlefs_register(&config); err != ESP_OK) {
        ESP_LOGE(TAG, "no disk: %s", esp_err_to_name(err));
        return false;
    }
    mkdir(folder, 0777);
    return true;
}

static void run(void *) {
    {
        const size_t room = left();
        const int waiting = count();
        ESP_LOGI(TAG, "%u KB free, %d recordings", unsigned(room / 1024), waiting);
        std::lock_guard guard(lock);
        now_.room = int(room / bytesPerSecond);
        now_.waiting = waiting;
    }
    for (int64_t next = 0;;) {
        saveApps();
        carryCopy();
        bool go, waiting;
        {
            std::lock_guard guard(lock);
            go = now_.on;
            waiting = now_.waiting;
        }
        if (go) {
            keep();
            next = 0;
        } else if (waiting && hub::linked() && esp_timer_get_time() >= next) {
            if (!giveAll()) next = esp_timer_get_time() + 30 * second;
        } else ulTaskNotifyTake(pdTRUE, waiting ? pdMS_TO_TICKS(3000) : portMAX_DELAY);
    }
}

void recorder::start() {
    if (!open()) return;
    pieces = xMessageBufferCreateWithCaps(48 * 1024, MALLOC_CAP_SPIRAM);
    assert(pieces);
    const auto made = xTaskCreatePinnedToCore(run, "recorder", 6 * 1024, nullptr, 3, &task, 0);
    assert(made == pdPASS);
}
Ui::Recorder recorder::state() {
    std::lock_guard guard(lock);
    return now_;
}
void recorder::record(bool on) {
    std::lock_guard guard(lock);
    if (on == wanted || on == now_.on || (on && now_.room < Ui::leastRoom)) return;
    wanted = on;
    if (!on) return closeMicrophone(true);
    over = broken = false;
    why = End::Saved;
    now_.on = true;
    now_.end = End::None;
    openMicrophone(true);
    wake();
}
void recorder::close() {
    record(false);
    for (int i = 0; i < 60 && state().on; ++i) vTaskDelay(pdMS_TO_TICKS(50));
}
void recorder::battery(const Ui::Battery &now) {
    std::lock_guard guard(lock);
    charge = now;
}
