/* LiTT · página pública · núcleo
   Sin dependencias. Cada escena se engancha sola a su sección. */
(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
/* carpeta de las imágenes: nada en el prototipo, «/portada/» en el sitio */
const RAIZ = document.currentScript?.dataset.raiz || "";
const T = window.T, ARTE = window.ARTE;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mezcla = (a, b, t) => a + (b - a) * t;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const quietud = matchMedia("(prefers-reduced-motion: reduce)");
const quieto = () => quietud.matches;
const U = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--u"));
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const COLOR = { tinta: [21, 26, 38], papel: [236, 236, 230], azul: [35, 64, 232], rojo: [244, 65, 47], ambar: [255, 178, 30] };

/* Con la escala de Windows al 125 o 150 %, 3 px de CSS no son píxeles enteros de pantalla:
   se ajusta --u al valor más cercano que sí lo sea, y la letra de la máquina también. */
function pixelExacto() {
  const d = devicePixelRatio || 1, r = document.documentElement.style, base = innerWidth <= 860 ? 2 : 3;
  const entero = Math.abs(base * d - Math.round(base * d)) < 0.01;
  if (entero) r.removeProperty("--u"); else r.setProperty("--u", Math.max(1, Math.round(base * d)) / d + "px");
}
pixelExacto(); addEventListener("resize", pixelExacto);

/* corre fn(t) por cuadro solo mientras el elemento está a la vista y la pestaña activa */
function enVista(el, fn, margen = "80px") {
  let id = 0, viendo = false;
  const paso = (t) => { id = 0; if (!viendo) return; if (fn(t) !== false) id = requestAnimationFrame(paso); };
  const despierta = () => { if (viendo && !id) id = requestAnimationFrame(paso); };
  new IntersectionObserver((es) => { viendo = es[0].isIntersecting; viendo ? despierta() : cancelAnimationFrame(id), viendo || (id = 0); }, { rootMargin: margen }).observe(el);
  return despierta;
}
/* avisa una vez cuando algo entra en pantalla */
function alVer(el, fn, umbral = 0.35) {
  const o = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { o.disconnect(); fn(); } }, { threshold: umbral });
  o.observe(el);
}

/* ───────── el puntero, uno para toda la página ───────── */
const puntero = { x: innerWidth * 0.3, y: innerHeight * 0.4, visto: false };
const oyentes = new Set();
addEventListener("pointermove", (e) => { puntero.x = e.clientX; puntero.y = e.clientY; puntero.visto = true; oyentes.forEach((f) => f()); }, { passive: true });
addEventListener("pointerdown", (e) => { puntero.x = e.clientX; puntero.y = e.clientY; puntero.visto = true; oyentes.forEach((f) => f()); }, { passive: true });

/* ───────── el acta: solo admite renglones nuevos ─────────
   Vive en memoria. No se guarda ni se envía. */
const Acta = (() => {
  const renglones = [];
  const subs = new Set();
  const hora = () => new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  renglones.push(Object.freeze({ n: 1, hora: hora(), texto: "Compareció en esta página.", tipo: "" }));
  return Object.freeze({
    anota(texto, tipo = "") {
      const r = Object.freeze({ n: renglones.length + 1, hora: hora(), texto, tipo });
      renglones.push(r);
      subs.forEach((f) => f(r));
      return r;
    },
    una(clave, texto, tipo) { if (Acta.dichas.has(clave)) return; Acta.dichas.add(clave); return Acta.anota(texto, tipo); },
    dichas: new Set(),
    todo: () => renglones.slice(),
    oye(f) { subs.add(f); },
  });
})();

/* lo que el visitante fue decidiendo: con eso se contestan las seis al final */
const Visita = (() => {
  const v = { cita: 0, postura: null, asignada: false, dec: [], app: "", sede: "beta", modelo: "claude", aviso: null }, subs = new Set();
  return { pon(o) { Object.assign(v, o); subs.forEach((f) => f(v)); }, oye(f) { subs.add(f); f(v); } };
})();

/* ───────── trama ordenada para lo que se mueve ───────── */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/* Un relieve que se ilumina con el puntero: lee el gris con alfa, le saca volumen
   y lo vuelve a tramar en una sola tinta. */
