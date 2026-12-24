#include "potato.hpp"
#include "raster.hpp"
#include <algorithm>
#include <cmath>
#include <iterator>

namespace fredo {
namespace {
// From the gold of palettes.json to a red hotter than its ember.
constexpr Color tones[3][5] = {{0x49300a, 0x160e02, 0x302004, 0xffd43b, 0xfff29a},
                               {0x5a2a10, 0x1c0d03, 0x3c190b, 0xff9a3a, 0xffd980},
                               {0x6e1616, 0x1e0606, 0x4a0f0f, 0xff4a2e, 0xffb27a}};
constexpr uint32_t stillMs = 3000, boomMs = 1400;
constexpr float moving = 120, shaking = 1500; // thousandths of gravity
constexpr float hurry = 2.5f;

void star(Raster &r, float inner, float outer, int points, float turned, Color color) {
    Point p[28];
    for (int i = 0; i < points * 2; ++i) {
        const float a = i * pi / points + turned, reach = i & 1 ? inner : outer;
        p[i] = {202 + reach * std::sin(a), 202 - reach * std::cos(a)};
    }
    r.polygon(p, points * 2, [&](int y, float left, float right) {
        const int from = int(std::ceil(left + .5f)), to = int(std::floor(right - .5f)) + 1;
        for (int x = int(std::ceil(left - .5f)); x <= right + .5f; ++x)
            if (from < to && x == from) {
                r.span(y, from, to, pack(color));
                x = to - 1;
            } else
                r.pixel(x, y, color, sat(std::min(x - left, right - x) + .5f));
    });
}
} // namespace

void Potato::play(uint32_t now, uint32_t seed) {
    auto random = [&] {
        seed = (seed ? seed : 1) * 1664525u + 1013904223u;
        return float(seed >> 8) / float(1 << 24);
    };
    *this = Potato{};
    random();
    fuse_ = shortest + (longest - shortest) * random();
    curve_ = .7f + 1.1f * random();
    moment_ = Moment::Burning;
    since_ = last_ = beat_ = now;
}

void Potato::feel(uint32_t now, float x, float y, float z) {
    const float at[3] = {x, y, z};
    const bool fresh = !felt_ || now - felt_ > 500;
    const float follow = fresh ? 1 : std::min(1.f, float(now - felt_) / 400);
    float force = 0;
    for (int i = 0; i < 3; ++i) {
        still_[i] += (at[i] - still_[i]) * follow;
        force += (at[i] - still_[i]) * (at[i] - still_[i]);
    }
    felt_ = now | 1;
    if (fresh || force > moving * moving) moved_ = now;
    if (force > shaking * shaking) shaken_ = now | 1;
}

Potato::Event Potato::advance(uint32_t now) {
    const uint32_t gone = std::min<uint32_t>(100, now - last_);
    last_ = now;
    if (moment_ == Moment::Boom) {
        if (now - since_ < boomMs) return Event::None;
        moment_ = Moment::Over;
        return Event::Finished;
    }
    if (moment_ != Moment::Burning) return Event::None;
    hurried_ = (felt_ && now - felt_ < 500 && now - moved_ > stillMs) || (shaken_ && now - shaken_ < 600);
    seconds_ += gone / 1000.f;
    burnt_ += gone / 1000.f * (hurried_ ? hurry : 1);
    heat_ = std::pow(std::min(1.f, burnt_ / fuse_), curve_);
    if (burnt_ >= fuse_) {
        moment_ = Moment::Boom;
        since_ = now;
        return Event::Boom;
    }
    const float interval = lerp(950, 170, heat_) * (hurried_ ? .55f : 1);
    const bool beat = now - beat_ >= interval;
    if (beat) beat_ = now, tock_ = !tock_;
    if (beat) glow_ = heat_;
    lit_ = glow_ > .3f && now - beat_ < std::min(120.f, interval * .45f);
    return !beat ? Event::None : tock_ ? Event::Tick : Event::Tock;
}

static Color hue(float heat, int part) {
    const float at = std::min(1.999f, heat * 2);
    return mix(tones[int(at)][part], tones[int(at) + 1][part], at - int(at));
}
void Potato::tone(uint32_t (&colors)[5]) const {
    for (int i = 0; i < 5; ++i) colors[i] = hue(heat_, i);
}

void Potato::paint(Raster &r) {
    if (moment_ == Moment::Boom) {
        if (r.dry) {
            r.covers(0, 0, Ui::size, Ui::size);
            return;
        }
        const float t = float(last_ - since_), grown = smooth(t / 180), swing = .05f * std::sin(t * .018f);
        for (int y = r.clip.y0; y < r.clip.y1; ++y) r.span(y, 0, Ui::size, pack(tones[2][3]));
        star(r, 120 * grown, 205 * grown, 14, swing, tones[1][3]);
        star(r, 92 * grown, 146 * grown, 12, .17f - swing, tones[0][3]);
        return;
    }
    // Lit or not, the dry run says when it changes: the rest of the time only the head moves.
    if (r.dry) {
        if (lit_ != shown_) r.covers(0, 0, Ui::size, Ui::size);
        shown_ = lit_;
    } else if (shown_) {
        const float half = lerp(1.5f, 6, glow_);
        r.arc(202, 202, 201 - half, -pi / 2, 1.5f * pi, half, hue(glow_, 3));
    }
}
} // namespace fredo
