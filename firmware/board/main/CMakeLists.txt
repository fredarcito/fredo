idf_component_register(SRCS main.cpp care.cpp screen.cpp speaker.cpp microphone.cpp recorder.cpp apps.cpp buttons.cpp power.cpp motion.cpp network.cpp hub.cpp away.cpp PRIV_REQUIRES fredo_ui nvs_flash esp_driver_gpio esp_driver_tsens esp_lcd esp_timer esp_wifi esp_netif esp_event esp-tls esp_http_client tcp_transport mbedtls)
# The clock's zone, in POSIX form: run.sh takes it from this computer.
if(NOT FREDO_TZ)
  set(FREDO_TZ UTC0)
endif()
file(CONFIGURE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/zone.hpp" CONTENT "#pragma once\n#define FREDO_TZ \"@FREDO_TZ@\"\n" @ONLY)
target_include_directories(${COMPONENT_LIB} PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
# run.sh --bench: walks through the UI by itself to measure frames.
if(FREDO_BENCH)
  target_compile_definitions(${COMPONENT_LIB} PRIVATE FREDO_BENCH=1)
endif()
# ESP_LV_ADAPTER_DEFAULT_CONFIG leaves fields out, which C++ warns about.
target_compile_options(${COMPONENT_LIB} PRIVATE -Wno-missing-field-initializers)
