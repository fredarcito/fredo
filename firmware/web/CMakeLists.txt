cmake_minimum_required(VERSION 3.22)
project(fredo_web LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CONFIG_LV_BUILD_DEMOS OFF CACHE BOOL "")
set(CONFIG_LV_BUILD_EXAMPLES OFF CACHE BOOL "")
set(CONFIG_LV_USE_THORVG_INTERNAL OFF CACHE BOOL "")
# Same LVGL configuration and sources as the board and the native simulator.
set(native "${CMAKE_CURRENT_SOURCE_DIR}/../native")
set(LV_BUILD_CONF_PATH "${native}/lv_conf.h" CACHE FILEPATH "")
add_subdirectory("${native}/build/deps/lvgl-9.5.0" lvgl EXCLUDE_FROM_ALL)
add_subdirectory(../components/fredo_ui fredo_ui)

add_executable(fredo main.cpp)
target_link_libraries(fredo PRIVATE fredo_ui)
set_target_properties(fredo PROPERTIES SUFFIX ".js")
target_link_options(fredo PRIVATE
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createFredo -sENVIRONMENT=web
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=33554432
  "-sEXPORTED_RUNTIME_METHODS=['HEAPU8','UTF8ToString','stringToNewUTF8']"
  "-sEXPORTED_FUNCTIONS=['_malloc','_free']")
