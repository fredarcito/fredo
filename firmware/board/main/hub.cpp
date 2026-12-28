#include "hub.hpp"
#include "away.hpp"
#include "bsp/esp-bsp.h"
#include "cJSON.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_tls.h"
#include "esp_transport_ssl.h"
#include "esp_transport_ws.h"
#include "esp_websocket_client.h"
#include "freertos/idf_additions.h"
#include "freertos/message_buffer.h"
#include "lwip/sockets.h"
#include "mdns.h"
#include "network.hpp"
#include "nvs.h"
#include "recorder.hpp"
#include "speaker.hpp"
#include "update.hpp"
#include <algorithm>
#include <cstring>
#include <deque>
#include <mutex>
#include <vector>

using fredo::Ui;
static const char *TAG = "hub";
constexpr size_t maxMessage = 512 * 1024, maxPending = 64;
static Ui *ui;
static TaskHandle_t task;
static std::string id, name;
static uint8_t key[32];
static bool paired;

static std::mutex lock; // guards what follows
static bool wifi;
static hub::Search pace = hub::Search::Often;
static std::string code; // being paired: what the person types there
static bool pairingLink; // the open connection is a pairing's
static std::string reply; // and this is what the hub said
static std::string relay; // where to find the computer from another network, if they want that
static std::deque<std::string> incoming, outgoing;
static MessageBufferHandle_t speech; // on its way: up to 20 s of it, if the network stalls
enum class Link { Closed, Opening, Open };
static Link link_;

static void wake() { if (task) xTaskNotifyGive(task); }
static void rest(int ms) { ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(ms)); }

static void show(Ui::Hub state) {
    ESP_ERROR_CHECK(bsp_display_lock(-1));
    ui->setHub(state, name.c_str());
    bsp_display_unlock();
}

static void load() {
    uint8_t mac[6];
    ESP_ERROR_CHECK(esp_read_mac(mac, ESP_MAC_WIFI_STA));
    char text[20];
    snprintf(text, sizeof text, "fredo-%02x%02x%02x", mac[3], mac[4], mac[5]);
    id = text;
    nvs_handle_t saved;
    if (nvs_open("hub", NVS_READONLY, &saved) != ESP_OK) return;
    size_t length = sizeof key;
    paired = nvs_get_blob(saved, "key", key, &length) == ESP_OK && length == sizeof key;
    char owner[64] = "";
    length = sizeof owner;
    nvs_get_str(saved, "name", owner, &length);
    name = owner;
    char server[128] = "";
    length = sizeof server;
    nvs_get_str(saved, "relay", server, &length);
    relay = server;
    nvs_close(saved);
}

// The hub's answer to a good code: {"type":"paired","key":hex,"name":...}.
static bool keep(const std::string &message) {
    cJSON *json = cJSON_Parse(message.c_str());
    const char *type = cJSON_GetStringValue(cJSON_GetObjectItem(json, "type"));
    const char *hex = cJSON_GetStringValue(cJSON_GetObjectItem(json, "key"));
    const char *owner = cJSON_GetStringValue(cJSON_GetObjectItem(json, "name"));
    uint8_t next[sizeof key];
    bool good = type && !strcmp(type, "paired") && hex && strlen(hex) == 2 * sizeof key;
    for (size_t i = 0; good && i < sizeof key; ++i) {
        unsigned byte = 0;
        good = sscanf(hex + 2 * i, "%2x", &byte) == 1;
        next[i] = uint8_t(byte);
    }
    if (good) {
        memcpy(key, next, sizeof key);
        name = std::string(owner ? owner : "").substr(0, 60);
        paired = true;
        nvs_handle_t saved;
        if (nvs_open("hub", NVS_READWRITE, &saved) == ESP_OK) {
            nvs_set_blob(saved, "key", key, sizeof key);
            nvs_set_str(saved, "name", name.c_str());
            if (nvs_commit(saved) != ESP_OK) ESP_LOGW(TAG, "pairing not saved");
            nvs_close(saved);
        }
    }
    cJSON_Delete(json);
    return good;
}

