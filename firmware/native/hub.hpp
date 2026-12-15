#pragma once
#include <string>

namespace hub {
void connect();
std::string poll();
void send(const std::string &json);
}
