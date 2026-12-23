#pragma once
#include <string>

namespace hub {
/// Lets this robot answer in the desktop app's hub. Before connect().
void setKey(const std::string &key);
void connect();
std::string poll();
void send(const std::string &json);
}
