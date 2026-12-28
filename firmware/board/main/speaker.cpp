#include "speaker.hpp"
#include "bsp/esp-bsp.h"
#include "channels.hpp"
#include "esp_attr.h"
#include "esp_log.h"
#include "esp_opus_dec.h"
#include "esp_random.h"
#include "freertos/idf_additions.h"
#include "freertos/message_buffer.h"
#include <algorithm>
#include <atomic>
#include <cstring>
#include <new>

static const char *TAG = "speaker";
static QueueHandle_t requests;
static std::atomic<int> level{70};
constexpr int idleMs = 2000;

static TaskHandle_t task;

// The voice, packet by packet. Each one starts with the number of its answer, so that what
// was silenced can be told from what comes next.
constexpr size_t mostPacket = 1500;
constexpr int packetSamples = fredo::Voice::rate * 60 / 1000;
static MessageBufferHandle_t packets;
static std::atomic<uint8_t> current; // 0: silenced, or nothing to say
static std::atomic<bool> arriving, waiting; // the second: they paused him
static uint8_t incoming; // only the network's task

class Codec {
public:
    explicit Codec(esp_codec_dev_handle_t device) : device(device) {}
    bool open() {
        if (opened) return true;
        esp_codec_dev_sample_info_t format = {};
        format.bits_per_sample = 16;
        format.channel = 1;
        format.sample_rate = fredo::Voice::rate;
        if (!channels::open(device, &format)) {
            ESP_LOGE(TAG, "could not open the codec");
            return false;
        }
        tuned = -1;
        return opened = true;
    }
    void close() {
        if (opened) channels::close(device);
        opened = false;
    }
    bool isOpen() const { return opened; }
    // False: silent, or it failed.
    bool write(int16_t *samples, int count) {
        const int now = level;
        if (!now) return false;
        if (now != tuned) {
            // The codec spreads 0-100 over 50 dB, mostly too quiet to hear:
            // use its upper half, 2.5 dB per step of the slider.
            esp_codec_dev_set_out_vol(device, 50 + now / 2);
            tuned = now;
        }
        if (esp_codec_dev_write(device, samples, count * int(sizeof *samples)) == ESP_CODEC_DEV_OK) return true;
        ESP_LOGE(TAG, "write failed");
        return false;
    }

private:
    esp_codec_dev_handle_t device;
    bool opened = false;
    int tuned = -1;
};

static void read(Codec &codec) {
    EXT_RAM_BSS_ATTR static uint8_t data[mostPacket + 1];
    EXT_RAM_BSS_ATTR static int16_t samples[packetSamples];
    esp_opus_dec_cfg_t config = ESP_OPUS_DEC_CONFIG_DEFAULT();
    config.sample_rate = fredo::Voice::rate;
    config.channel = 1;
    config.frame_duration = ESP_OPUS_DEC_FRAME_DURATION_60_MS;
    void *decoder = nullptr;
    if (esp_opus_dec_open(&config, sizeof config, &decoder) != ESP_AUDIO_ERR_OK) ESP_LOGE(TAG, "no decoder");
    // A little ahead, so that a slow network is not heard.
    for (int i = 0; arriving && current && i < 40 && xStreamBufferBytesAvailable(packets) < 1600; ++i) vTaskDelay(pdMS_TO_TICKS(10));
    int said = 0, gaps = 0;
    for (bool waited = false;;) {
        for (int ms = 0; waiting && current; ms += 20) { // the amplifier rests in a long pause
            if (ms == idleMs) codec.close();
            vTaskDelay(pdMS_TO_TICKS(20));
        }
        const bool more = arriving; // before looking: its last packet may come in between
        const size_t bytes = xMessageBufferReceive(packets, data, sizeof data, pdMS_TO_TICKS(more ? 80 : 0));
        if (!bytes) {
            if (!more || !current) break;
            gaps += said && !waited;
            waited = true;
            continue;
        }
        waited = false;
        if (data[0] != current || !decoder) continue;
        esp_audio_dec_in_raw_t from = {};
        from.buffer = data + 1;
        from.len = bytes - 1;
        esp_audio_dec_out_frame_t to = {};
        to.buffer = reinterpret_cast<uint8_t *>(samples);
        to.len = sizeof samples;
        esp_audio_dec_info_t info = {};
        if (esp_opus_dec_decode(decoder, &from, &to, &info) != ESP_AUDIO_ERR_OK || !to.decoded_size) continue;
        if (!codec.open() || !codec.write(samples, to.decoded_size / sizeof *samples)) current = 0;
        ++said;
    }
    if (decoder) esp_opus_dec_close(decoder);
    ESP_LOGI(TAG, "read %.1f s aloud, %d gaps%s, stack %u", said * .06f, gaps, current ? "" : ", silenced",
             unsigned(uxTaskGetStackHighWaterMark(nullptr)));
    if (!arriving) current = 0;
    xQueueReset(requests);
}

