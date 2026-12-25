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
