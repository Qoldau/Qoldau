"""Сайт не должен незаметно подставлять другой шрифт для казахских букв."""
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

from tools.check_glyphs import KAZAKH_CHARACTERS, check_fonts, connected_font_files, main

ROOT = Path(__file__).resolve().parents[1]


def test_every_connected_font_contains_all_kazakh_cases():
    css = ROOT / "static" / "css" / "fonts.css"
    paths = connected_font_files(css)
    assert len(paths) == 4
    assert check_fonts(css) == []
    for path in paths:
        with TTFont(path) as font:
            assert font["OS/2"].usWeightClass == (700 if "Bold" in path.name else 400)
            assert {ord(letter) for letter in "AIUАИУҚазақстан"} <= font.getBestCmap().keys()


def test_missing_kazakh_glyphs_fail_the_build(tmp_path, capsys):
    builder = FontBuilder(1000, isTTF=True)
    builder.setupGlyphOrder([".notdef", "A"])
    builder.setupCharacterMap({65: "A"})
    empty = TTGlyphPen(None).glyph()
    builder.setupGlyf({".notdef": empty, "A": empty})
    builder.setupHorizontalMetrics({".notdef": (600, 0), "A": (600, 0)})
    builder.setupHorizontalHeader(ascent=800, descent=-200)
    builder.setupNameTable({"familyName": "TestLatinOnly", "styleName": "Regular", "uniqueFontIdentifier": "Qoldau glyph rejection fixture", "fullName": "TestLatinOnly Regular", "psName": "TestLatinOnly-Regular"})
    builder.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    builder.setupPost()
    builder.setupMaxp()
    builder.font.flavor = "woff2"
    builder.save(tmp_path / "latin-only.woff2")
    css = tmp_path / "fonts.css"
    css.write_text("@font-face { font-family: TestLatinOnly; src: url('latin-only.woff2'); unicode-range: U+0000-FFFF; }", encoding="utf-8")
    assert main(["--css", str(css)]) == 1
    assert KAZAKH_CHARACTERS in capsys.readouterr().err


def test_css_unicode_range_cannot_hide_existing_kazakh_glyphs(tmp_path):
    font = (ROOT / "static" / "fonts" / "NotoSans-Regular.woff2").as_posix()
    css = tmp_path / "fonts.css"
    css.write_text(f"@font-face {{ font-family: Noto; src: url('{font}'); unicode-range: U+0000-007F; }}", encoding="utf-8")
    failures = check_fonts(css)
    assert len(failures) == 1 and "unicode-range" in failures[0]
