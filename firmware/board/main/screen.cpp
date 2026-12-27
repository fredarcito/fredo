#include "screen.hpp"
#include "bsp/esp-bsp.h"
#include "driver/gpio.h"
#include "esp_heap_caps.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include <src/draw/lv_draw_private.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>

namespace screen {
using fredo::Ui;
constexpr int size = Ui::size, tile = 16, tiles = (size + tile - 1) / tile;
// Strips in internal RAM: five times faster than PSRAM, for the painter and the bus.
constexpr int buffers = 4, bufferBytes = size * tile * int(sizeof(Ui::Pixel));
static Ui *ui;
static esp_lcd_panel_handle_t panel;
static esp_lcd_panel_io_handle_t io;

static uint32_t micros() { return uint32_t(esp_timer_get_time()); }

// --- The panel's scan. It raises its sync line (LCD_TE, on GPIO 13 in the board's
// schematic) for the pause between two scans and drops it when the next one starts.
constexpr gpio_num_t syncPin = GPIO_NUM_13;
constexpr uint32_t pause = 630;
static volatile uint32_t scanAt, scanEvery = 16980; // measured, in microseconds

static void scanStarted(void *) {
    const uint32_t now = micros(), gap = now - scanAt;
    if (gap > 14000 && gap < 20000)
        scanEvery = scanEvery + (int32_t(gap) - int32_t(scanEvery)) / 8;
    scanAt = now;
}

// --- Sending. A task of its own, so no core waits for the bus while there is
// something to paint.
struct Strip {
    Ui::Pixel *pixels; // none: only the brightness changes
    uint16_t x0, y0, x1, y1;
    uint32_t after; // when the scan has passed it
    uint8_t light;
};
static QueueHandle_t empty, ready;
static Ui::Pixel *flying[2];
static unsigned sent, landed;

static bool onLanded(esp_lcd_panel_io_handle_t, esp_lcd_panel_io_event_data_t *, void *) {
    BaseType_t woken = pdFALSE;
    xQueueSendFromISR(empty, &flying[landed++ & 1], &woken);
    return woken;
}

static void setLight(uint8_t light) {
    constexpr int write = 0x02 << 24, brightness = 0x51 << 8;
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_lcd_panel_io_tx_param(io, write | brightness, &light, 1));
}

// The window a strip fills, and its pixels. draw_bitmap() makes five trips to the bus
// for them, and each trip takes as long as eleven columns: this makes three.
static esp_err_t draw(const Strip &strip) {
    constexpr uint8_t write = 0x02, columns = 0x2a, rows = 0x2b;
    constexpr int pixels = 0x32 << 24 | 0x2c << 8, gap = 6; // the panel starts six columns in
    const int x0 = strip.x0 + gap, x1 = strip.x1 + gap - 1, y0 = strip.y0, y1 = strip.y1 - 1;
    const uint8_t across[]{write, 0, columns, 0, uint8_t(x0 >> 8), uint8_t(x0), uint8_t(x1 >> 8), uint8_t(x1)};
    const uint8_t down[]{write, 0, rows, 0, uint8_t(y0 >> 8), uint8_t(y0), uint8_t(y1 >> 8), uint8_t(y1)};
    esp_err_t error = esp_lcd_panel_io_tx_param(io, -1, across, sizeof across);
    if (error == ESP_OK)
        error = esp_lcd_panel_io_tx_param(io, -1, down, sizeof down);
    const size_t bytes = (x1 - x0 + 1) * (y1 - y0 + 1) * sizeof(Ui::Pixel);
    return error == ESP_OK ? esp_lcd_panel_io_tx_color(io, pixels, strip.pixels, bytes) : error;
}

static void send(void *) {
    int light = -1;
    for (Strip strip;;) {
        xQueueReceive(ready, &strip, portMAX_DELAY);
        if (const int32_t early = int32_t(strip.after - micros()); early > 0)
            vTaskDelay(pdMS_TO_TICKS((early + 999) / 1000));
        if (strip.light != light)
            setLight(light = strip.light);
        if (!strip.pixels)
            continue;
        flying[sent++ & 1] = strip.pixels;
        if (draw(strip) != ESP_OK) {
            --sent;
            xQueueSend(empty, &strip.pixels, portMAX_DELAY);
        }
    }
}

