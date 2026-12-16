#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#ifdef FREDO_FLOATING
#include <vector>
#endif

namespace fredo {
// Dimensions in the same 404-unit design space as View. Only a floating host
// supplies a coverage plane. The device keeps its fixed RGB565 framebuffer.
struct Adaptive {
    struct Axis {
        float value, speed = 0;
        void approach(float goal, float dt, float stiffness) {
            // Bounded integration, continuous velocity even if a command interrupts a morph.
            while (dt > 0) {
                const float h = std::min(dt, .006f);
                speed += h * (stiffness * stiffness * (goal - value) - 1.52f * stiffness * speed);
                value += h * speed;
                dt -= h;
            }
            if (std::abs(goal - value) < .03f && std::abs(speed) < .4f) {
                value = goal;
                speed = 0;
            }
        }
    };
    uint8_t *alpha;
#ifdef FREDO_FLOATING
    // Cache only the settled body. Eyes, controls and the glint still draw live.
    std::vector<uint32_t> background;
    float cachedWidth = 0, cachedHeight = 0;
    bool cachedBadge = false; // the mailbox badge outside the head widens the window's shape
#endif
    Axis w{140}, h{140}, open{0};
    float x = 202, y = 202, eyesY = 202, width = 140, height = 140, reveal = 0;
    float top() const { return y - height / 2; }
    bool head(float px, float py) const { return std::abs(px - x) < 62 && std::abs(py - eyesY) < 24; }
    void advance(bool active, float targetW, float targetH, uint32_t elapsed) {
        const float dt = std::min<uint32_t>(elapsed, 64) * .001f;
        w.approach(active ? targetW : 140, dt, 23);
        h.approach(active ? targetH : 140, dt, 20);
        open.approach(active ? 1.f : 0.f, dt, 21);
        width = std::clamp(w.value, 130.f, 360.f);
        height = std::clamp(h.value, 130.f, 397.f);
        const float t = std::clamp(open.value, 0.f, 1.f);
        eyesY = y + (31 - height / 2) * t;
        // Keep controls hidden until the body can enclose their hit boxes.
        reveal = active ? std::clamp(1.f - std::max(targetW - width, targetH - height) / 32, 0.f, 1.f) : 0;
    }
};
} // namespace fredo
