"""App-Icon für Jimmy: Pixel-Schnecke auf fast schwarzem Fels, Glaskante, Hauch Eisblau.
Erzeugt AppIcon (1024) und IconPreview. Aufruf:  python tools/make_icon.py
Braucht Pillow + numpy.
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

S = 1024
HERE = Path(__file__).resolve().parent.parent
ASSETS = HERE / "Jimmy" / "Resources" / "Assets.xcassets"

SN_PAL = {"s": (245, 185, 66), "S": (184, 110, 31), "b": (201, 231, 192), "w": (255, 255, 255)}
SN_A = ["........w.w.", "........b.b.", "..ssss..bbb.", ".sSSSSs.bbb.", "sSsssSSsbbb.",
        "sSsSSsSsbbb.", "sSssSSsbbbb.", ".sSSSsbbbbbb", "bbbbbbbbbbbb"]

rng = np.random.default_rng(7)


def value_noise(shape, cells):
    h, w = shape
    g = rng.random((cells + 2, cells + 2))
    ys = np.linspace(0, cells, h, endpoint=False)
    xs = np.linspace(0, cells, w, endpoint=False)
    yi, xi = np.floor(ys).astype(int), np.floor(xs).astype(int)
    yf, xf = ys - yi, xs - xi
    yf = yf * yf * (3 - 2 * yf)
    xf = xf * xf * (3 - 2 * xf)
    a = g[yi][:, xi]
    b = g[yi][:, xi + 1]
    c = g[yi + 1][:, xi]
    d = g[yi + 1][:, xi + 1]
    top = a + (b - a) * xf[None, :]
    bot = c + (d - c) * xf[None, :]
    return top + (bot - top) * yf[:, None]


def fbm(shape, base=6, octaves=5):
    s = np.zeros(shape)
    amp, total = 0.5, 0
    for o in range(octaves):
        s += amp * value_noise(shape, base * 2 ** o)
        total += amp
        amp *= 0.5
    return s / total


def rock():
    h = fbm((S, S), 5, 6)
    ridge = 1 - np.abs(value_noise((S, S), 14) * 2 - 1)
    h = h + 0.18 * ridge ** 2
    gy, gx = np.gradient(h)
    nx, ny, nz = -gx * 60, -gy * 60, np.ones_like(h)
    n = np.sqrt(nx ** 2 + ny ** 2 + nz ** 2)
    L = np.array([-0.45, -0.75, 0.5])
    L = L / np.linalg.norm(L)
    dif = np.clip((nx * L[0] + ny * L[1] + nz * L[2]) / n, 0, 1)
    alb = 10 + 26 * fbm((S, S), 9, 4)
    c = alb * (0.3 + 1.25 * dif)
    yy, xx = np.mgrid[0:S, 0:S]
    glow = np.exp(-(((xx - S * 0.5) ** 2) + ((yy - S * 0.74) ** 2)) / (2 * (S * 0.26) ** 2)) * 34
    img = np.stack([c * 0.92 + glow * 0.55, c * 0.97 + glow * 0.82, c * 1.07 + glow], axis=-1)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")


def snail_layer(px):
    w, h = len(SN_A[0]) * px, len(SN_A) * px
    lay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    for y, row in enumerate(SN_A):
        for x, ch in enumerate(row):
            if ch == ".":
                continue
            d.rectangle([x * px, y * px, (x + 1) * px - 1, (y + 1) * px - 1], fill=SN_PAL[ch] + (255,))
    return lay


def make():
    base = rock().convert("RGBA")
    # Glas-Glanz oben
    shine = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shine)
    for i in range(int(S * 0.45)):
        a = int(36 * (1 - i / (S * 0.45)))
        sd.line([(0, i), (S, i)], fill=(255, 255, 255, a))
    base = Image.alpha_composite(base, shine)

    # Glaskante (Verlauf weiß oben links → eisblau unten rechts)
    edge = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    mask = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask)
    r = int(S * 0.215)
    inset = int(S * 0.012)
    lw = int(S * 0.018)
    md.rounded_rectangle([inset, inset, S - inset, S - inset], radius=r, outline=255, width=lw)
    yy, xx = np.mgrid[0:S, 0:S]
    t = (xx + yy) / (2 * S)
    col = np.zeros((S, S, 4))
    white = np.array([255, 255, 255])
    ice = np.array([156, 220, 255])
    alpha = np.interp(t, [0, 0.35, 0.7, 1], [0.85, 0.08, 0.03, 0.55])
    mix = np.clip((t - 0.6) / 0.4, 0, 1)[..., None]
    col[..., :3] = white * (1 - mix) + ice * mix
    col[..., 3] = alpha * 255
    grad = Image.fromarray(col.astype(np.uint8), "RGBA")
    edge.paste(grad, (0, 0), mask)
    base = Image.alpha_composite(base, edge)

    # Schnecke mit eisblauem Schein
    px = S // 17
    sn = snail_layer(px)
    ox = (S - sn.width) // 2
    oy = int(S * 0.58 - sn.height / 2)
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gmask = Image.new("L", (S, S), 0)
    gmask.paste(sn.split()[3], (ox, oy))
    gmask = gmask.filter(ImageFilter.GaussianBlur(S * 0.04))
    glow_col = Image.new("RGBA", (S, S), (156, 220, 255, 0))
    glow_col.putalpha(gmask.point(lambda v: int(v * 0.55)))
    base = Image.alpha_composite(base, glow_col)
    base.alpha_composite(sn, (ox, oy))

    icon = base.convert("RGB")
    icon_dir = ASSETS / "AppIcon.appiconset"
    icon.save(icon_dir / "AppIcon.png")
    prev = ASSETS / "IconPreview.imageset"
    icon.resize((256, 256), Image.LANCZOS).save(prev / "IconPreview.png")
    print("ok", icon_dir / "AppIcon.png")


if __name__ == "__main__":
    make()
