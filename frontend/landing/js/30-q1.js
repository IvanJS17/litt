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
