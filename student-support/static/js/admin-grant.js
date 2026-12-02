const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

export async function mountAdminGrant(lang, server, api) {
  const host = document.querySelector("#admin-root");
  if (!host || document.querySelector("#admin-grant-panel")) return;
  const panel = document.createElement("section");
  panel.id = "admin-grant-panel";
  panel.className = "panel admin-grant-panel";
  host.querySelector(".page-heading")?.insertAdjacentElement("afterend", panel);
  const kk = lang === "kk";
  try {
    const response = await api("/api/grant/metrics");
    const metrics = response.metrics || response;
    const mae = metrics.mae ?? metrics.rolling_mae ?? metrics.backtest?.mae;
    const unavailable = kk
      ? "Уақыт бойынша тексеруге жыл жеткіліксіз"
      : "Недостаточно лет для временной проверки";
    panel.innerHTML = `<h2>${kk ? "AIU грант болжамының моделі" : "Модель прогноза гранта AIU"}</h2>
      <div class="metric-grid">
        <div class="metric"><strong>${mae == null ? "—" : Number(mae).toFixed(2)}</strong><span>MAE</span><p class="muted">${mae == null ? unavailable : ""}</p></div>
        <div class="metric"><strong>${esc(metrics.history_rows ?? metrics.records ?? "—")}</strong><span>${kk ? "Тарихи жазба" : "Исторических записей"}</span></div>
        <div class="metric"><strong>${metrics.v2?.active ? "v2" : "v1"}</strong><span>${kk ? "Белсенді режим" : "Активный режим"}</span></div>
      </div>
      <p class="muted">${kk ? "Бір жылдық тарихта интервал жорамалға сүйенеді. Нақты нәтижелер моделі тек тексерілген жазбалар мен уақыт бойынша бағалау жеткілікті болса қосылады." : "При одном годе истории интервал основан на допущении. Модель реальных исходов включается только при достаточном числе проверенных записей и временной оценке."}</p>`;
    if (!server) return;
    panel.insertAdjacentHTML(
      "beforeend",
      `<div class="toolbar"><button class="primary" id="retrain-grant">${kk ? "Болжам моделін қайта оқыту" : "Переобучить модель прогноза"}</button><span id="grant-train-status" role="status" class="muted"></span></div><div id="outcome-review" class="outcome-review"></div>`,
    );
    panel.querySelector("#retrain-grant").onclick = async () => {
      const button = panel.querySelector("#retrain-grant");
      const status = panel.querySelector("#grant-train-status");
      button.disabled = true;
      status.textContent = kk ? "Модель оқытылуда…" : "Модель обучается…";
      try {
        await api("/api/admin/retrain-grant", {});
        status.textContent = kk ? "Модель жаңартылды." : "Модель обновлена.";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
    const outcomesResponse = await api("/api/admin/outcomes");
    const rows = outcomesResponse.outcomes || [];
    const review = panel.querySelector("#outcome-review");
    const heading = `<h3>${kk ? "Нәтижелерді тексеру" : "Проверка исходов"}</h3><p class="muted">${kk ? "Белгі тек дерек сапасын тексеруге арналған, студентті қабылдау туралы шешім емес." : "Отметка относится к проверке качества данных и не является решением о зачислении."}</p>`;
    const rowHtml = rows
      .map((row) => {
        const control =
          String(row.reviewed) === "true"
            ? '<span class="badge">✓</span>'
            : `<button class="secondary" data-review-outcome="${esc(row.id)}">${kk ? "Растау" : "Подтвердить"}</button>`;
        return `<tr><td>${esc(row.year)}</td><td>${esc(row.score)}</td><td>${esc(row.bb_group)} · ${esc(row.quota)}</td><td>${esc(row.got_grant)}</td><td>${control}</td></tr>`;
      })
      .join("");
    review.innerHTML =
      heading +
      (rows.length
        ? `<div class="table-scroll"><table class="program-table"><thead><tr><th>${kk ? "Жыл" : "Год"}</th><th>${kk ? "Балл" : "Балл"}</th><th>${kk ? "Топ" : "Группа"}</th><th>${kk ? "Нәтиже" : "Результат"}</th><th>${kk ? "Тексеру" : "Проверка"}</th></tr></thead><tbody>${rowHtml}</tbody></table></div>`
        : `<p class="muted">${kk ? "Жазбалар әзірше жоқ." : "Записей пока нет."}</p>`);
    review.onclick = async (event) => {
      const button = event.target.closest("[data-review-outcome]");
      if (!button) return;
      button.disabled = true;
      try {
        await api(
          "/api/admin/outcomes/" +
            encodeURIComponent(button.dataset.reviewOutcome) +
            "/review",
          { reviewed: true },
        );
        button.outerHTML = '<span class="badge">✓</span>';
      } catch (error) {
        button.disabled = false;
        panel.querySelector("#grant-train-status").textContent = error.message;
      }
    };
  } catch (error) {
    panel.innerHTML = `<h2>${kk ? "Грант болжамы" : "Прогноз гранта"}</h2><p class="error-text">${esc(error.message)}</p>`;
  }
}
