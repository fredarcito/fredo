#include "network.hpp"
#include "hub.hpp"
#include "cJSON.h"
#include "mdns.h"
#include "bsp/esp-bsp.h"
#include "esp_log.h"
#include "esp_netif_sntp.h"
#include "esp_random.h"
#include "esp_wifi.h"
#include "nvs.h"
#include "ping/ping_sock.h"
#include "ssid_manager.h"
#include "wifi_manager.h"
#include <cstring>
#include <deque>
#include <mutex>

using fredo::Ui;
static const char *TAG = "network";
static Ui *ui;
static QueueHandle_t commands;
enum class Command : uint8_t { Join, Setup, Saved, Again, Add };

struct Added { std::string id, name, password; };
static std::mutex addedLock;
static std::deque<Added> added;

static void order(Command command) { xQueueSend(commands, &command, 0); }

static void show(Ui::Wifi state, const std::string &name = "", const std::string &key = "") {
    ESP_ERROR_CHECK(bsp_display_lock(-1));
    ui->setWifi(state, name.c_str(), key.c_str());
    bsp_display_unlock();
}

// The component opens its network to anyone, and the home's password travels
// through it: close it with a new key each time, which goes in the code.
static std::string closeSetupNetwork() {
    constexpr char letters[] = "abcdefghjkmnpqrstuvwxyz23456789";
    std::string key;
    for (int i = 0; i < 10; ++i) key += letters[esp_random() % (sizeof letters - 1)];
    wifi_config_t config;
    ESP_ERROR_CHECK(esp_wifi_get_config(WIFI_IF_AP, &config));
    config.ap.authmode = WIFI_AUTH_WPA2_PSK;
    strlcpy(reinterpret_cast<char *>(config.ap.password), key.c_str(), sizeof config.ap.password);
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &config));
    return key;
}

// The key it joined with, for the code that visitors scan. Never in the log.
static std::string keyOf(const std::string &name) {
    for (const auto &saved : SsidManager::GetInstance().GetSsidList())
        if (saved.ssid == name) return saved.password;
    return "";
}

static void changed(WifiEvent event, const std::string &data) {
    static bool timed;
    switch (event) {
    case WifiEvent::Scanning: show(Ui::Wifi::Connecting); break;
    case WifiEvent::Connecting: show(Ui::Wifi::Connecting, data); break;
    case WifiEvent::Connected: {
        const auto key = keyOf(data);
        ESP_LOGI(TAG, "connected%s", key.empty() ? " to an open network" : "");
        show(Ui::Wifi::Connected, data, key);
        hub::online(true);
        if (!timed) timed = esp_netif_sntp_start() == ESP_OK;
        break;
    }
    case WifiEvent::Disconnected:
        hub::online(false);
        show(Ui::Wifi::Connecting);
        break;
    case WifiEvent::ConfigModeEnter: {
        hub::online(false);
        const auto key = closeSetupNetwork();
        show(Ui::Wifi::Setup, WifiManager::GetInstance().GetApSsid(), key);
        break;
    }
    case WifiEvent::ConfigModeExit: order(Command::Join); break;
    }
}

static bool firstTime() {
    nvs_handle_t settings;
    if (nvs_open("ui", NVS_READWRITE, &settings) != ESP_OK) return false;
    uint8_t asked = 0;
    nvs_get_u8(settings, "wifi_asked", &asked);
    if (!asked) {
        nvs_set_u8(settings, "wifi_asked", 1);
        nvs_commit(settings);
    }
    nvs_close(settings);
    return !asked;
}

