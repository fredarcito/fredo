#pragma once

// The board's microphones. What the person says goes to the hub as they say it; nothing is
// kept here, and they are off the rest of the time.
void startMicrophone();
void openMicrophone();
// keep: false forgets it, for a tap that was not a phrase.
void closeMicrophone(bool keep);
