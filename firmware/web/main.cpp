// Fredo in the browser: the same fredo_ui code as the board, compiled to
// WebAssembly. JavaScript owns the canvas, the clock, input and the hub socket;
// this file only exposes the UI and the robot to it.
#include "hub.hpp"
#include "robot.hpp"
#include <cstdint>
#include <cstring>
#include <deque>
#include <emscripten/emscripten.h>
#include <string>

using fredo::Ui;
constexpr int size = Ui::size;
static Ui ui;
alignas(64) static uint16_t canvas[Ui::pixels], stripe[size * 32];
alignas(64) static uint8_t rgba[Ui::pixels * 4];
static uint32_t ticks;
static std::deque<std::string> pending;
static fredo::Robot *robot;

EM_JS(void, js_send, (const char *json), { Module.onSend(UTF8ToString(json)); });
EM_JS(void, js_connect, (), { Module.onConnect(); });

namespace hub {
void connect() { js_connect(); }
void send(const std::string &json) { js_send(json.c_str()); }
std::string poll() {
    if (pending.empty()) return {};
    auto data = std::move(pending.front());
    pending.pop_front();
    return data;
}
}

// LVGL flushes RGB565 stripes; convert straight into the RGBA buffer the page draws.
static void flush(lv_display_t *display, const lv_area_t *area, uint8_t *src) {
    const auto *px = reinterpret_cast<const uint16_t *>(src);
    for (int y = area->y1; y <= area->y2; y++)
        for (int x = area->x1; x <= area->x2; x++) {
            const uint16_t c = *px++;
            auto *d = rgba + 4 * (y * size + x);
            d[0] = (c >> 11) * 255 / 31;
            d[1] = ((c >> 5) & 63) * 255 / 63;
            d[2] = (c & 31) * 255 / 31;
            d[3] = 255;
        }
    lv_display_flush_ready(display);
}

extern "C" {
EMSCRIPTEN_KEEPALIVE uint8_t *fredo_init() {
    lv_init();
    lv_tick_set_cb([]() { return ticks; });
    auto display = lv_display_create(size, size);
    lv_display_set_color_format(display, LV_COLOR_FORMAT_RGB565);
    lv_display_set_buffers(display, stripe, nullptr, sizeof stripe, LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_flush_cb(display, flush);
    lv_obj_remove_flag(lv_screen_active(), LV_OBJ_FLAG_SCROLLABLE);
    ui.mount(lv_screen_active(), canvas, 0);
    lv_refr_now(display);
    robot = new fredo::Robot(ui, hub::send);
    hub::connect();
    return rgba;
}
// One animation frame. Returns 1 when the pixels changed.
EMSCRIPTEN_KEEPALIVE int fredo_frame(uint32_t ms) {
    ticks = ms;
    for (int i = 0; i < 16; ++i) {
        auto cmd = hub::poll();
        if (cmd.empty()) break;
        robot->handle(cmd, ticks);
    }
    robot->update(ticks);
    if (!ui.update(ticks)) return 0;
    lv_refr_now(nullptr);
    return 1;
}
EMSCRIPTEN_KEEPALIVE void fredo_receive(const char *json) { pending.emplace_back(json); }
EMSCRIPTEN_KEEPALIVE void fredo_pointer(int kind, int x, int y) {
    if (kind == 0) ui.pointerDown(x, y);
    else if (kind == 1) ui.pointerMove(x, y);
    else ui.pointerUp(x, y);
}
EMSCRIPTEN_KEEPALIVE void fredo_scroll(float pixels) { ui.scroll(pixels); }
EMSCRIPTEN_KEEPALIVE void fredo_action(int action) { ui.action(static_cast<Ui::Action>(action)); }
EMSCRIPTEN_KEEPALIVE void fredo_mailbox() { robot->mailbox(); }
EMSCRIPTEN_KEEPALIVE int fredo_unread() { return int(robot->unread()); }
}
