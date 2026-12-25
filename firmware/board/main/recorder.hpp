#pragma once
#include "ui.hpp"
#include <cstddef>
#include <string>

// Meetings, kept on the board's own disk until the computer has them. The disk (storage in
// partitions.csv) is for anything: a recording only takes what it lasts.
namespace recorder {
// Opens the disk; the rest goes in its own task, the only one that writes there.
void start();
// The apps of the menu, as text: keeps them soon, and reads them back when he starts.
void keepApps(const std::string &text);
std::string apps();
// From the link: the copy of what he knows of the person, to keep it or to give it. He does
// not look inside: another computer gets it when it is paired (packages/hub/src/backup.ts).
void carry(std::string &&message);
fredo::Ui::Recorder state();
// The person starts one, or ends it.
void record(bool on);
// Ends it before turning off, and waits until it is safe on the disk.
void close();
// The battery now: a recording keeps how it goes, and ends before it is empty.
void battery(const fredo::Ui::Battery &now);
// From the microphone's task: one Opus packet, and the end. Failed: nobody asked for it.
void hear(const void *packet, size_t bytes);
void ended(bool failed);
// From the link: what the computer says about the one it is getting.
void told(const std::string &message);
} // namespace recorder
