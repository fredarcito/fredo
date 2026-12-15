# Static cross-build only. ESP-IDF supplies the board startup code and drivers.
set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_SYSTEM_PROCESSOR xtensa)
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
set(CMAKE_C_COMPILER xtensa-esp32s3-elf-gcc)
set(CMAKE_CXX_COMPILER xtensa-esp32s3-elf-g++)
set(CMAKE_CXX_FLAGS_INIT "-fno-exceptions -fno-rtti -fstack-usage -ffunction-sections -fdata-sections")
