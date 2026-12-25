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

/* ───────── barra de menú ───────── */
function barra() {
  const b = $(".barra"), boton = $(".boton-menu", b), reloj = $(".reloj", b);
  const hora = () => {
    const h = new Date();
    reloj.textContent = h.toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "") + "  " + h.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });
    reloj.dateTime = h.toISOString();
  };
  hora(); setInterval(hora, 15000);
  const abre = (si) => { b.classList.toggle("abierta", si); boton.setAttribute("aria-expanded", si); };
  boton.addEventListener("click", () => abre(!b.classList.contains("abierta")));
  $$("nav a", b).forEach((a) => a.addEventListener("click", () => abre(false)));
  addEventListener("keydown", (e) => { if (e.key === "Escape" && b.classList.contains("abierta")) { abre(false); boton.focus(); } });
  document.addEventListener("pointerdown", (e) => { if (!b.contains(e.target)) abre(false); });
  /* la sección en la que estás */
  const enlaces = new Map($$("nav a", b).map((a) => [a.hash.slice(1), a]));
  const vistas = new Map();
  const o = new IntersectionObserver((es) => {
    es.forEach((e) => vistas.set(e.target.id, e.isIntersecting));
    let actual = null; enlaces.forEach((a, id) => { if (vistas.get(id)) actual = id; });
    enlaces.forEach((a, id) => (id === actual ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
  }, { rootMargin: "-45% 0px -50% 0px" });
  enlaces.forEach((_, id) => { const s = document.getElementById(id); if (s) o.observe(s); });
}

/* ───────── portada: la computadora se juega. Tres disquetes, tres casos, tres juegos ───────── */
const FUENTES = {
  bodega: {
    1: { donde: "src1.donde", pag: "src1.pag", html: "Septiembre 2026. Renta mensual, $48,500.00. <mark>Sin pago.</mark><br>Octubre 2026. Renta mensual, $48,500.00. <mark>Sin pago.</mark>" },
    2: { donde: "src2.donde", pag: "src2.pag", html: "<mark>La falta de pago de dos o más mensualidades de renta</mark> será causa de rescisión del presente contrato, <mark>sin necesidad de declaración judicial.</mark>" },
    3: { donde: "src3.donde", pag: "src3.pag", html: "…la Arrendataria pagará <mark>un interés moratorio del 3% (tres por ciento) mensual</mark> sobre las cantidades vencidas, desde la fecha de su vencimiento y hasta su pago total." },
  },
  suministro: { marcas: { donde: "sum.donde", pag: "sum.pag", html: "Pago a <del>30</del> <ins>90</ins> días. Pena por entrega tardía: 1&nbsp;% del pedido por <del>semana</del> <ins>día</ins>." } },
  marca: { 1: { donde: "mar.donde", pag: "mar.pag", html: "La declaración se presentará ante el Instituto durante <mark>los tres meses posteriores, contados a partir de que se cumpla el tercer año de haberse otorgado el registro.</mark>" } },
};

function portada() {
  const compu = $("#compu"), tubo = $("#crt"), crt = $(".cuadro", tubo), mazo = $("#mazo"), ranura = $("#ranura"), expulsa = $("#expulsa"), pista = $("#pista"), hoja = $("#hoja-cita");
  const discos = $$(".disco", mazo), jugados = new Set();
  let turno = 0;                 /* invalida lo que se estaba escribiendo si cambia la pantalla */
  let fila = [...discos];        /* la pila, del que sigue al de hasta atrás */
  let dentro = null, ocupada = false;
  const abiertas = new Set();
  const caso = () => dentro?.dataset.caso;
  const pendientes = () => discos.filter((d) => d !== dentro && !jugados.has(d.dataset.caso));

  const conCitas = (s) => esc(s).replace(/\[(\d)\]/g, '<button class="cita" type="button" data-cita="$1" aria-label="Cita $1. Abrir el documento">$1</button>');

  /* escribe el HTML letra por letra sin mover el renglón: todo el texto ocupa su lugar desde el principio */
  async function teclea(p, html, v = 11) {
    const mio = turno;
    p.innerHTML = html;
    if (quieto()) return true;
    const nodos = []; const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) nodos.push(w.currentNode);
    const letras = [];
    nodos.forEach((t) => {
      const f = document.createDocumentFragment();
      t.textContent.split(/(\s+)/).forEach((pal) => {
        if (!pal) return;
        if (/^\s+$/.test(pal)) { f.append(pal); return; }
        const s = document.createElement("span"); s.style.cssText = "visibility:hidden"; s.textContent = pal; f.append(s); letras.push(s);
      });
      t.replaceWith(f);
    });
    $$(".cita", p).forEach((c) => (c.style.visibility = "hidden"));
    for (const s of letras) {
      if (mio !== turno) return false;
      s.style.visibility = ""; const c = s.closest(".cita"); if (c) c.style.visibility = "";
      await espera(v * Math.max(2, s.textContent.length));
    }
    return mio === turno;
  }
  const linea = (html = "", clase = "") => { const p = document.createElement("p"); p.className = clase; p.innerHTML = html; crt.append(p); return p; };
  const limpia = (escena = "") => { turno++; compu.classList.remove("lee"); crt.replaceChildren(); crt.dataset.escena = escena; return turno; };
  const boton = (texto, fn, clase = "bot") => { const b = document.createElement("button"); b.type = "button"; b.className = clase; b.textContent = texto; b.addEventListener("click", fn); return b; };
  const fila2 = (...bs) => { const d = document.createElement("div"); d.className = "fin"; d.append(...bs); crt.append(d); return d; };
  const sacar = () => boton(T["crt.sacar"], () => saca());
  /* con teclado o lector de pantalla, el foco perdido pasa a lo que sigue; con ratón o dedo no hace falta */
  let teclado = false;
  addEventListener("pointerdown", () => (teclado = false), true);
  addEventListener("click", (e) => { if (!e.detail) teclado = true; }, true);
  const enfoca = (el) => { const a = document.activeElement; if (teclado && (!a || a === document.body || !a.getClientRects().length || getComputedStyle(a).visibility === "hidden")) el?.focus({ preventScroll: true }); };
  /* flechas para elegir, como en una terminal */
  const opciones = (lista) => {
    const d = document.createElement("div"); d.className = "ops";
    lista.forEach(([t, fn], i) => { const b = boton(t, fn, "op" + (i ? "" : " sel")); d.append(b); });
    d.addEventListener("keydown", (e) => {
      const bs = $$("button", d), i = bs.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length].focus(); }
    });
    crt.append(d); return d;
  };

  /* ── sin disco: espera ── */
  const busto = document.createElement("canvas"); busto.className = "busto"; busto.setAttribute("aria-hidden", "true");
  luzViva(busto, RAIZ + "art/luz-crt.png", { color: COLOR.ambar, hondo: 22 });
  function enEspera() {
    limpia("espera"); delete tubo.dataset.caso; compu.classList.add("espera");
    const quedan = pendientes().length;
    crt.append(busto); linea("<b>" + esc(T[!jugados.size ? "crt.espera" : quedan ? "crt.otro" : "crt.nomas"]) + '</b><i class="cursor"></i>', "espera");
    if (!quedan) { const a = document.createElement("a"); a.className = "bot"; a.href = $(".portada .tecla").href; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = T["hero.cta"]; fila2(a); }
    hoja.hidden = true; abiertas.clear(); pista.hidden = !quedan;
  }
  /* ── lee el disco ── */
  const CASOS = {
    bodega: { lee: "crt.lee", docs: ["crt.doc1", "crt.doc2", "crt.doc3"], juega: quien },
    suministro: { lee: "sum.lee", docs: ["sum.doc1", "sum.doc2"], barras: 2, juega: compara },
    marca: { lee: "mar.lee", docs: ["mar.doc1"], juega: calendario },
  };
  async function lee() {
    const c = CASOS[caso()], mio = limpia("lee"), N = 18, barras = c.barras || 1; compu.classList.remove("espera"); compu.classList.add("lee"); tubo.dataset.caso = caso();
    linea(esc(T[c.lee]));
    const bs = Array.from({ length: barras }, () => linea("", "avance")), docs = linea("", "tenue docs"), tope = N + (barras - 1) * 4;
    for (let i = 0; i <= tope; i++) {
      if (mio !== turno) return;
      bs.forEach((b, k) => { const v = clamp(i - k * 4, 0, N); b.textContent = "█".repeat(v) + "░".repeat(N - v); });
      const k = i / 5 - 1; if (Number.isInteger(k) && c.docs[k]) { if (k) docs.append(document.createElement("br")); docs.append(T[c.docs[k]]); }
      await espera(quieto() ? 0 : i % 5 === 4 ? 150 : 46);
    }
    await espera(260);
    if (mio === turno) c.juega();
  }
  /* ── se acabó el caso (cuenta como leído desde que aparece el resultado): invita al que sigue ── */
  function termina() {
    expulsa.classList.add("toca");
    if (!pendientes().length) return;
    $("span", pista).textContent = T["hero.pista2"]; pista.hidden = false;
    const sigue = fila[0]; sigue.classList.add("llama"); setTimeout(() => sigue.classList.remove("llama"), 1100);
  }

  /* ═════ 1 · Bodega Tlalnepantla: pregunta, revisa las citas y firma ═════ */
  function quien() {
    limpia("quien");
    linea("► " + esc(T["crt.pregunta"]), "tenue");
    linea("&nbsp;"); linea(esc(T["crt.quien"]));
    const o = opciones([[T["crt.quienA"], () => { Acta.anota("Metió el expediente Bodega Tlalnepantla y preguntó como abogado."); responde(); }],
      [T["crt.quienB"], () => { Acta.anota("Metió el expediente Bodega Tlalnepantla y preguntó como pasante."); tuTurno(); }]]);
    enfoca($("button", o));
  }
  /* el pasante se la juega primero */
  function tuTurno() {
    limpia("turno");
    linea("► " + esc(T["crt.pregunta"]), "tenue"); linea("&nbsp;"); linea(esc(T["crt.turno"]));
    const elige = (r) => () => { Acta.anota(r === "A" ? "Como pasante, dijo que sí se puede rescindir." : "Como pasante, dijo que con dos rentas no alcanzaba."); responde(r); };
    const o = opciones([[T["crt.opA"], elige("A")], [T["crt.opB"], elige("B")]]);
    $("button", o).focus({ preventScroll: true });
  }
  /* la respuesta, con citas que se abren */
  async function responde(postura) {
    limpia("respuesta"); if (postura) jugados.add(caso());
    linea("► " + esc(T["crt.pregunta"]), "tenue");
    const ok = await teclea(linea(), conCitas(T["crt.respuesta"]));
    if (!ok) return;
    if (postura) {
      const ok2 = await teclea(linea("", "privada"), conCitas(T[postura === "A" ? "crt.parte" : "crt.distinto"]));
      if (!ok2) return;
      fila2(Object.assign(document.createElement("span"), { textContent: T["crt.privado"], className: "tenue" }));
      invita(); termina(); return;
    }
    if (!(await teclea(linea("", "tenue"), esc(T["crt.verificado"])))) return;
    fila2(Object.assign(document.createElement("span"), { textContent: T["crt.firma"] }), boton(T["crt.firmar"], firma));
    invita();
  }
  function invita() { const c = $(".cita", crt); if (c && !abiertas.size) c.classList.add("invita"); }
  function firma() {
    if (!abiertas.size) {
      limpia("aviso");
      linea(esc(T["crt.sinleer"]));
      fila2(boton(T["crt.volver"], () => responde()), boton(T["crt.igual"], () => { Acta.anota("Firmó sin abrir ninguna cita."); firmado(); }));
      $("button", crt).focus({ preventScroll: true });
      return;
    }
    Acta.anota("Abrió " + (abiertas.size === 1 ? "una cita" : abiertas.size + " citas") + " y firmó la respuesta.");
    firmado();
  }
  async function firmado() {
    limpia("firmado"); jugados.add(caso());
    if (!(await teclea(linea(), esc(T["crt.firmado"]), 16))) return;
    const f = fila2(sacar(), boton(T["crt.otra"], () => { hoja.hidden = true; abiertas.clear(); quien(); }));
    termina(); enfoca($("button", f));
  }

  /* ═════ 2 · Suministro final final: regresó «sin cambios» y trae dos ═════ */
  function compara() {
    limpia("compara");
    const [, dicho, pide] = T["sum.regla"].match(/^(.*?[.!?]»?)\s+(.*)$/), dice = linea(esc(dicho));
    /* los dos textos parten en el mismo lugar, para leerlos renglón contra renglón */
    linea('<i class="de">' + esc(T["sum.tu"]) + "</i>" + T["sum.tuyo"].map((r) => "<span>" + esc(r) + "</span>").join(""), "clausula");
    const suyo = linea('<i class="de">' + esc(T["sum.ellos"]) + "</i>", "clausula ellos");
    const pie = fila2(Object.assign(document.createElement("span"), { textContent: pide }));
    let faltan = 0, primera = true;
    T["sum.trozos"].forEach((renglon) => {
      const r = document.createElement("span"); suyo.append(r);
      renglon.split("|").forEach((t, i) => {
        const malo = t[0] === "*"; if (malo) faltan++; if (i) r.append(" ");
        r.append(boton(malo ? t.slice(1) : t, (e) => {
          const b = e.currentTarget; if (b.classList.contains("hallado")) return;
          if (primera) { primera = false; pie.replaceChildren(boton(T["sum.rindo"], () => compara2(false))); }
          if (!malo) { dice.textContent = T["sum.igual"]; b.classList.remove("igual"); void b.offsetWidth; b.classList.add("igual"); return; }
          b.classList.add("hallado"); b.setAttribute("aria-pressed", "true"); faltan--; dice.textContent = T["sum.falta"];
          if (!faltan) { const mio = turno; $$("button", crt).forEach((x) => (x.disabled = true)); espera(quieto() ? 0 : 420).then(() => { if (mio === turno) compara2(true); }); }
        }, "trozo"));
      });
    });
    enfoca($(".trozo", crt));
  }
  async function compara2(solo) {
    limpia("diferencias"); jugados.add(caso());
    Acta.anota(solo ? "Metió el expediente Suministro final final y halló los dos cambios que venían «sin cambios»." : "Metió el expediente Suministro final final y se rindió. Traía dos cambios.");
    linea(esc(T[solo ? "sum.bien" : "sum.mal"]), "tenue");
    if (!(await teclea(linea("", "aire"), esc(T["sum.litt"])))) return;
    const f = fila2(boton(T["sum.ver"], () => abre("marcas")), sacar());
    termina(); enfoca($("button", f));
  }

  /* ═════ 3 · Marca Litispendencia: ¿qué hoja del calendario? ═════ */
  const MES = { MAR: "marzo", JUN: "junio" };
  function calendario() {
    limpia("calendario");
    linea(esc(T["mar.pregunta"]));
    const d = document.createElement("div"); d.className = "hojitas";
    T["mar.hojas"].forEach((t, i) => {
      const [mes, año] = t.split(" "), b = boton("", () => calendario2(i), "hojita");
      b.innerHTML = `<i>${mes}</i><b>14</b><u>${año}</u>`; b.setAttribute("aria-label", `14 de ${MES[mes] || mes} de ${año}`); d.append(b);
    });
    crt.append(d); enfoca($("button", d));
  }
  async function calendario2(i) {
    const mio = limpia("cuenta"), bien = i === 1; jugados.add(caso());
    Acta.anota(bien ? "Metió el expediente Marca Litispendencia y atinó al último día para declarar el uso." : "Metió el expediente Marca Litispendencia y eligió una fecha que no era.");
    linea(esc(T[["mar.mal1", "mar.bien", "mar.mal2"][i]]));
    const dl = document.createElement("dl"), c = T["mar.cuenta"]; dl.className = "cuenta"; crt.append(dl);
    const rs = [0, 2, 4].map((k) => { const r = document.createElement("div"); r.innerHTML = "<dt>" + esc(c[k]) + "</dt><dd>" + esc(c[k + 1]) + "</dd>"; r.style.visibility = quieto() ? "" : "hidden"; dl.append(r); return r; });
    for (const r of rs) { await espera(quieto() ? 0 : 340); if (mio !== turno) return; r.style.visibility = ""; }
    await espera(quieto() ? 0 : 260); if (mio !== turno) return;
    if (!(await teclea(linea(), conCitas(T["mar.regla"])))) return;
    const f = fila2(sacar()); invita(); termina(); enfoca($("button", f));
  }

  /* la hoja con la fuente sale debajo de la computadora */
  function abre(n) {
    const f = FUENTES[caso()]?.[n]; if (!f) return;
    abiertas.add(n); $$(".cita", crt).forEach((c) => { c.classList.remove("invita"); c.classList.toggle("vista", c.dataset.cita === n); });
    const num = $(".num", hoja); num.textContent = n; num.hidden = isNaN(n);
    $(".donde", hoja).textContent = T[f.donde]; $(".pag", hoja).textContent = T[f.pag]; $(".pasaje", hoja).innerHTML = f.html;
    const abierta = !hoja.hidden; hoja.hidden = false;
    if (!quieto()) hoja.animate(abierta ? [{ transform: "translateY(14px)" }, { transform: "none" }] : [{ clipPath: "inset(0 0 100% 0)", transform: "translateY(-60px)" }, { clipPath: "inset(-20px -20px -20px -20px)", transform: "none" }], { duration: abierta ? 160 : 420, easing: abierta ? "cubic-bezier(.22,.8,.24,1)" : "steps(9, end)" });
    Acta.una(caso() + n, isNaN(n) ? "Abrió las marcas de " + T[f.donde] + "." : "Abrió la cita [" + n + "]: " + T[f.donde] + ", " + T[f.pag] + ".");
  }
  crt.addEventListener("click", (e) => { const c = e.target.closest(".cita"); if (c) abre(c.dataset.cita); });
  $(".cierra", hoja).addEventListener("click", () => { hoja.hidden = true; $$(".cita", crt).forEach((c) => c.classList.remove("vista")); ($(".cita", crt) || $("button", crt))?.focus({ preventScroll: true }); });

  /* ───── el disco entra y sale por la ranura ───── */
  /* adelante lo que falta por jugar; atrás, lo ya leído */
  const acomoda = () => { fila.sort((a, z) => jugados.has(a.dataset.caso) - jugados.has(z.dataset.caso)); fila.forEach((d, i) => (d.dataset.lugar = i)); };
  const enRanura = (d) => { const r = ranura.getBoundingClientRect(), m = mazo.getBoundingClientRect(); return { x: r.left + r.width / 2 - d.offsetWidth / 2 - m.left, y: r.top + r.height / 2 - m.top, h: d.offsetHeight }; };
  /* lo que ya cruzó la ranura deja de verse */
  const pose = (p, v) => ({ transform: `translate(${p.x}px, ${p.y - p.h * v}px) rotate(0deg)`, clipPath: `inset(${v * 100}% -20px -20px -20px)` });
  const sacude = () => { const u = U(); if (!quieto()) compu.animate([{ transform: "translate(0,0)" }, { transform: `translate(${u}px,0)` }, { transform: `translate(0,${u}px)` }, { transform: "translate(0,0)" }], { duration: 120, easing: "steps(3)" }); };
  const quita = (d) => d.getAnimations({ subtree: true }).forEach((a) => a.cancel());
  const ocupa = (si) => { ocupada = si; mazo.classList.toggle("ocupada", si); };

  async function mete(d) {
    if (ocupada || d === dentro) return;
    ocupa(true); hoja.hidden = true; pista.hidden = true; if (dentro) limpia(); abiertas.clear();
    /* se queda donde lo soltaste mientras sale el que estaba dentro */
    const desde = getComputedStyle(d).transform; d.classList.remove("jala", "llama"); d.classList.add("viaja"); d.style.transition = "none"; d.style.transform = desde;
    fila = fila.filter((x) => x !== d);
    if (dentro) await bota(dentro); else acomoda();
    if (!quieto()) {
      const p = enRanura(d);
      await d.animate([{ transform: desde }, { transform: pose(p, 0).transform }], { duration: 420, easing: "cubic-bezier(.32,.72,0,1)", fill: "forwards" }).finished;
      await d.animate([pose(p, 0), pose(p, 1)], { duration: 380, easing: "steps(12, end)", fill: "forwards" }).finished;
    }
    quita(d); d.classList.remove("viaja"); d.classList.add("dentro"); d.style.transform = ""; d.style.transition = "";
    dentro = d; compu.classList.add("puesto"); expulsa.hidden = false; sacude(); ocupa(false);
    lee();
  }
  /* sale por la ranura y se va hasta atrás; termina en cuanto la ranura queda libre */
  async function bota(d) {
    const listo = jugados.has(d.dataset.caso), sello = $(".leido", d), nuevo = listo && !d.classList.contains("ya");
    dentro = null; expulsa.hidden = true; expulsa.classList.remove("toca"); compu.classList.remove("puesto");
    fila.push(d); acomoda(); d.style.transition = "none"; d.classList.remove("dentro"); if (listo) d.classList.add("ya");
    if (quieto()) { d.style.transition = ""; return; }
    d.classList.add("viaja"); const casa = getComputedStyle(d).transform, p = enRanura(d); sacude();
    if (nuevo) sello.animate([{ opacity: 0, transform: "scale(1.8)" }, { opacity: 1, transform: "none" }], { duration: 120, delay: 470, easing: "steps(3, end)", fill: "backwards" });
    await d.animate([pose(p, 1), pose(p, .45)], { duration: 130, easing: "steps(4, end)", fill: "forwards" }).finished;
    await d.animate([pose(p, .45), pose(p, 0)], { duration: 190, delay: 90, easing: "steps(6, end)", fill: "forwards" }).finished;
    d.animate([{ transform: pose(p, 0).transform }, { transform: casa }], { duration: 440, delay: nuevo ? 260 : 0, easing: "cubic-bezier(.32,.72,0,1)", fill: "both" }).finished.then(() => { quita(d); d.classList.remove("viaja"); d.style.transition = ""; }, () => {});
    delete tubo.dataset.caso; if (nuevo) await espera(260);
  }
  async function saca() {
    if (ocupada || !dentro) return;
    ocupa(true); limpia(); hoja.hidden = true;
    await bota(dentro); ocupa(false); enEspera(); enfoca(fila[0]);
  }
  expulsa.addEventListener("click", saca);

  /* cada disco se toca o se arrastra; soltarlo sobre la computadora también cuenta */
  let agarre = null, movio = false;
  const encima = (e) => { const r = ranura.getBoundingClientRect(), c = compu.getBoundingClientRect(); return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - r.top) < 150 || (e.clientX > c.left + c.width * .16 && e.clientX < c.right && e.clientY > c.top && e.clientY < c.bottom); };
  const deja = (d) => { agarre = null; compu.classList.remove("apunta"); ranura.classList.remove("cerca"); d.classList.remove("jala"); d.style.transform = ""; };
  discos.forEach((d) => {
    d.addEventListener("pointerdown", (e) => { movio = false; if (e.button || ocupada) return; agarre = { x: e.clientX, y: e.clientY }; d.setPointerCapture(e.pointerId); });
    d.addEventListener("pointermove", (e) => {
      if (!agarre) return;
      const dx = e.clientX - agarre.x, dy = e.clientY - agarre.y;
      if (!movio && Math.hypot(dx, dy) < 5) return;
      movio = true; d.classList.add("jala"); compu.classList.add("apunta");
      const c = encima(e); ranura.classList.toggle("cerca", c);
      d.style.transform = `translate(calc(var(--x) + ${dx}px), calc(var(--y) + ${dy}px)) rotate(${c ? 0 : -5}deg)`;
    });
    d.addEventListener("pointerup", (e) => {
      if (!agarre) return;
      if (!movio) { agarre = null; return; }
      if (!encima(e)) { deja(d); return; }
      agarre = null; compu.classList.remove("apunta"); ranura.classList.remove("cerca"); mete(d);
    });
    d.addEventListener("pointercancel", () => deja(d));
    d.addEventListener("click", () => { if (movio) { movio = false; return; } mete(d); });
  });
  enEspera();
}

