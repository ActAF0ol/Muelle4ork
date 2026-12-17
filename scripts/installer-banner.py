"""The installer's companions banner (installer/companions-*.bmp), at 100–200%.

Usage: python3 -I scripts/installer-banner.py <dir with cutegirl/chloe/plu/kuro.png cut-outs> <out dir>
The cut-outs are transparent renders of apps/mate/poses.html (2x, 420x720 stage)."""
import sys, math
from PIL import Image, ImageDraw, ImageFilter
src, out = sys.argv[1], sys.argv[2]
S = 3                       # master at 3x of 456x120
W, H = 456 * S, 120 * S
FACE = (240, 240, 240)      # the Windows dialog colour around the card

# A soft pastel sky: lavender at the left, pink in the middle, light blue at the right.
stops = [(0.0, (226, 220, 250)), (0.5, (251, 225, 238)), (1.0, (216, 236, 252))]
def mix(t):
    for (a, ca), (b, cb) in zip(stops, stops[1:]):
        if t <= b:
            k = (t - a) / (b - a)
            return tuple(round(ca[i] + (cb[i] - ca[i]) * k) for i in range(3))
    return stops[-1][1]
card = Image.new("RGBA", (W, H))
px = card.load()
for x in range(W):
    c = mix(x / (W - 1))
    for y in range(H):
        # A little lighter towards the top.
        v = 1 + 0.06 * (1 - y / H)
        px[x, y] = (min(255, round(c[0] * v)), min(255, round(c[1] * v)), min(255, round(c[2] * v)), 255)

# A soft floor under their feet.
floor = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(floor)
base = round(H * 0.94)
d.rectangle([0, base, W, H], fill=(255, 255, 255, 90))
card.alpha_composite(floor)

# Little hearts and sparkles in the sky.
deco = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(deco)
def heart(cx, cy, r, col):
    pts = []
    for i in range(64):
        t = 2 * math.pi * i / 64
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        pts.append((cx + x * r / 16, cy - y * r / 16))
    d.polygon(pts, fill=col)
def sparkle(cx, cy, r, col):
    d.polygon([(cx, cy - r), (cx + r * 0.25, cy - r * 0.25), (cx + r, cy), (cx + r * 0.25, cy + r * 0.25),
               (cx, cy + r), (cx - r * 0.25, cy + r * 0.25), (cx - r, cy), (cx - r * 0.25, cy - r * 0.25)], fill=col)
heart(W * 0.665, H * 0.17, 7 * S, (255, 122, 160, 210))
heart(W * 0.705, H * 0.29, 4.5 * S, (255, 150, 182, 190))
heart(W * 0.885, H * 0.43, 4 * S, (255, 140, 175, 180))
sparkle(W * 0.07, H * 0.22, 6 * S, (255, 255, 255, 230))
sparkle(W * 0.505, H * 0.14, 4.5 * S, (255, 255, 255, 220))
sparkle(W * 0.95, H * 0.16, 5 * S, (255, 255, 255, 230))
sparkle(W * 0.30, H * 0.40, 3 * S, (255, 255, 255, 200))
card.alpha_composite(deco.filter(ImageFilter.GaussianBlur(0.6 * S)))

# The characters, feet on the floor: (file, centre x as a share of the width, height as a share of the card).
cast = [("cutegirl", 0.18, 0.88), ("chloe", 0.40, 0.88), ("plu", 0.61, 0.88), ("kuro", 0.82, 0.44)]
for name, cx, h in cast:
    im = Image.open(f"{src}/{name}.png").convert("RGBA")
    im = im.crop(im.getbbox())
    k = H * h / im.height
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    card.alpha_composite(im, (round(W * cx - im.width / 2), base - im.height + round(2 * S)))

# Rounded corners on the dialog colour.
mask = Image.new("L", (W, H), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, W - 1, H - 1], radius=8 * S, fill=255)
final = Image.new("RGB", (W, H), FACE)
final.paste(card.convert("RGB"), (0, 0), mask)
final.save(f"{out}/banner-master.png")
# One per common Windows display scale: the installer shows the largest that
# fits, at its own size (Windows stretches bitmaps without smoothing).
for scale, tag in ((1, "100"), (1.25, "125"), (1.5, "150"), (1.75, "175"), (2, "200")):
    size = (round(456 * scale), round(120 * scale))
    final.resize(size, Image.LANCZOS).save(f"{out}/companions-{tag}.bmp")
    print(tag, size)
