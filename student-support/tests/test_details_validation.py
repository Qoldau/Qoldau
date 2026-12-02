"""Schema failures must stop a release instead of silently losing source qualifiers."""
import copy

import pytest

from tools.validate_details import validate_details


def details():
    local = {"ru": "Текст", "kk": "Мәтін", "en": "Text"}
    return {"updatedAt": "2026-12-01", "universities": [{
        "universityId": "test-uni",
        "sections": [{"id": "housing", "title": local.copy(), "text": local.copy(),
                      "sourceUrl": "https://university.example/housing", "sourceTitle": "Housing",
                      "sourceDate": None, "checkedAt": "2026-12-01", "verified": True}],
        "staff": [{"name": "Public Name", "role": local.copy(), "department": local.copy(),
                   "profileUrl": "https://university.example/staff", "sourceUrl": "https://university.example/staff",
                   "checkedAt": "2026-12-01"}],
        "statistics": [],
        "resources": [{"title": local.copy(), "url": "https://university.example/housing", "kind": "dormitory"}],
        "missing": ["No dated total available"],
    }]}


def check(document):
    return validate_details([("fixture.json", document)], {"test-uni"})


def test_empty_statistics_and_unknown_publication_date_are_valid():
    assert check(details()) == []


def tariff():
    return {"amount": 15000, "currency": "USD", "period": "year", "year": 2026,
            "academicYear": "2026-2027", "scope": {"ru": "Обычный приём, бакалавриат", "kk": "Қалыпты қабылдау, бакалавриат", "en": "Regular admission, bachelor"},
            "sourceUrl": "https://university.example/fees", "checkedAt": "2026-12-01", "verified": True}


def test_scoped_usd_tariff_and_separate_refundable_deposit_are_preserved():
    document = details()
    value = tariff()
    value["deposit"] = {"amount": 45000, "currency": "KZT", "refundable": True}
    document["universities"][0]["tuitionRecords"] = [value]
    assert check(document) == []


@pytest.mark.parametrize("mutation", [
    lambda r: r.update(amount=True), lambda r: r.update(amount=-1), lambda r: r.update(amount=float("inf")),
    lambda r: r.update(currency=""), lambda r: r.update(period=""), lambda r: r.update(year=2027),
    lambda r: r["scope"].pop("kk"), lambda r: r.update(sourceUrl="https://person:secret@example.org"),
    lambda r: r.update(checkedAt="2026-02-30"), lambda r: r.update(verified="yes"),
    lambda r: r.update(academicYear="2026/27"), lambda r: r.update(deposit={"amount": "45000", "currency": "KZT"}),
])
def test_tariff_requires_amount_currency_period_year_scope_and_source(mutation):
    document = details()
    record = tariff()
    mutation(record)
    document["universities"][0]["housingRecords"] = [record]
    assert check(document)


def test_duplicate_scoped_tariff_is_rejected():
    document = details()
    document["universities"][0]["tuitionRecords"] = [tariff(), tariff()]
    assert any("повтор записи" in error for error in check(document))


def test_localized_missing_information_is_supported_without_losing_kazakh():
    document = details()
    document["universities"][0]["missing"] = [{"ru": "Тариф не найден", "kk": "Тариф табылмады", "en": "Tariff not found"}]
    assert check(document) == []
    document["universities"][0]["missing"][0].pop("kk")
    assert any(".missing[0].kk" in error for error in check(document))


@pytest.mark.parametrize("mutation,fragment", [
    (lambda u: u.update(universityId="not-in-catalog"), "отсутствует в каталоге"),
    (lambda u: u["sections"][0]["text"].pop("kk"), ".text.kk"),
    (lambda u: u["sections"][0].update(checkedAt="2026-02-30"), "календарная дата"),
    (lambda u: u["sections"][0].update(sourceDate="2026-12-02"), "позже даты"),
    (lambda u: u["sections"][0].update(sourceUrl="ftp://university.example/file"), "HTTP(S)"),
    (lambda u: u["sections"][0].update(sourceUrl="https://user:secret@university.example"), "без учётных данных"),
    (lambda u: u["sections"].append(copy.deepcopy(u["sections"][0])), "повтор записи"),
    (lambda u: u["staff"].append(copy.deepcopy(u["staff"][0])), "повтор записи"),
    (lambda u: u["staff"][0]["role"].update(en="  "), ".role.en"),
    (lambda u: u["resources"].append(copy.deepcopy(u["resources"][0])), "повтор записи"),
    (lambda u: u["resources"][0].update(kind="invented"), "неизвестный тип"),
    (lambda u: u.update(missing=[""]), ".missing[0]"),
])
def test_invalid_records_are_rejected(mutation, fragment):
    document = details()
    mutation(document["universities"][0])
    assert any(fragment in error for error in check(document))


@pytest.mark.parametrize("value,year", [(True, 2025), (1.5, 2025), (-1, 2025), (100, True), (100, 2027)])
def test_statistics_require_an_observed_integer_count_and_year(value, year):
    document = details()
    document["universities"][0]["statistics"] = [{
        "metric": "enrollment", "value": value, "year": year,
        "scope": {"ru": "Бакалавриат 2025", "kk": "Бакалавриат 2025", "en": "Bachelor 2025"},
        "sourceUrl": "https://university.example/report", "checkedAt": "2026-12-01",
    }]
    assert check(document)


def test_duplicates_across_files_and_incomplete_catalog_coverage_are_rejected():
    document = details()
    errors = validate_details([("north.json", document), ("south.json", copy.deepcopy(document))], {"test-uni", "another-uni"})
    assert any("повтор universityId" in error for error in errors)
    assert any("another-uni" in error and "отсутствует дополнение" in error for error in errors)
    assert validate_details([("fragment.json", document)], {"test-uni", "another-uni"}, partial=True) == []


def test_malformed_root_and_array_values_return_errors_without_crashing():
    assert validate_details([("bad.json", [])], set())
    document = details()
    document["universities"][0]["sections"] = [None]
    document["universities"][0]["resources"][0]["kind"] = ["invalid"]
    assert check(document)
