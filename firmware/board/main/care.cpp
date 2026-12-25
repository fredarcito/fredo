#include "care.hpp"
#include "esp_attr.h"
#include "esp_cpu_utils.h"
#include "esp_debug_helpers.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/freertos_debug.h"
#include "xtensa_context.h"
#include "hub.hpp"
#include "nvs.h"
#include <atomic>
#include <cstdio>
#include <string>

static const char *TAG = "care";
constexpr int look = 5;             // seconds
constexpr int patience = 4;         // looks without a beat: nothing takes him 20 s
constexpr int morePatience = 60;    // after three in a row: he must not start again and again
constexpr uint32_t healthy = 600;   // seconds without trouble to forget the ones before
constexpr uint32_t mark = 0xF2ED0CA2;
constexpr int depth = 10;

// A restart keeps this memory; without power it has anything.
static RTC_NOINIT_ATTR struct {
    uint32_t mark, seconds, times;
    uint32_t stuck, recording;
    uint32_t at[depth]; // where the main loop was
} last;
static std::atomic<uint32_t> beats;
static std::atomic<TaskHandle_t> task;
static std::string news;
static nvs_handle_t store;

// The calls of a task that waits, the innermost first.
static void trace(TaskHandle_t of) {
    TaskSnapshot_t shot;
    if (!of || vTaskGetSnapshot(of, &shot) != pdTRUE) return;
    esp_backtrace_frame_t frame = {};
    const auto *full = reinterpret_cast<const XtExcFrame *>(shot.pxTopOfStack);
    if (full->exit) {
        frame.pc = full->pc, frame.sp = full->a1, frame.next_pc = full->a0;
    } else {
        const auto *brief = reinterpret_cast<const XtSolFrame *>(shot.pxTopOfStack);
        frame.pc = brief->pc, frame.sp = brief->a1, frame.next_pc = brief->a0;
    }
    for (int i = 0; i < depth; ++i) {
        last.at[i] = esp_cpu_process_stack_pc(frame.pc);
        if (!frame.next_pc || !esp_backtrace_get_next_frame(&frame)) break;
    }
}

// On the timers' task: it goes on when the main loop does not.
static void watch(void *) {
    static uint32_t seen;
    static int still;
    last.seconds = uint32_t(esp_timer_get_time() / 1000000);
    if (last.seconds > healthy) last.times = 0;
    const uint32_t now = beats;
    still = now == seen ? still + 1 : 0;
    seen = now;
    if (still < (last.times < 3 ? patience : morePatience)) return;
    trace(task);
    last.stuck = 1;
    // Not esp_restart(): it asks the Wi-Fi to stop first, and that may hang too.
    esp_system_abort("Fredo was stuck");
}

void care::start() {
    ESP_ERROR_CHECK(nvs_open("care", NVS_READWRITE, &store));
    const auto reset = esp_reset_reason();
    const bool known = last.mark == mark;
    const char *why = known && last.stuck ? "stuck" : reset == ESP_RST_BROWNOUT ? "power" :
        reset == ESP_RST_PANIC || reset == ESP_RST_INT_WDT || reset == ESP_RST_TASK_WDT || reset == ESP_RST_WDT ? "crash" : nullptr;
    if (why) {
        char text[96];
        snprintf(text, sizeof text, R"({"type":"restarted","why":"%s","after":%u,"recording":%s,"at":[)", why,
                 unsigned(known ? last.seconds : 0), known && last.recording ? "true" : "false");
        news = text;
        for (int i = 0; known && last.stuck && i < depth && last.at[i]; ++i) {
            snprintf(text, sizeof text, R"(%s"%08x")", i ? "," : "", unsigned(last.at[i]));
            news += text;
        }
        news += "]}";
        ESP_LOGW(TAG, "%s", news.c_str());
        // He may be turned off before the computer is there.
        if (nvs_set_str(store, "news", news.c_str()) == ESP_OK) nvs_commit(store);
    } else {
        char text[300];
        size_t length = sizeof text;
        if (nvs_get_str(store, "news", text, &length) == ESP_OK) news = text;
    }
    const uint32_t times = !why ? 0 : known ? last.times + 1 : 1;
    last = {};
    last.mark = mark;
    last.times = times;

    const esp_timer_create_args_t each = {.callback = watch, .arg = nullptr, .dispatch_method = ESP_TIMER_TASK,
                                          .name = "care", .skip_unhandled_events = true};
    esp_timer_handle_t timer;
    ESP_ERROR_CHECK(esp_timer_create(&each, &timer));
    ESP_ERROR_CHECK(esp_timer_start_periodic(timer, look * 1000000));
}

void care::beat() {
    if (!task) task = xTaskGetCurrentTaskHandle();
    ++beats;
}

void care::recording(bool on) { last.recording = on; }

void care::tell() {
    if (news.empty() || !hub::linked()) return;
    hub::send(news);
    news.clear();
    nvs_erase_key(store, "news");
    nvs_commit(store);
}
