"""Выборка фактов с источниками; история диалога не является базой знаний."""
from __future__ import annotations

import csv
import json
import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from app.catalog import CatalogService, localized, web_url
from app.preprocess import normalize_text

CODE_RE=re.compile(r"(?<!\w)(?:[68][BDM]\d{5}|BM?\d{3})(?!\w)",re.I)
NUMBER_RE=re.compile(r"(?<![\w])[-+]?\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)*(?:\s*(?:млн|миллион\w*|million|тыс\.?|тысяч\w*|thousand))?",re.I)
PERSON_RE=re.compile(r"\b[А-ЯӘҒҚҢӨҰҮҺІA-Z][а-яәғқңөұүһіёa-z]+(?:[ -]+[А-ЯӘҒҚҢӨҰҮҺІA-Z][а-яәғқңөұүһіёa-z]+){1,3}\b")
STAFF_RE=re.compile(r"преподав|лектор|профессор|ректор|руководител|возглав|декан|rector|professor|lecturer|teacher|staff|dean|оқытуш|окытуш|мұғалім|мугалим|басшы",re.I)
MONEY_RE=re.compile(r"(?P<amount>[-+]?\d[\d \u00a0\u202f.,]*(?:млн|million|тыс\.?|thousand)?)\s*(?P<currency>₸|тенге|теңге|тг\b|KZT\b|USD\b|доллар\w*)",re.I)
PROFILE_PATTERNS={
    "foundedYear":r"\bоснован(?:а|о|ы)?\b|(?:год|дат).{0,20}основани|основание (?:универс|вуз)|\bучрежден(?:а|о|ы)?\b|\bобразован(?:а|о|ы)?\b|\bсоздан(?:а|о|ы)?\b|created|\bоткрыт(?:а|о)?\b|founded|founding|establish|when.{0,25}opened|\bашылган\w*|\bашылды\w*|\bкурылган\w*|\bкурылды\w*|негизи калан",
    "founder":r"основател|учредител|основал|учредил|founder|founded by|established by|who founded|who established|негизин.{0,15}(?:кала|сал)|курушы|ким курган|курды",
    "namedAfter":r"в честь|\bназван(?:а|о)?\b|получил.{0,35}имя|присвоен.{0,35}им|им(?:я|ени).{0,50}присвоен|почему.{0,20}называ|чье имя|имя.{0,20}носит|носит.{0,20}имя|named after|named in hono|why.{0,25}(?:called|named)|namesake|кимнин аты|кимнин есими|атына|атымен атал|есими бер",
    "history":r"\bистори(?:я|ю|и|ей)\b|историческ.{0,15}справ|тарих|history|timeline|хронолог|переимен|renam|milestone",
    "partners":r"партнер|сотруднич|соглашен|меморанд|двойно.{0,15}диплом|partner|collaborat|cooperat|agreement|memorandum|double.?degree|сериктес|ынтымак|келисим|кос диплом",
}


def profile_topics(message: str) -> set[str]:
    text=normalize_text(message)
    return {field for field,pattern in PROFILE_PATTERNS.items() if re.search(pattern,text)}


def profile_request(message: str, mentions: list) -> bool:
    topics=profile_topics(message)
    if not topics:return False
    text=normalize_text(message)
    return bool(mentions or re.search(r"универ|\b(?:вуз|жоо)\w*|universit|institute|академи|college",text) or re.fullmatch(r"(?:его |ее |its )?(?:история|тарихы|history|основатель|учредитель|founder|partners|партнеры|сериктестери)|кто (?:его )?основал|who founded (?:it|this)|с кем (?:он |университет )?сотрудничает",text))


def _profile_name_matches(candidate: str, values: list[str]) -> bool:
    """Match source-bound names, including case endings and deterministic transliteration."""
    candidate=normalize_text(re.sub(r"^(?:Основатель|Учредитель|Профессор|Ректор|История|Founder|Professor|Rector|History|With|The|Partner|Partners|Имя)\s+","",candidate,flags=re.I))
    tokens=[word for word in candidate.split() if len(word)>=2 and word not in {"the","and","of","by","на","по","из","имени","атындагы","университет","university","institute"}]
    for value in values:
        known=normalize_text(value).split()
        if tokens and all(any(_source_token_matches(word,other)for other in known)for word in tokens):return True
    return False


def _source_token_matches(left: str, right: str) -> bool:
    if left==right:return True
    # Compare complete Latin transliterations; a common surname prefix is insufficient.
    table={"а":"a","б":"b","в":"v","г":"g","д":"d","е":"e","ж":"zh","з":"z","и":"i","й":"y","к":"k","л":"l","м":"m","н":"n","о":"o","п":"p","р":"r","с":"s","т":"t","у":"u","ф":"f","х":"kh","ц":"ts","ч":"ch","ш":"sh","щ":"shch","ъ":"","ы":"y","ь":"","э":"e","ю":"yu","я":"ya"}
    latin=lambda word:"".join(table.get(c,c)for c in word)
    if latin(left)==latin(right):return True
    if not re.fullmatch(r"[а-я]+",left)or not re.fullmatch(r"[а-я]+",right):return False
    # After Kazakh-letter normalization: -ның/-нің/-дың/-дің/-тың/-тің.
    # Only one complete suffix on an otherwise exact sourced token is allowed.
    genitives=("нын","нин","дын","дин","тын","тин")
    if any((len(right)>=3 and left==right+end)or(len(left)>=3 and right==left+end)for end in genitives):return True
    endings=("иями","ями","ами","ого","ему","ому","ыми","ими","ией","ия","ий","ый","ые","ие","ей","ой","ая","яя","ую","юю","ам","ям","ах","ях","ов","ев","ом","ем","ы","а","у","я","ю","е","и","й")
    def forms(word):return {word,*[word[:-len(end)]for end in endings if word.endswith(end)and len(word)-len(end)>=4]}
    return bool(forms(left)&forms(right))


def _profile_mentioned(value: str, sentence: str) -> bool:
    tokens=[w for w in normalize_text(value).split() if len(w)>=4 and w not in {"university","университет","университета","institute","institute","имени","атындагы"}]
    words=normalize_text(sentence).split()
    hits=sum(any(_source_token_matches(k,w)for k in words)for w in tokens)
    acronyms=re.findall(r"\b[A-Z]{2,}\b",value)
    last=tokens[-1]if tokens else ""
    surname=bool(len(last)>=5 and any(_source_token_matches(w,last)for w in words))
    return bool(tokens and hits>=min(2,len(tokens)) or surname or any(a.casefold()in words for a in acronyms))


