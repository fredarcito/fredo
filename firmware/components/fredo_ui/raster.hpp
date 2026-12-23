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
inline Color mix(Color a, Color b, float amount) {
    // Most pixels are flat: leave before the float conversion.
    if (amount <= 0) return a;
    if (amount >= 1) return b;
    const unsigned t = unsigned(sat(amount) * 256), u = 256 - t;
    return ((((a & 0xff00ff) * u + (b & 0xff00ff) * t) >> 8) & 0xff00ff) |
           ((((a & 0xff00) * u + (b & 0xff00) * t) >> 8) & 0xff00);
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
            std::fill(data + y * stride + from, data + y * stride + to, ink);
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
    void circle(float x, float y, float r, Color c, float opacity = 1) {
        x *= k;
        y *= k;
        r *= k;
        if (r <= 0 || !covers(x - r - 1, y - r - 1, x + r + 1, y + r + 1))
            return;
        const auto solid = pack(c);
        constexpr float edge = .65f;
        const float outer = r + edge, inner = std::max(0.f, r - edge);
        const float inv = 1.f / (4 * r * edge);
        // Fill the solid span in bulk and smooth only the thin circular boundary.
        for (int j = std::max(clip.y0, int(std::ceil(y - outer))); j < clip.y1 && j <= y + outer; ++j) {
            const float dy2 = (j - y) * (j - y);
            const float extent = std::sqrt(std::max(0.f, outer * outer - dy2));
            const int left = std::max(clip.x0, int(std::ceil(x - extent)));
            const int end = std::min(clip.x1, int(std::floor(x + extent)) + 1);
            if (left >= end)
                continue;
            int i = left;
            auto fringe = [&](int col) {
                const float d2 = (col - x) * (col - x) + dy2;
                pixel(col, j, c, opacity * sat(.5f + (r * r - d2) * inv));
            };
            if (dy2 < inner * inner && opacity >= 1) {
                const float dx = std::sqrt(inner * inner - dy2);
                const int a = std::clamp(int(std::ceil(x - dx)), left, end);
                const int b = std::clamp(int(std::floor(x + dx)) + 1, a, end);
                for (; i < a; ++i)
                    fringe(i);
                std::fill(data + j * stride + a, data + j * stride + b, solid);
                i = b;
            }
            for (; i < end; ++i)
                fringe(i);
        }
    }
    // A level line of `count` + 1 dots, each pixel blended once with what they add up to.
    void bar(float x, float end, float y, float r, int count, Color c, float opacity) {
        constexpr float edge = .65f;
        const float outer = r + edge, inv = 1.f / (4 * r * edge), gap = (end - x) / count;
        const int left = std::max(clip.x0, int(std::ceil(x - outer))), right = std::min(clip.x1 - 1, int(end + outer));
        for (int j = std::max(clip.y0, int(std::ceil(y - outer))); j < clip.y1 && j <= y + outer; ++j) {
            const float in = r * r - (j - y) * (j - y);
            // What stays uncovered `at` pixels from the first dot.
            auto open = [&](float at) {
                float rest = 1;
                const int last = std::min(count, int((at + outer) / gap));
                for (int i = std::max(0, int((at - outer) / gap)); i <= last && rest > .002f; ++i)
                    rest *= 1 - opacity * sat(.5f + (in - (i * gap - at) * (i * gap - at)) * inv);
                return rest;
            };
            const int a = std::clamp(int(std::ceil(x + outer)) + 1, left, right + 1);
            const int b = std::clamp(int(end - outer) - 1, a, right + 1);
            for (int i = left; i < a; ++i)
                pixel(i, j, c, 1 - open(i - x));
            if (a < b) {
                const float cover = 1 - open((end - x) * .5f);
                if (cover > .99f)
                    span(j, a, b, pack(c));
                else
                    for (int i = a; i < b; ++i)
                        pixel(i, j, c, cover);
            }
            for (int i = b; i <= right; ++i)
                pixel(i, j, c, 1 - open(i - x));
        }
    }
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
    void mask(const uint8_t *alpha, float x, float y, float side, Color c, float opacity = 1) {
        // Map pixel centers to the mask without rounding the animated center or size.
        // Fixed-point bilinear weights keep the inner loop integer-only until blending.
        x *= k;
        y *= k;
        side *= k;
        if (side < 1 || !covers(x - side * .5f, y - side * .5f, x + side * .5f, y + side * .5f))
            return;
        constexpr int n = Ui::iconSize, unit = 256;
        const float scale = n * unit / side;
        const int step = int(scale + .5f);
        const int left = std::max(0, int(std::ceil(x - side * .5f)));
        const int top = std::max(0, int(std::ceil(y - side * .5f)));
        const int u0 = int((n - 1) * unit * .5f + (left - x) * scale + .5f);
        int v = int((n - 1) * unit * .5f + (top - y) * scale + .5f);
        for (int j = top; j < N && v < (n - 1) * unit; ++j, v += step) {
            if (v < 0 || j < clip.y0)
                continue;
            if (j >= clip.y1)
                break;
            const auto *row = alpha + (v >> 8) * n;
            const int fy = v & 255;
            int u = u0;
            for (int i = left; i < N && u < (n - 1) * unit; ++i, u += step) {
                if (u < 0)
                    continue;
                const auto *p = row + (u >> 8);
                const int fx = u & 255;
                const int a = p[0] * (unit - fx) + p[1] * fx;
                const int b = p[n] * (unit - fx) + p[n + 1] * fx;
                const int coverage = a * (unit - fy) + b * fy;
                if (coverage)
                    pixel(i, j, c, opacity * coverage * (1.f / (255 * unit * unit)));
            }
        }
    }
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
        const int to = std::min(sideways ? clip.x1 - 1 : clip.y1 - 1, int(hi));
        // Only the edges that reach these rows.
        uint8_t edges[128];
        int used = 0;
        for (int i = 0, j = n - 1; i < n; j = i++)
            if (std::min(p[i].y, p[j].y) <= to && std::max(p[i].y, p[j].y) >= from)
                edges[used++] = uint8_t(i);
        for (int y = from; y <= to; y++) {
            float hits[16];
            int m = 0;
            for (int e = 0; e < used && m < 16; e++) {
                const int i = edges[e];
                const auto a = p[i ? i - 1 : n - 1], b = p[i];
                if ((a.y > y) == (b.y > y))
                    continue;
                float x = lerp(a.x, b.x, (y - a.y) / (b.y - a.y));
                int h = m++;
                while (h && hits[h - 1] > x) {
                    hits[h] = hits[h - 1];
                    --h;
                }
                hits[h] = x;
            }
            for (int i = 0; i + 1 < m; i += 2)
                paint(y, hits[i], hits[i + 1]);
        }
    }
    void finishCircle() {
        for (int y = clip.y0; y < clip.y1; y++) {
            float d = y + .5f - N * .5f;
            int pad = int(N * .5f - std::sqrt(N * N * .25f - d * d) + .5f);
            span(y, 0, pad, 0);
            span(y, N - pad, N, 0);
        }
    }
};