static void run(void *) {
    auto &wifi = WifiManager::GetInstance();
    WifiManagerConfig config;
    config.ssid_prefix = "Fredo";
    config.language = "es-ES";
    config.station_hostname = "fredo";
    wifi.SetEventCallback(changed);
    if (!wifi.Initialize(config)) {
        ESP_LOGE(TAG, "no Wi-Fi: Fredo works on its own");
        vTaskDelete(nullptr);
    }
    esp_sntp_config_t clock = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
    clock.start = false;
    clock.sync_cb = [](timeval *) { ESP_LOGI(TAG, "clock set"); };
    ESP_ERROR_CHECK(esp_netif_sntp_init(&clock));
    ESP_ERROR_CHECK(mdns_init());
    // The page ends the setup, unless the phone lost it when the channel moved.
    ESP_ERROR_CHECK(esp_event_handler_instance_register(IP_EVENT, IP_EVENT_STA_GOT_IP,
        [](void *, esp_event_base_t, int32_t, void *) { order(Command::Saved); }, nullptr, nullptr));

    if (!SsidManager::GetInstance().GetSsidList().empty()) {
        order(Command::Join);
    } else if (firstTime()) {
        ESP_ERROR_CHECK(bsp_display_lock(-1));
        ui->openWifi();
        bsp_display_unlock();
        order(Command::Setup);
    }
    TickType_t wait = portMAX_DELAY;
    for (Command command;;) {
        if (!xQueueReceive(commands, &command, wait)) command = Command::Join;
        if (command != Command::Add) wait = portMAX_DELAY;
        switch (command) {
        case Command::Setup: wifi.StartConfigAp(); break;
        case Command::Again:
            if (wifi.IsConfigMode() || !wifi.IsConnected()) break;
            wifi.StopStation();
            wifi.StartStation();
            break;
        case Command::Add: {
            Added one;
            {
                std::lock_guard guard(addedLock);
                if (added.empty()) break;
                one = std::move(added.front());
                added.pop_front();
            }
            SsidManager::GetInstance().AddSsid(one.name, one.password);
            ESP_LOGI(TAG, "one more network, %d in all", int(SsidManager::GetInstance().GetSsidList().size()));
            hub::send(R"({"type":"network","id":")" + one.id + "\"}");
            break;
        }
        case Command::Saved:
            if (wifi.IsConfigMode()) wait = pdMS_TO_TICKS(8000);
            break;
        case Command::Join:
            if (SsidManager::GetInstance().GetSsidList().empty()) {
                wifi.StopConfigAp();
                show(Ui::Wifi::Off);
            } else if (wifi.IsConfigMode() || !wifi.IsConnected()) {
                wifi.StartStation();
            }
            break;
        }
    }
}

void addNetwork(const std::string &message) {
    cJSON *json = cJSON_Parse(message.c_str());
    const char *id = cJSON_GetStringValue(cJSON_GetObjectItem(json, "id"));
    const char *name = cJSON_GetStringValue(cJSON_GetObjectItem(json, "name"));
    const char *password = cJSON_GetStringValue(cJSON_GetObjectItem(json, "password"));
    // The id goes back as it came: only what our hub writes.
    const bool good = id && strlen(id) <= 64 && strspn(id, "abcdefghijklmnopqrstuvwxyz0123456789-") == strlen(id) &&
                      name && *name && strlen(name) <= 32 && password && strlen(password) <= 63;
    if (good) {
        std::lock_guard guard(addedLock);
        added.push_back({id, name, password});
    }
    cJSON_Delete(json);
    if (good) order(Command::Add);
}

void checkNetwork() {
    static bool answers; // some routers never do: then this says nothing
    esp_netif_ip_info_t ip;
    auto *station = esp_netif_get_handle_from_ifkey("WIFI_STA_DEF");
    if (!station || esp_netif_get_ip_info(station, &ip) != ESP_OK || !ip.gw.addr) return;
    esp_ping_config_t config = ESP_PING_DEFAULT_CONFIG();
    config.count = 3;
    config.interval_ms = 100;
    config.target_addr.type = IPADDR_TYPE_V4;
    config.target_addr.u_addr.ip4.addr = ip.gw.addr;
    static SemaphoreHandle_t done = xSemaphoreCreateBinary();
    esp_ping_callbacks_t calls = {};
    calls.on_ping_end = [](esp_ping_handle_t, void *) { xSemaphoreGive(done); };
    esp_ping_handle_t ping;
    if (esp_ping_new_session(&config, &calls, &ping) != ESP_OK) return;
    xSemaphoreTake(done, 0);
    uint32_t replies = 1;
    if (esp_ping_start(ping) == ESP_OK && xSemaphoreTake(done, pdMS_TO_TICKS(5000)))
        esp_ping_get_profile(ping, ESP_PING_PROF_REPLY, &replies, sizeof replies);
    esp_ping_stop(ping);
    esp_ping_delete_session(ping);
    if (replies) {
        answers = true;
        return;
    }
    ESP_LOGW(TAG, "the router does not answer%s", answers ? ": joining again" : "");
    if (answers) order(Command::Again);
}

void startNetwork(Ui &owner) {
    ui = &owner;
    commands = xQueueCreate(8, sizeof(Command));
    assert(commands);
    ui->onWifi = [](bool setup) { order(setup ? Command::Setup : Command::Join); };
    // Below the painter: joining a network must not slow the face.
    const auto made = xTaskCreatePinnedToCore(run, "network", 6 * 1024, nullptr, 2, nullptr, 0);
    assert(made == pdPASS);
}
