  /* ───────── FAQ: искажение фона и сетки следом мыши (как на первом экране) ─────────
     Фон #fafafa и сетка рисуются прямо в шейдере. Canvas фиксированной высоты (с запасом
     под все раскрытые ответы), секция его обрезает — при раскрытии ответа ничего не пересоздаётся
     и не мигает. */
  (() => {
    const S = { radius: 0.23, strength: 0.6, turbulence: 0.45, bloom: 0.35, tail: 0.5, distortion: 0.3, chroma: 0.004 };
    const root = document.querySelector('.faq');
    const canvas = root && root.querySelector('.faq-bg');
    if (!canvas || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const SIM_SCALE = 0.25, REF_H = 794;          // размеры следа в пикселях — как на первом экране (высота 794)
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
    const RENDER = `#version 300 es
      precision highp float;
      in vec2 uv; out vec4 o;
      uniform vec2 uRes; uniform float uBloom, uK;
      ${NOISE}
      ${WARP}
      const vec3 BG = vec3(250.) / 255.;
      const vec3 LINE = vec3(32.) / 255.;
      // сетка: вертикали через 159.889px (от 0), горизонтали через 159px (от 141px), линии 1px, 10%
      float grid(vec2 uvp) {
        vec2 px = vec2(uvp.x, 1. - uvp.y) * uRes;
        float gx = mod(px.x, 159.889), gy = mod(px.y - 141., 159.);
        float lx = 1. - smoothstep(0., 1., min(gx, 159.889 - gx + 1.) - .5);
        float ly = px.y < 141. ? 0. : 1. - smoothstep(0., 1., min(gy, 159. - gy + 1.) - .5);
        return max(lx, ly) * .1;
      }
      vec3 shade(vec2 p) { return mix(BG, LINE, grid(p)); }
      void main() {
        vec2 p0, ca; float d; warp(uv, p0, ca, d);
        vec3 col = vec3(shade(p0 + ca).r, shade(p0).g, shade(p0 - ca).b);
        o = vec4(min(col + vec3(smoothstep(0., 1., d) * uBloom * .18), 1.), 1.);
      }`;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) return;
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
    let sim, render;
    try { sim = program(SIM); render = program(RENDER); } catch (e) { console.warn(e); return; }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const W = 1440, H = 1600;                       // запас по высоте; лишнее обрезает секция
    let sw = 1, sh = 1, bufs = [], cur = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const setup = () => {                       // размер canvas и буферов следа — под текущую высоту секции
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      sw = Math.max(1, Math.round(W * SIM_SCALE)); sh = Math.max(1, Math.round(H * SIM_SCALE));
      bufs.forEach((b) => { gl.deleteTexture(b.t); gl.deleteFramebuffer(b.fb); });
      bufs = [0, 1].map(() => {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, sw, sh, 0, gl.RGBA, gl.HALF_FLOAT, null);
        const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        return { t, fb };
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };
    setup();

    const mouse = { x: .5, y: .5, px: .5, py: .5, inside: false };
    window.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect(), s = root.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = 1 - (e.clientY - r.top) / r.height;
      const inside = e.clientX >= s.left && e.clientX <= s.right && e.clientY >= s.top && e.clientY <= s.bottom;
      if (inside && !mouse.inside) { mouse.px = x; mouse.py = y; }
      mouse.x = x; mouse.y = y; mouse.inside = inside;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { mouse.inside = false; });

    let last = performance.now(), visible = false, raf = 0, shown = false;
    const frame = (now) => {
      raf = 0;
      const dt = Math.min((now - last) / 1000, 1 / 20); last = now;
      const A = W / H, K = H / REF_H;            // K — перевод «экранных» размеров следа в долю высоты секции
      const len = Math.hypot((mouse.x - mouse.px) * A, mouse.y - mouse.py);
      const speed = len / Math.max(dt, 1e-3);
      const active = mouse.inside ? Math.min(len * H / 6, 1) : 0;
      const mag = (.6 + Math.min(speed * K, 2) * .45) / K;
      const src = bufs[cur], dst = bufs[1 - cur];
      gl.useProgram(sim.pr); gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, sw, sh);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.t);
      const su = sim.u;
      gl.uniform1i(su.uPrev, 0);
      gl.uniform2f(su.uA, mouse.px, mouse.py); gl.uniform2f(su.uB, mouse.x, mouse.y);
      gl.uniform2f(su.uVel, len ? (mouse.x - mouse.px) * A / len * mag / A : 0, len ? (mouse.y - mouse.py) / len * mag : 0);
      gl.uniform1f(su.uAspect, A); gl.uniform1f(su.uDt, dt); gl.uniform1f(su.uTime, now / 1000);
      gl.uniform1f(su.uRadius, S.radius * .22 / K); gl.uniform1f(su.uStrength, S.strength);
      gl.uniform1f(su.uTail, S.tail); gl.uniform1f(su.uTurb, S.turbulence); gl.uniform1f(su.uActive, active);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      cur = 1 - cur; mouse.px = mouse.x; mouse.py = mouse.y;
      gl.useProgram(render.pr); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      const ru = render.u;
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, dst.t);
      gl.uniform1i(ru.uSim, 1); gl.uniform2f(ru.uTexel, 1 / sw, 1 / sh);
      gl.uniform1f(ru.uTime, now / 1000); gl.uniform1f(ru.uDistort, S.distortion / K);
      gl.uniform1f(ru.uTurb, S.turbulence); gl.uniform1f(ru.uChroma, S.chroma / K);
      gl.uniform2f(ru.uRes, W, H); gl.uniform1f(ru.uBloom, S.bloom);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!shown) { shown = true; root.classList.add('is-bg-gl'); }
      if (visible) raf = requestAnimationFrame(frame);
    };
    new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
    }).observe(root);
  })();