def _founder_scope_supported(sentence: str, values: list[str]) -> bool:
    excluded=set();excluded_institute=False
    for value in values:
        text=normalize_text(value)
        excluded.update(int(y)for y in re.findall(r"(?:\bне\b|\bnot\b)[^.;]{0,100}?\b(1\d{3}|20\d{2})\b",text))
        excluded.update(int(y)for y in re.findall(r"\b(1\d{3}|20\d{2})\b[^.;]{0,70}?емес",text))
        excluded_institute=excluded_institute or bool(re.search(r"(?:\bне\b|\bnot\b).{0,70}(?:институт|institute)",text))
    for clause in sentence.split(','):
        norm=normalize_text(clause)
        if "founder"not in profile_topics(clause)or re.search(r"не (?:основал|основатель|был основател|являлся основател)|not.{0,20}founder",norm):continue
        if excluded&{int(y)for y in re.findall(r"\b(?:1\d{3}|20\d{2})\b",clause)}:return False
        if excluded_institute and re.search(r"институт|institute",norm):return False
    return True


def _institution_scope(text: str) -> set[str]:
    text=normalize_text(text)
    patterns={"university":r"универс|universit|\bвуз", "institute":r"институт|institut", "college":r"колледж|college", "faculty":r"факульт|faculty|department|кафедр|school|мектеп", "facility":r"библиот|library|корпус|building|dorm|общеж|campus"}
    return {key for key,pattern in patterns.items()if re.search(pattern,text)}


def _founding_years_supported(sentence: str, records: list[dict], founded_year: int | None) -> bool:
    """An institute's origin and later university opening remain distinct stages."""
    creation=r"основан|основани|учрежден|образован|открыт|создан|founded|founding|established|opened|created|курылган|курылды|ашылган|ашылды|негизи калан"
    stages=[]
    for event in records:
        if event.get("kind")!="profile_history":continue
        title=json.dumps(event.get("title",{}),ensure_ascii=False);text=json.dumps(event.get("text",{}),ensure_ascii=False)
        if re.search(creation+r"|преобразован|возобнов|объедин|слияни|reopen|merg|reorg|became|university status|мартеб|бирик",normalize_text(title+" "+text)):
            stages.append((event.get("year"),_institution_scope(title)or _institution_scope(text)))
    for clause in re.split(r"[,;.!?\n]",sentence):
        text=normalize_text(clause)
        years=list(re.finditer(r"\b(?:1\d{3}|20\d{2})\b",text))
        if not years:continue
        for verb in re.finditer(creation,text):
            nearest=min(years,key=lambda y:abs((y.start()+y.end())/2-(verb.start()+verb.end())/2))
            claimed=int(nearest.group())
            if claimed==founded_year:continue
            scope=_institution_scope(clause)
            if not any(claimed==year and (not scope or not event_scope or bool(scope&event_scope))for year,event_scope in stages):return False
    return True


def _negative_attribution(text: str) -> bool:
    return bool(re.search(r"\b(?:не|нет|not|no|cannot|without)\b|неизвест|неустанов|неподтверж|неуказ|unknown|unresolved|unavailable|unidentified|unspecified|undocumented|unconfirmed|белгис|жок|расталма|аныкталма",normalize_text(text)))


def _founder_attribution(sentence: str, institution_names: list[str]) -> bool:
    """A founder topic or heading is not itself a positive attribution."""
    if _negative_attribution(sentence)or re.match(r"\s*#{1,6}\s",sentence)or re.fullmatch(r"\s*\*\*[^*]+\*\*\s*:?[\s]*",sentence):return False
    text=normalize_text(sentence)
    if re.search(r"основал|учредил|founded by|established by|негизин.{0,15}(?:кала|сал)|ким курган|курды|(?:основател\w*|учредител\w*)\s+(?:явля|стал|был|есть|это)|(?:founder|founding (?:organization|entity|body))\s+(?:is|was|are)\b",text):return True
    if re.search(r"(?:основател\w*|учредител\w*|founder)\s*[:—-]\s*\S",sentence,re.I):return True
    labels={"the founder","legal founder","founding organization","founding entity","founding body","юридический учредитель"}
    names=PERSON_RE.findall(sentence)+re.findall(r"\b[A-ZА-ЯӘҒҚҢӨҰҮҺІ]{2,}\b",sentence)
    return any(normalize_text(name)not in labels and not _profile_name_matches(name,institution_names)for name in names)


def _person_attributions(answer: str, direct_staff: bool=False) -> list[str]:
    """Extract names attached to a professional/historical claim, not every Title Case."""
    name=r"[А-ЯӘҒҚҢӨҰҮҺІA-Z][а-яәғқңөұүһіёa-z]+(?:[ -]+[А-ЯӘҒҚҢӨҰҮҺІA-Z][а-яәғқңөұүһіёa-z]+){0,3}"
    role=r"преподавател[а-я]*|профессор[а-я]*|ректор[а-я]*|декан[а-я]*|lecturer|professor|rector|dean|teacher|president|оқытушы[а-я]*|окытушы[а-я]*"
    work=r"работал[а-я]*|работает|служил[а-я]*|преподавал[а-я]*|возглав[а-я]*|руководил[а-я]*|назначен[а-я]*|worked|taught|served|headed|appointed"
    relation=r"is|was|became|стал[ао]?|был[ао]?|является"
    reverse_role=r"as(?:\s+(?:the|a|an))?|(?:serves?|served|acts?|acted)\s+(?:as(?:\s+(?:the|a|an))?|in\s+(?:the\s+)?role\s+of)"
    patterns=[rf"(?i:{role})\s*[:,—-]?\s*({name})",rf"(?i:{role})[^.!?;\n]{{0,90}}?\b(?i:{relation})\s+({name})",rf"({name})\s*(?:[—,:-]|(?i:{relation}))?\s+(?i:{role})",rf"({name})\s+(?i:{reverse_role})\s+(?i:{role})",rf"(?i:{work})[^.!?;\n]{{0,65}}?({name})",rf"({name})\s+(?i:{work})"]
    candidates=[];pending_role=False
    for line in answer.splitlines():
        heading=re.sub(r"^\s*#{1,6}\s*","",line).replace('**','').strip().rstrip(':')
        if re.fullmatch(rf"(?i:(?:(?:current|first|нынешний|первый)\s+)?(?:{role}))",heading):pending_role=True;continue
        if re.match(r"\s*#{1,6}\s",line)or re.fullmatch(r"\s*\*\*[^*]+\*\*\s*:?[\s]*",line):continue
        clean=line.replace('**','')
        for pattern in patterns:candidates.extend(re.findall(pattern,clean))
        if direct_staff or pending_role:
            plain=re.sub(r"^\s*(?:[-*•]|\d+[.)])\s+","",clean).strip().rstrip('.:')
            plain=re.sub(r"\s*\[S\d+(?:\s*,\s*S\d+)*\]\s*$","",plain).strip()
            if PERSON_RE.fullmatch(plain)and not re.match(r"(?i:see|read|consult|open|visit|check|browse|смотрите|откройте|проверьте)\s",plain):candidates.append(plain)
        if line.strip():pending_role=False
    ignored={"the","no","his","her","our","его","ее","это","имя","нет","данные","данных","информация","staff","faculty"}
    return [candidate for candidate in candidates if normalize_text(candidate)not in ignored]


