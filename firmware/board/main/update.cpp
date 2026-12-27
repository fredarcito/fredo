#include "update.hpp"
#include "cJSON.h"
#include "esp_app_desc.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "hub.hpp"
#include "mbedtls/base64.h"
#include <atomic>
#include <mutex>
#include <vector>

static const char *TAG = "update";
constexpr int64_t second = 1000000;
constexpr int64_t proof = 15 * second;     // with the computer for this long, it works
constexpr int64_t patience = 300 * second; // without finding it, it does not

static std::atomic<TaskHandle_t> task;
static std::atomic<bool> complete;
static std::mutex lock; // guards what follows
static std::string next; // the piece that came
static bool dropped;

static void tell(const char *state, const char *rest = "") {
    hub::send(std::string(R"({"type":"update","state":")") + state + '"' + rest + '}');
}

// Writes one piece where it goes. False: it is not the one that was asked for.
static bool write(esp_ota_handle_t to, const std::string &message, size_t &at, size_t bytes) {
    cJSON *json = cJSON_Parse(message.c_str());
    const cJSON *from = cJSON_GetObjectItem(json, "from");
    const char *data = cJSON_GetStringValue(cJSON_GetObjectItem(json, "data"));
    bool good = cJSON_IsNumber(from) && from->valuedouble == double(at) && data;
    if (good) {
        std::vector<uint8_t> piece(strlen(data) / 4 * 3 + 3);
        size_t length = 0;
        good = !mbedtls_base64_decode(piece.data(), piece.size(), &length, reinterpret_cast<const uint8_t *>(data), strlen(data)) &&
               length && at + length <= bytes && esp_ota_write(to, piece.data(), length) == ESP_OK;
        at += good ? length : 0;
    }
    cJSON_Delete(json);
    return good;
}

// Its own task: the flash and the signature take their time, and the link must go on.
static void run(void *arg) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY); // until `task` is set
    const size_t bytes = reinterpret_cast<size_t>(arg);
    const auto *to = esp_ota_get_next_update_partition(nullptr);
    esp_ota_handle_t handle = 0;
    size_t at = 0;
    bool good = to && bytes <= to->size && esp_ota_begin(to, OTA_WITH_SEQUENTIAL_WRITES, &handle) == ESP_OK;
    const bool begun = good;
    while (good && at < bytes) {
        char from[32];
        snprintf(from, sizeof from, R"(,"from":%u)", unsigned(at));
        tell("more", from);
        // Three tries of 10 s for each piece: the computer gives up after a minute.
        std::string message;
        for (int i = 0; i < 3 && message.empty(); ++i) {
            ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(10000));
            std::lock_guard guard(lock);
            if (dropped) break;
            message.swap(next);
        }
        good = !message.empty() && write(handle, message, at, bytes);
    }
    const char *why = "failed";
    if (good) {
        // Checks the whole image, and that whoever signed it is who signed this one.
        const auto result = esp_ota_end(handle);
        good = result == ESP_OK && esp_ota_set_boot_partition(to) == ESP_OK;
        if (result == ESP_ERR_OTA_VALIDATE_FAILED) why = "signature";
        if (!good) ESP_LOGE(TAG, "not good: %s", esp_err_to_name(result));
    } else if (begun) esp_ota_abort(handle);
    if (good) {
        ESP_LOGI(TAG, "%u KB, complete", unsigned(bytes / 1024));
        tell("done");
        vTaskDelay(pdMS_TO_TICKS(1500)); // it goes out, and the screen says it
        complete = true;
    } else {
        ESP_LOGW(TAG, "ended at %u of %u", unsigned(at), unsigned(bytes));
        tell("no", (std::string(R"(,"why":")") + why + '"').c_str());
        task = nullptr;
    }
    vTaskDelete(nullptr);
}

void update::begin(size_t bytes) {
    if (task || complete) return;
    {
        std::lock_guard guard(lock);
        next.clear();
        dropped = false;
    }
    TaskHandle_t made;
    // On the internal memory: it writes the flash.
    if (xTaskCreatePinnedToCore(run, "update", 8 * 1024, reinterpret_cast<void *>(bytes), 1, &made, 0) == pdPASS) {
        task = made;
        xTaskNotifyGive(made);
        return;
    }
    // After some minutes the free internal memory is all small pieces. Just started there is room:
    // the computer begins by itself when he is back.
    ESP_LOGW(TAG, "no room to install: starting again first");
    refuse("room");
    complete = true;
}

void update::piece(const std::string &message) {
    if (!task) return;
    {
        std::lock_guard guard(lock);
        next = message;
    }
    xTaskNotifyGive(task);
}

void update::refuse(const char *why) { tell("no", (std::string(R"(,"why":")") + why + '"').c_str()); }

void update::drop() {
    if (!task) return;
    {
        std::lock_guard guard(lock);
        dropped = true;
    }
    xTaskNotifyGive(task);
}

bool update::on() { return task; }
bool update::ready() { return complete; }

void update::settle() {
    static const bool fresh = [] {
        esp_ota_img_states_t state;
        return esp_ota_get_state_partition(esp_ota_get_running_partition(), &state) == ESP_OK && state == ESP_OTA_IMG_PENDING_VERIFY;
    }();
    static bool settled;
    static int64_t linked;
    if (!fresh || settled) return;
    const int64_t now = esp_timer_get_time();
    if (!hub::linked()) linked = 0;
    else if (!linked) linked = now;
    if (linked && now - linked > proof) {
        settled = true;
        ESP_ERROR_CHECK_WITHOUT_ABORT(esp_ota_mark_app_valid_cancel_rollback());
        ESP_LOGI(TAG, "this version stays");
    } else if (!linked && now > patience) {
        settled = true;
        ESP_LOGW(TAG, "it finds no computer: back to the one before");
        esp_ota_mark_app_invalid_rollback_and_reboot();
    }
}

std::string update::build() {
    const auto *now = esp_app_get_description();
    std::string text = std::string(R"("version":")") + now->version + R"(","build":")";
    for (int i = 0; i < 8; ++i) {
        char two[3];
        snprintf(two, sizeof two, "%02x", now->app_elf_sha256[i]);
        text += two;
    }
    return text + '"';
}