// --- Painting.
static uint32_t shown[tiles][tiles]; // what the panel has: a fingerprint of every tile
static uint16_t corner[tiles];       // columns the round glass hides at each side of a strip
static std::atomic<int> next;
static int end;
static uint32_t slot, frame; // when the scan this frame follows starts, and its number
static uint8_t light;
static std::atomic<uint32_t> sentPixels;
static uint32_t waited[2]; // for a free buffer, on each core

typedef uint32_t __attribute__((may_alias)) Pair; // two pixels at once

// A fingerprint per tile of a strip. The chip's vector instructions weigh eight pixels
// each: a row of a tile adds up to one number, and the next row scrambles what was there.
constexpr int readAhead = 48; // bytes they load past the end
static_assert(tile == 16);
static void IRAM_ATTR fingerprint(const Ui::Pixel *pixels, int width, int height, uint32_t *print) {
    alignas(16) static DRAM_ATTR const uint16_t weights[tile] = {
        0x9e37, 0x79b1, 0x85eb, 0xca77, 0xc2b3, 0x27d5, 0xa54f, 0x53c5, 0x6a09, 0xbb67, 0x3c6f, 0x510f, 0x9b05, 0x1f83, 0x5be1, 0xcd19};
    constexpr uint32_t scramble = 0x9e3779b1;
    const int whole = width / tile;
    std::fill_n(print, whole + 1, 1u);
    const uint16_t *load = weights;
    asm volatile("ee.vld.128.ip q4, %0, 16\n ee.vld.128.ip q5, %0, 16" : "+r"(load));
    for (int y = 0; y < height; ++y, pixels += width) {
        // A row starts anywhere: every load joins two aligned blocks.
        const auto *at = pixels;
        asm volatile("ee.ld.128.usar.ip q0, %0, 16\n ee.ld.128.usar.ip q1, %0, 16" : "+r"(at)::"memory");
        for (int i = 0; i < whole; ++i) {
            uint32_t sum;
            asm volatile("ee.zero.accx\n"
                         "ee.src.q.ld.ip q2, %0, 16, q0, q1\n"
                         "ee.src.q.ld.ip q3, %0, 16, q1, q2\n"
                         "ee.vmulas.u16.accx q0, q4\n"
                         "ee.vmulas.u16.accx q1, q5\n"
                         "mv.qr q0, q2\n"
                         "mv.qr q1, q3\n"
                         "rur.accx_0 %1\n"
                         : "+r"(at), "=r"(sum)::"memory");
            print[i] = print[i] * scramble + sum;
        }
        for (int x = whole * tile; x < width; ++x)
            print[whole] = print[whole] * scramble + pixels[x];
    }
}

// Narrows a painted strip to the tiles that differ from the panel's.
static bool IRAM_ATTR changed(const Ui::Pixel *pixels, int row, int height, int x0, int width, int &from, int &to) {
    uint32_t print[tiles + 1];
    const int first = x0 / tile, count = (width + tile - 1) / tile;
    fingerprint(pixels, width, height, print);
    // One strip per frame goes out whole: nothing wrong can stay on the panel.
    const bool all = int(frame % tiles) == row;
    from = count, to = 0;
    for (int i = 0; i < count; ++i) {
        auto &old = shown[row][first + i];
        if (old == print[i] && !all)
            continue;
        old = print[i];
        from = std::min(from, i);
        to = i + 1;
    }
    from *= tile;
    to = std::min(width, to * tile);
    return from < to;
}

