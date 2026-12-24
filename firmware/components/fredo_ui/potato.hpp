#pragma once
#include <cstdint>

namespace fredo {
struct Raster;
// Hot potato (design/fredo-papa.png): Fredo goes from hand to hand, ticking faster and
// getting redder, until he blows up at a moment nobody knows. During a round he is on his
// own face, as always; this only says how hot he is. The pages around it are the Ui's.
class Potato {
  public:
    enum class Moment { Home, Burning, Boom, Over };
    enum class Event { None, Tick, Tock, Boom, Finished };
    static constexpr int shortest = 15, longest = 45; // seconds, if he never stays still
    Moment moment() const { return moment_; }
    bool running() const { return moment_ == Moment::Burning || moment_ == Moment::Boom; }
    void home() { moment_ = Moment::Home; }
    void play(uint32_t now, uint32_t seed);
    Event advance(uint32_t now);
    // What the motion sensor measures, in thousandths of gravity. Kept still for a while,
    // or shaken, the fuse burns faster. Without a sensor it never does.
    void feel(uint32_t now, float x, float y, float z);
    float heat() const { return heat_; } // 0 to 1; it does not give away how long is left
    bool hurried() const { return hurried_; }
    int seconds() const { return int(seconds_ + .5f); }
    // His color now: top, core, base, rim and glint.
    void tone(uint32_t (&colors)[5]) const;
    // The rim, lit with each tick. Then the burst, all over the screen.
    void paint(Raster &r);

  private:
    Moment moment_ = Moment::Home;
    uint32_t since_ = 0, last_ = 0, beat_ = 0, felt_ = 0, moved_ = 0, shaken_ = 0;
    float burnt_ = 0, fuse_ = 0, curve_ = 1, seconds_ = 0, heat_ = 0;
    float still_[3] = {};
    bool tock_ = false, hurried_ = false, lit_ = false, shown_ = false;
    float glow_ = 0; // how hot he was at the tick that lit it
};
} // namespace fredo
