#include "raster.hpp"
#include <cstring>

// The shapes that paint most of the pixels.
LV_FONT_DECLARE(fredo22);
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
std::string readable(const std::string &text) {
    std::string out;
    out.reserve(text.size());
    bool gone = false;
    for (uint32_t at = 0; at < text.size();) {
        const uint32_t from = at;
        const auto letter = lv_text_encoded_next(text.c_str(), &at);
        if (at <= from) break;
        if (letter < 0x80) {
            const auto ends = [&](const char *end, size_t n) { return out.size() >= n && !out.compare(out.size() - n, n, end); };
            if (!(letter == ' ' && gone && (out.empty() || ends(" ", 1) || ends("\"", 1) || ends("\n", 1) || ends("\\n", 2))))
            {
                if (gone && ends(" ", 1) && std::strchr(".,;:!?)", int(letter))) out.pop_back();
                out += char(letter);
            }
            gone = false;
            continue;
        }
        lv_font_glyph_dsc_t g{};
        if (letter == 0xa0 || letter == 0x202f || (letter >= 0x2000 && letter <= 0x200a)) out += ' ';
        else if (letter == 0x2011) out += '-';
        else if (lv_font_get_glyph_dsc(&fredo22, &g, letter, 0) && !g.is_placeholder) out.append(text, from, at - from);
        else gone = true;
    }
    return out;
}
FREDO_HOT void Raster::sprite(const Ui::Pixel *picture, int side, float full, float x, float y, float r) {
    x *= k;
    y *= k;
    r *= k;
    full *= k;
    if (r < 1 || !covers(x - r - 2, y - r - 2, x + r + 2, y + r + 2))
        return;
    const bool plain = std::abs(r - full) < .3f; // at its own size its pixels are copied as they are
    if (plain) x = std::round(x), y = std::round(y), r = full;
    const int middle = side / 2, step = plain ? 65536 : int(full / r * 65536);
    const float each = step / 65536.f;
    for (int j = std::max(clip.y0, int(std::ceil(y - r - 1))); j < clip.y1 && j <= y + r + 1; ++j) {
        const float dy = j - y, dy2 = dy * dy;
        const auto *row = picture + std::clamp(int(std::floor(dy * each + middle + .5f)), 0, side - 1) * side;
        const float outer = (r + .5f) * (r + .5f) - dy2, inner = (r - .5f) * (r - .5f) - dy2;
        if (outer <= 0) continue;
        const float reach = std::sqrt(outer), sure = inner > 0 ? std::sqrt(inner) : -1;
        const int a = std::max(clip.x0, int(std::ceil(x - reach))), b = std::min(clip.x1, int(std::floor(x + reach)) + 1);
        const int from = sure < 0 ? b : std::clamp(int(std::ceil(x - sure)), a, std::max(a, b));
        const int to = sure < 0 ? b : std::clamp(int(std::floor(x + sure)) + 1, from, std::max(from, b));
        int u = int(((a - x) * each + middle + .5f) * 65536);
        auto at = [&]() { return row[std::clamp(u >> 16, 0, side - 1)]; };
        auto fringe = [&](int i) { pixel(i, j, unpack(at()), sat(r + .5f - std::sqrt((i - x) * (i - x) + dy2))); };
        int i = a;
        for (; i < from; ++i, u += step) fringe(i);
        if (masked()) for (; i < to; ++i, u += step) blend(i, j, unpack(at()), 1);
        else if (plain && i < to) {
            std::memcpy(data + j * stride + i, row + (u >> 16), (to - i) * sizeof(Ui::Pixel));
            u += (to - i) * step;
            i = to;
        } else for (auto *out = data + j * stride + i; i < to; ++i, u += step) *out++ = at();
        for (; i < b; ++i, u += step) fringe(i);
    }
}
// A row of dots about a pixel apart: what all of them add up to, from 0 to 256, at a pixel
// `along` from the first one and `aside` of the line they follow.
namespace {
struct Stroke {
    static constexpr float edge = .65f;
    static constexpr int steps = 16;
    const float r, opacity, length, outer = r + edge, inv = 1 / (4 * r * edge), dots, dense;
    // Far from the ends only `aside` matters: from where it stops being solid to the outside.
    const float solid = opacity < 1 ? 0 : std::max(0.f, r - edge), scale = steps / (outer - solid);
    float middle[steps + 1]{};
    Stroke(float r, float length, int count, float opacity)
        : r(r), opacity(opacity), length(length), dots(count), dense(count / std::max(.01f, length)) {
        for (int i = 0; i < steps; ++i)
            middle[i] = 256 * (1 - open(length * .5f, solid + i / scale));
    }
    // What stays uncovered, from 0 to 1.
    FREDO_HOT float open(float along, float aside) const {
        const float in = r * r - aside * aside, gap = 1 / dense;
        const float last = std::min(dots, (along + outer) * dense);
        float rest = 1;
        for (float i = std::max(0, int((along - outer) * dense)); i <= last && rest > .002f; ++i)
            rest *= 1 - opacity * sat(.5f + (in - (i * gap - along) * (i * gap - along)) * inv);
        return rest;
    }
    static unsigned cover(float open) { return unsigned(256 * (1 - open) + .5f); }
    unsigned through(float aside) const {
        const float at = (aside - solid) * scale;
        const int i = int(at);
        return at <= 0 ? 256 : i >= steps ? 0 : unsigned(lerp(middle[i], middle[i + 1], at - i) + .5f);
    }
};
} // namespace
FREDO_HOT void Raster::line(float x, float y, float x2, float y2, float radius, Color c, float opacity) {
    x *= k, y *= k, x2 *= k, y2 *= k, radius *= k;
    const float x0 = std::min(x, x2), x1 = std::max(x, x2), y0 = std::min(y, y2), y1 = std::max(y, y2);
    const float reach = radius + 2;
    if (radius <= 0 || !covers(x0 - reach, y0 - reach, x1 + reach, y1 + reach))
        return;
    const float length = std::hypot(x1 - x0, y1 - y0);
    const Stroke stroke(radius, length, 1 + int(std::max(x1 - x0, y1 - y0)), opacity);
    const float outer = stroke.outer;
    if (const bool upright = x0 == x1; upright || y0 == y1) {
        // Between the ends, each of its columns (or rows, when level) is the same all along.
        const float from = upright ? y0 : x0, to = upright ? y1 : x1, middle = upright ? x : y;
        const int body = int(std::ceil(from + outer)), tail = int(std::floor(to - outer));
        const int first = std::max(upright ? clip.y0 : clip.x0, int(std::ceil(from - outer)));
        const int last = std::min((upright ? clip.y1 : clip.x1) - 1, int(std::floor(to + outer)));
        for (int n = std::max(upright ? clip.x0 : clip.y0, int(std::ceil(middle - outer)));
             n < (upright ? clip.x1 : clip.y1) && n <= middle + outer; ++n) {
            const float aside = std::abs(n - middle);
            const unsigned through = stroke.through(aside);
            for (int m = first; m <= last; ++m) {
                const unsigned cover = m < body || m > tail ? Stroke::cover(stroke.open(m - from, aside)) : through;
                upright ? blend256(n, m, c, cover) : blend256(m, n, c, cover);
            }
        }
        return;
    }
    const float ux = (x2 - x) / length, uy = (y2 - y) / length;
    for (int j = std::max(clip.y0, int(std::ceil(y0 - outer))); j < clip.y1 && j <= y1 + outer; ++j) {
        // It crosses each row only for a while.
        const float dy = j - y, middle = x + dy * ux / uy, half = outer / std::abs(uy);
        const float right = std::min(x1 + outer, middle + half);
        for (int i = std::max(clip.x0, int(std::ceil(std::max(x0 - outer, middle - half)))); i < clip.x1 && i <= right; ++i) {
            const float dx = i - x, along = dx * ux + dy * uy, aside = std::abs(dx * uy - dy * ux);
            const bool end = along < outer || along > length - outer;
            blend256(i, j, c, end ? Stroke::cover(stroke.open(along, aside)) : stroke.through(aside));
        }
    }
}
FREDO_HOT void Raster::arc(float x, float y, float r, float start, float end, float width, Color c) {
    x *= k, y *= k, r *= k, width *= k;
    const Point a{std::cos(start), std::sin(start)}, b{std::cos(end), std::sin(end)};
    // Its ends, and the sides of the circle it goes through: left, top, right and bottom.
    float box[] = {std::min(a.x, b.x), std::min(a.y, b.y), std::max(a.x, b.x), std::max(a.y, b.y)};
    for (int side = int(std::ceil(start * 2 / pi)); side * pi / 2 < end; ++side)
        box[(side + 2) & 3] = side & 2 ? -1 : 1;
    const float reach = width + 2;
    if (!covers(x + box[0] * r - reach, y + box[1] * r - reach, x + box[2] * r + reach, y + box[3] * r + reach))
        return;
    const float length = (end - start) * r, half = .5f / r;
    const Stroke stroke(width, length, 1 + int(length), 1);
    const float outer = stroke.outer, hollow = std::max(0.f, r - outer);
    const bool wide = end - start > pi;
    for (int j = std::max(clip.y0, int(std::ceil(y + box[1] * r - outer))); j < clip.y1 && j <= y + box[3] * r + outer; ++j) {
        const float dy = j - y, in = dy * dy - r * r;
        const float far = std::sqrt(std::max(0.f, (r + outer) * (r + outer) - dy * dy));
        const float hole = std::sqrt(std::max(0.f, hollow * hollow - dy * dy));
        // The distance to the circle: this near, two terms of its root are plenty.
        auto aside = [&](float dx) {
            const float off = (dx * dx + in) * half;
            return std::abs(off - off * off * half);
        };
        // A row crosses the ring at the left and at the right of its hole.
        for (const bool right : {false, true}) {
            const int from = std::max(clip.x0, int(std::ceil(x + (right ? hole : -far))));
            const int to = std::min(clip.x1, right ? int(std::floor(x + far)) + 1 : int(std::ceil(x - hole)));
            if (from >= to)
                continue;
            // How far a pixel is past the start and from the end.
            auto past = [&](float dx) { return a.x * dy - a.y * dx; };
            auto left = [&](float dx) { return b.y * dx - b.x * dy; };
            auto inside = [&](float dx) { return wide ? past(dx) >= 0 || left(dx) >= 0 : past(dx) >= 0 && left(dx) >= 0; };
            auto meets = [&](Point end) {
                return std::abs(dy - end.y * r) < outer && from < x + end.x * r + outer && to > x + end.x * r - outer;
            };
            if (!meets(a) && !meets(b)) {
                // Away from the ends, all of it belongs to the arc or none does.
                if (inside((from + to) * .5f - x))
                    for (int i = from; i < to; ++i)
                        blend256(i, j, c, stroke.through(aside(i - x)));
                continue;
            }
            for (int i = from; i < to; ++i) {
                const float dx = i - x, off = aside(dx);
                const bool first = std::abs(past(dx)) < outer && a.x * dx + a.y * dy > 0;
                const bool final = std::abs(left(dx)) < outer && b.x * dx + b.y * dy > 0;
                if (off >= outer || (!first && !final && !inside(dx)))
                    continue;
                if (!first && !final) {
                    blend256(i, j, c, stroke.through(off));
                    continue;
                }
                // On a nearly closed ring both ends meet; on a short arc they are the same dots.
                float open = first ? stroke.open(past(dx), off) : 1;
                if (final && (wide || !first))
                    open *= stroke.open(length - left(dx), off);
                blend256(i, j, c, Stroke::cover(open));
            }
        }
    }
}
FREDO_HOT void Raster::mask(const uint8_t *alpha, float x, float y, float side, Color c, float opacity, int n) {
    // Map pixel centers to the mask without rounding the animated center or size.
    // Fixed-point bilinear weights keep the inner loop integer-only until blending.
    x *= k;
    y *= k;
    side *= k;
    if (side < 1 || !covers(x - side * .5f, y - side * .5f, x + side * .5f, y + side * .5f))
        return;
    constexpr int unit = 256;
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
