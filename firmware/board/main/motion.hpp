#pragma once
#include "ui.hpp"

// The motion sensor (QMI8658). It only measures while a game
// needs it, or on his face, where shaking him makes him dizzy.
namespace motion {
void start();
// Tells the UI what it measures. Call it once per frame.
void update(fredo::Ui &ui);
} // namespace motion
