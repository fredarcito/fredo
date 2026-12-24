#pragma once

// The two buttons on the side: the big one is to talk, the small one turns Fredo off and on.
namespace buttons {
void start();
bool big();
bool small();
// The big one also belongs to the power chip, which cuts the power when it is held long.
// Not while someone talks.
void talking(bool on);
// Everything off until the small button is pressed: then Fredo starts from the beginning.
[[noreturn]] void sleep();
} // namespace buttons