// {"type":"relay",...,"url":"wss://..." or null}, from the computer itself.
static void remember(const std::string &message) {
    cJSON *json = cJSON_Parse(message.c_str());
    const char *url = cJSON_GetStringValue(cJSON_GetObjectItem(json, "url"));
    std::string next = url && strlen(url) < 128 ? url : "";
    cJSON_Delete(json);
    {
        std::lock_guard guard(lock);
        if (next == relay) return;
        relay = next;
    }
    nvs_handle_t saved;
    if (nvs_open("hub", NVS_READWRITE, &saved) != ESP_OK) return;
    nvs_set_str(saved, "relay", next.c_str());
    if (nvs_commit(saved) != ESP_OK) ESP_LOGW(TAG, "relay not saved");
    nvs_close(saved);
    ESP_LOGI(TAG, "away from home: %s", next.empty() ? "off" : "on");
}

// Runs in the client's own task.
static void event(void *, esp_event_base_t, int32_t type, void *data) {
    static std::string message;
    static bool skip, sound;
    const auto *e = static_cast<esp_websocket_event_data_t *>(data);
    switch (type) {
    case WEBSOCKET_EVENT_CONNECTED: {
        std::lock_guard guard(lock);
        link_ = Link::Open;
        message.clear();
        break;
    }
    case WEBSOCKET_EVENT_DISCONNECTED:
    case WEBSOCKET_EVENT_CLOSED:
    case WEBSOCKET_EVENT_FINISH: {
        aloud::end();
        update::drop();
        std::lock_guard guard(lock);
        link_ = Link::Closed;
        break;
    }
    case WEBSOCKET_EVENT_DATA:
        if (e->op_code > 2) return; // ping, pong, close
        // A long message comes in pieces.
        if (e->op_code && !e->payload_offset) {
            message.clear();
            skip = false;
            sound = e->op_code == 2;
        }
        skip = skip || message.size() + e->data_len > maxMessage;
        if (skip) return;
        message.append(e->data_ptr, e->data_len);
        if (!e->fin || e->payload_offset + e->data_len < e->payload_len) return;
        // His voice goes straight to the speaker, in the order it comes.
        if (sound) {
            aloud::packet(message.data(), message.size());
            message.clear();
            return;
        }
        if (!message.rfind(R"({"type":"voice")", 0)) {
            if (message.find(R"("state":"start")") != std::string::npos) aloud::begin();
            else aloud::end();
            message.clear();
            return;
        }
        if (!message.rfind(R"({"type":"recording")", 0)) {
            recorder::told(message);
            message.clear();
            return;
        }
        if (!message.rfind(R"({"type":"backup")", 0)) {
            recorder::carry(std::move(message));
            message.clear();
            return;
        }
        if (!message.rfind(R"({"type":"update")", 0) && message.find(R"("data":")") != std::string::npos) {
            update::piece(message);
            message.clear();
            return;
        }
        if (!message.rfind(R"({"type":"network")", 0)) {
            addNetwork(message);
            message.clear();
            return;
        }
        if (!message.rfind(R"({"type":"relay")", 0)) {
            remember(message);
            message.clear();
            return;
        }
        {
            std::lock_guard guard(lock);
            if (pairingLink) reply = std::move(message);
            else if (incoming.size() < maxPending) incoming.push_back(std::move(message));
            else link_ = Link::Closed; // too far behind: start over with the whole state
        }
        message.clear();
        break;
    default: return;
    }
    wake();
}

struct Address { std::string host; int port; };
static std::vector<Address> find() {
    std::vector<Address> found;
    mdns_result_t *results = nullptr;
    if (mdns_query_ptr("_fredo", "_tcp", 1500, 4, &results) != ESP_OK) return found;
    for (auto *r = results; r; r = r->next)
        for (auto *a = r->addr; a; a = a->next)
            if (a->addr.type == ESP_IPADDR_TYPE_V4) {
                char text[16];
                esp_ip4addr_ntoa(&a->addr.u_addr.ip4, text, sizeof text);
                found.push_back({text, r->port});
            }
    mdns_query_results_free(results);
    return found;
}

