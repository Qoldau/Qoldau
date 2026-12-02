"""Validate sourced history, founding and partnership profiles across the catalog."""
from __future__ import annotations

import argparse
from datetime import date
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlsplit

LOCALES=("ru","kk","en")
FIELDS=("foundedYear","founder","namedAfter")
SLUG=re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")


def validate_profiles(documents: list[tuple[str,dict]],catalog_ids: set[str],*,partial: bool=False) -> list[str]:
    errors=[];owners={}
    def text(value,path):
        if not isinstance(value,str)or not value.strip():errors.append(path+": нужен непустой текст")
    def localized(value,path):
        if not isinstance(value,dict):errors.append(path+": нужны ru, kk, en");return
        for lang in LOCALES:text(value.get(lang),path+"."+lang)
    def records(value,path):
        if not isinstance(value,list):errors.append(path+": нужен массив");return []
        for i,row in enumerate(value):
            if not isinstance(row,dict):errors.append(path+f"[{i}]: нужен объект")
        return [x for x in value if isinstance(x,dict)]
    def dated(value,path,upper=None):
        try:
            if not isinstance(value,str)or not re.fullmatch(r"\d{4}-\d{2}-\d{2}",value):raise ValueError()
            result=date.fromisoformat(value)
        except (ValueError,TypeError):errors.append(path+": нужна календарная дата YYYY-MM-DD");return None
        if upper is not None and result>upper:errors.append(path+": дата позже updatedAt")
        return result
    def source(value,path,updated):
        if not isinstance(value,dict):errors.append(path+": нужен источник");return
        url=value.get("sourceUrl")
        try:
            parsed=urlsplit(url)if isinstance(url,str)else None
            valid=bool(parsed and parsed.scheme in {"http","https"}and parsed.hostname and not parsed.username and not parsed.password and not any(c.isspace()for c in url))
            if parsed:parsed.port
        except ValueError:valid=False
        if not valid:errors.append(path+".sourceUrl: нужен абсолютный HTTP(S) URL без пробелов и учётных данных")
        text(value.get("sourceTitle"),path+".sourceTitle")
        checked=dated(value.get("checkedAt"),path+".checkedAt",updated)
        if value.get("verified")is not True:errors.append(path+".verified: подтверждённый факт должен иметь true")
        return checked
    def year(value,path,upper):
        if isinstance(value,bool)or not isinstance(value,int)or not 1000<=value<=(upper.year if upper else date.today().year):errors.append(path+": нужен целый исторический год, не будущий план")
    def key(value):return " ".join(unicodedata.normalize("NFKC",str(value)).casefold().split())
    for filename,document in documents:
        if not isinstance(document,dict):errors.append(filename+": нужен корневой объект");continue
        updated=dated(document.get("updatedAt"),filename+".updatedAt")
        for profile in records(document.get("universities"),filename+".universities"):
            uid=profile.get("id");path=filename+f".university[{uid}]"
            if not isinstance(uid,str)or not SLUG.fullmatch(uid)or uid not in catalog_ids:errors.append(path+".id: неизвестный ID каталога")
            elif uid in owners:errors.append(path+": повтор ID; первый файл "+owners[uid])
            else:owners[uid]=filename
            localized(profile.get("overview"),path+".overview")
            missing=records(profile.get("missing"),path+".missing");missing_fields=set()
            for i,row in enumerate(missing):
                text(row.get("field"),path+f".missing[{i}].field");localized(row.get("note"),path+f".missing[{i}].note")
                if isinstance(row.get("field"),str):
                    if row["field"]in missing_fields:errors.append(path+f".missing[{i}]: повтор поля missing")
                    missing_fields.add(row["field"])
            field_sources=profile.get("fieldSources")
            if not isinstance(field_sources,dict):errors.append(path+".fieldSources: нужен объект");field_sources={}
            for field in FIELDS:
                if field not in profile:errors.append(path+"."+field+": требуется значение или null")
                value=profile.get(field)
                if value is None:
                    if field not in missing_fields:errors.append(path+"."+field+": null требует объяснение в missing")
                elif field=="foundedYear":year(value,path+".foundedYear",updated)
                else:localized(value,path+"."+field)
                if field not in field_sources:errors.append(path+".fieldSources."+field+": требуется источник или null")
                elif field_sources[field]is not None:source(field_sources[field],path+".fieldSources."+field,updated)
                elif value is not None:errors.append(path+".fieldSources."+field+": известное значение требует источник")
            seen_events=set()
            for i,event in enumerate(records(profile.get("history"),path+".history")):
                p=path+f".history[{i}]";checked=source(event,p,updated);year(event.get("year"),p+".year",checked or updated)
                localized(event.get("title"),p+".title");localized(event.get("text"),p+".text")
                identity=(str(event.get("year")),key(event.get("title",{}).get("ru")if isinstance(event.get("title"),dict)else""))
                if identity in seen_events:errors.append(p+": повтор исторического события")
                seen_events.add(identity)
            seen_partners=set()
            for i,partner in enumerate(records(profile.get("partners"),path+".partners")):
                p=path+f".partners[{i}]";source(partner,p,updated);text(partner.get("name"),p+".name")
                if partner.get("type")not in {"university","company","organization"}:errors.append(p+".type: нужен university, company или organization")
                localized(partner.get("cooperation"),p+".cooperation")
                identity=key(partner.get("name"))
                if identity in seen_partners:errors.append(p+": повтор партнёра")
                seen_partners.add(identity)
    if not partial:
        for uid in sorted(catalog_ids-owners.keys()):errors.append(f"university[{uid}]: отсутствует профиль")
    return errors


def main() -> int:
    root=Path(__file__).resolve().parent.parent
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths",nargs="*",type=Path)
    parser.add_argument("--catalog",type=Path,default=root/"data/catalog.json")
    parser.add_argument("--partial",action="store_true")
    args=parser.parse_args();paths=args.paths or sorted((root/"data").glob("university_profiles*.json"))
    try:
        catalog=json.loads(args.catalog.read_text(encoding="utf-8-sig"));ids={u["id"]for u in catalog["universities"]}
        documents=[(str(p),json.loads(p.read_text(encoding="utf-8-sig")))for p in paths]
        if not documents:raise ValueError("Файлы university_profiles*.json не найдены")
    except (OSError,ValueError,KeyError,TypeError)as error:print("Ошибка чтения: "+str(error));return 1
    errors=validate_profiles(documents,ids,partial=args.partial)
    if errors:print("\n".join(errors));return 1
    print(json.dumps({"valid":True,"files":len(documents),"universities":sum(len(d["universities"])for _,d in documents),"partial":args.partial}));return 0


if __name__=="__main__":raise SystemExit(main())
