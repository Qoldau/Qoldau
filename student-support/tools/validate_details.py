"""Validate sourced university details, including coverage across all input files."""
from __future__ import annotations

import argparse
from datetime import date
import json
import math
from pathlib import Path
import re
from typing import Any
from urllib.parse import urlsplit

LANGUAGES = ("ru", "kk", "en")
KINDS = {"admissions", "fees", "dormitory", "clubs", "staff", "statistics", "programs"}
SLUG = re.compile(r"^[a-z0-9][a-z0-9_-]*$")


def valid_date(value: Any) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    try:
        date.fromisoformat(value)
        return True
    except ValueError:
        return False


def valid_url(value: Any) -> bool:
    if not isinstance(value, str) or not value or re.search(r"[\s\x00-\x1f]", value):
        return False
    try:
        parsed = urlsplit(value)
        return (parsed.scheme in {"http", "https"} and bool(parsed.hostname)
                and parsed.username is None and parsed.password is None)
    except ValueError:
        return False


def validate_details(documents: list[tuple[str, Any]], catalog_ids: set[str], *, partial: bool = False) -> list[str]:
    errors: list[str] = []
    owners: dict[str, str] = {}

    def nonempty(value: Any, path: str) -> None:
        if not isinstance(value, str) or not value.strip():
            errors.append(path + ": требуется непустая строка")

    def localized(value: Any, path: str) -> None:
        if not isinstance(value, dict):
            errors.append(path + ": нужен объект ru/kk/en")
            return
        for language in LANGUAGES:
            nonempty(value.get(language), path + "." + language)

    def link(value: Any, path: str) -> None:
        if not valid_url(value):
            errors.append(path + ": нужен абсолютный HTTP(S) URL без учётных данных")

    def dated(value: Any, path: str, latest: str | None = None) -> None:
        if not valid_date(value):
            errors.append(path + ": нужна календарная дата YYYY-MM-DD")
        elif latest is not None and valid_date(latest) and value > latest:
            errors.append(path + ": дата позже даты проверки/обновления")

    def records(value: Any, path: str) -> list[dict]:
        if not isinstance(value, list):
            errors.append(path + ": нужен массив, допустим пустой")
            return []
        output = []
        for index, record in enumerate(value):
            if not isinstance(record, dict):
                errors.append(f"{path}[{index}]: нужен объект")
            else:
                output.append(record)
        return output

    def duplicate(seen: set, key: Any, path: str) -> None:
        if key in seen:
            errors.append(path + ": повтор записи")
        seen.add(key)

    for filename, document in documents:
        if not isinstance(document, dict):
            errors.append(filename + ": корень должен быть объектом")
            continue
        updated = document.get("updatedAt")
        dated(updated, filename + ".updatedAt")
        for university in records(document.get("universities"), filename + ".universities"):
            uid = university.get("universityId")
            path = filename + f".university[{uid}]"
            if not isinstance(uid, str) or not SLUG.fullmatch(uid):
                errors.append(path + ": некорректный universityId")
            elif uid not in catalog_ids:
                errors.append(path + ": universityId отсутствует в каталоге")
            if isinstance(uid, str):
                if uid in owners:
                    errors.append(path + ": повтор universityId; первый файл " + owners[uid])
                owners[uid] = filename

            section_ids: set[str] = set()
            sections = records(university.get("sections"), path + ".sections")
            if not sections:
                errors.append(path + ".sections: нужен хотя бы один раздел")
            for index, section in enumerate(sections):
                p = path + f".sections[{index}]"
                sid = section.get("id")
                if not isinstance(sid, str) or not SLUG.fullmatch(sid):
                    errors.append(p + ".id: нужен стабильный идентификатор")
                else:
                    duplicate(section_ids, sid, p + ".id")
                localized(section.get("title"), p + ".title")
                localized(section.get("text"), p + ".text")
                link(section.get("sourceUrl"), p + ".sourceUrl")
                nonempty(section.get("sourceTitle"), p + ".sourceTitle")
                dated(section.get("checkedAt"), p + ".checkedAt", updated)
                if "sourceDate" not in section:
                    errors.append(p + ".sourceDate: требуется дата или null")
                elif section["sourceDate"] is not None:
                    dated(section["sourceDate"], p + ".sourceDate", section.get("checkedAt"))
                if not isinstance(section.get("verified"), bool):
                    errors.append(p + ".verified: требуется bool")

            staff_keys: set[tuple] = set()
            for index, staff in enumerate(records(university.get("staff"), path + ".staff")):
                p = path + f".staff[{index}]"
                nonempty(staff.get("name"), p + ".name")
                localized(staff.get("role"), p + ".role")
                localized(staff.get("department"), p + ".department")
                link(staff.get("profileUrl"), p + ".profileUrl")
                link(staff.get("sourceUrl"), p + ".sourceUrl")
                dated(staff.get("checkedAt"), p + ".checkedAt", updated)
                key = tuple(" ".join(str(value).casefold().split()) for value in
                            (staff.get("name"), json.dumps(staff.get("role"), sort_keys=True),
                             json.dumps(staff.get("department"), sort_keys=True)))
                duplicate(staff_keys, key, p)

            statistic_keys: set[tuple] = set()
            for index, statistic in enumerate(records(university.get("statistics"), path + ".statistics")):
                p = path + f".statistics[{index}]"
                if statistic.get("metric") != "enrollment":
                    errors.append(p + ".metric: поддерживается enrollment")
                value, year = statistic.get("value"), statistic.get("year")
                if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                    errors.append(p + ".value: нужно неотрицательное целое число")
                if isinstance(year, bool) or not isinstance(year, int) or not 1900 <= year <= 2100:
                    errors.append(p + ".year: нужен явный год наблюдения")
                elif valid_date(statistic.get("checkedAt")) and year > int(statistic["checkedAt"][:4]):
                    errors.append(p + ".year: будущий план не является наблюдением")
                localized(statistic.get("scope"), p + ".scope")
                link(statistic.get("sourceUrl"), p + ".sourceUrl")
                dated(statistic.get("checkedAt"), p + ".checkedAt", updated)
                key = (str(statistic.get("metric")), str(year), json.dumps(statistic.get("scope"), sort_keys=True))
                duplicate(statistic_keys, key, p)

            # Scoped tariffs are optional. They must never be projected onto every programme.
            for category in ("tuitionRecords", "housingRecords"):
                tariff_keys: set[tuple] = set()
                for index, tariff in enumerate(records(university.get(category, []), path + "." + category)):
                    p = path + f".{category}[{index}]"
                    value, year = tariff.get("amount"), tariff.get("year")
                    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
                        errors.append(p + ".amount: нужна положительная конечная сумма")
                    if tariff.get("currency") not in {"KZT", "USD", "EUR"}:
                        errors.append(p + ".currency: нужна явно указанная валюта KZT/USD/EUR")
                    nonempty(tariff.get("period"), p + ".period")
                    if isinstance(year, bool) or not isinstance(year, int) or not 1900 <= year <= int(str(updated)[:4] if valid_date(updated) else 2100):
                        errors.append(p + ".year: нужен год опубликованного тарифа")
                    localized(tariff.get("scope"), p + ".scope")
                    link(tariff.get("sourceUrl"), p + ".sourceUrl")
                    dated(tariff.get("checkedAt"), p + ".checkedAt", updated)
                    if not isinstance(tariff.get("verified"), bool):
                        errors.append(p + ".verified: требуется bool")
                    if "academicYear" in tariff and not re.fullmatch(r"\d{4}-\d{4}", str(tariff["academicYear"])):
                        errors.append(p + ".academicYear: нужен интервал YYYY-YYYY")
                    for component in ("deposit", "monthlyInstalment"):
                        nested = tariff.get(component)
                        if nested is None:
                            continue
                        npath = p + "." + component
                        if not isinstance(nested, dict):
                            errors.append(npath + ": нужен объект суммы с валютой")
                            continue
                        amount = nested.get("amount")
                        if isinstance(amount, bool) or not isinstance(amount, (int, float)) or not math.isfinite(amount) or amount <= 0:
                            errors.append(npath + ".amount: нужна положительная конечная сумма")
                        if nested.get("currency") not in {"KZT", "USD", "EUR"}:
                            errors.append(npath + ".currency: нужна явно указанная валюта")
                        if "refundable" in nested and not isinstance(nested["refundable"], bool):
                            errors.append(npath + ".refundable: требуется bool")
                    key = (str(value), str(tariff.get("currency")), str(year), str(tariff.get("period")), json.dumps(tariff.get("scope"), sort_keys=True), str(tariff.get("sourceUrl")))
                    duplicate(tariff_keys, key, p)

            resource_keys: set[tuple] = set()
            for index, resource in enumerate(records(university.get("resources"), path + ".resources")):
                p = path + f".resources[{index}]"
                localized(resource.get("title"), p + ".title")
                link(resource.get("url"), p + ".url")
                if not isinstance(resource.get("kind"), str) or resource["kind"] not in KINDS:
                    errors.append(p + ".kind: неизвестный тип ресурса")
                duplicate(resource_keys, (str(resource.get("kind")), str(resource.get("url"))), p)

            missing = university.get("missing")
            if not isinstance(missing, list):
                errors.append(path + ".missing: нужен массив строк или объектов ru/kk/en")
            else:
                for index, text in enumerate(missing):
                    if isinstance(text, dict):
                        localized(text, path + f".missing[{index}]")
                    else:
                        nonempty(text, path + f".missing[{index}]")

    if not partial:
        for uid in sorted(catalog_ids - owners.keys()):
            errors.append(f"university[{uid}]: отсутствует дополнение")
    return errors


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="*", type=Path)
    parser.add_argument("--catalog", type=Path, default=root / "data" / "catalog.json")
    parser.add_argument("--partial", action="store_true", help="Не требовать покрытия всех ID каталога")
    args = parser.parse_args()
    paths = args.paths or sorted((root / "data").glob("university_details*.json"))
    try:
        catalog = json.loads(args.catalog.read_text(encoding="utf-8-sig"))
        ids = {u["id"] for u in catalog["universities"]}
        documents = [(str(p), json.loads(p.read_text(encoding="utf-8-sig"))) for p in paths]
        if not documents:
            raise ValueError("Файлы university_details*.json не найдены")
    except (OSError, ValueError, KeyError, TypeError) as error:
        print("Ошибка чтения: " + str(error))
        return 1
    errors = validate_details(documents, ids, partial=args.partial)
    if errors:
        print("\n".join(errors))
        return 1
    print(json.dumps({"valid": True, "files": len(documents), "universities": sum(len(d["universities"]) for _, d in documents), "partial": args.partial}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