// One connection, from its handshake until it ends. True if it opened. `far`: through the relay.
static bool session(const Address &at, const std::string &pairing, const away::Place *far = nullptr) {
    const bool pairs = !pairing.empty();
    const std::string identity = pairs ? "pair:" + id : id;
    const psk_hint_key_t secret = {
        .key = pairs ? reinterpret_cast<const uint8_t *>(pairing.data()) : key,
        .key_size = pairs ? pairing.size() : sizeof key,
        .hint = identity.c_str(),
    };
    auto ssl = far ? away::transport(*far, identity, key, sizeof key) : esp_transport_ssl_init();
    assert(ssl);
    if (!far) esp_transport_ssl_set_psk_key_hint(ssl, &secret);
    auto ws = esp_transport_ws_init(ssl);
    assert(ws);
    esp_transport_ws_config_t path = {};
    path.ws_path = "/ws";
    path.propagate_control_frames = true; // the client counts the pongs
    ESP_ERROR_CHECK(esp_transport_ws_set_config(ws, &path));
    esp_websocket_client_config_t config = {};
    config.host = at.host.c_str();
    config.port = at.port;
    config.disable_auto_reconnect = true; // the address may change: look again
    config.task_core_id_set = true;
    config.task_core_id = 0;
    config.task_prio = 2;
    config.task_stack = 8 * 1024;
    config.buffer_size = 4096;
    config.network_timeout_ms = far ? 15000 : 8000;
    config.ping_interval_sec = far ? 30 : 10;
    config.pingpong_timeout_sec = far ? 70 : 25;
    config.ext_transport = ws;
    auto client = esp_websocket_client_init(&config);
    assert(client);
    ESP_ERROR_CHECK(esp_websocket_register_events(client, WEBSOCKET_EVENT_ANY, event, nullptr));
    {
        std::lock_guard guard(lock);
        link_ = Link::Opening;
        pairingLink = pairs;
        reply.clear();
        outgoing.clear();
        xMessageBufferReset(speech);
        if (!pairs) outgoing.push_back(R"({"type":"hello","protocol":1,"robot":{"kind":"device","name":"Fredo",)" + update::build() + "}}");
    }
    bool opened = false;
    if (esp_websocket_client_start(client) == ESP_OK) {
        for (;;) {
            EXT_RAM_BSS_ATTR static char piece[4096];
            std::string message, answer;
            size_t heard = 0;
            Link now;
            {
                std::lock_guard guard(lock);
                now = wifi && code == pairing ? link_ : Link::Closed;
                answer = reply;
                if (now == Link::Open) heard = xMessageBufferReceive(speech, piece, sizeof piece, 0);
                if (now == Link::Open && !heard && !outgoing.empty()) {
                    message = std::move(outgoing.front());
                    outgoing.pop_front();
                }
            }
            if (pairs && !answer.empty() && keep(answer)) {
                ESP_LOGI(TAG, "paired");
                std::lock_guard guard(lock);
                if (code == pairing) code.clear();
                break;
            }
            if (now == Link::Closed) break;
            if (now == Link::Open && !opened) {
                opened = true;
                // Everything here is small: nothing waits for the last thing to be acknowledged.
                const int yes = 1;
                if (!far) setsockopt(esp_transport_get_socket(ssl), IPPROTO_TCP, TCP_NODELAY, &yes, sizeof yes);
                if (!pairs) {
                    ESP_LOGI(TAG, "connected%s", far ? " from away" : "");
                    show(Ui::Hub::Connected);
                }
            }
            if (heard) {
                if (esp_websocket_client_send_bin(client, piece, heard, pdMS_TO_TICKS(5000)) < 0) break;
            } else if (message.empty()) rest(1000);
            else if (esp_websocket_client_send_text(client, message.data(), message.size(), pdMS_TO_TICKS(5000)) < 0) break;
        }
    }
    esp_websocket_client_destroy(client);
    esp_transport_destroy(ws);
    esp_transport_destroy(ssl);
    std::lock_guard guard(lock);
    link_ = Link::Closed;
    outgoing.clear();
    if (opened && !pairs) {
        ESP_LOGI(TAG, "disconnected");
        incoming.clear();
        incoming.push_back(R"({"type":"offline"})");
    }
    return opened;
}

