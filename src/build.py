import json
import base64, json, sys, asyncio
import numpy as np
from PIL import Image
from playwright.async_api import async_playwright

ROOT = "/home/claude/splav/"
F = ROOT + "node_modules/@fontsource/"
b64 = lambda p: base64.b64encode(open(p, "rb").read()).decode()

def cta(text):
    chars = ['<span class="ch"><span data-c="%s" style="--i:%d">%s</span></span>' % (
        "\u00a0" if c == " " else c, i, "&nbsp;" if c == " " else c) for i, c in enumerate(text)]
    return '<span class="label" aria-hidden="true">' + "".join(chars) + "</span>"

def build(params, out):
    html = open(ROOT + "template.html", encoding="utf-8").read()
    subs = {
        "ABC_EXT": b64(ROOT + "assets/ABCSocialCyrillicExtended-Regular-Trial.otf"),
        "RC_CYR": b64(ROOT + "node_modules/@fontsource-variable/roboto-condensed/files/roboto-condensed-cyrillic-wght-normal.woff2"),
        "RC_LAT": b64(ROOT + "node_modules/@fontsource-variable/roboto-condensed/files/roboto-condensed-latin-wght-normal.woff2"),
        "SHAPE": b64(ROOT + "assets/shape8.png"),
        "WHO1": b64(ROOT + "assets/who1.jpg"),
        "ATOM": b64(ROOT + "assets/atom.png"),
        "AVATAR": b64(ROOT + "assets/avatar.jpg"),
        "WHO2": b64(ROOT + "assets/who2.jpg"),
        "WHO3": b64(ROOT + "assets/who3.jpg"),
        "CARD1": b64(ROOT + "assets/card1.jpg"),
        "CARD2": b64(ROOT + "assets/card2.jpg"),
        "CARD3": b64(ROOT + "assets/card3.jpg"),
        "GLOBE": b64(ROOT + "assets/globe.png"),
        "LENIS_VER": "1.3.32",
        "LENIS_CSS": open(ROOT + "node_modules/lenis/dist/lenis.css").read(),
        "GSAP_VER": json.load(open(ROOT + "node_modules/gsap/package.json"))["version"],
        "GSAP_JS": open(ROOT + "node_modules/gsap/dist/gsap.min.js").read().split("//# sourceMappingURL")[0],
        "ST_JS": open(ROOT + "node_modules/gsap/dist/ScrollTrigger.min.js").read().split("//# sourceMappingURL")[0],
        "LENIS_JS": open(ROOT + "node_modules/lenis/dist/lenis.min.js").read().replace("//# sourceMappingURL=lenis.min.js.map", ""),
    }
    subs.update({k: str(v) for k, v in params.items()})
    import re
    html = re.sub(r"\{\{ROLL:(.*?)\}\}", lambda m: cta(m.group(1)), html)
    for k, v in subs.items():
        html = html.replace("{{%s}}" % k, v)
    assert "{{" not in html
    open(out, "w", encoding="utf-8").write(html)

async def shot(path, png):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome")
        pg = await b.new_page(viewport={"width": 1440, "height": 794})
        await pg.goto("file://" + path)
        await pg.evaluate("document.fonts.ready")
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=png)
        await b.close()

REG = {  # name: (x0,y0,x1,y1, mode)
    "title2": (150, 355, 1300, 485, "dark"),
    "title1L": (300, 235, 940, 355, "dark"),
    "sub": (300, 510, 1140, 565, "dark"),
    "btn": (560, 623, 880, 677, "white"),
    "n1": (490, 62, 632, 104, "dark"),
    "n2": (655, 62, 742, 104, "dark"),
    "n3": (765, 62, 950, 104, "dark"),
}

def bbox(img, r):
    x0, y0, x1, y1, mode = r
    a = np.asarray(img.convert("RGB")).astype(int)[y0:y1, x0:x1]
    if mode == "dark":
        m = a.sum(2) < 300
    else:
        m = (a[..., 1] > 170) & (a[..., 2] > 170)
    ys, xs = np.where(m)
    return (xs.min() + x0, ys.min() + y0, xs.max() + x0 + 1, ys.max() + y0 + 1)

def measure(png):
    im = Image.open(png)
    return {k: bbox(im, r) for k, r in REG.items()}

if __name__ == "__main__":
    params = json.loads(sys.argv[1])
    build(params, ROOT + "index.html")
    asyncio.run(shot(ROOT + "index.html", ROOT + "render.png"))
    ref, got = measure(ROOT + "ref.png"), measure(ROOT + "render.png")
    for k in REG:
        r, g = ref[k], got[k]
        print(f"{k:8} ref={r} got={g}  w {r[2]-r[0]}/{g[2]-g[0]}  h {r[3]-r[1]}/{g[3]-g[1]}  dx0 {g[0]-r[0]} dy0 {g[1]-r[1]} dy1 {g[3]-r[3]}")
