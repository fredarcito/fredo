#pragma once
#include "ui.hpp"
#include <cstdint>

// The power chip (AXP2101): it charges the battery and can cut the power.
namespace power {
// How long the processor has slept since it started, in microseconds.
int64_t slept();
// Goes before the buttons, which tell the chip what the big one does to it.
void start();
// Changes some bits of a register. A failure is only logged.
void change(uint8_t reg, uint8_t clear, uint8_t set);
// The battery now. False if the chip did not answer.
bool read(fredo::Ui::Battery &battery);
// The voltage of the battery now, in millivolts, or 0. A direct measure, unlike its level: but it
// falls a little while more is being spent, and rises while charging.
int millivolts();
// How warm the processor and the power chip are inside, in Celsius.
struct Heat { float processor, charger; };
Heat heat();
// The processor goes at full speed, or as slow as it can.
void awake(bool on);
// Stops the naps for good: goes before turning off.
void noNaps();
} // namespace power