/* ───────── el muro se testa al bajar, 1 a 1 con el scroll ───────── */
function muro() {
  const s = $(".muro"), tacha = $(".tacha", s), queda = $(".queda", s);
  if (quieto()) return;
  let antes = -1;
  const mide = () => {
    const c = s.getBoundingClientRect(), largo = c.height - innerHeight;
    if (c.bottom < 0 || c.top > innerHeight) return;
    const p = clamp(-c.top / largo, 0, 1);
    if (p === antes) return; antes = p;
    /* de palabra en palabra: se testa a mano, no con degradado */
    tacha.style.setProperty("--p", (Math.round(clamp((p - 0.1) / 0.62, 0, 1) * 170) / 170).toFixed(4));
    queda.style.setProperty("--q", (Math.round(clamp((p - 0.74) / 0.12, 0, 1) * 12) / 12).toFixed(3));
    const lista = p > 0.88; s.classList.toggle("lista", lista);
    if (lista) Acta.una("muro", "Leyó hasta «Te recomiendo consultar a un abogado».");
  };
  addEventListener("scroll", mide, { passive: true }); addEventListener("resize", () => { antes = -1; mide(); }); mide();
}

/* ───────── la mano gira a pasos de 6 grados y siempre apunta a tu cursor ───────── */
function remate() {
  const c = $(".remate .mano"), ctx = c.getContext("2d");
  const im = new Image(); im.src = RAIZ + "art/mano-senala.png";
  im.decode().then(() => {
    /* de azul a tinta: la mano va en papel sobre el bloque azul */
    const t = document.createElement("canvas"); t.width = im.width; t.height = im.height;
    const x = t.getContext("2d"); x.drawImage(im, 0, 0);
    const d = x.getImageData(0, 0, t.width, t.height);
    for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] > 0) { const azul = d.data[i] < 120; const k = azul ? COLOR.tinta : COLOR.papel; d.data[i] = k[0]; d.data[i + 1] = k[1]; d.data[i + 2] = k[2]; d.data[i + 3] = 255; }
    x.putImageData(d, 0, 0);
    let ang = 0, puesto = null;
    const pinta = () => {
      const lado = Math.round(c.clientWidth / U()); if (!lado) return;
      if (c.width !== lado || c.height !== lado) { c.width = lado; c.height = lado; puesto = null; }
      const paso = Math.PI / 30, g = Math.round(ang / paso) * paso;
      if (g === puesto) return; puesto = g;
      ctx.imageSmoothingEnabled = false; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, lado, lado);
      ctx.translate(lado + 14, lado / 2); ctx.rotate(g); ctx.drawImage(t, -t.width - 6, -t.height * 0.42);
    };
    const despierta = enVista(c, () => {
      const r = c.getBoundingClientRect(), px = r.right + 40, py = r.top + r.height / 2;
      let meta = Math.atan2(py - puntero.y, px - puntero.x);
      meta = clamp(meta, -1.15, 1.15);
      ang = quieto() ? meta : mezcla(ang, meta, 0.24); pinta();
      if (Math.abs(meta - ang) < 0.01) return false;
    });
    oyentes.add(despierta); addEventListener("scroll", despierta, { passive: true }); addEventListener("resize", () => { puesto = null; despierta(); });
    pinta();
  }, () => {}); /* sin la imagen no hay mano que girar */
}

/* ───────── la contraparte pregunta lo que estás viendo en la lista ───────── */
function interrogatorio() {
  const globo = $(".interro .globo span"), base = T["inter.globo"]; let turno = 0;
  const dice = async (t) => {
    const mio = ++turno;
    if (globo.dataset.t === t) return; globo.dataset.t = t;
    if (quieto()) { globo.textContent = t; return; }
    for (let i = 1; i <= t.length; i++) { if (mio !== turno) return; globo.textContent = t.slice(0, i); await espera(16); }
  };
  $$(".interro .indice a").forEach((a) => {
    a.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") dice(a.dataset.dice); });
    a.addEventListener("focus", () => dice(a.dataset.dice));
  });
  globo.dataset.t = base;
  /* cada pregunta que se le hace al visitante queda en el acta */
  ["citas", "formacion", "donna", "confianza", "programa", "papeles"]
    .forEach((id, i) => alVer($("#" + id + " h2"), () => Acta.una("pregunta" + i, "La contraparte preguntó: " + T["inter.d" + (i + 1)]), 0.8));
}

/* ───────── hilo: une dos puntos con estambre de píxeles ───────── */
function hilo(lienzo, color = "#F4412F") {
  const ctx = lienzo.getContext("2d");
  const punto = (x, y) => ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
  const clavo = (x, y) => { x = Math.round(x); y = Math.round(y); ctx.fillStyle = "#151A26"; ctx.fillRect(x - 3, y - 2, 7, 5); ctx.fillRect(x - 2, y - 3, 5, 7); ctx.fillStyle = color; ctx.fillRect(x - 2, y - 1, 5, 3); ctx.fillRect(x - 1, y - 2, 3, 5); ctx.fillStyle = "#ECECE6"; ctx.fillRect(x - 1, y - 1, 1, 1); };
  return {
    limpia() { ctx.clearRect(0, 0, lienzo.width, lienzo.height); },
    /* a y b en píxeles de pantalla relativos al lienzo; e: por dónde sale de la tarjeta; t de 0 a 1 */
    traza(a, b, e, t = 1, cuelga = 0.11) {
      const u = U(), w = Math.round(lienzo.clientWidth / u), h = Math.round(lienzo.clientHeight / u);
      if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
      ctx.clearRect(0, 0, w, h);
      const [x1, y1, xe, ye, x2, y2] = [a.x / u, a.y / u, e.x / u, e.y / u, b.x / u, b.y / u];
      const l1 = Math.hypot(xe - x1, ye - y1), l2 = Math.hypot(x2 - xe, y2 - ye), cx = (xe + x2) / 2, cy = (ye + y2) / 2 + l2 * cuelga;
      const n1 = Math.ceil(l1 * 1.6), n = n1 + Math.ceil(l2 * 1.6); let px = null, py = null;
      for (let i = 0; i <= n * t; i++) {
        const k = i <= n1 ? 0 : (i - n1) / (n - n1), x = i <= n1 ? mezcla(x1, xe, i / n1) : (1 - k) ** 2 * xe + 2 * (1 - k) * k * cx + k * k * x2, y = i <= n1 ? mezcla(y1, ye, i / n1) : (1 - k) ** 2 * ye + 2 * (1 - k) * k * cy + k * k * y2;
        const X = Math.round(x), Y = Math.round(y); if (X === px && Y === py) continue;
        if (i > n1) { ctx.fillStyle = "rgba(21,26,38,.28)"; punto(X + 1, Y + 3); }
        ctx.fillStyle = color; punto(X, Y); ctx.fillStyle = (i >> 1) % 3 ? color : "#A81D10"; punto(X, Y + 1);
        px = X; py = Y;
      }
      clavo(x1, y1); if (t >= 1) clavo(x2, y2);
    },
  };
}