static void run(void *) {
    int wait = 2000;
    bool alone = false, asked = false;
    int misses = 0;
    for (bool stale = true;;) {
        std::string pairing;
        bool on;
        {
            std::lock_guard guard(lock);
            pairing = code;
            on = wifi;
        }
        if (!pairing.empty()) {
            stale = true;
        } else if (stale) {
            show(paired ? Ui::Hub::Connecting : Ui::Hub::Unpaired);
            stale = false;
        }
        if (!on || (pairing.empty() && !paired)) {
            ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
            continue;
        }
        const bool before = paired;
        bool opened = false;
        const int64_t began = esp_timer_get_time();
        if (!asked) checkNetwork(); // whether the router ever answers
        asked = true;
        const auto hubs = find();
        if (hubs.empty()) checkNetwork();
        if (hubs.empty() && !alone) ESP_LOGI(TAG, "no computer in sight");
        alone = hubs.empty();
        for (const auto &at : hubs) {
            if ((opened = session(at, pairing))) break;
            ESP_LOGW(TAG, "%s:%d did not open", at.host.c_str(), at.port);
        }
        // Not here, twice in a row: maybe this is another network.
        misses = hubs.empty() && pairing.empty() ? misses + 1 : 0;
        bool tried = false;
        if (misses >= 2) {
            std::string server;
            {
                std::lock_guard guard(lock);
                server = relay;
            }
            away::Place far;
            if ((tried = away::place(server, key, sizeof key, far))) {
                opened = session({far.host, far.port}, "", &far);
                if (opened) misses = 1;
            }
        }
        hub::Search how;
        {
            std::lock_guard guard(lock);
            how = pace;
        }
        // A computer that sleeps wakes up for some seconds every few minutes, all night: on the
        // battery that is not finding it, or he would begin again to look every 2 s each time.
        constexpr int64_t stays = 120 * 1000000ll;
        const bool found = opened && (how != hub::Search::Least || esp_timer_get_time() - began > stays);
        // Hubs that do not know this key, nobody at the other end, or he is asleep: ask less and less.
        wait = (hubs.empty() && !tried && how == hub::Search::Often) || found || !pairing.empty()
                   ? 2000 : std::min(2 * wait, how == hub::Search::Least ? 120000 : 32000);
        stale = stale || opened;
        // Just paired: come back with the new key right away.
        if (!pairing.empty() && (opened || paired != before)) continue;
        rest(wait);
    }
}

void hub::online(bool on) {
    {
        std::lock_guard guard(lock);
        if (wifi == on) return;
        wifi = on;
    }
    wake();
}

void hub::search(Search how) {
    {
        std::lock_guard guard(lock);
        if (pace == how) return;
        pace = how;
    }
    if (how == Search::Often) wake(); // look now, not when the wait is over
}

void hub::send(const std::string &json) {
    {
        std::lock_guard guard(lock);
        if (link_ != Link::Open || pairingLink) return;
        outgoing.push_back(json);
    }
    wake();
}

bool hub::linked() {
    std::lock_guard guard(lock);
    return link_ == Link::Open && !pairingLink;
}

void hub::hear(const void *packet, size_t bytes) {
    {
        std::lock_guard guard(lock);
        if (link_ != Link::Open || pairingLink) return;
        if (!xMessageBufferSend(speech, packet, bytes, 0)) ESP_LOGW(TAG, "too slow: some of the voice is lost");
    }
    wake();
}

std::string hub::poll() {
    std::lock_guard guard(lock);
    if (incoming.empty()) return {};
    auto message = std::move(incoming.front());
    incoming.pop_front();
    return message;
}

void hub::start(Ui &owner) {
    ui = &owner;
    load();
    speech = xMessageBufferCreateWithCaps(64 * 1024, MALLOC_CAP_SPIRAM);
    assert(speech);
    // In the LVGL thread.
    ui->onHub = [](bool pairing) {
        std::string next;
        if (pairing) {
            constexpr char letters[] = "abcdefghjkmnpqrstuvwxyz23456789";
            for (int i = 0; i < 10; ++i) next += letters[esp_random() % (sizeof letters - 1)];
            ui->setHub(Ui::Hub::Pairing, (next.substr(0, 5) + "-" + next.substr(5)).c_str());
        }
        {
            std::lock_guard guard(lock);
            code = next;
        }
        wake();
    };
    const auto made = xTaskCreatePinnedToCore(run, "hub", 6 * 1024, nullptr, 2, &task, 0);
    assert(made == pdPASS);
}
