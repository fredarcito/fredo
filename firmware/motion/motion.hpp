#pragma once
#include <stdint.h>
#include <stddef.h>

namespace fredo {
struct Key {
    uint16_t ms;
    int8_t x, y, degrees, stretch;
};

struct Pose {
    float x, y, degrees, stretch;
    float scale_x() const { return 1.f - stretch / 135.f; }
    float scale_y() const { return 1.f + stretch / 100.f; }
};

// Clock-relative sampling. On interruption pass the last displayed pose as
// initial, held fixed for the new clip. No frame queue or heap allocations.
template<size_t N>
Pose sample(const Key (&keys)[N], uint32_t elapsed, Pose initial = {}) {
    static_assert(N >= 2);
    if (elapsed >= keys[N-1].ms) return {};
    size_t i = 1;
    while (elapsed >= keys[i].ms) ++i;
    const auto& a = keys[i-1];
    const auto& b = keys[i];
    const float t = float(elapsed - a.ms) / (b.ms - a.ms);
    const float w = t*t*(3.f - 2.f*t);
    auto blend = [w](float from, float to) { return from + (to - from)*w; };
    return {blend(i == 1 ? initial.x : a.x, b.x),
            blend(i == 1 ? initial.y : a.y, b.y),
            blend(i == 1 ? initial.degrees : a.degrees, b.degrees),
            blend(i == 1 ? initial.stretch : a.stretch, b.stretch)};
}
}
