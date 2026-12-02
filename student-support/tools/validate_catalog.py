"""Проверка многоуниверситетского каталога: ссылки, происхождение чисел и география."""
from __future__ import annotations

import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

UNIVERSITY_FIELDS = {"id", "cityId", "shortName", "name", "aliases", "website", "description", "address", "contacts", "faculties", "programs", "dormitories", "clubs", "buildings", "faq", "sources", "verification", "brand", "locationNote"}


def valid_url(value: object) -> bool:
    return isinstance(value, str) and urlsplit(value).scheme in {"https", "http"} and bool(urlsplit(value).netloc)


def language_pair(value: object, path: str, errors: list[str], nullable: bool = False, english: bool = False) -> None:
    languages = ("ru", "kk", "en") if english else ("ru", "kk")
    if not isinstance(value, dict):
        errors.append(f"{path}: требуется объект языков")
        return
    for language in languages:
        text = value.get(language)
        if nullable and text is None:
            continue
        if not isinstance(text, str) or not text.strip():
            errors.append(f"{path}.{language}: требуется непустой текст" + (" или null" if nullable else ""))


def dated_number(item: object, number_key: str, path: str, errors: list[str], score: bool = False) -> None:
    if not isinstance(item, dict):
        errors.append(f"{path}: отсутствует объект")
        return
    required = {number_key, "year", "sourceUrl", "verified"}
    if not required.issubset(item):
        errors.append(f"{path}: нет полей {sorted(required - set(item))}")
    value = item.get(number_key)
    if not isinstance(item.get("verified"), bool):
        errors.append(f"{path}.verified: требуется bool")
    if not score and (item.get("currency") != "KZT" or item.get("period") not in {"year", "month", "credit"}):
        errors.append(f"{path}: неизвестная валюта/период; нельзя пересчитывать USD или учебный год без основания")
    if value is None:
        return
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        errors.append(f"{path}.{number_key}: требуется положительное число или null")
    if score and isinstance(value, (int, float)) and value > 140:
        errors.append(f"{path}.{number_key}: балл выходит за пределы основной шкалы")
    year = item.get("year")
    if not (isinstance(year, int) and 1900 <= year <= 2100 or isinstance(year, str) and re.fullmatch(r"20\d{2}(?:[-–/]20?\d{2})?", year)):
        errors.append(f"{path}: числовое значение должно иметь явный год источника")
    if not valid_url(item.get("sourceUrl")):
        errors.append(f"{path}: числовое значение должно иметь проверяемый sourceUrl")