// Takes strips from the frame until none is left. Both cores run it.
static void IRAM_ATTR paint() {
    const auto &area = ui->area();
    for (int row; (row = next.fetch_add(1)) < end;) {
        const int y0 = row * tile, y1 = std::min(size, y0 + tile), height = y1 - y0;
        const int x0 = std::max<int>(area.x0, corner[row]) / tile * tile;
        const int x1 = std::min(size, (std::min<int>(area.x1, size - corner[row]) + tile - 1) / tile * tile);
        if (x0 >= x1)
            continue;
        const int width = x1 - x0;
        Ui::Pixel *pixels;
        const uint32_t before = micros();
        xQueueReceive(empty, &pixels, portMAX_DELAY);
        waited[xPortGetCoreID()] += micros() - before;
        lv_draw_buf_t buffer;
        lv_draw_buf_init(&buffer, width, height, LV_COLOR_FORMAT_RGB565_SWAPPED, width * sizeof(Ui::Pixel), pixels, bufferBytes);
        lv_layer_t layer;
        lv_layer_init(&layer);
        layer.draw_buf = &buffer;
        layer.color_format = LV_COLOR_FORMAT_RGB565_SWAPPED;
        layer.buf_area = layer._clip_area = layer.phy_clip_area = {x0, y0, x1 - 1, y1 - 1};
        ui->paint(&layer);
        int from, to;
        if (!changed(pixels, row, height, x0, width, from, to)) {
            xQueueSend(empty, &pixels, portMAX_DELAY);
            continue;
        }
        if (to - from < width) { // the bus takes the rows one after the other
            // By words: the memmove in the chip's ROM goes byte by byte.
            auto *at = reinterpret_cast<Pair *>(pixels);
            for (int y = 0; y < height; ++y)
                for (auto *src = reinterpret_cast<const Pair *>(pixels + y * width + from), *stop = src + (to - from) / 2; src < stop;)
                    *at++ = *src++;
        }
        sentPixels += (to - from) * height;
        const Strip strip{pixels, uint16_t(x0 + from), uint16_t(y0), uint16_t(x0 + to), uint16_t(y1),
                          slot + y1 * (scanEvery - pause) / size, light};
        xQueueSend(ready, &strip, portMAX_DELAY);
    }
}

static TaskHandle_t helper;
static SemaphoreHandle_t helped;
static void (*job)(void *); // what the other core does, if not the strips of a frame
static void *jobWith;
static void help(void *) {
    for (;;) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        job ? job(jobWith) : paint();
        xSemaphoreGive(helped);
    }
}
static void both(void (*work)(void *), void *with) {
    job = work, jobWith = with;
    xTaskNotifyGive(helper);
    work(with);
    xSemaphoreTake(helped, portMAX_DELAY);
    job = nullptr;
}

// --- Frames, one per scan.
constexpr int32_t lead = 3000; // the strips that fit in the buffers before the scan starts
static uint32_t took, busy;
static int64_t painting;
static uint32_t slowest;
static int frames, missed;

bool due(uint32_t &now) {
    const int64_t clock = esp_timer_get_time();
    const uint32_t t = uint32_t(clock), every = scanEvery;
    uint32_t scan = scanAt;
    if (t - scan > 4 * every) // no sync line: keep the pace alone
        scan = slot + (t - slot) / every * every;
    const bool done = int32_t(scan - slot) < int32_t(every / 2); // this scan has its frame
    uint32_t start = done ? scan + every : scan;
    // The scan after it would catch a frame that starts too late, at its first strip or
    // at its last.
    if (!done && (t - scan > every - lead || t - scan + took > 2 * every - pause))
        start = scan + every;
    if (int32_t(start - t) > lead || int32_t(start - slot) < int32_t(every / 2))
        return false;
    if (start - slot < 60000)
        missed += int((start - slot + every / 2) / every) - 1;
    slot = start;
    now = uint32_t((clock + int32_t(start - t)) / 1000);
    return true;
}

static float faded = 1;
void fade(float light) { faded = light; }

void present() {
    const uint32_t start = micros();
    waited[0] = waited[1] = 0;
    // The panel's own brightness dims the resting face. Pixels are gamma 2.2 and this
    // register is linear, so the same dimming needs the exponent.
    const float level = 255 * ui->brightness / 100.f * std::pow(ui->light(), 2.2f) * faded;
    const auto wanted = uint8_t(std::clamp(int(level + .5f), 1, 255));
    if (wanted != light) {
        light = wanted;
        const Strip strip{nullptr, 0, 0, 0, 0, start, light};
        xQueueSend(ready, &strip, portMAX_DELAY);
    }
    ++frame;
    next = ui->area().y0 / tile;
    end = (ui->area().y1 + tile - 1) / tile;
    xTaskNotifyGive(helper);
    paint();
    xSemaphoreTake(helped, portMAX_DELAY);
    took = micros() - start;
    busy = took - waited[xPortGetCoreID()];
    painting += busy;
    slowest = std::max(slowest, busy);
    ++frames;
}

void off() {
    vTaskDelay(pdMS_TO_TICKS(50)); // the last strips
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_lcd_panel_disp_on_off(panel, false));
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_lcd_panel_disp_sleep(panel, true));
}

// The driver's own sleep goes on to deep standby, which loses the panel's memory and
// needs more than a second to come back: these go straight to the panel.
static void command(uint8_t code) {
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_lcd_panel_io_tx_param(io, 0x02 << 24 | code << 8, nullptr, 0));
}

