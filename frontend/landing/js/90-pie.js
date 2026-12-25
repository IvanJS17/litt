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