def validate_catalog(data: object, partial: bool = False) -> list[str]:
    errors: list[str] = []
    if not isinstance(data, dict) or not isinstance(data.get("cities"), list) or not isinstance(data.get("universities"), list):
        return ["Корень должен содержать массивы cities и universities"]
    cities, universities = data["cities"], data["universities"]
    city_ids = [city.get("id") for city in cities]
    university_ids = [university.get("id") for university in universities]
    if len(city_ids) != len(set(city_ids)):
        errors.append("Повторяющиеся id городов")
    if len(university_ids) != len(set(university_ids)):
        errors.append("Повторяющиеся id вузов")
    if not partial and len(cities) < 7:
        errors.append("Полный каталог должен содержать не менее 7 городов")
    by_id = {university.get("id"): university for university in universities}
    for city in cities:
        cid = city.get("id")
        language_pair(city.get("name"), f"city[{cid}].name", errors, english=True)
        ids = city.get("universityIds")
        if not isinstance(ids, list):
            errors.append(f"city[{cid}].universityIds: требуется массив")
            continue
        if len(ids) < 3:
            errors.append(f"city[{cid}]: требуется минимум 3 университета")
        if len(ids) != len(set(ids)):
            errors.append(f"city[{cid}]: повтор вузов в universityIds")
        actual = {u.get("id") for u in universities if u.get("cityId") == cid}
        if set(ids) != actual:
            errors.append(f"city[{cid}]: universityIds не совпадают с обратными cityId")
        if any(identifier not in by_id for identifier in ids):
            errors.append(f"city[{cid}]: ссылка на несуществующий вуз")
    fingerprints = Counter()
    alias_owners: dict[str, str] = {}
    for university in universities:
        uid = university.get("id")
        path = f"university[{uid}]"
        if missing := UNIVERSITY_FIELDS - set(university):
            errors.append(f"{path}: нет полей {sorted(missing)}")
        if university.get("cityId") not in city_ids:
            errors.append(f"{path}: неизвестный cityId")
        language_pair(university.get("name"), f"{path}.name", errors, english=True)
        language_pair(university.get("description"), f"{path}.description", errors)
        language_pair(university.get("address"), f"{path}.address", errors, nullable=True)
        language_pair(university.get("locationNote"), f"{path}.locationNote", errors, nullable=True)
        if not valid_url(university.get("website")):
            errors.append(f"{path}.website: нужен официальный URL")
        else:
            fingerprints[urlsplit(university["website"]).netloc.lower().removeprefix("www.")] += 1
        if not isinstance(university.get("aliases"), list):
            errors.append(f"{path}.aliases: требуется массив")
        else:
            for alias in university["aliases"]:
                if not isinstance(alias, str):
                    errors.append(f"{path}.aliases: нужны строки")
                    continue
                normalized = re.sub(r"[^\w]", "", alias.casefold())
                if len(normalized) > 3 and normalized in alias_owners and alias_owners[normalized] != uid:
                    errors.append(f"Повтор одного вуза в aliases: {alias}")
                alias_owners[normalized] = uid
        contacts = university.get("contacts", {})
        if not isinstance(contacts.get("phones"), list) or not isinstance(contacts.get("emails"), list) or not valid_url(contacts.get("sourceUrl")):
            errors.append(f"{path}.contacts: нужны phones/emails и sourceUrl")
        sources = university.get("sources", [])
        if not isinstance(sources, list) or not sources:
            errors.append(f"{path}: отсутствуют источники")
        for source in sources:
            if not valid_url(source.get("url")) or not source.get("title") or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", source.get("checkedAt", "")):
                errors.append(f"{path}.sources: некорректный источник или дата проверки")
        for category in ("faculties", "clubs"):
            if not isinstance(university.get(category), list):
                errors.append(f"{path}.{category}: нужен массив")
                continue
            for index, record in enumerate(university[category]):
                language_pair(record.get("name"), f"{path}.{category}[{index}].name", errors)
                if not valid_url(record.get("sourceUrl")):
                    errors.append(f"{path}.{category}[{index}]: нет sourceUrl")
        program_codes = []
        for index, program in enumerate(university.get("programs", [])):
            p = f"{path}.programs[{index}]"
            language_pair(program.get("name"), p + ".name", errors)
            if program.get("code"):
                program_codes.append(str(program["code"]).replace("В", "B"))
            dated_number(program.get("tuition"), "amount", p + ".tuition", errors)
            dated_number(program.get("grant"), "score", p + ".grant", errors, score=True)
            grant = program.get("grant", {})
            if grant.get("score") is not None:
                if not re.fullmatch(r"BM?\d{3}", str(program.get("bbGroup", ""))):
                    errors.append(p + ": конкурсный балл требует явно сопоставленную группу ББ")
                if not grant.get("quota"):
                    errors.append(p + ": конкурсный балл требует категорию конкурса")
        if len(program_codes) != len(set(program_codes)):
            errors.append(f"{path}: повтор кодов программ")
        for category in ("dormitories", "buildings"):
            for index, record in enumerate(university.get(category, [])):
                p = f"{path}.{category}[{index}]"
                language_pair(record.get("name"), p + ".name", errors)
                language_pair(record.get("address"), p + ".address", errors, nullable=True)
                if not valid_url(record.get("sourceUrl")):
                    errors.append(p + ": нет sourceUrl")
                if category == "dormitories":
                    dated_number(record.get("price"), "amount", p + ".price", errors)
        for index, faq in enumerate(university.get("faq", [])):
            language_pair(faq.get("question"), f"{path}.faq[{index}].question", errors)
            language_pair(faq.get("answer"), f"{path}.faq[{index}].answer", errors)
            if not faq.get("intent") or not valid_url(faq.get("sourceUrl")):
                errors.append(f"{path}.faq[{index}]: нет intent/sourceUrl")
        verification = university.get("verification", {})
        language_pair(verification.get("notes"), path + ".verification.notes", errors)
        if not isinstance(verification.get("todo"), list) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", verification.get("checkedAt", "")):
            errors.append(path + ": нет даты проверки или списка todo")
    if any(count > 1 for count in fingerprints.values()):
        errors.append("Один официальный сайт назначен нескольким вузам: возможный дубль")
    aitu = [u for u in universities if u.get("id") == "aitu" or "astanait.edu.kz" in str(u.get("website", ""))]
    if len(aitu) > 1:
        errors.append("AITU и Astana IT University — один вуз; обнаружен дубль")
    sdu = by_id.get("sdu")
    if sdu:
        for language in ("ru", "kk"):
            actual = str(sdu.get("address", {}).get(language, "")).casefold()
            note = str(sdu.get("locationNote", {}).get(language, "")).casefold()
            if not any(token in actual for token in ("каскелен", "қаскелең", "kaskelen")) or not any(token in note for token in ("каскелен", "қаскелең", "kaskelen")):
                errors.append(f"SDU: фактический Каскелен должен быть указан в address и locationNote ({language})")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", nargs="?", type=Path, default=Path(__file__).resolve().parent.parent / "data" / "catalog.json")
    parser.add_argument("--partial", action="store_true", help="Проверить исследовательский фрагмент без требования 7 городов")
    args = parser.parse_args()
    data = json.loads(args.path.read_text(encoding="utf-8-sig"))
    errors = validate_catalog(data, partial=args.partial)
    if errors:
        print("\n".join(errors))
        return 1
    print(json.dumps({"valid": True, "cities": len(data["cities"]), "universities": len(data["universities"]), "partial": args.partial}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
