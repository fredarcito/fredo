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
// How often to look for a computer that is not there: someone uses him, he is asleep on the cable,
// or asleep on the battery.
enum class Search { Often, Less, Least };
void search(Search how);
// A hub is on the other end.
bool linked();
// None of these waits. poll: the next message, or empty.
void send(const std::string &json);
std::string poll();
// What the person says, one Opus packet at a time. The message that ends it goes after all
// of it.
void hear(const void *packet, size_t bytes);
}