def validate_profile_claims(answer: str, records: list[dict], requested: bool=False, included_entities: list[str] | None=None) -> tuple[bool,str]:
    """Founding, namesakes and cooperation use their own included evidence."""
    fields={row["field"]:row.get("value") for row in records if row.get("kind")=="profile_field"}
    partners=[row for row in records if row.get("kind")=="profile_partner"]
    institution_names=[row.get("university_name","")for row in records if row.get("kind")=="profile_identity"]
    answer=re.sub(r"(?im)^\s*(?:#{1,6}\s*)?(?:\*\*)?(Основатель|Учредитель|Founder|Namesake|Партнеры|Партнёры|Partners)(?:\*\*)?\s*:?\s*\n\s*(?:[-*•]\s+)?",r"\1: ",answer)
    for sentence in re.split(r"(?<=[.!?])\s+|\n+|;\s*|,?\s+(?:но|but|однако|however|бірақ|бирак|алайда)\s+",answer):
        norm=normalize_text(sentence)
        topics=profile_topics(sentence)
        if "foundedYear" in topics:
            if not _founding_years_supported(sentence,records,fields.get("foundedYear")):return False,"unsupported_founding_year"
        for field in ("founder","namedAfter"):
            if field not in topics:continue
            if _negative_attribution(sentence):continue
            if field=="founder"and not _founder_attribution(sentence,institution_names):continue
            if field=="namedAfter"and not re.search(r"в честь|получил.{0,35}имя|присвоен.{0,35}им|им(?:я|ени).{0,50}присвоен|носит.{0,20}имя|named after|named in hono|namesake|кимнин аты|кимнин есими|атына|атымен атал|есими бер",norm):continue
            value=fields.get(field)
            if value is None:return False,"unsupported_"+field
            values=list(value.values())if isinstance(value,dict)else[str(value)]
            if not any(_profile_mentioned(v,sentence)for v in values):return False,"unsupported_"+field
            if field=="founder"and not _founder_scope_supported(sentence,values):return False,"unsupported_founder_scope"
            if field=="namedAfter":
                years={int(y)for y in re.findall(r"\b(?:1\d{3}|20\d{2})\b",sentence)}
                named_years={row.get("year")for row in records if row.get("kind")=="profile_history"and re.search(r"присвоен|им(?:я|ени)|named|namesake|есим|атын",normalize_text(json.dumps([row.get("title"),row.get("text")],ensure_ascii=False)))}
                if years and not years<=named_years:return False,"unsupported_namesake_year"
            names=PERSON_RE.findall(sentence)
            acronyms=re.findall(r"\b[A-ZА-ЯӘҒҚҢӨҰҮҺІ]{2,}\b",sentence)
            for name in [*names,*acronyms]:
                if not _profile_name_matches(name,[*values,*institution_names]):return False,"unsupported_"+field
        benefit=bool(re.search(r"гарантирован|guaranteed|стажиров|internship|лаборатор|laborator|зертхана|double.?degree|двойно.{0,15}диплом|кос диплом",norm))
        item=re.sub(r"^\s*[-*•]\s+","",sentence).replace('**','').strip()
        partner_item=bool(requested and partners and re.match(r"^\s*[-*•]\s+",sentence)and(PERSON_RE.fullmatch(item)or re.fullmatch(r"[A-Z]{2,}",item)))
        if ("partners" in topics or requested and partners and benefit or partner_item) and (requested or partners):
            if not partners:return False,"unsupported_partner"
            names=[text for row in partners for text in [row.get("name",""),*PERSON_RE.findall(json.dumps(row.get("cooperation",{}),ensure_ascii=False))]]
            negated=bool(re.search(r"не.{0,15}(?:гарант|означает|подтверждает)|not.{0,20}(?:guarante|mean|confirm)|кепилдик.{0,15}емес|билдирмей",norm))
            if not negated and re.search(r"гарантирован|автоматически.{0,30}стаж|guaranteed|automatic.{0,30}internship|кепилден|автоматты.{0,30}тагылым",norm):return False,"unsupported_cooperation_guarantee"
            if re.search(r"двойно.{0,15}диплом|double.?degree|кос диплом",norm):
                matched=[row for row in partners if _profile_mentioned(row.get("name",""),sentence)]
                checks=[bool(re.search(r"двойно.{0,15}диплом|double.?degree|кос диплом",normalize_text(json.dumps(row.get("cooperation",{}),ensure_ascii=False))))for row in matched or partners]
                if not negated and not (all(checks)if matched else any(checks)):return False,"unsupported_cooperation_type"
            matched=[row for row in partners if _profile_mentioned(row.get("name",""),sentence)]
            conditional=r"возмож|обсужда|планир|предлага|possible|potential|discuss|propos|plan|opportunit|not.{0,20}guaranteed|мумкин|жоспар|талкыла"
            for subject in (r"лаборатор|laborator|зертхана",r"стажиров|internship|тагылым"):
                if not re.search(subject,norm):continue
                evidence=[normalize_text(json.dumps(row.get("cooperation",{}),ensure_ascii=False))for row in matched or partners]
                if not any(re.search(subject,text)for text in evidence):return False,"unsupported_cooperation_type"
                if not negated and any(re.search(subject,text)and re.search(conditional,text)for text in evidence)and not re.search(conditional,norm):return False,"missing_cooperation_qualification"
            candidates=PERSON_RE.findall(sentence)+re.findall(r"\b[A-Z]{2,}\b",sentence)+re.findall(r"(?i:\bwith|\bс)\s+([A-ZА-ЯӘҒҚҢӨҰҮҺІ][\w&-]+)",sentence)
            for candidate in candidates:
                if normalize_text(candidate)in {"official partners","partner universities","university partners","international cooperation","university","institute"}:continue
                if not _profile_name_matches(candidate,[*names,*institution_names]):return False,"unsupported_partner"
    return True,""


