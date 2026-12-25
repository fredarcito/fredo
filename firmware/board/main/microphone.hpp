#pragma once

// The board's microphones. What the person says goes to the hub as they say it; nothing is
// kept here, and they are off the rest of the time.
void startMicrophone();
// Records: it goes to the recorder, not to the computer, for as long as it takes.
void openMicrophone(bool records = false);
// keep: false forgets it, for a tap that was not a phrase.
void closeMicrophone(bool keep);
// How loud it is now, from 0 (the room) to 1 (someone near).
float loudness();
