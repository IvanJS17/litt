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