def money_mentions(text: str) -> set[tuple[str,str]]:
    pairs=set()
    for match in MONEY_RE.finditer(text):
        currency="USD" if re.match(r"USD|доллар",match["currency"],re.I) else "KZT"
        pairs.update((number,currency) for number in numeric_tokens(match["amount"]))
    return pairs


def money_tokens(text: str) -> set[str]:
    return {number for number,_ in money_mentions(text)}


def tariff_matches(record: dict, question: str, groups: set[str], housing: bool) -> bool:
    """Сумма не отделяется от программы, уровня обучения и категории жильца."""
    if record.get("verified") is not True or not web_url(record.get("sourceUrl")):
        return False
    amount=record.get("amount")
    if isinstance(amount,bool) or not isinstance(amount,(int,float)) or not Decimal(str(amount)).is_finite() or amount<=0:
        return False
    if not all(key in record for key in ("currency","year","period","scope")) or not record.get("scope"):
        return False
    if record.get("period") not in {"year","month","day","semester","credit","10_months"} or not re.fullmatch(r"[A-Z]{3}",str(record.get("currency",""))):
        return False
    raw_question=question
    question=normalize_text(question)
    scope=normalize_text(json.dumps(record.get("scope"),ensure_ascii=False))
    for pattern in (r"foundation|подготов|дайындык",r"бакалав|undergraduate|bachelor",r"магистр|master",r"докторан|doctoral|phd"):
        if re.search(pattern,question) and not re.search(pattern,scope):
            return False
    record_groups={str(value).upper() for value in record.get("bbGroups",[])}
    if not housing and groups and record_groups and not groups&record_groups:
        return False
    if housing:
        requested=re.search(r"(?:№\s*|\bno\.?\s*|\bhouse\s+)(\d+[аa]?)\b",raw_question,re.I)
        given=re.search(r"(?:№\s*|\bno\.?\s*|\bhouse\s+)(\d+[аa]?)\b",str(record.get("name","")),re.I)
        if requested and given and requested[1]!=given[1]:
            return False
    foreign=r"иностран|шетел|foreign|international student"
    domestic=r"граждан\w* рк|кр азамат|kazakhstan citizen|domestic|местн|жергиликти"
    if re.search(foreign,question) and not re.search(foreign,scope):
        return False
    if re.search(domestic,question) and not re.search(domestic,scope):
        return False
    return True


def numeric_tokens(text: str) -> set[str]:
    """Единая запись цены с пробелами, десятичной запятой или «млн»."""
    text=re.sub(r'''https?://[^\s"'<>\\{}\[\]()]+|[\w.+-]+@[\w.-]+''', " ", str(text))
    text=CODE_RE.sub(" ",text)
    # Разделитель диапазона не является знаком минуса и не сливает соседние годы.
    text=re.sub(r"(?<=\d)-(?=\d)",";",text)
    text=re.sub(r"(?m)^\s*\d+[.)]\s+","",text)
    text=re.sub(r"\[\d+\]","",text)
    values=set()
    for match in NUMBER_RE.finditer(text):
        raw=match.group().strip()
        multiplier=Decimal(1000000) if re.search(r"млн|миллион|million",raw,re.I) else Decimal(1000) if re.search(r"тыс|thousand",raw,re.I) else Decimal(1)
        raw=re.sub(r"[A-Za-zА-Яа-яӘәҒғҚқҢңӨөҰұҮүҺһІі.]+$","",raw).strip()
        raw=re.sub(r"[ \u00a0\u202f]","",raw)
        if multiplier==1 and re.fullmatch(r"[1-9]\d{0,2}(?:,\d{3})+",raw):
            raw=raw.replace(",","")
        elif raw.count(",")>1 and all(len(part)==3 for part in raw.split(",")[1:]):
            raw=raw.replace(",","")
        elif raw.count(".")>1 and all(len(part)==3 for part in raw.split(".")[1:]):
            raw=raw.replace(".","")
        else:
            raw=raw.replace(",",".")
        try:
            value=Decimal(raw)*multiplier
            if value.is_finite():
                values.add(format(value.normalize(),"f"))
        except InvalidOperation:
            continue
    return values


def chat_language(message: str, requested: str = "auto", previous: str = "ru") -> tuple[str,str]:
    lower=message.lower()
    if re.search(r"на английском|по английски|in english|ағылшынша|агылшынша",lower):
        return "en","en"
    if re.search(r"на казахском|по казахски|қазақша|казакша",lower):return "kk","kk"
    if re.search(r"на русском|по русски|орысша",lower):return "ru","ru"
    if requested in {"en","ru","kk","kz"}:
        language="kk" if requested=="kz" else requested
        return language,language
    # Одно казахское сокращение ҰБТ не меняет язык русского предложения.
    cleaned=re.sub(r"ұбт|убт|ент|unt"," ",lower)
    latin=re.findall(r"\b[a-z]{2,}\b",lower)
    cyrillic=re.findall(r"[а-яәғқңөұүһіё]{2,}",lower)
    english=sum(word in {"please","explain","how","what","is","the","can","help","study","career","english","write","hello","why"} for word in latin)
    if not latin and not cyrillic:
        return previous if previous in {"ru","kk","en"} else "ru",previous if previous in {"ru","kk","en"} else "ru"
    if not cyrillic and (english or len(latin)>=3):
        return "en","en"
    words=re.findall(r"[а-яәғқңөұүһіё]+",cleaned)
    ru=sum(bool(re.fullmatch(r"как|где|что|какой|какие|сколько|привет|помоги|объясни|подскажи|мне|меня|это|в|к|по|для|хочу|готовиться|подготовиться|учиться|расскажи",w))for w in words)
    kk=sum(bool(re.search(r"[әғқңөұүһі]",w)or re.fullmatch(r"мен|менде|канша|кайда|калай|дайындалу|болады|бар|салем|керек|жинадым",w))for w in words)
    primary="ru"if ru>kk else "kk"if kk else previous if previous in {"ru","kk"}else "ru"
    return primary,"mixed" if english>=2 and cyrillic else primary


