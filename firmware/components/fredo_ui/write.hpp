#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>

namespace fredo {
// Writes a short text piece by piece, cut at the end of its buffer. Painting must not
// use snprintf: on the board every call creates, takes and deletes a lock, and each
// stripe writes its texts again.
class Write {
    char *at, *const end;

  public:
    Write(char *out, size_t size) : at(out), end(out + size - 1) { *at = 0; }
    template <size_t n> explicit Write(char (&out)[n]) : Write(out, n) {}
    Write &operator<<(char c) {
        if (at < end)
            *at++ = c, *at = 0;
        return *this;
    }
    Write &operator<<(const char *s) {
        const size_t n = std::min(std::strlen(s), size_t(end - at));
        std::memcpy(at, s, n);
        at += n;
        *at = 0;
        return *this;
    }
    // At least `width` digits, with zeros in front.
    Write &digits(uint32_t v, int width = 1) {
        char all[10];
        int n = 0;
        for (; v || n < width; v /= 10)
            all[n++] = char('0' + v % 10);
        while (n)
            *this << all[--n];
        return *this;
    }
    Write &operator<<(int v) {
        if (v < 0)
            *this << '-';
        return digits(v < 0 ? 0u - uint32_t(v) : uint32_t(v));
    }
    // LVGL's color command: "#rrggbb text#".
    Write &colored(uint32_t color, const char *text) {
        *this << '#';
        for (int shift = 20; shift >= 0; shift -= 4)
            *this << "0123456789abcdef"[color >> shift & 15];
        return *this << ' ' << text << '#';
    }
    // Same digits as printf's "%.*f", up to six decimals.
    Write &fixed(double v, int decimals) {
        constexpr uint32_t powers[] = {1, 10, 100, 1000, 10000, 100000, 1000000};
        const uint32_t power = powers[std::clamp(decimals, 0, 6)];
        const double whole = std::floor(std::fabs(v)), rest = (std::fabs(v) - whole) * power, near = rest - std::floor(rest);
        // A number halfway between two results depends on its last bit: leave it to printf.
        if (!(whole < 4e9) || std::fabs(near - .5) < 1e-6) {
            char all[64];
            std::snprintf(all, sizeof all, "%.*f", std::clamp(decimals, 0, 6), v);
            return *this << all;
        }
        uint32_t units = uint32_t(whole), parts = uint32_t(rest) + (near > .5);
        if (parts == power)
            ++units, parts = 0;
        if (std::signbit(v))
            *this << '-';
        digits(units);
        return decimals > 0 ? (*this << '.').digits(parts, std::min(decimals, 6)) : *this;
    }
};
} // namespace fredo
