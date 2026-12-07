"""Erzeugt das App-Icon (192 px): fast schwarzer Kreis, eisblauer Glasring, heller Kern. Nur Standardbibliothek."""
import math, struct, sys, zlib

N = 192
px = bytearray()
c = (N - 1) / 2
for y in range(N):
    px.append(0)
    for x in range(N):
        d = math.hypot(x - c, y - c) / (N / 2)
        if d > 1.0:
            px += bytes((0, 0, 0, 0)); continue
        a = 255 if d < 0.985 else int(255 * (1 - (d - 0.985) / 0.015))
        r, g, b = 10, 12, 16                       # Grund
        ring = max(0.0, 1 - abs(d - 0.78) / 0.07)   # eisblauer Ring
        core = max(0.0, 1 - d / 0.42) ** 1.6        # Kern
        hi = max(0.0, 1 - math.hypot(x - c * 0.7, y - c * 0.62) / (N * 0.16)) * 0.35
        r += 150 * ring + 200 * core + 255 * hi
        g += 215 * ring + 235 * core + 255 * hi
        b += 255 * ring + 255 * core + 255 * hi
        px += bytes((min(255, int(r)), min(255, int(g)), min(255, int(b)), max(0, a)))

def chunk(t, d):
    return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", N, N, 8, 6, 0, 0, 0)) \
    + chunk(b"IDAT", zlib.compress(bytes(px), 9)) + chunk(b"IEND", b"")
import os
os.makedirs(os.path.dirname(sys.argv[1]), exist_ok=True)
open(sys.argv[1], "wb").write(png)
