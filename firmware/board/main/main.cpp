// Fredo on the Waveshare ESP32-S3-Touch-AMOLED-1.75C: the BSP brings up the
// touch and LVGL, screen.cpp paints; this file only hosts the shared UI.
#include "apps.hpp"
#include "bsp/esp-bsp.h"
#include "bsp/touch.h"
#include "buttons.hpp"
#include "care.hpp"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_sleep.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "hub.hpp"
#include "microphone.hpp"
#include "motion.hpp"
#include "network.hpp"
#include "power.hpp"
#include "recorder.hpp"
#include "robot.hpp"
#include "screen.hpp"
#include "speaker.hpp"
#include "ui.hpp"
#include <algorithm>
#include <cstring>
#include <ctime>
#include <cstdlib>
#include <utility>
#include "zone.hpp" // FREDO_TZ, written by CMake

using fredo::Ui;
static const char *TAG = "fredo";
static Ui ui;
static fredo::Robot *robot;
static nvs_handle_t settings;
static bool unsaved, retuned;
static void saveSettings();
static bool talking, leaving;
static bool napping, woken; // woken: the press that did it does nothing else
static bool atOnce; // the button turned the screen off: no fading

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
    int32_t onBattery = ui.napOnBattery, onCable = ui.napOnCable;
    uint8_t eyes = 0, sound = 1, color = 0;
    nvs_get_i32(settings, "opacity", &opacity);
    nvs_get_u8(settings, "eyes", &eyes);
    nvs_get_i32(settings, "volume", &volume);
    nvs_get_i32(settings, "brightness", &brightness);
    nvs_get_u8(settings, "sound", &sound);
    nvs_get_i32(settings, "nap_battery", &onBattery);
    nvs_get_i32(settings, "nap_cable", &onCable);
    ui.napOnBattery = std::clamp<int>(onBattery, 15, 300);
    ui.napOnCable = std::clamp<int>(onCable, 0, 1800);
    nvs_get_u8(settings, "color", &color);
    ui.restOpacity = std::clamp<int>(opacity, 20, 100);
    ui.eyesOnly = eyes != 0;
    ui.volume = std::clamp<int>(volume, 10, 100);
    ui.brightness = std::clamp<int>(brightness, 10, 100);
    ui.soundOn = sound != 0;
    if (color < Ui::colors()) ui.color = color;
    size_t length = sizeof ui.maze.saved;
    if (nvs_get_blob(settings, "maze", &ui.maze.saved, &length) != ESP_OK || length != sizeof ui.maze.saved ||
        ui.maze.saved.level < 1 || ui.maze.saved.level > fredo::MazeGame::lastLevel)
        ui.maze.saved = {};
    length = sizeof ui.orbit.saved;
    if (nvs_get_blob(settings, "orbit", &ui.orbit.saved, &length) != ESP_OK || length != sizeof ui.orbit.saved ||
        ui.orbit.saved.record > fredo::Orbit::mostPoints)
        ui.orbit.saved = {};
    setVolume(ui.soundOn ? ui.volume : 0);
    ui.onSetting = [](const char *key, int, double, void *) {
        if (!strcmp(key, "volume") || !strcmp(key, "sound")) {
            setVolume(ui.soundOn ? ui.volume : 0);
            retuned = true;
        }
        unsaved = true;
        if (!strcmp(key, "orbit")) saveSettings(); // no finger lifts at the end of a game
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
    nvs_set_i32(settings, "nap_battery", ui.napOnBattery);
    nvs_set_i32(settings, "nap_cable", ui.napOnCable);
    nvs_set_u8(settings, "color", uint8_t(ui.color));
    nvs_set_blob(settings, "maze", &ui.maze.saved, sizeof ui.maze.saved);
    nvs_set_blob(settings, "orbit", &ui.orbit.saved, sizeof ui.orbit.saved);
    if (nvs_commit(settings) != ESP_OK) ESP_LOGW(TAG, "settings not saved");
}

