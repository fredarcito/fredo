#pragma once
#include <cstdint>

namespace fredo {
struct Raster;
// ORBIT (design/fredo-orbit.png): a ship goes around a planet and changes between two orbits
// to dodge meteors and pick up crystals. The rules and the sensor are in orbit.cpp and what it
// looks like in orbit_paint.cpp. The host keeps `saved`; the pause page is the Ui's.
// In the views' units: the screen is 404 across and (0, 0) is its middle.

// How the board leans, compared with how it was held at the start.
class Tilt {
  public:
    static constexpr float dead = .07f; // about 4 degrees: under this it is still
    static constexpr float firm = .13f;   // what it takes to go straight to the other side
    static constexpr float fresh = .03f;  // how much it has to be moving
    // Where gravity points, in the screen's axes: right, down and into it. Any length.
    void feel(float x, float y, float z);
    void learn(bool on) { learning_ = on; }
    void advance(float dt);
    // The lean seen from the ship: 1 outwards, -1 inwards, only while the hand moves that
    // way: the ship turns, and a lean that is held would soon mean the opposite.
    int gesture(float angle, float dt);
    void forget() { *this = Tilt{}; }
    bool sensed() const { return sensed_; }
    float right() const;
    float down() const;

  private:
    struct Vector { float x = 0, y = 0, z = 1; };
    Vector raw_, now_, level_;
    bool sensed_ = false, learning_ = false, fresh_ = true;
    float wasX_ = 0, wasY_ = 0, goneX_ = 0, goneY_ = 0, calm_ = 1; // the last gesture, and the time since it ended
};

class Orbit {
  public:
    static constexpr float planet = 50, lanes[2] = {92, 146}, ship = 7, meteor = 11.5f, crystal = 12.5f;
    static constexpr int bodies = 16, sparks = 28, trail = 16;
    static constexpr float full = 100, boostCost = 20, crystalEnergy = 20;
    static constexpr int lapPoints = 50, crystalPoints = 10, dodgePoints = 5, smashPoints = 10;
    static constexpr uint32_t mostPoints = 999999;
    // The board keeps it. `touch`: a tap changes the orbit, instead of leaning.
    struct Saved { uint32_t record = 0; uint32_t touch = 0; } saved;
    enum class Moment { Home, Ready, Play, Crash, Over };
    // What happened in a frame, as bits.
    enum Event : unsigned { None = 0, Lap = 1, Crystal = 2, Boost = 4, Smash = 8, Crashed = 16, Finished = 32, Pause = 64, Empty = 128 };
    struct Body {
        bool live, crystal;
        uint8_t lane;
        bool passed;
        float ahead, age, turn; // how far in front of the ship, in radians
    };
    struct Spark { float x, y, vx, vy, left; uint32_t color; };

    Moment moment() const { return moment_; }
    bool running() const { return moment_ == Moment::Ready || moment_ == Moment::Play || moment_ == Moment::Crash; }
    void home() { moment_ = Moment::Home; }
    static void prepare(); // its pictures, once, before it shows
    void play(uint32_t now, uint32_t seed);
    // After a pause: it learns again how it is held, and goes on where it was.
    void resume(uint32_t now);
    unsigned advance(uint32_t now);
    void lean(float x, float y, float z) { tilt_.feel(x, y, z); }
    // A finger lands while it runs.
    unsigned press(float x, float y);
    // Touched because the person wants, or because there is no sensor to ask.
    bool touching() const { return saved.touch || (moment_ != Moment::Ready && !tilt_.sensed()); }

    uint32_t score() const { return score_; }
    bool record() const { return record_; }
    int laps() const { return laps_; }
    float energy() const { return energy_; }
    bool boosting() const { return boost_ > 0; }
    float angle() const { return angle_; }
    int lane() const { return lane_; }
    float radius() const { return lanes[0] + (lanes[1] - lanes[0]) * place_; }
    float speed() const;
    float heading() const; // where its nose points
    const Body *all() const { return bodies_; }
    // For tests: puts something in the way.
    void place(bool crystal, int lane, float ahead);

    using Text = void (*)(Raster &r, void *context, const char *text, int size, float x, float y, uint32_t color, float opacity);
    void paint(Raster &r, float shown, Text write, void *context) const;

  private:
    static constexpr float step = 1 / 120.f;
    void start(uint32_t now);
    unsigned tick();
    void spawn();
    void burst(float x, float y, uint32_t color, int count, float force);
    float random();
    float gap() const;
    void paintPlay(Raster &r, Text write, void *context) const;

    Moment moment_ = Moment::Home;
    Tilt tilt_;
    uint32_t since_ = 0, last_ = 0, seed_ = 1, score_ = 0;
    float left_ = 0; // time not simulated yet
    float angle_ = 0, turned_ = 0, place_ = 0, slide_ = 0, energy_ = full, boost_ = 0, clock_ = 0;
    float next_ = 0, fed_ = 0, praise_ = 0, refused_ = 0;
    int lane_ = 0, laps_ = 0, same_ = 0, before_ = 0;
    bool record_ = false;
    Body bodies_[bodies]{};
    Spark sparks_[sparks]{};
    struct { float x, y; } trail_[trail]{};
};
} // namespace fredo
