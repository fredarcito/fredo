#include "power.hpp"
#include "bsp/esp-bsp.h"
#include "esp_log.h"

static const char *TAG = "power";
static i2c_master_dev_handle_t chip;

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

    // Gently, as XiaoZhi charges on this board: the batteries that fit are small (500 mAh).
    constexpr struct { uint8_t reg, clear, set; } charging[] = {
        {0x64, 0x07, 0x02}, // up to 4.1 V:
        {0x61, 0x0f, 0x02}, // with 50 mA while it is empty,
        {0x62, 0x1f, 0x08}, // with 200 mA after that,
        {0x63, 0x1f, 0x11}, // until it takes only 25 mA.
    };
    for (const auto &[reg, clear, set] : charging) change(reg, clear, set);
}
