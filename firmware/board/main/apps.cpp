#include "apps.hpp"
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/idf_additions.h"
#include "freertos/task.h"
#include "live.hpp"
#include <ctime>
#include <mutex>

static const char *TAG = "apps";
constexpr size_t most = 96 * 1024;
static TaskHandle_t task;
static std::mutex lock; // guards what follows
static std::string askedId, askedSource, doneId, doneView;
static bool asked, done;

static bool get(const std::string &url, std::string &body) {
    esp_http_client_config_t config = {};
    config.url = url.c_str();
    config.crt_bundle_attach = esp_crt_bundle_attach;
    config.timeout_ms = 8000;
    config.buffer_size = 2048;
    auto client = esp_http_client_init(&config);
    if (!client) return false;
    bool good = false;
    if (esp_http_client_open(client, 0) == ESP_OK && esp_http_client_fetch_headers(client) >= 0 &&
        esp_http_client_get_status_code(client) == 200) {
        body.clear();
        body.reserve(24 * 1024); // big enough for the PSRAM: the internal memory is for painting
        char piece[512];
        int got;
        while ((got = esp_http_client_read(client, piece, sizeof piece)) > 0 && body.size() + got <= most) body.append(piece, got);
        good = got == 0 && esp_http_client_is_complete_data_received(client);
    }
    if (!good) ESP_LOGW(TAG, "%s: status %d", config.url, esp_http_client_get_status_code(client));
    esp_http_client_cleanup(client);
    return good;
}

static void run(void *) {
    for (;;) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        std::string id, source;
        {
            std::lock_guard guard(lock);
            if (!asked) continue;
            asked = false;
            id = askedId;
            source = askedSource;
        }
        const int64_t start = esp_timer_get_time();
        auto view = fredo::live::build(source, get, std::time(nullptr));
        ESP_LOGI(TAG, "%s: %s in %d ms", id.c_str(), view.empty() ? "nothing" : "fresh", int((esp_timer_get_time() - start) / 1000));
        std::lock_guard guard(lock);
        doneId = id;
        doneView = std::move(view);
        done = true;
    }
}

void apps::start() {
    const auto made = xTaskCreatePinnedToCoreWithCaps(run, "apps", 12 * 1024, nullptr, 2, &task, 0, MALLOC_CAP_SPIRAM);
    assert(made == pdPASS);
}
void apps::ask(const std::string &id, const std::string &source) {
    {
        std::lock_guard guard(lock);
        askedId = id;
        askedSource = source;
        asked = true;
    }
    xTaskNotifyGive(task);
}
bool apps::poll(std::string &id, std::string &view) {
    std::lock_guard guard(lock);
    if (!done) return false;
    done = false;
    id = std::move(doneId);
    view = std::move(doneView);
    return true;
}
