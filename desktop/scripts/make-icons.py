#!/usr/bin/env python3
"""Draw every app icon from the logo's own tiles.

The icon is one moment of the logo's pulse: the door fully lit while the light
on the ball fades. The tiles come from src/domeTiles.js, so run this again
after changing them. Needs node, Pillow and macOS (sips, iconutil).

macOS does not mask a full-bleed square the way iOS does. Apple's icon grid
keeps ~100px transparent inset on a 1024 canvas and a squircle plate. Electron
docs: BrowserWindow `icon` is ignored on macOS; unpackaged Dock uses
`app.dock.setIcon`, and packaged apps use CFBundleIconFile from an .icns.
https://www.electron.build/docs/features/icons-and-images/
https://www.electronjs.org/docs/latest/tutorial/icons
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
ASSETS = ROOT / "src" / "assets"
PHONE = ROOT.parent / "iOS" / "assets" / "images"
SITE = ROOT.parent / "site" / "public"

MOMENT_MS = 1800
FILL = 0.78  # the ball's width on the icon
SMALL_PX = 32  # at this size and below the full tile grid blurs, as in DomeMark
# How bright the ball rests, from .dome-mark in src/styles.css.
REST = {"full": 0.32, "small": 0.46}
DARK = {"back": (0, 0, 0), "ink": (240, 240, 240)}
LIGHT = {"back": (255, 255, 255), "ink": (11, 11, 12)}

CANVAS = 1024
INSET = 100
RADIUS = 184
SIZES = {
    "icon_16x16.png": 16,
    "icon_16x16@2x.png": 32,
    "icon_32x32.png": 32,
    "icon_32x32@2x.png": 64,
    "icon_128x128.png": 128,
    "icon_128x128@2x.png": 256,
    "icon_256x256.png": 256,
    "icon_256x256@2x.png": 512,
    "icon_512x512.png": 512,
    "icon_512x512@2x.png": 1024,
}


def run(command: list[str]) -> str:
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout


def ease(value: float) -> float:
    value = min(1.0, max(0.0, value))
    return value * value * (3 - 2 * value)


def glow(door: bool, phase: float, rest: float) -> float:
    """The dome-mark-door and dome-mark-dome keyframes in src/styles.css."""
    rise, hold, end, low = (0.09, 0.64, 0.88, 0.06) if door else (0.12, 0.12, 0.48, rest)
    level = ease(phase / rise) if phase < rise else 1 - ease((phase - hold) / (end - hold))
    return low + (1 - low) * level


def load_tiles() -> dict[str, list[tuple[list[tuple[float, float]], float]]]:
    """Each layout's tiles as (corners, brightness), centered on 0 with the ball 1 wide."""
    source = (ROOT / "src" / "domeTiles.js").as_uri()
    data = json.loads(run(["node", "--input-type=module", "-e", f"import * as dome from {json.dumps(source)}; console.log(JSON.stringify(dome))"]))
    layouts = {}
    for name, waves in data["DOME_WAVES"].items():
        tiles = []
        for wave in waves:
            phase = ((MOMENT_MS - wave["delay"]) / data["PULSE_MS"]) % 1
            for tile in wave["tiles"]:
                numbers = [float(value) for value in re.findall(r"-?[\d.]+", tile["d"])]
                tiles.append((list(zip(numbers[::2], numbers[1::2])), glow(wave["door"], phase, REST[name]) * tile["shade"]))
        xs, ys = zip(*(corner for corners, _ in tiles for corner in corners))
        middle, wide = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2), max(xs) - min(xs)
        layouts[name] = [([((x - middle[0]) / wide, (y - middle[1]) / wide) for x, y in corners], light) for corners, light in tiles]
    return layouts


TILES = load_tiles()