/* ───────── ¿de dónde lo sacó? ───────── */
function citas() {
  const mesa = $("#mesa-citas"), lienzo = $(".hilo", mesa), h = hilo(lienzo), folio = $(".folio", mesa), cont = $(".cont", folio), pie = $(".pie", mesa), sello = $(".sello-no", folio);
  const contrato = "Arrendamiento, Bodega Tlalnepantla.pdf";
  const PAG = {
    1: { a: "Estado de cuenta, octubre 2026.pdf", p: "página 2", html: '<table><tr><th>Mes</th><th>Renta</th><th>Pago</th></tr><tr><td>Agosto 2026</td><td>$48,500.00</td><td>04/08/26</td></tr><tr><td><mark class="aqui">Septiembre 2026</mark></td><td>$48,500.00</td><td><mark>Sin pago</mark></td></tr><tr><td><mark>Octubre 2026</mark></td><td>$48,500.00</td><td><mark>Sin pago</mark></td></tr><tr><td>Saldo vencido</td><td>$97,000.00</td><td></td></tr></table>' },
    2: { a: contrato, p: "página 7", html: '<p><b>DÉCIMA PRIMERA.</b> La renta se pagará por mes adelantado, dentro de los primeros cinco días naturales de cada mes, mediante transferencia a la cuenta que indique la Arrendadora.</p><p><b>DÉCIMA SEGUNDA.</b> En caso de retraso, la Arrendataria pagará <mark class="aqui">un interés moratorio del 3% (tres por ciento) mensual</mark> sobre las cantidades vencidas, desde la fecha de su vencimiento y hasta su pago total.</p>' },
    3: { a: contrato, p: "página 9", html: '<p><b>DÉCIMA QUINTA.</b> <mark class="aqui">La falta de pago de dos o más mensualidades de renta</mark> será causa de rescisión del presente contrato, <mark>sin necesidad de declaración judicial.</mark></p><p><b>DÉCIMA SEXTA.</b> Para la interpretación y cumplimiento de este contrato, las partes se someten a los tribunales competentes del Estado de México.</p>' },
    4: { a: "Convenio de pago, borrador.docx", p: "página 1", html: '<p>Convenio de pago que celebran, por una parte, la Arrendadora y, por la otra, la Arrendataria, respecto de las rentas de la Bodega Tlalnepantla.</p><p><b>PRIMERA.</b> Las partes acuerdan un calendario de pagos en los términos del Anexo A.</p><p class="aqui"><b>SEGUNDA.</b></p>' },
  };
  let actual = null, cuadro = 0, sola = false;
  const pon = (n) => { const p = PAG[n]; $(".arch", folio).textContent = p.a; $(".pg", folio).textContent = p.p; cont.innerHTML = p.html; sello.hidden = n !== 4; folio.classList.toggle("falta", n === 4); };
  const extremos = () => {
    const c = lienzo.getBoundingClientRect(), a = $(`.cita[data-c="${actual}"]`, mesa).getBoundingClientRect(), z = $(".aqui", cont).getClientRects()[0] || $(".aqui", cont).getBoundingClientRect(), f = folio.getBoundingClientRect();
    /* termina en el margen de la página, a la altura del pasaje: el estambre no tapa el texto */
    const d = $(".dicho", mesa).getBoundingClientRect(), chico = innerWidth <= 860, y = a.bottom - c.top + (chico ? 3 : 5);
    return [{ x: a.left + a.width / 2 - c.left, y }, { x: f.left - c.left + (chico ? 16 : 28), y: z.top - c.top + z.height / 2 }, { x: (chico ? d.left + 9 : d.right - 6) - c.left, y: y + 1 }];
  };
  const amarra = (t0 = performance.now()) => {
    cancelAnimationFrame(cuadro);
    const paso = (t) => { if (!actual) return; const k = quieto() ? 1 : clamp((t - t0) / 300, 0, 1); h.traza(...extremos(), k < 1 ? 1 - (1 - k) ** 3 : 1); if (k < 1) cuadro = requestAnimationFrame(paso); };
    cuadro = requestAnimationFrame(paso);
  };
  const abre = (n) => {
    if (n === actual && !sola) return; sola = false; actual = n;
    $$(".cita", mesa).forEach((c) => c.setAttribute("aria-pressed", c.dataset.c == n));
    pon(n); pie.textContent = n === 4 ? T["q1.mal"] : T["q1.ok"];
    if (!quieto()) folio.animate([{ transform: "translateX(18px) rotate(.6deg)" }, { transform: "none" }], { duration: 180, easing: "steps(4, end)" });
    Acta.una("q1c" + n, n === 4 ? "Descubrió una cita que no aparece en el documento." : "Abrió " + PAG[n].a + ", " + PAG[n].p + ".");
    Visita.pon({ cita: n }); amarra();
  };
  mesa.addEventListener("click", (e) => { const c = e.target.closest(".cita"); if (c) abre(+c.dataset.c); });
  $$(".cita", mesa).forEach((c) => c.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") abre(+c.dataset.c); }));
  pon(2);
  /* quien no toca nada también ve qué hace una cita: la segunda se amarra sola al llegar */
  alVer($(".dicho", mesa), () => { if (actual) return; sola = true; actual = 2; $('.cita[data-c="2"]', mesa).setAttribute("aria-pressed", "true"); amarra(); }, 0.6);
  addEventListener("resize", () => { if (actual) h.traza(...extremos(), 1); });
  document.fonts.ready.then(() => { if (actual) h.traza(...extremos(), 1); });
}

/* ───────── revisar fundamentos: tres sellos, uno tras otro ───────── */
function fundamentos() {
  const b = $("#sella"), carta = $(".ley .carta"), filas = $$("li", carta); let puesto = false;
  b.addEventListener("click", async () => {
    if (puesto) { filas.forEach((f) => f.classList.remove("puesto")); await espera(120); }
    puesto = true; Acta.una("fund", "Revisó los fundamentos de la contraparte: uno estaba en otra ley.");
    for (const f of filas) {
      f.classList.add("puesto");
      if (!quieto()) carta.animate([{ transform: "none" }, { transform: `translate(${U()}px, ${U()}px)` }, { transform: "none" }], { duration: 110, easing: "steps(2)", delay: 60 });
      await espera(quieto() ? 0 : 260);
    }
  });
}

/* ───────── formación: tú haces de pasante y luego de mentor ───────── */
function formacion() {
  const s = $("#formacion"), perilla = $("#seguro"), dice = $("#postura"), v2 = $("#v2"), v3 = $("#v3");
  luzViva($(".mentor", s), RAIZ + "art/luz-mentor.png", { color: COLOR.papel, hondo: 30, funde: [150, 208] });
  const pinta = () => { const n = +perilla.value; $("b", dice).textContent = T["f.n" + n]; $("span", dice).textContent = T["f.t" + n]; perilla.setAttribute("aria-valuetext", T["f.n" + n]); $(".calibra", v2).textContent = T["f.c" + n]; $("#dudo").textContent = T["f.dudot"] + " «" + T["f.n" + n].replace(/,$/, "") + "»"; };
  perilla.addEventListener("input", pinta); pinta();
  const abre = (v) => { if (!v.classList.contains("cerrada")) return false; v.classList.remove("cerrada"); $(".cuerpo", v).inert = false; if (!quieto()) v.animate([{ transform: `translate(${U()}px, ${U()}px)` }, { transform: "none" }], { duration: 110, easing: "steps(2)" }); return true; };
  const trae = (v) => { const c = v.getBoundingClientRect(); if (c.bottom > innerHeight - 20 || c.top < 70) scrollTo({ top: scrollY + c.top - Math.max(90, (innerHeight - c.height) / 2), behavior: quieto() ? "auto" : "smooth" }); };
  $("#fija").addEventListener("click", () => { if (abre(v2)) Acta.anota("Fijó una postura: «" + T["f.n" + perilla.value].replace(/,$/, "") + "»."); Visita.pon({ postura: +perilla.value }); trae(v2); });
  $("#manda").addEventListener("click", () => { abre(v3); trae(v3); });
  $("#aprueba").addEventListener("click", (e) => { const b = e.currentTarget; $(".arte", v3).hidden = false; $(".sale", v3).textContent = T["f.salio"]; b.disabled = true; b.style.visibility = "hidden"; Acta.una("mentor", "Como mentor, aprobó la carta de la pasante."); });
}

/* ───────── gimnasio: tres errores, 45 segundos, sin IA ───────── */
function gimnasio() {
  const g = $("#gimnasio"), cuenta = $(".cuenta span", g), letra = $(".letra", g), dictamen = $(".dictamen", g), lapiz = $(".lapiz", g), ctx = lapiz.getContext("2d"), hallazgos = $(".hallazgos", g), empieza = $("#empieza"), sin = $("#sinreloj");
  let queda = 45, reloj = 0, corre = false, conReloj = true; const hallados = new Set(); let circulos = [];
  const pon = () => { cuenta.textContent = conReloj ? String(Math.max(0, Math.ceil(queda))).padStart(2, "0") : "--"; };
  /* el lápiz rojo: un círculo mal hecho, de un solo trazo */
  const dibuja = (c, t) => {
    const u = U(), H = lapiz.getBoundingClientRect(), W = Math.round(H.width / u), A = Math.round(H.height / u);
    if (lapiz.width !== W || lapiz.height !== A) { lapiz.width = W; lapiz.height = A; } else ctx.clearRect(0, 0, W, A);
    circulos.forEach((k) => {
      const tt = k === c ? t : 1; ctx.fillStyle = "#F4412F";
      [...k.el.getClientRects()].forEach((r) => {
        const cx = (r.left + r.width / 2 - H.left) / u, cy = (r.top + r.height / 2 - H.top) / u, rx = r.width / 2 / u + 4, ry = r.height / 2 / u + 1.5, n = Math.ceil((rx + ry) * 5);
        for (let i = 0; i <= n * 1.12 * tt; i++) { const a = -2.3 + (i / n) * Math.PI * 2, d = 1 + 0.05 * Math.sin(i / n * 7 + k.s) + (i / n) * 0.05; ctx.fillRect(Math.round(cx + Math.cos(a) * rx * d), Math.round(cy + Math.sin(a) * ry * d), 1, 2); }
      });
    });
  };
  const circula = (el) => { const c = { el, s: Math.random() * 6 }; circulos.push(c); if (quieto()) return dibuja(c, 1); const t0 = performance.now(); const paso = (t) => { const k = clamp((t - t0) / 260, 0, 1); dibuja(c, k); if (k < 1) requestAnimationFrame(paso); }; requestAnimationFrame(paso); };
  const termina = () => {
    corre = false; clearInterval(reloj); g.classList.remove("corre"); g.classList.add("fin"); letra.inert = true;
    $$("[data-e]", letra).forEach((b) => { if (!hallados.has(b.dataset.e)) circula(b); });
    hallazgos.hidden = false; requestAnimationFrame(() => dibuja(null, 1)); dictamen.textContent = T["gym.r" + hallados.size];
    $("span", empieza).textContent = T["gym.otra"]; empieza.hidden = false; sin.hidden = true;
    Acta.anota("Gimnasio: encontró " + ["ninguno", "uno", "dos", "los tres"][hallados.size] + (hallados.size < 3 ? " de los tres errores." : " errores."));
  };
  const arranca = (r) => {
    conReloj = r; queda = 45; corre = true; hallados.clear(); circulos = []; dibuja(null, 1); hallazgos.hidden = true; dictamen.textContent = ""; $$(".tr", letra).forEach((b) => b.classList.remove("bien"));
    letra.inert = false; g.classList.remove("fin"); g.classList.add("corre"); empieza.hidden = true; sin.hidden = true; pon();
    if (innerWidth <= 860) scrollTo({ top: scrollY + $("#escrito").getBoundingClientRect().top - 150, behavior: quieto() ? "auto" : "smooth" });
    clearInterval(reloj); if (r) { let t = performance.now(); reloj = setInterval(() => { const a = performance.now(); if (!document.hidden) queda -= (a - t) / 1000; t = a; pon(); if (queda <= 0) termina(); }, 200); }
  };
  empieza.addEventListener("click", () => arranca(true)); sin.addEventListener("click", () => arranca(false));
  letra.addEventListener("click", (e) => {
    const b = e.target.closest(".tr"); if (!b || !corre) return;
    if (b.dataset.e) { if (hallados.has(b.dataset.e)) return; hallados.add(b.dataset.e); circula(b); dictamen.textContent = hallados.size + " de 3."; if (hallados.size === 3) setTimeout(termina, 420); return; }
    if (b.classList.contains("bien")) return; b.classList.add("bien"); if (conReloj) queda -= 5; pon(); dictamen.textContent = T[conReloj ? "gym.bien" : "gym.biensr"];
  });
  letra.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches(".tr")) { e.preventDefault(); e.target.click(); } });
  addEventListener("resize", () => { if (circulos.length) dibuja(null, 1); });
}

/* ───────── fechas: las cuenta el código ───────── */
const Fecha = {
  hoy() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); },
  dias(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); },
  /* 31 dic + 4 meses = 30 abr: si el mes no tiene ese día, es el último */
  meses(d, n) { const y = d.getFullYear(), m = d.getMonth() + n, fin = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(d.getDate(), fin)); },
  entre(a, b) { return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5); },
  /* sin cortes: «1 mar 2027» nunca se parte entre renglones */
  junta(d) { return Fecha.corta(d).replace(/ /g, "\u00a0"); },
  corta(d) { return d.getDate() + " " + ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][d.getMonth()] + " " + d.getFullYear(); },
};

