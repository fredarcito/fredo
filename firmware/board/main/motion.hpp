#pragma once
#include "ui.hpp"

// The motion sensor (QMI8658). It only measures while a game needs it.
namespace motion {
void start();
// Tells the UI where gravity points. Call it once per frame.
void update(fredo::Ui &ui);
} // namespace motion
