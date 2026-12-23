#include "speaker.hpp"
#include "bsp/esp-bsp.h"
#include "esp_log.h"
#include "esp_random.h"
#include <algorithm>
#include <atomic>

static const char *TAG = "speaker";
static QueueHandle_t requests;
static std::atomic<int> level{70};
constexpr int idleMs = 2000;

static void speak(void *) {
    auto *codec = static_cast<esp_codec_dev_handle_t>(bsp_audio_codec_speaker_init());
    if (!codec) {
        ESP_LOGE(TAG, "no codec: Fredo stays silent");
        vTaskDelete(nullptr);
    }
    esp_codec_dev_sample_info_t format = {};
    format.bits_per_sample = 16;
    format.channel = 1;
    format.sample_rate = fredo::Voice::rate;
    static fredo::Voice voice;
    static int16_t samples[240]; // 10 ms
    bool open = false;
    int tuned = -1;
    for (fredo::Sound sound;;) {
        // The amplifier stays on between close sounds, then rests.
        if (!xQueueReceive(requests, &sound, open ? pdMS_TO_TICKS(idleMs) : portMAX_DELAY)) {
            esp_codec_dev_close(codec);
            open = false;
            continue;
        }
        if (!open) {
            if (esp_codec_dev_open(codec, &format) != ESP_CODEC_DEV_OK) {
                ESP_LOGE(TAG, "could not open the codec");
                continue;
            }
            open = true;
            tuned = -1;
        }
        voice.start(sound, esp_random());
        for (int count; (count = voice.render(samples, 240)) > 0;) {
            const int now = level;
            if (!now) break;
            if (now != tuned) {
                // The codec spreads 0-100 over 50 dB, mostly too quiet to hear:
                // use its upper half, 2.5 dB per step of the slider.
                esp_codec_dev_set_out_vol(codec, 50 + now / 2);
                tuned = now;
            }
            std::fill(samples + count, samples + 240, int16_t(0));
            if (esp_codec_dev_write(codec, samples, sizeof samples) != ESP_CODEC_DEV_OK) {
                ESP_LOGE(TAG, "write failed");
                break;
            }
            if (xQueueReceive(requests, &sound, 0))
                voice.start(sound, esp_random());
        }
    }
}

void startSpeaker() {
    requests = xQueueCreate(1, sizeof(fredo::Sound));
    assert(requests);
    // Above the painter on the same core: a late piece would click.
    const auto made = xTaskCreatePinnedToCore(speak, "speaker", 4 * 1024, nullptr,
                                              ESP_LV_ADAPTER_DEFAULT_TASK_PRIORITY + 1, nullptr, 0);
    assert(made == pdPASS);
}
void setVolume(int percent) { level = percent; }
void say(fredo::Sound sound) {
    if (requests) xQueueOverwrite(requests, &sound);
}
