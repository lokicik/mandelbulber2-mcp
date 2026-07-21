cmake_minimum_required(VERSION 3.20)
project(mandelbulber_supervisor LANGUAGES CXX)

add_executable(mandelbulber-supervisor supervisor.cpp)
target_compile_features(mandelbulber-supervisor PRIVATE cxx_std_20)
if(MSVC)
  target_compile_options(mandelbulber-supervisor PRIVATE /W4 /WX /guard:cf /utf-8)
  target_link_options(mandelbulber-supervisor PRIVATE /DYNAMICBASE /NXCOMPAT /CETCOMPAT)
endif()
