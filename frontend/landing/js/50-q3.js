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
