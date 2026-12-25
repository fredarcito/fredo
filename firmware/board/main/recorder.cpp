#include "recorder.hpp"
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
constexpr const char *disk = "/data", *folder = "/data/meetings";
// 16 kbps in packets of 60 ms, each with its length in two bytes, and what the disk adds.
constexpr size_t bytesPerSecond = 2050;
constexpr size_t spare = 256 * 1024; // for everything else that lives there
constexpr int emptyBattery = 3;      // %
constexpr int64_t second = 1000000;

static TaskHandle_t task;
static MessageBufferHandle_t pieces; // 20 s of it, if the disk is busy
static std::mutex lock;              // guards what follows
static Ui::Recorder now_;
static bool wanted, over, broken; // the person's wish; the microphone finished; by itself
static End why = End::Saved;
static Ui::Battery charge;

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

static int count() {
    int all = 0;
    if (DIR *dir = opendir(folder)) {
        while (const auto *entry = readdir(dir)) {
            const size_t n = std::strlen(entry->d_name);
            all += n > 5 && !std::strcmp(entry->d_name + n - 5, ".opus");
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

static void run(void *) {
    esp_vfs_littlefs_conf_t config = {};
    config.base_path = disk;
    config.partition_label = "storage";
    config.format_if_mount_failed = true; // the first time
    if (const auto err = esp_vfs_littlefs_register(&config); err != ESP_OK) {
        ESP_LOGE(TAG, "no disk: %s", esp_err_to_name(err));
        vTaskDelete(nullptr);
        return;
    }
    mkdir(folder, 0777);
    {
        const size_t room = left();
        const int waiting = count();
        ESP_LOGI(TAG, "%u KB free, %d recordings", unsigned(room / 1024), waiting);
        std::lock_guard guard(lock);
        now_.room = int(room / bytesPerSecond);
        now_.waiting = waiting;
    }
    for (;;) {
        bool go;
        {
            std::lock_guard guard(lock);
            go = now_.on;
        }
        if (go) keep();
        else ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    }
}

void recorder::start() {
    pieces = xMessageBufferCreateWithCaps(48 * 1024, MALLOC_CAP_SPIRAM);
    assert(pieces);
    const auto made = xTaskCreatePinnedToCore(run, "recorder", 5 * 1024, nullptr, 3, &task, 0);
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
