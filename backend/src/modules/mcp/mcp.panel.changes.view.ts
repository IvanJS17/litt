// The view of review_document_changes (mcp.panel.ts): the pending changes of a
// document, each in its line, which the person can accept and reject. It has no
// rule of its own about a decision: it asks for one with the two steps of
// resolve_document_changes and draws what the server answers. The confirmation
// token lives in memory while that decision lasts and is never drawn.
// One self-contained HTML document: the client
// renders it in a sandboxed iframe whose default CSP allows no network, so
// everything is inline. The build is `tsc`, which copies no other file type:
// hence a string in a module (no backtick and no "${" inside it).
//
// It speaks MCP Apps (JSON-RPC 2.0 over postMessage) by hand. The method names
// and parameter shapes are those of @modelcontextprotocol/ext-apps 2.2.0
// (generated/schema.json). The changes come in the tool result's
// `_meta["litt/changes"]`. Every text that is not fixed here is written with
// textContent. The look follows the web's change card (EditCard.tsx) and
// docs/design-system.md, with the host's style variables where it gives them.
// e2e/mcp-changes-panel.spec.ts runs it in a browser.

export const CHANGES_PANEL_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LiTT</title>
<style>
:root{color-scheme:light dark;--lt-bg:#ecece6;--lt-sheet:#fbfbf9;--lt-field:#f4f4f0;--lt-text:#151a26;--lt-muted:#5d6169;--lt-line:#d9d9d5;--lt-focus:#965900;--lt-del:#c10007;--lt-ins:#016630}
:root[data-theme="dark"]{--lt-bg:#151a26;--lt-sheet:#1b202c;--lt-field:#2a2f3a;--lt-text:#ecece6;--lt-muted:#9b9d9f;--lt-line:#353a45;--lt-focus:#ffb21e;--lt-del:#fca5a5;--lt-ins:#6ee7b7}
@media (prefers-color-scheme:dark){:root:not([data-theme]){--lt-bg:#151a26;--lt-sheet:#1b202c;--lt-field:#2a2f3a;--lt-text:#ecece6;--lt-muted:#9b9d9f;--lt-line:#353a45;--lt-focus:#ffb21e;--lt-del:#fca5a5;--lt-ins:#6ee7b7}}
*{box-sizing:border-box}
html{margin:0;padding:0;overflow:auto}
body{margin:0;padding:12px;display:flow-root;background:var(--color-background-primary,var(--lt-bg));color:var(--color-text-primary,var(--lt-text));font-family:var(--font-sans,Inter,system-ui,sans-serif);font-size:var(--font-text-md-size,14px);line-height:1.5;overflow-wrap:anywhere}
h1,p,ul,dl,dd{margin:0;padding:0}
h1{font-family:Newsreader,Georgia,serif;font-size:var(--font-heading-md-size,18px);font-weight:var(--font-weight-medium,500);line-height:1.3}
.muted{color:var(--color-text-secondary,var(--lt-muted));font-size:var(--font-text-sm-size,13px)}
.head{margin:0 0 10px}
.note{margin:0 0 10px}
ul{list-style:none}
.card{margin:0 0 8px;padding:8px;border-radius:var(--border-radius-xl,12px);border:1px solid var(--color-border-tertiary,var(--lt-line));background:var(--color-background-secondary,var(--lt-sheet))}
li.card{display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px}
.number{display:inline-flex;flex:none;align-items:center;justify-content:center;min-width:18px;height:18px;margin:2px 0 0;padding:0 4px;border-radius:999px;box-shadow:inset 0 0 0 1px currentColor;box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 40%,transparent);color:var(--color-text-secondary,var(--lt-muted));font-size:11px;font-weight:var(--font-weight-medium,500);line-height:1}
.line{flex:0 0 100%;margin:0;padding:8px 12px;border-radius:var(--border-radius-md,6px);background:var(--color-background-tertiary,var(--lt-field));white-space:pre-line;line-height:1.65}
.context{color:var(--color-text-secondary,var(--lt-muted))}
del{color:var(--lt-del);text-decoration:line-through}
ins{color:var(--lt-ins);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
del+ins{margin-left:.3em}
.reason{flex:1 1 0;min-width:0;margin:0;font-family:Newsreader,Georgia,serif;font-size:14px;color:var(--color-text-secondary,var(--lt-muted))}
.clipped{flex:0 0 100%;margin:0}
.actions{display:flex;flex:0 0 100%;flex-wrap:wrap;align-items:center;gap:8px}
.bar{margin:0 0 10px}
.say{flex:0 0 100%;margin:0}
li.card.also{padding:7px;border:2px dashed var(--color-text-primary,var(--lt-text))}
.tag{flex:0 0 100%;margin:0;font-size:12px;font-weight:var(--font-weight-medium,500)}
.status{margin:0 0 10px}
.status:empty{margin:0}
.foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:10px 0 0}
button{font:inherit;font-size:var(--font-text-sm-size,13px);cursor:pointer;padding:4px 14px;color:inherit;background:var(--color-background-secondary,var(--lt-sheet));border:1px solid var(--color-border-primary,var(--lt-line));border-radius:999px}
button.primary{color:var(--color-text-inverse,var(--lt-bg));background:var(--color-background-inverse,var(--lt-text));border-color:var(--color-background-inverse,var(--lt-text))}
button:disabled{cursor:default;opacity:1;color:var(--color-text-secondary,var(--lt-muted));background:transparent;border-color:var(--color-border-tertiary,var(--lt-line))}
button.running:disabled{cursor:progress;opacity:1;color:var(--color-text-inverse,var(--lt-bg));background:var(--color-background-inverse,var(--lt-text));border-color:var(--color-background-inverse,var(--lt-text))}
button:focus-visible,summary:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--color-ring-primary,var(--lt-focus));outline-offset:2px}
details{margin:12px 0 0}
summary{cursor:pointer}
dt{margin:6px 0 0}
dd{color:var(--color-text-primary,var(--lt-text))}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
</style>
</head>
<body>
<main><div id="head"></div><p id="status" class="status" role="status" tabindex="-1"></p><div id="body"></div></main>
<details class="muted">
<summary id="diag-title"></summary>
<dl id="diag"></dl>
</details>
<script>
(function () {
"use strict";

var PROTOCOL_VERSION = "2026-01-26";
var TOOL = "review_document_changes";
var DECIDE_TOOL = "resolve_document_changes";
var DATA_KEY = "litt/changes";
var CALL_TIMEOUT_MS = 60000;
// The most changes one decision of several asks for (the server's own limit).
var MANY_MAX = 20;
// What a call that was not answered in time comes back with.
var TIMED_OUT = {};
// What a refusal of resolve_document_changes means here, by its code. Any other code is shown as a general failure.
var REFUSALS = {
  decide_first: "waits",
  document_version_conflict: "changed",
  changes_changed: "changed",
  no_pending_changes: "changed",
  not_found: "changed",
  no_version: "changed",
  confirmation_invalid: "changed",
  confirmation_expired: "expired",
  forbidden: "cannot",
  insufficient_scope: "cannot",
  training_stage_refused: "cannot",
  training_approval_required: "cannot",
  not_a_word_document: "cannot",
  personal_workspace_disabled: "cannot",
  storage_quota_exceeded: "cannot"
};

var TEXT = {
  "es-MX": {
    loading: "Cargando los cambios…",
    failed: "No se pudieron mostrar los cambios.",
    noData: "La aplicación no entregó los cambios a este panel. Pídele que los liste en la conversación.",
    cancelled: "La consulta se canceló.",
    version: "versión {n}",
    pendingOne: "1 cambio pendiente",
    pending: "{n} cambios pendientes",
    none: "No hay cambios pendientes.",
    noneLeft: "No quedan cambios después de este punto. Pide en la conversación verlos desde el principio.",
    viewOnly: "Puedes ver estos cambios, pero no decidirlos aquí.",
    change: "Cambio {n}",
    reason: "Motivo: ",
    clipped: "Este cambio no cabe completo aquí. Se ve entero en LiTT.",
    count: "{n} de {m}",
    more: "Cargar más",
    loadingMore: "Cargando…",
    askMore: "Para ver los demás, pídelos en la conversación.",
    moreFailed: "No se pudieron cargar más cambios.",
    retry: "Reintentar",
    accept: "Aceptar",
    reject: "Rechazar",
    accepting: "Aceptando…",
    rejecting: "Rechazando…",
    confirm: "Confirmar",
    cancel: "Cancelar",
    acceptName: "Aceptar cambio {n}",
    rejectName: "Rechazar cambio {n}",
    confirmName: "Confirmar: {what}",
    cancelName: "Cancelar: {what}",
    acceptMany: "Aceptar estos {n}",
    rejectMany: "Rechazar estos {n}",
    manyName: "{label}: cambios {list}",
    willAccept: "Vas a aceptar los cambios {list}.",
    willReject: "Vas a rechazar los cambios {list}.",
    askToDecide: "Para aceptar o rechazar, pídelo en la conversación.",
    clippedDecide: "Este cambio no cabe completo aquí. Revísalo y decídelo en LiTT.",
    alsoOne: "Con esto, el cambio {list} también quedará rechazado.",
    alsoMany: "Con esto, los cambios {list} también quedarán rechazados.",
    alsoTag: "También quedaría rechazado",
    alsoUnseen: "Con esto también se rechazarían cambios que todavía no aparecen aquí.",
    decideInLitt: "Decídelo en LiTT.",
    waitsOne: "Primero decide el cambio {list}: este cambio se hizo sobre su texto.",
    waitsMany: "Primero decide los cambios {list}: este cambio se hizo sobre su texto.",
    waitsUnseen: "Primero hay que decidir un cambio que todavía no aparece aquí.",
    waitsClipped: "El cambio que va primero no cabe completo aquí: decídelo en LiTT.",
    expired: "La confirmación caducó y no se guardó nada. Vuelve a decidir.",
    silent: "No hubo respuesta. No se guardó nada.",
    refused: "No se pudo completar la decisión.",
    changed: "La lista cambió. Tu decisión no se aplicó.",
    moved: "El documento cambió.",
    unknownOutcome: "No se pudo confirmar si se guardó tu decisión.",
    upToDate: "La lista ya está al día.",
    reloadFailed: "No se pudo volver a cargar la lista.",
    acceptedOne: "Aceptaste 1 cambio.",
    accepted: "Aceptaste {n} cambios.",
    rejectedOne: "Rechazaste 1 cambio.",
    rejected: "Rechazaste {n} cambios.",
    closedOne: "Se cerró 1 cambio más como rechazado.",
    closed: "Se cerraron {n} cambios más como rechazados.",
    newVersion: "Se guardó como versión {n}.",
    cannot: {
      forbidden: "No tienes permiso para decidir cambios en este asunto.",
      insufficient_scope: "Esta conexión no tiene permiso para decidir cambios.",
      training_stage_refused: "En este espacio, tu etapa de formación no permite decidir cambios desde una aplicación.",
      training_approval_required: "Esta versión espera la aprobación de un mentor.",
      not_a_word_document: "Aquí solo se deciden los cambios de un documento de Word.",
      personal_workspace_disabled: "Tu espacio personal está desactivado.",
      storage_quota_exceeded: "No queda espacio de almacenamiento para guardar una versión nueva."
    },
    range: "del {a} al {b}",
    and: " y ",
    lastCode: "Último código de error",
    diagnostics: "Diagnóstico",
    app: "Aplicación y versión",
    theme: "Tema",
    mode: "Modo",
    size: "Tamaño del contenedor",
    capabilities: "Lo que declara la aplicación",
    channels: "Canales que llegaron",
    waiting: "esperando a la aplicación",
    unknown: "sin dato",
    nothing: "ninguno"
  },
  "en-US": {
    loading: "Loading the changes…",
    failed: "The changes could not be shown.",
    noData: "The application did not hand the changes to this panel. Ask it to list them in the conversation.",
    cancelled: "The request was cancelled.",
    version: "version {n}",
    pendingOne: "1 pending change",
    pending: "{n} pending changes",
    none: "There are no pending changes.",
    noneLeft: "No change is left after this point. Ask your application to show them from the first.",
    viewOnly: "You can see these changes, but not decide them here.",
    change: "Change {n}",
    reason: "Reason: ",
    clipped: "This change is longer. It shows whole in LiTT.",
    count: "{n} of {m}",
    more: "Load more",
    loadingMore: "Loading…",
    askMore: "To see the rest, ask your application for them.",
    moreFailed: "More changes could not be loaded.",
    retry: "Retry",
    accept: "Accept",
    reject: "Reject",
    accepting: "Accepting…",
    rejecting: "Rejecting…",
    confirm: "Confirm",
    cancel: "Cancel",
    acceptName: "Accept change {n}",
    rejectName: "Reject change {n}",
    confirmName: "Confirm: {what}",
    cancelName: "Cancel: {what}",
    acceptMany: "Accept these {n}",
    rejectMany: "Reject these {n}",
    manyName: "{label}: changes {list}",
    willAccept: "You are about to accept {n} changes: {list}.",
    willReject: "You are about to reject {n} changes: {list}.",
    askToDecide: "To accept or reject, ask your application.",
    clippedDecide: "This change is longer. It shows whole and is decided in LiTT.",
    alsoOne: "This decision would also close change {list}, as rejected.",
    alsoMany: "This decision would also close changes {list}, as rejected.",
    alsoTag: "Would also close",
    alsoUnseen: "This decision would close changes that are not shown here yet.",
    decideInLitt: "Decide it in LiTT.",
    waitsOne: "Change {list} has to be decided first: what you asked to accept was made on its text.",
    waitsMany: "Changes {list} have to be decided first: what you asked to accept was made on their text.",
    waitsUnseen: "A change that is not shown here yet has to be decided first.",
    waitsClipped: "What goes first is longer than what shows here: decide it in LiTT.",
    expired: "The permission expired and nothing was saved. Choose again.",
    silent: "The application did not answer. Nothing was saved.",
    refused: "The decision could not be completed.",
    changed: "The list changed. Your decision was not applied.",
    moved: "The document changed.",
    unknownOutcome: "It is not known whether your decision was saved.",
    upToDate: "The list is up to date.",
    reloadFailed: "The list could not be loaded again.",
    acceptedOne: "You accepted 1 change.",
    accepted: "You accepted {n} changes.",
    rejectedOne: "You rejected 1 change.",
    rejected: "You rejected {n} changes.",
    closedOne: "1 more change was closed as rejected.",
    closed: "{n} more changes were closed as rejected.",
    newVersion: "New version: {n}.",
    cannot: {
      forbidden: "You don't have permission to decide on changes in this matter.",
      insufficient_scope: "This connection does not have the permission to decide changes.",
      training_stage_refused: "In this workspace your training stage does not allow deciding changes from an application.",
      training_approval_required: "This version is waiting for a mentor's approval.",
      not_a_word_document: "Only the changes of a Word document can be decided here.",
      personal_workspace_disabled: "Your personal workspace is turned off.",
      storage_quota_exceeded: "There is no storage space left to save a new version."
    },
    range: "{a} to {b}",
    and: " and ",
    lastCode: "Last error code",
    diagnostics: "Diagnostics",
    app: "Application and version",
    theme: "Theme",
    mode: "Mode",
    size: "Container size",
    capabilities: "What the application declares",
    channels: "Channels that arrived",
    waiting: "waiting for the application",
    unknown: "no data",
    nothing: "none"
  }
};

var state = {
  initialized: false,
  host: null,
  capabilities: {},
  context: {},
  channels: [],
  // "loading", "ready" or "failed"
  phase: "loading",
  failure: null,
  data: null,
  changes: [],
  // The next page: "idle", "loading" or "failed"
  more: "idle",
  // The one decision in hand, or null: { action, ids, where (a change's id or "bar"),
  // stage ("planning", "confirm", "writing" or "note"), token, also, note }
  decision: null,
  // What the line under the heading says happened, or null
  status: null,
  // The code by which the person cannot decide here, or ""
  denied: "",
  // The list could not be loaded again after something changed it
  stale: false,
  reloading: false,
  lastCode: "",
  // What takes the focus after the next render
  focus: null,
  // A decision drew its own button to load more in this render: the foot draws none
  zoneMore: false,
  // What the person decided in this panel, for the notice to the model
  totals: { accepted: 0, rejected: 0, closed: 0 }
};

var nextId = 1;
var pending = {};
var lastSize = "";

function post(message) {
  message.jsonrpc = "2.0";
  window.parent.postMessage(message, "*");
}

function notify(method, params) {
  post({ method: method, params: params });
}

function request(method, params, done, timeoutMs) {
  var id = nextId++;
  var timer = timeoutMs ? setTimeout(function () {
    delete pending[id];
    done(TIMED_OUT, null);
  }, timeoutMs) : null;
  pending[id] = function (error, result) {
    if (timer) clearTimeout(timer);
    done(error, result);
  };
  post({ id: id, method: method, params: params });
}

// A tool of LiTT, through the host.
function callTool(name, args, done) {
  request("tools/call", { name: name, arguments: args }, done, CALL_TIMEOUT_MS);
}

function isObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function words() {
  return state.data && state.data.locale === "en-US" ? TEXT["en-US"] : TEXT["es-MX"];
}

function fill(sentence, values) {
  return Object.keys(values).reduce(function (out, key) {
    return out.replace("{" + key + "}", String(values[key]));
  }, sentence);
}

function el(tag, className, content) {
  var node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

// Never a height of zero: a client that sizes the iframe from this would hide the panel.
function reportSize() {
  if (!state.initialized) return;
  var height = Math.ceil(document.body.getBoundingClientRect().height);
  if (height <= 0) return;
  var width = Math.ceil(window.innerWidth);
  var size = width + "x" + height;
  if (size === lastSize) return;
  lastSize = size;
  notify("ui/notifications/size-changed", width > 0 ? { width: width, height: height } : { height: height });
}

// The data of a result, or null when it did not bring it.
function changesOf(result) {
  var data = result && !result.isError && isObject(result._meta) ? result._meta[DATA_KEY] : null;
  return isObject(data) && isObject(data.document) && Array.isArray(data.changes) ? data : null;
}

// The JSON a tool of LiTT writes as the text of content, or null.
function bodyOf(result) {
  if (!result || !Array.isArray(result.content)) return null;
  try {
    var parsed = JSON.parse(result.content[0].text);
    return isObject(parsed) ? parsed : null;
  } catch (ignored) {
    return null;
  }
}

// The sentence of a refusal LiTT wrote ({ code, detail }), or "".
function refusalOf(result) {
  var parsed = result && result.isError ? bodyOf(result) : null;
  return parsed && typeof parsed.code === "string" && typeof parsed.detail === "string" ? parsed.detail.slice(0, 300) : "";
}

function isBusy() {
  var d = state.decision;
  return state.reloading || (!!d && (d.stage === "planning" || d.stage === "writing"));
}

// No other decision is asked for while one is on its way or a confirmation waits for its answer.
function decisionsHeld() {
  return isBusy() || (!!state.decision && state.decision.stage === "confirm");
}

function canDecide() {
  return !!state.data.can_resolve && !!state.capabilities.serverTools && !state.denied && !state.stale;
}

function changeById(id) {
  return state.changes.filter(function (change) { return change.edit_id === id; })[0] || null;
}

// What a decision of several would ask for: what is loaded and shown whole, in order.
function decidable() {
  return state.changes.filter(function (change) { return !change.clipped; }).slice(0, MANY_MAX);
}

// The card numbers of those changes that are loaded, in order.
function numbersOf(ids) {
  return ids.map(changeById).filter(Boolean).map(function (change) { return change.number; }).sort(function (a, b) { return a - b; });
}

// "1, 3 and from 5 to 8": every number that is meant, with its runs shortened.
function listed(numbers, t) {
  var parts = [];
  for (var i = 0; i < numbers.length; i++) {
    var end = i;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end++;
    if (end - i < 2) parts.push(String(numbers[i]));
    else {
      parts.push(fill(t.range, { a: numbers[i], b: numbers[end] }));
      i = end;
    }
  }
  var last = parts.pop();
  return parts.length ? parts.join(", ") + t.and + last : last;
}

function button(label, onClick, options) {
  var node = el("button", options.primary ? "primary" : "", label);
  node.type = "button";
  if (options.name) node.setAttribute("aria-label", options.name);
  if (options.focus) node.setAttribute("data-focus", options.focus);
  node.disabled = !!options.disabled;
  node.addEventListener("click", onClick);
  return node;
}

function sentence(content, focus) {
  var node = el("p", "say", content);
  if (focus) {
    node.tabIndex = -1;
    node.setAttribute("data-focus", focus);
  }
  return node;
}

// "asked" is true for the button a decision shows: the focus then returns to what the decision says.
function loadMoreButton(t, asked) {
  if (asked) state.zoneMore = true;
  var label = state.more === "loading" ? t.loadingMore : state.more === "failed" ? t.retry : t.more;
  return button(label, function () { loadMore(asked); }, { disabled: state.more === "loading" || isBusy() });
}

// The confirmation of a decision, or why there is none: everything it closes has to be in sight.
function confirmation(zone, d, t, what) {
  var unseen = d.also.filter(function (id) { return !changeById(id) || changeById(id).clipped; });
  if (d.where === "bar") {
    var numbers = numbersOf(d.ids);
    zone.appendChild(sentence(fill(d.action === "accept" ? t.willAccept : t.willReject, { n: d.ids.length, list: listed(numbers, t) }), "say"));
  }
  if (unseen.length) {
    zone.appendChild(sentence(t.alsoUnseen, d.where === "bar" ? null : "say"));
    var more = !!state.data.next_cursor && !unseen.some(changeById);
    if (more) zone.appendChild(loadMoreButton(t, true));
    else zone.appendChild(sentence(t.decideInLitt));
  } else {
    if (d.also.length) {
      var also = numbersOf(d.also);
      zone.appendChild(sentence(fill(also.length === 1 ? t.alsoOne : t.alsoMany, { list: listed(also, t) }), d.where === "bar" ? null : "say"));
    }
    zone.appendChild(button(t.confirm, function () { write(d); }, { primary: true, name: fill(t.confirmName, { what: what }), disabled: isBusy() }));
  }
  zone.appendChild(button(t.cancel, function () { cancel(d); }, { name: fill(t.cancelName, { what: what }), disabled: isBusy() }));
}

// Why a decision did not go through, with what can be done about it.
function note(zone, d, t) {
  if (d.note.kind === "waits") {
    var numbers = numbersOf(d.note.ids);
    var unseen = d.note.ids.length === 0 || d.note.ids.some(function (id) { return !changeById(id); });
    if (numbers.length) zone.appendChild(sentence(fill(numbers.length === 1 ? t.waitsOne : t.waitsMany, { list: listed(numbers, t) }), "say"));
    if (unseen) {
      zone.appendChild(sentence(t.waitsUnseen, numbers.length ? null : "say"));
      if (state.data.next_cursor) zone.appendChild(loadMoreButton(t, true));
      else zone.appendChild(sentence(t.decideInLitt));
    }
    if (d.note.ids.some(function (id) { return changeById(id) && changeById(id).clipped; })) zone.appendChild(sentence(t.waitsClipped));
    return;
  }
  zone.appendChild(sentence(d.note.kind === "expired" ? t.expired : d.note.kind === "silent" ? t.silent : t.refused, "say"));
  if (d.note.kind !== "expired") zone.appendChild(button(t.retry, function () { decide(d.action, d.ids, d.where); }, { disabled: isBusy() }));
}

// The last row of a card, or the row above the list: where a decision is asked for, confirmed and explained.
function decisionZone(className, where, ids, t) {
  var d = state.decision && state.decision.where === where ? state.decision : null;
  var many = where === "bar";
  var number = many ? null : changeById(where).number;
  var zone = el("div", className);
  zone.tabIndex = -1;
  zone.setAttribute("data-focus", "zone:" + where);
  if (d && (d.stage === "planning" || d.stage === "writing")) zone.setAttribute("aria-busy", "true");
  if (d && d.stage === "confirm") {
    var what = fill(d.action === "accept" ? (many ? t.acceptMany : t.acceptName) : (many ? t.rejectMany : t.rejectName), { n: many ? d.ids.length : number });
    confirmation(zone, d, t, what);
    return zone;
  }
  if (d && d.stage === "note") note(zone, d, t);
  if (many && ids.length < 2) return zone;
  ["accept", "reject"].forEach(function (action) {
    var accepting = action === "accept";
    var running = !!d && d.action === action && (d.stage === "planning" || d.stage === "writing");
    var label = running
      ? (accepting ? t.accepting : t.rejecting)
      : many ? fill(accepting ? t.acceptMany : t.rejectMany, { n: ids.length }) : accepting ? t.accept : t.reject;
    var name = running
      ? null
      : many ? fill(t.manyName, { label: label, list: listed(numbersOf(ids), t) }) : fill(accepting ? t.acceptName : t.rejectName, { n: number });
    var control = button(label, function () { decide(action, ids, where); }, { primary: accepting && !many, name: name, disabled: decisionsHeld(), focus: action + ":" + where });
    if (running) control.classList.add("running");
    zone.appendChild(control);
  });
  return zone;
}

// One change in its line. "status" is "pending" for every change the panel is given.
function card(change, status, t) {
  var item = el("li", "card");
  item.setAttribute("data-status", status);
  var number = el("span", "number", String(change.number));
  number.setAttribute("aria-hidden", "true");
  item.appendChild(number);
  item.appendChild(el("span", "sr", fill(t.change, { n: change.number })));
  if (change.reason) {
    var reason = el("p", "reason");
    reason.appendChild(el("span", "sr", t.reason));
    reason.appendChild(document.createTextNode(change.reason));
    item.appendChild(reason);
  }
  var line = el("p", "line");
  if (change.context_before) line.appendChild(el("span", "context", change.context_before));
  if (change.deleted_text) line.appendChild(el("del", "", change.deleted_text));
  if (change.inserted_text) line.appendChild(el("ins", "", change.inserted_text));
  if (change.context_after) line.appendChild(el("span", "context", change.context_after));
  item.appendChild(line);
  if (state.decision && state.decision.also.indexOf(change.edit_id) !== -1) {
    item.className = "card also";
    item.appendChild(el("p", "tag", t.alsoTag));
  }
  if (change.clipped) item.appendChild(el("p", "clipped muted", state.data.can_resolve ? t.clippedDecide : t.clipped));
  else if (canDecide()) item.appendChild(decisionZone("actions", change.edit_id, [change.edit_id], t));
  return item;
}

function footer(t) {
  var data = state.data;
  var foot = el("div", "foot");
  foot.appendChild(el("span", "muted", fill(t.count, { n: state.changes.length, m: data.pending_count })));
  if (!data.next_cursor) return foot;
  if (!state.capabilities.serverTools) {
    foot.appendChild(el("span", "muted", t.askMore));
    return foot;
  }
  if (state.more === "failed") {
    var problem = el("span", "muted", t.moreFailed);
    problem.setAttribute("role", "status");
    foot.appendChild(problem);
  }
  if (!state.zoneMore) foot.appendChild(loadMoreButton(t));
  return foot;
}

function statusText(t) {
  var status = state.status;
  if (state.denied) return t.cannot[state.denied];
  if (!status) return "";
  if (status.key === "done") {
    var accepted = status.action === "accept";
    var parts = [
      status.decided === 1 ? (accepted ? t.acceptedOne : t.rejectedOne) : fill(accepted ? t.accepted : t.rejected, { n: status.decided })
    ];
    if (status.closed) parts.push(status.closed === 1 ? t.closedOne : fill(t.closed, { n: status.closed }));
    parts.push(fill(t.newVersion, { n: status.version }));
    return parts.join(" ");
  }
  var said = status.key === "changed" ? t.changed : status.key === "moved" ? t.moved : t.unknownOutcome;
  return state.stale ? said : said + " " + t.upToDate;
}

function renderView(t) {
  var head = document.getElementById("head");
  var body = document.getElementById("body");
  var status = document.getElementById("status");
  head.textContent = "";
  body.textContent = "";
  state.zoneMore = false;
  var said = state.phase === "ready" ? statusText(t) : "";
  // Written only when it changes: the same words again would be announced again.
  if (status.textContent !== said) status.textContent = said;
  if (state.phase === "loading") {
    body.appendChild(el("p", "muted", t.loading));
    return;
  }
  if (state.phase === "failed") {
    var alert = el("div", "card");
    alert.setAttribute("role", "alert");
    alert.appendChild(el("p", "", t[state.failure.key]));
    if (state.failure.detail) alert.appendChild(el("p", "muted", state.failure.detail));
    body.appendChild(alert);
    return;
  }
  var data = state.data;
  var heading = el("header", "head");
  heading.appendChild(el("h1", "", data.document.filename));
  var line = [fill(t.version, { n: data.document.version_number })];
  if (data.pending_count) line.push(data.pending_count === 1 ? t.pendingOne : fill(t.pending, { n: data.pending_count }));
  heading.appendChild(el("p", "muted", line.join(" · ")));
  head.appendChild(heading);
  if (state.stale) {
    var problem = el("div", "card");
    problem.setAttribute("role", "alert");
    problem.appendChild(el("p", "", t.reloadFailed));
    problem.appendChild(button(t.retry, function () { reload(state.status); }, { disabled: state.reloading }));
    body.appendChild(problem);
    return;
  }
  if (!data.pending_count) {
    body.appendChild(el("p", "", t.none));
    return;
  }
  if (!data.can_resolve) body.appendChild(el("p", "note muted", t.viewOnly));
  else if (!state.capabilities.serverTools) body.appendChild(el("p", "note muted", t.askToDecide));
  if (!state.changes.length) {
    body.appendChild(el("p", "", t.noneLeft));
    return;
  }
  if (canDecide()) {
    var ids = decidable().map(function (change) { return change.edit_id; });
    if (ids.length > 1 || (state.decision && state.decision.where === "bar")) body.appendChild(decisionZone("actions bar", "bar", ids, t));
  }
  var list = el("ul");
  state.changes.forEach(function (change) { list.appendChild(card(change, "pending", t)); });
  body.appendChild(list);
  body.appendChild(footer(t));
}

function declared() {
  return Object.keys(state.capabilities).map(function (key) {
    var inside = isObject(state.capabilities[key]) ? Object.keys(state.capabilities[key]) : [];
    return inside.length ? key + " (" + inside.join(", ") + ")" : key;
  }).join(", ");
}

// What the application is and admits. No text of the document.
function renderDiagnostics(t) {
  var context = state.context;
  document.getElementById("diag-title").textContent = t.diagnostics;
  var lines = [
    ["app", t.app, state.host ? String(state.host.name) + " " + String(state.host.version) : t.waiting],
    ["theme", t.theme, context.theme || t.unknown],
    ["mode", t.mode, context.displayMode || t.unknown],
    ["size", t.size, context.containerDimensions ? JSON.stringify(context.containerDimensions) : t.unknown],
    ["capabilities", t.capabilities, declared() || t.nothing],
    ["channels", t.channels, state.channels.join(", ") || t.nothing],
    ["code", t.lastCode, state.lastCode || t.nothing]
  ];
  var list = document.getElementById("diag");
  list.textContent = "";
  lines.forEach(function (line) {
    list.appendChild(el("dt", "", line[1]));
    var value = el("dd", "", String(line[2]));
    value.setAttribute("data-diag", line[0]);
    list.appendChild(value);
  });
}

function applyFocus() {
  var wanted = state.focus;
  state.focus = null;
  if (!wanted) return;
  var target = wanted === "status"
    ? document.getElementById("status")
    : Array.prototype.filter.call(document.querySelectorAll("[data-focus]"), function (node) { return node.getAttribute("data-focus") === wanted; })[0];
  if (target) target.focus();
}

function render() {
  var t = words();
  document.documentElement.lang = t === TEXT["en-US"] ? "en" : "es";
  renderView(t);
  renderDiagnostics(t);
  applyFocus();
  reportSize();
}

function loadMore(asked) {
  if (state.more === "loading") return;
  var data = state.data;
  state.more = "loading";
  render();
  callTool(TOOL, { document_id: data.document.id, cursor: data.next_cursor }, function (error, result) {
    // Another result replaced the data meanwhile: this page is not its continuation.
    if (state.data !== data) return;
    var page = error ? null : changesOf(result);
    if (!page) {
      state.more = "failed";
    } else if (page.document.version_id !== data.document.version_id) {
      // The page is of another version: what is on screen is no longer the list.
      return reload({ key: "moved" });
    } else {
      state.data = page;
      state.changes = state.changes.concat(page.changes);
      state.more = "idle";
      if (asked && state.decision) state.focus = "say";
    }
    render();
  });
}

// The first page again: after anything that changed the list, the server says what is pending.
function reload(status) {
  // A copy, so that a page asked for before this and still on its way is dropped.
  var data = state.data = Object.assign({}, state.data);
  state.more = "idle";
  // A confirmation or a note of the list that goes is dropped with it; one being written stays said.
  if (state.decision && (state.decision.stage === "confirm" || state.decision.stage === "note")) state.decision = null;
  state.reloading = true;
  render();
  callTool(TOOL, { document_id: data.document.id }, function (error, result) {
    if (state.data !== data) return;
    var page = error ? null : changesOf(result);
    state.reloading = false;
    state.decision = null;
    state.status = status;
    state.stale = !page;
    if (page) {
      state.data = page;
      state.changes = page.changes.slice();
      state.more = "idle";
    }
    state.focus = "status";
    render();
  });
}

// What one step answered: what it wrote, the code by which it refused, or neither.
function answerOf(error, result) {
  if (error === TIMED_OUT) return { silent: true };
  if (error) return { rpc: String(error.code).slice(0, 20) };
  var body = bodyOf(result);
  if (body && !result.isError) return { body: body };
  if (body && typeof body.code === "string") return { code: body.code.slice(0, 80), ids: Array.isArray(body.edit_ids) ? body.edit_ids : [] };
  return {};
}

// Step 1: it changes nothing and says what the decision would do.
function decide(action, ids, where) {
  if (decisionsHeld()) return;
  var d = { action: action, ids: ids.slice(), where: where, stage: "planning", also: [], document: state.data.document };
  state.decision = d;
  state.status = null;
  state.focus = "zone:" + where;
  render();
  callTool(DECIDE_TOOL, { document_id: d.document.id, action: action, edit_ids: d.ids }, function (error, result) {
    if (state.decision !== d) return;
    var answer = answerOf(error, result);
    var body = answer.body;
    if (!body || body.confirmation_required !== true || typeof body.confirm_token !== "string") return refused(d, answer);
    d.token = body.confirm_token;
    d.also = Array.isArray(body.also_closed) ? body.also_closed.map(function (change) { return change.edit_id; }) : [];
    // One change in sight that closes nothing else: the click was the person's decision.
    if (where !== "bar" && !d.also.length) return write(d);
    d.stage = "confirm";
    state.focus = "say";
    render();
  });
}

// Step 2: the same arguments and the token. Sent once: without an answer it is never sent again.
function write(d) {
  // The token is dropped as it is sent, so a second click has nothing to send.
  if (state.decision !== d || state.reloading || !d.token) return;
  var args = { document_id: d.document.id, action: d.action, edit_ids: d.ids, confirm: d.token };
  delete d.token;
  d.stage = "writing";
  state.focus = "zone:" + d.where;
  render();
  callTool(DECIDE_TOOL, args, function (error, result) {
    var answer = answerOf(error, result);
    var done = answer.body && typeof answer.body.decided === "number" ? answer.body : null;
    var closed = done && Array.isArray(done.closed_edit_ids) ? done.closed_edit_ids.length : 0;
    if (done) tellModel(d, done, closed);
    if (state.decision !== d) return;
    if (done) return reload({ key: "done", action: d.action, decided: done.decided, closed: closed, version: done.version_number });
    if (answer.code) return refused(d, answer);
    reload({ key: "unknown" });
  });
}

function refused(d, answer) {
  state.lastCode = answer.code || (answer.rpc ? "rpc " + answer.rpc : "");
  var kind = answer.silent ? "silent" : Object.prototype.hasOwnProperty.call(REFUSALS, answer.code) ? REFUSALS[answer.code] : "other";
  delete d.token;
  d.also = [];
  if (kind === "changed") return reload({ key: "changed" });
  if (kind === "cannot") {
    state.decision = null;
    state.denied = answer.code;
    state.focus = "status";
  } else {
    d.stage = "note";
    d.note = { kind: kind, ids: answer.ids || [] };
    state.focus = "say";
  }
  render();
}

function cancel(d) {
  if (state.decision !== d) return;
  delete d.token;
  state.decision = null;
  state.focus = "accept:" + d.where;
  render();
}

// For the model's next turn, where the application takes it: what the person did, never the text of
// the document. Each notice replaces the one before it, so it counts everything decided in this panel.
function tellModel(d, done, closed) {
  state.totals[d.action === "accept" ? "accepted" : "rejected"] += done.decided;
  state.totals.closed += closed;
  if (!state.capabilities.updateModelContext) return;
  var notice = "In LiTT's panel the person has decided tracked changes of a document: accepted " + state.totals.accepted +
    ", rejected " + state.totals.rejected + ", and " + state.totals.closed + " other change(s) were closed as rejected with those decisions. " +
    "document_id: " + d.document.id + ", file name: " + JSON.stringify(String(d.document.filename).slice(0, 200)) + ". " +
    "New version: " + done.version_number + ". Changes still pending: " + done.remaining_pending + ". " +
    "To read them, call list_document_changes.";
  request("ui/update-model-context", { content: [{ type: "text", text: notice }] }, function () {});
}

function fail(key, detail) {
  state.phase = "failed";
  state.failure = { key: key, detail: detail || "" };
  state.data = null;
  state.changes = [];
  state.decision = null;
}

function onToolResult(result) {
  state.channels = ["content", "structuredContent", "_meta"].filter(function (name) { return result[name] !== undefined; });
  var data = changesOf(result);
  if (!data) return fail(result.isError ? "failed" : "noData", refusalOf(result));
  state.phase = "ready";
  state.data = data;
  state.changes = data.changes.slice();
  state.more = "idle";
  state.decision = null;
  state.status = null;
  state.denied = "";
  state.stale = false;
  state.reloading = false;
}

function onNotification(method, params) {
  if (method === "ui/notifications/tool-result") onToolResult(params);
  else if (method === "ui/notifications/tool-cancelled") fail("cancelled");
  else if (method === "ui/notifications/host-context-changed") applyContext(params);
  else return;
  render();
}

// A fixed dimension is filled, a flexible one is bounded (MCP Apps, «Container Dimensions»).
function applyContext(changes) {
  if (!isObject(changes)) return;
  Object.keys(changes).forEach(function (key) { state.context[key] = changes[key]; });
  var root = document.documentElement;
  var context = state.context;
  if (context.theme === "light" || context.theme === "dark") {
    root.setAttribute("data-theme", context.theme);
    root.style.colorScheme = context.theme;
  }
  var variables = isObject(changes.styles) ? changes.styles.variables : null;
  if (isObject(variables)) {
    Object.keys(variables).forEach(function (name) {
      if (name.slice(0, 2) === "--" && typeof variables[name] === "string") root.style.setProperty(name, variables[name]);
    });
  }
  var size = context.containerDimensions;
  if (isObject(size)) {
    root.style.height = typeof size.height === "number" ? "100vh" : "";
    root.style.maxHeight = typeof size.height !== "number" && size.maxHeight > 0 ? size.maxHeight + "px" : "";
    root.style.width = typeof size.width === "number" ? "100vw" : "";
    root.style.maxWidth = typeof size.width !== "number" && size.maxWidth > 0 ? size.maxWidth + "px" : "";
  }
}

window.addEventListener("message", function (event) {
  if (event.source !== window.parent) return;
  var message = event.data;
  if (!isObject(message) || message.jsonrpc !== "2.0") return;
  var hasId = message.id !== undefined && message.id !== null;
  if (typeof message.method === "string") {
    if (!hasId) return onNotification(message.method, isObject(message.params) ? message.params : {});
    if (message.method === "ui/resource-teardown") state.decision = null;
    if (message.method === "ping" || message.method === "ui/resource-teardown") return post({ id: message.id, result: {} });
    return post({ id: message.id, error: { code: -32601, message: "Method not found" } });
  }
  var done = hasId ? pending[message.id] : null;
  if (!done) return;
  delete pending[message.id];
  done(message.error || null, message.result || null);
});

if (window.ResizeObserver) new ResizeObserver(reportSize).observe(document.body);
render();

request("ui/initialize", {
  appInfo: { name: "litt-document-changes", version: "1.0.0" },
  appCapabilities: { availableDisplayModes: ["inline"] },
  protocolVersion: PROTOCOL_VERSION
}, function (error, result) {
  if (error || !result) {
    fail("failed");
    render();
    return;
  }
  state.host = isObject(result.hostInfo) ? result.hostInfo : null;
  state.capabilities = isObject(result.hostCapabilities) ? result.hostCapabilities : {};
  applyContext(result.hostContext);
  state.initialized = true;
  notify("ui/notifications/initialized", {});
  render();
});
})();
</script>
</body>
</html>
`;
