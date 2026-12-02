"""Дополняет FAQ вариантами композиции и новым интентом, не меняя факты AIU."""
from __future__ import annotations
import csv
import json
from pathlib import Path

from app.preprocess import normalize_text
from app.responder import FALLBACKS, make_variants

ROOT = Path(__file__).resolve().parents[1]
RU = [
"Оцени вероятность гранта по моему баллу", "Хочу прогноз поступления на грант", "Посчитай мои шансы на грант AIU",
"У меня 102 балла, хватит на психологию?", "Набрал 95 баллов, каковы мои шансы получить грант?", "Спрогнозируй грант на менеджмент",
"Какая вероятность получить образовательный грант с моим результатом", "Хочу узнать шанс поступления с 110 баллами",
"Дай статистический прогноз гранта для меня", "Мне нужен калькулятор шансов на грант", "Мой балл 90, оцени вероятность гранта",
"С результатом 100 баллов есть шанс гранта в AIU", "Проверь мои шансы на бюджет по баллам", "Предскажи мой результат конкурса грантов",
"Хватит ли мне 105 баллов для гранта по IT", "Оцени риск не получить грант с моими баллами", "Могу ли я рассчитывать на грант с 98 баллами",
"Какой прогноз гранта лично для меня", "Нужна оценка вероятности гранта по ҰБТ", "Посчитать вероятность гранта по ЕНТ и специальности",
"Мои шансы по сельской квоте с 87 баллами", "Прогноз гранта: мой результат 115", "Оцени поступление на грант с 75 баллами",
"Хочу вероятностный прогноз конкурса по своему баллу", "Каковы мои шансы на грант при результате 120", "Мой ЕНТ 94, оцени грант",
"Посчитай вероятность пройти на грант с 108", "Набрала 92 и хочу прогноз гранта на финансы",
]
KK = [
"Грантқа түсу ықтималдығын бағалаңыз", "Мен 95 жинадым, грантқа түсе аламын ба?", "Грант алу мүмкіндігімді есептеңіз",
"ҰБТ балым бойынша грант болжамын беріңіз", "Менде 102 балл, психологияға грант жетеді ме?", "Менің грантқа түсу мүмкіндігім қандай",
"Грантқа өту ықтималдығымды есептеп көріңіз", "Маған грант конкурсының статистикалық болжамы керек", "Менеджмент грантына түсу мүмкіндігімді бағалаңыз",
"100 балмен грантқа түсу мүмкін бе", "ҰБТ-дан 90 алдым, грантқа мүмкіндік бар ма", "Менің нәтижеме қарай грант болжамын жасаңыз",
"Грант мүмкіндігін есептейтін құрал керек", "Жеке балым бойынша грант мүмкіндігін білгім келеді", "110 балл жинадым, грантқа қанша мүмкіндік бар",
"Ауыл квотасымен менің грант мүмкіндігім қандай", "Менің грант алу ықтималдығымды көрсетіңіз", "Өз балыммен AIU грантына өте аламын ба",
"Грантқа түсуге жеке болжам керек", "Қаржы мамандығына грант мүмкіндігімді есептеңіз", "95 балыммен грант нәтижесін болжаңыз",
"Менің балым 105, грант ықтималдығы қандай", "Грантқа өту мүмкіндігімді балыммен салыстырыңыз", "ҰБТ нәтижем 99, грант болжамын білгім келеді",
"Маған грантқа түсу мүмкіндігінің есебі қажет", "Психология грантына өту ықтималдығын бағалап беріңіз", "Жинаған 112 балыммен грантқа шансим бар ма",
"IT грантына жеке мүмкіндігімді болжаңыз",
]
HELD = [
{"intent":"grant_prediction","language":"ru","question":"Оцените лично мои перспективы получить грант при результате ЕНТ"},
{"intent":"grant_prediction","language":"ru","question":"Хотелось бы увидеть прогноз грантового конкурса для моих 103 баллов"},
{"intent":"grant_prediction","language":"ru","question":"Есть ли статистический шанс гранта на психологию с результатом 97"},
{"intent":"grant_prediction","language":"kk","question":"ҰБТ нәтижеме сүйеніп грант ұту ықтималдығымды айтып беріңізші"},
{"intent":"grant_prediction","language":"kk","question":"Өзім жинаған 101 балмен грантқа мүмкіндік болжамы қажет"},
{"intent":"grant_prediction","language":"kk","question":"Грант конкурсына қатыссам менің жеке мүмкіндігім қанша болады"},
]
CLUB_SUPPORT = {
"ru":["Университетское психологическое сообщество студентов AIU", "Объединение студентов для практики психологии", "Психологическая студенческая организация в AIU", "В каком сообществе студенты обсуждают психологию", "Хочу найти университетское объединение по психологии", "Студенческая психологическая группа для обсуждения кейсов", "Есть сообщество психологов среди студентов AIU", "Психологический кружок в университете"],
"kk":["AIU студенттерінің психологиялық қауымдастығы", "Психология тәжірибесімен айналысатын студенттер бірлестігі", "Университеттегі психология студенттер ұйымы", "Студенттер психологияны қай қауымдастықта талқылайды", "Психологиялық студенттік бірлестікке қосылғым келеді", "Кейс талқылайтын психология үйірмесі бар ма", "AIU психолог студенттер қауымдастығы", "Университеттің психологиялық үйірмесін іздеп жүрмін"],
}


