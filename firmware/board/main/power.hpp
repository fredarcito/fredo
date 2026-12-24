#pragma once
#include <cstdint>

// The power chip (AXP2101): it charges the battery and can cut the power.
namespace power {
// Goes before the buttons, which tell the chip what the big one does to it.
void start();
// Changes some bits of a register. A failure is only logged.
void change(uint8_t reg, uint8_t clear, uint8_t set);
} // namespace power
