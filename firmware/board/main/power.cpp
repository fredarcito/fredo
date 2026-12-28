#include "power.hpp"
#include "bsp/esp-bsp.h"
#include "driver/gpio.h"
#include "driver/temperature_sensor.h"
#include "esp_log.h"
#include "esp_pm.h"
#include <algorithm>
#include <atomic>

static const char *TAG = "power";
static i2c_master_dev_handle_t chip;
static esp_pm_lock_handle_t full;
static temperature_sensor_handle_t sensor;
static std::atomic<int64_t> sleeping;

int64_t power::slept() { return sleeping; }

// How much it charges with, as the chip's register says it: 300 and 200 mA.
constexpr uint8_t quick = 0x09, gentle = 0x08;

void power::change(uint8_t reg, uint8_t clear, uint8_t set) {
    uint8_t value = 0;
    esp_err_t error = i2c_master_transmit_receive(chip, &reg, 1, &value, 1, 50);
    if (error == ESP_OK) {
        const uint8_t next[] = {reg, uint8_t((value & ~clear) | set)};
        error = i2c_master_transmit(chip, next, sizeof next, 50);
    }
    if (error != ESP_OK) ESP_LOGW(TAG, "register %02x: %s", reg, esp_err_to_name(error));
}

void power::start() {
    i2c_device_config_t device = {};
    device.device_address = 0x34;
    device.scl_speed_hz = 400000;
    ESP_ERROR_CHECK(i2c_master_bus_add_device(bsp_i2c_get_handle(), &device, &chip));

    // The batteries that fit are small (500 mAh): about two hours for a whole one.
    constexpr struct { uint8_t reg, clear, set; } charging[] = {
        {0x64, 0x07, 0x02}, // up to 4.1 V:
        {0x61, 0x0f, 0x02}, // with 50 mA while it is empty,
        {0x62, 0x1f, quick}, // with 300 mA after that (`cool`),
        {0x63, 0x1f, 0x11}, // until it takes only 25 mA.
    };
    for (const auto &[reg, clear, set] : charging) change(reg, clear, set);

    change(0x30, 0, 0x11); // measure its own temperature and the battery's voltage too
    const temperature_sensor_config_t range = TEMPERATURE_SENSOR_CONFIG_DEFAULT(-10, 80);
    ESP_ERROR_CHECK_WITHOUT_ABORT(temperature_sensor_install(&range, &sensor));

    ESP_ERROR_CHECK(esp_pm_lock_create(ESP_PM_CPU_FREQ_MAX, 0, "awake", &full));
    awake(true);
    // Asleep, the chip lets go of its pins: these would restart the screen or the touch,
    // or say that a button is held.
    for (const auto pin : {BSP_LCD_RST, BSP_LCD_TOUCH_RST, BSP_LCD_CS, GPIO_NUM_0, GPIO_NUM_3}) gpio_sleep_sel_dis(pin);
    const esp_pm_config_t speeds = {.max_freq_mhz = 240, .min_freq_mhz = 40, .light_sleep_enable = true};
    ESP_ERROR_CHECK(esp_pm_configure(&speeds));
    esp_pm_sleep_cbs_register_config_t count = {};
    count.exit_cb = [](int64_t us, void *) { sleeping = sleeping + us; return ESP_OK; };
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_pm_light_sleep_register_cbs(&count));
}

void power::awake(bool on) {
    static bool held;
    if (held == on) return;
    held = on;
    ESP_ERROR_CHECK(on ? esp_pm_lock_acquire(full) : esp_pm_lock_release(full));
}

void power::noNaps() {
    const esp_pm_config_t speeds = {.max_freq_mhz = 240, .min_freq_mhz = 240, .light_sleep_enable = false};
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_pm_configure(&speeds));
}

power::Heat power::heat() {
    Heat heat{};
    // On only to read it: it would keep the processor from napping.
    if (sensor && temperature_sensor_enable(sensor) == ESP_OK) {
        temperature_sensor_get_celsius(sensor, &heat.processor);
        temperature_sensor_disable(sensor);
    }
    const uint8_t reg = 0x3c;
    uint8_t raw[2];
    if (i2c_master_transmit_receive(chip, &reg, 1, raw, 2, 50) == ESP_OK)
        heat.charger = 22 + (7274 - ((raw[0] & 0x3f) << 8 | raw[1])) / 20.f;
    return heat;
}

int power::millivolts() {
    const uint8_t reg = 0x34;
    uint8_t raw[2];
    return i2c_master_transmit_receive(chip, &reg, 1, raw, 2, 50) == ESP_OK ? (raw[0] & 0x1f) << 8 | raw[1] : 0;
}

// Charging warms the chip, shut in the case with the battery beside it: if it gets too warm it goes
// slower, until it has cooled.
static void cool(bool charging) {
    constexpr float warm = 55, cooled = 48; // C
    static bool slow;
    if (!charging && !slow) return;
    const float now = power::heat().charger;
    if (slow ? now > cooled : now < warm) return;
    slow = !slow;
    power::change(0x62, 0x1f, slow ? gentle : quick);
    ESP_LOGI(TAG, "power chip at %.0f C: charging with %d mA", now, slow ? 200 : 300);
}

// The chip counts up to 4.2 V, but it is charged to 4.1 to make it last: there the chip says 100, and
// unplugged it falls to about 92 in an hour with almost nothing spent (measured 2026-12-27). That is full.
static int ofFull(int level) {
    constexpr int full = 92;
    return std::min(100, (level * 100 + full / 2) / full);
}

bool power::read(fredo::Ui::Battery &battery) {
    const uint8_t status = 0x00, percent = 0xa4;
    uint8_t state[2], level;
    if (i2c_master_transmit_receive(chip, &status, 1, state, 2, 50) != ESP_OK ||
        i2c_master_transmit_receive(chip, &percent, 1, &level, 1, 50) != ESP_OK)
        return false;
    battery.plugged = state[0] & 0x20;
    battery.charging = (state[1] >> 5 & 3) == 1;
    battery.level = state[0] & 0x08 ? ofFull(level) : -1;
    cool(battery.charging);
    return true;
}
