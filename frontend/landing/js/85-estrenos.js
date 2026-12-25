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
