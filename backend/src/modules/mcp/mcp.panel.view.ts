// The view of the temporary panel test (MCP Apps, mcp.panel.ts). One
// self-contained HTML document: the client renders it in a sandboxed iframe
// whose default CSP allows no network, so everything is inline. The build is
// `tsc`, which copies no other file type: hence a string in a module.
//
// It speaks MCP Apps (JSON-RPC 2.0 over postMessage) by hand. The method names
// and parameter shapes are those of @modelcontextprotocol/ext-apps 2.2.0
// (generated/schema.json). The sample text is invented; the view receives and
// shows no document text. Text from the host or the server is written with
// textContent only.

export const PANEL_TEST_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LiTT</title>
<style>
:root{color-scheme:light dark;--lt-bg:#ffffff;--lt-bg2:#f6f5f2;--lt-text:#1c1b19;--lt-muted:#5f5c56;--lt-line:#dcd9d2;--lt-ring:#1c1b19;--lt-del:#a8201a;--lt-ins:#0f5c8c}
:root[data-theme="dark"]{--lt-bg:#1c1b19;--lt-bg2:#272622;--lt-text:#f3f1ec;--lt-muted:#b8b4aa;--lt-line:#45423c;--lt-ring:#f3f1ec;--lt-del:#ff9d94;--lt-ins:#8fd0ff}
@media (prefers-color-scheme:dark){:root:not([data-theme]){--lt-bg:#1c1b19;--lt-bg2:#272622;--lt-text:#f3f1ec;--lt-muted:#b8b4aa;--lt-line:#45423c;--lt-ring:#f3f1ec;--lt-del:#ff9d94;--lt-ins:#8fd0ff}}
*{box-sizing:border-box}
html{margin:0;padding:0;overflow:auto}
body{margin:0;padding:16px;display:flow-root;background:var(--color-background-primary,var(--lt-bg));color:var(--color-text-primary,var(--lt-text));font-family:var(--font-sans,system-ui,sans-serif);font-size:var(--font-text-md-size,14px);line-height:1.5;overflow-wrap:anywhere}
.brand{margin:0;font-weight:var(--font-weight-bold,700);letter-spacing:.02em}
h1{margin:2px 0 8px;font-size:var(--font-heading-md-size,18px);line-height:1.3}
.notice{margin:0 0 12px;padding:8px 12px;border:1px solid var(--color-border-primary,var(--lt-line));border-radius:var(--border-radius-md,8px);background:var(--color-background-secondary,var(--lt-bg2))}
.change{margin:0 0 10px;padding:12px;border:1px solid var(--color-border-primary,var(--lt-line));border-radius:var(--border-radius-md,8px)}
.change p{margin:0 0 6px}
.reason,.status{color:var(--color-text-secondary,var(--lt-muted));font-size:var(--font-text-sm-size,13px)}
del{color:var(--lt-del);text-decoration:line-through}
ins{color:var(--lt-ins);text-decoration:underline;text-underline-offset:2px}
.actions{display:flex;flex-wrap:wrap;gap:8px}
button{font:inherit;cursor:pointer;padding:4px 14px;color:inherit;background:var(--color-background-secondary,var(--lt-bg2));border:1px solid var(--color-border-primary,var(--lt-line));border-radius:var(--border-radius-md,8px)}
button:disabled{cursor:default;opacity:.55}
button:focus-visible,summary:focus-visible{outline:2px solid var(--color-ring-primary,var(--lt-ring));outline-offset:2px}
.status:not(:empty){margin:8px 0 0}
summary{cursor:pointer;font-weight:var(--font-weight-semibold,600)}
dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:2px 12px;margin:8px 0 0;font-size:var(--font-text-sm-size,13px)}
dt{color:var(--color-text-secondary,var(--lt-muted))}
dd{margin:0}
</style>
</head>
<body>
<main>
<p class="brand">LiTT</p>
<h1 data-i18n="title">Prueba de panel</h1>
<p class="notice" data-i18n="notice">Esto es una prueba. No lee ni cambia ningún documento.</p>
<div id="changes"></div>
<details open>
<summary data-i18n="diagnostics">Diagnóstico</summary>
<dl id="diag"></dl>
</details>
</main>
<script>
(function () {
"use strict";

var PROTOCOL_VERSION = "2026-01-26";
var CLICK_TIMEOUT_MS = 60000;

var TEXT = {
  es: {
    title: "Prueba de panel",
    notice: "Esto es una prueba. No lee ni cambia ningún documento.",
    diagnostics: "Diagnóstico",
    accept: "Aceptar",
    reject: "Rechazar",
    reason: "Motivo: ",
    sending: "Enviando el clic a LiTT…",
    received: "LiTT recibió el clic: «{choice}», a las {time}. Nada cambió.",
    failed: "El clic falló: {error}",
    noAnswer: "la aplicación no respondió",
    unknownError: "error sin mensaje",
    yes: "sí",
    no: "no",
    noMarker: "no (llegó sin el marcador)",
    none: "sin dato",
    waiting: "esperando a la aplicación",
    cancelled: "la llamada se canceló",
    host: "Aplicación",
    theme: "Tema",
    displayMode: "Modo de despliegue",
    dimensions: "Dimensiones del contenedor",
    serverTools: "Declara serverTools",
    toolInput: "Llegó tool-input",
    toolResult: "Llegó tool-result",
    content: "Llegó content",
    structured: "Llegó structuredContent",
    meta: "Llegó _meta",
    click: "Clic de ida y vuelta",
    changes: [
      {
        parts: [["", "Parte A entregará el informe dentro de "], ["del", "treinta (30)"], ["", " "], ["ins", "quince (15)"], ["", " días "], ["del", "naturales"], ["", " "], ["ins", "hábiles"], ["", "."]],
        reason: "Plazo acordado entre las partes"
      },
      {
        parts: [["", "La notificación a Parte B se hará "], ["del", "únicamente"], ["", " por escrito "], ["ins", "o por correo electrónico"], ["", "."]],
        reason: "Facilitar las notificaciones"
      }
    ]
  },
  en: {
    title: "Panel test",
    notice: "This is a test. It reads and changes no document.",
    diagnostics: "Diagnostics",
    accept: "Accept",
    reject: "Reject",
    reason: "Reason: ",
    sending: "Sending the click to LiTT…",
    received: "LiTT received the click: “{choice}”, at {time}. Nothing changed.",
    failed: "The click failed: {error}",
    noAnswer: "the application did not answer",
    unknownError: "error without a message",
    yes: "yes",
    no: "no",
    noMarker: "no (arrived without the marker)",
    none: "no data",
    waiting: "waiting for the application",
    cancelled: "the call was cancelled",
    host: "Application",
    theme: "Theme",
    displayMode: "Display mode",
    dimensions: "Container dimensions",
    serverTools: "Declares serverTools",
    toolInput: "tool-input arrived",
    toolResult: "tool-result arrived",
    content: "content arrived",
    structured: "structuredContent arrived",
    meta: "_meta arrived",
    click: "Click round trip",
    changes: [
      {
        parts: [["", "Party A will deliver the report within "], ["del", "thirty (30)"], ["", " "], ["ins", "fifteen (15)"], ["", " "], ["del", "calendar"], ["", " "], ["ins", "business"], ["", " days."]],
        reason: "Term agreed between the parties"
      },
      {
        parts: [["", "Notice to Party B will be given "], ["del", "only"], ["", " in writing "], ["ins", "or by e-mail"], ["", "."]],
        reason: "Make notices easier"
      }
    ]
  }
};

var state = {
  initialized: false,
  handshakeError: "",
  host: null,
  capabilities: null,
  context: {},
  toolInput: false,
  toolResult: false,
  cancelled: false,
  content: false,
  structured: "no",
  meta: "no",
  clicked: false,
  rows: [{ phase: "idle" }, { phase: "idle" }]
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
    done({ message: text().noAnswer }, null);
  }, timeoutMs) : null;
  pending[id] = function (error, result) {
    if (timer) clearTimeout(timer);
    done(error, result);
  };
  post({ id: id, method: method, params: params });
}

function isObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text() {
  var locale = String(state.context.locale || "");
  return locale.slice(0, 2).toLowerCase() === "en" ? TEXT.en : TEXT.es;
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

function rowStatus(row, words) {
  if (row.phase === "sending") return words.sending;
  if (row.phase === "received") return words.received.replace("{choice}", words[row.choice]).replace("{time}", row.at.toLocaleTimeString(words === TEXT.en ? "en-US" : "es-MX", { hour12: false }));
  if (row.phase === "failed") return words.failed.replace("{error}", function () { return row.error || words.unknownError; });
  return "";
}

function renderChanges(words) {
  var list = document.getElementById("changes");
  list.textContent = "";
  words.changes.forEach(function (change, index) {
    var row = state.rows[index];
    var box = el("section", "change");
    var line = el("p", "redline");
    line.id = "change-" + index;
    change.parts.forEach(function (part) {
      line.appendChild(part[0] ? el(part[0], "", part[1]) : document.createTextNode(part[1]));
    });
    box.appendChild(line);
    box.appendChild(el("p", "reason", words.reason + change.reason));
    var actions = el("div", "actions");
    ["accept", "reject"].forEach(function (choice) {
      var button = el("button", "", words[choice]);
      button.type = "button";
      button.setAttribute("data-choice", choice);
      button.setAttribute("aria-describedby", line.id);
      button.disabled = row.phase === "sending" || row.phase === "received";
      button.addEventListener("click", function () { answer(index, choice); });
      actions.appendChild(button);
    });
    box.appendChild(actions);
    var status = el("p", "status", rowStatus(row, words));
    status.setAttribute("role", "status");
    box.appendChild(status);
    list.appendChild(box);
  });
}

function renderDiagnostics(words) {
  var context = state.context;
  var yesNo = function (value) { return value ? words.yes : words.no; };
  var marker = function (value) { return value === "yes" ? words.yes : value === "unmarked" ? words.noMarker : words.no; };
  var host = state.host
    ? String(state.host.name) + " " + String(state.host.version)
    : state.handshakeError || words.waiting;
  var lines = [
    ["host", words.host, host],
    ["theme", words.theme, context.theme || words.none],
    ["displayMode", words.displayMode, context.displayMode || words.none],
    ["dimensions", words.dimensions, context.containerDimensions ? JSON.stringify(context.containerDimensions) : words.none],
    ["serverTools", words.serverTools, yesNo(state.capabilities && state.capabilities.serverTools)],
    ["toolInput", words.toolInput, yesNo(state.toolInput)],
    ["toolResult", words.toolResult, state.cancelled ? words.cancelled : yesNo(state.toolResult)],
    ["content", words.content, yesNo(state.content)],
    ["structured", words.structured, marker(state.structured)],
    ["meta", words.meta, marker(state.meta)],
    ["click", words.click, yesNo(state.clicked)]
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
  var words = text();
  document.documentElement.lang = words === TEXT.en ? "en" : "es";
  Array.prototype.forEach.call(document.querySelectorAll("[data-i18n]"), function (node) {
    node.textContent = words[node.getAttribute("data-i18n")];
  });
  renderChanges(words);
  renderDiagnostics(words);
  reportSize();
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

function errorText(result) {
  var parts = result && Array.isArray(result.content) ? result.content : [];
  var first = parts.filter(function (part) { return part && part.type === "text"; })[0];
  if (!first) return "";
  var message = String(first.text);
  try {
    var parsed = JSON.parse(message);
    if (parsed && parsed.detail) message = String(parsed.detail);
  } catch (ignored) {}
  return message.slice(0, 300);
}

function answer(index, choice) {
  state.rows[index] = { phase: "sending" };
  render();
  request("tools/call", { name: "answer_panel_test", arguments: { choice: choice } }, function (error, result) {
    if (error || !result || result.isError) {
      state.rows[index] = { phase: "failed", error: error ? String(error.message || "").slice(0, 300) : errorText(result) };
    } else {
      state.clicked = true;
      state.rows[index] = { phase: "received", choice: choice, at: new Date() };
    }
    render();
  }, CLICK_TIMEOUT_MS);
}

function onNotification(method, params) {
  if (method === "ui/notifications/tool-input") {
    state.toolInput = true;
  } else if (method === "ui/notifications/tool-result") {
    state.toolResult = true;
    state.content = Array.isArray(params.content) && params.content.length > 0;
    var structured = params.structuredContent;
    state.structured = !isObject(structured) ? "no" : structured.panel_test === "structured" ? "yes" : "unmarked";
    var meta = params._meta;
    state.meta = !isObject(meta) ? "no" : meta["litt/panel_test"] === "meta" ? "yes" : "unmarked";
  } else if (method === "ui/notifications/tool-cancelled") {
    state.cancelled = true;
  } else if (method === "ui/notifications/host-context-changed") {
    applyContext(params);
  } else {
    return;
  }
  render();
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
  appInfo: { name: "litt-panel-test", version: "0.1.0" },
  appCapabilities: { availableDisplayModes: ["inline"] },
  protocolVersion: PROTOCOL_VERSION
}, function (error, result) {
  if (error || !result) {
    state.handshakeError = String((error && error.message) || "").slice(0, 300);
    render();
    return;
  }
  state.host = isObject(result.hostInfo) ? result.hostInfo : null;
  state.capabilities = isObject(result.hostCapabilities) ? result.hostCapabilities : null;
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
