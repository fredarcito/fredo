set(gen "${CMAKE_CURRENT_BINARY_DIR}/assets")
set(base "${CMAKE_CURRENT_LIST_DIR}/../../..")
set(fonts "${gen}/fredo22.c" "${gen}/fredo34.c" "${gen}/fredo48.c" "${gen}/fredo68.c")
set(sources ui.cpp view.cpp robot.cpp "${gen}/assets.hpp" ${fonts})
if(ESP_PLATFORM)
  idf_component_register(SRCS ${sources} INCLUDE_DIRS "." "../../motion" REQUIRES lvgl__lvgl)
  set(target ${COMPONENT_LIB})
else()
  add_library(fredo_ui ${sources})
  target_link_libraries(fredo_ui PUBLIC lvgl)
  target_include_directories(fredo_ui PUBLIC .)
  set(target fredo_ui)
endif()
find_program(NODE_EXE node REQUIRED)
add_custom_command(OUTPUT "${gen}/assets.hpp" ${fonts}
  COMMAND "${NODE_EXE}" --experimental-strip-types --no-warnings "${CMAKE_CURRENT_LIST_DIR}/generate.mjs" "${gen}"
  DEPENDS generate.mjs lighting.mjs ../../motion/generate.mjs
    "${base}/packages/face/spec/face.json" "${base}/packages/face/spec/moves.json"
    "${base}/packages/face/spec/palettes.json" "${base}/packages/face/src/compute.ts"
    "${base}/packages/virtual/src/ui/rim-path.ts"
    "${base}/packages/virtual/src/samples.ts" "${base}/packages/virtual/src/ui/app-colors.ts"
    "${base}/packages/ui/src/icons.ts" "${base}/package-lock.json"
  VERBATIM)
target_include_directories(${target} PRIVATE "${gen}" PUBLIC ../../motion)
target_compile_features(${target} PUBLIC cxx_std_17)
