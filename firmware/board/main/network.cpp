#include "network.hpp"
#include "hub.hpp"
#include "mdns.h"
#include "bsp/esp-bsp.h"
#include "esp_log.h"
#include "esp_netif_sntp.h"
#include "esp_random.h"
#include "esp_wifi.h"
#include "nvs.h"
#include "ssid_manager.h"
#include "wifi_manager.h"
#include <cstring>

using fredo::Ui;
static const char *TAG = "network";
static Ui *ui;
static QueueHandle_t commands;
enum class Command : uint8_t { Join, Setup, Saved };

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
        wait = portMAX_DELAY;
        switch (command) {
        case Command::Setup: wifi.StartConfigAp(); break;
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

void startNetwork(Ui &owner) {
    ui = &owner;
    commands = xQueueCreate(8, sizeof(Command));
    assert(commands);
    ui->onWifi = [](bool setup) { order(setup ? Command::Setup : Command::Join); };
    // Below the painter: joining a network must not slow the face.
    const auto made = xTaskCreatePinnedToCore(run, "network", 6 * 1024, nullptr, 2, nullptr, 0);
    assert(made == pdPASS);
}
