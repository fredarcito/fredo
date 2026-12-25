#pragma once

// If he hangs, he starts again by himself, and says why once the computer is there.
namespace care {
void start();              // after the settings: what happened before
void beat();               // the main loop went round, and the screen can paint
void recording(bool on);   // to say whether it was cut
void tell();               // now and then: sends what is pending
} // namespace care