def main():
    path = ROOT / "data" / "faq.csv"
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        fields = list(reader.fieldnames or [])
        rows = list(reader)
    if "answer_variants" not in fields:
        fields.append("answer_variants")
    answers = {
        "ru":"Для статистического прогноза нужны ваш балл ҰБТ, выбранная группа программ и категория конкурса. Оценка опирается на открытые исторические пороги и неопределённость модели; она не гарантирует грант. Можно продолжить здесь или открыть /grant-predictor.",
        "kk":"Статистикалық болжам үшін ҰБТ балыңыз, таңдаған бағдарлама тобы және конкурс санаты қажет. Бағалау ашық тарихи өту балдарына және модельдің белгісіздігіне сүйенеді; грантқа кепілдік бермейді. Осында жалғастырыңыз немесе /grant-predictor бетін ашыңыз.",
    }
    indexed = {normalize_text(row["question"]): row for row in rows}
    for language, questions in [("ru", RU), ("kk", KK)]:
        for question in questions:
            key = normalize_text(question)
            if key in indexed:
                continue
            row = {"intent":"grant_prediction","language":language,"question":question,"answer":answers[language],
                   "source_url":"https://univision.kz/kk/univ/120-astana-halykaralyk-universiteti/ball","verified":"false","year":""}
            rows.append(row)
            indexed[key] = row
    for language, questions in CLUB_SUPPORT.items():
        template = next(row for row in rows if row["intent"]=="club_psychology" and row["language"]==language)
        for question in questions:
            key = normalize_text(question)
            if key not in indexed:
                row = {**template,"question":question}
                rows.append(row)
                indexed[key] = row
    for row in rows:
        row["answer_variants"] = json.dumps(make_variants(row["answer"], row["language"], row["intent"]), ensure_ascii=False)
    temp = path.with_suffix(".responses.tmp")
    with temp.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fields)
        writer.writeheader()
        writer.writerows(rows)
    temp.replace(path)
    template_path = ROOT / "data" / "response_templates.csv"
    with template_path.open("w",encoding="utf-8-sig",newline="") as handle:
        writer = csv.DictWriter(handle,["intent","language","answer_variants"])
        writer.writeheader()
        for language, values in FALLBACKS.items():
            writer.writerow({"intent":"fallback","language":language,"answer_variants":json.dumps(values,ensure_ascii=False)})
        for language, prompts in {"ru":["Какой у вас балл ҰБТ?","На какую специальность или группу программ рассчитать прогноз?","Какую категорию конкурса учитывать: общий конкурс или сельскую квоту?"],"kk":["ҰБТ балыңыз қанша?","Қай мамандық немесе бағдарлама тобы бойынша болжам жасайын?","Қай конкурс санатын ескерейін: жалпы конкурс па, әлде ауыл квотасы ма?"]}.items():
            for slot,prompt in zip(["score","bb_group","quota"],prompts):
                writer.writerow({"intent":"slot_"+slot,"language":language,"answer_variants":json.dumps(make_variants(prompt,language),ensure_ascii=False)})
    test_path = ROOT / "reports" / "intent_test_cases.json"
    cases = json.loads(test_path.read_text(encoding="utf-8"))
    existing = {normalize_text(case["question"]) for case in cases}
    cases.extend(case for case in HELD if normalize_text(case["question"]) not in existing)
    migrations = []
    for case in cases:
        if case["question"] in {"Хватит 89 баллов для гранта по психологии", "Менің 89 балым психология грантына жете ме"}:
            if case["intent"] != "grant_prediction":
                migrations.append({"question":case["question"],"previous_intent":case["intent"],"new_intent":"grant_prediction","reason":"Новая функция: личный балл и вопрос о шансе заполняют слоты статистического прогноза; исторические проходные баллы остаются отдельным интентом."})
            case["intent"] = "grant_prediction"
    historical = [
        {"intent":"grants_passing_scores","language":"ru","question":"Какой проходной балл был по B041 в общем конкурсе 2025"},
        {"intent":"grants_passing_scores","language":"kk","question":"B041 тобының 2025 жылғы жалпы конкурстағы өту балы қандай болған"},
    ]
    cases.extend(case for case in historical if normalize_text(case["question"]) not in existing)
    assert not ({normalize_text(case["question"]) for case in HELD} & set(indexed)), "Фразы проверки попали в обучение"
    test_path.write_text(json.dumps(cases,ensure_ascii=False,indent=2),encoding="utf-8")
    if migrations:
        (ROOT/"reports"/"intent_test_changes.json").write_text(json.dumps(migrations,ensure_ascii=False,indent=2),encoding="utf-8")
    print(f"FAQ rows={len(rows)}, intents={len({row['intent'] for row in rows})}, variants=6, grant_prediction=28 per language")


if __name__ == "__main__":
    main()
