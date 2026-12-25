/* ───────── la caja: 3D de verdad, a la resolución de 1994 ───────── */
function caja() {
  const c = $("#caja3d"), ctx = c.getContext("2d"), W = 150, H = 196, D = 34, AN = 210, AL = 236;
  c.width = AN; c.height = AL;
  const FRENTE = -0.62, ATRAS = Math.PI + 0.42, VUELTA = Math.PI * 2;
  const tex = {}; let yaw = FRENTE, pit = 0.17, vel = 0, agarre = null, metaY = null, despierta = () => {}, volteada = false, espalda = "atras", sucia = false;
  const carga = (n) => new Promise((r) => { const i = new Image(); i.onload = () => { tex[n] = i; r(); }; i.onerror = r; i.src = `${RAIZ}art/caja-${n}.png`; });
  /* gira por el camino corto */
  const hacia = (ang) => { let d = (ang - yaw) % VUELTA; if (d > Math.PI) d -= VUELTA; if (d < -Math.PI) d += VUELTA; metaY = yaw + d; vel = 0; if (quieto()) { yaw = metaY; metaY = null; } despierta(); };
  const pinta = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, AN, AL); ctx.imageSmoothingEnabled = false;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pit), sp = Math.sin(pit);
    /* gira en Y y luego inclina en X; proyección ortogonal */
    const pr = (x, y, z) => { const X = x * cy + z * sy, Z = -x * sy + z * cy; return [AN / 2 + X, AL / 2 - 4 + y * cp - Z * sp * 1, y * sp + Z * cp]; };
    /* sombra tramada en el piso */
    const base = [[-W / 2, D / 2], [W / 2, D / 2], [W / 2, -D / 2], [-W / 2, -D / 2]].map(([x, z]) => pr(x, H / 2, z));
    ctx.fillStyle = "#151A26"; const yb = Math.max(...base.map((p) => p[1])), xa = Math.min(...base.map((p) => p[0])), xb = Math.max(...base.map((p) => p[0]));
    for (let y = 0; y < 9; y++) for (let x = Math.floor(xa) - 6 + y; x < xb + 14 - y; x++) if (BAYER[(y & 3) * 4 + (x & 3)] < 0.62 - y * 0.06) ctx.fillRect(x, Math.round(yb) - 3 + y, 1, 1);
    const w = W / 2, h = H / 2, d = D / 2;
    const caras = [["frente", [-w, -h, d], [w, -h, d], [-w, h, d], W, H], ["atras", [w, -h, -d], [-w, -h, -d], [w, h, -d], W, H], ["lomo", [w, -h, d], [w, -h, -d], [w, h, d], D, H], ["lomo", [-w, -h, -d], [-w, -h, d], [-w, h, -d], D, H], ["tapa", [-w, -h, -d], [w, -h, -d], [-w, -h, d], W, D]];
    caras.map(([n, o, a, b, tw, th]) => { const O = pr(...o), A = pr(...a), B = pr(...b), ux = A[0] - O[0], uy = A[1] - O[1], vx = B[0] - O[0], vy = B[1] - O[1]; return { n, O, ux, uy, vx, vy, tw, th, z: ux * vy - uy * vx }; }).filter((f) => f.z > 0.5).forEach((f) => {
      ctx.setTransform(f.ux / f.tw, f.uy / f.tw, f.vx / f.th, f.vy / f.th, f.O[0], f.O[1]); const cara = tex[f.n === "atras" ? espalda : f.n] || tex[f.n]; if (cara) ctx.drawImage(cara, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = "#151A26";
      const L = (x1, y1, x2, y2) => { const n = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))); for (let i = 0; i <= n; i++) ctx.fillRect(Math.round(x1 + ((x2 - x1) * i) / n) - 1, Math.round(y1 + ((y2 - y1) * i) / n) - 1, 2, 2); };
      const [x, y] = f.O; L(x, y, x + f.ux, y + f.uy); L(x + f.ux, y + f.uy, x + f.ux + f.vx, y + f.uy + f.vy); L(x + f.ux + f.vx, y + f.uy + f.vy, x + f.vx, y + f.vy); L(x + f.vx, y + f.vy, x, y);
    });
  };
  const vio = () => { const k = Math.cos(yaw); if (k < -0.5) Acta.una("caja", "Volteó la caja y leyó los requisitos."); };
  c.addEventListener("pointerdown", (e) => { agarre = { x: e.clientX, y: e.clientY, t: performance.now() }; metaY = null; vel = 0; c.setPointerCapture(e.pointerId); despierta(); });
  c.addEventListener("pointermove", (e) => { if (!agarre) return; const dx = e.clientX - agarre.x, dy = e.clientY - agarre.y, t = performance.now(); yaw += dx / (U() * 62); if (e.pointerType === "mouse") pit = clamp(pit + dy / (U() * 120), -0.42, 0.5); vel = (dx / (U() * 62) / Math.max(8, t - agarre.t)) * 16; agarre = { x: e.clientX, y: e.clientY, t }; });
  const suelta = () => { agarre = null; vio(); }; c.addEventListener("pointerup", suelta); c.addEventListener("pointercancel", suelta);
  const botones = $$("#lista-funciones button");
  const marca = (b) => botones.forEach((q) => { q.setAttribute("aria-pressed", q === b); q.parentElement.classList.toggle("activa", q === b); });
  $("#voltea").addEventListener("click", () => {
    volteada = Math.cos(yaw) < 0; volteada = !volteada; espalda = "atras"; sucia = true; if (innerWidth > 860) marca(null);
    hacia(volteada ? ATRAS : FRENTE); if (volteada) Acta.una("caja", "Volteó la caja y leyó los requisitos.");
  });
  /* cada función enseña su pantalla en la contraportada */
  const ensena = (b) => {
    if (b.getAttribute("aria-pressed") === "true") return;
    marca(b); espalda = "atras-" + b.dataset.f; sucia = true; const yaDeEspaldas = Math.cos(yaw) < -0.5;
    if (innerWidth > 860) { hacia(ATRAS - 0.14); if (yaDeEspaldas && !quieto()) yaw = metaY - 0.2; }
    Acta.una("pantallas", "Miró las pantallas atrás de la caja.");
  };
  botones.forEach((b) => {
    /* en angosto solo cuenta el toque: al abrirse una pantalla la lista se recorre y un puntero quieto elegiría la de al lado */
    b.addEventListener("pointerenter", (e) => { if (innerWidth > 860 && e.pointerType === "mouse") ensena(b); });
    b.addEventListener("focus", () => { if (innerWidth > 860 && b.matches(":focus-visible")) ensena(b); });
    b.addEventListener("click", () => { if (innerWidth <= 860 && b.getAttribute("aria-pressed") === "true") return marca(null); ensena(b); });
  });
  if (innerWidth <= 860) marca(botones[0]);
  alVer($("#funciones"), () => botones.forEach((b) => carga("atras-" + b.dataset.f).then(() => { sucia = true; despierta(); })), 0.01);
  Promise.all(["frente", "lomo", "atras", "tapa"].map(carga)).then(() => {
    pinta(); let ay = null, ap = null;
    despierta = enVista(c, () => {
      if (metaY !== null) { yaw = mezcla(yaw, metaY, 0.14); if (Math.abs(metaY - yaw) < 0.005) { yaw = metaY; metaY = null; } }
      else if (!agarre && Math.abs(vel) > 0.0015 && !quieto()) { yaw += vel; vel *= 0.955; }
      if (yaw !== ay || pit !== ap || sucia) { pinta(); ay = yaw; ap = pit; sucia = false; return; }
      return agarre ? undefined : false;
    });
  });
}