async function relieve(lienzo, src, { color, papel = null, hondo = 26, funde = null }) {
  const im = new Image(); im.src = src;
  await im.decode();
  const w = im.naturalWidth, h = im.naturalHeight, n = w * h;
  lienzo.width = w; lienzo.height = h;
  const ctx = lienzo.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(im, 0, 0);
  const d = ctx.getImageData(0, 0, w, h).data;
  const gris = new Float32Array(n), m = new Uint8Array(n);
  for (let i = 0; i < n; i++) { m[i] = d[i * 4 + 3] > 128 ? 1 : 0; gris[i] = d[i * 4] / 255; }
  /* distancia al borde en dos pasadas: la cúpula del busto */
  const dist = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; dist[i] = !m[i] ? 0 : Math.min(x ? dist[i - 1] + 1 : 1, y ? dist[i - w] + 1 : 1, x && y ? dist[i - w - 1] + 1.41 : 1); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (m[i]) dist[i] = Math.min(dist[i], x < w - 1 ? dist[i + 1] + 1 : 1, y < h - 1 ? dist[i + w] + 1 : 99, x < w - 1 && y < h - 1 ? dist[i + w + 1] + 1.41 : 99); }
  let max = 1; for (let i = 0; i < n; i++) max = Math.max(max, dist[i]);
  let alt = new Float32Array(n);
  for (let i = 0; i < n; i++) alt[i] = Math.sqrt(clamp(dist[i] / (max * 0.85), 0, 1)) * hondo;
  for (let k = 0; k < 3; k++) { const b = new Float32Array(n); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, c = 0; for (let j = -1; j <= 1; j++) for (let i2 = -1; i2 <= 1; i2++) { const X = x + i2, Y = y + j; if (X >= 0 && X < w && Y >= 0 && Y < h) { s += alt[Y * w + X]; c++; } } b[y * w + x] = s / c; } alt = b; }
  const nx = new Float32Array(n), ny = new Float32Array(n), nz = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, A = (X, Y) => { const j = clamp(Y, 0, h - 1) * w + clamp(X, 0, w - 1); return alt[j] + gris[j] * 5.5; };
    const gx = (A(x + 1, y) - A(x - 1, y)) / 2, gy = (A(x, y + 1) - A(x, y - 1)) / 2, r = Math.hypot(gx, gy, 1);
    nx[i] = -gx / r; ny[i] = -gy / r; nz[i] = 1 / r;
  }
  const sal = ctx.createImageData(w, h), px = sal.data;
  return {
    w, h,
    /* lx, ly: luz de -1 a 1 */
    pinta(lx, ly, fuerza = 1) {
      const lz = 0.55, r = Math.hypot(lx, ly, lz), a = lx / r, b = ly / r, c = lz / r;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, o = i * 4;
        if (!m[i]) { px[o + 3] = 0; continue; }
        const luz = clamp(nx[i] * a + ny[i] * b + nz[i] * c, 0, 1);
        const v = clamp((gris[i] * 0.5 + 0.06) + (luz - 0.42) * 1.05 * fuerza, 0, 1);
        /* funde: de qué renglón a cuál se deshace la figura */
        if (funde && y > funde[0] && 1 - (y - funde[0]) / (funde[1] - funde[0]) < BAYER[(y & 3) * 4 + ((x + 1) & 3)]) { px[o + 3] = 0; continue; }
        const prende = v > BAYER[(y & 3) * 4 + (x & 3)] * 0.94 + 0.03;
        const t = papel ? (prende ? papel : color) : color;
        px[o] = t[0]; px[o + 1] = t[1]; px[o + 2] = t[2]; px[o + 3] = papel ? 255 : prende ? 255 : 0;
      }
      ctx.putImageData(sal, 0, 0);
    },
  };
}
/* une un relieve al puntero, con inercia corta */
function luzViva(lienzo, src, opc) {
  relieve(lienzo, src, opc).then((r) => {
    let x = -0.5, y = -0.6, px = 9, py = 9;
    const despierta = enVista(lienzo, () => {
      const c = lienzo.getBoundingClientRect();
      const mx = clamp((puntero.x - (c.left + c.width / 2)) / (innerWidth * 0.45), -1.3, 1.3);
      const my = clamp((puntero.y - (c.top + c.height * 0.4)) / (innerHeight * 0.55), -1.3, 1.3);
      x = quieto() ? mx : mezcla(x, mx, 0.16); y = quieto() ? my : mezcla(y, my, 0.16);
      if (Math.abs(x - px) + Math.abs(y - py) > 0.012) { r.pinta(x, y); px = x; py = y; return; }
      return Math.abs(mx - x) + Math.abs(my - y) > 0.012 ? undefined : false;
    });
    r.pinta(x, y);
    oyentes.add(despierta);
    addEventListener("scroll", despierta, { passive: true });
  }).catch(() => {});
}
