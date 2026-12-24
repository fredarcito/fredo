#include "raster.hpp"

// The shapes that paint most of the pixels.
namespace fredo {
const Corners corners;
Corners::Corners() {
    constexpr int N = Ui::size;
    for (int y = 0; y < N; ++y) {
        const float d = y + .5f - N * .5f;
        pad[y] = int16_t(N * .5f - std::sqrt(N * N * .25f - d * d) + .5f);
    }
}

FREDO_HOT void Raster::circle(float x, float y, float r, Color c, float opacity) {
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
            if (const float cover = opacity * sat(.5f + (r * r - d2) * inv); cover > 0)
                blend(col, j, c, cover);
        };
        if (dy2 < inner * inner && opacity >= 1) {
            const float dx = std::sqrt(inner * inner - dy2);
            const int a = std::clamp(int(std::ceil(x - dx)), left, end);
            const int b = std::clamp(int(std::floor(x + dx)) + 1, a, end);
            for (; i < a; ++i)
                fringe(i);
            flood(data + j * stride + a, b - a, solid);
            i = b;
        }
        for (; i < end; ++i)
            fringe(i);
    }
}
FREDO_HOT void Raster::bar(float x, float end, float y, float r, int count, Color c, float opacity) {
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
FREDO_HOT void Raster::mask(const uint8_t *alpha, float x, float y, float side, Color c, float opacity) {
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
    const auto strength = unsigned(sat(opacity) * 256);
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
        // Only the columns of the stripe that fall inside the mask.
        int first = std::max(left, clip.x0), u = u0 + (first - left) * step;
        for (; u < 0; ++first)
            u += step;
        for (int i = first; i < clip.x1 && u < (n - 1) * unit; ++i, u += step) {
            const auto *p = row + (u >> 8);
            const int up = p[0] | p[1] << 8, down = p[n] | p[n + 1] << 8;
            if (!(up | down))
                continue;
            const int fx = u & 255;
            const int a = (up & 255) * (unit - fx) + (up >> 8) * fx;
            const int b = (down & 255) * (unit - fx) + (down >> 8) * fx;
            // From 255 * unit * unit to 256.
            const unsigned coverage = unsigned((a * (unit - fy) + b * fy) >> 8) * 257 >> 16;
            if (coverage)
                blend256(i, j, c, coverage * strength >> 8);
        }
    }
}
// Every edge marks where it crosses the rows.
FREDO_HOT void Crossings::find(const Point *p, int n, int start, int end) {
    std::fill_n(used, end - start, uint8_t(0));
    for (int i = 0, j = n - 1; i < n; j = i++) {
        const auto a = p[j], b = p[i];
        const float top = std::min(a.y, b.y), bottom = std::max(a.y, b.y);
        if (bottom <= start || top > end - 1)
            continue;
        const float slope = 1 / (b.y - a.y);
        for (int y = std::max(start, int(std::ceil(top))); y < end && y < bottom; ++y) {
            auto &m = used[y - start];
            if (m == most)
                continue;
            const float x = lerp(a.x, b.x, (y - a.y) * slope);
            auto *row = at[y - start];
            int h = m++;
            for (; h && row[h - 1] > x; --h)
                row[h] = row[h - 1];
            row[h] = x;
        }
    }
}

#ifndef FREDO_FLOATING
FREDO_HOT void inkText(Raster &r, const lv_draw_label_dsc_t &d, const lv_area_t &area, int top, int bottom) {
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