// The next reminders, and what was answered without the computer. Up to twice what the hub
// sends (notes.ts), for the answers.
static void loadReminders() {
    robot->keep = [](const std::string &text) {
        if (nvs_set_blob(settings, "reminders", text.data(), text.size()) != ESP_OK || nvs_commit(settings) != ESP_OK)
            ESP_LOGW(TAG, "reminders not saved");
    };
    size_t length = 0;
    if (nvs_get_blob(settings, "reminders", nullptr, &length) != ESP_OK || !length) return;
    std::string text(length, 0);
    if (nvs_get_blob(settings, "reminders", text.data(), &length) == ESP_OK) robot->remember(text);
}

static void tell(const char *title, const char *text, uint32_t now) {
    robot->handle(std::string(R"({"type":"view","view":{"root":"all","elements":{)") +
                      R"("all":{"type":"center","props":{},"children":["title","text"]},)" +
                      R"("title":{"type":"title","props":{"text":")" + title + R"("},"children":[]},)" +
                      R"("text":{"type":"text","props":{"text":")" + text + R"("},"children":[]}}}})", now);
}

// He was reading aloud: the person had enough.
static bool hush() {
    if (!aloud::on()) return false;
    aloud::hush();
    hub::send(R"({"type":"talk","state":"hush"})");
    return true;
}

static void stopTalking(bool keep) {
    if (!talking) return;
    talking = false;
    closeMicrophone(keep);
    robot->listen(false);
}

// The big button: Fredo listens while it is held, and the answer comes from the computer.
static void talk(uint32_t now) {
    constexpr uint32_t tap = 300, longest = 60000;
    static uint32_t since;
    static bool held = true; // the press that turned him on does not count
    held = held || woken || ui.hot(); // whoever has the hot potato may be squeezing it
    const bool down = buttons::big(), pressed = down && !held && !ui.connecting();
    held = down;
    if (pressed) hush();
    if (pressed && ui.recorder().on) { // the microphone is taken: he shows by whom
        ui.showRecorder();
        return;
    }
    if (!pressed && !talking) return;
    if (!hub::linked()) {
        stopTalking(false);
        tell("No estoy conectado", "Abrí Fredo en tu computadora para poder hablarme.", now);
    } else if (pressed) {
        since = now;
        talking = true;
        openMicrophone();
        robot->listen(true);
    } else if (!down || now - since > longest) {
        const bool said = now - since > tap;
        stopTalking(said);
        if (!said) tell("Mantenelo apretado", "Hablame con el botón apretado y soltalo al terminar.", now);
    }
}

// The small button, like a phone's: a press turns the screen off (or silences him, if he is
// speaking). Held, he falls asleep and everything goes off.
static void turnOff(uint32_t now) {
    constexpr uint32_t hold = 2000, asleep = 2400, dark = 3000;
    static uint32_t since;
    static bool ready; // the press that woke him does not count
    static bool held, silenced;
    static bool rang; // a press while a reminder rings only puts it off, like a phone's
    if (!leaving) {
        const bool down = buttons::small();
        const bool released = held && !down && ready && !woken;
        ready = !down || (ready && !woken);
        if (down) {
            ui.use();
            silenced = hush() || (held && silenced);
            rang = robot->ringing() || (held && rang);
        }
        held = down;
        if (released && (ui.hot() || ui.flying())) ui.action(Ui::Action::Back); // the way out of a round
        else if (released && rang) robot->postpone();
        else if (released && !silenced && !talking) {
            ui.sleepNow();
            atOnce = true;
        }
        if (!down || !ready) since = now;
        if (now - since < hold) return;
        leaving = true;
        since = now;
        stopTalking(false);
        recorder::record(false);
        hub::online(false); // the computer sees him go
        if (ui.hot()) ui.action(Ui::Action::Back);
        robot->handle(R"({"type":"face","emotion":"sleepy","ms":10000})", now);
        ui.sound(fredo::Sound::Sleep);
    }
    const uint32_t t = now - since;
    if (t > asleep) screen::fade(float(dark - std::min(t, dark)) / (dark - asleep));
    if (t < dark) return;
    recorder::close();
    saveSettings();
    screen::off();
    esp_wifi_stop();
    buttons::sleep();
}

