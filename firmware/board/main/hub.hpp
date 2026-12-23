#pragma once
#include "ui.hpp"
#include <string>

// The link to the person's computer: finds its hub on the network, keeps one
// encrypted connection and carries the protocol's messages. The other end is
// packages/hub/src/lan.ts.
namespace hub {
void start(fredo::Ui &ui);
// From the network: there is Wi-Fi, or not any more.
void online(bool on);
// Both from the LVGL thread; neither waits. poll: the next message, or empty.
void send(const std::string &json);
std::string poll();
}
