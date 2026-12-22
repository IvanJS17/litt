#!/usr/bin/env bash
# Pruebas del bloque de Caddyfile.litt contra un Caddy real (caddy:2.11.4-alpine) y un
# upstream de mentira que devuelve las cabeceras que recibe. Sin red externa ni certificados.
#   bash deploy/prod/proxy-block.test.sh
# Se omite (sale 0, avisando) si no hay Docker; con CI=true (lo fija GitHub) la falta de
# Docker es un fallo, para que CI no quede en verde sin haber probado. Los recursos llevan
# el prefijo ${LITT_TEST_PREFIX:-litt-proxy-block-test} y se retiran al terminar.
#
# Qué se prueba: el texto EXACTO entre `# BEGIN litt` y `# END litt` (PROXY_BLOCK cambia el
# archivo de donde se toma). Para correr sin certificados se hacen dos adaptaciones y solo dos:
#  1. un envoltorio con opciones globales de la prueba (`auto_https off`, `http_port 8080`,
#     `admin off`; en producción son del Caddy compartido), y
#  2. el prefijo `http://` en la dirección de cada sitio (`litt.asteroitt.com {` pasa a
#     `http://litt.asteroitt.com {`): el mismo sitio, el mismo nombre y las mismas rutas, en HTTP.
# Los nombres litt, litt-word y litt-auth son alias de red del upstream de mentira.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
BLOCK_FILE="${PROXY_BLOCK:-$HERE/Caddyfile.litt}"
CADDY=caddy:2.11.4-alpine   # actualizada a mano (Dependabot no vigila este archivo)
NODE=node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
P="${LITT_TEST_PREFIX:-litt-proxy-block-test}-$$"
NET="$P-net"; UP="$P-up"; PROXY="$P-caddy"
SECRET=$(printf 'a1B2%.0s' {1..8})   # 32 caracteres alfanuméricos, sintético
LITT=litt.asteroitt.com; WORD=word.litt.asteroitt.com; MCP=mcp.litt.asteroitt.com
# Tope de cuerpo del bloque (64 MiB): más que los 50 MiB del JSON autenticado del API.
MAX=$((64 * 1024 * 1024))
fails=0

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  if [ "${CI:-}" = true ]; then
    echo "FALLA: no hay Docker disponible y CI=true; la prueba no puede omitirse en CI" >&2; exit 1
  fi
  echo "omitida: no hay Docker disponible"; exit 0
fi
T=$(mktemp -d)
cleanup() {
  docker rm -f $(docker ps -aq --filter "name=$P-") >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -rf "$T"
}
trap cleanup EXIT

check() { # nombre, condición (eval)
  if eval "$2"; then echo "ok   - $1"; else echo "FALLA - $1"; fails=$((fails + 1)); fi
}

# El bloque, tal cual está entre los marcadores, con el prefijo http:// en las direcciones.
begins=$(grep -c '^# BEGIN litt$' "$BLOCK_FILE" || true)
ends=$(grep -c '^# END litt$' "$BLOCK_FILE" || true)
[ "$begins" = 1 ] && [ "$ends" = 1 ] || { echo "FALLA: $BLOCK_FILE debe tener un solo par de marcadores" >&2; exit 1; }
{
  printf '{\n\tauto_https off\n\thttp_port 8080\n\tadmin off\n}\n'
  sed -n '/^# BEGIN litt$/,/^# END litt$/p' "$BLOCK_FILE" | sed -E 's#^([a-z0-9.-]+\.[a-z]+) \{$#http://\1 {#'
} > "$T/Caddyfile"
sites=$(grep -c '^http://.* {$' "$T/Caddyfile" || true)
check "las tres direcciones del bloque llevan http:// en la prueba" '[ "$sites" = 3 ]'

