#pragma once
#include "raster.hpp"

// How this Fredo looks: the resting color, from the emotions' own tones
// (palettes.json). Color 0 is the original one.
namespace fredo {
int characterColors();
Color characterSwatch(int color);
struct Look {
    float x = 0, y = .3f;           // the eyes, from -1 to 1
    float closed = 0, squash = 0;
    float stars = -1;               // seconds with stars in his eyes
};
// A small portrait, for Settings and the maze.
void drawCharacter(Raster &r, float x, float y, float scale, int color, bool eyesOnly, const Look &look = {});
} // namespace fredo
