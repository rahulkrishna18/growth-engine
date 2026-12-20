#!/usr/bin/env python3
"""Draws the Growth Engine mark and writes the app icons (needs Pillow; macOS for .icns).

The mark: two rising chevrons on an indigo rounded square. The in-app logo
(src/renderer/src/components/Brand.tsx) draws the same mark in SVG.

Writes:
  build/icon.png, icon.icns, icon.ico   the app icon (Dock, taskbar, installer),
                                        used by electron-builder
  src/main/assets/tray.png               Windows tray icon

Run from the project folder:  python3 scripts/make-brand-assets.py
"""
import os
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, 'build')
MAIN_ASSETS = os.path.join(ROOT, 'src', 'main', 'assets')

INDIGO = (79, 70, 229, 255)
SS = 4  # draw at 4x, then shrink, for smooth edges


def chevron(draw, box, y, color, width):
    x0, y0, s = box
    pts = [(x0 + 0.28 * s, y0 + (y + 0.14) * s), (x0 + 0.5 * s, y0 + y * s), (x0 + 0.72 * s, y0 + (y + 0.14) * s)]
    draw.line(pts, fill=color, width=width, joint='curve')
    r = width / 2
    for px, py in (pts[0], pts[2]):
        draw.ellipse((px - r, py - r, px + r, py + r), fill=color)


def mark(size, inset=0, radius_ratio=0.225):
    """The mark on a rounded square of `size` px, with `inset` px of margin."""
    big = size * SS
    im = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x0, s = inset * SS, (size - 2 * inset) * SS
    d.rounded_rectangle((x0, x0, x0 + s, x0 + s), s * radius_ratio, fill=INDIGO)
    w = round(s * 0.085)
    chevron(d, (x0, x0, s), 0.33, (255, 255, 255, 255), w)
    chevron(d, (x0, x0, s), 0.53, (199, 210, 254, 255), w)
    return im.resize((size, size), Image.LANCZOS)


def app_icon(size=1024):
    """macOS icon grid: an 824px rounded square inside 1024 with room for its shadow."""
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    inset = 100
    shadow = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((inset, inset + 12, size - inset, size - inset + 12), 185, fill=(0, 0, 0, 70))
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
    canvas.alpha_composite(mark(size, inset=inset, radius_ratio=0.225))
    return canvas


def main():
    os.makedirs(MAIN_ASSETS, exist_ok=True)
    icon = app_icon()
    icon.save(os.path.join(BUILD, 'icon.png'))
    icon.save(os.path.join(BUILD, 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    with tempfile.TemporaryDirectory() as tmp:
        iconset = os.path.join(tmp, 'icon.iconset')
        os.makedirs(iconset)
        for px in (16, 32, 128, 256, 512):
            icon.resize((px, px), Image.LANCZOS).save(os.path.join(iconset, f'icon_{px}x{px}.png'))
            icon.resize((px * 2, px * 2), Image.LANCZOS).save(os.path.join(iconset, f'icon_{px}x{px}@2x.png'))
        if shutil.which('iconutil'):
            subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(BUILD, 'icon.icns')], check=True)
        else:
            print('iconutil not found (macOS only): build/icon.icns not updated')

    # Tray (Windows notification area): the mark filling a transparent square.
    mark(64).save(os.path.join(MAIN_ASSETS, 'tray.png'), optimize=True)
    print('done')


if __name__ == '__main__':
    main()
