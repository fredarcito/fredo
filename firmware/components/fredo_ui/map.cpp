#include "map.hpp"
#include "raster.hpp"
#include <cstdlib>
#include <src/libs/tjpgd/tjpgd.h>
#include <vector>
#ifdef ESP_PLATFORM
#include "esp_heap_caps.h"
#endif

namespace fredo {
// On the board they are half a megabyte: only the PSRAM has room.
static void *room(size_t bytes) {
#ifdef ESP_PLATFORM
    return heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM);
#else
    return std::malloc(bytes);
#endif
}
void Map::Free::operator()(void *p) const { std::free(p); }

struct Reading {
    const uint8_t *at, *end;
    Ui::Pixel *to;
};
static size_t read(JDEC *jd, uint8_t *to, size_t n) {
    auto &from = *static_cast<Reading *>(jd->device);
    n = std::min(n, size_t(from.end - from.at));
    if (to) std::memcpy(to, from.at, n);
    from.at += n;
    return n;
}
// The text goes at the bottom, and the head at the top: there it gets dark.
static float shade(int y) {
    const float t = float(y) / Ui::size;
    return t < .55f ? 0 : t < .78f ? .92f * (t - .55f) / .23f : .92f + .08f * (t - .78f) / .22f;
}
static int write(JDEC *jd, void *bitmap, JRECT *box) {
    auto *from = static_cast<const uint8_t *>(bitmap);
    auto *to = static_cast<Reading *>(jd->device)->to;
    for (int y = box->top; y <= box->bottom; ++y) {
        const unsigned dark = unsigned(shade(y) * 256);
        for (int x = box->left; x <= box->right; ++x, from += 3)
            to[y * Ui::size + x] = pack(mix256(Color(from[2] << 16 | from[1] << 8 | from[0]), 0x06131f, dark));
    }
    return 1;
}
static std::vector<uint8_t> bytes(const char *text, size_t length) {
    std::vector<uint8_t> all;
    all.reserve(length * 3 / 4);
    uint32_t held = 0;
    int bits = 0;
    for (size_t i = 0; i < length && text[i] != '='; ++i) {
        const char c = text[i];
        const int v = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26 : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' ? 62 : c == '/' ? 63 : -1;
        if (v < 0) return {};
        held = held << 6 | uint32_t(v);
        if ((bits += 6) >= 8) all.push_back(uint8_t(held >> (bits -= 8)));
    }
    return all;
}
bool Map::load(const char *text, size_t length) {
    clear();
    const auto jpeg = bytes(text, length);
    std::unique_ptr<Ui::Pixel[], Free> next(static_cast<Ui::Pixel *>(room(sizeof(Ui::Pixel) * Ui::size * Ui::size)));
    constexpr size_t work = 16 * 1024;
    std::unique_ptr<uint8_t[], Free> pool(static_cast<uint8_t *>(room(work)));
    if (jpeg.empty() || !next || !pool) return false;
    Reading reading{jpeg.data(), jpeg.data() + jpeg.size(), next.get()};
    JDEC jd;
    if (jd_prepare(&jd, read, pool.get(), work, &reading) != JDR_OK || jd.width != Ui::size || jd.height != Ui::size ||
        jd_decomp(&jd, write, 0) != JDR_OK) return false;
    pixels_ = std::move(next);
    return true;
}
void Map::paint(Raster &r, float alpha) const {
    if (r.dry || !pixels_) return;
    const unsigned in = unsigned(sat(alpha) * 256);
    for (int y = r.clip.y0; y < r.clip.y1; ++y) {
        const int pad = std::max<int>(corners.pad[y], r.clip.x0), end = std::min<int>(Ui::size - corners.pad[y], r.clip.x1);
        if (end <= pad) continue;
        const auto *from = pixels_.get() + y * Ui::size;
        auto *to = r.data + y * r.stride;
        if (in >= 256) std::memcpy(to + pad, from + pad, sizeof(Ui::Pixel) * size_t(end - pad));
        else for (int x = pad; x < end; ++x) to[x] = pack(mix256(unpack(to[x]), unpack(from[x]), in));
    }
}
} // namespace fredo
