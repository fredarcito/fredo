#include "channels.hpp"
#include "bsp/esp-bsp.h"
#include "driver/i2s_common.h"
#include "esp_log.h"
#include <mutex>

static std::mutex lock; // guards what follows
static int users;
static i2s_chan_handle_t speaker, microphones;

// The board's library keeps the channels to itself: the linker brings it here when it makes them
// (CMakeLists.txt).
extern "C" esp_err_t __real_i2s_new_channel(const i2s_chan_config_t *config, i2s_chan_handle_t *out, i2s_chan_handle_t *in);
extern "C" esp_err_t __wrap_i2s_new_channel(const i2s_chan_config_t *config, i2s_chan_handle_t *out, i2s_chan_handle_t *in) {
    const auto made = __real_i2s_new_channel(config, out, in);
    if (made == ESP_OK && out && in) speaker = *out, microphones = *in;
    return made;
}

static void stop() {
    // Nothing tells whether they run, and one that does not says so as an error.
    constexpr char driver[] = "i2s_common";
    const auto before = esp_log_level_get(driver);
    esp_log_level_set(driver, ESP_LOG_NONE);
    for (const auto one : {speaker, microphones})
        if (one) i2s_channel_disable(one);
    esp_log_level_set(driver, before);
}

void channels::start() {
    std::lock_guard guard(lock);
    ESP_ERROR_CHECK(bsp_audio_init(nullptr));
    assert(speaker && microphones);
    stop();
}

bool channels::open(esp_codec_dev_handle_t device, esp_codec_dev_sample_info_t *format) {
    std::lock_guard guard(lock);
    if (esp_codec_dev_open(device, format) == ESP_CODEC_DEV_OK) return ++users;
    esp_codec_dev_close(device);
    if (!users) stop();
    return false;
}

void channels::close(esp_codec_dev_handle_t device) {
    std::lock_guard guard(lock);
    esp_codec_dev_close(device);
    if (!--users) stop();
}
