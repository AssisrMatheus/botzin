#include <cmath>

// A separate C++ portion of each tick exercises the linked Emscripten libm.
extern "C" double botzin_determinism_cpp_force(double x, double y, int input) {
  const double angle = std::atan2(y, x + 1.0);
  return std::sin(angle + input * 0.001) + std::cos(x * 0.01) + std::sqrt(y * y + 1.0) * 0.01;
}
