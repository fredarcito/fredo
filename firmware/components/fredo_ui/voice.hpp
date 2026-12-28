#pragma once
#include <cstdint>

namespace fredo {
// Fredo's sounds, those of his film: he hums, and what happens around him is bells and
// glass, in a small room. Tick, Tock and Boom are the hot potato's; Alarm, a reminder's,
// again and again.
enum class Sound { Wake, Touch, Happy, Surprised, Dizzy, Sleep, Question, Approve, Yawn, Laugh, Tick, Tock, Boom, Alarm,
                   Listen, Heard, Done, Reject };

// Generates one sound at a time, in pieces, with no recordings or allocations. It holds
// the echo of the room, 60 KB: on the board it goes to the large memory.
class Voice {
  public:
    static constexpr int rate = 24000;
    static constexpr int sounds = 18;
    // The seed varies pitch and pace a little: never twice the same. Over a sound that
    // has not ended, its echo goes on.
    void start(Sound sound, uint32_t seed);
    // Mono samples. Returns how many it wrote: fewer than asked once it ends.
    int render(int16_t *out, int count);
    // Whoever leaves one halfway says so: its echo must not come out with the next.
    void stop();

  private:
    static constexpr int mostParts = 14, lines = 8, room = 15120;
    struct Part {
        int from, length, attack;
        float step, phase, fade, decay, bend, unbend, bent, low, band;
    };
    float random();
    float play(Part &part, int index);
    float echo(float in);
    uint32_t seed_ = 1;
    int sound_ = 0, clock_ = 0, end_ = 0;
    float key_ = 1, pace_ = 1, last_ = 0, rest_ = 0;
    Part parts_[mostParts] = {};
    int at_[lines] = {};
    float dull_[lines] = {}, room_[room] = {};
};
} // namespace fredo
