"""Обучение/проверка прогноза гранта без вымышленных исторических наблюдений."""
from __future__ import annotations

import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from fontTools.ttLib import TTFont

from app.grant_model import train_artifact

ROOT = Path(__file__).resolve().parent


def train() -> dict:
    bundle = train_artifact(ROOT)
    data, rows = bundle["data"], bundle["backtest"]
    (ROOT / "models").mkdir(exist_ok=True)
    (ROOT / "reports").mkdir(exist_ok=True)
    temporary = ROOT / "models" / "grant_model.tmp.joblib"
    joblib.dump(bundle, temporary)
    temporary.replace(ROOT / "models" / "grant_model.joblib")
    json_path = ROOT / "static" / "js" / "grant-model.json"
    json_path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    metrics = data["metrics"]
    (ROOT / "reports" / "grant_metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    text = [f"История: {metrics['history_rows']} реальных записей; годы: {metrics['history_years']}", f"Метод: {metrics['selected_method']}", f"Временные тестовые наблюдения: {metrics['backtest_rows']}", "MAE: " + (str(metrics["mae"]) if metrics["mae"] is not None else "[НЕТ ДАННЫХ: нет следующего исторического года для бэктеста]"), "Калибровка вероятности поступления: " + (str(metrics["probability_calibration"]) if metrics["probability_calibration"] is not None else "[НЕТ ДАННЫХ: нет проверенных исходов абитуриентов]"), "Покрытие 80% интервала на последующих годах: " + (str(metrics["interval_80_temporal_coverage"]) if metrics["interval_80_temporal_coverage"] is not None else "[НЕТ ДАННЫХ: недостаточно временных фолдов]"), "Один год: порог последнего года и предполагаемое стандартное отклонение 12 баллов. 80% интервал не является откалиброванным доверительным интервалом.", "v2: " + metrics["v2"]["reason"], "Синтетические проходные баллы и исходы не добавлялись."]
    (ROOT / "reports" / "grant_metrics.txt").write_text("\n".join(text) + "\n", encoding="utf-8")
    with (ROOT / "reports" / "grant_backtest.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["year", "bb_group", "quota", "actual", "baseline", "ridge", "selected_forecast", "selected_method"])
        writer.writeheader()
        writer.writerows(rows)
    # Тот же self-host Noto Sans, что на сайте. TTF нужен только Matplotlib во время рендера.
    # Windows может держать TTF в кэше FreeType до завершения процесса.
    with TemporaryDirectory(prefix="qoldau-grant-font-", ignore_cleanup_errors=True) as temporary_fonts:
        font_path = Path(temporary_fonts) / "NotoSans-Regular.ttf"
        font = TTFont(ROOT / "static" / "fonts" / "NotoSans-Regular.woff2")
        font.flavor = None
        font.save(font_path)
        font.close()
        font_manager.fontManager.addfont(str(font_path))
        plt.rcParams["font.family"] = font_manager.FontProperties(fname=str(font_path)).get_name()
        fig, ax = plt.subplots(figsize=(9, 4.5))
        if rows:
            ax.scatter([r["actual"] for r in rows], [r["selected_forecast"] for r in rows], color="#17395b")
            ax.plot([0, 140], [0, 140], color="#b68b49", linestyle="--")
            ax.set(xlabel="Observed threshold", ylabel="Forecast from earlier years", title="Rolling-year threshold backtest")
        else:
            ax.axis("off")
            ax.text(.5, .6, "No temporal backtest available", ha="center", va="center", fontsize=18)
            ax.text(.5, .38, "Only 2025 observations. MAE and calibration are unavailable.\nOne-year baseline; uncertainty is an explicit assumption.", ha="center", va="center", fontsize=12)
        fig.tight_layout()
        fig.savefig(ROOT / "reports" / "grant_backtest.png", dpi=150)
        plt.close(fig)
    print(json.dumps({"rows": metrics["history_rows"], "years": metrics["history_years"], "method": metrics["selected_method"], "mae": metrics["mae"], "v2_active": metrics["v2"]["active"]}))
    return metrics


if __name__ == "__main__":
    train()
