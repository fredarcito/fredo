// Fredo on the Waveshare ESP32-S3-Touch-AMOLED-1.75C: the BSP brings up the
// panel, touch and LVGL; this file only hosts the shared UI.
#include "bsp/esp-bsp.h"
#include "bsp/touch.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "hub.hpp"
#include "network.hpp"
#include "robot.hpp"
#include "speaker.hpp"
#include "ui.hpp"
#include <algorithm>
#include <cstring>
#include <ctime>
#include <cstdlib>
#include "zone.hpp" // FREDO_TZ, written by CMake

using fredo::Ui;
static const char *TAG = "fredo";
static Ui ui;
static fredo::Robot *robot;
static nvs_handle_t settings;
static bool unsaved, retuned;

static void loadSettings() {
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);
    ESP_ERROR_CHECK(nvs_open("ui", NVS_READWRITE, &settings));
    int32_t opacity = 100;
    int32_t volume = ui.volume, brightness = ui.brightness;
    uint8_t eyes = 0, sound = 1, color = 0;
    nvs_get_i32(settings, "opacity", &opacity);
    nvs_get_u8(settings, "eyes", &eyes);
    nvs_get_i32(settings, "volume", &volume);
    nvs_get_i32(settings, "brightness", &brightness);
    nvs_get_u8(settings, "sound", &sound);
    nvs_get_u8(settings, "color", &color);
    ui.restOpacity = std::clamp<int>(opacity, 20, 100);
    ui.eyesOnly = eyes != 0;
    ui.volume = std::clamp<int>(volume, 10, 100);
    ui.brightness = std::clamp<int>(brightness, 10, 100);
    ui.soundOn = sound != 0;
    if (color < Ui::colors()) ui.color = color;
    setVolume(ui.soundOn ? ui.volume : 0);
    ui.onSetting = [](const char *key, int, double, void *) {
        if (!strcmp(key, "volume") || !strcmp(key, "sound")) {
            setVolume(ui.soundOn ? ui.volume : 0);
            retuned = true;
        }
        if (!strcmp(key, "brightness")) bsp_display_brightness_set(ui.brightness);
        unsaved = true;
    };
}

// A slider reports every step: write the flash once, when the finger lifts.
static void saveSettings() {
    if (!unsaved) return;
    unsaved = false;
    // Let the new volume be heard once, not at every step.
    if (retuned) ui.sound(fredo::Sound::Touch);
    retuned = false;
    nvs_set_i32(settings, "opacity", ui.restOpacity);
    nvs_set_u8(settings, "eyes", ui.eyesOnly);
    nvs_set_i32(settings, "volume", ui.volume);
    nvs_set_i32(settings, "brightness", ui.brightness);
    nvs_set_u8(settings, "sound", ui.soundOn);
    nvs_set_u8(settings, "color", uint8_t(ui.color));
    if (nvs_commit(settings) != ESP_OK) ESP_LOGW(TAG, "settings not saved");
}

static void touch(lv_event_t *event) {
    lv_point_t p;
    lv_indev_get_point(lv_event_get_indev(event), &p);
    switch (lv_event_get_code(event)) {
    case LV_EVENT_PRESSED: ui.pointerDown(p.x, p.y); break;
    case LV_EVENT_PRESSING: ui.pointerMove(p.x, p.y); break;
    case LV_EVENT_RELEASED:
    case LV_EVENT_PRESS_LOST:
        ui.pointerUp(p.x, p.y);
        saveSettings();
        break;
    default: break;
    }
}

// The second core paints half of every stripe.
static TaskHandle_t helper;
static SemaphoreHandle_t halfDone;
static Ui::Job job;
static void *jobContext;

static void startHelper() {
    halfDone = xSemaphoreCreateBinary();
    assert(halfDone);
    const auto made = xTaskCreatePinnedToCore([](void *) {
        for (;;) {
            ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
            job(jobContext);
            xSemaphoreGive(halfDone);
        }
    }, "paint", 8 * 1024, nullptr, ESP_LV_ADAPTER_DEFAULT_TASK_PRIORITY, &helper, 0);
    assert(made == pdPASS);
    Ui::fork = [](Ui::Job next, void *context) {
        job = next;
        jobContext = context;
        xTaskNotifyGive(helper);
    };
    Ui::join = []() { xSemaphoreTake(halfDone, portMAX_DELAY); };
}

#ifdef FREDO_BENCH
constexpr uint32_t report = 1500;
static void bench(uint32_t now) {
    static uint32_t next = 3000;
    static int step;
    if (now < next) return;
    next = now + report;
    using A = Ui::Action;
    static constexpr A steps[] = {A::Menu, A::Down, A::Down, A::Select, A::Next, A::Next, A::Back, A::Back};
    static constexpr const char *moods[] = {"neutral", "happy", "love", "yawn", "surprised", "playful", "kiss", "shy"};
    const int i = step++ % int(std::size(steps) + std::size(moods));
    if (i < int(std::size(steps))) {
        ESP_LOGI(TAG, "-- step %d", i);
        ui.action(steps[i]);
    } else {
        ESP_LOGI(TAG, "-- %s", moods[i - std::size(steps)]);
        ui.express(moods[i - std::size(steps)]);
    }
}
#else
constexpr uint32_t report = 10000;
#endif

