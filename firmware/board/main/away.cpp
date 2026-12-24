#include "away.hpp"
#include "esp_crt_bundle.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "esp_transport_ssl.h"
#include "esp_transport_tcp.h"
#include "esp_transport_ws.h"
#include "mbedtls/ssl.h"
#include "psa/crypto.h"
#include <algorithm>
#include <cstring>
#include <vector>

static const char *TAG = "away";

bool away::place(const std::string &url, const uint8_t *key, size_t size, Place &to) {
    to.secure = !url.rfind("wss://", 0);
    if (!to.secure && url.rfind("ws://", 0)) return false;
    to.host = url.substr(to.secure ? 6 : 5);
    to.port = to.secure ? 443 : 80;
    if (const auto colon = to.host.find(':'); colon != std::string::npos) {
        to.port = atoi(to.host.c_str() + colon + 1);
        to.host.resize(colon);
    }
    if (to.host.empty() || to.host.find('/') != std::string::npos || to.port <= 0 || to.port > 65535) return false;
    // The room's name, as the hub works it out: HMAC-SHA256 of a phrase, with the key.
    constexpr char phrase[] = "fredo relay room";
    psa_key_attributes_t kind = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_type(&kind, PSA_KEY_TYPE_HMAC);
    psa_set_key_usage_flags(&kind, PSA_KEY_USAGE_SIGN_MESSAGE);
    psa_set_key_algorithm(&kind, PSA_ALG_HMAC(PSA_ALG_SHA_256));
    psa_key_id_t made;
    uint8_t mac[32];
    size_t length = 0;
    if (psa_crypto_init() != PSA_SUCCESS || psa_import_key(&kind, key, size, &made) != PSA_SUCCESS) return false;
    const auto signed_ = psa_mac_compute(made, PSA_ALG_HMAC(PSA_ALG_SHA_256), reinterpret_cast<const uint8_t *>(phrase),
                                         sizeof phrase - 1, mac, sizeof mac, &length);
    psa_destroy_key(made);
    if (signed_ != PSA_SUCCESS || length != sizeof mac) return false;
    to.room.clear();
    for (const uint8_t byte : mac) {
        char hex[3];
        snprintf(hex, sizeof hex, "%02x", byte);
        to.room += hex;
    }
    return true;
}

namespace {
struct Tunnel {
    away::Place to;
    std::string identity;
    std::vector<uint8_t> key;
    esp_transport_handle_t out, ws; // the way to the server, and the WebSocket on it
    mbedtls_ssl_context ssl;
    mbedtls_ssl_config config;
    int64_t until; // the deadline of what is being done, in µs
    bool set, broken;

