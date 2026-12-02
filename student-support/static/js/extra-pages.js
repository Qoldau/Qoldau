const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const letters = "Әә Ғғ Ққ Ңң Өө Ұұ Үү Һһ Іі";
export function typographyPage(lang) {
  const kk = lang === "kk",
    phrase = kk
      ? "Сіздің сұрағыңыз — біздің қолдауымыз. Оқуға түсу, грант және кампус."
      : "Ваш вопрос — наша поддержка. Поступление, грант и кампус.";
  return `<div class="page-heading"><span class="eyebrow">QOLDAU · TYPOGRAPHY</span><h1>${kk ? "Қазақша типографияны тексеру" : "Проверка казахской типографики"}</h1><p>${kk ? "Барлық қаріп файлдары жергілікті сақталған. Қазақ әріптері үшін бөлек алмастырушы қаріп қолданылмайды." : "Все файлы шрифтов размещены локально. Казахские буквы используют ту же гарнитуру, что и остальной текст."}</p></div><div class="typography-summary"><span class="badge">Noto Sans</span><span class="badge">18 ${kk ? "әріп" : "символов"} · 2 WOFF2</span><span class="badge">400 / 700</span></div><div class="typography-grid">${["Noto Sans"].map((family) => [400, 700].map((weight) => `<section class="panel type-specimen" style="font-family:'${family}',${family === "Noto Sans" ? "sans-serif" : "serif"};font-weight:${weight}"><div class="specimen-label">${family} · ${weight === 400 ? "Regular" : "Bold"} · ${weight}</div><p class="glyph-large">${letters}</p><p class="sample-40">${kk ? "Қазақстан университеттері" : "Университеты Казахстана"}</p><p class="sample-24">${phrase}</p><p class="sample-16">${letters} Аа Бб Вв Гг Дд Ее Жж Зз Ии Йй Кк Лл Мм Нн Оо Пп Рр Сс Тт Уу Фф Хх Цц Чч Шш Щщ Ъъ Ыы Ьь Ээ Юю Яя<br>Qoldau · Kazakhstan · 0123456789 · ₸</p></section>`).join("")).join("")}</div><section class="panel typography-controls"><h2>${kk ? "Интерфейс элементтері" : "Элементы интерфейса"}</h2><label class="field" for="type-test-input">${kk ? "Сынақ мәтіні" : "Тестовый текст"}</label><input id="type-test-input" class="input" value="${letters}"><div class="toolbar"><button class="primary" type="button">${kk ? "Әріптерді тексеру" : "Проверка букв"}</button><button class="secondary" type="button">Ғ Қ Ң Ө Ұ Ү Һ І</button><select class="input" aria-label="${kk ? "Қаріп сынағы" : "Проверка шрифта"}"><option>Қазақша / Русский</option></select></div><svg class="typography-svg" viewBox="0 0 600 58" role="img" aria-label="${letters}"><text x="0" y="38" font-size="28" style="font-family:inherit">${letters}</text></svg><p class="muted">${kk ? "Браузер қойындысының қарпі браузер мен операциялық жүйеге байланысты. Сайттың ішкі типографиясы осы жергілікті қаріптерді қолданады." : "Шрифт названия вкладки задаёт браузер и операционная система. Внутри сайта используются эти локальные гарнитуры."}</p></section>`;
}
export function outcomeForm(lang, server) {
  const kk = lang === "kk";
  return `<section class="panel outcome-panel"><span class="eyebrow">${kk ? "ЕРІКТІ · АНОНИМДІ" : "ДОБРОВОЛЬНО · АНОНИМНО"}</span><h2>${kk ? "Өткен жылғы грант нәтижесімен бөлісіңіз" : "Поделитесь результатом прошлого конкурса"}</h2><p>${kk ? "Сіз бұрын грант конкурсына қатыссаңыз, балл, бағыт және нәтижені атыңызды көрсетпей жібере аласыз. Жазбалар команда тексергеннен кейін ғана модельді оқытуға қатысады." : "Если вы участвовали в конкурсе, можно анонимно указать балл, направление и результат. Записи участвуют в обучении только после проверки командой."}</p>${!server ? `<p class="mode-banner">${kk ? "Демода жазба тек осы браузерде сақталады және серверлік модельді оқытпайды." : "В демоверсии запись сохранится только в этом браузере и не попадёт в серверную модель."}</p>` : ""}<form id="outcome-form"><div class="outcome-fields"><div><label class="field" for="outcome-score">${kk ? "ҰБТ балы" : "Балл ҰБТ"}</label><input class="input" id="outcome-score" name="score" type="number" min="0" max="140" step="1" required></div><div><label class="field" for="outcome-group">${kk ? "ББ тобы" : "Группа ББ"}</label><select class="input" id="outcome-group" name="bb_group" required><option value="">—</option></select></div><div><label class="field" for="outcome-year">${kk ? "Конкурс жылы" : "Год конкурса"}</label><input class="input" id="outcome-year" name="year" type="number" min="2000" max="2026" value="2025" required></div><div><label class="field" for="outcome-quota">${kk ? "Санат" : "Категория"}</label><select class="input" id="outcome-quota" name="quota"><option value="general">${kk ? "Жалпы конкурс" : "Общий конкурс"}</option><option value="rural">${kk ? "Ауыл квотасы" : "Сельская квота"}</option></select></div><div><label class="field" for="outcome-result">${kk ? "Грант алдыңыз ба?" : "Получили грант?"}</label><select class="input" id="outcome-result" name="got_grant" required><option value="">—</option><option value="yes">${kk ? "Иә" : "Да"}</option><option value="no">${kk ? "Жоқ" : "Нет"}</option></select></div></div><label class="consent-label"><input name="consent" type="checkbox" required><span>${kk ? "Мен осы анонимді жазбаны модельді оқыту және тексеру үшін пайдалануға келісемін. Жеке деректерді көрсетпеймін." : "Я согласен(на) на использование этой анонимной записи для обучения и проверки модели. Личные данные не указываю."}</span></label><button class="primary" type="submit">${kk ? "Нәтижені жіберу" : "Отправить результат"}</button><p id="outcome-status" role="status"></p></form></section>`;
}
export async function mountOutcomeForm(lang, api) {
  const form = document.querySelector("#outcome-form");
  if (!form) return;
  try {
    const data = await api("/api/grant/groups");
    const groups = Array.isArray(data) ? data : data.groups || [];
    document.querySelector("#outcome-group").innerHTML =
      '<option value="">—</option>' +
      groups
        .map(
          (g) =>
            `<option value="${esc(g.bb_group)}">${esc(g.bb_group + " · " + g[lang === "kk" ? "name_kk" : "name_ru"])}</option>`,
        )
        .join("");
  } catch (e) {
    document.querySelector("#outcome-status").textContent = e.message;
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form),
      btn = form.querySelector("button");
    btn.disabled = true;
    try {
      const result = await api("/api/outcomes", {
        score: Number(f.get("score")),
        bb_group: f.get("bb_group"),
        quota: f.get("quota"),
        year: Number(f.get("year")),
        got_grant: f.get("got_grant"),
        consent: f.get("consent") === "on",
      });
      form.reset();
      document.querySelector("#outcome-status").textContent =
        lang === "kk"
          ? result.local_only
            ? "Жазба осы браузерде сақталды."
            : "Рақмет. Жазба сақталды және тексеруді күтеді."
          : result.local_only
            ? "Запись сохранена в этом браузере."
            : "Спасибо. Запись сохранена и ожидает проверки.";
    } catch (err) {
      document.querySelector("#outcome-status").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };
}
