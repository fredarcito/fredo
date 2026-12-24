#pragma once
#include <algorithm>
#include <cstdint>

namespace fredo {
// A round maze and the ball in it (design/fredo-laberinto.html). Fredo waits in the
// middle, at (0, 0). In the views' units: the screen is 404 across.
struct Maze {
    static constexpr float core = 54, rim = 190, half = 2.5f, ball = 9;
    static constexpr int most = 4, sectors = 16; // corridors, and cells in one
    struct Door { float at, half; };             // a gap in a ring, in radians
    struct Cross { float angle, x, y; };         // a wall across a corridor, and its direction
    struct Hit { float force; int ring; };       // the hardest of a step; ring -1: a cross wall
    int rings = 0;
    float radii[most + 1]{};
    Door doors[most][sectors]{};
    Cross crosses[most][sectors]{};
    int doorCount[most]{}, crossCount[most]{};
    float x = 0, y = 0, vx = 0, vy = 0;

    // Every maze has a way in. The higher the level, the fewer the shortcuts.
    void build(int level, uint32_t seed);
    // `leanX` and `leanY`: how much it leans to the right and down, from -1 to 1.
    Hit roll(float leanX, float leanY, float dt);
    bool arrived() const;
};

struct Raster;
// One game: Fredo comes down to the middle, the walls grow around him, and the ball
// rolls until it reaches him. The pages before and after it are the Ui's.
class MazeGame {
  public:
    static constexpr int lastLevel = 99;
    // The board keeps it: the level to play, and the best time of each, in tenths of a second.
    struct Saved {
        uint16_t level = 1, best[lastLevel]{};
    } saved;
    enum class Moment { Home, Play, Party, Won };
    enum class Event { None, Arrived, Finished };
    Moment moment() const { return moment_; }
    bool running() const { return moment_ == Moment::Play || moment_ == Moment::Party; }
    void home() { moment_ = Moment::Home; }
    void play(uint32_t now, uint32_t seed);
    Event advance(uint32_t now);
    // Where gravity points, in the screen's axes: right, down and into it. Any length.
    // The ball rolls to where it really goes down, however he was held at the start.
    void lean(float x, float y, float z);
    void paint(Raster &r, int color, bool eyesOnly) const;
    // The last level the person can choose: one more than the last they finished.
    int reached() const {
        int last = 0;
        for (int i = 0; i < lastLevel; ++i)
            if (saved.best[i]) last = i + 1;
        return std::clamp(last + 1, int(saved.level), lastLevel);
    }
    int tenths() const { return int(seconds_ * 10 + .5f); }
    bool record() const { return record_; }
    const Maze &maze() const { return maze_; }

  private:
    struct Vector { float x, y, z; };
    Maze maze_;
    Moment moment_ = Moment::Home;
    uint32_t since_ = 0, last_ = 0, ready_ = 0, blinked_ = 0, nextBlink_ = 0, seed_ = 1;
    uint32_t inks_[Maze::most + 1]{};  // the rings' colors
    bool fresh_[Maze::most + 1]{};     // changed in this frame
    float lit_[Maze::most + 1]{};
    float seconds_ = 0, tiltX_ = 0, tiltY_ = 0, gazeX_ = 0, gazeY_ = 0, wobble_ = 0;
    bool record_ = false;
    Vector gravity_{0, 0, 1};
};
} // namespace fredo