// What the computer says, and every couple of seconds the battery.
static void listen(uint32_t now) {
    for (int i = 0; i < 16; ++i) {
        const auto message = hub::poll();
        if (message.empty()) break;
        robot->handle(message, now);
    }
    ui.setRecorder(recorder::state());
    care::recording(recorder::state().on);
    care::tell();
    ui.hear(loudness());
    if (std::string id, view; apps::poll(id, view)) robot->fresh(id, view);
    static uint32_t asked;
    static Ui::Battery battery;
    if (asked && now - asked < 2000) return;
    asked = now | 1;
    if (!power::read(battery)) return;
    ui.setBattery(battery);
    recorder::battery(battery);
}

static bool touched() {
    auto *input = lv_indev_get_next(nullptr);
    return input && lv_indev_get_state(input) == LV_INDEV_STATE_PRESSED;
}

static uint32_t clockNow() { return uint32_t(esp_timer_get_time() / 1000); }
static uint32_t napSince, lastCharged;

// Nobody uses him: the screen fades out and everything slows down.
static bool fallAsleep(uint32_t now) {
    constexpr uint32_t length = 600;
    static uint32_t since;
    static bool fading;
    if (!ui.resting(now)) {
        atOnce = false;
        if (fading) screen::fade(1);
        fading = false;
        return false;
    }
    if (!fading) since = now;
    fading = true;
    if (!atOnce && now - since < length) {
        screen::fade(1 - float(now - since) / length);
        return false;
    }
    fading = atOnce = false;
    screen::fade(0);
    saveSettings();
    screen::nap();
    esp_wifi_set_ps(WIFI_PS_MAX_MODEM);
    ESP_LOGI(TAG, "asleep");
    napping = true;
    napSince = lastCharged = clockNow();
    hub::hurry(false);
    power::awake(false);
    return true;
}

// Asleep: he looks at the buttons and the computer now and then, for as long as the battery
// lasts. Almost empty, he turns himself off while the small button can still wake him.
static void nap() {
    care::beat();
    constexpr int empty = 2; // %
    constexpr uint32_t sure = 60000; // one wrong reading is not enough
    // The network's task also needs the lock, to say how it goes.
    bsp_display_unlock();
    vTaskDelay(pdMS_TO_TICKS(ui.plugged() ? 20 : 100));
    ESP_ERROR_CHECK(bsp_display_lock(-1));
    const uint32_t now = clockNow();
    ui.tick(now);
    listen(now);
    robot->update(now);
    if (buttons::big() || buttons::small()) ui.use();
    if (!ui.plugged()) lv_indev_enable(nullptr, false);
    if (!ui.resting(now)) {
        power::awake(true);
        esp_wifi_set_ps(WIFI_PS_MIN_MODEM);
        hub::hurry(true);
        lv_indev_enable(nullptr, true);
        napping = false;
        woken = true;
        screen::fade(1);
        screen::on();
        ui.wake();
        const auto heat = power::heat();
        ESP_LOGI(TAG, "awake after %u s: processor %.0f C, power chip %.0f C", unsigned((now - napSince) / 1000), heat.processor, heat.charger);
        return;
    }
    if (ui.plugged() || ui.battery().level > empty || ui.counting()) lastCharged = now;
    if (now - lastCharged < sure) return;
    ESP_LOGI(TAG, "battery almost empty: off");
    recorder::close();
    screen::off();
    hub::online(false);
    esp_wifi_stop();
    buttons::sleep();
}

