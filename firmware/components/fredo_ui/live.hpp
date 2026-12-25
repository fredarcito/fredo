#pragma once
#include <ctime>
#include <string>

namespace fredo {
// The apps whose data is public: the board asks for it by itself, without the computer. The
// views are the ones that the hub builds (packages/hub/src/weather.ts and price.ts).
namespace live {
// Its `source` in a module, as JSON. False: it takes the computer.
bool alone(const std::string &source);
// Brings an address into `body`. False: no internet, or an error.
using Get = bool (*)(const std::string &url, std::string &body);
// Asks and builds the view. Empty if it could not.
std::string build(const std::string &source, Get get, std::time_t now);
// "hace 5 min", "hace 3 h", "hace 2 días".
std::string ago(long long seconds);
} // namespace live
} // namespace fredo
