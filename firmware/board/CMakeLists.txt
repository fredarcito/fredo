cmake_minimum_required(VERSION 3.22)
set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../components")
# One version for the app and the board that goes with it.
file(READ "${CMAKE_CURRENT_LIST_DIR}/../../packages/desktop/package.json" app)
string(JSON PROJECT_VER GET "${app}" version)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_CURRENT_LIST_DIR}/../../packages/desktop/package.json")
include($ENV{IDF_PATH}/tools/cmake/project.cmake)
idf_build_set_property(MINIMAL_BUILD ON)
project(fredo)