static void speak(void *) {
    auto *device = static_cast<esp_codec_dev_handle_t>(bsp_audio_codec_speaker_init());
    if (!device) {
        ESP_LOGE(TAG, "no codec: Fredo stays silent");
        vTaskDelete(nullptr);
    }
    auto *room = heap_caps_malloc(sizeof(fredo::Voice), MALLOC_CAP_SPIRAM);
    assert(room);
    auto &voice = *new (room) fredo::Voice;
    static int16_t samples[240]; // 10 ms
    Codec codec(device);
    for (fredo::Sound sound;;) {
        if (!xMessageBufferIsEmpty(packets)) {
            read(codec);
            continue;
        }
        if (!arriving) current = 0;
        if (!xQueueReceive(requests, &sound, 0)) {
            // The amplifier stays on between close sounds, then rests.
            if (!ulTaskNotifyTake(pdTRUE, codec.isOpen() ? pdMS_TO_TICKS(idleMs) : portMAX_DELAY)) codec.close();
            continue;
        }
        if (!codec.open()) continue;
        voice.start(sound, esp_random());
        for (int count; (count = voice.render(samples, 240)) > 0;) {
            std::fill(samples + count, samples + 240, int16_t(0));
            if (!codec.write(samples, 240) || !xMessageBufferIsEmpty(packets)) {
                voice.stop();
                break;
            }
            if (xQueueReceive(requests, &sound, 0))
                voice.start(sound, esp_random());
        }
    }
}

void startSpeaker() {
    requests = xQueueCreate(1, sizeof(fredo::Sound));
    // All of the longest answer, about five minutes: it comes much faster than he says it, and
    // waits here while he is paused.
    packets = xMessageBufferCreateWithCaps(1280 * 1024, MALLOC_CAP_SPIRAM);
    assert(requests && packets);
    // Above the painter on the same core: a late piece would click. Opus wants a deep stack.
    const auto made = xTaskCreatePinnedToCoreWithCaps(speak, "speaker", 32 * 1024, nullptr,
                                                      ESP_LV_ADAPTER_DEFAULT_TASK_PRIORITY + 1, &task, 0, MALLOC_CAP_SPIRAM);
    assert(made == pdPASS);
}
void setVolume(int percent) { level = percent; }
void say(fredo::Sound sound) {
    if (!requests) return;
    xQueueOverwrite(requests, &sound);
    xTaskNotifyGive(task);
}

void aloud::begin() {
    if (!++incoming) ++incoming;
    waiting = false;
    current = incoming;
    arriving = true;
}
void aloud::packet(const void *data, size_t bytes) {
    static uint8_t numbered[mostPacket + 1];
    if (!arriving || !bytes || bytes > mostPacket || current != incoming) return;
    numbered[0] = incoming;
    memcpy(numbered + 1, data, bytes);
    if (!xMessageBufferSend(packets, numbered, bytes + 1, 0)) ESP_LOGW(TAG, "too much to say");
    xTaskNotifyGive(task);
}
void aloud::end() {
    arriving = false;
    if (task) xTaskNotifyGive(task);
}
void aloud::hush() { current = 0; }
void aloud::pause(bool on) { waiting = on; }
bool aloud::paused() { return waiting && current; }
bool aloud::on() { return current != 0; }