// Time spent painting and sending each refresh.
static int64_t refreshAt, refreshing, slowest;
static uint32_t refreshes;

static void frame(lv_timer_t *timer) {
    static uint32_t since;
    const uint32_t now = lv_tick_get();
#ifdef FREDO_BENCH
    bench(now);
#endif
    for (int i = 0; i < 16; ++i) {
        const auto message = hub::poll();
        if (message.empty()) break;
        robot->handle(message, now);
    }
    robot->update(now);
    // Send each frame as soon as it changes: a second clock would drop some.
    if (ui.update(now))
        lv_refr_now(static_cast<lv_display_t *>(lv_timer_get_user_data(timer)));
    if (now - since < report) return;
    ESP_LOGI(TAG, "%.1f frames/s, %.1f ms each (max %.1f), free %u KB internal, %u KB PSRAM, stack %u + %u",
             refreshes * 1000.f / (now - since), refreshes ? refreshing / 1000.f / refreshes : 0.f, slowest / 1000.f,
             unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL) / 1024),
             unsigned(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024),
             unsigned(uxTaskGetStackHighWaterMark(nullptr)), unsigned(uxTaskGetStackHighWaterMark(helper)));
    refreshing = slowest = 0;
    refreshes = 0;
    since = now;
}

// bsp_display_start() with one change: the BSP keeps LVGL's transfer buffers in
// PSRAM; the UI paints straight into them, and internal RAM is five times faster.
static lv_display_t *startDisplay() {
    esp_lv_adapter_config_t adapter = ESP_LV_ADAPTER_DEFAULT_CONFIG();
    adapter.task_stack_size = 24 * 1024; // the UI draws in the LVGL task
    adapter.task_core_id = 1;
    ESP_ERROR_CHECK(esp_lv_adapter_init(&adapter));

    constexpr int rows = 32;
    const bsp_display_config_t bus = {.max_transfer_sz = Ui::size * rows * int(sizeof(uint16_t))};
    esp_lv_adapter_display_config_t panel = {};
    ESP_ERROR_CHECK(bsp_display_new(&bus, &panel.panel, &panel.panel_io));
    panel.profile.interface = ESP_LV_ADAPTER_PANEL_IF_OTHER;
    panel.profile.rotation = ESP_LV_ADAPTER_ROTATE_0;
    panel.profile.hor_res = panel.profile.ver_res = Ui::size;
    panel.profile.buffer_height = rows;
    panel.profile.require_double_buffer = true;
    panel.te_sync.gpio_num = -1;
    lv_display_t *display = esp_lv_adapter_register_display(&panel);
    assert(display);
    // The UI paints in the panel's byte order (see wire() in raster.hpp).
    lv_display_set_color_format(display, LV_COLOR_FORMAT_RGB565_SWAPPED);
    // The CO5300 only takes areas that start on even and end on odd coordinates.
    lv_display_add_event_cb(display, [](lv_event_t *event) {
        auto *area = static_cast<lv_area_t *>(lv_event_get_param(event));
        area->x1 &= ~1;
        area->y1 &= ~1;
        area->x2 |= 1;
        area->y2 |= 1;
    }, LV_EVENT_INVALIDATE_AREA, nullptr);

    bsp_display_cfg_t orientation = {};
    orientation.touch_flags.mirror_x = orientation.touch_flags.mirror_y = 1;
    esp_lcd_touch_handle_t sensor;
    ESP_ERROR_CHECK(bsp_touch_new(&orientation, &sensor));
    const esp_lv_adapter_touch_config_t input = ESP_LV_ADAPTER_TOUCH_DEFAULT_CONFIG(display, sensor);
    assert(esp_lv_adapter_register_touch(&input));
    ESP_ERROR_CHECK(bsp_display_brightness_set(ui.brightness));
    ESP_ERROR_CHECK(esp_lv_adapter_start());
    return display;
}

extern "C" void app_main() {
    setenv("TZ", FREDO_TZ, 1);
    tzset();
    ui.device = true;
    loadSettings();
    lv_display_t *display = startDisplay();
    startHelper();
    startSpeaker();
    ui.onSound = say;
    ESP_ERROR_CHECK(bsp_display_lock(-1));
    lv_display_add_event_cb(display, [](lv_event_t *) { refreshAt = esp_timer_get_time(); }, LV_EVENT_RENDER_START, nullptr);
    lv_display_add_event_cb(display, [](lv_event_t *) {
        const int64_t spent = esp_timer_get_time() - refreshAt;
        refreshing += spent;
        slowest = std::max(slowest, spent);
        ++refreshes;
    }, LV_EVENT_RENDER_READY, nullptr);
    auto *screen = lv_screen_active();
    lv_obj_remove_flag(screen, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_bg_color(screen, lv_color_black(), 0);
    ui.mount(screen, lv_tick_get());
    robot = new fredo::Robot(ui, hub::send);
    lv_obj_add_event_cb(screen, touch, LV_EVENT_ALL, nullptr);
    lv_timer_create(frame, 2, display);
    bsp_display_unlock();
    hub::start(ui);
    startNetwork(ui);
    ui.sound(fredo::Sound::Wake);
    ESP_LOGI(TAG, "Fredo is awake");
}
