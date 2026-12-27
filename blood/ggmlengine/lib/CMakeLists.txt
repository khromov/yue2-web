# The library `yue2-ggml`: the C++ engine's networks for the port, with ggml inside. build.ts beside this folder runs it.
cmake_minimum_required(VERSION 3.14...3.28)
project(yue2-ggml LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(RUACH "${CMAKE_CURRENT_SOURCE_DIR}/../../../vendor/Ruach_Studio/build" CACHE PATH "The C++ engine's source")
if(NOT EXISTS "${RUACH}/src/qwen3-lm.h" OR NOT EXISTS "${RUACH}/ggml/CMakeLists.txt")
    message(FATAL_ERROR "The C++ engine's source is not in ${RUACH}: git submodule update --init vendor/Ruach_Studio")
endif()

# one file to put beside the program: ggml goes into it
set(BUILD_SHARED_LIBS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CMAKE_CXX_VISIBILITY_PRESET hidden)
set(CMAKE_C_VISIBILITY_PRESET hidden)

# as in the C++ engine's own CMakeLists.txt
find_package(Threads REQUIRED)
add_compile_definitions(GGML_MAX_NAME=128)
if(MSVC)
    add_compile_definitions(_CRT_SECURE_NO_WARNINGS)
endif()
if(NOT DEFINED GGML_CUDA_GRAPHS)
    set(GGML_CUDA_GRAPHS_DEFAULT ON)
endif()
if(NOT DEFINED GGML_LLAMAFILE)
    set(GGML_LLAMAFILE_DEFAULT ON)
endif()
add_subdirectory("${RUACH}/ggml" ggml)
add_library(yyjson STATIC "${RUACH}/vendor/yyjson/yyjson.c")
target_include_directories(yyjson PUBLIC "${RUACH}/vendor/yyjson")

# the note finder's network, which the web app has as a file, goes into the library
set(SWIFT_F0 "${CMAKE_CURRENT_SOURCE_DIR}/../../../static/studio/swift-f0/swift-f0-0.3.0.bin")
file(READ "${SWIFT_F0}" bytes HEX)
string(REGEX REPLACE "(..)" "0x\\1," bytes "${bytes}")
file(CONFIGURE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/swift_f0_file.h" CONTENT "static const unsigned char SWIFT_F0[] = { @bytes@ };\n" @ONLY)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${SWIFT_F0}")

add_library(yue2-ggml SHARED engine.cpp)
set_target_properties(yue2-ggml PROPERTIES PREFIX "")
target_include_directories(yue2-ggml PRIVATE "${RUACH}/src" "${RUACH}" "${CMAKE_CURRENT_BINARY_DIR}")
target_link_libraries(yue2-ggml PRIVATE ggml yyjson Threads::Threads)
if(NOT MSVC AND NOT APPLE)
    # ggml's own names stay inside
    target_link_options(yue2-ggml PRIVATE "-Wl,--exclude-libs,ALL")
endif()
