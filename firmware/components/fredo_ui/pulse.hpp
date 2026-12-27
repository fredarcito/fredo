#pragma once
#include <algorithm>
#include <cstdint>

namespace fredo {
struct Raster;
// The rim of the screen while he records: a mark per second of the minute, as long as the
// voice was loud. When it ends, the same marks are the whole recording.
class Pulse {
  public:
    static constexpr int marks = 60;
    void start() { *this = {}; }
    // level: 0..1, as often as there is one.
    void hear(float level, int second) {
        if (second > second_) {
            keep(second_, second);
            sum_ = 0, heard_ = 0;
            second_ = second;
        }
        live_ = std::clamp(level, 0.f, 1.f);
        sum_ += live_;
        minute_[second_ % marks] = uint8_t(sum_ / ++heard_ * 255);
    }
    void finish() {
        keep(second_, second_ + 1);
        if (part_) push();
    }
    // The minute that goes on. Quiet: thin, around something else.
    void paintMinute(Raster &r, uint32_t back, float alpha, int second, bool quiet) const;
    // All of it, in color as far as `done` (0..1).
    void paintWhole(Raster &r, uint32_t back, float alpha, float done, uint32_t color) const;
    static void paintEmpty(Raster &r, uint32_t back, float alpha);

  private:
    void keep(int from, int to) {
        for (int s = from; s < to; ++s) {
            if (s > from) minute_[s % marks] = 0;
            total_ += s == from ? minute_[s % marks] : 0;
            if (++part_ == span_) push();
        }
    }
    // Full: every two become one, and each stands for twice the time.
    void push() {
        whole_[used_++] = uint8_t(total_ / part_);
        total_ = 0, part_ = 0;
        if (used_ < marks) return;
        for (int i = 0; i < marks / 2; ++i) whole_[i] = uint8_t((whole_[2 * i] + whole_[2 * i + 1]) / 2);
        used_ = marks / 2;
        span_ *= 2;
    }
    uint8_t minute_[marks] = {}, whole_[marks] = {};
    int second_ = 0, heard_ = 0, used_ = 0, span_ = 1, part_ = 0;
    uint32_t total_ = 0;
    float live_ = 0, sum_ = 0;
};
} // namespace fredo
