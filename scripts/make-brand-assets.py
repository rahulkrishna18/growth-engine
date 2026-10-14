#!/usr/bin/env python3
"""Brand assets from the Growth Engine logos in build/brand/ (needs Pillow; macOS for .icns).

  build/brand/ge-logo-light.png   dark lettering, for light backgrounds
  build/brand/ge-logo-dark.png    white lettering, for dark backgrounds
  build/brand/ge-logo-color.png   gradient lettering

Writes:
  src/renderer/src/assets/brand/  the light and dark logos trimmed, and the
                                  infinity mark alone (used in the app's UI)
  build/icon.png, icon.icns, icon.ico   the app icon: the infinity mark on a
                                        white rounded square (Dock, taskbar,
                                        installer), used by electron-builder
  src/main/assets/tray.png         Windows tray icon (the infinity mark)

Run from the project folder:  python3 scripts/make-brand-assets.py
"""
import os
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'build', 'brand')
UI = os.path.join(ROOT, 'src', 'renderer', 'src', 'assets', 'brand')
BUILD = os.path.join(ROOT, 'build')
MAIN_ASSETS = os.path.join(ROOT, 'src', 'main', 'assets')

# The infinity symbol in the 1300x300 logos (with its drop shadow).
INFINITY_BOX = (948, 26, 1256, 192)


def trim(im, pad=4):
    box = im.getbbox()
    return im.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(im.width, box[2] + pad), min(im.height, box[3] + pad)))


def infinity(logo):
    return trim(logo.crop(INFINITY_BOX), pad=2)


def app_icon(mark, size=1024):
    """macOS icon grid: an 824px rounded square inside 1024 with room for its shadow."""
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    inset, radius = 100, 185
    shadow = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((inset, inset + 12, size - inset, size - inset + 12), radius, fill=(0, 0, 0, 70))
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
    tile = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(tile).rounded_rectangle((inset, inset, size - inset, size - inset), radius, fill=(255, 255, 255, 255))
    canvas.alpha_composite(tile)
    width = int((size - 2 * inset) * 0.74)
    m = mark.resize((width, round(mark.height * width / mark.width)), Image.LANCZOS)
    canvas.alpha_composite(m, ((size - m.width) // 2, (size - m.height) // 2 + 6))
    return canvas


def main():
    os.makedirs(UI, exist_ok=True)
    os.makedirs(MAIN_ASSETS, exist_ok=True)
    logos = {name: Image.open(os.path.join(SRC, f'ge-logo-{name}.png')).convert('RGBA') for name in ('light', 'dark', 'color')}
    for name, im in logos.items():
        if name == 'color':
            continue  # source only; the app uses light and dark
        trim(im).save(os.path.join(UI, f'ge-logo-{name}.png'), optimize=True)
    mark = infinity(logos['light'])
    small = mark.resize((256, round(mark.height * 256 / mark.width)), Image.LANCZOS)
    small.save(os.path.join(UI, 'ge-mark.png'), optimize=True)

    icon = app_icon(mark)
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

    # Tray (Windows notification area): the mark on a transparent square.
    tray = Image.new('RGBA', (64, 64), (0, 0, 0, 0))
    t = mark.resize((60, round(mark.height * 60 / mark.width)), Image.LANCZOS)
    tray.alpha_composite(t, ((64 - t.width) // 2, (64 - t.height) // 2))
    tray.save(os.path.join(MAIN_ASSETS, 'tray.png'), optimize=True)
    print('done')


if __name__ == '__main__':
    main()
