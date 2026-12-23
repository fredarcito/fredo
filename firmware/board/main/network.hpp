#pragma once
#include "ui.hpp"

// Wi-Fi and the time. Reports to the UI and obeys its Settings. The first time,
// with no network saved, it opens the setup by itself.
void startNetwork(fredo::Ui &ui);