    int left() const { return int(std::max<int64_t>(0, (until - esp_timer_get_time()) / 1000)); }
};
Tunnel &of(esp_transport_handle_t t) { return *static_cast<Tunnel *>(esp_transport_get_context_data(t)); }

int put(void *context, const unsigned char *data, size_t length) {
    auto &t = *static_cast<Tunnel *>(context);
    const auto binary = ws_transport_opcodes_t(WS_TRANSPORT_OPCODES_BINARY | WS_TRANSPORT_OPCODES_FIN);
    const int sent = esp_transport_ws_send_raw(t.ws, binary, reinterpret_cast<const char *>(data), int(length), std::max(1000, t.left()));
    if (sent <= 0) t.broken = true;
    return sent > 0 ? int(length) : MBEDTLS_ERR_SSL_INTERNAL_ERROR;
}
int take(void *context, unsigned char *data, size_t length) {
    auto &t = *static_cast<Tunnel *>(context);
    const int got = esp_transport_read(t.ws, reinterpret_cast<char *>(data), int(length), t.left());
    if (got > 0) return got;
    if (got < 0) t.broken = true;
    return got < 0 ? MBEDTLS_ERR_SSL_CONN_EOF : MBEDTLS_ERR_SSL_WANT_READ; // a ping, or nothing yet
}

void clear(Tunnel &t) {
    if (!t.set) return;
    mbedtls_ssl_free(&t.ssl);
    mbedtls_ssl_config_free(&t.config);
    t.set = false;
}
int close(esp_transport_handle_t transport) {
    auto &t = of(transport);
    if (t.set && !t.broken) {
        t.until = esp_timer_get_time();
        mbedtls_ssl_close_notify(&t.ssl);
    }
    clear(t);
    return esp_transport_close(t.ws);
}
int connect(esp_transport_handle_t transport, const char *, int, int timeout) {
    auto &t = of(transport);
    clear(t);
    t.broken = false;
    if (esp_transport_connect(t.ws, t.to.host.c_str(), t.to.port, timeout) < 0) {
        // 503: the computer is off, asleep or does not want this.
        ESP_LOGW(TAG, "no way through: %d", esp_transport_ws_get_upgrade_request_status(t.ws));
        return -1;
    }
    mbedtls_ssl_init(&t.ssl);
    mbedtls_ssl_config_init(&t.config);
    t.set = true;
    static const int ciphers[] = {MBEDTLS_TLS_ECDHE_PSK_WITH_CHACHA20_POLY1305_SHA256, 0};
    int error = mbedtls_ssl_config_defaults(&t.config, MBEDTLS_SSL_IS_CLIENT, MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT);
    if (!error) {
        mbedtls_ssl_conf_min_tls_version(&t.config, MBEDTLS_SSL_VERSION_TLS1_2);
        mbedtls_ssl_conf_max_tls_version(&t.config, MBEDTLS_SSL_VERSION_TLS1_2);
        mbedtls_ssl_conf_ciphersuites(&t.config, ciphers);
        error = mbedtls_ssl_conf_psk(&t.config, t.key.data(), t.key.size(),
                                     reinterpret_cast<const unsigned char *>(t.identity.data()), t.identity.size());
    }
    if (!error) error = mbedtls_ssl_setup(&t.ssl, &t.config);
    if (!error) {
        mbedtls_ssl_set_bio(&t.ssl, &t, put, take, nullptr);
        t.until = esp_timer_get_time() + int64_t(timeout) * 1000;
        do error = mbedtls_ssl_handshake(&t.ssl);
        while ((error == MBEDTLS_ERR_SSL_WANT_READ || error == MBEDTLS_ERR_SSL_WANT_WRITE) && t.left());
    }
    if (!error) return 0;
    ESP_LOGW(TAG, "the computer did not agree: -0x%04x", -error);
    t.broken = true;
    close(transport);
    return -1;
}
int read(esp_transport_handle_t transport, char *data, int length, int timeout) {
    auto &t = of(transport);
    if (!t.set || t.broken) return ERR_TCP_TRANSPORT_CONNECTION_FAILED;
    t.until = esp_timer_get_time() + int64_t(timeout) * 1000;
    int got;
    do got = mbedtls_ssl_read(&t.ssl, reinterpret_cast<unsigned char *>(data), size_t(length));
    while ((got == MBEDTLS_ERR_SSL_WANT_READ || got == MBEDTLS_ERR_SSL_WANT_WRITE) && t.left());
    if (got > 0) return got;
    if (got == MBEDTLS_ERR_SSL_WANT_READ || got == MBEDTLS_ERR_SSL_WANT_WRITE) return ERR_TCP_TRANSPORT_CONNECTION_TIMEOUT;
    t.broken = true;
    return !got || got == MBEDTLS_ERR_SSL_PEER_CLOSE_NOTIFY || got == MBEDTLS_ERR_SSL_CONN_EOF ? ERR_TCP_TRANSPORT_CONNECTION_CLOSED_BY_FIN
                                                                                            : ERR_TCP_TRANSPORT_CONNECTION_FAILED;
}
int write(esp_transport_handle_t transport, const char *data, int length, int timeout) {
    auto &t = of(transport);
    if (!t.set || t.broken) return -1;
    t.until = esp_timer_get_time() + int64_t(timeout) * 1000;
    int sent = 0;
    while (sent < length) {
        const int now = mbedtls_ssl_write(&t.ssl, reinterpret_cast<const unsigned char *>(data) + sent, size_t(length - sent));
        if (now <= 0) {
            t.broken = true;
            return -1;
        }
        sent += now;
    }
    return sent;
}
int canRead(esp_transport_handle_t transport, int timeout) {
    auto &t = of(transport);
    if (!t.set || t.broken) return -1;
    return mbedtls_ssl_check_pending(&t.ssl) ? 1 : esp_transport_poll_read(t.ws, timeout);
}
int canWrite(esp_transport_handle_t transport, int timeout) { return esp_transport_poll_write(of(transport).ws, timeout); }
int destroy(esp_transport_handle_t transport) {
    auto *t = &of(transport);
    clear(*t);
    esp_transport_destroy(t->ws);
    esp_transport_destroy(t->out);
    delete t;
    return 0;
}
} // namespace

esp_transport_handle_t away::transport(const Place &to, const std::string &identity, const uint8_t *key, size_t size) {
    auto *t = new Tunnel{};
    t->to = to;
    t->identity = identity;
    t->key.assign(key, key + size);
    t->out = to.secure ? esp_transport_ssl_init() : esp_transport_tcp_init();
    assert(t->out);
    if (to.secure) esp_transport_ssl_crt_bundle_attach(t->out, esp_crt_bundle_attach);
    t->ws = esp_transport_ws_init(t->out);
    assert(t->ws);
    const std::string path = "/robot/" + to.room;
    esp_transport_ws_config_t config = {};
    config.ws_path = path.c_str();
    ESP_ERROR_CHECK(esp_transport_ws_set_config(t->ws, &config));
    auto made = esp_transport_init();
    assert(made);
    esp_transport_set_context_data(made, t);
    esp_transport_set_func(made, connect, read, write, close, canRead, canWrite, destroy);
    return made;
}
