idf_component_register(SRCS main.cpp care.cpp screen.cpp channels.cpp speaker.cpp microphone.cpp recorder.cpp update.cpp apps.cpp buttons.cpp power.cpp diary.cpp motion.cpp network.cpp hub.cpp away.cpp PRIV_REQUIRES app_update esp_app_format fredo_ui nvs_flash esp_driver_gpio esp_driver_i2s esp_driver_tsens esp_lcd esp_timer esp_wifi esp_netif lwip esp_event esp-tls esp_http_client tcp_transport mbedtls)
# run.sh --bench: walks through the UI by itself to measure frames.
if(FREDO_BENCH)
  target_compile_definitions(${COMPONENT_LIB} PRIVATE FREDO_BENCH=1)
endif()
# ESP_LV_ADAPTER_DEFAULT_CONFIG leaves fields out, which C++ warns about.
target_compile_options(${COMPONENT_LIB} PRIVATE -Wno-missing-field-initializers)
# channels.cpp keeps the sound's channels, to stop them.
target_link_options(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=i2s_new_channel")

# The setup page blames the password for any failure. Its own text, with the usual reason: the
# phone that fills it in is the one that shares its internet, and stops when it joins the board.
file(READ "${CMAKE_CURRENT_LIST_DIR}/../managed_components/78__esp-wifi-connect/assets/wifi_configuration.html" page)
set(before "No se ha podido conectar al Wi-Fi. Comprueba el nombre y la contraseña.")
string(FIND "${page}" "${before}" at)
if(at EQUAL -1)
  message(FATAL_ERROR "the Wi-Fi setup page changed: look for its new text")
endif()
string(REPLACE "${before}" "No se pudo conectar. Revisa la contraseña y que la red siga encendida. Si es la de este mismo teléfono, se apagó al entrar aquí: agrégala desde la app de Fredo en la Mac." page "${page}")
file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/wifi_page.html" "${page}")
target_add_binary_data(${COMPONENT_LIB} "${CMAKE_CURRENT_BINARY_DIR}/wifi_page.html" TEXT)
target_link_options(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=_binary_wifi_configuration_html_start"
  "-Wl,--defsym=__wrap__binary_wifi_configuration_html_start=_binary_wifi_page_html_start")
