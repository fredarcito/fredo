#pragma once
#include "ui.hpp"
#include "adaptive.hpp"
#include <src/draw/lv_draw_private.h>
#include <src/misc/lv_area_private.h>
#include <src/misc/lv_text_private.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>

// What paints most of the pixels lives in the chip's own memory: the rest of the code
// runs from the PSRAM, and both cores wait whenever it is not in their shared cache.
// Only for functions of a .cpp: the linker cannot place an inline one there.
// While painting, no `static` may need code to start either: on the board each use of
// one takes a lock, not only the first (firmware/native/run.sh --test checks it).
// That memory is scarce, and the Wi-Fi needs some: a large table goes to the PSRAM.
#ifdef ESP_PLATFORM
#include "esp_attr.h"
#define FREDO_HOT IRAM_ATTR __attribute__((noinline))
#define FREDO_LARGE EXT_RAM_BSS_ATTR
#else
#define FREDO_HOT
#define FREDO_LARGE
#endif

namespace fredo {
using Color = uint32_t;
constexpr Color inkBlack = 0x040506, paper = 0xfff3dd, gel = 0x002632, gelEdge = 0x116875;
constexpr Color popAqua = 0x12e6d9, popGold = 0xffcb35, popCoral = 0xff6264, iconDisc = 0x103a44;
constexpr Color surface = 0x0d2030, surfaceEdge = 0x285067;
constexpr float pi = 3.14159265f, k = Ui::size / 404.f;
struct Point {
    float x, y;
};
inline float sat(float t) {
    return std::clamp(t, 0.f, 1.f);
}
inline float smooth(float t) {
    t = sat(t);
    return t * t * (3 - 2 * t);
}
inline float lerp(float a, float b, float t) {
    return a + (b - a) * t;
}
// `t` from 0, all `a`, to 256, all `b`.
inline Color mix256(Color a, Color b, unsigned t) {
    const unsigned u = 256 - t;
    return ((((a & 0xff00ff) * u + (b & 0xff00ff) * t) >> 8) & 0xff00ff) |
           ((((a & 0xff00) * u + (b & 0xff00) * t) >> 8) & 0xff00);
}
inline Color mix(Color a, Color b, float amount) {
    // Most pixels are flat: leave before the float conversion.
    if (amount <= 0) return a;
    if (amount >= 1) return b;
    return mix256(a, b, unsigned(amount * 256));
}
#ifdef FREDO_FLOATING
inline Ui::Pixel pack(Color c) { return c | 0xff000000u; }
inline Color unpack(Ui::Pixel c) { return c & 0xffffffu; }
#else
// The board paints in its panel's byte order, so nothing has to swap the stripes.
inline uint16_t wire(uint16_t c) {
#ifdef ESP_PLATFORM
    return uint16_t(c << 8 | c >> 8);
#else
    return c;
#endif
}
inline uint16_t pack(Color c) {
    return wire(((c >> 8) & 0xf800) | ((c >> 5) & 0x7e0) | ((c >> 3) & 31));
}
inline Color unpack(uint16_t c) {
    c = wire(c);
    return ((c & 0xf800) << 8) | ((c & 0x7e0) << 5) | ((c & 31) << 3);
}

#endif

// Two pixels of the board at once.
typedef uint32_t __attribute__((may_alias)) Pair;
// A run of one color.
inline void flood(Ui::Pixel *at, int n, Ui::Pixel ink) {
#ifdef FREDO_FLOATING
    std::fill_n(at, n, ink);
#else
    if (n > 0 && (uintptr_t(at) & 2))
        *at++ = ink, --n;
    auto *pair = reinterpret_cast<Pair *>(at);
    const uint32_t inks = ink * 0x10001u;
    for (; n >= 8; n -= 8, pair += 4)
        pair[0] = pair[1] = pair[2] = pair[3] = inks;
    for (; n >= 2; n -= 2)
        *pair++ = inks;
    if (n > 0)
        *reinterpret_cast<Ui::Pixel *>(pair) = ink;
#endif
}

// The columns outside the round screen at each side of a row.
extern const struct Corners {
    int16_t pad[Ui::size];
    Corners();
} corners;

// Where the edges of a polygon cross a few rows, from left to right.
struct Crossings {
    static constexpr int rows = 16, most = 16;
    float at[rows][most];
    uint8_t used[rows];
    void find(const Point *p, int n, int start, int end);
};

// Scanline drawing, clipped to one stripe of the screen at a time (the pet draws
// its whole canvas as a single stripe). No SDL or platform graphics calls.
struct Raster {
    Ui::Pixel *data;             // where pixel (0, 0) of the screen would be
    int stride = Ui::size;       // pixels per row of the stripe
    Ui::Box clip{0, 0, Ui::size, Ui::size};
    lv_layer_t *layer = nullptr; // LVGL's stripe, for text; null on the pet's canvas
    // Dry run: paint nothing, only add up the area the frame will touch.
    bool dry = false;
    Ui::Box box{};
    float bodyOpacity = 1;
#ifdef FREDO_FLOATING
    Adaptive *layout = nullptr;
    uint8_t *eyeMask = nullptr;
#else
    static constexpr Adaptive *layout = nullptr;
#endif
    static constexpr int N = Ui::size;
#ifdef FREDO_FLOATING
    bool masked() const { return eyeMask; }
#else
    static constexpr bool masked() { return false; }
#endif
    // Whether anything inside these bounds shows in this stripe.
    bool covers(float x0, float y0, float x1, float y1) {
        if (dry) {
            box.add(std::max(0, int(x0) - 1), std::max(0, int(y0) - 1), std::min(N, int(x1) + 2), std::min(N, int(y1) + 2));
            return false;
        }
        return x0 <= clip.x1 && x1 >= clip.x0 - 1 && y0 <= clip.y1 && y1 >= clip.y0 - 1;
    }
    // Solid, half-open run of a row.
    void span(int y, int from, int to, Ui::Pixel ink) {
        from = std::max(from, clip.x0);
        to = std::min(to, clip.x1);
        if (y >= clip.y0 && y < clip.y1 && from < to)
            flood(data + y * stride + from, to - from, ink);
    }
    void pixel(int x, int y, Color c, float a = 1) {
        if (x < clip.x0 || x >= clip.x1 || y < clip.y0 || y >= clip.y1 || a <= 0)
            return;
        blend(x, y, c, a);
    }
    // For loops that already stay inside the clip.
    void blend(int x, int y, Color c, float a) {
        auto &dest = data[y * stride + x];
#ifdef FREDO_FLOATING
        if (eyeMask) {
            auto &coverage = eyeMask[y*N+x];
            if (!coverage) {
                coverage = uint8_t(255 * sat(a));
                dest = pack(c);
                return;
            }
            coverage += uint8_t((255-coverage) * sat(a));
        }
#endif
        dest = pack(a >= 1 ? c : mix(unpack(dest), c, a));
    }
    // The same with the amount from 0 to 256, for the inner loops.
    void blend256(int x, int y, Color c, unsigned t) {
#ifdef FREDO_FLOATING
        blend(x, y, c, t / 256.f);
#else
        auto &dest = data[y * stride + x];
        dest = pack(t >= 256 ? c : mix256(unpack(dest), c, t));
#endif
    }
    void circle(float x, float y, float r, Color c, float opacity = 1);
    // A level line of `count` + 1 dots, each pixel blended once with what they add up to.
    void bar(float x, float end, float y, float r, int count, Color c, float opacity);
    void line(float x, float y, float x2, float y2, float radius, Color c, float opacity = 1) {
        const int count = 1 + int(std::max(std::abs(x2 - x), std::abs(y2 - y)) * k);
        const float reach = radius * k + 2;
        if (!covers(std::min(x, x2) * k - reach, std::min(y, y2) * k - reach, std::max(x, x2) * k + reach, std::max(y, y2) * k + reach))
            return;
        if (std::abs(y2 - y) < .001f && count > 4)
            return bar(std::min(x, x2) * k, std::max(x, x2) * k, y * k, radius * k, count, c, opacity);
        // Only the dots that show in this stripe.
        int first = 0, last = count;
        if (const float rise = (y2 - y) * k; std::abs(rise) > 1) {
            const float a = (clip.y0 - reach - y * k) / rise, b = (clip.y1 + reach - y * k) / rise;
            first = std::max(0, int(std::min(a, b) * count) - 1);
            last = std::min(count, int(std::max(a, b) * count) + 1);
        }
        for (int i = first; i <= last; i++) {
            float t = float(i) / count;
            circle(lerp(x, x2, t), lerp(y, y2, t), radius, c, opacity);
        }
    }
    // A full ring blended once per pixel, so a translucent ring stays even.
    void ring(float x, float y, float r, float width, Color c, float opacity = 1) {
        x *= k;
        y *= k;
        r *= k;
        width *= k;
        const float outer = r + width + 1;
        if (!covers(x - outer, y - outer, x + outer, y + outer))
            return;
        for (int j = std::max(clip.y0, int(y - outer)); j < clip.y1 && j <= y + outer; ++j)
            for (int i = std::max(clip.x0, int(x - outer)); i < clip.x1 && i <= x + outer; ++i) {
                const float d = std::hypot(i - x, j - y);
                pixel(i, j, c, opacity * sat(width * .5f + .5f - std::abs(d - r)));
            }
    }
    void arc(float x, float y, float r, float start, float end, float width, Color c) {
        const int steps = 1 + int(std::abs(end - start) * r * k);
        // Dots are a pixel apart: a run of them is no farther from its first than its count.
        constexpr int run = 24;
        for (int at = 0; at <= steps; at += run) {
            float a = lerp(start, end, float(at) / steps);
            const float px = (x + std::cos(a) * r) * k, py = (y + std::sin(a) * r) * k, reach = run + width * k + 2;
            if (!covers(px - reach, py - reach, px + reach, py + reach))
                continue;
            for (int i = at; i <= steps && i < at + run; i++) {
                a = lerp(start, end, float(i) / steps);
                circle(x + std::cos(a) * r, y + std::sin(a) * r, width, c);
            }
        }
    }
    void mask(const uint8_t *alpha, float x, float y, float side, Color c, float opacity = 1);
    // Even-odd fill also covers the upper and lower lobes of the jelly.
    template <class Paint> void polygon(Point *p, int n, Paint paint) {
        for (int i = 0; i < n; i++)
            p[i] = {p[i].x * k, p[i].y * k};
        scan(p, n, paint);
    }
    // Points in pixels. A sideways polygon (the rim over an open app) scans columns.
    template <class Paint> void scan(const Point *p, int n, Paint paint, bool sideways = false) {
        float lo = N, hi = 0, first = N, last = 0;
        for (int i = 0; i < n; i++) {
            lo = std::min(lo, p[i].y);
            hi = std::max(hi, p[i].y);
            first = std::min(first, p[i].x);
            last = std::max(last, p[i].x);
        }
        if (sideways ? !covers(lo, first - 1, hi, last + 1) : !covers(first - 1, lo, last + 1, hi))
            return;
        const int from = std::max(sideways ? clip.x0 : clip.y0, int(std::ceil(lo)));
        const int to = std::min(sideways ? clip.x1 : clip.y1, int(hi) + 1);
        Crossings row;
        for (int start = from; start < to; start += Crossings::rows) {
            const int end = std::min(to, start + Crossings::rows);
            row.find(p, n, start, end);
            for (int y = start; y < end; ++y)
                for (int i = 0; i + 1 < row.used[y - start]; i += 2)
                    paint(y, row.at[y - start][i], row.at[y - start][i + 1]);
        }
    }
    void finishCircle() {
        for (int y = clip.y0; y < clip.y1; y++) {
            const int pad = corners.pad[y];
            span(y, 0, pad, 0);
            span(y, N - pad, N, 0);
        }
    }
};

// LVGL draws text into the same pixels right away, in order with the shapes around it.
struct TextLayer {
    lv_layer_t layer;
    explicit TextLayer(const Raster &r, lv_obj_t *canvas) : canvas_(r.layer ? nullptr : canvas) {
        if (canvas_) {
            lv_canvas_init_layer(canvas_, &layer);
            return;
        }
        // LVGL draws on one core at a time.
        while (busy().test_and_set(std::memory_order_acquire)) {}
        lv_layer_init(&layer);
        layer.draw_buf = r.layer->draw_buf;
        layer.color_format = r.layer->color_format;
        layer.buf_area = r.layer->buf_area;
        layer._clip_area = layer.phy_clip_area = {r.clip.x0, r.clip.y0, r.clip.x1 - 1, r.clip.y1 - 1};
    }
    ~TextLayer() {
        if (canvas_) {
            lv_canvas_finish_layer(canvas_, &layer);
            return;
        }
        while (layer.draw_task_head) {
            lv_draw_dispatch_wait_for_request();
            lv_draw_dispatch_layer(lv_display_get_default(), &layer);
        }
        busy().clear(std::memory_order_release);
    }
    TextLayer(const TextLayer &) = delete;
    // Keeps the stripe's own bounds.
    void clip(const lv_area_t &area) {
        if (!lv_area_intersect(&layer._clip_area, &layer._clip_area, &area))
            layer._clip_area = {0, 0, -1, -1};
    }
  private:
    static std::atomic_flag &busy() {
        static std::atomic_flag flag;
        return flag;
    }
    lv_obj_t *canvas_;
};

// Whether inkText() can draw it: every letter in the font, and no color commands.
inline bool plainText(const char *text, const lv_font_t *font) {
#ifdef FREDO_FLOATING
    return false;
#else
    lv_font_glyph_dsc_t g;
    for (uint32_t at = 0; text[at];) {
        uint32_t letter, next;
        lv_text_encoded_letter_next_2(text, &letter, &next, &at);
        if (letter != '\n' && letter != '\r' && (!lv_font_get_glyph_dsc(font, &g, letter, next) || g.format != LV_FONT_GLYPH_FORMAT_A4 || g.stride))
            return false;
    }
    return true;
#endif
}
#ifndef FREDO_FLOATING
// Same layout and blending as lv_draw_label, but it only visits the rows of the stripe
// and needs no buffers, so both cores can run it.
void inkText(Raster &r, const lv_draw_label_dsc_t &d, const lv_area_t &area, int top, int bottom);
#endif
} // namespace fredo
