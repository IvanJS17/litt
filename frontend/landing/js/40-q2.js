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
