#pragma once
#include "ui.hpp"

// How the battery goes, for whoever wants to know what drains it: one line each time its level
// changes, and every ten minutes without the cable, with how long the screen was on and the processor slept, and its voltage. The computer keeps them (packages/hub/src/battery.ts).
namespace diary {
// Every couple of seconds. `lit`: the screen is on.
void note(const fredo::Ui::Battery &now, bool lit);
} // namespace diary