@dataclass
class RetrievedContext:
    context: dict[str,Any]
    sources: list[dict[str,Any]]
    allowed_numbers: set[str]
    grounded_entities: set[str]
    site_question: bool
    staff_question: bool
    allowed_codes: set[str] = field(default_factory=set)
    money_numbers: set[str] = field(default_factory=set)
    enrollment_numbers: set[str] = field(default_factory=set)
    enrollment_records: list[dict] = field(default_factory=list)
    money_by_currency: set[tuple[str,str]] | None = None
    profile_question: bool = False
    profile_records: list[dict] = field(default_factory=list)


class RagService:
    def __init__(self, base_dir: Path):
        self.base_dir=Path(base_dir)
        self._cache: dict[str,tuple[tuple[int,int],Any]]={}

    def _json(self,path: Path) -> Any:
        if not path.exists():
            return {}
        stat=path.stat();stamp=stat.st_mtime_ns,stat.st_size
        previous=self._cache.get(str(path))
        if previous and previous[0]==stamp:
            return previous[1]
        try:
            data=json.loads(path.read_text(encoding="utf-8-sig"))
        except (OSError,ValueError):
            return {}
        self._cache[str(path)]=(stamp,data)
        return data

    def _faq(self) -> list[dict]:
        path=self.base_dir/"data"/"faq.csv"
        if not path.exists():
            return []
        stat=path.stat();stamp=stat.st_mtime_ns,stat.st_size
        previous=self._cache.get(str(path))
        if previous and previous[0]==stamp:
            return previous[1]
        with path.open(encoding="utf-8-sig",newline="") as handle:
            seen=set();rows=[]
            for row in csv.DictReader(handle):
                key=row.get("intent"),row.get("language")
                if key not in seen:
                    seen.add(key);rows.append(row)
        self._cache[str(path)]=(stamp,rows)
        return rows

    @staticmethod
    def is_site_question(message: str, deterministic: dict, mentions: list[dict]) -> bool:
        norm=normalize_text(message)
        if profile_request(message,mentions):return True
        explanation=re.search(r"как работает|объясни|explain|что такое|what is|how does|как выбрать|как стать|професси|career|study plan|план подгот|подготов|готовиться|домашн|homework|prepare|exam prep|дайындал|есеп шыгар|комектес|помоги.*(?:математ|физик|хими)|реши|переведи|translate|эссе|essay",norm)
        concrete=re.search(r"стоим|стоит|стоят|цен|tuition|\bfees?\b|\bcost\b|price|how much|акысы|багасы|общеж|жатак|dorm|адрес|ректор|преподав|staff|lecturer|enrollment|сколько студент",norm)
        if explanation and not concrete:
            return False
        direct=re.search(r"стоим|стоит|стоят|цен|оплат|tuition|\bfees?\b|\bcost\b|price|how much|акысы|багасы|общеж|жатак|dorm|адрес|мекенжай|контакт|телефон|ректор|rector|преподав|оқытуш|окытуш|lecturer|professor|enrollment|контингент|сколько студент|проходн|грант|\bgrants?\b|срок.*прием|дедлайн|deadline|факультет|campus",norm)
        if direct or STAFF_RE.search(message) or deterministic.get("grant_prediction") or deterministic.get("missing_slot"):
            return True
        general=re.search(r"объясни|explain|что такое|как работает|реши|эссе|essay|переведи|translate|study plan|план подгот|подготовиться|карьер|career|мотивац|резюме|тайм менедж",norm)
        if general:
            return False
        return bool(mentions or re.search(r"университет|university|жоо|вуз|кампус|campus|библиот|китапхан|столов|асхана|поступ|admission",norm))

    def retrieve(self,message: str,university_id: str | None,city_id: str | None,deterministic: dict,lang: str="ru",catalog: CatalogService | None=None) -> RetrievedContext:
        catalog=catalog or CatalogService(self.base_dir)
        data=catalog.export()
        mentions=catalog.find_universities(message)
        site=self.is_site_question(message,deterministic,mentions)
        staff=bool(STAFF_RE.search(message))
        profile_question=profile_request(message,mentions)
        profile_wanted=profile_topics(message)if profile_question else set()
        if not site:
            return RetrievedContext({},[],set(),set(),False,False)
        selected=university_id or "aiu"
        ids={selected}
        compare=deterministic.get("intent") in {"compare_universities","cheaper_universities","city_universities","dormitory_search"} or len(mentions)>1
        if compare:
            ids.update(row["id"] for row in mentions)
            ids.update(deterministic.get("catalog_universities",[]))
        institutions=[row for row in data.get("universities",[]) if row.get("id") in ids]
        sources=[];chunks=[];entities=set();money=set();money_pairs=set();enrollment=set();enrollment_records=[]
        topic=normalize_text(message)
        tuition=bool(re.search(r"стоим|стоит|стоят|цен|оплат|tuition|\bfees?\b|\bcost\b|price|how much|акысы|багасы",topic)) or deterministic.get("intent")=="tuition_fees"
        housing=bool(re.search(r"общеж|общаг|жатак|dorm|housing|accommodation",topic))
        study_fees=tuition and (not housing or bool(re.search(r"обуч|tuition|оку акы|бакалав|foundation",topic)))
        grants=bool(re.search(r"грант|grant|балл|балдар|ұбт|убт",topic)) or bool(deterministic.get("grant_prediction"))
        def source(url,verified=False,year=None):
            url=web_url(url)
            if url:
                row={"url":url,"verified":verified is True,"year":year}
                if row not in sources:
                    sources.append(row)
        def add(uid,kind,text,url="",verified=False,year=None,**extra):
            if not text:
                return
            chunks.append({"university_id":uid,"kind":kind,"text":str(text),"source_url":web_url(url),"verified":verified is True,"year":year,**extra})
            source(url,verified,year)
        for university in institutions if site else []:
            uid=university["id"];website=university.get("website","")
            names=university.get("name",{})
            entities.update(str(name).casefold() for name in [university.get("shortName",""),*names.values(),*university.get("aliases",[])] if name)
            add(uid,"profile",json.dumps({"name":localized(names,lang),"description":localized(university.get("description"),lang),"website":website,"address":localized(university.get("address"),lang),"contacts":university.get("contacts"),"location_note":localized(university.get("locationNote"),lang)},ensure_ascii=False),website)
            matched=catalog._programs(university,message)
            short_followup=bool(re.fullmatch(r"(?:(?:а|ал|and) )?(?:сколько(?: это)? стоит|сколько|стоимость|канша|багасы|оку акысы(?: канша)?|how much|what does it cost|the price|tuition fee)",topic))
            contextual=short_followup or bool(deterministic.get("grant_prediction")) or bool(deterministic.get("missing_slot"))
            if not matched and contextual and deterministic.get("slots",{}).get("specialty"):
                matched=catalog._programs(university,deterministic["slots"]["specialty"])
            if tuition or grants:
                for program in matched[:5]:
                    child=program.get("tuition" if tuition else "grant",{})
                    add(uid,"tuition" if tuition else "grant",json.dumps({"code":program.get("code"),"bb_group":program.get("bbGroup"),"name":program.get("name"),"facts":child,"conditions":university.get("verification",{}).get("notes")},ensure_ascii=False),child.get("sourceUrl") or website,child.get("verified"),child.get("year"))
                    if tuition and child.get("amount") is not None:
                        money.update(numeric_tokens(str(child["amount"])))
                if not matched:
                    add(uid,"programme_choices",json.dumps([{"code":row.get("code"),"name":row.get("name")} for row in university.get("programs",[])[:5]],ensure_ascii=False),website)
            if re.search(r"общеж|общаг|жатак|dorm",topic):
                for dorm in university.get("dormitories",[])[:5]:
                    add(uid,"dormitory",json.dumps(dorm,ensure_ascii=False),dorm.get("sourceUrl") or website)
                    if dorm.get("price",{}).get("amount") is not None:
                        money.update(numeric_tokens(str(dorm["price"]["amount"])))
            if re.search(r"клуб|club|уйирме",topic):
                for club in university.get("clubs",[])[:12]:
                    add(uid,"club",localized(club.get("name"),lang),club.get("sourceUrl") or website)
            if re.search(r"факульт|faculty|программ|programme|маман|багдарлам",topic) and not (tuition or grants):
                add(uid,"programmes",json.dumps({"faculties":university.get("faculties",[]),"programmes":[{"code":p.get("code"),"bb_group":p.get("bbGroup"),"name":p.get("name")} for p in university.get("programs",[])[:12]]},ensure_ascii=False),website)
            for faq in university.get("faq",[]):
                question=localized(faq.get("question"),lang)
                if faq.get("intent")==deterministic.get("intent") or len(set(normalize_text(question).split())&set(topic.split()))>=3:
                    add(uid,"faq",localized(faq.get("answer"),lang),faq.get("sourceUrl") or website)
        # AIU FAQ не попадает в контекст другого университета.
        if site and selected=="aiu":
            for row in self._faq():
                if row.get("language")!=("kk" if lang=="kk" else "ru"):
                    continue
                if row.get("intent")==deterministic.get("intent"):
                    add("aiu","faq",row.get("answer",""),row.get("source_url"),row.get("verified")=="true",row.get("year") or None)
        seen_details=set()
        # Profiles are optional in old local projects and test fixtures.
        if profile_question:
            for path in sorted((self.base_dir/"data").glob("university_profiles*.json")):
                document=self._json(path)
                for profile in document.get("universities",[])if isinstance(document,dict)else[]:
                    uid=profile.get("id")
                    if uid not in ids:continue
                    institution=next((u for u in institutions if u["id"]==uid),{})
                    website=institution.get("website","")
                    identity={"kind":"profile_identity","university_name":" ".join([localized(institution.get("name"),lang),institution.get("shortName", ""),*institution.get("aliases",[])])}
                    for field_name in ("foundedYear","founder","namedAfter"):
                        value=profile.get(field_name)
                        evidence=profile.get("fieldSources",{}).get(field_name)
                        valid=bool(isinstance(evidence,dict)and evidence.get("verified")is True and web_url(evidence.get("sourceUrl")))
                        record={"kind":"profile_field","field":field_name,"value":value if valid else None}
                        if valid and value is not None:
                            add(uid,"profile_field",json.dumps(record,ensure_ascii=False),evidence["sourceUrl"],True,profile.get("foundedYear")if field_name=="foundedYear"else None,profile_record=record,profile_identity=identity)
                        else:
                            notes=[localized(row.get("note"),lang)for row in profile.get("missing",[])if row.get("field")==field_name]
                            add(uid,"profile_missing",json.dumps({**record,"missing":notes or ["No verified value in the local profile."]},ensure_ascii=False),website,False,profile_record=record,profile_identity=identity)
                    if "partners"in profile_wanted:
                        for partner in profile.get("partners",[]):
                            if partner.get("verified")is not True or not web_url(partner.get("sourceUrl")):continue
                            record={"kind":"profile_partner","name":partner.get("name"),"type":partner.get("type"),"cooperation":partner.get("cooperation")}
                            add(uid,"profile_partner",json.dumps(record,ensure_ascii=False),partner["sourceUrl"],True,profile_record=record,profile_identity=identity)
                        if not profile.get("partners"):
                            add(uid,"profile_missing",json.dumps({"field":"partners","value":None,"missing":[localized(row.get("note"),lang)for row in profile.get("missing",[])if row.get("field")=="partners"]},ensure_ascii=False),website)
                    if profile_wanted-{"partners"}:
                        for event in profile.get("history",[]):
                            if event.get("verified")is not True or not web_url(event.get("sourceUrl")):continue
                            record={"kind":"profile_history","year":event.get("year"),"title":event.get("title"),"text":event.get("text")}
                            add(uid,"profile_history",json.dumps(record,ensure_ascii=False),event["sourceUrl"],True,event.get("year"),profile_record=record,profile_identity=identity)
                    overview=localized(profile.get("overview"),lang)
                    if overview:add(uid,"profile_overview",overview,website)
        for path in sorted((self.base_dir/"data").glob("university_details*.json")):
            detail=self._json(path)
            for university in detail.get("universities",[]) if isinstance(detail,dict) else []:
                uid=university.get("universityId")
                if uid not in ids or not site:
                    continue
                selected_university=next((row for row in institutions if row["id"]==uid),{})
                matched_programmes=catalog._programs(selected_university,message)
                groups={str(row.get("bbGroup","")).upper() for row in matched_programmes if row.get("bbGroup")}
                groups.update(code.upper() for code in CODE_RE.findall(message) if re.fullmatch(r"BM?\d{3}",code,re.I))
                for field_name,kind,wanted in [("tuitionRecords","tuition_record",study_fees),("housingRecords","housing_record",housing)]:
                    if not wanted:
                        continue
                    for record in university.get(field_name,[]):
                        if isinstance(record,dict) and tariff_matches(record,message,groups,kind=="housing_record"):
                            add(uid,kind,json.dumps(record,ensure_ascii=False,separators=(",",":")),record["sourceUrl"],True,record["year"])
                for section in university.get("sections",[]):
                    key=(uid,section.get("id"),section.get("sourceUrl"))
                    if key in seen_details:
                        continue
                    seen_details.add(key)
                    text=localized(section.get("text"),lang)
                    words=set(normalize_text(localized(section.get("title"),lang)+" "+text).split())
                    query_words={word for word in topic.split() if len(word)>=4 and word not in {"сколько","какие","какой","расскажи","please","about","university","университет"}}
                    relevant=bool(words&query_words) or any(left[:5]==right[:5] for left in query_words for right in words if len(right)>=5) or (staff and re.search(r"staff|faculty|преподав|оқытуш|окытуш",str(section.get("id"))+text,re.I))
                    if relevant:
                        # Пробелы в базе и конфликтующие даты не становятся доказательством цены.
                        price_section=not re.search(r"missing|gap|conflict|unknown|unverified|нет данных|не подтвержд|расталма",str(section.get("id",""))+" "+localized(section.get("title"),lang),re.I)
                        add(uid,"detail",text,section.get("sourceUrl"),section.get("verified"),section.get("sourceDate"),price_evidence=price_section)
                if staff:
                    for person in university.get("staff",[])[:12]:
                        name=person.get("name","")
                        if not name or not web_url(person.get("sourceUrl") or person.get("profileUrl")):
                            continue
                        entities.add(name.casefold())
                        add(uid,"staff",json.dumps({"name":name,"role":person.get("role"),"department":person.get("department"),"profile_url":person.get("profileUrl")},ensure_ascii=False),person.get("sourceUrl") or person.get("profileUrl"),True)
                if re.search(r"сколько студент|контингент|enrollment|population|студент саны|канша студент",topic):
                    for stat in university.get("statistics",[]):
                        add(uid,"statistic",json.dumps(stat,ensure_ascii=False),stat.get("sourceUrl"),True,stat.get("year"))
                        if stat.get("metric")=="enrollment":
                            enrollment.update(numeric_tokens(str(stat.get("value",""))))
                            enrollment_records.append(stat)
                if (staff or re.search(r"сколько студент|enrollment|population|студент саны|канша студент",topic)) and university.get("missing"):
                    website=next((row.get("website","") for row in institutions if row["id"]==uid),"")
                    add(uid,"missing_information",json.dumps(university["missing"],ensure_ascii=False),website)
                for resource in university.get("resources",[]):
                    kind=resource.get("kind","")
                    if (staff and kind=="staff") or (tuition and kind=="fees") or (re.search(r"поступ|admission|кабыл",topic) and kind=="admissions"):
                        add(uid,"resource",localized(resource.get("title"),lang),resource.get("url"),True)
        trusted=deterministic.get("university_id")==selected or (selected=="aiu" and not deterministic.get("university_id"))
        safe_result={key:deterministic[key] for key in ["intent","missing_slot","slots","grant_prediction","data_available","university_id","city_id"] if key in deterministic} if trusted else {"university_id":selected}
        if site and trusted:
            for row in deterministic.get("sources",[]):
                source(row.get("url"),row.get("verified"),row.get("year"))
            money.update(money_tokens(deterministic.get("answer","")))
            money_pairs.update(money_mentions(deterministic.get("answer","")))
        grant=safe_result.get("grant_prediction") or {}
        derived={}
        if grant:
            for key in ["probability","forecast_threshold","last_year_threshold","margin","score"]:
                value=grant.get(key)
                if isinstance(value,(int,float)) and not isinstance(value,bool):
                    derived[key]=value
                    derived[key+"_rounded"]=round(value,1)
            probability=grant.get("probability")
            if isinstance(probability,(int,float)):
                derived.update({"probability_percent":round(probability*100),"probability_percent_1dp":round(probability*100,1)})
            for index,value in enumerate(grant.get("interval") or []):
                derived[f"interval_{index}"]=value
                derived[f"interval_{index}_rounded"]=round(value,1)
        # Лучшие релевантные факты укладываются в 8k без отрезания JSON посередине.
        terms={w for w in topic.split()if len(w)>3}
        def rank(row):
            text=normalize_text(row["text"])
            profile_rank=0
            if profile_question:
                profile_rank={"profile_field":55,"profile_missing":50,"profile_partner":65,"profile_history":45,"profile_overview":20}.get(row["kind"],0)
                record=row.get("profile_record",{})
                if record.get("field")in profile_wanted:profile_rank+=30
            return profile_rank+sum(3 if word in text else 0 for word in terms)+(25 if staff and row["kind"]=="staff"else 0)+(20 if row["kind"]in {"statistic","tuition_record","housing_record"}else 0)+(15 if row["kind"]in {"tuition","grant"}else 0)+(8 if row["kind"]=="profile"else 0)
        chunks.sort(key=rank,reverse=True)
        # Повторение большой прогнозной структуры не нужно: оставляем исходные расчётные поля.
        if safe_result.get("grant_prediction"):
            prediction=safe_result["grant_prediction"]
            safe_result["grant_prediction"]={k:prediction[k]for k in ["probability","score","bb_group","quota","last_year","last_year_threshold","forecast_threshold","interval","grants_count","warnings","limited_data"]if k in prediction}
        context={"selected_university_id":selected,"selected_city_id":city_id,"site_question":site,"dialog_state":safe_result,"derived_grant":derived,"facts":[],"sources":[]}
        used_sources=[]
        for row in chunks:
            # Запись тарифа включается целиком либо не включается: условия нельзя обрезать.
            row={**row,"text":row["text"] if row["kind"] in {"tuition_record","housing_record","profile_field","profile_history","profile_partner"} else row["text"][:2400]}
            candidate_sources=used_sources[:]
            for source_row in sources:
                if source_row["url"]==row.get("source_url")and source_row not in candidate_sources:candidate_sources.append(source_row)
            candidate={**context,"facts":context["facts"]+[row],"sources":candidate_sources}
            if len(json.dumps(candidate,ensure_ascii=False,separators=(",",":")))<=8000:
                context=candidate;used_sources=candidate_sources
        sources=used_sources
        for row in context["facts"]:
            if row["kind"] in {"tuition","dormitory"}:
                try:
                    facts=json.loads(row["text"])
                except json.JSONDecodeError:
                    facts={}
                price=facts.get("facts" if row["kind"]=="tuition" else "price",{})
                if price.get("amount") is not None and price.get("currency"):
                    money_pairs.update((number,str(price["currency"]).upper()) for number in numeric_tokens(str(price["amount"])))
            if row["verified"] is not True or not row.get("source_url"):
                continue
            if row["kind"]=="detail" and row.get("price_evidence"):
                money.update(money_tokens(row["text"]))
                money_pairs.update(money_mentions(row["text"]))
            elif row["kind"] in {"tuition_record","housing_record"}:
                record=json.loads(row["text"])
                money.update(numeric_tokens(str(record["amount"])))
                money_pairs.update((number,record["currency"]) for number in numeric_tokens(str(record["amount"])))
                for field_name in ("deposit","monthlyInstalment"):
                    child=record.get(field_name)
                    if isinstance(child,dict) and isinstance(child.get("amount"),(int,float)) and not isinstance(child["amount"],bool):
                        money.update(numeric_tokens(str(child["amount"])))
                        if child.get("currency"):
                            money_pairs.update((number,str(child["currency"]).upper()) for number in numeric_tokens(str(child["amount"])))
        serialized=json.dumps(context,ensure_ascii=False,separators=(",",":"))
        for value in PERSON_RE.findall(serialized):
            entities.add(value.casefold())
        codes={code.upper() for code in CODE_RE.findall(serialized)}
        profile_records=[]
        for row in context["facts"]:
            if row.get("profile_record"):profile_records.append(row["profile_record"])
            if row.get("profile_identity")and row["profile_identity"]not in profile_records:profile_records.append(row["profile_identity"])
        return RetrievedContext(context,sources,numeric_tokens(serialized),entities,site,staff,codes,money,enrollment,enrollment_records,money_pairs,profile_question,profile_records)


