#pragma once
#include <string>

// Brings the public data of an app (fredo_ui/live.hpp) from the internet, in its own task.
namespace apps {
void start();
// From the LVGL thread; neither waits. One at a time.
void ask(const std::string &id, const std::string &source);
// True once per question. An empty view: it could not.
bool poll(std::string &id, std::string &view);
} // namespace apps
