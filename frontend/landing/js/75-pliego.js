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
