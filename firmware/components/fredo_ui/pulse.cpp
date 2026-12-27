#include "pulse.hpp"
#include "raster.hpp"
#include <cmath>

namespace fredo {
static constexpr Color off = 0x234a60;
// From one side of the head to the other, inside the handle at the bottom.
static void mark(Raster &r, int i, float level, bool quiet, Color c) {
    constexpr float gap = 46 * pi / 180;
    const float a = -pi / 2 + gap + i * (2 * pi - 2 * gap) / (Pulse::marks - 1), dx = std::cos(a), dy = std::sin(a);
    const float outer = quiet ? 196 : 181, inner = outer - 4 - 28 * level;
    r.line(202 + inner * dx, 202 + inner * dy, 202 + outer * dx, 202 + outer * dy, quiet ? 1.6f : 2.4f, c);
}
void Pulse::paintMinute(Raster &r, Color back, float alpha, int second, bool quiet) const {
    const int now = second % marks;
    for (int i = 0; i < marks; ++i) {
        const float level = i > now ? 0 : i == now ? live_ : minute_[i] / 255.f;
        mark(r, i, quiet ? level * .2f : level, quiet, mix(back, i > now ? off : i == now ? paper : popCoral, alpha));
    }
}
void Pulse::paintWhole(Raster &r, Color back, float alpha, float done, Color color) const {
    for (int i = 0; i < marks; ++i)
        mark(r, i, used_ ? whole_[i * used_ / marks] / 255.f : 0, false, mix(back, i < done * marks ? color : off, alpha));
}
void Pulse::paintEmpty(Raster &r, Color back, float alpha) {
    for (int i = 0; i < marks; ++i) mark(r, i, 0, false, mix(back, off, alpha));
}
} // namespace fredo
