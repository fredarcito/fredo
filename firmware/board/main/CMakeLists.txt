idf_component_register(SRCS main.cpp speaker.cpp PRIV_REQUIRES fredo_ui nvs_flash esp_timer)
# run.sh --bench: walks through the UI by itself to measure frames.
if(FREDO_BENCH)
  target_compile_definitions(${COMPONENT_LIB} PRIVATE FREDO_BENCH=1)
endif()
# ESP_LV_ADAPTER_DEFAULT_CONFIG leaves fields out, which C++ warns about.
target_compile_options(${COMPONENT_LIB} PRIVATE -Wno-missing-field-initializers)
