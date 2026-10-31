/* C and C++ view of the botzin-log-rs C ABI (packages/log-rs/src/ffi.rs; spec: docs/architecture/logging.md).
 * Strings are UTF-8 with an explicit length. Levels: 0 debug, 1 info, 2 warn, 3 error. */
#ifndef BOTZIN_LOG_H
#define BOTZIN_LOG_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#ifdef __cplusplus
extern "C" {
#endif

int32_t botzin_log_configure(const uint8_t* spec, size_t spec_len);
int32_t botzin_log_set_color_mode(uint32_t mode);
int32_t botzin_log_enabled(uint32_t level, const uint8_t* scope, size_t scope_len);
void botzin_log_write(uint32_t level, const uint8_t* scope, size_t scope_len, const uint8_t* title,
                      size_t title_len);

#ifdef __cplusplus
}

namespace botzin {
namespace log {

enum Level : uint32_t { Debug = 0, Info = 1, Warn = 2, Error = 3 };

/* Writes one record; `scope` may be empty. Torque's Con::printf, warnf and errorf will call this. */
inline void write(Level level, const char* scope, const char* title) {
  botzin_log_write(level, reinterpret_cast<const uint8_t*>(scope), strlen(scope),
                   reinterpret_cast<const uint8_t*>(title), strlen(title));
}

}  // namespace log
}  // namespace botzin
#endif

#endif