// LVGL draws text into the same pixels right away, in order with the shapes around it.
struct TextLayer {
    lv_layer_t layer;
    explicit TextLayer(const Raster &r, lv_obj_t *canvas) : canvas_(r.layer ? nullptr : canvas), owner_(canvas) {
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
            lv_draw_dispatch_layer(lv_obj_get_display(owner_), &layer);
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
    lv_obj_t *canvas_, *owner_;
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
inline void inkText(Raster &r, const lv_draw_label_dsc_t &d, const lv_area_t &area, int top, int bottom) {
    const auto *font = d.font;
    top = std::max(top, r.clip.y0);
    bottom = std::min(bottom, r.clip.y1);
    lv_text_attributes_t attributes{};
    attributes.max_width = lv_area_get_width(&area);
    attributes.text_flags = d.flag;
    const uint16_t ink = lv_color_to_u16(d.color);
    const auto solid = wire(ink);
    int y = area.y1;
    for (const char *line = d.text; *line && y < bottom; y += font->line_height) {
        const uint32_t length = lv_text_get_next_line(line, LV_TEXT_LEN_MAX, font, nullptr, &attributes);
        if (y + font->line_height + 8 > top) {
            int x = area.x1;
            if (d.align == LV_TEXT_ALIGN_CENTER)
                x += (attributes.max_width - lv_text_get_width(line, length, font, &attributes)) / 2;
            else if (d.align == LV_TEXT_ALIGN_RIGHT)
                x += attributes.max_width - lv_text_get_width(line, length, font, &attributes);
            for (uint32_t at = 0; at < length;) {
                uint32_t letter, next;
                lv_text_encoded_letter_next_2(line, &letter, &next, &at);
                lv_font_glyph_dsc_t g{};
                if (!lv_font_get_glyph_dsc(font, &g, letter, next))
                    continue;
                const int left = x + g.ofs_x, y0 = y + font->line_height - font->base_line - g.box_h - g.ofs_y;
                x += g.adv_w;
                const int from = std::max(top, y0), to = std::min<int>(bottom, y0 + g.box_h);
                const int a = std::max(r.clip.x0, left), b = std::min<int>(r.clip.x1, left + g.box_w);
                if (from >= to || a >= b)
                    continue;
                g.req_raw_bitmap = 1;
                const auto *bits = static_cast<const uint8_t *>(g.resolved_font->get_glyph_bitmap(&g, nullptr));
                if (!bits)
                    continue;
                for (int j = from; j < to; ++j) {
                    auto *row = r.data + j * r.stride;
                    int nibble = (j - y0) * g.box_w + a - left;
                    for (int i = a; i < b; ++i, ++nibble) {
                        const int v = nibble & 1 ? bits[nibble >> 1] & 15 : bits[nibble >> 1] >> 4;
                        if (!v)
                            continue;
                        const int mask = d.opa >= LV_OPA_MAX ? v * 17 : LV_OPA_MIX2(v * 17, d.opa);
                        row[i] = mask == 255 ? solid : wire(lv_color_16_16_mix(ink, wire(row[i]), uint8_t(mask)));
                    }
                }
            }
        }
        line += length;
    }
}
#endif
} // namespace fredo
