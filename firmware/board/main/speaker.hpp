#pragma once
#include "voice.hpp"
#include <cstddef>

// The board's speaker. say() returns at once; a new sound replaces the current one.
void startSpeaker();
void say(fredo::Sound sound);
// 10 to 100; 0 is silent and cuts the current sound.
void setVolume(int percent);

// Fredo reads an answer aloud: the computer makes the voice and sends it in Opus packets,
// faster than he says them. None of these waits.
namespace aloud {
void begin();
void packet(const void *data, size_t bytes);
void end();
// Silenced: what is left of this one is not heard.
void hush();
// Paused, he is still on: what is left waits, and goes on from there.
void pause(bool);
bool paused();
bool on();
}
