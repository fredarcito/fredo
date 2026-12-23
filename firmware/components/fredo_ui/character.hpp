#pragma once
#include "raster.hpp"

// How this Fredo looks: the resting color, from the emotions' own tones
// (palettes.json). Color 0 is the original one.
namespace fredo {
int characterColors();
Color characterSwatch(int color);
// A small still portrait, for Settings.
void drawCharacter(Raster &r, float x, float y, float scale, int color, bool eyesOnly);
} // namespace fredo
