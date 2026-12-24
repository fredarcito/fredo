#pragma once
#include "ui.hpp"

// The board's screen. Both cores paint each frame, a strip each at a time. Only the
// tiles that changed travel to the panel, each strip right behind the panel's own scan,
// so a frame is never shown half old and half new.
namespace screen {
// Brings up the panel, and an LVGL display that only carries the touch input.
lv_display_t *start(fredo::Ui &ui);
// Whether the panel can take another frame. `now` is the moment that frame shows.
bool due(uint32_t &now);
// Paints and sends ui.area(). Call it from the LVGL thread, after ui.update().
void present();
// Turns the panel off. Nothing may be painted until it is on again.
void off();
// A nap keeps the panel set up, so it is back in a moment.
void nap();
void on();
// Dims everything, on top of the brightness the person chose: 0 to 1.
void fade(float light);
// Since the last call: frames painted, scans they missed, how long they took to paint
// and how much of the screen each one sent.
struct Stats {
    int frames, missed;
    float paint, slowest, sent;
};
Stats stats();
} // namespace screen
