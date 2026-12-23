#pragma once
#include "voice.hpp"

// The board's speaker. say() returns at once; a new sound replaces the current one.
void startSpeaker();
void say(fredo::Sound sound);
// 10 to 100; 0 is silent and cuts the current sound.
void setVolume(int percent);
