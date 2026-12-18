# Turns the logo word into SVG paths (no font needed at runtime). Output: JSON for scripts/logo.mjs.
#   pip install fonttools && python3 scripts/logo/text-paths.py > scripts/logo/text-paths.json
# Font: Kaushan Script (SIL Open Font License, see OFL-kaushan.txt). The i is dotless: the logo puts a die on it.
import json, os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
HERE = os.path.dirname(__file__)

def text_path(font, text, size, spacing=0):
    f = TTFont(os.path.join(HERE, font)); gs = f.getGlyphSet(); cmap = f.getBestCmap(); upm = f['head'].unitsPerEm
    s = size / upm; x = 0; d = []; marks = {}
    bp = BoundsPen(gs)
    for i, ch in enumerate(text):
        g = cmap.get(ord(ch))
        if g is None: continue
        pen = SVGPathPen(gs); gs[g].draw(TransformPen(pen, (s, 0, 0, -s, x, 0)))
        gb = BoundsPen(gs); gs[g].draw(TransformPen(gb, (s, 0, 0, -s, x, 0)))
        gs[g].draw(TransformPen(bp, (s, 0, 0, -s, x, 0)))
        marks[str(i)] = gb.bounds
        d.append(pen.getCommands()); x += gs[g].width * s + spacing
    return {"d": " ".join(d), "bounds": bp.bounds, "advance": x - spacing, "glyphs": marks}

print(json.dumps({"word": text_path("KaushanScript-Regular.ttf", "Parad\u0131ce", 200, -2)}))
