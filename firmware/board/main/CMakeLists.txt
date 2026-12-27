idf_component_register(SRCS main.cpp care.cpp screen.cpp channels.cpp speaker.cpp microphone.cpp recorder.cpp update.cpp apps.cpp buttons.cpp power.cpp diary.cpp motion.cpp network.cpp hub.cpp away.cpp PRIV_REQUIRES app_update esp_app_format fredo_ui nvs_flash esp_driver_gpio esp_driver_i2s esp_driver_tsens esp_lcd esp_timer esp_wifi esp_netif lwip esp_event esp-tls esp_http_client tcp_transport mbedtls)
# run.sh --bench: walks through the UI by itself to measure frames.
if(FREDO_BENCH)
  target_compile_definitions(${COMPONENT_LIB} PRIVATE FREDO_BENCH=1)
endif()
# ESP_LV_ADAPTER_DEFAULT_CONFIG leaves fields out, which C++ warns about.
target_compile_options(${COMPONENT_LIB} PRIVATE -Wno-missing-field-initializers)
# channels.cpp keeps the sound's channels, to stop them.
target_link_options(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=i2s_new_channel")