void nap() {
    vTaskDelay(pdMS_TO_TICKS(50)); // the last strips
    command(0x28);
    command(0x10);
}

void on() {
    command(0x11);
    vTaskDelay(pdMS_TO_TICKS(120)); // what the panel takes to wake up
    // Black all over, whatever its memory has now: a frame only sends what it changes.
    for (int row = 0; row < tiles; ++row) {
        const int y0 = row * tile, y1 = std::min(size, y0 + tile);
        Strip strip{nullptr, 0, uint16_t(y0), size, uint16_t(y1), micros(), 1};
        xQueueReceive(empty, &strip.pixels, portMAX_DELAY);
        std::memset(strip.pixels, 0, bufferBytes);
        xQueueSend(ready, &strip, portMAX_DELAY);
    }
    Ui::Pixel *landing[buffers];
    for (auto &pixels : landing) xQueueReceive(empty, &pixels, portMAX_DELAY);
    for (auto &pixels : landing) xQueueSend(empty, &pixels, portMAX_DELAY);
    std::memset(shown, 0, sizeof shown); // the next frame goes out whole
    light = 1;
    // due() compares times of 32 bits: more than 35 minutes after the last frame, that one
    // would seem to be still to come, and no other would ever be painted.
    slot = micros();
    command(0x29);
}

Stats stats() {
    const float n = float(std::max(1, frames));
    const Stats all{frames, missed, painting / 1000.f / n, slowest / 1000.f, sentPixels.exchange(0) / n / (size * size)};
    frames = missed = 0;
    slowest = 0;
    painting = 0;
    return all;
}

lv_display_t *start(Ui &shared) {
    ui = &shared;
    ui->dimsPanel = true;
    ui->both = both;
    const bsp_display_config_t bus = {.max_transfer_sz = bufferBytes};
    ESP_ERROR_CHECK(bsp_display_new(&bus, &panel, &io));
    empty = xQueueCreate(buffers, sizeof(Ui::Pixel *));
    ready = xQueueCreate(buffers + 1, sizeof(Strip));
    helped = xSemaphoreCreateBinary();
    assert(empty && ready && helped);
    for (int row = 0; row < tiles; ++row) {
        // The row of the strip closest to the middle shows the most.
        const float y = std::clamp(size * .5f, float(row * tile), float(std::min(size, (row + 1) * tile))) - size * .5f;
        corner[row] = uint16_t(size * .5f - std::sqrt(size * size * .25f - y * y));
    }
    Ui::Pixel *pixels = nullptr;
    for (int i = 0; i < buffers; ++i) {
        pixels = static_cast<Ui::Pixel *>(heap_caps_calloc(1, bufferBytes + readAhead, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL));
        assert(pixels);
        xQueueSend(empty, &pixels, portMAX_DELAY);
    }
    // The panel wakes up with whatever its memory had.
    for (int row = 0; row < tiles; ++row)
        ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel, 0, row * tile, size, std::min(size, (row + 1) * tile), pixels));
    setLight(0); // also waits for the last strip
    const esp_lcd_panel_io_callbacks_t calls = {.on_color_trans_done = onLanded};
    ESP_ERROR_CHECK(esp_lcd_panel_io_register_event_callbacks(io, &calls, nullptr));

    gpio_config_t sync = {};
    sync.pin_bit_mask = 1ull << syncPin;
    sync.mode = GPIO_MODE_INPUT;
    sync.intr_type = GPIO_INTR_NEGEDGE;
    ESP_ERROR_CHECK(gpio_config(&sync));
    if (const auto made = gpio_install_isr_service(0); made != ESP_ERR_INVALID_STATE) // the touch may have it already
        ESP_ERROR_CHECK(made);
    ESP_ERROR_CHECK(gpio_isr_handler_add(syncPin, scanStarted, nullptr));

    constexpr int priority = ESP_LV_ADAPTER_DEFAULT_TASK_PRIORITY;
    auto made = xTaskCreatePinnedToCore(help, "paint", 8 * 1024, nullptr, priority, &helper, 0);
    assert(made == pdPASS);
    made = xTaskCreatePinnedToCore(send, "screen", 3 * 1024, nullptr, priority + 1, nullptr, 0);
    assert(made == pdPASS);

    // LVGL reads the touch and measures text; it never refreshes this display.
    lv_display_t *display = lv_display_create(size, size);
    assert(display);
    lv_display_delete_refr_timer(display);
    return display;
}
} // namespace screen
