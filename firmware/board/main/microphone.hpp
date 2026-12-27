#pragma once
#include <string>

// The board's microphones. What the person says goes to the hub as they say it; nothing is
// kept here, and they are off the rest of the time.
void startMicrophone();
// Records: it goes to the recorder, not to the computer, for as long as it takes.
void openMicrophone(bool records = false);
// keep: false forgets it, for a tap that was not a phrase.
void closeMicrophone(bool keep);
// The same, for what they say about one task: with what to tell the computer at the end.
void endMicrophone(const std::string &message);
// How loud it is now, from 0 (the room) to 1 (someone near).
float loudness();
