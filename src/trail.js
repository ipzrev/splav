  /* ───────────────── Light Trail ─────────────────
     Повтор слоя «Light Trail» (mouseDraw_v2) из Unicorn Studio «Scene 16 (Remix)».
     Настройки слоя: Radius 0.23 · Strength 0.6 · Turbulence 0.45 · Bloom 0.35 ·
     Tail 0.5 · Distortion 0.3 · Blend: Add.
     Как устроено: фон+сетка, текст и фигура рисуются в три текстуры (по координатам DOM).
     Жидкостная симуляция следа (ping-pong) искажает фон, сетку и фигуру с лёгкой
     хроматической аберрацией; текст остаётся неподвижным и чётким.
     Фигура: из силуэта PNG строится поле расстояний → рельеф (ободок + середина) →
     освещение от неподвижной «студии». Фигура вращается, а блики остаются на месте. Кнопка и меню остаются над эффектом.
     Если WebGL2 недоступен или включено «уменьшение движения» — показывается обычная вёрстка. */
  (() => {
    const SETTINGS = {
      radius: 0.23, strength: 0.6, turbulence: 0.45,
      bloom: 0.35, tail: 0.5, distortion: 0.3,
      chroma: 0.004,   // сила хроматической аберрации (доля ширины, ~6px)
      spin: 24,        // секунд на один оборот фигуры (0 — не вращать)
      grain: 0.07,     // зерно на фигуре
    };
    const hero = document.querySelector('.hero');
    const canvas = hero.querySelector('.trail');
    // запасная картинка фигуры показывается, только если WebGL недоступен
    const fallback = () => hero.classList.add('no-gl');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return fallback();
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, antialias: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) return fallback();

    const W = 1440, H = 794, ASPECT = W / H;
    const SIM_SCALE = 0.25;

    /* ---------- шейдеры ---------- */
    const VS = `#version 300 es
      in vec2 p; out vec2 uv;
      void main() { uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;

    const NOISE = `
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
                   mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }`;

    // r — плотность следа, gb — скорость (сдвиг), a — «свежесть» (1 у головы, к хвосту → 0)
    const SIM = `#version 300 es
      precision highp float;
      in vec2 uv; out vec4 o;
      uniform sampler2D uPrev;
      uniform vec2 uA, uB, uVel;
      uniform float uAspect, uDt, uTime, uRadius, uStrength, uTail, uTurb, uActive;
      ${NOISE}
      void main() {
        vec4 c = texture(uPrev, uv);
        vec2 n = vec2(noise(uv * 7. + uTime * .5), noise(uv * 7. + 31.7 - uTime * .5)) - .5;
        vec2 back = uv - c.gb * uDt * .35 - n * uTurb * .012 * c.r;
        vec4 s = texture(uPrev, back);

        float keep = pow(mix(.965, .997, uTail), uDt * 60.);
        float d = s.r * keep;
        vec2  v = s.gb * keep;
        float fresh = s.a * pow(.93, uDt * 60.);

        vec2 asp = vec2(uAspect, 1.);
        vec2 p = (uv - uA) * asp, ab = (uB - uA) * asp;
        float h = clamp(dot(p, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
        float dist = length(p - ab * h);
        float f = exp(-dist * dist / (uRadius * uRadius)) * uActive;

        d = mix(d, 1., clamp(f * uStrength * 1.4, 0., 1.));
        v = mix(v, uVel, clamp(f * .6, 0., 1.));
        fresh = max(fresh, f);
        o = vec4(d, v, fresh);
      }`;

    const RENDER = `#version 300 es
      precision highp float;
      in vec2 uv; out vec4 o;
      uniform sampler2D uBg, uText, uDist, uSim;
      uniform vec2 uTexel;
      uniform float uTime, uDistort, uBloom, uTurb, uChroma, uAngle, uGrain;
      uniform vec2 uShapeC, uShapeS;   // центр и размер фигуры, CSS px (ось Y вниз)
      // появление заголовка по строкам — сдвигом прямо в шейдере, без перерисовки текстуры
      uniform vec4 uLine[2];           // окно строки: y верх, y низ (CSS px, ось Y вниз), сдвиг текста вниз, 0
      vec4 textAt(vec2 p) {
        float py = (1. - p.y) * 794.;
        for (int i = 0; i < 2; i++) {
          vec4 L = uLine[i];
          if (L.y > L.x && py >= L.x && py <= L.y) {
            float sy = py - L.z;                                  // откуда брать текст
            if (sy < L.x || sy > L.y) return vec4(0.);            // за окном строки — пусто
            return texture(uText, vec2(p.x, 1. - sy / 794.));
          }
        }
        return texture(uText, p);
      }
      ${NOISE}

      /* ---- Хромовая фигура: рельеф из силуэта + неподвижная «студия» ---- */
      const vec2 RES = vec2(1440., 794.);

      // только контур без заливки, как у сферы и атома: круглая трубка вдоль края силуэта
      const float RIM = 4.6;                             // радиус трубки, px (толщина ≈ 9 px, как у сферы)
      float hRim(float d) {
        return sqrt(max(RIM * RIM - (d - RIM) * (d - RIM), 0.));
      }

      // окружение: светлый «потолок», тонкая тёмная линия горизонта, серый «пол», софтбоксы
      vec3 env(vec3 R) {
        float y = R.y;
        vec3 c = mix(vec3(.34, .35, .38), vec3(.66, .68, .71), smoothstep(-1., -.2, y));
        c = mix(c, vec3(.12, .12, .13), smoothstep(-.2, -.07, y) * (1. - smoothstep(-.07, .03, y)));
        c = mix(c, vec3(.93, .95, .98), smoothstep(.0, .45, y));
        c += vec3(1.) * .8 * smoothstep(.90, .985, dot(R, normalize(vec3(-.45, .65, .6))));
        c += vec3(.88, .94, 1.) * .55 * smoothstep(.88, .98, dot(R, normalize(vec3(.7, .25, .65))));
        c += vec3(1., .8, .68) * .18 * smoothstep(.86, .97, dot(R, normalize(vec3(.1, -.7, .7))));
        return c;
      }

      vec2 sdAt(vec2 tc) { return texture(uDist, tc).rg; }

      vec4 shadeShape(vec2 p) {
        vec2 q = vec2(p.x, 1. - p.y) * RES - uShapeC;
        float lim = length(uShapeS) * .5 + 2.;
        if (dot(q, q) > lim * lim) return vec4(0.);
        float c = cos(uAngle), s = sin(uAngle);
        vec2 ql = mat2(c, -s, s, c) * q;                 // в систему координат фигуры
        vec2 tc = ql / uShapeS + .5;
        if (any(lessThan(tc, vec2(0.))) || any(greaterThan(tc, vec2(1.)))) return vec4(0.);
        vec2 sd = sdAt(tc);
        float cov = clamp(sd.g + .5, 0., 1.) * (1. - clamp(sd.g - 2. * RIM + .5, 0., 1.));   // внутренность пустая, контур сглажен
        if (cov <= 0.) return vec4(0.);

        vec2 tx = 1.5 / uShapeS;
        vec2 dX = sdAt(tc + vec2(tx.x, 0.)) - sdAt(tc - vec2(tx.x, 0.));
        vec2 dY = sdAt(tc + vec2(0., tx.y)) - sdAt(tc - vec2(0., tx.y));
        vec2 gF = vec2(dX.g, dY.g); gF /= max(length(gF), 1e-4);   // направление внутрь
        vec2 gS = vec2(dX.g, dY.g) / (2. * tx * uShapeS);           // градиент мягкого поля

        float d = max(sd.g, 0.), e = .4;
        float dh = (hRim(d + e) - hRim(max(d - e, 0.))) / (2. * e);
        vec3 n = normalize(vec3(-dh * gF, 1.));

        vec2 nxy = mat2(c, s, -s, c) * n.xy;            // нормаль обратно в экран — свет не вращается
        vec3 N = normalize(vec3(nxy.x, -nxy.y, n.z));
        vec3 R = reflect(vec3(0., 0., -1.), N);

        vec3 col = env(R);
        col += (hash(floor((ql + 500.) * 2.)) - .5) * uGrain;  // зерно крутится вместе с фигурой
        return vec4(clamp(col, 0., 1.) * cov, cov);
      }

      void main() {
        vec4 s = texture(uSim, uv);
        float d = s.r;
        float dx = texture(uSim, uv + vec2(uTexel.x, 0)).r - texture(uSim, uv - vec2(uTexel.x, 0)).r;
        float dy = texture(uSim, uv + vec2(0, uTexel.y)).r - texture(uSim, uv - vec2(0, uTexel.y)).r;
        vec2 wob = (vec2(noise(uv * 4. + uTime * .6), noise(uv * 4. - uTime * .6 + 5.)) - .5) * uTurb;

        // Distortion: содержимое утягивается по ходу курсора + преломление на краях следа
        vec2 off = -s.gb * uDistort * .35 * d
                   - vec2(dx, dy) * uDistort * .25
                   + wob * .06 * d;
        // Лёгкая хроматическая аберрация: каналы R и B расходятся вдоль сдвига
        vec2 dir = -s.gb * .6 - vec2(dx, dy) * 1.5;
        float dl = length(dir);
        vec2 ca = (dl > 1e-4 ? dir / dl : vec2(0.)) * uChroma * smoothstep(.0, .6, d);
        vec2 p0 = uv + off;
        // фон + сетка (искажены, с аберрацией)
        vec3 col = vec3(texture(uBg, p0 + ca).r, texture(uBg, p0).g, texture(uBg, p0 - ca).b);
        // текст — без искажений (премультиплицированная альфа)
        vec4 tx = textAt(uv);
        col = tx.rgb + (1. - tx.a) * col;
        // фигура — искажена, с аберрацией, поверх текста
        vec4 sg = shadeShape(p0);
        vec4 sr = dot(ca, ca) > 0. ? shadeShape(p0 + ca) : sg;
        vec4 sb = dot(ca, ca) > 0. ? shadeShape(p0 - ca) : sg;
        col = vec3(sr.r + (1. - sr.a) * col.r, sg.g + (1. - sg.a) * col.g, sb.b + (1. - sb.a) * col.b);

        // Свечение (Add) — едва заметное, нейтральное, без пересвета
        vec3 glow = vec3(smoothstep(0., 1., d) * uBloom * .18);
        o = vec4(min(col + glow, 1.), 1.);
      }`;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const program = (fs) => {
      const pr = gl.createProgram();
      gl.attachShader(pr, compile(gl.VERTEX_SHADER, VS));
      gl.attachShader(pr, compile(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      const u = {};
      for (let i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) {
        const name = gl.getActiveUniform(pr, i).name;
        u[name] = gl.getUniformLocation(pr, name);
      }
      return { pr, u };
    };

    let simProg, renderProg;
    try { simProg = program(SIM); renderProg = program(RENDER); } catch (e) { console.warn(e); return fallback(); }

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const texture = (w, h, internal, format, type) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (w) gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
      return t;
    };

    let dpr, simW, simH, sim, layers, shapeBox = { cx: 1106, cy: 234, w: 275, h: 286 };

    // Точное евклидово преобразование расстояний (Felzenszwalb & Huttenlocher)
    const edt = (mask, w, h, target) => {
      const INF = 1e20, n = Math.max(w, h);
      const f = new Float64Array(n), dd = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
      const out = new Float64Array(w * h);
      for (let i = 0; i < w * h; i++) out[i] = mask[i] === target ? INF : 0;
      const pass = (len, get, set) => {
        for (let q = 0; q < len; q++) f[q] = get(q);
        let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
        for (let q = 1; q < len; q++) {
          let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
          while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
          k++; v[k] = q; z[k] = s; z[k + 1] = INF;
        }
        k = 0;
        for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; dd[q] = (q - v[k]) ** 2 + f[v[k]]; }
        for (let q = 0; q < len; q++) set(q, dd[q]);
      };
      for (let x = 0; x < w; x++) pass(h, (y) => out[y * w + x], (y, val) => { out[y * w + x] = val; });
      for (let y = 0; y < h; y++) pass(w, (x) => out[y * w + x], (x, val) => { out[y * w + x] = val; });
      return out;
    };
    const setupBuffers = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      simW = Math.round(W * SIM_SCALE); simH = Math.round(H * SIM_SCALE);
      sim = [0, 1].map(() => {
        const tex = texture(simW, simH, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT);
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        return { tex, fb };
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      layers = layers || { bg: texture(), text: texture(), dist: texture() };
    };

    /* ---------- снимок вёрстки в текстуру (по координатам DOM) ---------- */
    let titleLines = [];
    const drawScene = async () => {
      const shapeImg = hero.querySelector('.shape');
      await Promise.all([
        document.fonts.ready,
        shapeImg.decode ? shapeImg.decode().catch(() => {}) : null,
      ]);
      const hr = hero.getBoundingClientRect();
      const rel = (r) => ({ x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height });
      const layer = (paint) => {
        const c = document.createElement('canvas');
        c.width = canvas.width; c.height = canvas.height;
        const ctx = c.getContext('2d');
        ctx.scale(dpr, dpr);
        paint(ctx);
        return c;
      };
      const upload = (tex, c) => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      };

      // 1. Фон + сетка — искажаются
      upload(layers.bg, layer((ctx) => {
        ctx.fillStyle = getComputedStyle(hero).backgroundColor;
        ctx.fillRect(0, 0, W, H);
        hero.querySelectorAll('.grid i').forEach((el) => {
          const r = rel(el.getBoundingClientRect());
          ctx.fillStyle = getComputedStyle(el).backgroundColor;
          ctx.fillRect(r.x, r.y, r.w, r.h);
        });
      }));

      // 2. Текст — НЕ искажается (рисуется поверх фона как есть).
      //    Заголовок разбит на буквы («змейка» GSAP): пока буквы едут, слой текста
      //    перерисовывается каждый кадр — каждая буква в своей позиции и в окне своего слова.
      const paintText = () => upload(layers.text, layer((ctx) => {
        const hr2 = hero.getBoundingClientRect();
        const rel2 = (r) => ({ x: r.left - hr2.left, y: r.top - hr2.top, w: r.width, h: r.height });
        const setFont = (el) => {
          const cs = getComputedStyle(el);
          ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          ctx.fillStyle = cs.color;
          ctx.textBaseline = 'alphabetic';
          if ('letterSpacing' in ctx) ctx.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
          return { m: ctx.measureText('Hg'), fs: parseFloat(cs.fontSize) };
        };
        const base = (r, m) => r.y + (r.h - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent;
        const drawText = (el, upper) => {
          const { m, fs } = setFont(el);
          el.childNodes.forEach((node) => {
            if (node.nodeType === 1 && node.classList.contains('rv-word')) {
              const r = rel2(node.getBoundingClientRect());           // итоговая позиция слова (окно не двигается)
              ctx.fillText(node.textContent, r.x, base(r, m));
              return;
            }
            if (node.nodeType !== 3 || !node.textContent.trim()) return;
            const range = document.createRange(); range.selectNodeContents(node);
            const r = rel2(range.getBoundingClientRect());
            ctx.fillText(upper ? node.textContent.toUpperCase() : node.textContent, r.x, base(r, m));
          });
        };
        drawText(hero.querySelector('.title'));
        drawText(hero.querySelector('.subtitle'), true);
      }));
      paintText();
      // строки заголовка: окна и слова — для сдвига в шейдере
      const fsT = parseFloat(getComputedStyle(hero.querySelector('.title')).fontSize);
      const lineMap = new Map();
      hero.querySelectorAll('.title .rv-word').forEach((w) => {
        const r = rel(w.getBoundingClientRect());
        const key = Math.round(r.y);
        if (!lineMap.has(key)) lineMap.set(key, { y: r.y, top: r.y - .15 * fsT, bot: r.y + r.h + .28 * fsT, h: r.h, ch: w.firstElementChild });
      });
      titleLines = [...lineMap.values()].sort((a, b) => a.y - b.y).slice(0, 2);
      // окна соседних строк не перекрываются: граница — по краю строки (иначе в окно попадают буквы соседней)
      for (let i = 0; i + 1 < titleLines.length; i++) {
        const edge = titleLines[i].y + titleLines[i].h;
        titleLines[i].bot = Math.min(titleLines[i].bot, edge); titleLines[i + 1].top = Math.max(titleLines[i + 1].top, edge);
      }

      // 3. Хромовая фигура — из силуэта PNG строится поле расстояний до края;
      //    по нему шейдер восстанавливает рельеф и освещает фигуру
      // поле с прозрачным запасом по краям: размытие не упирается в границу и не даёт бугров на кончиках
      // поле считаем в половинном разрешении PNG — в 4 раза быстрее, на экране разницы нет
      const iw0 = Math.round(shapeImg.naturalWidth / 2), ih0 = Math.round(shapeImg.naturalHeight / 2), PAD = 24;
      const iw = iw0 + PAD * 2, ih = ih0 + PAD * 2;
      const sc = document.createElement('canvas'); sc.width = iw; sc.height = ih;
      const sctx = sc.getContext('2d'); sctx.drawImage(shapeImg, PAD, PAD, iw0, ih0);
      const px = sctx.getImageData(0, 0, iw, ih).data;
      const inside = new Uint8Array(iw * ih);
      for (let i = 0; i < iw * ih; i++) inside[i] = px[i * 4 + 3] > 128 ? 1 : 0;   // без полупрозрачного ореола
      // Силуэт зеркально-симметричен: точка — внутри, если она внутри минимум в 3 из 4
      // отражений. Так убираются бугры ореола и выемки по краю исходного PNG.
      {
        let x0 = iw, x1 = 0, y0 = ih, y1 = 0;
        for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) if (inside[y * iw + x]) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        const at = (x, y) => (x >= 0 && x < iw && y >= 0 && y < ih) ? inside[y * iw + x] : 0;
        const sym = new Uint8Array(iw * ih);
        for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) {
          const mx = x0 + x1 - x, my = y0 + y1 - y;
          sym[y * iw + x] = (at(x, y) + at(mx, y) + at(x, my) + at(mx, my)) >= 3 ? 1 : 0;
        }
        inside.set(sym);
      }
      const din = edt(inside, iw, ih, 1), dout = edt(inside, iw, ih, 0);
      const pxPerCss = iw0 / shapeImg.getBoundingClientRect().width;
      const sdf = new Float32Array(iw * ih);
      for (let i = 0; i < iw * ih; i++) {
        sdf[i] = (inside[i] ? Math.sqrt(din[i]) - .5 : -(Math.sqrt(dout[i]) - .5)) / pxPerCss;
      }
      const blur = (src, r, passes) => {          // сепарабельный box-blur (≈ гаусс)
        let a = Float32Array.from(src), b = new Float32Array(src.length);
        for (let p = 0; p < passes; p++) {
          for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) {
            let s = 0, n = 0;
            for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < iw) { s += a[y * iw + xx]; n++; } }
            b[y * iw + x] = s / n;
          }
          for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) {
            let s = 0, n = 0;
            for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < ih) { s += b[yy * iw + x]; n++; } }
            a[y * iw + x] = s / n;
          }
        }
        return a;
      };
      const fine = blur(sdf, 2, 2), soft = blur(sdf, 5, 3);   // soft — сглаженный контур для трубки
      const rg = new Float32Array(iw * ih * 2);
      for (let i = 0; i < iw * ih; i++) { rg[i * 2] = fine[i]; rg[i * 2 + 1] = soft[i]; }
      gl.bindTexture(gl.TEXTURE_2D, layers.dist);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, iw, ih, 0, gl.RG, gl.FLOAT, rg);
      const sr = rel(shapeImg.getBoundingClientRect());
      shapeBox = { cx: sr.x + sr.w / 2, cy: sr.y + sr.h / 2, w: sr.w * iw / iw0, h: sr.h * ih / ih0 };
    };

    /* ---------- мышь ---------- */
    const mouse = { x: .5, y: .5, px: .5, py: .5, inside: false, moved: 0 };
    window.addEventListener('pointermove', (e) => {
      const r = hero.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = 1 - (e.clientY - r.top) / r.height;
      if (!mouse.inside) { mouse.px = x; mouse.py = y; }
      mouse.x = x; mouse.y = y; mouse.inside = true;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { mouse.inside = false; });

    /* ---------- цикл ---------- */
    let cur = 0, last = performance.now(), started = false;
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 1 / 20); last = now;
      const dxPx = (mouse.x - mouse.px) * W, dyPx = (mouse.y - mouse.py) * H;
      const speed = Math.hypot(dxPx, dyPx);
      const active = mouse.inside ? Math.min(speed / 6, 1) : 0;
      // направление движения × сила: даже медленный жест заметно тянет содержимое
      const ddx = (mouse.x - mouse.px) * ASPECT, ddy = mouse.y - mouse.py;
      const len = Math.hypot(ddx, ddy) || 1;
      const mag = .6 + Math.min(Math.hypot(ddx, ddy) / Math.max(dt, 1e-3), 2) * .45;
      const vx = ddx / len * mag / ASPECT, vy = ddy / len * mag;

      // симуляция
      const src = sim[cur], dst = sim[1 - cur];
      gl.useProgram(simProg.pr);
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
      gl.viewport(0, 0, simW, simH);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
      const su = simProg.u;
      gl.uniform1i(su.uPrev, 0);
      gl.uniform2f(su.uA, mouse.px, mouse.py);
      gl.uniform2f(su.uB, mouse.x, mouse.y);
      gl.uniform2f(su.uVel, vx, vy);
      gl.uniform1f(su.uAspect, ASPECT);
      gl.uniform1f(su.uDt, dt);
      gl.uniform1f(su.uTime, now / 1000);
      gl.uniform1f(su.uRadius, SETTINGS.radius * .22);
      gl.uniform1f(su.uStrength, SETTINGS.strength);
      gl.uniform1f(su.uTail, SETTINGS.tail);
      gl.uniform1f(su.uTurb, SETTINGS.turbulence);
      gl.uniform1f(su.uActive, active);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      cur = 1 - cur;
      mouse.px = mouse.x; mouse.py = mouse.y;

      // вывод
      gl.useProgram(renderProg.pr);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, layers.bg);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, dst.tex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, layers.text);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, layers.dist);
      const ru = renderProg.u;
      gl.uniform1i(ru.uBg, 0);
      gl.uniform1i(ru.uSim, 1);
      gl.uniform1i(ru.uText, 2);
      const lv = new Float32Array(8);
      titleLines.forEach((l, i) => {
        const yp = window.gsap ? gsap.getProperty(l.ch, 'yPercent') : 0;
        lv.set([l.top, l.bot, (yp / 100) * l.h, 0], i * 4);
      });
      gl.uniform4fv(ru['uLine[0]'] || ru.uLine, lv);
      gl.uniform1i(ru.uDist, 3);
      gl.uniform1f(ru.uAngle, SETTINGS.spin ? (now / 1000) * Math.PI * 2 / SETTINGS.spin : 0);
      gl.uniform1f(ru.uGrain, SETTINGS.grain);
      gl.uniform2f(ru.uShapeC, shapeBox.cx, shapeBox.cy);
      gl.uniform2f(ru.uShapeS, shapeBox.w, shapeBox.h);
      gl.uniform2f(ru.uTexel, 1 / simW, 1 / simH);
      gl.uniform1f(ru.uTime, now / 1000);
      gl.uniform1f(ru.uDistort, SETTINGS.distortion);
      gl.uniform1f(ru.uBloom, SETTINGS.bloom);
      gl.uniform1f(ru.uTurb, SETTINGS.turbulence);
      gl.uniform1f(ru.uChroma, SETTINGS.chroma);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (!started) { started = true; canvas.classList.add('ready'); }
      requestAnimationFrame(frame);
    };

    const init = async () => {
      setupBuffers();
      await drawScene();
      requestAnimationFrame((t) => { last = t; frame(t); });
    };
    init();
    window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      .addEventListener('change', () => { setupBuffers(); drawScene(); });
  })();
