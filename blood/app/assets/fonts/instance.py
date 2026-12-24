"""Makes the two display fonts of the app: fixed weights of variable fonts, because the UI toolkit
draws a font file at its default weight. From the repo root, after `bun install`:

uv run --no-project --with fonttools --with brotli python blood/app/assets/fonts/instance.py
"""

from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).resolve().parent
PACKAGES = HERE.parents[3] / "node_modules/@fontsource-variable"

for source, weight, target in [
    ("unbounded/files/unbounded-latin-wght-normal.woff2", 700, "unbounded-bold.ttf"),
    ("doto/files/doto-latin-wght-normal.woff2", 800, "doto-extrabold.ttf"),
]:
    font = TTFont(PACKAGES / source)
    axes = {a.axisTag: a.defaultValue for a in font["fvar"].axes} | {"wght": weight}
    font = instantiateVariableFont(font, axes)
    font.flavor = None
    font.save(HERE / target)
