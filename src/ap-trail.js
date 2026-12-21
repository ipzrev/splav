  /* ───────── Витрина приложения: эффект мыши + металлическая сфера + параллакс ─────────
     Тот же Light Trail, что на первом экране (Radius 0.23 · Strength 0.6 · Turbulence 0.45 ·
     Tail 0.5 · Distortion 0.3, лёгкая хроматическая аберрация).
     Слои: нижний canvas (фон + сетка, искажаются) → телефон и его тексты (DOM, чёткие) →
     верхний canvas (сфера: рельеф из силуэта + неподвижная «студия», вращается, искажается) →
     «пузыри» сообщений (DOM). Оба canvas считают один и тот же след мыши.
     Параллакс: сфера и «пузыри» слегка смещаются по горизонтали вслед за мышью. */
  (() => {
    const S = {
      radius: 0.23, strength: 0.6, turbulence: 0.45, bloom: 0.35, tail: 0.5, distortion: 0.3,
      chroma: 0.004,
      spin: 30,              // секунд на оборот сферы
      grain: 0.05,           // зерно на металле
      // параллакс по глубине: чем ближе слой к зрителю, тем больше сдвиг и мягче инерция
      // (телефон — опорная плоскость, z = 0)
      depth: { globe: { px: 26, k: 3.2 }, bubbles: { px: 15, k: 4.4 }, phone: { px: 7, k: 5.6 } },
    };
    const root = document.querySelector('.app-preview');
    if (!root || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const W = 1440, H = 794, ASPECT = W / H, SIM_SCALE = 0.25;
    const globeImg = root.querySelector('.ap-globe');
    const bubbles = [...root.querySelectorAll('.ap-bubble')];

    /* ---------- параллакс (работает и без WebGL) ---------- */
    let parTarget = 0;
    const layers = [
      { el: globeImg, ...S.depth.globe, v: 0 },
      ...bubbles.map((el) => ({ el, ...S.depth.bubbles, v: 0 })),       // сообщения — одна плоскость
      ...[...root.querySelectorAll('.ap-phone, .ap-screen')].map((el) => ({ el, ...S.depth.phone, v: 0 })),
    ].filter((l) => l.el);
    window.addEventListener('pointermove', (e) => {
      const r = root.getBoundingClientRect();
      const inside = e.clientY >= r.top && e.clientY <= r.bottom;
      parTarget = inside ? Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1)) : 0;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { parTarget = 0; });
    const applyParallax = (dt) => {
      for (const l of layers) {
        l.v += (parTarget - l.v) * (1 - Math.exp(-dt * l.k));
        l.x = -l.v * l.px;                    // ближние слои уходят дальше от курсора
        l.el.style.translate = `${l.x.toFixed(2)}px 0`;
      }
      return layers[0].el === globeImg ? layers[0].x : 0;
    };

    /* ---------- WebGL ---------- */
    const VS = `#version 300 es
      in vec2 p; out vec2 uv;
      void main() { uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
    const NOISE = `
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }`;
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
        vec4 s = texture(uPrev, uv - c.gb * uDt * .35 - n * uTurb * .012 * c.r);
        float keep = pow(mix(.965, .997, uTail), uDt * 60.);
        float d = s.r * keep; vec2 v = s.gb * keep; float fresh = s.a * pow(.93, uDt * 60.);
        vec2 asp = vec2(uAspect, 1.), p = (uv - uA) * asp, ab = (uB - uA) * asp;
        float h = clamp(dot(p, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
        float dist = length(p - ab * h);
        float f = exp(-dist * dist / (uRadius * uRadius)) * uActive;
        d = mix(d, 1., clamp(f * uStrength * 1.4, 0., 1.));
        v = mix(v, uVel, clamp(f * .6, 0., 1.));
        o = vec4(d, v, max(fresh, f));
      }`;
    // общий расчёт сдвига и аберрации
    const WARP = `
      uniform sampler2D uSim; uniform vec2 uTexel; uniform float uTime, uDistort, uTurb, uChroma;
      void warp(vec2 uv, out vec2 p0, out vec2 ca, out float d) {
        vec4 s = texture(uSim, uv); d = s.r;
        float dx = texture(uSim, uv + vec2(uTexel.x, 0)).r - texture(uSim, uv - vec2(uTexel.x, 0)).r;
        float dy = texture(uSim, uv + vec2(0, uTexel.y)).r - texture(uSim, uv - vec2(0, uTexel.y)).r;
        vec2 wob = (vec2(noise(uv * 4. + uTime * .6), noise(uv * 4. - uTime * .6 + 5.)) - .5) * uTurb;
        p0 = uv - s.gb * uDistort * .35 * d - vec2(dx, dy) * uDistort * .25 + wob * .06 * d;
        vec2 dir = -s.gb * .6 - vec2(dx, dy) * 1.5; float dl = length(dir);
        ca = (dl > 1e-4 ? dir / dl : vec2(0.)) * uChroma * smoothstep(0., .6, d);
      }`;
    const RENDER_BG = `#version 300 es
      precision highp float;
      in vec2 uv; out vec4 o;
      uniform sampler2D uBg; uniform float uBloom;
      ${NOISE}
      ${WARP}
      void main() {
        vec2 p0, ca; float d; warp(uv, p0, ca, d);
        vec3 col = vec3(texture(uBg, p0 + ca).r, texture(uBg, p0).g, texture(uBg, p0 - ca).b);
        o = vec4(min(col + vec3(smoothstep(0., 1., d) * uBloom * .18), 1.), 1.);
      }`;
    const RENDER_GLOBE = `#version 300 es
      precision highp float;
      in vec2 uv; out vec4 o;
      uniform sampler2D uDist; uniform vec2 uC, uSize; uniform float uAngle, uGrain;
      ${NOISE}
      ${WARP}
      const vec2 RES = vec2(1440., 794.);
      vec3 env(vec3 R) {                 // «студия» для тонкой проволоки: светлая, с узкой тёмной полосой
        float y = R.y;
        vec3 c = mix(vec3(.30, .31, .34), vec3(.80, .81, .84), smoothstep(-.9, -.15, y));
        c = mix(c, vec3(.05, .05, .06), smoothstep(-.62, -.45, y) * (1. - smoothstep(-.45, -.3, y)));
        c = mix(c, vec3(.98, .98, 1.), smoothstep(.12, .45, y));
        c += vec3(1.) * .8 * smoothstep(.9, .99, dot(R, normalize(vec3(-.45, .65, .6))));
        c -= .35 * smoothstep(.8, .98, dot(R, normalize(vec3(.75, -.15, .65))));   // тёмный боковой отражённый блик
        return clamp(c, 0., 1.);
      }
      vec2 sdAt(vec2 tc) { return texture(uDist, tc).rg; }
      vec4 shade(vec2 p) {
        vec2 q = vec2(p.x, 1. - p.y) * RES - uC;
        float lim = length(uSize) * .5 + 2.;
        if (dot(q, q) > lim * lim) return vec4(0.);
        float c = cos(uAngle), s = sin(uAngle);
        vec2 ql = mat2(c, -s, s, c) * q;
        vec2 tc = ql / uSize + .5;
        if (any(lessThan(tc, vec2(0.))) || any(greaterThan(tc, vec2(1.)))) return vec4(0.);
        vec2 sd = sdAt(tc);
        float cov = clamp(sd.r + .5, 0., 1.);
        if (cov <= 0.) return vec4(0.);
        vec2 tx = 1. / uSize;
        vec2 g = vec2(sdAt(tc + vec2(tx.x, 0.)).g - sdAt(tc - vec2(tx.x, 0.)).g,
                      sdAt(tc + vec2(0., tx.y)).g - sdAt(tc - vec2(0., tx.y)).g) * .5;
        vec3 n = normalize(vec3(-g * 1.8, 1.));                  // проволока — круглая трубка
        vec2 nxy = mat2(c, s, -s, c) * n.xy;                      // свет не вращается вместе со сферой
        vec3 N = normalize(vec3(nxy.x, -nxy.y, n.z));
        vec3 col = env(reflect(vec3(0., 0., -1.), N));
        col *= .92 + .08 * smoothstep(0., 2.5, sd.r);             // лёгкое затемнение кромки
        col += (hash(floor((ql + 500.) * 2.)) - .5) * uGrain;
        return vec4(clamp(col, 0., 1.) * cov, cov);
      }
      void main() {
        vec2 p0, ca; float d; warp(uv, p0, ca, d);
        vec4 g = shade(p0);
        ca *= .12;                                     // на тонкой проволоке аберрация заметнее — ослабляем (~1 px)
        vec4 r = dot(ca, ca) > 0. ? shade(p0 + ca) : g;
        vec4 b = dot(ca, ca) > 0. ? shade(p0 - ca) : g;
        o = vec4(r.r, g.g, b.b, max(max(r.a, g.a), b.a));      // премультиплицированный цвет
      }`;

    const makeCtx = (canvas, fs, premult) => {
      const gl = canvas.getContext('webgl2', { premultipliedAlpha: premult, alpha: premult, antialias: false });
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
      const compile = (type, src) => {
        const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
        return sh;
      };
      const program = (src) => {
        const pr = gl.createProgram();
        gl.attachShader(pr, compile(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, compile(gl.FRAGMENT_SHADER, src));
        gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr);
        if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
        const u = {};
        for (let i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) {
          const name = gl.getActiveUniform(pr, i).name; u[name] = gl.getUniformLocation(pr, name);
        }
        return { pr, u };
      };
      const sim = program(SIM), render = program(fs);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const tex = () => {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      };
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      const sw = Math.round(W * SIM_SCALE), sh = Math.round(H * SIM_SCALE);
      const bufs = [0, 1].map(() => {
        const t = tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, sw, sh, 0, gl.RGBA, gl.HALF_FLOAT, null);
        const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        return { t, fb };
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { gl, sim, render, tex, bufs, sw, sh, cur: 0, dpr, canvas };
    };

    const bgCanvas = root.querySelector('.ap-canvas--bg');
    const fxCanvas = root.querySelector('.ap-canvas--fx');
    let A, B;
    try { A = makeCtx(bgCanvas, RENDER_BG, false); B = makeCtx(fxCanvas, RENDER_GLOBE, true); }
    catch (e) { console.warn(e); A = B = null; }

    // поле расстояний для силуэта сферы (как у фигуры на первом экране)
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
    const blur = (src, w, h, r, passes) => {
      let a = Float32Array.from(src), b = new Float32Array(src.length);
      for (let p = 0; p < passes; p++) {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          let s = 0, n = 0;
          for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < w) { s += a[y * w + xx]; n++; } }
          b[y * w + x] = s / n;
        }
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          let s = 0, n = 0;
          for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < h) { s += b[yy * w + x]; n++; } }
          a[y * w + x] = s / n;
        }
      }
      return a;
    };

    let bgTex, distTex;
    const GLOBE = { w: 260, h: 262, base: Math.PI / 6,
      cx: 357.767 + 130 * Math.cos(Math.PI / 6) - 131 * Math.sin(Math.PI / 6),
      cy: 263.551 + 130 * Math.sin(Math.PI / 6) + 131 * Math.cos(Math.PI / 6) };

    const prepare = async () => {
      await (globeImg.decode ? globeImg.decode().catch(() => {}) : null);
      // фон + сетка
      const c = document.createElement('canvas'); c.width = A.canvas.width; c.height = A.canvas.height;
      const ctx = c.getContext('2d'); ctx.scale(A.dpr, A.dpr);
      const rr = root.getBoundingClientRect();
      ctx.fillStyle = getComputedStyle(root).backgroundColor; ctx.fillRect(0, 0, W, H);
      root.querySelectorAll('.grid i').forEach((el) => {
        const r = el.getBoundingClientRect();
        ctx.fillStyle = getComputedStyle(el).backgroundColor;
        ctx.fillRect(r.left - rr.left, r.top - rr.top, r.width, r.height);
      });
      bgTex = A.tex();
      A.gl.pixelStorei(A.gl.UNPACK_FLIP_Y_WEBGL, true);
      A.gl.texImage2D(A.gl.TEXTURE_2D, 0, A.gl.RGBA, A.gl.RGBA, A.gl.UNSIGNED_BYTE, c);
      // силуэт сферы → поле расстояний (R — точное, G — сглаженное для нормалей)
      const iw = globeImg.naturalWidth, ih = globeImg.naturalHeight;
      const sc = document.createElement('canvas'); sc.width = iw; sc.height = ih;
      const sctx = sc.getContext('2d'); sctx.drawImage(globeImg, 0, 0);
      const px = sctx.getImageData(0, 0, iw, ih).data;
      const inside = new Uint8Array(iw * ih);
      for (let i = 0; i < iw * ih; i++) inside[i] = px[i * 4 + 3] > 140 ? 1 : 0;
      const din = edt(inside, iw, ih, 1), dout = edt(inside, iw, ih, 0);
      const k = iw / GLOBE.w;
      const sdf = new Float32Array(iw * ih);
      for (let i = 0; i < iw * ih; i++) sdf[i] = (inside[i] ? Math.sqrt(din[i]) - .5 : -(Math.sqrt(dout[i]) - .5)) / k;
      const fine = blur(sdf, iw, ih, 1, 2), soft = blur(sdf, iw, ih, 3, 3);
      const rg = new Float32Array(iw * ih * 2);
      for (let i = 0; i < iw * ih; i++) { rg[i * 2] = fine[i]; rg[i * 2 + 1] = soft[i]; }
      distTex = B.tex();
      B.gl.texImage2D(B.gl.TEXTURE_2D, 0, B.gl.RG16F, iw, ih, 0, B.gl.RG, B.gl.FLOAT, rg);
    };

    /* ---------- мышь ---------- */
    const mouse = { x: .5, y: .5, px: .5, py: .5, inside: false };
    window.addEventListener('pointermove', (e) => {
      const r = root.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = 1 - (e.clientY - r.top) / r.height;
      const inside = y >= 0 && y <= 1;
      if (inside && !mouse.inside) { mouse.px = x; mouse.py = y; }
      mouse.x = x; mouse.y = y; mouse.inside = inside;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { mouse.inside = false; });

    const step = (C, uni, extra) => {
      const { gl } = C; const src = C.bufs[C.cur], dst = C.bufs[1 - C.cur];
      gl.useProgram(C.sim.pr); gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, C.sw, C.sh);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.t);
      const su = C.sim.u;
      gl.uniform1i(su.uPrev, 0);
      gl.uniform2f(su.uA, uni.ax, uni.ay); gl.uniform2f(su.uB, uni.bx, uni.by); gl.uniform2f(su.uVel, uni.vx, uni.vy);
      gl.uniform1f(su.uAspect, ASPECT); gl.uniform1f(su.uDt, uni.dt); gl.uniform1f(su.uTime, uni.t);
      gl.uniform1f(su.uRadius, S.radius * .22); gl.uniform1f(su.uStrength, S.strength);
      gl.uniform1f(su.uTail, S.tail); gl.uniform1f(su.uTurb, S.turbulence); gl.uniform1f(su.uActive, uni.active);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      C.cur = 1 - C.cur;
      gl.useProgram(C.render.pr); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, C.canvas.width, C.canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      const ru = C.render.u;
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, dst.t);
      gl.uniform1i(ru.uSim, 1); gl.uniform2f(ru.uTexel, 1 / C.sw, 1 / C.sh);
      gl.uniform1f(ru.uTime, uni.t); gl.uniform1f(ru.uDistort, S.distortion);
      gl.uniform1f(ru.uTurb, S.turbulence); gl.uniform1f(ru.uChroma, S.chroma);
      extra(gl, ru);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    let last = performance.now(), visible = false, ready = false, raf = 0;
    const frame = (now) => {
      raf = 0;
      const dt = Math.min((now - last) / 1000, 1 / 20); last = now;
      const g = applyParallax(dt);
      if (ready) {
        const len = Math.hypot((mouse.x - mouse.px) * ASPECT, mouse.y - mouse.py);
        const speed = len / Math.max(dt, 1e-3);
        const active = mouse.inside ? Math.min(len * W / 6, 1) : 0;
        const mag = .6 + Math.min(speed, 2) * .45;
        const uni = { ax: mouse.px, ay: mouse.py, bx: mouse.x, by: mouse.y, dt, t: now / 1000, active,
          vx: len ? (mouse.x - mouse.px) * ASPECT / len * mag / ASPECT : 0, vy: len ? (mouse.y - mouse.py) / len * mag : 0 };
        mouse.px = mouse.x; mouse.py = mouse.y;
        step(A, uni, (gl, u) => {
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, bgTex);
          gl.uniform1i(u.uBg, 0); gl.uniform1f(u.uBloom, S.bloom);
        });
        step(B, uni, (gl, u) => {
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, distTex);
          gl.uniform1i(u.uDist, 0);
          gl.uniform2f(u.uC, GLOBE.cx + g, GLOBE.cy); gl.uniform2f(u.uSize, GLOBE.w, GLOBE.h);
          gl.uniform1f(u.uAngle, GLOBE.base + (now / 1000) * Math.PI * 2 / S.spin);
          gl.uniform1f(u.uGrain, S.grain);
        });
      }
      if (visible) raf = requestAnimationFrame(frame);
    };
    new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
    }).observe(root);

    if (A && B) {
      prepare().then(() => {
        ready = true;
        root.classList.add('is-gl');   // показываем canvas, прячем DOM-сферу
      }).catch((e) => console.warn(e));
    }
  })();
