#pragma once
#include "ui.hpp"
#include "adaptive.hpp"
#include <algorithm>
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
    const unsigned t = unsigned(sat(amount) * 256), u = 256 - t;
    return ((((a & 0xff00ff) * u + (b & 0xff00ff) * t) >> 8) & 0xff00ff) |
           ((((a & 0xff00) * u + (b & 0xff00) * t) >> 8) & 0xff00);
}
#ifdef FREDO_FLOATING
inline Ui::Pixel pack(Color c) { return c | 0xff000000u; }
inline Color unpack(Ui::Pixel c) { return c & 0xffffffu; }
#else
inline uint16_t pack(Color c) {
    return ((c >> 8) & 0xf800) | ((c >> 5) & 0x7e0) | ((c >> 3) & 31);
}
inline Color unpack(uint16_t c) {
    return ((c & 0xf800) << 8) | ((c & 0x7e0) << 5) | ((c & 31) << 3);
}

#endif

// Scanline drawing in the shared canvas. No SDL or platform graphics calls.
struct Raster {
    Ui::Pixel *data;
    float bodyOpacity = 1;
#ifdef FREDO_FLOATING
    Adaptive *layout = nullptr;
    uint8_t *eyeMask = nullptr;
#else
    static constexpr Adaptive *layout = nullptr;
#endif
    static constexpr int N = Ui::size;
    void pixel(int x, int y, Color c, float a = 1) {
        if (unsigned(x) >= N || unsigned(y) >= N || a <= 0)
            return;
        auto &dest = data[y * N + x];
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
        if (r <= 0)
            return;
        const auto solid = pack(c);
        constexpr float edge = .65f;
        const float outer = r + edge, inner = std::max(0.f, r - edge);
        const float inv = 1.f / (4 * r * edge);
        // Fill the solid span in bulk and smooth only the thin circular boundary.
        for (int j = std::max(0, int(std::ceil(y - outer))); j < N && j <= y + outer; ++j) {
            const float dy2 = (j - y) * (j - y);
            const float extent = std::sqrt(std::max(0.f, outer * outer - dy2));
            const int left = std::max(0, int(std::ceil(x - extent)));
            const int end = std::min(N, int(std::floor(x + extent)) + 1);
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
                std::fill(data + j * N + a, data + j * N + b, solid);
                i = b;
            }
            for (; i < end; ++i)
                fringe(i);
        }
    }
    void line(float x, float y, float x2, float y2, float radius, Color c, float opacity = 1) {
        const int count = 1 + int(std::max(std::abs(x2 - x), std::abs(y2 - y)) * k);
        for (int i = 0; i <= count; i++) {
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
        for (int j = std::max(0, int(y - outer)); j < N && j <= y + outer; ++j)
            for (int i = std::max(0, int(x - outer)); i < N && i <= x + outer; ++i) {
                const float d = std::hypot(i - x, j - y);
                pixel(i, j, c, opacity * sat(width * .5f + .5f - std::abs(d - r)));
            }
    }
    void arc(float x, float y, float r, float start, float end, float width, Color c) {
        const int steps = 1 + int(std::abs(end - start) * r * k);
        for (int i = 0; i <= steps; i++) {
            float a = lerp(start, end, float(i) / steps);
            circle(x + std::cos(a) * r, y + std::sin(a) * r, width, c);
        }
    }
    void mask(const uint8_t *alpha, float x, float y, float side, Color c, float opacity = 1) {
        // Map pixel centers to the mask without rounding the animated center or size.
        // Fixed-point bilinear weights keep the inner loop integer-only until blending.
        x *= k;
        y *= k;
        side *= k;
        if (side < 1)
            return;
        constexpr int n = Ui::iconSize, unit = 256;
        const float scale = n * unit / side;
        const int step = int(scale + .5f);
        const int left = std::max(0, int(std::ceil(x - side * .5f)));
        const int top = std::max(0, int(std::ceil(y - side * .5f)));
        const int u0 = int((n - 1) * unit * .5f + (left - x) * scale + .5f);
        int v = int((n - 1) * unit * .5f + (top - y) * scale + .5f);
        for (int j = top; j < N && v < (n - 1) * unit; ++j, v += step) {
            if (v < 0)
                continue;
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
        float lo = N, hi = 0;
        for (int i = 0; i < n; i++) {
            p[i].x *= k;
            p[i].y *= k;
            lo = std::min(lo, p[i].y);
            hi = std::max(hi, p[i].y);
        }
        for (int y = std::max(0, int(std::ceil(lo))); y <= std::min(N - 1, int(hi)); y++) {
            float hits[16];
            int m = 0;
            for (int i = 0, j = n - 1; i < n && m < 16; j = i++) {
                const auto a = p[j], b = p[i];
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
        for (int y = 0; y < N; y++) {
            float d = y + .5f - N * .5f;
            int pad = int(N * .5f - std::sqrt(N * N * .25f - d * d) + .5f);
            std::fill_n(data + y * N, pad, 0);
            std::fill_n(data + (y + 1) * N - pad, pad, 0);
        }
    }
};
} // namespace fredo
