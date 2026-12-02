"""Проверяет реальные self-hosted шрифты из @font-face перед сборкой.

Запуск: python tools/check_glyphs.py
Отсутствие хотя бы одного казахского символа завершает проверку с кодом 1.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

from fontTools.ttLib import TTFont

KAZAKH_CHARACTERS = "ӘәҒғҚқҢңӨөҰұҮүҺһІі"
PROJECT_ROOT = Path(__file__).resolve().parents[1]


def missing_characters(font_path: Path, characters: str = KAZAKH_CHARACTERS) -> str:
    """Проверяет Unicode cmap файла, а не наличие системного fallback-шрифта."""
    with TTFont(font_path, lazy=False) as font:
        mapping = font.getBestCmap() or {}
        return "".join(character for character in characters if ord(character) not in mapping)


def connected_font_files(css_path: Path) -> list[Path]:
    """Возвращает именно подключённые локальные файлы из блоков @font-face."""
    stylesheet = css_path.read_text(encoding="utf-8")
    blocks = re.findall(r"@font-face\s*\{(.*?)\}", stylesheet, flags=re.S | re.I)
    paths: list[Path] = []
    for block in blocks:
        match = re.search(r"url\(\s*['\"]?([^)'\"\s]+)", block, flags=re.I)
        if not match:
            raise ValueError("В @font-face отсутствует локальный url()")
        reference = match.group(1)
        if re.match(r"(?:https?:|data:|//)", reference):
            raise ValueError("Шрифты должны загружаться локально, без внешнего CDN")
        if reference.startswith("/"):
            path = PROJECT_ROOT / reference.lstrip("/")
        else:
            path = css_path.parent / reference
        path = path.resolve()
        if path.suffix.lower() != ".woff2":
            raise ValueError(f"Ожидался WOFF2: {path.name}")
        if not path.is_file():
            raise FileNotFoundError(f"Не найден подключённый шрифт: {path}")
        paths.append(path)
    if not paths:
        raise ValueError("Не найдено ни одного @font-face")
    return paths


def check_fonts(css_path: Path) -> list[str]:
    failures = []
    stylesheet = css_path.read_text(encoding="utf-8")
    blocks = re.findall(r"@font-face\s*\{(.*?)\}", stylesheet, flags=re.S | re.I)
    for path, block in zip(connected_font_files(css_path), blocks):
        missing = missing_characters(path)
        if missing:
            failures.append(f"{path.name}: отсутствуют {missing}")
        declaration = re.search(r"unicode-range\s*:\s*([^;]+)", block, flags=re.I)
        if declaration:
            ranges = []
            for start, end in re.findall(r"U\+([0-9A-F?]+)(?:-([0-9A-F]+))?", declaration.group(1), flags=re.I):
                lower = int(start.replace("?", "0"), 16)
                upper = int(end or start.replace("?", "F"), 16)
                ranges.append((lower, upper))
            excluded = "".join(character for character in KAZAKH_CHARACTERS if not any(lower <= ord(character) <= upper for lower, upper in ranges))
            if excluded:
                failures.append(f"{path.name}: unicode-range исключает {excluded}")
    return failures


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--css", type=Path, default=PROJECT_ROOT / "static" / "css" / "fonts.css")
    arguments = parser.parse_args(argv)
    try:
        failures = check_fonts(arguments.css)
        if failures:
            for failure in failures:
                print(f"FAIL: {failure}", file=sys.stderr)
            return 1
        count = len(connected_font_files(arguments.css))
        print(f"OK: {count} WOFF2 files contain all {len(KAZAKH_CHARACTERS)} Kazakh glyphs")
        return 0
    except (OSError, ValueError, ImportError) as error:
        print(f"FAIL: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
