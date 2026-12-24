#pragma once
#include "esp_transport.h"
#include <cstddef>
#include <cstdint>
#include <string>

// The way to the computer from another network: a server (packages/relay) joins them.
// The connection is the same as at home, TLS with the key they share, but it travels
// inside a WebSocket to that server, which cannot read it.
namespace away {
struct Place { std::string host, room; int port; bool secure; };
// Where to go for this key. False: that is not an address.
bool place(const std::string &url, const uint8_t *key, size_t size, Place &to);
// To put a WebSocket on, in place of esp_transport_ssl_init(). It keeps copies of what it
// needs. Its socket is the one to the server.
esp_transport_handle_t transport(const Place &to, const std::string &identity, const uint8_t *key, size_t size);
}
