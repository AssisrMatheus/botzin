// C++ half of the logging demo: logs through the Rust crate's C ABI, as Torque's Con::printf will.
#include "botzin_log.h"

extern "C" {
// Called from Rust (`botzin_demo_run`); every level goes through the same Rust sink as Rust's own records.
void botzin_demo_cpp_log(void) {
  botzin::log::write(botzin::log::Debug, "demo.cpp", "console debug from C++");
  botzin::log::write(botzin::log::Info, "demo.cpp", "console info from C++");
  botzin::log::write(botzin::log::Warn, "demo.cpp", "console warn from C++ roomSecret=hunter2");
  botzin::log::write(botzin::log::Error, "demo.cpp", "console error from C++");
}
}
