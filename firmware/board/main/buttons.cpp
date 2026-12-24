#include "buttons.hpp"
#include "bsp/esp-bsp.h"
#include "driver/gpio.h"
#include "driver/rtc_io.h"
#include "esp_sleep.h"
#include "power.hpp"

// An inverter drives the big one's pin: high while it is held. The small one ties its own to
// ground.
constexpr gpio_num_t bigPin = GPIO_NUM_3, smallPin = GPIO_NUM_0;

// The power chip's registers that say what the big button does to it.
constexpr uint8_t common = 0x10, powerOff = 0x22, holdTime = 0x27;

void buttons::talking(bool on) { power::change(powerOff, 0x02, on ? 0 : 0x02); }

void buttons::start() {
    gpio_config_t pin = {};
    pin.mode = GPIO_MODE_INPUT;
    pin.pin_bit_mask = 1ull << bigPin;
    ESP_ERROR_CHECK(gpio_config(&pin));
    pin.pin_bit_mask = 1ull << smallPin;
    pin.pull_up_en = GPIO_PULLUP_ENABLE;
    ESP_ERROR_CHECK(gpio_config(&pin));

    // Ten seconds on the big button still cut the power, in case Fredo ever hangs. The chip
    // remembers all this, also what a restart left halfway. Bits 0 and 1 of the first
    // register are orders (restart, turn off): always 0.
    power::change(common, 0x07, 0);
    power::change(holdTime, 0, 0x0c);
    talking(false);
}

bool buttons::big() { return gpio_get_level(bigPin); }
bool buttons::small() { return !gpio_get_level(smallPin); }

void buttons::sleep() {
    // Still held, it would wake him right away.
    for (int up = 0; up < 5; up = small() ? 0 : up + 1) vTaskDelay(pdMS_TO_TICKS(20));
    // The naps leave their alarm on, and it would turn him on again.
    power::noNaps();
    ESP_ERROR_CHECK(esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_ALL));
    ESP_ERROR_CHECK(esp_sleep_enable_ext0_wakeup(smallPin, 0));
    rtc_gpio_pullup_en(smallPin);
    rtc_gpio_pulldown_dis(smallPin);
    esp_deep_sleep_start();
}
