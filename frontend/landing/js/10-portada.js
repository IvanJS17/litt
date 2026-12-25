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