function donna() {
  const s = $("#donna"), pant = $(".pantalla", s), ctx = pant.getContext("2d", { willReadFrequently: true }), lista = $(".fechas ol", s), dial = $("#dial"), sal = $("#hoy"), pager = $("#pager"), lineas = $$("p span", pager), escala = $(".escala", s);
  const hoy = Fecha.hoy();
  let cierre = new Date(hoy.getFullYear(), 11, 31); if (Fecha.meses(new Date(hoy.getFullYear() - 1, 11, 31), 4) > hoy) cierre = new Date(hoy.getFullYear() - 1, 11, 31);
  const finContrato = new Date(hoy.getFullYear(), hoy.getMonth() + 5, 0), declara = Fecha.meses(cierre, 3), expedida = Fecha.meses(Fecha.dias(hoy, 236), -48), registro = Fecha.meses(Fecha.dias(hoy, 212), -36);
  const V = [
    { c: "AVISO NO RENOVACION", n: T["d.r1"], de: T["d.f1"], base: finContrato, mas: "− 60 días", ley: "contrato, cláusula Cuarta", f: Fecha.dias(finContrato, -60), a: 5.6 },
    { c: "ASAMBLEA ANUAL", n: T["d.r2"], de: T["d.f2"], base: cierre, mas: "+ 4 meses", ley: "LGSM, art. 181", f: Fecha.meses(cierre, 4), a: 0.5 },
    { c: "REPARTO UTILIDADES", n: T["d.r3"], de: T["d.f3"], base: declara, mas: "+ 60 días", ley: "LFT, art. 122", f: Fecha.dias(declara, 60), a: 2.3 },
    { c: "VENCE E.FIRMA", n: T["d.r4"], de: T["d.f4"], base: expedida, mas: "+ 4 años", ley: "CFF, art. 17-D", f: Fecha.meses(expedida, 48), a: 3.9 },
    { c: "USO DE MARCA", n: T["d.r5"], de: T["d.f5"], base: registro, mas: "+ 3 años y 3 meses", ley: "LFPPI, art. 233", f: Fecha.meses(Fecha.meses(registro, 36), 3), a: 1.4 },
  ].sort((x, y) => x.f - y.f);
  Visita.pon({ aviso: Fecha.dias(finContrato, -60) });
  $("#urge").textContent = T["d.urget"] + " " + Fecha.junta(Fecha.dias(finContrato, -60)) + ".";
  V.forEach((v, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="n">${i + 1}</span><div><b>${esc(v.n)}</b><small>${esc(v.de)} ${Fecha.junta(v.base)} ${v.mas} · ${esc(v.ley)}</small></div><p class="cuando">${Fecha.corta(v.f)}<i></i></p>`;
    lista.append(li); v.li = li;
  });
  for (let i = 0; i < 13; i++) { const m = new Date(hoy.getFullYear(), hoy.getMonth() + i, 1), d = Fecha.entre(hoy, m); if (d < 0 || d > 352) continue; const e = document.createElement("span"); e.style.left = (d / 365) * 100 + "%"; { const n = Fecha.corta(m).split(" ")[1].toUpperCase(); e.innerHTML = n[0] + "<i>" + n.slice(1) + "</i>"; } escala.append(e); }

  let corre = 0, ultima = null, sono = null, giro = 0;
  const pon = () => {
    corre = +dial.value; const d = Fecha.dias(hoy, corre); sal.textContent = Fecha.corta(d); dial.setAttribute("aria-valuetext", Fecha.corta(d));
    let prox = null;
    V.forEach((v) => {
      v.d = Fecha.entre(d, v.f); const i = $("i", v.li);
      i.textContent = v.d > 1 ? "en " + v.d + " días" : v.d === 1 ? "mañana" : v.d === 0 ? "vence hoy" : "ya venció";
      v.li.classList.toggle("cerca", v.d >= 0 && v.d <= 20); v.li.classList.toggle("paso-ya", v.d < 0);
      if (v.d >= 0 && (!prox || v.d < prox.d)) prox = v;
    });
    if (prox) {
      lineas[0].textContent = prox.n === T["d.r1"] ? "BODEGA TLALNEPANTLA" : "INMOB. DEL VALLE";
      lineas[1].textContent = prox.c; lineas[2].textContent = prox.d === 0 ? "VENCE HOY" : prox.d === 1 ? "QUEDA 1 DIA" : "QUEDAN " + prox.d + " DIAS";
      const alerta = prox.d <= 20; pager.classList.toggle("alerta", alerta);
      if (alerta && sono !== prox) { sono = prox; pager.classList.remove("suena"); void pager.offsetWidth; if (!quieto()) pager.classList.add("suena"); if (navigator.vibrate && ultima !== null) navigator.vibrate([60, 40, 60]); if (ultima !== null) Acta.una("rad" + prox.n, "El Radar marcó: " + prox.n + ", " + Fecha.corta(prox.f) + "."); }
      if (!alerta) sono = null;
    }
    ultima = corre; pinta();
  };
  pager.addEventListener("animationend", () => pager.classList.remove("suena"));

  /* la pantalla del radar, a 150 píxeles */
  const D = 150, R = 72, C = 75; pant.width = pant.height = D;
  const NUM = { 1: "010110010010111", 2: "110001010100111", 3: "110001010001110", 4: "101101111001001", 5: "111100110001110" };
  const fondo = document.createElement("canvas"); fondo.width = fondo.height = D; const f = fondo.getContext("2d");
  { const id = f.createImageData(D, D); for (let y = 0; y < D; y++) for (let x = 0; x < D; x++) { const r = Math.hypot(x - C + 0.5, y - C + 0.5), i = (y * D + x) * 4; let c = null;
    if (r > R + 2.6) continue; if (r > R) c = COLOR.papel; else { c = [12, 16, 26]; const anillo = [20, 38, 55].some((k) => Math.abs(r - k) < 0.5); if ((anillo && (x + y) % 2) || ((x === C || y === C) && (x + y) % 4 < 1)) c = [120, 84, 22]; }
    id.data.set([...c, 255], i); } f.putImageData(id, 0, 0); }
  const radio = (d) => 5 + (R - 11) * Math.sqrt(clamp(d, 0, 365) / 365);
  function pinta() {
    ctx.drawImage(fondo, 0, 0);
    /* barrido: abanico tramado que se apaga hacia atrás */
    const id = ctx.getImageData(0, 0, D, D);
    for (let y = 3; y < D - 3; y++) for (let x = 3; x < D - 3; x++) { const dx = x - C + 0.5, dy = y - C + 0.5, r = Math.hypot(dx, dy); if (r > R - 0.5) continue; let a = (giro - Math.atan2(dy, dx)) % 6.2832; if (a < 0) a += 6.2832; const v = a < 0.9 ? (1 - a / 0.9) * 0.62 : 0; if (v > BAYER[(y & 3) * 4 + (x & 3)]) { const i = (y * D + x) * 4; id.data[i] = 255; id.data[i + 1] = 178; id.data[i + 2] = 30; } }
    ctx.putImageData(id, 0, 0);
    V.forEach((v, k) => {
      if (v.d < 0) return; const r = radio(v.d), x = Math.round(C + Math.cos(v.a) * r), y = Math.round(C + Math.sin(v.a) * r), cerca = v.d <= 20;
      ctx.fillStyle = "#0C101A"; ctx.fillRect(x - 3, y - 3, 7, 7); ctx.fillRect(x + 3, y - 4, 6, 8);
      ctx.fillStyle = cerca ? "#F4412F" : "#FFB21E"; ctx.fillRect(x - 2, y - 1, 5, 3); ctx.fillRect(x - 1, y - 2, 3, 5);
      ctx.fillStyle = "#ECECE6"; [...NUM[k + 1]].forEach((b, i) => { if (b === "1") ctx.fillRect(x + 5 + (i % 3), y - 2 + ((i / 3) | 0), 1, 1); });
    });
    ctx.fillStyle = "#ECECE6"; ctx.fillRect(C - 1, C - 1, 3, 3);
  }
  let t0 = 0;
  enVista(pant, (t) => { if (quieto()) { giro = 5.9; pinta(); return false; } if (t - t0 < 48) return; t0 = t; giro = ((t / 3600) % 1) * 6.2832; pinta(); });
  dial.addEventListener("input", pon); pon();
  alVer($(".recado", s), () => $(".recado", s).classList.add("vivo"), 0.5);

  $("#asigna").addEventListener("click", (e) => { $("#boleta .arte").hidden = false; e.currentTarget.style.visibility = "hidden"; Acta.una("asigna", "Asignó la solicitud 14 a Andrés Lara. Donna solo la propuso."); Visita.pon({ asignada: true }); });
}

/* ───────── cambios marcados: cada decisión es una versión nueva ───────── */
function autorizo() {
  const pila = $("#pila"), va = $(".mandos .va"), razon = $(".mandos .razon"), vers = $(".versiones"), acepta = $("#acepta"), rechaza = $("#rechaza"), escritorio = $(".escritorio");
  const C = [{ de: "5 %", a: "3 %", r: "v.r1", corto: "el tope del 3 %" }, { de: "", a: ", desde la fecha de su vencimiento y hasta su pago total", r: "v.r2", corto: "el plazo del interés" }, { de: "de la Ciudad de México", a: "del Estado de México", r: "v.r3", corto: "los tribunales del Estado de México" }];
  const dec = []; let ocupado = false;
  const uno = (i) => {
    const c = C[i], d = dec[i];
    if (d === undefined) return `<span class="cambio${i === dec.length ? " ahora" : ""}">${c.de ? `<del>${c.de}</del> ` : ""}<ins>${c.a}</ins></span>`;
    return d ? `<span class="hecho">${c.a}</span>` : c.de ? `<span class="hecho">${c.de}</span>` : "";
  };
  const texto = () => `<p><b>TERCERA.</b> En caso de retraso, la Arrendataria pagará un interés moratorio del ${uno(0)} mensual sobre las cantidades vencidas${uno(1)}.</p><p><b>SÉPTIMA.</b> Las partes se someten a los tribunales competentes ${uno(2)} y renuncian a cualquier otro fuero.</p>`.replace(/(\d) %/g, "$1\u00a0%");
  const giros = [0, -0.7, 0.5, -0.4];
  /* la tipografía puede llegar después y el teléfono puede girar: el lugar de la hoja se vuelve a medir */
  const mide = () => { const hs = $$(".hoja-v", pila); if (hs.length) pila.style.minHeight = hs.at(-1).offsetHeight + 12 * hs.length + "px"; }, vigila = new ResizeObserver(mide);
  const hoja = () => {
    const n = dec.length + 1, h = document.createElement("article"); h.className = "hoja-v bloque nueva"; h.style.zIndex = n;
    h.innerHTML = `<p class="cab maq t11"><span>Convenio de pago.docx</span><span>versión ${n}</span></p><div class="cont">${texto()}</div>`;
    pila.append(h);
    if (n > 1 && !quieto()) h.animate([{ transform: "translate(70%, 60px) rotate(9deg)", opacity: 1 }, { transform: "none" }], { duration: 260, easing: "steps(8, end)" });
    /* las anteriores se quedan abajo, corridas y enteras */
    const hs = $$(".hoja-v", pila); hs.forEach((x, i) => { const k = hs.length - 1 - i; x.style.transform = k ? `translate(${-10 * k}px, ${12 * k}px) rotate(${giros[k % 4]}deg)` : ""; if (k) x.setAttribute("aria-hidden", "true"); });
    mide(); vigila.observe(h);
  };
  const pon = () => {
    const i = dec.length;
    if (i < 3) { va.textContent = `Cambio ${i + 1} de 3`; razon.textContent = T[C[i].r]; }
    else { va.textContent = "Versión 4"; razon.textContent = T["v.listo"]; $("span", acepta).textContent = T["gym.otra"]; rechaza.hidden = true; }
    vers.innerHTML = '<li><span>v1</span>Original, intacta.</li>' + dec.map((d, k) => `<li><span>v${k + 2}</span>${d ? "Aceptaste" : "Rechazaste"} ${C[k].corto}.</li>`).join("");
  };
  const decide = async (si) => {
    if (ocupado) return;
    if (dec.length === 3) { dec.length = 0; pila.replaceChildren(); $("span", acepta).textContent = T["v.acepta"]; rechaza.hidden = false; hoja(); pon(); Visita.pon({ dec: [] }); return; }
    ocupado = true;
    const actual = pila.lastElementChild, s = document.createElement("img"); s.className = "arte cae"; s.alt = ""; const m = ARTE[si ? "s-aceptado" : "s-rechazado"]; s.src = `${RAIZ}art/s-${si ? "aceptado" : "rechazado"}.png`; s.style.cssText = `--w:${m.w};--h:${m.h}`; actual.append(s);
    Acta.anota((si ? "Aceptó " : "Rechazó ") + C[dec.length].corto + ". Quedó la versión " + (dec.length + 2) + ".");
    await espera(quieto() ? 0 : 380);
    dec.push(si); hoja(); pon(); ocupado = false; Visita.pon({ dec: dec.slice(), hora: new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false }) });
  };
  acepta.addEventListener("click", () => { acepta.focus({ preventScroll: true }); decide(true); }); rechaza.addEventListener("click", () => { rechaza.focus({ preventScroll: true }); decide(false); });
  /* los atajos solo oyen con el foco dentro del escritorio: no estorban a quien dicta o navega con teclado */
  escritorio.addEventListener("keydown", (e) => { if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || /input|textarea|select/i.test(e.target.tagName) || dec.length === 3) return; const k = e.key.toLowerCase(); if (k === "a") decide(true); if (k === "r") decide(false); });
  hoja(); pon();
}

/* ───────── el acta: imprime lo que hiciste; borrar también se anota ───────── */
function acta() {
  const m = $(".maquina-acta"), ol = $("ol", m), cola = []; let viendo = false, imprimiendo = false;
  const pon = async () => {
    if (imprimiendo) return; imprimiendo = true; m.classList.add("trabaja");
    while (cola.length && viendo) {
      const r = cola.shift(), li = document.createElement("li"); if (r.tipo) li.className = r.tipo;
      li.innerHTML = `<time>${r.hora.slice(0, 5)}</time> ${esc(r.texto)}`;
      const rapido = cola.length > 6 || quieto(); if (!rapido) li.classList.add("imprime");
      ol.append(li);
      /* solo quedan en pantalla los que caben; el acta completa sigue en memoria */
      while (ol.children.length > 40) ol.firstElementChild.remove();
      await espera(rapido ? 0 : 540); li.classList.remove("imprime");
    }
    m.classList.remove("trabaja"); imprimiendo = false;
  };
  Acta.todo().forEach((r) => cola.push(r)); Acta.oye((r) => { cola.push(r); if (viendo) pon(); });
  new IntersectionObserver((e) => { viendo = e[0].isIntersecting; if (viendo) pon(); }, { threshold: 0.25 }).observe(m);
  let veces = 0; const quejas = [T["q4.negado"], "Se hace constar que insistió. Tampoco procedió.", "Insistió otra vez. El acta sigue completa."];
  $("#borra").addEventListener("click", () => Acta.anota(quejas[Math.min(veces++, 2)], "queja"));
}

/* ───────── el cable: cuerda de verlet dibujada en píxeles ───────── */
function programa() {
  const esc0 = $("#conexion"), modem = $(".modem", esc0), cl = $("#clavija"), lienzo = $(".cable", esc0), ctx = lienzo.getContext("2d"), apps = $$(".app", esc0);
  const N = 26; let P = null, L = 14, Lv = 0, meta = null, jala = null, puesta = null, despierta = () => {};
  const guion = {
    claude: () => `<p class="yo">${T["c.u1"]}</p><p class="uso">${T["c.t1"]}</p><p class="el">${T["c.l1"]}</p><p class="fin">${T["c.pie"]}</p>`,
    chatgpt: () => `<p class="yo">${T["c.u2"]}</p><p class="uso">${T["c.t2"]}</p><p class="el">${T["c.l2"]}</p><button class="tecla chica" type="button" data-ok><span>${T["c.b2"]}</span></button>`,
    word: () => `<p class="yo">${T["c.u3"]}</p><p class="uso">${T["c.t3"]}</p><p class="el">…${T["c.l3"]}</p><p class="fin">${T["c.pie"]}</p>`,
  };
  const nombre = { claude: "Claude", chatgpt: "ChatGPT", word: "Word" };
  /* lo que cada programa decía sin LiTT; al desconectar, vuelve a decirlo */
  const antes = new Map(apps.map((a) => [a, $(".cuerpo", a).innerHTML]));
  const quita = () => { if (!puesta) return; puesta.classList.add("cerrada"); $(".cuerpo", puesta).innerHTML = antes.get(puesta); $(".tit em", puesta).textContent = T["c.sin"]; puesta = null; esc0.classList.remove("con-linea"); };
  const caja = () => esc0.getBoundingClientRect();
  const jack = () => { const m = modem.getBoundingClientRect(), c = caja(), u = U(); return { x: m.right - c.left - 3 * u, y: m.top - c.top + m.height * 0.62 }; };
  const deApp = (a) => { const p = $(".puerto", a).getBoundingClientRect(), c = caja(); return { x: p.left - c.left + p.width / 2, y: p.top - c.top + p.height * 0.62 }; };
  const suelo = () => { const c = caja(), a = apps[0].getBoundingClientRect(); return a.top - c.top - (innerWidth <= 860 ? 112 : 96); };
  const inicia = () => {
    const j = jack(), angosto = innerWidth <= 860, fin = { x: caja().width * (angosto ? 0.74 : 0.665), y: suelo() };
    L = (Math.hypot(fin.x - j.x, fin.y - j.y) * 1.25 + (angosto ? 60 : 330)) / N;
    P = Array.from({ length: N + 1 }, (_, i) => { const k = i / N, x = mezcla(j.x, fin.x, k), y = mezcla(j.y, fin.y, k) + Math.sin(k * Math.PI) * 90; return { x, y, a: x, b: y }; });
  };
  const paso = () => {
    const j = jack(), piso = suelo(), alto = (U() * 46), fijo = jala || (puesta && deApp(puesta)), vuela = !!meta && !jala;
    /* enchufada, la cuerda se tensa; suelta, cuelga */
    const largo = Math.hypot(P[N].x - j.x, P[N].y - j.y) * 1.16 / N; Lv = mezcla(Lv || L, puesta && !jala ? Math.min(L, largo) : L, 0.12);
    for (const p of P) { const vx = (p.x - p.a) * 0.94, vy = (p.y - p.b) * 0.94; p.a = p.x; p.b = p.y; p.x += vx; p.y += vy + 0.9; }
    if (meta && !jala) { const f = P[N]; f.x = mezcla(f.x, meta.x, 0.2); f.y = mezcla(f.y, meta.y - alto + 12, 0.2); f.a = f.x; f.b = f.y; if (Math.hypot(meta.x - f.x, meta.y - alto + 12 - f.y) < 4) { const a = meta.app; meta = null; conecta(a); } }
    for (let k = 0; k < 14; k++) {
      P[0].x = j.x; P[0].y = j.y;
      if (fijo) { P[N].x = fijo.x; P[N].y = fijo.y - alto + 12; }
      for (let i = 0; i < N; i++) { const a = P[i], b = P[i + 1], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, e = (d - Lv) / d / 2; if (d < Lv) continue; const x = dx * e, y = dy * e; if (i) { a.x += x; a.y += y; } if (!((fijo || vuela) && i === N - 1)) { b.x -= x; b.y -= y; } }
      if (!fijo && !meta) for (const p of P) if (p.y > piso) { p.y = piso; p.x += (p.a - p.x) * 0.5; }
    }
  };
  const pinta = () => {
    const u = U(), W = Math.round(lienzo.clientWidth / u), H = Math.round(lienzo.clientHeight / u); if (lienzo.width !== W || lienzo.height !== H) { lienzo.width = W; lienzo.height = H; } ctx.clearRect(0, 0, W, H);
    const pts = []; for (let i = 0; i < N; i++) { const a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(N, i + 2)]; for (let k = 0; k < 1; k += 0.12) { const k2 = k * k, k3 = k2 * k; pts.push([0.5 * (2 * b.x + (c.x - a.x) * k + (2 * a.x - 5 * b.x + 4 * c.x - d.x) * k2 + (3 * b.x - a.x - 3 * c.x + d.x) * k3) / u, 0.5 * (2 * b.y + (c.y - a.y) * k + (2 * a.y - 5 * b.y + 4 * c.y - d.y) * k2 + (3 * b.y - a.y - 3 * c.y + d.y) * k3) / u]); } }
    ctx.fillStyle = "#151A26"; pts.forEach(([x, y]) => ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 4, 4));
    ctx.fillStyle = "#C9CAC6"; pts.forEach(([x, y]) => ctx.fillRect(Math.round(x), Math.round(y), 1, 1));
    if (puesta && !quieto()) { ctx.fillStyle = "#F4412F"; const f = (performance.now() / 900) % 1; for (let q = 0; q < 5; q++) { const [x, y] = pts[Math.floor(((f + q / 5) % 1) * (pts.length - 1))]; ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 3, 3); } }
    const e = P[N]; cl.style.transform = `translate(${Math.round((e.x - cl.offsetWidth / 2) / u) * u}px, ${Math.round(e.y / u) * u}px)`;
  };
  function conecta(a) {
    if (puesta === a) return; quita(); puesta = a; const id = a.dataset.app;
    a.classList.remove("cerrada"); esc0.classList.add("con-linea"); const c = $(".cuerpo", a); c.innerHTML = guion[id]().replace(/(\d) %/g, "$1\u00a0%"); $(".tit em", a).textContent = T["c.con2"];
    if (!quieto()) [...c.children].forEach((x, i) => x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: i * 340, fill: "backwards" }));
    $$(".puerto", esc0).forEach((p) => p.setAttribute("aria-pressed", p.closest(".app") === a));
    Acta.una("prog" + id, "Conectó LiTT a " + nombre[id] + "."); Visita.pon({ app: nombre[id] });
  }
  esc0.addEventListener("click", (e) => { const b = e.target.closest("[data-ok]"); if (b) { b.outerHTML = `<p class="yo">${T["c.b2"]}.</p><p class="uso">${T["c.h2"]}</p>`; Acta.una("okchat", "Aceptó un cambio desde ChatGPT."); } });
  $$(".puerto", esc0).forEach((p) => p.addEventListener("click", () => { const a = p.closest(".app"); if (a === puesta) return; quita(); meta = { ...deApp(a), app: a }; if (quieto()) { meta = null; conecta(a); } despierta(); }));
  let off = { x: 0, y: 0 };
  cl.addEventListener("pointerdown", (e) => { if (e.button) return; const c = caja(); cl.setPointerCapture(e.pointerId); cl.classList.add("jala"); meta = null; const alto = U() * 46; off = { x: P[N].x - (e.clientX - c.left), y: P[N].y + alto - 12 - (e.clientY - c.top) }; jala = { x: P[N].x, y: P[N].y + alto - 12 }; quita(); despierta(); });
  cl.addEventListener("pointermove", (e) => { if (!jala) return; const c = caja(); jala = { x: e.clientX - c.left + off.x, y: e.clientY - c.top + off.y }; });
  const suelta = () => { if (!jala) return; const q = jala; jala = null; cl.classList.remove("jala"); let m = null, md = innerWidth <= 860 ? 90 : 120; apps.forEach((a) => { const p = deApp(a), d = Math.hypot(p.x - q.x, p.y - q.y); if (d < md) { md = d; m = a; } }); if (m) meta = { ...deApp(m), app: m }; if (m && quieto()) { meta = null; conecta(m); } };
  cl.addEventListener("pointerup", suelta); cl.addEventListener("pointercancel", suelta);
  addEventListener("resize", () => { inicia(); despierta(); }); document.fonts.ready.then(() => { inicia(); despierta(); });
  inicia(); for (let i = 0; i < 160; i++) paso(); pinta();
  let t0 = 0; despierta = enVista(esc0, (t) => { if (t - t0 < 15) return; t0 = t; if (!quieto() || jala || meta || puesta) paso(); pinta(); });
}

/* ───────── el tablero de la red ───────── */
function papeles() {
  const m = $("#monitor"), c = $("canvas", m), ctx = c.getContext("2d"), fallo = $("#fallo"), llave = $("#llave");
  const MOD = { claude: ["Claude", "Anthropic"], gpt: ["GPT", "OpenAI"], gemini: ["Gemini", "Google"], mistral: ["Mistral", "Mistral"], glm: ["GLM-Legal", "Z.ai, por OpenRouter"], qwen: ["Qwen 3", ""] };
  let falla = false, mudada = false;
  const val = (n) => $(`input[name=${n}]:checked`).value;
  const pon = () => {
    const sede = val("sede"), mod = val("modelo"), local = mod === "qwen", [n, prov] = MOD[mod]; Visita.pon({ sede, modelo: mod });
    m.dataset.m = local ? "local" : sede; if (local) falla = false; m.classList.toggle("falla", falla);
    $(".n-litt small").textContent = sede === "beta" ? T["r.s1"] : T["r.s2"]; $(".n-docs small").textContent = sede === "beta" ? T["r.s3"] : T["r.s2"];
    $(".n-mod b").textContent = n; $(".n-mod small").textContent = local ? T["r.s2"] : prov.includes("OpenRouter") ? T["r.s5"] : T["r.s4"];
    llave.setAttribute("aria-pressed", falla); $(".t", llave).textContent = falla ? T["r.arregla"] : T["r.falla"]; $(".cerradura").style.visibility = local ? "hidden" : "";
    $("#nota-sede span").textContent = T[sede === "red" ? "q6.red" : "q6.beta"]; $("#nota-sede a").hidden = sede === "red";
    const frase = falla ? T["r.v4"] : local ? (mudada ? T["r.v5"] + " " : "") + T["r.v3"] : sede === "red" ? T["r.v2"] : T["r.v1"];
    fallo.textContent = frase.replace("{p}", falla && prov.includes("OpenRouter") ? "OpenRouter" : prov); despierta();
  };
  m.closest(".tablero-red").addEventListener("change", (e) => {
    mudada = false;
    if (e.target.name === "modelo" && e.target.value === "qwen" && val("sede") === "beta") { $("input[value=red]").checked = true; mudada = true; }
    if (e.target.name === "sede" && e.target.value === "beta" && val("modelo") === "qwen") $("input[value=claude]").checked = true;
    if (e.target.name === "sede") Acta.anota(e.target.value === "red" ? "Mudó LiTT a la red de su despacho." : "Regresó LiTT a la beta.");
    if (e.target.name === "modelo") Acta.anota("Eligió el modelo " + MOD[e.target.value][0] + ".");
    pon();
  });
  llave.addEventListener("click", () => { falla = !falla; if (falla) Acta.una("llave", "Hizo fallar la llave. LiTT se detuvo y no usó otra."); pon(); });
  const centro = (s) => { const a = $(s, m).getBoundingClientRect(), b = m.getBoundingClientRect(), u = U(); return [(a.left - b.left + a.width / 2) / u, (a.top - b.top + a.height / 2) / u]; };
  const linea = ([x1, y1], [x2, y2], roto, t, ida) => {
    const n = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) | 0; ctx.fillStyle = roto ? "#F4412F" : "#8A5F14";
    for (let i = 0; i < n; i += 1) { if (roto && Math.abs(i - n / 2) < 7) continue; if ((i >> 1) % 3 === 2) continue; ctx.fillRect(Math.round(mezcla(x1, x2, i / n)), Math.round(mezcla(y1, y2, i / n)), 1, 1); }
    if (roto) { const cx = Math.round((x1 + x2) / 2), cy = Math.round((y1 + y2) / 2); for (let i = -4; i <= 4; i++) { ctx.fillRect(cx + i, cy + i, 2, 1); ctx.fillRect(cx + i, cy - i, 2, 1); } return; }
    for (let q = 0; q < 3; q++) { let k = (t / 2600 + q / 3) % 1; if (!ida && q === 1) k = 1 - k; ctx.fillStyle = q === 1 ? "#ECECE6" : "#FFB21E"; ctx.fillRect(Math.round(mezcla(x1, x2, k)) - 1, Math.round(mezcla(y1, y2, k)) - 1, 3, 3); }
  };
  const pinta = (t) => {
    const u = U(), W = Math.round(c.clientWidth / u), H = Math.round(c.clientHeight / u); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } ctx.clearRect(0, 0, W, H);
    const tu = centro(".n-tu"), li = centro(".n-litt"), d = centro(".n-docs"), mo = centro(".n-mod");
    linea(tu, li, false, t); linea(li, d, false, t + 700); linea(li, mo, falla, t + 1300);
  };
  let t0 = 0; const despierta = enVista(m, (t) => { if (t - t0 < 40) return; t0 = t; pinta(quieto() ? 600 : t); if (quieto()) return false; });
  pon();
}

/* ───────── que pregunten: contestas tú, con lo que hiciste arriba ───────── */
function pliego() {
  const s = $("#respuestas"), filas = $$(".contesta li", s), contra = $(".contra", s), globo = $(".globo span", s);
  const MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"], CUANTOS = ["ninguno", "uno", "dos", "los tres"];
  const llena = (k, o) => T[k].replace(/\{(\w+)\}/g, (_, x) => o[x]);
  Visita.oye((v) => {
    const a = v.dec.filter(Boolean).length, r = v.dec.length - a, f = v.aviso.getDate() + "\u00a0de\u00a0" + MES[v.aviso.getMonth()];
    [
      [T["preg.a1." + (v.cita || 3)], v.cita],
      [T["preg.a2" + (v.postura === null ? "" : "." + v.postura)], v.postura !== null],
      [llena(v.asignada ? "preg.a3.si" : "preg.a3", { f, n: Fecha.entre(Fecha.hoy(), v.aviso) }), v.asignada],
      [!v.dec.length ? T["preg.a4"] : v.dec.length < 3 ? llena("preg.a4.va", { n: CUANTOS[v.dec.length] }) : a === 3 ? llena("preg.a4.3", { h: v.hora }) : a === 0 ? T["preg.a4.0"] : llena("preg.a4.si", { h: v.hora, a: CUANTOS[a], r: CUANTOS[r] }), v.dec.length],
      [T["preg.a5" + (v.app ? "." + v.app.toLowerCase() : "")], v.app],
      [T["preg.a6." + (v.modelo === "qwen" ? "local" : v.sede)], v.sede === "red" || v.modelo !== "claude"],
    ].forEach(([texto, tuya], i) => { $(".resp span", filas[i]).textContent = texto; $("i", filas[i]).hidden = !tuya; });
  });
  const listo = () => Acta.una("pliego", "Contestó las seis preguntas.");
  if (quieto()) return alVer(filas[5], listo);
  /* 1 a 1 con el scroll: cada respuesta se escribe al subir por la pantalla */
  const mide = () => {
    const c = s.getBoundingClientRect(), alto = innerHeight, u = U(); if (c.top > alto || c.bottom < 0) return;
    filas.forEach((li, i) => {
      const r = li.lastElementChild, p = Math.round(clamp((alto * 0.9 - li.getBoundingClientRect().top) / (alto * 0.26), 0, 1) * 18) / 18;
      if (+r.dataset.p === p) return; r.dataset.p = p; r.style.clipPath = p === 1 ? "none" : `inset(-8px ${((1 - p) * 100).toFixed(2)}% -8px -8px)`;
      if (i === 5 && p === 1) listo();
    });
    const k = clamp((alto * 0.94 - (c.bottom - 124 * u)) / (alto * 0.5), 0, 1);
    contra.style.transform = `translateY(${Math.round(k * 39) * u}px)`;
    const dice = k < 0.34 ? T["inter.globo"] : k < 0.68 ? "…" : T["preg.fin"]; if (globo.textContent !== dice) globo.textContent = dice;
  };
  filas.forEach((li) => { li.lastElementChild.dataset.p = 0; li.lastElementChild.style.clipPath = "inset(-8px 100% -8px -8px)"; });
  addEventListener("scroll", mide, { passive: true }); addEventListener("resize", mide); mide();
}

/* ───────── la caja: 3D de verdad, a la resolución de 1994 ───────── */
function caja() {
  const c = $("#caja3d"), ctx = c.getContext("2d"), W = 150, H = 196, D = 34, AN = 210, AL = 236;
  c.width = AN; c.height = AL;
  const FRENTE = -0.62, ATRAS = Math.PI + 0.42, VUELTA = Math.PI * 2;
  const tex = {}; let yaw = FRENTE, pit = 0.17, vel = 0, agarre = null, metaY = null, despierta = () => {}, volteada = false, espalda = "atras", sucia = false;
  const carga = (n) => new Promise((r) => { const i = new Image(); i.onload = () => { tex[n] = i; r(); }; i.onerror = r; i.src = `${RAIZ}art/caja-${n}.png`; });
  /* gira por el camino corto */
  const hacia = (ang) => { let d = (ang - yaw) % VUELTA; if (d > Math.PI) d -= VUELTA; if (d < -Math.PI) d += VUELTA; metaY = yaw + d; vel = 0; if (quieto()) { yaw = metaY; metaY = null; } despierta(); };
  const pinta = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, AN, AL); ctx.imageSmoothingEnabled = false;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pit), sp = Math.sin(pit);
    /* gira en Y y luego inclina en X; proyección ortogonal */
    const pr = (x, y, z) => { const X = x * cy + z * sy, Z = -x * sy + z * cy; return [AN / 2 + X, AL / 2 - 4 + y * cp - Z * sp * 1, y * sp + Z * cp]; };
    /* sombra tramada en el piso */
    const base = [[-W / 2, D / 2], [W / 2, D / 2], [W / 2, -D / 2], [-W / 2, -D / 2]].map(([x, z]) => pr(x, H / 2, z));
    ctx.fillStyle = "#151A26"; const yb = Math.max(...base.map((p) => p[1])), xa = Math.min(...base.map((p) => p[0])), xb = Math.max(...base.map((p) => p[0]));
    for (let y = 0; y < 9; y++) for (let x = Math.floor(xa) - 6 + y; x < xb + 14 - y; x++) if (BAYER[(y & 3) * 4 + (x & 3)] < 0.62 - y * 0.06) ctx.fillRect(x, Math.round(yb) - 3 + y, 1, 1);
    const w = W / 2, h = H / 2, d = D / 2;
    const caras = [["frente", [-w, -h, d], [w, -h, d], [-w, h, d], W, H], ["atras", [w, -h, -d], [-w, -h, -d], [w, h, -d], W, H], ["lomo", [w, -h, d], [w, -h, -d], [w, h, d], D, H], ["lomo", [-w, -h, -d], [-w, -h, d], [-w, h, -d], D, H], ["tapa", [-w, -h, -d], [w, -h, -d], [-w, -h, d], W, D]];
    caras.map(([n, o, a, b, tw, th]) => { const O = pr(...o), A = pr(...a), B = pr(...b), ux = A[0] - O[0], uy = A[1] - O[1], vx = B[0] - O[0], vy = B[1] - O[1]; return { n, O, ux, uy, vx, vy, tw, th, z: ux * vy - uy * vx }; }).filter((f) => f.z > 0.5).forEach((f) => {
      ctx.setTransform(f.ux / f.tw, f.uy / f.tw, f.vx / f.th, f.vy / f.th, f.O[0], f.O[1]); const cara = tex[f.n === "atras" ? espalda : f.n] || tex[f.n]; if (cara) ctx.drawImage(cara, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = "#151A26";
      const L = (x1, y1, x2, y2) => { const n = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))); for (let i = 0; i <= n; i++) ctx.fillRect(Math.round(x1 + ((x2 - x1) * i) / n) - 1, Math.round(y1 + ((y2 - y1) * i) / n) - 1, 2, 2); };
      const [x, y] = f.O; L(x, y, x + f.ux, y + f.uy); L(x + f.ux, y + f.uy, x + f.ux + f.vx, y + f.uy + f.vy); L(x + f.ux + f.vx, y + f.uy + f.vy, x + f.vx, y + f.vy); L(x + f.vx, y + f.vy, x, y);
    });
  };
  const vio = () => { const k = Math.cos(yaw); if (k < -0.5) Acta.una("caja", "Volteó la caja y leyó los requisitos."); };
  c.addEventListener("pointerdown", (e) => { agarre = { x: e.clientX, y: e.clientY, t: performance.now() }; metaY = null; vel = 0; c.setPointerCapture(e.pointerId); despierta(); });
  c.addEventListener("pointermove", (e) => { if (!agarre) return; const dx = e.clientX - agarre.x, dy = e.clientY - agarre.y, t = performance.now(); yaw += dx / (U() * 62); if (e.pointerType === "mouse") pit = clamp(pit + dy / (U() * 120), -0.42, 0.5); vel = (dx / (U() * 62) / Math.max(8, t - agarre.t)) * 16; agarre = { x: e.clientX, y: e.clientY, t }; });
  const suelta = () => { agarre = null; vio(); }; c.addEventListener("pointerup", suelta); c.addEventListener("pointercancel", suelta);
  const botones = $$("#lista-funciones button");
  const marca = (b) => botones.forEach((q) => { q.setAttribute("aria-pressed", q === b); q.parentElement.classList.toggle("activa", q === b); });
  $("#voltea").addEventListener("click", () => {
    volteada = Math.cos(yaw) < 0; volteada = !volteada; espalda = "atras"; sucia = true; if (innerWidth > 860) marca(null);
    hacia(volteada ? ATRAS : FRENTE); if (volteada) Acta.una("caja", "Volteó la caja y leyó los requisitos.");
  });
  /* cada función enseña su pantalla en la contraportada */
  const ensena = (b) => {
    if (b.getAttribute("aria-pressed") === "true") return;
    marca(b); espalda = "atras-" + b.dataset.f; sucia = true; const yaDeEspaldas = Math.cos(yaw) < -0.5;
    if (innerWidth > 860) { hacia(ATRAS - 0.14); if (yaDeEspaldas && !quieto()) yaw = metaY - 0.2; }
    Acta.una("pantallas", "Miró las pantallas atrás de la caja.");
  };
  botones.forEach((b) => {
    /* en angosto solo cuenta el toque: al abrirse una pantalla la lista se recorre y un puntero quieto elegiría la de al lado */
    b.addEventListener("pointerenter", (e) => { if (innerWidth > 860 && e.pointerType === "mouse") ensena(b); });
    b.addEventListener("focus", () => { if (innerWidth > 860 && b.matches(":focus-visible")) ensena(b); });
    b.addEventListener("click", () => { if (innerWidth <= 860 && b.getAttribute("aria-pressed") === "true") return marca(null); ensena(b); });
  });
  if (innerWidth <= 860) marca(botones[0]);
  alVer($("#funciones"), () => botones.forEach((b) => carga("atras-" + b.dataset.f).then(() => { sucia = true; despierta(); })), 0.01);
  Promise.all(["frente", "lomo", "atras", "tapa"].map(carga)).then(() => {
    pinta(); let ay = null, ap = null;
    despierta = enVista(c, () => {
      if (metaY !== null) { yaw = mezcla(yaw, metaY, 0.14); if (Math.abs(metaY - yaw) < 0.005) { yaw = metaY; metaY = null; } }
      else if (!agarre && Math.abs(vel) > 0.0015 && !quieto()) { yaw += vel; vel *= 0.955; }
      if (yaw !== ay || pit !== ap || sucia) { pinta(); ay = yaw; ap = pit; sucia = false; return; }
      return agarre ? undefined : false;
    });
  });
}

/* ───────── próximos estrenos: el videoclub ─────────
   Un solo reloj mueve todo y pon() depende nada más de t: por eso la pausa detiene
   la tele entera y al regresar la cinta el avance se ve al revés.
   En cada avance: data-a, cuándo entra · data-z, cuándo sale · data-c, cuándo cambia ·
   data-r, entre qué y qué se escribe · data-m, de dónde llega y en cuánto tiempo.
   Lo que queda al final es lo que hay que leer; sin movimiento se ve directo eso. */
function estrenos() {
  const club = $("#videoclub"), equipo = $("#equipo"), cintas = $$(".cv", club), tubo = $("#tubo"), boca = $("#boca"), mano = $("#control");
  const cartel = $(".cartel", tubo), letrero = $(".letrero span", tubo), demo = $(".demo", tubo), modo = $("#modo"), cuenta = $("#cuenta"), led = $("#led"), sinopsis = $("#sinopsis"), boton = $("#pausa-v");
  const angosto = matchMedia("(max-width: 1239px)"), PRESENTA = 380, CARTEL = 1300, CORTE = 3200, AVANCE = 3340;
  const v = (k) => [].concat(T["av." + k]).map(esc), tit = (k) => `<p class="tt">${v(k)[0]}</p>`, fin = (t, x) => `<p class="fin" data-a="${t}">${x}</p>`;
  const ren = (t, izq, der) => `<p class="par" data-a="${t}"><span>${izq}</span><span>${der}</span></p>`;
  const cambia = (t, antes, luego) => `<span class="cambia"><span data-z="${t}">${antes}</span><span data-a="${t}">${luego}</span></span>`;
  const mal = (x) => `<mark class="mal">${x}</mark>`, bien = (x) => `<mark>${x}</mark>`, rango = (n) => [...Array(n).keys()];

  const AVANCES = {
    firmar() {
      const [a, b, c, d] = ["f1", "f2", "f3", "f4"].map(v), n = [2600, 3500, 4400];
      const quedan = `<span class="cambia"><span data-z="${n[0]}">3</span><span data-a="${n[0]}" data-z="${n[1]}">2</span><span data-a="${n[1]}" data-z="${n[2]}">1</span><span data-a="${n[2]}">0</span></span>`;
      return [tit("f0") + ren(200, a[0], a[1]) + ren(550, b[0], cambia(n[0], mal(b[1]), bien(b[2]))) + ren(900, c[0], cambia(n[1], mal(c[1]), bien(c[2]))) + ren(1250, d[0], cambia(n[2], mal(d[1]), bien(d[2]))) + `<p class="par total" data-a="1700"><span>${v("f5")[0]}</span><b>${quedan}</b></p>`, 5200];
    },
    anexos() {
      const [de, a] = v("a1");
      return [tit("a0") + `<p data-a="250"><del>${de}</del></p><p data-a="800"><mark>${a}</mark></p><p class="hojas">${rango(11).map((i) => `<i data-a="${1300 + i * 60}" data-c="${3900 + i * 130}"></i>`).join("")}</p><p class="par" data-a="2300"><span>${v("a2")[0]}</span><span class="bt" data-c="3600">${v("a3")[0]}</span></p>` + fin(5500, v("a4")[0]), 6200];
    },
    contra() {
      /* diez cambios revueltos que se separan en dos renglones */
      const mio = [2, 5, 8]; let a = 0, b = 0;
      const cuadros = rango(10).map((i) => { const es = mio.includes(i), k = es ? a++ : b++, y = es ? 0 : 1; return `<i class="${es ? "tuyo" : "suyo"}" style="--x:${k};--y:${y}" data-a="${450 + i * 90}" data-c="2300" data-m="${(i - k) * 8},${-y},2300,2900"></i>`; }).join("");
      const [n, m] = v("c1"), [t1, t2] = v("c2"), [x, y] = v("c3");
      return [tit("c0") + ren(250, n, m) + `<div class="separa">${cuadros}<span data-a="3100">${t1}</span><span data-a="3300">${t2}</span></div>` + ren(4100, x, y) + fin(4900, v("c4")[0]), 5700];
    },
    acepta() {
      const [a, b, c, d] = v("b1");
      return [tit("b0") + `<div class="papelito" data-a="300"><p>${a}<del>${b}</del> <ins>${c}</ins>${d}</p><p data-a="1100">${v("b2")[0]}</p><p class="bts" data-a="1700"><span class="bt" data-c="3500">${v("b3")[0]}<img class="arte flecha" src="${RAIZ}art/cursor.png" alt="" style="--w:9;--h:14" data-a="2100" data-m="62,3,2100,3200"></span><span class="bt">${v("b4")[0]}</span></p></div>` + fin(3900, v("b5")[0]), 4800];
    },
    notario() {
      const [f, e] = v("n2");
      const que = [`<img class="arte rubrica" src="${RAIZ}art/rubrica-1.png" alt="" style="--w:34;--h:11" data-r="1500,2100">`, `<img class="arte rubrica" src="${RAIZ}art/rubrica-2.png" alt="" style="--w:34;--h:11" data-r="2500,3100">`, `<span data-a="3600">${mal(f)}</span>`, `<span data-a="3900">${e}</span>`, `<span data-a="4100">${e}</span>`];
      return [tit("n0") + v("n1").map((x, i) => ren(200 + i * 160, `${i + 1} ${x}`, que[i])).join("") + fin(4700, v("n3")[0]), 5500];
    },
    anoche() {
      const q = v("i2");
      return [tit("i0") + v("i1").map((h, i) => `<p data-r="${300 + i * 950},${900 + i * 950}">${h} ${q[i]}</p>`).join("") + fin(4500, v("i3")[0]), 5300];
    },
    cliente: () => [tit("k0") + v("k1").map((x, i) => `<p class="${i % 2 ? "dona" : "quien"}" data-a="${[350, 1500, 2800, 4000][i]}">${x}</p>`).join(""), 5000],
    correo() {
      const [a, b, c] = v("m1"), f = (t, k) => ren(t, ...v(k));
      return [tit("m0") + `<p data-r="300,900">${a}</p><p class="par" data-a="1000"><span class="bt" data-c="2600">${v("m2")[0]}<img class="arte flecha" src="${RAIZ}art/cursor.png" alt="" style="--w:9;--h:14" data-a="1300" data-z="3300" data-m="62,3,1300,2300"></span>${cambia(2900, mal(b), bien(c))}</p>` + f(3500, "m3") + f(3900, "m4") + f(4300, "m5") + fin(5000, v("m6")[0]), 5800];
    },
    reforma() {
      const m = v("r3"), pinta = [(x) => x, mal, bien];
      return [tit("r0") + `<p data-r="300,900">${v("r1")[0]}</p>` + v("r2").map((x, i) => ren(1400 + i * 750, x, `<span data-a="${1850 + i * 750}">${pinta[i](m[i])}</span>`)).join("") + fin(4400, v("r4")[0]), 5200];
    },
    archivo() {
      const [p, no, si] = v("x2"), t = [1100, 2100, 3100, 4300];
      return [tit("x0") + v("x1").map((x, i) => ren(300 + i * 1000, x, cambia(t[i], p, i === 3 ? bien(si) : no))).join("") + fin(4900, v("x3")[0]), 5700];
    },
    juridico() {
      const q = v("j1"), a = v("j2"), b = v("j3"), en = [900, 300, 1500], m = [`0,1,2700,3100`, `0,-1,2700,3100`, ""];
      return [tit("j0") + q.map((x, i) => `<p class="par" data-a="${en[i]}"${m[i] && ` data-m="${m[i]}"`}><span><span class="orden" data-a="3300">${i + 1}</span> ${x}</span>${cambia(3300 + i * 250, a[i], i ? (i === 1 ? bien(b[i]) : b[i]) : mal(b[i]))}</p>`).join("") + fin(4500, v("j4")[0]), 5300];
    },
  };

  let t = CARTEL, dir = 1, corre = false, ult = 0, dur = AVANCE, fase = "", marcas = [], actual = null, turno = 0, despierta = () => {};
  const num = (e, k) => (e.dataset[k] ? e.dataset[k].split(",").map(Number) : null);
  const escribe = (el, x) => { if (el.textContent !== x) el.textContent = x; };
  const estado = () => {
    const alFin = t >= dur;
    escribe(modo, T[dir < 0 ? "av.atras" : corre ? "av.play" : alFin ? "av.alto" : "av.alto2"]);
    escribe(boton, T[corre ? "av.pausa" : alFin ? "av.regresa" : "av.sigue"]);
    led.classList.toggle("doce", !corre);
  };
  const pon = () => {
    const f = t < PRESENTA ? "nieve" : t < CARTEL ? "presenta" : t < CORTE ? "cartel" : t < AVANCE ? "nieve" : "demo";
    if (f !== fase) tubo.dataset.fase = fase = f;
    const d = quieto() ? 1e9 : t - AVANCE;
    for (const m of marcas) {
      const s = m.e.style;
      if (m.v !== null) { const x = d >= m.a && d < m.z ? "" : "hidden"; if (x !== m.v) s.visibility = m.v = x; }
      if (m.c) m.e.classList.toggle("ya", d >= m.c[0]);
      if (m.r) { const p = clamp((d - m.r[0]) / (m.r[1] - m.r[0]), 0, 1), x = p >= 1 ? "" : `inset(0 ${100 - Math.round(p * m.n) / m.n * 100}% 0 0)`; if (x !== m.x) s.clipPath = m.x = x; }
      if (m.m) { const p = 1 - Math.round(clamp((d - m.m[2]) / (m.m[3] - m.m[2]), 0, 1) * 8) / 8, x = p ? `translate(calc(${m.m[0] * p} * var(--u)), calc(${m.m[1] * p} * var(--ren)))` : ""; if (x !== m.y) s.transform = m.y = x; }
    }
    const reloj = `0:${String(Math.floor(t / 1000)).padStart(2, "0")}`;
    escribe(cuenta, reloj); escribe(led, corre ? reloj : "12:00");
  };
  const carga = (k) => {
    cartel.src = `${RAIZ}art/av-${k}.png`; letrero.textContent = T[`est.${k}.t`];
    const [html, d] = AVANCES[k](); demo.innerHTML = html; dur = AVANCE + d;
    marcas = $$("[data-a],[data-z],[data-c],[data-r],[data-m]", demo).map((e) => ({ e, a: +(e.dataset.a ?? -1e9), z: +(e.dataset.z ?? 1e12), v: e.dataset.a || e.dataset.z ? "?" : null, c: num(e, "c"), r: num(e, "r"), m: num(e, "m"), n: e.tagName === "IMG" ? 9 : Math.max(1, e.textContent.length) }));
  };
  /* sin espacio, la tele se abre dentro de la cinta; el renglón que tocaste no se mueve de su lugar */
  const acomoda = () => {
    const casa = angosto.matches ? actual : club; if (equipo.parentElement === casa) return;
    const y = actual.getBoundingClientRect().top;
    if (casa === club) club.prepend(equipo); else casa.append(equipo);
    const mov = actual.getBoundingClientRect().top - y; if (turno && Math.abs(mov) > 1) scrollBy({ top: mov, behavior: "instant" });
  };
  const aprieta = () => { if (!quieto()) mano.animate([{ transform: "none" }, { transform: `translate(${-3 * U()}px, ${-2 * U()}px)` }, { transform: "none" }], { duration: 220, easing: "steps(3, end)" }); };
  /* la cinta sale de la pila, se acuesta y la videocasetera se la traga */
  const vuela = async (li) => {
    if (quieto()) return;
    const u = U(), z = equipo.currentCSSZoom || 1, m = $(".mini", li), de = (m.offsetWidth ? m : $("b", li)).getBoundingClientRect(), b = boca.getBoundingClientRect(), e = equipo.getBoundingClientRect(), c = new Image();
    c.src = RAIZ + "art/videocasete.png"; c.alt = ""; c.className = "arte casete"; c.style.cssText = "--w:62;--h:34"; equipo.append(c);
    const x = b.left - e.left - 2 * u, y = b.top - e.top, ir = (a, c) => `translate(${Math.round(a / z)}px, ${Math.round(c / z)}px)`;
    equipo.classList.add("traga");
    await c.animate([
      { transform: ir(de.left - e.left, de.top - e.top - 6 * u), clipPath: "inset(0)", easing: "cubic-bezier(.3,.7,.3,1)" },
      { transform: ir(x, y - 38 * u), clipPath: "inset(0)", offset: 0.56, easing: "steps(4, end)" },
      { transform: `${ir(x, y - 12 * u)} scaleY(.28)`, clipPath: "inset(0)", offset: 0.78, easing: "steps(4, end)" },
      { transform: `${ir(x, y - 12 * u)} scaleY(.28)`, clipPath: "inset(0 0 100% 0)" },
    ], { duration: 640 }).finished.catch(() => {});
    c.remove(); equipo.classList.remove("traga");
  };
  const toca = () => { t = quieto() ? CARTEL : 0; dir = 1; ult = 0; corre = true; pon(); estado(); despierta(); };
  const elige = async (li) => {
    const yo = ++turno, k = li.dataset.v; aprieta(); actual = li;
    cintas.forEach((c) => { c.classList.toggle("fuera", c === li); $("button", c).setAttribute("aria-pressed", c === li); });
    acomoda(); sinopsis.textContent = T[`est.${k}.s`]; corre = false;
    $$(".casete", equipo).forEach((c) => c.remove());
    await vuela(li); if (yo !== turno) return;
    carga(k); toca(); Acta.una("videoclub", `Rentó «${T[`est.${k}.t`].replace(/[¿?]/g, "")}».`);
  };

  /* la primera cinta ya está puesta y arranca sola cuando la tele se ve */
  actual = cintas[0]; actual.classList.add("fuera"); $("button", actual).setAttribute("aria-pressed", "true");
  acomoda(); carga(actual.dataset.v); pon(); estado();
  cintas.forEach((li) => $("button", li).addEventListener("click", () => elige(li)));
  angosto.addEventListener("change", acomoda);
  boton.addEventListener("click", () => {
    aprieta();
    if (corre) corre = false;
    else if (t >= dur && quieto()) return toca();
    else { dir = t >= dur ? -1 : 1; ult = 0; corre = true; }
    pon(); estado(); despierta();
  });
  despierta = enVista(tubo, (ahora) => {
    if (!corre) return false;
    const dt = ult ? Math.min(50, ahora - ult) : 16; ult = ahora; t += dir < 0 ? -dt * 9 : dt;
    if (t <= 0) { t = 0; dir = 1; estado(); }
    if (t >= dur) { t = dur; corre = false; estado(); }
    pon(); if (!corre) return false;
  }, "0px");
  alVer(tubo, () => { if (!turno) toca(); }, 0.6);
  alVer(club, () => ["videocasete", "cursor", "nieve", ...cintas.map((c) => "av-" + c.dataset.v)].forEach((n) => { new Image().src = `${RAIZ}art/${n}.png`; }), 0.01);
}

/* ───────── ratificación: firmas al margen y al calce ───────── */
function ratifica() {
  const s = $("#firma"), res = $(".resumen", s), n = $("#foja-n"), pl = $("#pluma"), foja = $(".foja", s), sello = $(".firma .arte", s), baja = $("#baja"), rub = $("#rubrica");
  const ctx = pl.getContext("2d"); let trazo = 0, firmado = false, ult = null, puntos = [];
  const pon = () => {
    const t = Acta.todo(), v = t.slice(-7); n.textContent = t.length === 1 ? "1 renglón" : t.length + " renglones";
    res.innerHTML = (t.length > 7 ? `<li><time>…</time><span>${t.length - 7} ${t.length === 8 ? "renglón anterior" : "renglones anteriores"}.</span></li>` : "") + v.map((r) => `<li><time>${r.hora.slice(0, 5)}</time><span>${esc(r.texto)}</span></li>`).join("");
  };
  Acta.oye(pon); pon();
  const margen = document.createElement("canvas"); margen.className = "al-margen"; margen.setAttribute("aria-hidden", "true"); foja.append(margen); const cm = margen.getContext("2d");
  const talla = () => { const u = U(), w = Math.round(pl.clientWidth / u), h = Math.round(pl.clientHeight / u); if (pl.width !== w || pl.height !== h) { pl.width = w; pl.height = h; } };
  const raya = (a, b) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y), g = d > 9 ? 1 : 2; ctx.fillStyle = "#2340E8"; const k = Math.max(1, Math.ceil(d));
    for (let i = 0; i <= k; i++) ctx.fillRect(Math.round(mezcla(a.x, b.x, i / k)), Math.round(mezcla(a.y, b.y, i / k)), g, g); trazo += d;
  };
  /* la misma firma, girada, al margen */
  const alMargen = () => {
    if (!puntos.length) return; const u = U(), w = Math.round(margen.clientWidth / u), h = Math.round(margen.clientHeight / u); margen.width = w; margen.height = h; cm.fillStyle = "#2340E8";
    const xs = puntos.flat().map((p) => p.x), ys = puntos.flat().map((p) => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = Math.min((h - 4) / Math.max(1, x1 - x0), (w - 4) / Math.max(1, y1 - y0), 0.8);
    puntos.forEach((t) => t.forEach((p, i) => { if (!i) return; const a = t[i - 1], m = Math.ceil(Math.hypot(p.x - a.x, p.y - a.y)) || 1; for (let j = 0; j <= m; j++) { const X = mezcla(a.x, p.x, j / m), Y = mezcla(a.y, p.y, j / m); cm.fillRect(Math.round(2 + (Y - y0) * k), Math.round(h - 2 - (X - x0) * k), 1, 1); } }));
  };
  const cierra = async () => {
    if (firmado || trazo < 50) return; firmado = true; alMargen(); await espera(420); sello.hidden = false; baja.hidden = false; rub.hidden = true;
    if (!quieto()) foja.animate([{ transform: "none" }, { transform: `translate(${U()}px, ${U()}px)` }, { transform: "none" }], { duration: 120, easing: "steps(2)" });
    Acta.anota("Firmó al margen y al calce.", "firma");
  };
  const en = (e) => { const r = pl.getBoundingClientRect(), u = U(); return { x: (e.clientX - r.left) / u, y: (e.clientY - r.top) / u }; };
  let fin = 0;
  pl.addEventListener("pointerdown", (e) => { if (firmado) return; talla(); clearTimeout(fin); pl.setPointerCapture(e.pointerId); ult = en(e); puntos.push([ult]); });
  pl.addEventListener("pointermove", (e) => { if (!ult) return; (e.getCoalescedEvents?.() || [e]).forEach((q) => { const p = en(q); raya(ult, p); puntos.at(-1).push(p); ult = p; }); });
  const suelta = () => { ult = null; clearTimeout(fin); fin = setTimeout(cierra, 700); }; pl.addEventListener("pointerup", suelta); pl.addEventListener("pointercancel", suelta);
  rub.addEventListener("click", async () => {
    if (firmado) return; talla(); ctx.clearRect(0, 0, pl.width, pl.height); puntos = [[]]; trazo = 0; const w = pl.width, h = pl.height, K = 130, e = Math.min(1, w / 230); let a = null;
    for (let i = 0; i <= K; i++) { const t = i / K, p = { x: w * 0.5 + e * (-88 + 176 * t + 26 * Math.sin(t * 21)), y: h * 0.52 + e * (17 * Math.sin(t * 27) * (1 - t * 0.55) - 9 * Math.sin(t * 5) + (t > 0.86 ? (t - 0.86) * 60 : 0)) }; if (a) raya(a, p); puntos[0].push(p); a = p; if (!quieto() && i % 3 === 0) await espera(12); }
    cierra();
  });
  baja.addEventListener("click", () => {
    const t = ["ACTA DE VISITA A LA PÁGINA DE LiTT", new Date().toLocaleDateString("es-MX", { dateStyle: "long" }), "", ...Acta.todo().map((r) => `${String(r.n).padStart(2, "0")}  ${r.hora}  ${r.texto}`), "", T["acta.cierre"], "", "litt.asteroitt.com"].join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + t], { type: "text/plain;charset=utf-8" })); a.download = "acta-litt.txt"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  });
}

/* ───────── la ciudad: tu hora, tu cielo ───────── */
function ciudad() {
  const s = $("#ciudad"), c = $("canvas", s), ctx = c.getContext("2d"), rec = $("#recado-hora"), lamp = $("#lampara");
  const TI = "#151A26", PA = "#ECECE6", AZ = "#2340E8", RO = "#F4412F", AM = "#FFB21E";
  const forzada = new URLSearchParams(location.search).get("hora");
  const ahora = () => { const d = new Date(); if (forzada) d.setHours(+forzada, 14); return d; };
  const im = {}; const trae = (n) => new Promise((r) => { const i = new Image(); i.onload = () => { im[n] = i; r(); }; i.onerror = r; i.src = `${RAIZ}art/${n}.png`; });
  let W = 0, H = 262, base = null, ventanas = [], letrero = null, oficina = null, gato = null, apagada = false, noche = true, piso = 0, vx = -80, despierta = () => {};
  const momento = (h) => (h < 6 ? "madrugada" : h < 9 ? "temprano" : h < 14 ? "manana" : h < 18 ? "tarde" : h < 21 ? "noche" : "tardisimo");
  const CIELO = { madrugada: [[0, TI], [0.62, TI], [1, AZ]], temprano: [[0, AZ], [0.54, AZ], [0.78, RO], [0.98, AM]], manana: [[0, AZ], [0.56, AZ], [0.92, PA], [1, PA]], tarde: [[0, AZ], [0.54, AZ], [0.8, PA], [1, AM]], noche: [[0, TI], [0.2, AZ], [0.55, AZ], [0.8, RO], [1, AM]], tardisimo: [[0, TI], [0.42, TI], [0.95, AZ]] };
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const dado = (n) => { let a = n; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

  function construye() {
    const u = U(); W = Math.ceil(c.clientWidth / u); H = Math.round(c.clientHeight / u); c.width = W; c.height = H; ctx.imageSmoothingEnabled = false;
    const m = momento(ahora().getHours()), est = CIELO[m], r = dado(1985); noche = m === "madrugada" || m === "tardisimo" || m === "noche";
    s.style.setProperty("--cielo-letra", PA);
    base = document.createElement("canvas"); base.width = W; base.height = H; const b = base.getContext("2d"), hz = Math.round(H * 0.8);
    /* cielo tramado entre tintas */
    const id = b.createImageData(W, H), q = est.map(([y, k]) => [y * hz, rgb(k)]);
    for (let y = 0; y < H; y++) { let i = 0; while (i < q.length - 2 && y > q[i + 1][0]) i++; const [a, ca] = q[i], [z, cz] = q[i + 1], t = clamp((y - a) / Math.max(1, z - a), 0, 1); for (let x = 0; x < W; x++) { const k = t > BAYER[(y & 3) * 4 + (x & 3)] ? cz : ca, o = (y * W + x) * 4; id.data[o] = k[0]; id.data[o + 1] = k[1]; id.data[o + 2] = k[2]; id.data[o + 3] = 255; } }
    b.putImageData(id, 0, 0);
    const R = (x, y, w, h, k) => { b.fillStyle = k; b.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
    const tr = (x, y, w, h, k, d) => { b.fillStyle = k; for (let j = Math.round(y); j < y + h; j++) for (let i = Math.round(x); i < x + w; i++) if (BAYER[(j & 3) * 4 + (i & 3)] < d) b.fillRect(i, j, 1, 1); };
    if (m === "madrugada" || m === "tardisimo") { for (let i = 0; i < W / 4; i++) { const x = (r() * W) | 0, y = (r() * H * 0.5) | 0; R(x, y, 1, 1, PA); if (r() < 0.08) { R(x - 1, y, 3, 1, PA); R(x, y - 1, 1, 3, PA); } } }
    /* luna o sol */
    { const cx = Math.round(W * (W > 300 ? 0.6 : 0.86)), cy = Math.round(H * (W > 300 ? 0.17 : 0.47)), rad = W > 300 ? 17 : 12, sol = m === "manana" || m === "tarde" || m === "temprano"; for (let y = -rad; y <= rad; y++) for (let x = -rad; x <= rad; x++) { const d = Math.hypot(x, y); if (d > rad) continue; if (!sol && Math.hypot(x + rad * 0.5, y - rad * 0.12) < rad * 0.86) continue; b.fillStyle = sol ? AM : PA; b.fillRect(cx + x, cy + y, 1, 1); } }
    /* volcanes */
    const lejos = noche ? TI : AZ;
    { const pico = Math.round(W * (W > 300 ? 0.8 : 0.86)), y0 = hz - 78; for (let x = 0; x < W; x++) { const d = Math.abs(x - pico), y = Math.max(y0 + Math.max(0, d - 6) * 0.62 + Math.sin(x * 0.7) * 1.2, 0), dor = hz - 42 + Math.sin(x / 19 + 1) * 7 + Math.sin(x / 7) * 3, t = Math.min(y, x < pico - 40 ? dor : 999); if (t > hz) continue; tr(x, t, 1, H - t, lejos, noche ? 0.8 : 0.72); if (d < 24) tr(x, y, 1, Math.max(0, 13 - d * 0.42 + Math.sin(x) * 2.4), PA, 0.95); } }
    /* edificios: atrás tramados, adelante en tinta */
    for (let x = -6; x < W; ) { const w = 16 + r() * 26, h = 34 + r() * 50; tr(x, hz + 22 - h, w, H, TI, noche ? 0.86 : 0.62); if (r() < 0.4) R(x + w / 2, hz + 22 - h - 9, 1, 9, TI); x += w + r() * 5; }
    ventanas = [];
    const rejilla = (x, y, w, h, px, py, vw, vh, p) => { for (let j = y; j + vh <= y + h; j += py) for (let i = x; i + vw <= x + w; i += px) ventanas.push({ x: Math.round(i), y: Math.round(j), w: vw, h: vh, on: r() < p, hasta: 0 }); };
    const pr = { madrugada: 0.07, temprano: 0.12, manana: 0.05, tarde: 0.08, noche: 0.44, tardisimo: 0.2 }[m];
    const tinaco = (x, y) => { R(x, y - 8, 8, 8, TI); R(x + 1, y - 9, 6, 1, TI); R(x + 3, y - 10, 2, 1, TI); R(x + 1, y - 6, 1, 4, PA); };
    const edificio = (x, w, h, t) => { const y = H - h; R(x, y, w, h, TI); if (!noche) { R(x, y, w, 1, PA); } if (t === 1) rejilla(x + 4, y + 7, w - 6, h - 20, 7, 8, 3, 4, pr); else if (t === 2) rejilla(x + 3, y + 8, w - 5, h - 20, 10, 9, 7, 3, pr); else rejilla(x + 4, y + 6, w - 6, h - 20, 5, 11, 2, 6, pr); return y; };
    const chico = W < 300, L = chico ? "neon-chico" : "neon", m0 = ARTE[L], lw = m0.w, lh = m0.h;
    /* el edificio del letrero */
    const ex = Math.round(chico ? (W - lw) / 2 - 2 : W * 0.5), ew = lw + 6, eh = chico ? 74 : 84, ey = H - eh;
    let x = -4, k = 0; const alt = [92, 70, 108, 78, 64, 98, 74, 88, 60, 102];
    while (x < ex - 2) { const w = Math.min(28 + r() * 24, ex - x); const h = (chico ? 0.8 : 1) * alt[k % alt.length]; const y = edificio(x, w, h, 1 + (k % 3)); if (r() < 0.75 && w > 18) tinaco(Math.round(x + 4 + r() * (w - 14)), y); if (r() < 0.4) { const a = Math.round(x + w - 5); R(a, y - 12, 1, 12, TI); R(a - 3, y - 11, 7, 1, TI); R(a - 2, y - 8, 5, 1, TI); } if (k === (chico ? 0 : 3)) gato = { x: Math.round(x + w / 2 - 6), y: y - 17 }; x += w; k++; }
    x = ex + ew; while (x < W) { const w = 24 + r() * 28, h = (chico ? 0.8 : 1) * alt[(k + 3) % alt.length]; const y = edificio(x, w, h, 1 + (k % 3)); if (r() < 0.7) tinaco(Math.round(x + 5 + r() * (w - 16)), y); x += w; k++; }
    edificio(ex, ew, eh, 2);
    /* andamio del letrero */
    const sy = ey - lh - 6; for (let i = ex + 6; i < ex + ew - 4; i += 18) { R(i, sy + lh - 10, 1, 17, TI); for (let j = 0; j < 9; j++) { R(i + j, ey - 9 + j, 1, 1, TI); R(i + 8 - j, ey - 9 + j, 1, 1, TI); } } R(ex + 2, ey - 9, ew - 4, 1, TI);
    letrero = { x: ex + 3, y: sy, n: L };
    /* la Latino y el Ángel */
    if (!chico) {
      const lx = Math.round(W * 0.4), T0 = H - 178; R(lx, H - 118, 30, 118, TI); R(lx + 3, H - 150, 24, 40, TI); R(lx + 7, T0, 16, 40, TI); R(lx + 10, T0 - 7, 10, 8, TI); R(lx + 14, T0 - 40, 2, 36, TI); R(lx + 13, T0 - 18, 4, 1, TI); R(lx + 13, T0 - 26, 4, 1, TI); ventanas = ventanas.filter((v) => v.x + v.w < lx - 1 || v.x > lx + 30 || v.y < T0); rejilla(lx + 3, H - 112, 25, 96, 4, 6, 2, 3, pr + 0.12); rejilla(lx + 6, H - 146, 19, 28, 4, 6, 2, 3, pr + 0.12); rejilla(lx + 9, T0 + 5, 13, 24, 4, 6, 2, 3, pr + 0.12);
      const ax = Math.round(W * 0.315), ay = H - 142; R(ax - 9, H - 22, 20, 22, TI); R(ax - 2, ay + 14, 5, 130, TI); R(ax - 4, ay + 12, 9, 3, TI); [[0, 0, 2, 4], [-1, 4, 4, 5], [-1, 8, 4, 4], [-7, 2, 6, 2], [-6, 4, 5, 1], [-4, 5, 3, 1], [3, 2, 6, 2], [3, 4, 5, 1], [3, 5, 3, 1], [2, -4, 1, 6], [1, -5, 3, 1]].forEach(([dx, dy, w, h]) => R(ax + dx, ay + dy, w, h, noche ? AM : TI));
    }
    /* la oficina que sigue prendida: tú */
    const oy = H - (chico ? 40 : 46), ox = chico ? 12 : Math.round(W * 0.1); oficina = { x: ox, y: oy, w: 38, h: 26 }; ventanas = ventanas.filter((v) => v.x + v.w < ox - 3 || v.x > ox + 41 || v.y + v.h < oy - 3 || v.y > oy + 29);
    R(ox - 2, oy - 2, 42, 30, TI); piso = H - 3;
  }
  function pinta(t) {
    ctx.drawImage(base, 0, 0);
    const ms = performance.now(); ctx.fillStyle = AM;
    for (const v of ventanas) if ((v.on && !v.off) || v.hasta > ms) ctx.fillRect(v.x, v.y, v.w, v.h);
    if (oficina) { const o = oficina, on = !apagada; ctx.fillStyle = on ? AM : "#1F2636"; ctx.fillRect(o.x, o.y, o.w, o.h); ctx.fillStyle = TI; ctx.fillRect(o.x + 18, o.y, 1, on ? 0 : 0);
      if (on) { ctx.fillRect(o.x, o.y + 21, o.w, 1); ctx.fillRect(o.x + 21, o.y + 11, 11, 8); ctx.fillStyle = PA; ctx.fillRect(o.x + 22, o.y + 12, 9, 6); ctx.fillStyle = TI; ctx.fillRect(o.x + 25, o.y + 19, 3, 2); const cab = quieto() ? 0 : Math.floor(t / 1700) % 5 === 0 ? 1 : 0; ctx.fillRect(o.x + 9, o.y + 6 + cab, 6, 7); ctx.fillRect(o.x + 6, o.y + 13 + cab, 11, 9 - cab); ctx.fillRect(o.x + 15, o.y + 16 + cab, 5, 2); }
      ctx.fillStyle = TI; ctx.fillRect(o.x, o.y + 22, o.w, o.h - 22); }
    const rotulo = letrero && im[letrero.n + (!noche ? "-dia" : apagada ? "-off" : "")]; if (rotulo) ctx.drawImage(rotulo, letrero.x, letrero.y);
    if (gato && im.gato) { ctx.drawImage(im.gato, gato.x, gato.y); if (!quieto() && (t / 1000) % 4.3 < 0.16) { ctx.fillStyle = TI; ctx.fillRect(gato.x + 3, gato.y + 5, 7, 1); } }
    if (im.vocho) ctx.drawImage(im.vocho, Math.round(vx), piso - 29);
    ctx.fillStyle = TI; ctx.fillRect(0, H - 3, W, 3);
  }
  const frase = () => { const d = ahora(), dia = d.getDay(), k = dia === 0 || dia === 6 ? "finde" : momento(d.getHours()); rec.innerHTML = `<b>${d.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false })}</b>${esc(apagada ? T["pie.apagada"] : T["pie.hora." + k])}`; };
  /* el vocho avanza con tu scroll, 1 a 1 */
  const maneja = () => { const r = s.getBoundingClientRect(); const p = clamp((innerHeight - r.top) / (r.height + 420), 0, 1); vx = mezcla(-70, W * 0.7, p); despierta(); };
  Promise.all(["neon", "neon-off", "neon-dia", "neon-chico", "neon-chico-off", "neon-chico-dia", "gato", "vocho"].map(trae)).then(() => {
    construye(); frase(); pinta(0); setInterval(frase, 20000);
    let t0 = 0; despierta = enVista(s, (t) => { if (t - t0 < 60) return; t0 = t; pinta(t); if (quieto()) return false; });
    maneja(); addEventListener("scroll", maneja, { passive: true }); let an = innerWidth; addEventListener("resize", () => { if (innerWidth === an) return; an = innerWidth; construye(); maneja(); pinta(0); });
  });
  /* pasar el cursor prende ventanas; tocarlas también */
  const alumbra = (e, radio) => { const r = c.getBoundingClientRect(), u = U(), x = (e.clientX - r.left) / u, y = (e.clientY - r.top) / u, ms = performance.now(); let n = 0; for (const v of ventanas) { const d = Math.hypot(v.x - x, v.y - y); if (d < radio) { v.hasta = ms + 900 + (radio - d) * 60; n++; } } if (n) { despierta(); Acta.una("ventanas", "Prendió ventanas ajenas."); } };
  c.addEventListener("pointermove", (e) => alumbra(e, 13)); c.addEventListener("pointerdown", (e) => alumbra(e, 18));
  lamp.addEventListener("click", async () => {
    apagada = !apagada; lamp.setAttribute("aria-pressed", apagada); $("span", lamp).textContent = apagada ? T["pie.prende"] : T["pie.lampara"]; lamp.classList.add("jala"); setTimeout(() => lamp.classList.remove("jala"), 130);
    frase(); Acta.anota(apagada ? "Apagó la luz." : "Volvió a prender la luz."); despierta();
    const v = ventanas.slice().sort((a, b) => a.x - b.x + (a.y - b.y) * 0.2), paso = Math.ceil(v.length / 30); for (let i = 0; i < v.length; i += paso) { v.slice(i, i + paso).forEach((q) => { q.off = apagada; q.hasta = 0; }); if (!quieto()) await espera(26); despierta(); }
  });
}

/* ───────── arranque ───────── */
/* secciones de la página anterior: los enlaces que ya circulan llegan a su equivalente */
const ANTES = { "que-hace": "interrogatorio", "por-que": "interrogatorio", proximamente: "estrenos" };
const nueva = ANTES[location.hash.slice(1)];
if (nueva) { history.replaceState(null, "", "#" + nueva); document.getElementById(nueva).scrollIntoView(); }
[barra, portada, muro, remate, interrogatorio, citas, fundamentos, formacion, gimnasio, donna, autorizo, acta, programa, papeles, pliego, caja, estrenos, ratifica, ciudad].forEach((f) => { try { f(); } catch (e) { console.error(f.name, e); } });
})();
