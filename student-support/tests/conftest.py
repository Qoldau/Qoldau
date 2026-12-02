"""Добавляет исходный проект в import path при запуске через pytest.exe."""
import sys
import pytest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))


@pytest.fixture(autouse=True)
def disable_live_gemini(monkeypatch):
    """Наличие локального .env не должно вызывать платные запросы из pytest."""
    monkeypatch.setenv("GEMINI_ENABLED","false")
