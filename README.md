# Сплав — лендинг

`index.html` — готовая страница, всё встроено в один файл (шрифты, картинки, Lenis, GSAP). Открывается без сервера, можно выкладывать как есть (GitHub Pages, Netlify, Vercel).

## Исходники (`src/`)
- `template.html` — разметка, стили и скрипты с плейсхолдерами `{{...}}`
- `params.json` — подобранные размеры и отступы
- `build.py` — собирает `index.html`: `npm i lenis gsap @fontsource-variable/roboto-condensed && python3 build.py "$(cat params.json)"`
- `trail.js`, `ap-trail.js`, `faq-trail.js`, `faq-bg.js` — WebGL-эффекты (след мыши, металлические фигуры, сетка FAQ)
- `apps-script.gs` — приём заявок формы в Google Таблицу (Apps Script → веб-приложение)
- `assets/` — картинки и шрифт

## Перед запуском
- шрифт ABC Social — пробная (trial) версия, нужна лицензия
- форма заявки: развернуть `src/apps-script.gs` как веб-приложение и вписать его URL в `FORM_ENDPOINT` в `params.json`, затем пересобрать
- Яндекс Метрика 115240398 подключена, загружается только после «Принять» в окне cookies; цель `signup` — отправка заявки
- ссылки на политику и соцсети
