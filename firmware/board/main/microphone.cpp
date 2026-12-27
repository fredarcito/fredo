#include "microphone.hpp"
#include "bsp/esp-bsp.h"
#include "buttons.hpp"
#include "esp_attr.h"
#include "esp_log.h"
#include "esp_opus_enc.h"
#include "freertos/idf_additions.h"
#include "hub.hpp"
#include "recorder.hpp"
#include "voice.hpp"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdlib>

static const char *TAG = "microphone";
constexpr float gain = 30, farGain = 36; // dB: the mouth is close, or around a table
constexpr int packetMs = 60, packet = fredo::Voice::rate * packetMs / 1000;
static TaskHandle_t task;
static std::atomic<bool> wanted, kept, meeting;
static std::string ending; // what the computer hears at the end; written before `wanted` goes off
static std::atomic<float> loud;
float loudness() { return loud; }

// Opus makes the voice 16 times smaller: with a weak Wi-Fi, all of it would arrive late.
static void *startOpus(bool small) {
    esp_opus_enc_config_t config = ESP_OPUS_ENC_CONFIG_DEFAULT();
    config.sample_rate = fredo::Voice::rate;
    config.channel = 1;
    config.bitrate = small ? 16000 : 24000;
    config.frame_duration = ESP_OPUS_ENC_FRAME_DURATION_60_MS;
    config.complexity = 0;
    void *encoder = nullptr;
    if (esp_opus_enc_open(&config, sizeof config, &encoder) != ESP_AUDIO_ERR_OK) ESP_LOGE(TAG, "no encoder");
    return encoder;
}

static void listen(void *) {
    // One of the two. The speaker has the same clock, so the same rate.
    esp_codec_dev_sample_info_t format = {};
    format.bits_per_sample = 16;
    format.channel = 1;
    format.sample_rate = fredo::Voice::rate;
    EXT_RAM_BSS_ATTR static int16_t samples[packet];
    EXT_RAM_BSS_ATTR static uint8_t small[4000];
    esp_codec_dev_handle_t codec = nullptr;
    for (;;) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        if (!wanted) continue;
        const bool records = meeting;
        if (!records) buttons::talking(true);
        if (!codec) codec = bsp_audio_codec_microphone_init();
        void *encoder = startOpus(records);
        int packets = 0, peak = 0;
        if (codec && encoder && esp_codec_dev_open(codec, &format) == ESP_CODEC_DEV_OK) {
            esp_codec_dev_set_in_gain(codec, records ? farGain : gain);
            do {
                if (esp_codec_dev_read(codec, samples, sizeof samples) != ESP_CODEC_DEV_OK) break;
                if (++packets <= 2) continue; // the pop of turning them on
                float power = 0;
                for (const int sample : samples) {
                    peak = std::max(peak, std::abs(sample));
                    power += float(sample) * sample;
                }
                // Recorded one or two meters away, a quiet room is at -56 dB and a voice from -45 to -33.
                const float level = 10 * std::log10(power / packet / (32768.f * 32768.f) + 1e-9f);
                loud = std::clamp((level + 54) / 20, 0.f, 1.f);
                esp_audio_enc_in_frame_t from = {reinterpret_cast<uint8_t *>(samples), sizeof samples};
                esp_audio_enc_out_frame_t to = {small, sizeof small, 0, 0};
                if (esp_opus_enc_process(encoder, &from, &to) != ESP_AUDIO_ERR_OK) continue;
                records ? recorder::hear(small, to.encoded_bytes) : hub::hear(small, to.encoded_bytes);
            } while (wanted);
            esp_codec_dev_close(codec);
        }
        if (encoder) esp_opus_enc_close(encoder);
        if (records) {
            const bool failed = wanted.exchange(false);
            ESP_LOGI(TAG, "recorded %.1f s, at most %d%% loud", packets * packetMs / 1000.f, peak * 100 / 32768);
            recorder::ended(failed);
            continue;
        }
        while (wanted) vTaskDelay(pdMS_TO_TICKS(20)); // it failed: they are still talking
        hub::send(ending);
        buttons::talking(false);
        ESP_LOGI(TAG, "heard %.1f s, at most %d%% loud%s", packets * packetMs / 1000.f, peak * 100 / 32768,
                 kept ? "" : ", forgotten");
    }
}

void startMicrophone() {
    // Opus wants a deep stack.
    const auto made = xTaskCreatePinnedToCoreWithCaps(listen, "microphone", 32 * 1024, nullptr,
                                                      ESP_LV_ADAPTER_DEFAULT_TASK_PRIORITY + 1, &task, 0, MALLOC_CAP_SPIRAM);
    assert(made == pdPASS);
}
void openMicrophone(bool records) {
    meeting = records;
    wanted = true;
    xTaskNotifyGive(task);
}
void endMicrophone(const std::string &message) {
    ending = message; // before it is told to end: then the task reads it
    wanted = false;
}
void closeMicrophone(bool keep) {
    kept = keep;
    endMicrophone(keep ? R"({"type":"talk","state":"end"})" : R"({"type":"talk","state":"cancel"})");
}