# Upstream de mentira: en 3000 (litt), 3200 (litt-word) y 8000 (litt-auth) responde, en texto,
# el puerto, la ruta, los bytes del cuerpo y cada cabecera tal como llegó (una línea por cada una).
cat > "$T/up.js" <<'EOF'
const http = require("http");
for (const port of [3000, 3200, 8000]) {
  http.createServer((req, res) => {
    if (req.url.startsWith("/stream")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      let i = 0;
      const timer = setInterval(() => {
        res.write(`data: ${i}\n\n`);
        if (++i === 3) { clearInterval(timer); res.end("data: end\n\n"); }
      }, 1000);
      res.on("close", () => clearInterval(timer));
      return;
    }
    let bytes = 0;
    req.on("data", (chunk) => { bytes += chunk.length; });
    req.on("end", () => {
      const lines = [`port=${port}`, `url=${req.url}`, `bytes=${bytes}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`hdr:${req.rawHeaders[i]}=${req.rawHeaders[i + 1]}`);
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(lines.join("\n") + "\n");
    });
  }).listen(port);
}
EOF
docker network create "$NET" >/dev/null
docker run -d --name "$UP" --network "$NET" --network-alias litt --network-alias litt-word --network-alias litt-auth \
  -v "$T/up.js:/up.js:ro" "$NODE" node /up.js >/dev/null

# El propio Caddy comprueba el texto antes de servirlo; el JSON adaptado dice qué directivas quedaron.
docker run --rm -v "$T/Caddyfile:/etc/caddy/Caddyfile:ro" "$CADDY" caddy adapt --config /etc/caddy/Caddyfile --pretty > "$T/adapted.json" 2> "$T/adapt.err" \
  || { echo "FALLA: el bloque no se adapta:"; cat "$T/adapt.err"; exit 1; }

docker run -d --name "$PROXY" --network "$NET" -p 127.0.0.1::8080 -e "LITT_EDGE_SECRET=$SECRET" \
  -v "$T/Caddyfile:/etc/caddy/Caddyfile:ro" "$CADDY" >/dev/null
PORT=$(docker port "$PROXY" 8080/tcp | head -1 | sed 's/.*://')
ready=0
for _ in $(seq 1 75); do
  if [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 -H "Host: $LITT" "http://127.0.0.1:$PORT/" || true)" = 200 ]; then ready=1; break; fi
  sleep 0.2
done
[ "$ready" = 1 ] || { echo "FALLA: el Caddy no respondió"; docker logs "$PROXY" 2>&1 | tail -20; exit 1; }

# get SITIO RUTA [args de curl]: el cuerpo (texto del upstream) en $OUT.
get() { local site=$1 path=$2; shift 2; OUT=$(curl -s --globoff --max-time 60 -H "Host: $site" "$@" "http://127.0.0.1:$PORT$path" || true); }
status() { local site=$1 path=$2; shift 2; curl -s -o /dev/null -w '%{http_code}' --globoff --max-time 120 -H "Host: $site" "$@" "http://127.0.0.1:$PORT$path" || true; }
hdr_count() { printf '%s\n' "$OUT" | grep -ic "^hdr:$1=" || true; }       # cuántas veces llegó, sin importar mayúsculas
hdr_value() { printf '%s\n' "$OUT" | grep -i "^hdr:$1=" | head -1 | cut -d= -f2- || true; }

REMOVED=(X-Real-IP CF-Connecting-IP True-Client-IP X-Client-IP X-Cluster-Client-IP Fastly-Client-IP Forwarded
  Client-IP X-Original-Forwarded-For X-Envoy-External-Address X-Appengine-User-IP X-ProxyUser-Ip X-Forwarded Forwarded-For)
FORGED='203.0.113.9, 198.51.100.77'

# Rutas de prueba por sitio: litt (web), litt /auth/v1/verify (auth-edge), word, mcp (reescrito a /api).
declare -A SITE_OF=([web]=$LITT [auth]=$LITT [word]=$WORD [mcp]=$MCP)
declare -A PATH_OF=([web]=/x [auth]=/auth/v1/verify [word]=/x [mcp]=/mcp)
declare -A PORT_OF=([web]=3000 [auth]=8000 [word]=3200 [mcp]=3000)

for k in web auth word mcp; do
  site=${SITE_OF[$k]}; path=${PATH_OF[$k]}
  get "$site" "$path"
  check "$k: llega al upstream correcto ($site$path)" '[ "$(printf "%s\n" "$OUT" | grep -c "^port=${PORT_OF[$k]}$" || true)" = 1 ]'
  [ "$k" = mcp ] && check "mcp: /mcp llega como /api/mcp" '[ "$(printf "%s\n" "$OUT" | grep -c "^url=/api/mcp$" || true)" = 1 ]'

  # X-Forwarded-For: una sola, la que el proxy ve, aunque el cliente mande la suya (en cualquier grafía).
  get "$site" "$path"; own=$(hdr_value x-forwarded-for)
  check "$k: sin X-Forwarded-For del cliente llega una sola con una dirección" '[ "$(hdr_count x-forwarded-for)" = 1 ] && [[ "$own" =~ ^[0-9a-f.:]+$ ]]'
  get "$site" "$path" -H "X-Forwarded-For: $FORGED" -H "x-forwarded-for: 192.0.2.1" -H "X-FORWARDED-FOR: 192.0.2.2"
  check "$k: con X-Forwarded-For del cliente llega una sola y es la del proxy" '[ "$(hdr_count x-forwarded-for)" = 1 ] && [ "$(hdr_value x-forwarded-for)" = "$own" ]'

  # Cada cabecera de dirección retirada, en minúsculas, mayúsculas, mixta y repetida.
  for h in "${REMOVED[@]}"; do
    lower=$(printf '%s' "$h" | tr 'A-Z' 'a-z'); upper=$(printf '%s' "$h" | tr 'a-z' 'A-Z')
    mixed=$(printf '%s' "$h" | awk '{ o = ""; for (i = 1; i <= length($0); i++) { c = substr($0, i, 1); o = o (i % 2 ? toupper(c) : tolower(c)) } print o }')
    get "$site" "$path" -H "$h: 192.0.2.50" -H "$lower: 192.0.2.51" -H "$upper: 192.0.2.52" -H "$mixed: 192.0.2.53" -H "$h: 192.0.2.54"
    check "$k: $h no llega al upstream" '[ "$(hdr_count "$h")" = 0 ]'
  done

  # X-Litt-Edge: el del cliente se sustituye por el secreto, una sola vez.
  get "$site" "$path" -H "X-Litt-Edge: forjado" -H "x-litt-edge: otro"
  check "$k: X-Litt-Edge llega una vez con el secreto del borde" '[ "$(hdr_count x-litt-edge)" = 1 ] && [ "$(hdr_value x-litt-edge)" = "$SECRET" ]'
done

# Host y X-Forwarded-Host como hasta ahora: el nombre público.
for k in web mcp; do
  get "${SITE_OF[$k]}" "${PATH_OF[$k]}" -H "X-Forwarded-Host: otro.example.test"
  check "$k: Host y X-Forwarded-Host son el nombre público" '[ "$(hdr_value host)" = "${SITE_OF[$k]}" ] && [ "$(hdr_count x-forwarded-host)" = 1 ] && [ "$(hdr_value x-forwarded-host)" = "${SITE_OF[$k]}" ]'
done
get "$WORD" /x
check "word: Host es el nombre público y X-Forwarded-Host llega una vez con él" '[ "$(hdr_value host)" = "$WORD" ] && [ "$(hdr_count x-forwarded-host)" = 1 ] && [ "$(hdr_value x-forwarded-host)" = "$WORD" ]'

# El tercer host solo deja pasar sus rutas.
for p in / /api/user /x /.well-known /.well-known/other /oauth /mcpx /client-mcpx /client /auth/v1/verify; do
  check "mcp: $p responde 404 sin llegar al upstream" '[ "$(status "$MCP" "$p")" = 404 ]'
done
for p in /mcp /mcp/x /client-mcp /client-mcp/x /CLIENT-MCP /oauth/token /MCP /.well-known/oauth-protected-resource /.well-known/oauth-protected-resource/client-mcp /.well-known/oauth-authorization-server/mcp; do
  check "mcp: $p llega al upstream" '[ "$(status "$MCP" "$p")" = 200 ]'
done

# Cuerpos: uno justo por debajo del máximo pasa; uno por encima lo rechaza el proxy.
head -c $((MAX - 1024)) /dev/zero > "$T/under.bin"
head -c $((MAX + 1)) /dev/zero > "$T/over.bin"
for k in web word mcp; do
  site=${SITE_OF[$k]}; path=${PATH_OF[$k]}
  get "$site" "$path" -X POST --data-binary "@$T/under.bin" -H 'Content-Type: application/octet-stream'
  check "$k: un cuerpo justo por debajo del máximo llega entero" '[ "$(printf "%s\n" "$OUT" | grep -c "^bytes=$((MAX - 1024))$" || true)" = 1 ]'
  check "$k: un cuerpo por encima del máximo se rechaza (413)" '[ "$(status "$site" "$path" -X POST --data-binary "@$T/over.bin" -H "Content-Type: application/octet-stream")" = 413 ]'
  st=$(status "$site" "$path" -X POST -H 'Transfer-Encoding: chunked' -H 'Content-Type: application/octet-stream' --data-binary "@$T/over.bin")
  check "$k: un cuerpo por encima del máximo sin longitud declarada no se acepta" '[ "$st" != 200 ]'
done

# Flujo de eventos de 3 segundos: llega completo (también con compresión pedida) y varios a la vez.
for k in web word; do
  start=$(date +%s)
  get "${SITE_OF[$k]}" /stream -N
  elapsed=$(( $(date +%s) - start ))
  n=$(printf '%s\n' "$OUT" | grep -c '^data: ' || true)
  check "$k: un flujo de 3 s llega completo (4 eventos)" '[ "$n" = 4 ] && [ "$elapsed" -ge 3 ]'
  get "${SITE_OF[$k]}" /stream -N --compressed
  n=$(printf '%s\n' "$OUT" | grep -c '^data: ' || true)
  check "$k: con compresión pedida el flujo llega completo" '[ "$n" = 4 ]'
done
for i in $(seq 1 40); do
  ( curl -s --max-time 60 -N -H "Host: $LITT" "http://127.0.0.1:$PORT/stream" | grep -c '^data: ' > "$T/s$i" || true ) &
done
wait
complete=0; for i in $(seq 1 40); do [ "$(cat "$T/s$i")" = 4 ] && complete=$((complete + 1)); done
check "40 flujos a la vez llegan completos" '[ "$complete" = 40 ]'

# Directivas del bloque: el cuerpo acotado y ningún plazo ni tope de conexiones (en el JSON adaptado).
proxies=$(grep -c '"handler": "reverse_proxy"' "$T/adapted.json" || true)
bodies=$(grep -c "\"max_size\": $MAX" "$T/adapted.json" || true)
check "el bloque tiene reverse_proxy" '[ "$proxies" -gt 0 ]'
check "los tres sitios acotan el cuerpo de la solicitud" '[ "$bodies" = 3 ]'
timeouts=$(grep -ciE '"(read_timeout|write_timeout|response_header_timeout|stream_timeout|stream_close_delay)"' "$T/adapted.json" || true)
check "el bloque no pone plazos que corten un flujo" '[ "$timeouts" = 0 ]'
conns=$(grep -c '"max_conns_per_host"' "$T/adapted.json" || true)
check "el bloque no pone tope de conexiones por upstream (haría esperar sin plazo a los demás)" '[ "$conns" = 0 ]'

echo
[ "$fails" -eq 0 ] && echo "proxy-block.test.sh: todo bien" || { echo "proxy-block.test.sh: $fails fallas"; exit 1; }
