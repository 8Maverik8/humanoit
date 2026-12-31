/* A stand-in for the three calls which services/metahuman-decoder makes, built
 * by tests/metahuman/decoder.test.mjs. It packs runs of equal bytes as
 * (length, value) pairs. It is not Oodle and shares no code or format with it.
 * A first byte of 0xf1 to 0xf4 asks for a failure. */
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#ifdef _WIN32
#include <windows.h>
#define API __declspec(dllexport)
#else
#include <unistd.h>
#define API
#endif

API int64_t OodleLZ_GetCompressedBufferSizeNeeded(int32_t compressor, int64_t raw_size) {
  return compressor == 8 ? raw_size + 274 : 0;
}

API int64_t OodleLZ_Compress(int32_t compressor, const uint8_t *raw, int64_t raw_size, uint8_t *packed,
    int32_t level, void *options, void *dictionary, void *lrm, void *scratch, int64_t scratch_size) {
  int64_t out = 0, i = 0;
  if (compressor != 8 || level != 4 || options || dictionary || lrm || scratch || scratch_size) return 0;
  while (i < raw_size) {
    int run = 1;
    while (run < 255 && i + run < raw_size && raw[i + run] == raw[i]) run++;
    packed[out++] = (uint8_t)run;
    packed[out++] = raw[i];
    i += run;
  }
  return out;
}

API int64_t OodleLZ_Decompress(const uint8_t *packed, int64_t packed_size, uint8_t *raw, int64_t raw_size,
    int32_t fuzz_safe, int32_t check_crc, int32_t verbosity, void *dictionary, int64_t dictionary_size,
    void *callback, void *callback_data, void *scratch, int64_t scratch_size, int32_t thread_phase) {
  int64_t out = 0, i;
  const char *path = getenv("PATH");
  if (fuzz_safe != 1 || check_crc || verbosity || dictionary || dictionary_size || callback || callback_data ||
      scratch || scratch_size || thread_phase != 3) return -1;
  /* The process must not see settings or keys of its host. */
  if (getenv("HUMANOIT_TEST_KEY") || (path && *path)) return -1;
  if (packed[0] == 0xf1) return raw_size - 1;
  if (packed[0] == 0xf2) return 0;
  if (packed[0] == 0xf3) {
#ifdef _WIN32
    ExitProcess(1); /* No Windows crash dialog in an unattended test. */
#else
    raise(SIGKILL); /* A crash which macOS does not report to the user. */
#endif
  }
  if (packed[0] == 0xf4) {
    /* Let the orphan test kill its parent only after the DLL is hanging. */
    FILE *ready = fopen("standin-hung", "wb");
    if (ready) fclose(ready);
    for (;;) {
#ifdef _WIN32
      Sleep(1000);
#else
      sleep(1);
#endif
    }
  }
  for (i = 0; i + 1 < packed_size; i += 2) {
    int run = packed[i];
    if (out + run > raw_size) return 0;
    while (run--) raw[out++] = packed[i + 1];
  }
#ifdef BROKEN
  raw[0] ^= 1;
#endif
  return out == raw_size ? out : 0;
}
