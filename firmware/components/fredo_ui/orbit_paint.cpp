#include "orbit.hpp"
#include "raster.hpp"
#include "write.hpp"
#include <algorithm>
#include <cmath>
#include <iterator>

// How ORBIT looks. Both cores run it, each on its own strips: it changes nothing.
namespace fredo {
namespace {
constexpr float middle = 202, turn = 2 * pi;
constexpr Color cyan = 0x19e3ff, line = 0x17627f, white = 0xffffff, orange = 0xff8a1f, crater = 0xa84a08,
                bright = 0xb9ff4d, green = 0x4fdc1f, quiet = 0x8fb4c8, unlit = 0x0b3038, red = 0xff5a3c;

// The planet, painted once: its glow takes too long for every frame. Small, for the game,
// and the horizon of the last page.
constexpr float glow = 26, horizonTop = 272, horizonAt = 484, horizonSize = 172;
constexpr int side = int(2 * (Orbit::planet + glow) * k) + 2, rows = Ui::size - int(horizonTop * k);
FREDO_LARGE Ui::Pixel globe[side * side];
FREDO_LARGE Ui::Pixel horizon[Ui::size * rows];
bool ready;

// `u` and `v` from its middle, where 1 is its edge; `soft`, how far its glow reaches.
Color planetAt(float u, float v, float soft, float zoom) {
    const float d = std::sqrt(u * u + v * v);
    if (d >= 1 + soft) return 0;
    if (d > 1) {
        const float t = 1 - (d - 1) / soft;
        return mix(0, 0x0f8dff, .75f * t * t * t);
    }
    const float a = u * zoom, b = v * zoom;
    const float land = std::sin(3.1f * a + 1.9f * std::sin(2.4f * b + .6f)) + std::sin(4.3f * b - .8f + 1.4f * std::sin(2.7f * a));
    const float lit = sat(.55f - .35f * u - .5f * v);
    Color c = mix(0x04103f, 0x0c3fae, lit);
    c = mix(c, 0x2587f2, sat((land - .62f) * 9) * (.35f + .5f * lit));
    const float edge = d * d;
    return mix(c, 0x35d6ff, edge * edge * edge * edge * edge * (.55f + .45f * lit));
}
// Few shades fit in the panel's colors: a little grain hides their steps.
Ui::Pixel grain(Color c, int x, int y) {
    if (!c) return 0;
    static constexpr uint8_t bayer[4][4] = {{0, 8, 2, 10}, {12, 4, 14, 6}, {3, 11, 1, 9}, {15, 7, 13, 5}};
    const int more = bayer[y & 3][x & 3];
    auto up = [&](int shift, int part) { return std::min(255, int(c >> shift & 255) + more * part / 16); };
    return pack(Color(up(16, 8) << 16 | up(8, 4) << 8 | up(0, 8)));
}
// A picture as wide as `width`, on what was black.
void blit(Raster &r, const Ui::Pixel *from, int left, int top, int width, int height, float shown) {
    const int x0 = std::max(left, r.clip.x0), x1 = std::min(left + width, r.clip.x1);
    if (x0 >= x1) return;
    for (int y = std::max(top, r.clip.y0); y < std::min(top + height, r.clip.y1); ++y) {
        const auto *row = from + (y - top) * width + x0 - left;
        auto *to = r.data + y * r.stride + x0;
        if (shown >= 1) std::copy_n(row, x1 - x0, to);
        else
            for (int x = 0; x < x1 - x0; ++x) to[x] = row[x] ? pack(mix(0, unpack(row[x]), shown)) : row[x];
    }
}
void fill(Raster &r, Point *p, int n, Color color) {
    r.polygon(p, n, [&](int y, float left, float right) {
        const int from = int(std::ceil(left + .5f)), to = int(std::floor(right - .5f)) + 1;
        for (int x = int(std::ceil(left - .5f)); x <= right + .5f; ++x)
            if (from < to && x == from) {
                r.span(y, from, to, pack(color));
                x = to - 1;
            } else
                r.pixel(x, y, color, sat(std::min(x - left, right - x) + .5f));
    });
}
void globeAt(Raster &r, float y, float shown) {
    blit(r, globe, int(middle * k) - side / 2, int(y * k) - side / 2, side, side, shown);
}
// An arrow, its nose towards `heading`.
void arrow(Raster &r, float x, float y, float heading, float size, Color color) {
    const float c = std::cos(heading) * size, s = std::sin(heading) * size;
    Point p[] = {{1.35f, 0}, {-.95f, -.95f}, {-.45f, 0}, {-.95f, .95f}};
    for (auto &at : p) at = {x + at.x * c - at.y * s, y + at.x * s + at.y * c};
    fill(r, p, 4, color);
}
void rock(Raster &r, float x, float y, float size, float turned) {
    static constexpr float edge[] = {1.08f, .92f, 1.1f, .95f, 1.02f, .88f, 1.1f, .96f};
    Point p[8];
    for (int i = 0; i < 8; ++i) {
        const float a = turned + i * turn / 8;
        p[i] = {x + size * edge[i] * std::cos(a), y + size * edge[i] * std::sin(a)};
    }
    fill(r, p, 8, orange);
    const float c = std::cos(turned) * size, s = std::sin(turned) * size;
    r.circle(x + .38f * c, y + .38f * s, size * .25f, crater);
    r.circle(x - .4f * c + .25f * s, y - .4f * s - .25f * c, size * .17f, crater);
}
void gem(Raster &r, float x, float y, float size) {
    Point left[] = {{x, y - 1.15f * size}, {x, y + 1.15f * size}, {x - .66f * size, y}};
    Point right[] = {{x, y - 1.15f * size}, {x + .66f * size, y}, {x, y + 1.15f * size}};
    fill(r, right, 3, green);
    fill(r, left, 3, bright);
}
} // namespace

void Orbit::prepare() {
#ifndef FREDO_FLOATING // the pet does not have it
    if (ready) return;
    ready = true;
    const float half = side / 2, radius = planet * k;
    for (int y = 0; y < side; ++y)
        for (int x = 0; x < side; ++x)
            globe[y * side + x] = grain(planetAt((x - half) / radius, (y - half) / radius, glow / planet, 1.25f), x, y);
    const int top = Ui::size - rows;
    for (int y = 0; y < rows; ++y)
        for (int x = 0; x < Ui::size; ++x)
            horizon[y * Ui::size + x] = grain(planetAt((x / k - middle) / horizonSize, ((y + top) / k - horizonAt) / horizonSize, .2f, 3.2f), x, y);
#endif
}

void Orbit::paint(Raster &r, float shown, Text write, void *context) const {
    if (r.dry || shown <= 0) return; // the whole screen changes, and the panel only gets what did
    if (running()) return paintPlay(r, write, context);
    char text[32];
    if (moment_ == Moment::Over) {
        blit(r, horizon, 0, Ui::size - rows, Ui::size, rows, shown);
        write(r, context, "Misión finalizada", 34, middle, 104, white, shown);
        Write(text) << int(score_);
        write(r, context, text, score_ > 99999 ? 68 : 86, middle, 164, white, shown);
        if (record_) Write(text) << "¡Nuevo récord!";
        else Write(text) << "Récord " << int(saved.record);
        write(r, context, text, 22, middle, 216, record_ ? popGold : quiet, shown);
        const Color ink = mix(0, white, shown);
        r.arc(middle, 262, 14, -.9f, turn - 1.75f, 1.8f, ink);
        Point head[] = {{middle + 3, 241}, {middle + 14, 250}, {middle + 1, 255}};
        fill(r, head, 3, ink);
        return;
    }
    // Home. The ship goes behind the planet and comes back.
    constexpr float at = 210, wide = 122, tall = 34, lean = -.2f;
    const float t = float(last_) / 1000.f;
    auto place = [&](float a) {
        const float x = wide * std::cos(a), y = tall * std::sin(a);
        return Point{middle + x * std::cos(lean) - y * std::sin(lean), at + x * std::sin(lean) + y * std::cos(lean)};
    };
    auto hidden = [&](float a, Point p) { return std::sin(a) < 0 && std::hypot(p.x - middle, p.y - at) < planet + 1; };
    globeAt(r, at, shown);
    const float ship = std::fmod(t * 1.3f, turn);
    constexpr int parts = 56;
    for (int i = 0; i < parts; ++i) {
        const float a = ship - (i + 1) * turn / parts, b = ship - i * turn / parts;
        const Point p = place(a), q = place(b);
        if (hidden(a, p) || hidden(b, q)) continue;
        const float tail = sat(1 - i / 16.f);
        r.line(p.x, p.y, q.x, q.y, .8f + 1.6f * tail, mix(0, mix(0x1593b5, cyan, tail), shown));
    }
    if (const Point p = place(ship), next = place(ship + .05f); !hidden(ship, p))
        arrow(r, p.x, p.y, std::atan2(next.y - p.y, next.x - p.x), 10, mix(0, white, shown));
    write(r, context, "ORBIT", 68, middle, 112, white, shown);
    write(r, context, "Tocá para jugar", 34, middle, 288, white, shown);
    if (saved.record) {
        Write(text) << "Récord " << int(saved.record);
        write(r, context, text, 22, middle, 318, quiet, shown);
    }
    write(r, context, saved.touch ? "Control: tocar" : "Control: inclinar", 22, middle, 350, cyan, shown);
}

void Orbit::paintPlay(Raster &r, Text write, void *context) const {
    char text[32];
    globeAt(r, middle, 1);
    for (const float to : lanes) r.arc(middle, middle, to, -pi / 2, 1.5f * pi, .6f, line);
    const bool crash = moment_ == Moment::Crash, empty = energy_ <= 0;
    // What is ahead, over its orbit.
    for (const auto &body : bodies_) {
        if (!body.live) continue;
        const float size = smooth(body.age / .5f) * smooth((body.ahead + .55f) / .22f);
        if (size < .05f) continue;
        const float a = angle_ + body.ahead, x = middle + lanes[body.lane] * std::cos(a), y = middle + lanes[body.lane] * std::sin(a);
        if (body.crystal) gem(r, x, y, crystal * size * (1 + .06f * std::sin(clock_ * 6)));
        else rock(r, x, y, meteor * size, body.turn);
    }
    const float x = middle + trail_[0].x, y = middle + trail_[0].y;
    const bool boosted = boost_ > 0;
    if (!crash) {
        for (int i = trail - 1; i; --i) {
            const float left = 1 - float(i) / trail;
            const auto &a = trail_[i], &b = trail_[i - 1];
            r.line(middle + a.x, middle + a.y, middle + b.x, middle + b.y, (boosted ? 3.6f : 2.2f) * left,
                   mix(0, boosted ? popGold : cyan, left * left));
        }
        if (boosted) r.ring(x, y, 16, 1.6f, popGold, std::min(1.f, boost_ * 3));
    }
    if (!crash || empty)
        arrow(r, x, y, heading(), 11, empty ? 0x5d6b73 : white);
    for (const auto &spark : sparks_)
        if (spark.left > 0) r.circle(middle + spark.x, middle + spark.y, 1 + 2 * std::min(1.f, spark.left * 2), spark.color, sat(spark.left * 3));
    // Energy: ten pieces along the bottom.
    const bool low = energy_ < 25, blink = std::fmod(clock_, .4f) < .2f;
    for (int i = 0; i < 10; ++i) {
        constexpr float from = 142 * pi / 180, each = 10.4f * pi / 180, wide = 9 * pi / 180, in = 177, out = 188;
        const float a = from - i * each, b = a - wide;
        Point p[] = {{middle + in * std::cos(a), middle + in * std::sin(a)}, {middle + out * std::cos(a), middle + out * std::sin(a)},
                     {middle + out * std::cos(b), middle + out * std::sin(b)}, {middle + in * std::cos(b), middle + in * std::sin(b)}};
        const Color on = refused_ > 0 || (low && blink) ? red : low ? orange : cyan;
        fill(r, p, 4, mix(unlit, on, sat(energy_ / 10 - i)));
    }
    {
        Write to(text);
        for (uint32_t least = 1000; least > 1 && score_ < least; least /= 10) to << '0';
        to << int(score_);
    }
    write(r, context, text, 34, middle, 29, white, 1);
    if (moment_ == Moment::Ready) {
        const int left = 3 - int(std::min<uint32_t>(1799, last_ - since_) / 600);
        Write(text) << left;
        write(r, context, text, 68, middle, middle, white, 1);
        write(r, context, saved.touch ? "Tocá y cambiá" : "Quedate quieto", 22, middle, 320, quiet, 1);
    } else if (empty) {
        write(r, context, "Sin energía", 22, middle, middle, white, 1);
    } else if (praise_ > 0) {
        Write(text) << '+' << lapPoints;
        write(r, context, text, 34, middle, middle, white, sat(praise_ * 3));
    }
}
} // namespace fredo
