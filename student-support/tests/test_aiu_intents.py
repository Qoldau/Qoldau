"""По три независимые от FAQ фразы RU и KK для каждого намерения AIU."""
import json
from pathlib import Path

import pytest

from app.ml import ModelService

ROOT = Path(__file__).resolve().parents[1]
CASES = json.loads((ROOT / "reports" / "intent_test_cases.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def model():
    return ModelService(ROOT)


@pytest.mark.parametrize("case", CASES, ids=[f"{case['intent']}-{case['language']}-{index}" for index, case in enumerate(CASES)])
def test_aiu_intent_recognition_in_both_languages(model, case):
    ranking = model.predict(case["question"])
    assert ranking[0]["intent"] == case["intent"], {
        "question": case["question"], "expected": case["intent"], "actual_top3": ranking,
    }
