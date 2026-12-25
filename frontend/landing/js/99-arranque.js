/* ───────── arranque ───────── */
/* secciones de la página anterior: los enlaces que ya circulan llegan a su equivalente */
const ANTES = { "que-hace": "interrogatorio", "por-que": "interrogatorio", proximamente: "estrenos" };
const nueva = ANTES[location.hash.slice(1)];
if (nueva) { history.replaceState(null, "", "#" + nueva); document.getElementById(nueva).scrollIntoView(); }
[barra, portada, muro, remate, interrogatorio, citas, fundamentos, formacion, gimnasio, donna, autorizo, acta, programa, papeles, pliego, caja, estrenos, ratifica, ciudad].forEach((f) => { try { f(); } catch (e) { console.error(f.name, e); } });
})();
