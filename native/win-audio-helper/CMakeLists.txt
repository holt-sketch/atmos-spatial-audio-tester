cmake_minimum_required(VERSION 3.20)
project(win-audio-helper LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT WIN32)
  message(STATUS "win-audio-helper targets Windows (WASAPI / ISpatialAudioClient).")
endif()

add_executable(win-audio-helper
  src/main.cpp
  src/device_enum.cpp
  src/wasapi_backend.cpp
  src/spatial_backend.cpp
)

target_include_directories(win-audio-helper PRIVATE src)

if(WIN32)
  target_compile_definitions(win-audio-helper PRIVATE
    UNICODE
    _UNICODE
    NOMINMAX
    WIN32_LEAN_AND_MEAN
  )
  target_link_libraries(win-audio-helper PRIVATE
    ole32
    uuid
    avrt
    mmdevapi
    ksuser
    propsys
  )
  if(MSVC)
    target_compile_options(win-audio-helper PRIVATE /W4 /EHsc /O2)
  endif()
endif()
