"""Static Newsreader and Inter (400 and 600) for LibreOffice, made from the web app's woff2 files.

The summary PDF names these fonts (src/modules/summaries/summaries.pdf.ts); backend/Dockerfile installs the
TTFs. Run again only when the web fonts change: `pip install fonttools brotli && python3 build.py`.
"""

from pathlib import Path
from tempfile import TemporaryDirectory

from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

HERE = Path(__file__).resolve().parent
WEB_FONTS = HERE.parents[1] / "frontend/src/app/fonts"
FAMILIES = {
    "Newsreader": ["newsreader-latin-opsz16-wght400-600.woff2", "newsreader-latin-ext-opsz16-wght400-600.woff2"],
    "Inter": ["inter-latin.woff2", "inter-latin-ext.woff2"],
}


def instance(source: Path, weight: int, target: Path) -> None:
    font = TTFont(source, recalcTimestamp=False)
    location = {axis.axisTag: weight if axis.axisTag == "wght" else axis.defaultValue for axis in font["fvar"].axes}
    font = instancer.instantiateVariableFont(font, location)
    font.flavor = None
    # Tables that only describe the variation, and that the merger cannot join.
    for tag in ("STAT", "MVAR", "HVAR"):
        if tag in font:
            del font[tag]
    font.save(target)


for family, sources in FAMILIES.items():
    for weight, style in ((400, "Regular"), (600, "Bold")):
        with TemporaryDirectory() as scratch:
            parts = []
            for index, name in enumerate(sources):
                parts.append(Path(scratch) / f"{index}.ttf")
                instance(WEB_FONTS / name, weight, parts[-1])
            font = Merger().merge([str(part) for part in parts])
        for record in font["name"].names:
            value = {1: family, 2: style, 4: f"{family} {style}", 6: f"{family}-{style}", 16: family, 17: style}.get(record.nameID)
            if value:
                record.string = value
        bold = style == "Bold"
        font["OS/2"].usWeightClass = 700 if bold else 400
        font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~0b1100001) | (0b100000 if bold else 0b1000000)
        font["head"].macStyle = 1 if bold else 0
        # The same bytes on every run: the merger stamps the current time.
        font.recalcTimestamp = False
        font["head"].created = font["head"].modified = TTFont(WEB_FONTS / sources[0])["head"].created
        font.save(HERE / f"{family}-{style}.ttf")
        print(f"{family}-{style}.ttf")