def validate_grounding(answer: str, retrieved: RetrievedContext) -> tuple[bool,str]:
    if not retrieved.site_question:
        return True,""
    included_entities=[name for row in retrieved.context.get("facts",[])if isinstance(row,dict)for name in PERSON_RE.findall(row.get("text",""))]
    profile_entities=[name for row in retrieved.profile_records for name in [*PERSON_RE.findall(json.dumps(row,ensure_ascii=False)),*([row.get("university_name","")]if row.get("kind")=="profile_identity"else[])]]
    if retrieved.profile_question:
        valid,reason=validate_profile_claims(answer,retrieved.profile_records,True,included_entities)
        if not valid:return valid,reason
    if not numeric_tokens(answer)<=retrieved.allowed_numbers:
        return False,"unsupported_numbers"
    if not {code.upper() for code in CODE_RE.findall(answer)}<=retrieved.allowed_codes:
        return False,"unsupported_programme"
    allowed_urls={row["url"].rstrip("/") for row in retrieved.sources}
    for url in re.findall(r"https?://[^\s)\]<>]+",answer):
        if url.rstrip("/.,;") not in allowed_urls:
            return False,"unsupported_source"
    if not money_tokens(answer)<=retrieved.money_numbers:
        return False,"unsupported_price"
    if retrieved.money_by_currency is not None and not money_mentions(answer)<=retrieved.money_by_currency:
        return False,"unsupported_price_currency"
    for count in re.findall(r"\d[\d \u00a0\u202f.,]*\s*(?:студентов\b|студента\b|студент\b|students\b)",answer,re.I):
        used=numeric_tokens(count)
        if not used<=retrieved.enrollment_numbers:
            return False,"unsupported_enrollment"
        for record in retrieved.enrollment_records:
            if numeric_tokens(str(record.get("value","")))&used:
                if record.get("year") and str(record["year"]) not in numeric_tokens(answer):
                    return False,"missing_enrollment_year"
                scope=normalize_text(json.dumps(record.get("scope",{}),ensure_ascii=False))
                normalized_answer=normalize_text(answer)
                for source_pattern,answer_pattern in [(r"кафедр|department|факультет|faculty",r"кафедр|department|факультет|faculty"),(r"первокурс|first.year|биринши курс",r"первокурс|первого курса|first.year|биринши курс|1 курс"),(r"шамамен|approx|около|приблиз",r"шамамен|approx|около|приблиз|about")]:
                    if re.search(source_pattern,scope) and not re.search(answer_pattern,normalized_answer):
                        return False,"missing_enrollment_scope"
    if retrieved.staff_question or retrieved.profile_question or STAFF_RE.search(answer):
        candidates=_person_attributions(answer,retrieved.staff_question and not retrieved.profile_question)
        # Keep each person's source name intact; do not combine tokens from different staff.
        known_entities=[*profile_entities,*included_entities]
        if not retrieved.context.get("facts"):known_entities.extend(retrieved.grounded_entities)
        for candidate in candidates:
            if not _profile_name_matches(candidate,known_entities):
                return False,"unsupported_staff"
    grant=retrieved.context.get("dialog_state",{}).get("grant_prediction") or {}
    if grant.get("probability") is not None and not re.search(r"не гарант|не гарантия|not.{0,20}guarante|no guarantee|кепілдік.{0,15}емес|кепилдик",answer,re.I):
        return False,"missing_grant_limitation"
    if re.search(r"вы точно поступите|ты точно поступишь|you will definitely (?:get|be admitted)|грант гарантирован|грантқа міндетті түрде түсесіз",answer,re.I):
        return False,"admission_guarantee"
    return True,""