static void touch(lv_event_t *event) {
    if (leaving) return;
    if (napping || woken) { // on the cable a touch wakes him, and does nothing else
        ui.use();
        return;
    }
    lv_point_t p;
    lv_indev_get_point(lv_event_get_indev(event), &p);
    // Mirrored, the first column and row come as 466: one past the glass, and the UI ignores it.
    p.x = std::clamp<int32_t>(p.x, 0, Ui::size - 1);
    p.y = std::clamp<int32_t>(p.y, 0, Ui::size - 1);
    // While he reads aloud they may open "Ver más" and follow the text. Anywhere else a
    // touch only silences him: what it was over stays as it is.
    if (lv_event_get_code(event) == LV_EVENT_PRESSED && !ui.responds(p.x, p.y) && hush()) {
        woken = true;
        return;
    }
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

#ifdef FREDO_BENCH
// Walks through the UI by itself, then through every expression, and logs how smooth
// each part was.
static void bench(uint32_t now) {
    using A = Ui::Action;
    static constexpr struct {
        const char *name;
        A action;
        uint32_t length;
    } moves[] = {{"open the menu", A::Menu, 355}, {"scroll", A::Down, 300},     {"scroll again", A::Down, 300},
                 {"open an app", A::Select, 390}, {"lift the app", A::Up, 700}, {"open it again", A::Select, 390}, {"next app", A::Next, 440},   {"another app", A::Next, 440},
                 {"close the app", A::Back, 300}, {"close the menu", A::Back, 355}};
    constexpr int walk = int(std::size(moves));
    static uint32_t next = 5000, began;
    static int step;
    static bool running;
    // The swipe up from the rim takes a finger: up in 400 ms, and it lets go.
    static bool finger;
    constexpr float k = Ui::size / 404.f;
    if (finger) {
        const int y = 388 - int(std::min<uint32_t>(400, now - began)) * 120 / 400;
        if (y > 268) ui.pointerMove(int(202 * k), int(y * k));
        else ui.pointerUp(int(202 * k), int(y * k)), finger = false;
    }
    if (now < next) return;
    const int mood = step - walk;
    const auto told = screen::stats();
    if (!running) {
        if (mood < 0 && !std::strcmp(moves[step].name, "lift the app")) {
            const int64_t start = esp_timer_get_time();
            ui.pointerDown(int(202 * k), int(388 * k));
            ESP_LOGI(TAG, "picture of the app: %.1f ms", (esp_timer_get_time() - start) / 1000.);
            finger = true;
        } else if (mood < 0) ui.action(moves[step].action);
        else ui.express(Ui::expressionName(mood));
        began = now;
        next = now + (mood < 0 ? moves[step].length : std::clamp(Ui::duration(mood), 500, 1800));
    } else {
        ESP_LOGI(TAG, "%-15s %4.1f frames/s, %2d late, %4.1f ms each (max %4.1f), %2.0f%% sent",
                 mood < 0 ? moves[step].name : Ui::expressionName(mood), told.frames * 1000.f / (now - began),
                 told.missed, told.paint, told.slowest, told.sent * 100);
        next = now + (mood < 0 ? 1200 : 300);
        if (++step == walk + Ui::expressionCount()) {
            step = 0;
            ESP_LOGI(TAG, "free %u KB internal, never under %u",
                     unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL) / 1024),
                     unsigned(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL) / 1024));
        }
    }
    running = !running;
}
#endif

static int badTouches; // answers of the touch chip that could not be used

static void frame(lv_timer_t *) {
    uint32_t now;
    if (napping) return nap();
    if (!screen::due(now)) return;
    care::beat(); // here, not before: once no frame was ever due, and the screen stayed black
#ifdef FREDO_BENCH
    bench(now);
#endif
    turnOff(now);
    if (!leaving) talk(now);
    if (woken && !buttons::big() && !buttons::small() && !touched()) woken = false;
    listen(now);
    robot->update(now);
    motion::update(ui);
    if (aloud::on()) ui.use();
    if (!leaving && fallAsleep(now)) return;
    if (ui.update(now)) screen::present();
#ifndef FREDO_BENCH
    static uint32_t since;
    if (now - since < 10000) return;
    const auto s = screen::stats();
    ESP_LOGI(TAG, "%.1f frames/s (%d late), %.1f ms each (max %.1f), %.0f%% sent, free %u KB internal, %u KB PSRAM, stack %u",
             s.frames * 1000.f / (now - since), s.missed, s.paint, s.slowest, s.sent * 100,
             unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL) / 1024),
             unsigned(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024), unsigned(uxTaskGetStackHighWaterMark(nullptr)));
    const auto heat = power::heat();
    ESP_LOGI(TAG, "processor %.0f C, power chip %.0f C, battery %d %%%s", heat.processor, heat.charger,
             ui.battery().level, ui.battery().charging ? ", charging" : "");
    if (badTouches) ESP_LOGW(TAG, "touch: %d bad readings", std::exchange(badTouches, 0));
    since = now;
