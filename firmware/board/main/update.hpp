#pragma once
#include <string>

// New versions of this program, that the computer brings over the link. They go to the half
// of the flash that is not running, and only with our signature (sdkconfig.defaults). The
// other end is packages/hub/src/updates.ts.
namespace update {
// The person wants the one that measures this much.
void begin(size_t bytes);
// From the link: a piece of it.
void piece(const std::string &message);
// It cannot be now: "battery", "recording" or "playing".
void refuse(const char *why);
// The link closed: what came so far is of no use.
void drop();
// One is on its way.
bool on();
// It is all here, and right: he may start again with it.
bool ready();
// Often, from the main loop: a version that just came has to find the computer, or the one
// before comes back.
void settle();
// For the greeting: "version":"0.1.0","build":"0123456789abcdef".
std::string build();
} // namespace update
