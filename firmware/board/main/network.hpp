#pragma once
#include "ui.hpp"
#include <string>

// Wi-Fi and the time. Reports to the UI and obeys its Settings. The first time,
// with no network saved, it opens the setup by itself.
void startNetwork(fredo::Ui &ui);

// The Wi-Fi may say that it is connected while nothing goes through. Asks the router, for up
// to 3 s, and joins again if it stopped answering. For when the computer is not in sight.
void checkNetwork();

// {"type":"network","id":...,"name":...,"password":...}: one more Wi-Fi to keep, from the person's
// computer. Does not wait; tells it when it is saved. The one in use goes on.
void addNetwork(const std::string &message);