#endif
}

// One bad answer of the touch chip counts as lifting the finger, and breaks a swipe in two.
// Ask again, up to three times (16 ms each), before believing it.
static esp_err_t readTouch(esp_lcd_touch_handle_t sensor, esp_lcd_touch_point_data_t *points, uint8_t *count,
                           uint8_t most, void *) {
    static int failed;
    esp_err_t result = esp_lcd_touch_read_data(sensor);
    if (result == ESP_OK) result = esp_lcd_touch_get_data(sensor, points, count, most);
    if (result == ESP_OK) {
        failed = 0;
        return ESP_OK;
    }
    ++badTouches;
    *count = 0;
    if (++failed <= 3) return ESP_ERR_NOT_FINISHED; // the adapter keeps the finger and reads again
    failed = 0;
    return ESP_OK;
}

static void startDisplay() {
    esp_lv_adapter_config_t adapter = ESP_LV_ADAPTER_DEFAULT_CONFIG();
    adapter.task_stack_size = 16 * 1024; // the UI draws in the LVGL task
    adapter.task_core_id = 1;
    ESP_ERROR_CHECK(esp_lv_adapter_init(&adapter));
    lv_display_t *display = screen::start(ui);

    bsp_display_cfg_t orientation = {};
    orientation.touch_flags.mirror_x = orientation.touch_flags.mirror_y = 1;
    esp_lcd_touch_handle_t sensor;
    ESP_ERROR_CHECK(bsp_touch_new(&orientation, &sensor));
    esp_lv_adapter_touch_config_t input = ESP_LV_ADAPTER_TOUCH_DEFAULT_CONFIG(display, sensor);
    input.callbacks.custom_touch_read = readTouch;
    assert(esp_lv_adapter_register_touch(&input));
    ESP_ERROR_CHECK(esp_lv_adapter_start());
}

extern "C" void app_main() {
    setenv("TZ", FREDO_TZ, 1);
    tzset();
    ui.device = true;
    loadSettings();
    care::start();
    startDisplay();
    power::start();
    motion::start();
    buttons::start();
    ESP_ERROR_CHECK(bsp_audio_init(nullptr)); // the speaker and the microphones share it
    startSpeaker();
    startMicrophone();
    recorder::start();
    apps::start();
    ui.onRecord = recorder::record;
    // He would hear himself.
    ui.onSound = [](fredo::Sound sound) {
        if (!talking && !aloud::on()) say(sound);
    };
    ESP_ERROR_CHECK(bsp_display_lock(-1));
    ui.mount(nullptr, uint32_t(esp_timer_get_time() / 1000));
    robot = new fredo::Robot(ui, hub::send);
    loadReminders();
    robot->rememberApps(recorder::apps());
    robot->keepApps = recorder::keepApps;
    robot->fetch = apps::ask;
    auto *glass = lv_screen_active();
    lv_obj_remove_flag(glass, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_add_event_cb(glass, touch, LV_EVENT_ALL, nullptr);
    lv_timer_create(frame, 2, nullptr);
    bsp_display_unlock();
    hub::start(ui);
    startNetwork(ui);
    ui.sound(fredo::Sound::Wake);
    // Turned on by: 0x4 the small button, 0x10 an alarm, which should never happen.
    ESP_LOGI(TAG, "Fredo is awake (reset %d, woken by 0x%x)", int(esp_reset_reason()), unsigned(esp_sleep_get_wakeup_causes()));
}
