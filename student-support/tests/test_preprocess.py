import pytest

from app.preprocess import normalize_text


def test_russian_case_punctuation_and_whitespace():
    assert normalize_text("  ГДЕ\nбиблиотека?!  ") == "где библиотека"


def test_kazakh_letters_normalized_consistently():
    assert normalize_text("Ә Ғ Қ Ң Ө Ұ Ү Һ І Ё") == "а г к н о у у х и е"
    assert normalize_text("ҚАБЫЛДАУ  құжаттары") == "кабылдау кужаттары"


def test_unicode_and_underscore_do_not_split_model_behavior():
    assert normalize_text("ＣＯＬＬＥＧＥ_2026") == "college 2026"
    assert normalize_text(normalize_text("Құжаттар?!")) == normalize_text("Құжаттар?!")


def test_optional_transliteration_is_explicit():
    assert normalize_text("salem") == "salem"
    assert normalize_text("salem", transliterate=True) == "салем"


def test_empty_and_invalid_input():
    assert normalize_text(" \t?! ") == ""
    with pytest.raises(TypeError):
        normalize_text(None)
