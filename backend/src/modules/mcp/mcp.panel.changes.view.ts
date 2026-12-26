// The view of review_document_changes (mcp.panel.ts): the pending changes of a
// document, each in its line. One self-contained HTML document: the client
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
.foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:10px 0 0}
button{font:inherit;font-size:var(--font-text-sm-size,13px);cursor:pointer;padding:4px 14px;color:inherit;background:var(--color-background-secondary,var(--lt-sheet));border:1px solid var(--color-border-primary,var(--lt-line));border-radius:999px}
button:disabled{cursor:default;opacity:.55}
button:focus-visible,summary:focus-visible{outline:2px solid var(--color-ring-primary,var(--lt-focus));outline-offset:2px}
details{margin:12px 0 0}
summary{cursor:pointer}
dt{margin:6px 0 0}
dd{color:var(--color-text-primary,var(--lt-text))}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
</style>
</head>
<body>
<main id="view"></main>
<details class="muted">
<summary id="diag-title"></summary>
<dl id="diag"></dl>
</details>
<script>
(function () {
"use strict";

var PROTOCOL_VERSION = "2026-01-26";
var TOOL = "review_document_changes";
var DATA_KEY = "litt/changes";
var CALL_TIMEOUT_MS = 60000;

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
    noneLeft: "No quedan cambios después de este punto. Pide a tu aplicación verlos desde el principio.",
    viewOnly: "Puedes ver estos cambios, pero no decidirlos aquí.",
    change: "Cambio {n}",
    reason: "Motivo: ",
    clipped: "Este cambio es más largo. Se ve completo en LiTT.",
    count: "{n} de {m}",
    more: "Cargar más",
    loadingMore: "Cargando…",
    askMore: "Para ver los demás, pídeselos a tu aplicación.",
    moreFailed: "No se pudieron cargar más cambios.",
    retry: "Reintentar",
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
  more: "idle"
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
    done({}, null);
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

// The sentence of a refusal LiTT wrote ({ code, detail } as the text of content), or "".
function refusalOf(result) {
  if (!result || !result.isError || !Array.isArray(result.content)) return "";
  try {
    var parsed = JSON.parse(result.content[0].text);
    return typeof parsed.code === "string" && typeof parsed.detail === "string" ? parsed.detail.slice(0, 300) : "";
  } catch (ignored) {
    return "";
  }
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
  if (change.clipped) item.appendChild(el("p", "clipped muted", t.clipped));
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
  var button = el("button", "", state.more === "loading" ? t.loadingMore : state.more === "failed" ? t.retry : t.more);
  button.type = "button";
  button.disabled = state.more === "loading";
  button.addEventListener("click", loadMore);
  foot.appendChild(button);
  return foot;
}

function renderView(t) {
  var view = document.getElementById("view");
  view.textContent = "";
  if (state.phase === "loading") {
    view.appendChild(el("p", "muted", t.loading));
    return;
  }
  if (state.phase === "failed") {
    var alert = el("div", "card");
    alert.setAttribute("role", "alert");
    alert.appendChild(el("p", "", t[state.failure.key]));
    if (state.failure.detail) alert.appendChild(el("p", "muted", state.failure.detail));
    view.appendChild(alert);
    return;
  }
  var data = state.data;
  var head = el("header", "head");
  head.appendChild(el("h1", "", data.document.filename));
  var line = [fill(t.version, { n: data.document.version_number })];
  if (data.pending_count) line.push(data.pending_count === 1 ? t.pendingOne : fill(t.pending, { n: data.pending_count }));
  head.appendChild(el("p", "muted", line.join(" · ")));
  view.appendChild(head);
  if (!data.pending_count) {
    view.appendChild(el("p", "", t.none));
    return;
  }
  if (!data.can_resolve) view.appendChild(el("p", "note muted", t.viewOnly));
  if (!state.changes.length) {
    view.appendChild(el("p", "", t.noneLeft));
    return;
  }
  var list = el("ul");
  state.changes.forEach(function (change) { list.appendChild(card(change, "pending", t)); });
  view.appendChild(list);
  view.appendChild(footer(t));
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
    ["channels", t.channels, state.channels.join(", ") || t.nothing]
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

function render() {
  var t = words();
  document.documentElement.lang = t === TEXT["en-US"] ? "en" : "es";
  renderView(t);
  renderDiagnostics(t);
  reportSize();
}

function loadMore() {
  if (state.more === "loading") return;
  var data = state.data;
  state.more = "loading";
  render();
  callTool(TOOL, { document_id: data.document.id, cursor: data.next_cursor }, function (error, result) {
    // Another result replaced the data meanwhile: this page is not its continuation.
    if (state.data !== data) return;
    var page = error ? null : changesOf(result);
    if (page) {
      state.data = page;
      state.changes = state.changes.concat(page.changes);
      state.more = "idle";
    } else {
      state.more = "failed";
    }
    render();
  });
}

function fail(key, detail) {
  state.phase = "failed";
  state.failure = { key: key, detail: detail || "" };
  state.data = null;
  state.changes = [];
}

function onToolResult(result) {
  state.channels = ["content", "structuredContent", "_meta"].filter(function (name) { return result[name] !== undefined; });
  var data = changesOf(result);
  if (!data) return fail(result.isError ? "failed" : "noData", refusalOf(result));
  state.phase = "ready";
  state.data = data;
  state.changes = data.changes.slice();
  state.more = "idle";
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