def draw(layout: str, look: dict | None = None, size: int = CANVAS) -> Image.Image:
    """The full-bleed square, or with no `look` a white logo on nothing."""
    big = size * 4
    mask = Image.new("L", (big, big), 0)
    pen = ImageDraw.Draw(mask)
    for corners, light in TILES[layout]:
        pen.polygon([(big / 2 + x * big * FILL, big / 2 + y * big * FILL) for x, y in corners], fill=round(255 * light))
    mask = mask.resize((size, size), Image.Resampling.LANCZOS)
    ink = Image.new("RGBA", (size, size), (*(look["ink"] if look else (255, 255, 255)), 255))
    if look is None:
        ink.putalpha(mask)
        return ink
    return Image.composite(ink, Image.new("RGBA", (size, size), (*look["back"], 255)), mask)


def mac_icon(source: Image.Image) -> Image.Image:
    plate_size = CANVAS - INSET * 2
    plate = source.resize((plate_size, plate_size), Image.Resampling.LANCZOS)
    corners = Image.new("L", (plate_size, plate_size), 0)
    ImageDraw.Draw(corners).rounded_rectangle((0, 0, plate_size - 1, plate_size - 1), radius=RADIUS, fill=255)
    plate.putalpha(corners)
    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    canvas.paste(plate, (INSET, INSET), plate)
    return canvas


def write_mac(name: str, look: dict) -> None:
    png = BUILD / f"{name}.png"
    iconset = BUILD / f"{name}.iconset"
    small = iconset / "small.png"
    iconset.mkdir()
    try:
        mac_icon(draw("full", look)).save(png)
        mac_icon(draw("small", look)).save(small)
        for file, size in SIZES.items():
            run(["sips", "-z", str(size), str(size), str(small if size <= SMALL_PX else png), "--out", str(iconset / file)])
        small.unlink()
        run(["iconutil", "-c", "icns", str(iconset), "-o", str(BUILD / f"{name}.icns")])
    finally:
        shutil.rmtree(iconset)


def write_svg(path: Path, look: dict, size: int = 512, radius: int = 0) -> None:
    color = lambda rgb: "#" + "".join(f"{part:02x}" for part in rgb)
    point = lambda x, y: f"{size / 2 + x * size * FILL:.1f} {size / 2 + y * size * FILL:.1f}"
    corner = f' rx="{radius}"' if radius else ""
    tiles = "".join(f'    <path d="M{"L".join(point(*corner) for corner in corners)}Z" opacity="{light:.2f}"/>\n' for corners, light in TILES["small"])
    path.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">\n  <rect width="{size}" height="{size}"{corner} fill="{color(look["back"])}"/>\n  <g fill="{color(look["ink"])}">\n{tiles}  </g>\n</svg>\n')


def tab(size: int) -> Image.Image:
    """Rounded plate for browser tabs and the Chrome extension toolbar."""
    icon = draw("small", DARK, size)
    corners = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(corners).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius=size * 4 * 0.22, fill=255)
    icon.putalpha(corners.resize((size, size), Image.Resampling.LANCZOS))
    return icon


def write_extension() -> None:
    icons = ROOT / "electron" / "computers" / "chrome-extension" / "icons"
    for size in (16, 32, 48, 128):
        tab(size).save(icons / f"{size}.png")


def write_site() -> None:
    write_svg(SITE / "favicon.svg", DARK, radius=112)
    tab(96).save(SITE / "favicon-96x96.png")
    tab(48).save(SITE / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=[tab(16), tab(32)])
    draw("full", DARK, 180).convert("RGB").save(SITE / "apple-touch-icon.png")


def main() -> None:
    write_mac("icon", DARK)
    write_mac("icon-light", LIGHT)
    write_svg(ASSETS / "app-icon.svg", DARK)
    write_svg(ASSETS / "app-icon-light.svg", LIGHT)
    draw("full", DARK).convert("RGB").save(PHONE / "icon.png")
    draw("full").save(PHONE / "splash-icon.png")
    draw("small", DARK, 48).convert("RGB").save(PHONE / "favicon.png")
    write_site()
    write_extension()
    print("Wrote the Mac, iPhone, Chrome extension and website icons.")


if __name__ == "__main__":
    main()
