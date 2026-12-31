"""Unpack the Oodle blocks of one request, or test the library on own data.

services/metahuman-decoder.mjs runs this in a private folder which holds a
copy of the library whose SHA-256 it has just checked. Nothing else is loaded.
"""
import ctypes
import os
from pathlib import Path
import signal
import struct
import sys

SIZE, POINTER, FLAG = ctypes.c_int64, ctypes.c_void_p, ctypes.c_int32
KRAKEN, NORMAL = 8, 4


def require(condition):
    if not condition:
        raise ValueError("Unsupported data")


def function(library, name, restype, argtypes):
    result = getattr(library, name)
    result.restype, result.argtypes = restype, argtypes
    return result


def unpacker(library):
    call = function(library, "OodleLZ_Decompress", SIZE, [
        POINTER, SIZE, POINTER, SIZE, FLAG, FLAG, FLAG,
        POINTER, SIZE, POINTER, POINTER, POINTER, SIZE, FLAG])

    def unpack(data, target, size):
        # Fuzz safe, no CRC, quiet, no dictionary or callbacks, one thread.
        require(call(data, len(data), target, size, 1, 0, 0, None, 0, None, None, None, 0, 3) == size)

    return unpack


def check(library):
    raw = bytes((i >> 8) & 255 for i in range(65536))
    bound = function(library, "OodleLZ_GetCompressedBufferSizeNeeded", SIZE, [FLAG, SIZE])(KRAKEN, len(raw))
    require(len(raw) <= bound <= 2 * len(raw))
    compress = function(library, "OodleLZ_Compress", SIZE, [
        FLAG, POINTER, SIZE, POINTER, FLAG, POINTER, POINTER, POINTER, POINTER, SIZE])
    packed = ctypes.create_string_buffer(bound)
    size = compress(KRAKEN, raw, len(raw), packed, NORMAL, None, None, None, None, 0)
    require(0 < size < len(raw))
    result = ctypes.create_string_buffer(len(raw))
    unpacker(library)(packed.raw[:size], result, len(raw))
    require(result.raw == raw)
    sys.stdout.write("ok")


def unpack_request(library, data):
    magic, count = struct.unpack_from("<4sI", data)
    require(magic == b"HMD1")
    table = list(struct.iter_unpack("<II", data[8:8 + 8 * count]))
    result = bytearray(sum(size for _, size in table))
    array = (ctypes.c_char * len(result)).from_buffer(result)
    base = ctypes.addressof(array)
    unpack = unpacker(library)
    cursor, target = 8 + 8 * count, 0
    for packed, size in table:
        block = data[cursor:cursor + packed]
        require(len(block) == packed)
        unpack(block, base + target, size)
        cursor += packed
        target += size
    require(cursor == len(data))
    sys.stdout.buffer.write(result)


def main(mode, seconds=35):
    # A hung process must end even when its parent, which stops it after 30
    # seconds, is gone. SIGALRM has no handler here, so the default action ends
    # the process inside the library too. Windows has no alarm.
    if hasattr(signal, "alarm"):
        signal.alarm(seconds)
    name = "decoder.dll" if sys.platform == "win32" else "decoder"
    library = ctypes.CDLL(str(Path(name).resolve()))
    # POSIX keeps the loaded image mapped. Drop the temporary file before
    # doing any work so it cannot linger if Companion exits during decoding.
    # Windows keeps the DLL locked until exit, when Companion removes it.
    if os.name == "posix" and os.environ.get("HUMANOIT_DECODER_TEMP_COPY") == "1":
        Path(name).unlink()
    if mode == "check":
        check(library)
    else:
        require(mode == "decompress")
        unpack_request(library, sys.stdin.buffer.read())


if __name__ == "__main__":
    # Only a test passes the seconds.
    main(sys.argv[1], *map(int, sys.argv[2:3]))
