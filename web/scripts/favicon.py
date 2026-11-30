"""The PNG icons and favicon.ico, drawn with PIL from the same geometry as public/favicon.svg (a 32-unit grid).
Keep the two in step when the mark changes.

Run from web/:  python3 scripts/favicon.py public      (needs Pillow)
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

NAVY, BLUE, WHITE = (7, 20, 38, 255), (108, 149, 201, 255), (255, 255, 255, 255)

def bez(p0, p1, p2, p3, n=24):
    return [((1-t)**3*p0[0]+3*(1-t)**2*t*p1[0]+3*(1-t)*t*t*p2[0]+t**3*p3[0],
             (1-t)**3*p0[1]+3*(1-t)**2*t*p1[1]+3*(1-t)*t*t*p2[1]+t**3*p3[1]) for t in (i/n for i in range(n+1))]

def wave():
    # M4 17 c2.67-2.67 5.33 2.67 8 0 (x3), the s segments mirror the previous control point
    pts, x = [], 4.0
    for _ in range(3):
        pts += bez((x, 17), (x+2.67, 14.33), (x+5.33, 19.67), (x+8, 17))
        x += 8
    return pts

def render(size: int, pad: float = 0.0) -> Image.Image:
    ss = 16 if size <= 64 else 4                       # supersampling
    S = size * ss
    k = (S - 2 * pad * ss) / 32                         # px per unit
    o = pad * ss
    P = lambda x, y: (o + x * k, o + y * k)
    im = Image.new("RGBA", (S, S), NAVY)
    d = ImageDraw.Draw(im)
    w = wave()
    d.polygon([P(x, y) for x, y in w] + [P(28, 28), P(4, 28)], fill=BLUE)
    d.line([P(x, y) for x, y in w], fill=WHITE, width=round(2 * k), joint="curve")
    d.rectangle([P(2, 2), P(30, 30)], outline=WHITE, width=round(2 * k))  # stroke 2 centred on 3..29
    d.rectangle([P(0, 0), P(32, 2)], fill=NAVY); d.rectangle([P(0, 30), P(32, 32)], fill=NAVY)  # keep the tile margin
    d.rectangle([P(0, 0), P(2, 32)], fill=NAVY); d.rectangle([P(30, 0), P(32, 32)], fill=NAVY)
    return im.resize((size, size), Image.LANCZOS)

pub = Path(sys.argv[1])
render(180, pad=16).save(pub / "apple-touch-icon.png", optimize=True)   # iOS rounds the corners: keep the frame clear
render(192).save(pub / "icon-192.png", optimize=True)
render(512).save(pub / "icon-512.png", optimize=True)
render(512, pad=64).save(pub / "icon-maskable-512.png", optimize=True)  # Android masks to a circle: keep the mark in the safe zone
ico = [render(s) for s in (16, 32, 48)]
ico[2].save(pub / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=ico[:2])
for f in ["apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "favicon.ico"]:
    print(f, (pub / f).stat().st_size)
