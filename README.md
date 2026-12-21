# Сплав — лендинг

`index.html` — готовая страница, всё встроено в один файл (шрифты, картинки, Lenis, GSAP). Открывается без сервера, можно выкладывать как есть (GitHub Pages, Netlify, Vercel).

## Исходники (`src/`)
- `template.html` — разметка, стили и скрипты с плейсхолдерами `{{...}}`
- `params.json` — подобранные размеры и отступы
- `build.py` — собирает `index.html`: `npm i lenis gsap @fontsource-variable/roboto-condensed && python3 build.py "$(cat params.json)"`
- `trail.js`, `ap-trail.js`, `faq-trail.js` — WebGL-эффекты (след мыши, металлические фигуры)
- `assets/` — картинки и шрифт

## Перед запуском
- шрифт ABC Social — пробная (trial) версия, нужна лицензия
- форма заявки: указать адрес приёма (ENDPOINT)
- cookie-баннер: `PREVIEW = false`
- ссылки на политику и соцсети
