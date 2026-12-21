/**
 * Приём заявок с лендинга «Сплав» в эту таблицу.
 * Вставить в таблице: Расширения → Apps Script → заменить код → Сохранить.
 * Затем: Развернуть → Новое развёртывание → Тип «Веб-приложение»,
 *   Выполнять от имени: «Я», Доступ: «Все» → Развернуть → скопировать URL (…/exec).
 */
const SHEET_ID = '1OQ0_PgQt3940UzSxSmoubN623LnkcZp7uiVi1lObhk0';   // таблица «Сплав — заявки на ранний доступ»
const SHEET_NAME = 'Лист1';
// открываем таблицу по ID — работает, даже если проект создан отдельно, а не из меню таблицы
const sheet = () => SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);

// проверка: откройте адрес /exec в браузере — должно показать {"ok":true,"sheet":true}
function doGet() {
  return json({ ok: true, sheet: !!sheet() });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const data = JSON.parse(e.postData.contents || '{}');
    const name = clean(data.name, 100);
    const email = clean(data.email, 200);
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || data.consent !== true) {
      return json({ ok: false, error: 'bad request' });
    }
    sheet().appendRow([new Date(), name, email, 'да', clean(data.page, 300)]);
    return json({ ok: true });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// обрезает длину и не даёт тексту стать формулой в таблице (=, +, -, @)
function clean(v, max) {
  let s = String(v == null ? '' : v).trim().slice(0, max);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
