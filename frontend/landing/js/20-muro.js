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
