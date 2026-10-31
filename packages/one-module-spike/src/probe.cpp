#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <malloc.h>
#include <sys/stat.h>

// Layout shared with `Probe` in lib.rs; both sides assert the same numbers.
struct Probe {
  uint8_t tag;
  int64_t wide;
  double real;
  uint32_t count;
};
static_assert(sizeof(Probe) == 32 && alignof(Probe) == 8, "Probe size");
static_assert(offsetof(Probe, tag) == 0 && offsetof(Probe, wide) == 8, "Probe offsets");
static_assert(offsetof(Probe, real) == 16 && offsetof(Probe, count) == 24, "Probe offsets");

extern "C" {
int botzin_spike_rust(int value);
int64_t botzin_spike_rust_mix_i64(int64_t left, int64_t right);
double botzin_spike_rust_scale_f64(double value);
void botzin_spike_rust_fill_probe(Probe* out, uint32_t count);
int64_t botzin_spike_rust_probe_checksum(const Probe* probe);
uint8_t* botzin_spike_rust_alloc(size_t len);
int botzin_spike_rust_fs_check(void);

int botzin_spike_cpp(int value) { return value * 3 + 2; }
int botzin_spike_cpp_calls_rust(int value) { return botzin_spike_rust(value); }
int64_t botzin_spike_cpp_mix_i64(int64_t left, int64_t right) { return left * 3 + right; }
double botzin_spike_cpp_scale_f64(double value) { return value * 1.5 + 0.25; }
void botzin_spike_cpp_fill_probe(Probe* out, uint32_t count) {
  out->tag = 7;
  out->wide = 0x0123456789abcdefLL;
  out->real = -2.5;
  out->count = count;
}
int64_t botzin_spike_cpp_probe_checksum(const Probe* p) { return p->wide + p->tag + p->count; }
uint8_t* botzin_spike_cpp_alloc(size_t len) {
  auto* block = static_cast<uint8_t*>(malloc(len));
  for (size_t i = 0; block != nullptr && i < len; ++i) block[i] = 0x5A;
  return block;
}
size_t botzin_spike_cpp_heap_used(void) { return static_cast<size_t>(mallinfo().uordblks); }
int botzin_spike_cpp_apply(int (*callback)(int), int value) { return callback(value); }

// Crosses the boundary from C++ to Rust with the risky types; returns 0 or the number of the first failure.
int botzin_spike_cpp_abi_selftest(void) {
  const int64_t left = 0x123456789abcdef0LL;
  if (botzin_spike_rust_mix_i64(left, -5) != left * 3 - 5) return 1;
  if (botzin_spike_rust_scale_f64(10.0) != 15.25) return 2;
  Probe probe = {};
  botzin_spike_rust_fill_probe(&probe, 9);
  if (probe.tag != 7 || probe.wide != 0x0123456789abcdefLL || probe.real != -2.5 || probe.count != 9) return 3;
  if (botzin_spike_rust_probe_checksum(&probe) != botzin_spike_cpp_probe_checksum(&probe)) return 4;

  // Allocated by Rust, freed by C++, and the C allocator's accounting returns to its starting value.
  size_t before = botzin_spike_cpp_heap_used();
  uint8_t* block = botzin_spike_rust_alloc(64);
  if (block == nullptr) return 5;
  for (int i = 0; i < 64; ++i)
    if (block[i] != 0xA5) return 6;
  if (botzin_spike_cpp_heap_used() <= before) return 7;
  free(block);
  if (botzin_spike_cpp_heap_used() != before) return 8;

  // C++ writes a file; Rust reads it with std::fs (stat, dirent, timespec layouts) and writes another.
  FILE* out = fopen("/spike-cpp.txt", "w");
  if (out == nullptr) return 9;
  fputs("hello", out);
  fclose(out);
  int rust_fs = botzin_spike_rust_fs_check();
  if (rust_fs != 0) return 100 + rust_fs;
  struct stat info;
  if (stat("/spike-rust.txt", &info) != 0 || info.st_size != 10 || !S_ISREG(info.st_mode)) return 10;
  char text[16] = {};
  FILE* in = fopen("/spike-rust.txt", "r");
  if (in == nullptr || fread(text, 1, 10, in) != 10) return 11;
  fclose(in);
  if (text[0] != 'r' || text[9] != 'e') return 12;
  return 0;
}
}
