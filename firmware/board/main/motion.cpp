#include "motion.hpp"
#include "bsp/esp-bsp.h"
#include "esp_log.h"
#include "qmi8658.h"

static const char *TAG = "motion";
static qmi8658_dev_t sensor;
static bool found, on;

void motion::start() {
    esp_err_t error = qmi8658_init(&sensor, bsp_i2c_get_handle(), QMI8658_ADDRESS_HIGH);
    if (error == ESP_OK) error = qmi8658_set_accel_range(&sensor, QMI8658_ACCEL_RANGE_4G);
    if (error == ESP_OK) error = qmi8658_set_accel_odr(&sensor, QMI8658_ACCEL_ODR_250HZ);
    if (error == ESP_OK) error = qmi8658_enable_sensors(&sensor, QMI8658_DISABLE_ALL);
    found = error == ESP_OK;
    if (!found) ESP_LOGW(TAG, "no sensor: %s", esp_err_to_name(error));
}

void motion::update(fredo::Ui &ui) {
    if (!found) return;
    if ((ui.leaning() || ui.shakable()) != on) {
        if (qmi8658_enable_sensors(&sensor, on ? QMI8658_DISABLE_ALL : QMI8658_ENABLE_ACCEL) != ESP_OK) return;
        on = !on;
    }
    float x, y, z;
    if (!on || qmi8658_read_accel(&sensor, &x, &y, &z) != ESP_OK) return;
    if (!ui.leaning()) return ui.shake(x, y, z);
    // The chip sits a quarter turn from the picture: its x points to the top of the screen
    // and its y to the left. It measures what holds it up, the opposite of gravity.
    ui.maze.lean(y, x, z);
    static uint32_t told;
    if (const uint32_t now = lv_tick_get(); now - told > 2000) {
        told = now;
        ESP_LOGI(TAG, "right %.0f, down %.0f, into %.0f mg", double(y), double(x), double(z));
    }
}
