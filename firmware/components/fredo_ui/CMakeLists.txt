set(gen "${CMAKE_CURRENT_BINARY_DIR}/assets")
set(base "${CMAKE_CURRENT_LIST_DIR}/../../..")
set(fonts "${gen}/fredo14.c" "${gen}/fredo22.c" "${gen}/fredo34.c" "${gen}/fredo48.c" "${gen}/fredo68.c" "${gen}/fredo86.c" "${gen}/fredo108.c" "${gen}/fredo184.c")
set(sources raster.cpp ui.cpp view.cpp robot.cpp live.cpp voice.cpp maze.cpp potato.cpp pulse.cpp map.cpp orbit.cpp orbit_paint.cpp "${gen}/assets.hpp" ${fonts})
if(ESP_PLATFORM)
  idf_component_register(SRCS ${sources} INCLUDE_DIRS "." "../../motion" REQUIRES lvgl__lvgl)
  set(target ${COMPONENT_LIB})
else()
  set(target fredo_ui)
  if(FREDO_RETINA)
    set(target fredo_ui_retina)
    set(asset_profile --retina)
  endif()
  add_library(${target} ${sources})
  target_link_libraries(${target} PUBLIC lvgl)
  target_include_directories(${target} PUBLIC .)
  if(FREDO_RETINA)
    target_compile_definitions(${target} PUBLIC FREDO_FLOATING=1)
  endif()
endif()
find_program(NODE_EXE node REQUIRED)
add_custom_command(OUTPUT "${gen}/assets.hpp" ${fonts}
  COMMAND "${NODE_EXE}" --experimental-strip-types --no-warnings "${CMAKE_CURRENT_LIST_DIR}/generate.mjs" "${gen}" ${asset_profile}
  DEPENDS generate.mjs lighting.mjs ../../motion/generate.mjs
    "${base}/packages/face/spec/face.json" "${base}/packages/face/spec/moves.json"
    "${base}/packages/face/spec/palettes.json" "${base}/packages/face/src/head.ts"
    data/rim-path.ts
    data/module-icons.ts data/app-colors.ts data/app-art.mjs
    "${base}/packages/ui/src/icons.ts" "${base}/package-lock.json"
  VERBATIM)
target_include_directories(${target} PRIVATE "${gen}" PUBLIC ../../motion)
target_compile_features(${target} PUBLIC cxx_std_17)
