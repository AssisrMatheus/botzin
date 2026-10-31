#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <unistd.h>

extern "C" void botzin_snapshot_rust_tick(uint32_t *, size_t, uint32_t, size_t, uint32_t);

// Synthetic simulation state: `bytes` of integers, advanced half by Rust and half by C++.
static uint32_t *state;
static size_t count;
static size_t stride = 1; // a tick touches every `stride`-th 256-byte block
static uint32_t tracking; // non-zero: the write barrier is active (undo-log strategy)

// In-wasm snapshot ring (memory.copy). The region [region_base, region_end) is everything below the ring.
static uint8_t *ring;
static size_t region_base, region_len, ring_slots;

// Undo log for the dirty-block strategy: 256-byte blocks, copy-on-first-write per tick interval.
constexpr size_t kBlock = 256;
static uint32_t *dirty_bits;
static size_t block_count;
struct Log {
  uint32_t *index;
  uint8_t *data;
  uint32_t used;
};
static Log *logs;
static Log open_log;

extern "C" int botzin_snapshot_init(uint32_t bytes, uint32_t hot_stride) {
  count = bytes / sizeof(uint32_t);
  stride = hot_stride ? hot_stride : 1;
  state = static_cast<uint32_t *>(malloc(bytes));
  if (!state) return 0;
  for (size_t i = 0; i < count; ++i) state[i] = static_cast<uint32_t>(i * 2654435761u);
  return 1;
}

// Called by Rust and C++ before a write when tracking: saves the old block on first write in the interval.
extern "C" void botzin_snapshot_mark(const void *address) {
  size_t block = static_cast<size_t>(static_cast<const uint8_t *>(address) - reinterpret_cast<uint8_t *>(state)) / kBlock;
  uint32_t &word = dirty_bits[block >> 5];
  uint32_t bit = 1u << (block & 31);
  if (word & bit) return;
  word |= bit;
  uint32_t n = open_log.used++;
  open_log.index[n] = static_cast<uint32_t>(block);
  memcpy(open_log.data + static_cast<size_t>(n) * kBlock, reinterpret_cast<uint8_t *>(state) + block * kBlock, kBlock);
}

extern "C" void botzin_snapshot_tick(uint32_t tick) {
  botzin_snapshot_rust_tick(state, count / 2, tick, stride, tracking);
  for (size_t i = count / 2; i < count; i += 64 * stride) {
    if (tracking) botzin_snapshot_mark(&state[i]);
    state[i] = (state[i] << 7 | state[i] >> 25) ^ (tick + static_cast<uint32_t>(i));
  }
}

extern "C" uint32_t botzin_snapshot_hash() {
  uint32_t hash = 2166136261u;
  for (size_t i = 0; i < count; ++i) hash = (hash ^ state[i]) * 16777619u;
  return hash;
}

extern "C" uint32_t botzin_snapshot_break() { return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(sbrk(0))); }
extern "C" uint32_t botzin_snapshot_state_address() { return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(state)); }

// Allocates `slots` snapshot slots after the state. The saved region is every byte from 1024 (the first
// static datum) to the ring's first byte: statics, shadow stack, allocator metadata and the state.
extern "C" uint32_t botzin_snapshot_ring_init(uint32_t slots) {
  region_base = 1024;
  ring_slots = slots;
  // The break is measured first so a large ring cannot hide in allocator slack below the region.
  size_t bound = reinterpret_cast<uintptr_t>(sbrk(0));
  size_t need = (bound - region_base + 15) & ~size_t(15);
  ring = static_cast<uint8_t *>(malloc(need * slots));
  if (!ring) return 0;
  region_len = reinterpret_cast<uintptr_t>(ring) - region_base;
  if (region_len > need) return 0;
  return static_cast<uint32_t>(region_len);
}
extern "C" void botzin_snapshot_ring_save(uint32_t slot) {
  memcpy(ring + static_cast<size_t>(slot) * region_len, reinterpret_cast<void *>(region_base), region_len);
}
extern "C" void botzin_snapshot_ring_restore(uint32_t slot) {
  memcpy(reinterpret_cast<void *>(region_base), ring + static_cast<size_t>(slot) * region_len, region_len);
}

// Dirty-block strategy: `slots` sealed undo logs plus one open log, each with room for every block
// (worst case), so no save can overflow.
extern "C" uint32_t botzin_snapshot_log_init(uint32_t slots) {
  block_count = count * sizeof(uint32_t) / kBlock;
  dirty_bits = static_cast<uint32_t *>(calloc((block_count + 31) / 32, sizeof(uint32_t)));
  logs = static_cast<Log *>(calloc(slots, sizeof(Log)));
  if (!dirty_bits || !logs) return 0;
  for (size_t i = 0; i <= slots; ++i) {
    Log &log = i < slots ? logs[i] : open_log;
    log.index = static_cast<uint32_t *>(malloc(block_count * sizeof(uint32_t)));
    log.data = static_cast<uint8_t *>(malloc(block_count * kBlock));
    log.used = 0;
    if (!log.index || !log.data) return 0;
  }
  tracking = 1;
  return static_cast<uint32_t>(block_count);
}
static void apply(const Log &log) {
  for (uint32_t n = 0; n < log.used; ++n)
    memcpy(reinterpret_cast<uint8_t *>(state) + static_cast<size_t>(log.index[n]) * kBlock,
           log.data + static_cast<size_t>(n) * kBlock, kBlock);
}
// Seals the changes since the previous seal as log `slot`; the slot's old buffers become the open log.
extern "C" uint32_t botzin_snapshot_log_seal(uint32_t slot) {
  Log sealed = open_log;
  open_log = logs[slot];
  logs[slot] = sealed;
  open_log.used = 0;
  memset(dirty_bits, 0, (block_count + 31) / 32 * sizeof(uint32_t));
  return sealed.used;
}
// Undoes the unsealed changes and clears the open log.
extern "C" void botzin_snapshot_log_undo_open() {
  apply(open_log);
  open_log.used = 0;
  memset(dirty_bits, 0, (block_count + 31) / 32 * sizeof(uint32_t));
}
// Undoes the changes recorded in sealed log `slot`.
extern "C" void botzin_snapshot_log_undo(uint32_t slot) { apply(logs[slot]); }
