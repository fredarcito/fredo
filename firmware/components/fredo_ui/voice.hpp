#pragma once
#include <cstdint>

namespace fredo {
// Fredo's sounds, chosen in design/fredo-sonidos.html: he wakes up in bubbles
// ("Gelatina") and says everything else as a little robot ("Robotito").
// Tick, Tock and Boom are the hot potato's; Alarm, a reminder's, again and again.
enum class Sound { Wake, Touch, Happy, Surprised, Dizzy, Sleep, Question, Approve, Yawn, Laugh, Tick, Tock, Boom, Alarm };

// Generates one sound at a time, in pieces, with no recordings or allocations.
class Voice {
  public:
    static constexpr int rate = 24000;
    static constexpr int sounds = 14;
    // The seed varies pitch and pace a little: never twice the same.
    void start(Sound sound, uint32_t seed);
    // Mono samples. Returns how many it wrote: fewer than asked once it ends.
    int render(int16_t *out, int count);

  private:
    float random();
    void syllable();
    uint32_t seed_ = 1;
    int sound_ = 0, index_ = -1, sample_ = 0, at_ = 0, length_ = 0, clock_ = 0;
    float key_ = 1, pace_ = 1, lean_ = 1;
    float phase_ = 0, wobble_ = 0, bubble_ = 0, vibrato_ = 0;
    float low1_ = 0, band1_ = 0, low2_ = 0, band2_ = 0;
    float pitch_ = 0, mouth_ = 0, open1_ = 0, open2_ = 0;
};
} // namespace fredo
