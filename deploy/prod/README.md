# LiTT — despliegue de producción (`litt.asteroitt.com`)

Paquete operativo del despliegue al VPS compartido `staging-apps-dev`. Sigue el
patrón de la casa: la app vive en `/srv/litt` con su propio compose (`name: litt`),
**ningún puerto se publica al host**, el borde 80/443 lo sirve el ingress compartido
(`/srv/edge`, contenedor `edge-caddy-1`) con un bloque dedicado, y el respaldo es restic
por app. El VPS es compartido: LiTT cumple las reglas del host (`HOST-RULES.md` del repo
`asteroitt-ops`; copia en `/srv/edge/HOST-RULES.md`): retención de imágenes vivo + 1,
sin `docker system/image/volume prune`, chequeo de espacio antes de cargar, marcador
`/srv/litt/.deploy-in-progress` durante el deploy y presupuesto de disco declarado
(~6 GB: imágenes `litt-*` + Supabase + volúmenes). `litt-deploy.sh` aplica esas reglas
en cada deploy (§1).
Los documentos viven en **Cloudflare R2** (bucket `litt-docs`) y los respaldos
en otro bucket de R2 (`litt-backups`), cada uno con su propio token limitado a
él; no hay object storage local. El correo del sistema sale de
`no-reply@asteroitt.com` por SMTP.

## Piezas

| Archivo | Rol |
|---|---|
| `compose.yaml` | Stack completo (db, auth, rest, db-init, gateway, backend, litt-web, litt-word; y, solo con el perfil `whatsapp`, litt-whatsapp) |
| `gateway.conf` | Fachada interna de Supabase (gotrue+postgrest) para el backend |
| `auth-edge.conf` | Borde público de GoTrue: solo `GET /auth/v1/verify` del tipo `invite` (enlace del correo de invitación), con límite por visitante |
| `auth-edge.test.sh` | Prueba de `auth-edge.conf` con un nginx real y un upstream de mentira (`bash deploy/prod/auth-edge.test.sh`; se omite sin Docker, salvo con `CI=true`, donde la falta de Docker es un fallo; CI la corre en el job `Deployment script tests`) |
| `Caddyfile.litt` | Bloques de `litt.asteroitt.com`, `word.litt.asteroitt.com` y `mcp.litt.asteroitt.com` para el Caddy compartido (marcadores `# BEGIN/END litt`) |
| `proxy-block.test.sh` | Prueba del bloque de `Caddyfile.litt` con un Caddy real (`caddy:2.11.4-alpine`) y un upstream de mentira: una sola dirección en `X-Forwarded-For`, cabeceras de dirección retiradas, secreto del borde, tope de cuerpo, flujos de eventos y 404 del host MCP (`bash deploy/prod/proxy-block.test.sh`; mismas reglas de omisión y de CI que `auth-edge.test.sh`) |
| `.env.example` | Contrato de variables (copiar a `/srv/litt/.env`, 600) |
| `supabase-jwt.py` | Generador de las llaves JWT `anon` / `service_role` |
| `litt-backup.sh` | Respaldo diario (pg_dump + restic en R2; sin documentos, por diseño) |
| `litt-backup.test.sh` | Pruebas de `litt-backup.sh` con dobles de `docker` y `restic`, en un directorio temporal (`bash deploy/prod/litt-backup.test.sh`; CI la corre en el job `Deployment script tests`) |
| `litt-restic.env.example` | Nombres de las variables de `/etc/litt-restic.env` (sin valores) |
| `litt-deploy.sh` | Deploy de un release en el VPS: marcador, espacio, carga verificada, árbol, salud y retención (§1) |
| `image-bytes.sh` | Tamaño en disco de un release para el chequeo de espacio (capas y blobs únicos de las tres imágenes) |
| `litt-deploy.test.sh` | Pruebas de `litt-deploy.sh` con dobles de `docker` y `df` (`bash deploy/prod/litt-deploy.test.sh`) |
| `word-addin-install.md` | Guía de una página para el administrador de Microsoft 365 de cada despacho (§9) |

## Requisitos previos (una vez)

- [ ] Buckets R2 `litt-docs` y `litt-backups` (ya existen), cada uno con su
      token S3 limitado a él; reglas CORS de `litt-docs` para
      `https://litt.asteroitt.com` (PUT/GET de las URLs firmadas).
- [ ] Buzón `no-reply@asteroitt.com` (Neubox) con SPF, DKIM y DMARC (ya
      configurados).
- [ ] Registro DNS `A litt` → `78.47.184.224` (Cloudflare; mismo modo que
      `contextlexmx`).
- [x] Registro DNS `A word.litt` → la misma IP, sin proxy de Cloudflare (§9);
      creado el 2026-11-11.
- [x] Registro DNS `A mcp.litt` → `78.47.184.224`, sin proxy de Cloudflare (§3, MCP);
      vivo desde el 2026-11-17.
- [ ] Imágenes del release construidas desde el commit exacto y verificadas
      (sección 1).

## 1. Imágenes (máquina de build → VPS)

Ningún workflow de CI construye imágenes: desde la sincronización con upstream
de 2026-10-23 la construcción pertenece a este gate de despliegue
([`../../docs/RELEASE_GATES.md`](../../docs/RELEASE_GATES.md), G7). No existen
imágenes verificadas del árbol sincronizado; los IDs de imagen de releases
anteriores no aplican.

**Código fuente correspondiente (AGPL-3.0 §13).** Quien use LiTT por la red
debe poder obtener el código de la versión exacta que corre. Cada imagen lleva
el SHA completo del commit del que se construyó (`--build-arg GIT_SHA`); el
backend lo reporta en `/health` y el frontend lo enlaza como **Código fuente**
(`https://github.com/IvanJS17/litt/tree/<SHA>`) en el pie del inicio de sesión
y en Ajustes → Acerca de. Sin `GIT_SHA` válido, los tres builds (backend,
frontend, add-in de Word) fallan, y el backend en producción no arranca. Por
eso el SHA debe ser un commit **publicado** en `IvanJS17/litt` y el checkout
debe estar limpio: lo construido es exactamente lo que el enlace ofrece.

```bash
# En la máquina de build, desde la raíz de un checkout limpio del commit a desplegar:
SHA=$(git rev-parse HEAD)
test -z "$(git status --porcelain)"                                   # árbol limpio
git fetch origin && git merge-base --is-ancestor "$SHA" origin/main   # publicado en main
gh api "repos/IvanJS17/litt/commits/$SHA" --jq .sha                   # == $SHA (visible en GitHub)
docker build -f backend/Dockerfile  --build-arg GIT_SHA="$SHA" -t "litt-backend:$SHA" .
# Informes de errores (§Informes de errores): con --build-arg NEXT_PUBLIC_SENTRY_DSN="$FRONTEND_DSN" (y
# REACT_APP_SENTRY_DSN="$WORD_DSN" en el complemento) el navegador reporta; sin ellos, no.
# La página de inicio (§Imágenes de la portada): las imágenes viven en el repositorio privado, nunca en este.
ART="$STRATEGY/assets/portada"   # $STRATEGY: checkout limpio y al día del repositorio privado de estrategia
docker build -f frontend/Dockerfile --build-arg GIT_SHA="$SHA" --build-arg REQUIRE_LANDING_ART=1 \
  --build-context portada-arte="$ART" -t "litt-frontend:$SHA" .
# Complemento de Word (§9). REACT_APP_API_BASE_URL=/api lo fija el Dockerfile.
docker build -f word-addin/Dockerfile --build-arg GIT_SHA="$SHA" \
  --build-arg WORD_ADDIN_PUBLIC_URL=https://word.litt.asteroitt.com \
  --build-arg REACT_APP_WEB_APP_URL=https://litt.asteroitt.com \
  -t "litt-word:$SHA" .
for i in backend frontend word; do                                     # revisión == SHA; anotar el Id en el recibo
  docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{.Id}}' "litt-$i:$SHA"
done
BID=$(docker image inspect --format '{{.Id}}' "litt-backend:$SHA")
FID=$(docker image inspect --format '{{.Id}}' "litt-frontend:$SHA")
WID=$(docker image inspect --format '{{.Id}}' "litt-word:$SHA")
# Tamaño en disco del release (capas descomprimidas + blobs comprimidos, cada uno una
# sola vez; así guarda las imágenes el almacén de containerd del VPS). Falla si falta
# alguna imagen: no se sigue con un BYTES incompleto.
BYTES=$(bash deploy/prod/image-bytes.sh "$SHA") || { echo "no se pudo medir BYTES"; exit 1; }
echo "BYTES=$BYTES"
# Deploy (el árbol del release viaja aparte; las imágenes, por stdin y sin copias en disco):
# El script y el árbol van a un directorio hecho para este deploy, privado de la cuenta
# (modo 700), no a nombres fijos de /tmp; el árbol se resume con el mismo archivo que se envía.
D=$(ssh staging-apps-dev 'mktemp -d'); [ -n "$D" ] || { echo "no se pudo crear el directorio del deploy"; exit 1; }
B=$(mktemp -d)
git archive --format=tar.gz "$SHA" > "$B/litt-$SHA.tar.gz"
TREE_SHA256=$(sha256sum "$B/litt-$SHA.tar.gz" | cut -d' ' -f1)
scp deploy/prod/litt-deploy.sh "staging-apps-dev:$D/litt-deploy.sh"
scp "$B/litt-$SHA.tar.gz" "staging-apps-dev:$D/litt-$SHA.tar.gz"
docker save "litt-backend:$SHA" "litt-frontend:$SHA" "litt-word:$SHA" | gzip -1 | ssh staging-apps-dev \
  bash "$D/litt-deploy.sh" "$SHA" "$BYTES" "$BID" "$FID" "$WID" "$D/litt-$SHA.tar.gz" "$TREE_SHA256" \
  && st=0 || st=$?
ssh staging-apps-dev "rm -rf '$D'"; rm -rf "$B"   # la limpieza corre también si el deploy falló
echo "deploy: estado de salida $st"; [ "$st" -eq 0 ]   # el bloque termina en fallo si el deploy falló
```

Antes de cambiar nada en el host, `litt-deploy.sh` exige (siempre; no hay opción para omitirlo):
el árbol es un archivo regular (no un enlace), de la cuenta que corre el script y no
escribible por grupo ni otros; el directorio que lo contiene cumple lo mismo (un directorio
compartido como `/tmp` se rechaza); el propio script se corre desde su archivo y cumple dueño y modo; y el sha256 del
árbol es el `TREE_SHA256` del séptimo argumento. Si algo falla, termina con error sin tocar
el host. Los despliegues usan siempre esta invocación de siete argumentos.

`litt-deploy.sh` corre en el VPS como el dueño de `/srv/litt` y sigue las reglas del
host (`HOST-RULES.md` §3–§5):

1. Crea `/srv/litt/.deploy-in-progress` al empezar y lo borra al terminar, también si
   falla (`trap`). Mientras exista, el guardián de disco del host no retira imágenes.
2. **Antes de cargar** comprueba que haya libres al menos `max(7 GiB, 2 × BYTES + 5 GiB)`.
   `BYTES` es el tamaño en disco del release que da `image-bytes.sh` en la máquina de build:
   capas descomprimidas más blobs comprimidos, cada uno una sola vez, porque así guarda las
   imágenes el almacén de containerd del VPS. No es la suma de los tamaños de las tres
   imágenes, que cuenta tres veces la base compartida `node:22-trixie-slim` (Debian 13, mismo digest en las tres imágenes). Si no alcanza, **aborta sin tocar nada**: no
   retira ninguna imagen, así que la viva y la anterior siguen cargadas y producción queda
   intacta. Para liberar espacio, hacerlo a mano (por tag explícito, nunca `prune`) y
   volver a lanzar el deploy.
3. Carga las imágenes y compara sus IDs con los de la máquina de build.
4. Reemplaza el árbol del release. Lo extrae aparte y lo sincroniza con `rsync`, de modo
   que el árbol nunca queda vacío mientras corren los contenedores, que montan archivos
   de él. Conserva `.env` y `backups/`, y fija `LITT_SOURCE_COMMIT` y `RELEASE_SHA`.
5. `up -d --remove-orphans` (corre `db-init`, que aplica migraciones pendientes) y espera
   a que todo servicio de larga vida esté corriendo, healthy si tiene healthcheck (`rest`
   no tiene), a que `/health` reporte el SHA y a que `litt-word` sirva un `manifest.xml`
   cuyo panel apunta a `WORD_ADDIN_URL` del `.env` (una imagen construida con otra URL
   pública aborta el deploy). Sin `WORD_ADDIN_URL` ni `LITT_EDGE_SECRET` en el `.env`, el script aborta
   antes de cargar nada.
6. Solo entonces aplica la retención: imagen viva + 1 anterior, retirando el resto por tag
   explícito. Nunca usa `docker system/image/volume/builder prune`.

**Imágenes de la portada (obligatorias desde el release que publicó la página nueva).** La
página de inicio (`/`, `frontend/landing/`) usa piezas compradas (Indieground) que se pueden
mostrar en el sitio pero **no publicar como archivos ni modificadas**: por eso no están en
`IvanJS17/litt` (`frontend/public/portada/art/` y `og.png` están en `.gitignore`) y viven en el
repositorio privado de estrategia, en `assets/portada/` (`art/*.png` y `og.png`, y nada más en esa carpeta: se copia entera). Nunca
se agregan a un commit, a un PR ni a una captura del repositorio público. Se incorporan al
construir la imagen del frontend: `frontend/Dockerfile` trae una etapa vacía `portada-arte` y el
build de producción la sustituye con `--build-context portada-arte="$ART"` y
`--build-arg REQUIRE_LANDING_ART=1`, con lo que `scripts/checkLandingArt.mjs --required` hace
fallar el build si falta una sola o alguna difiere de `frontend/landing/arte.sha256`. Quien
construya LiTT por su cuenta, sin el paquete, obtiene una imagen que arranca pero con la página incompleta (sin imágenes y con dos errores de
script en la consola): no sirve para publicarse.
**Todo build del frontend que vaya a producción lleva ambas banderas**, también el de otra
sesión que despliegue otra cosa: el deploy lo rechaza si no (siguiente párrafo). Cambiar,
agregar o quitar una imagen se hace en el repositorio privado y en `frontend/landing/arte.sha256`,
en el mismo PR.

**Chequeo de las imágenes de la portada (paso 3, antes de tocar el árbol).** Con
`--network none`, `litt-deploy.sh` comprueba dentro de `litt-frontend:<SHA>` que estén todas las
imágenes de la portada, con `sha256sum -c` contra `frontend/landing/arte.sha256` **del árbol del
mismo release** (lo lee de `TREE_TGZ`, cuyo sha256 ya verificó). Si falta alguna, o no hay lista,
aborta antes de sincronizar el árbol o tocar los contenedores: la versión viva sigue igual. En el
registro aparece «imagen del frontend con las imágenes de la portada (N archivos verificados)».

**Chequeo de la imagen del frontend (paso 3, antes de tocar el árbol).** Con `--network none`,
`litt-deploy.sh` busca dentro de `litt-frontend:<SHA>` las rutas que solo sirven para desarrollo
(`node_modules/@parcel/watcher`, `micromatch` y `@opennextjs`). Si encuentra alguna, aborta
antes de sincronizar el árbol o tocar los contenedores: la versión viva sigue igual. Así se
comprueba de verdad la afirmación `notInProductionImage` de `scripts/audit-allowlist.json`. En
el registro del despliegue aparece la línea «imagen del frontend sin rutas solo de desarrollo»
cuando la comprobación pasa.

**Rollback:** la imagen anterior siempre sigue cargada en el VPS: el deploy nunca retira
imágenes antes de cargar (si falta espacio, el paso 2 aborta sin tocar nada) y la retención del
paso 6 conserva la viva + 1 anterior. Se corre el mismo procedimiento con el SHA anterior: las
imágenes se mandan por stdin, reconstruyéndolas en la máquina de build desde ese commit (o con
`docker save` desde el VPS, donde siguen cargadas), y el árbol sale de `git archive` de ese
commit. Reconstruir el frontend de un commit posterior a la página nueva necesita las imágenes de
la portada (arriba); la imagen anterior, ya cargada en el VPS, no hace falta reconstruirla.

La etiqueta de las imágenes es el SHA completo y queda en `.env` como
`LITT_SOURCE_COMMIT`; `compose.yaml` no arranca sin ella. El contexto de build
es la raíz del repositorio (los Dockerfiles copian `packages/contracts`). El
deploy NO compila en el VPS; la comparación de IDs tras `docker load` ata el
deploy a los bytes construidos y verificados. La imagen del complemento de Word
lleva el mismo SHA; su enlace **Código fuente** está en Ajustes del panel.

**Sin secretos en lo que se ofrece.** El código ofrecido es el árbol público de
GitHub en ese SHA. Los secretos viven solo en `/srv/litt/.env` (fuera de Git,
§3) y el workflow `Secret scan` ([`.github/workflows/gitleaks.yml`](../../.github/workflows/gitleaks.yml))
escanea con gitleaks todo el historial en cada PR y en cada push a `main`.
Antes de construir, comprobar que su corrida en el commit desplegado está en
verde: `gh run list --repo IvanJS17/litt --workflow gitleaks.yml --commit "$SHA"`.

## 2. Árbol del release (VPS)

`litt-deploy.sh` extrae en cada deploy el árbol del SHA desplegado. Solo la primera
vez hay que crear el directorio. El dueño es `ivan`, igual que en `/srv/contextlex-mx`:

```bash
sudo -n mkdir -p /srv/litt && sudo -n chown ivan:ivan /srv/litt
```

## 3. Secretos (`/srv/litt/.env`, 600)

```bash
cp deploy/prod/.env.example /srv/litt/.env && chmod 600 /srv/litt/.env
# POSTGRES_PASSWORD, JWT_SECRET, DOWNLOAD_SIGNING_SECRET, USER_API_KEYS_ENCRYPTION_SECRET,
# AUTH_HANDOFF_ENCRYPTION_SECRET (uno distinto para cada uno):
openssl rand -hex 32
# Llaves de Supabase:
JWT_SECRET=<el de arriba> python3 deploy/prod/supabase-jwt.py anon
JWT_SECRET=<el de arriba> python3 deploy/prod/supabase-jwt.py service_role
# R2 (litt-docs) y SMTP: ver la tabla de abajo.
```
Nunca imprimir el contenido del `.env`.

### Tiempos del proveedor (opcionales)

| Variable | Valor en compose | Uso |
|---|---|---|
| `STREAM_CHUNK_TIMEOUT_MS` | `180000` (ms; rango 5000–1800000) | Silencio máximo entre salidas (texto, razonamiento, llamada a herramienta) de un modelo antes de abortar con «stopped responding». Los comentarios SSE de OpenRouter (`: OPENROUTER PROCESSING`) y los eventos `event: ping` de Anthropic reinician este reloj y el de primera salida; una conexión sin bytes aborta igual. Sin definirla en `/srv/litt/.env` rige el valor por defecto de compose; el valor por defecto del código (60000) solo aplica fuera de compose. |

### Límites y topes opcionales

`compose.yaml` pasa al servicio que la lee cada variable de estas familias; vacías (o sin
definir en `/srv/litt/.env`) rige el valor por defecto del código, que `.env.example` anota
línea por línea: límites de solicitudes (`RATE_LIMIT_*`), servidor HTTP del backend y de
`litt-word` (`HTTP_HEADERS_TIMEOUT_MS`, `HTTP_REQUEST_TIMEOUT_MS`, `HTTP_KEEP_ALIVE_TIMEOUT_MS`,
`HTTP_MAX_CONNECTIONS`), aplicaciones conectadas (`LITT_MCP_*`), almacenamiento
(`STORAGE_QUOTA_*`) y el tope diario de corridas de Donna (`DONNA_DAILY_RUN_CAP_PER_PERSON`).
Un valor inválido en las de `HTTP_*` impide arrancar el servicio; en las demás se usa el
default y el backend lo avisa una vez en su log, salvo en `STORAGE_QUOTA_*`, `LITT_MCP_CONSENT_URL` y
`LITT_MCP_CIMD`, que usan el default sin aviso. Cambiar una exige recrear el servicio
(`up -d`). **Antes del primer despliegue con este cambio**, buscar en el `.env` del servidor
cualquiera de estos nombres (sin imprimir valores):
`grep -cE '^(RATE_LIMIT_|HTTP_|LITT_MCP_|STORAGE_QUOTA_|DONNA_)' /srv/litt/.env`; un valor que ya esté
ahí empieza a aplicarse al recrear los contenedores, y un valor inválido en una de las cuatro `HTTP_*`
impide arrancar la API y el servidor del complemento de Word. Una prueba del backend (`deploymentSettings.test.ts`) falla si el código lee una
variable de estas familias que `compose.yaml` no pasa. `TRUST_PROXY_HOPS` queda fija en `'1'`
(§Dirección del cliente) y no se ofrece al operador.

### Fuentes legales (opcional)

| Variable | Valor | Uso |
|---|---|---|
| `LITT_LEGAL_SOURCES` | `contextlex-mx=https://contextlexmx.asteroitt.com/mcp` (varias entradas, separadas por comas) | Enciende en el despliegue la fuente legal ContextLex MX. Vacía (o sin definir): ninguna fuente, ninguna tarjeta en Conectores. La dirección debe ser `https` y es la única que LiTT trata como la fuente. No lleva llave ni secreto: cada persona autoriza con su propia cuenta (OAuth del conector) y cada despacho paga su cuenta de ContextLex MX. Además, cada espacio la enciende en sus ajustes (apagada por defecto). `compose.yaml` la pasa al `backend`; cambiarla exige recrear el servicio (`up -d`). |

La migración `backend/migrations/20261203_01_litt_legal_sources_flag.sql` agrega el interruptor por
espacio (`organizations.legal_sources_enabled`, `user_profiles.legal_sources_enabled`); la aplica
`db-init` en el despliegue. No toca ningún servidor de ContextLex MX.

### Informes de errores (Sentry propio)

LiTT puede mandar sus fallas al proyecto propio de LiTT en Sentry (organización
`asteroitt`; proyectos `litt-server`, `litt-frontend`, `litt-word-addin`). **Apagado por
defecto: sin DSN no arranca nada ni se envía nada.** Qué se manda y qué nunca
(sin texto ni nombres de documentos, sin cuerpos de solicitudes, cookies ni cabeceras, sin
personas, sin grabación de pantalla): [`../../docs/observability.md`](../../docs/observability.md).

| Variable de `/srv/litt/.env` | Pasa a | Origen |
|---|---|---|
| `LITT_SENTRY_DSN_SERVER` | `backend` y `litt-whatsapp` como `SENTRY_DSN` | BWS `LITT_SENTRY_DSN_SERVER` |
| `LITT_SENTRY_DSN_FRONTEND` | `litt-web` como `SENTRY_DSN` | BWS `LITT_SENTRY_DSN_FRONTEND` |
| `LITT_SENTRY_DSN_WORD_ADDIN` | `litt-word` como `SENTRY_DSN` | BWS `LITT_SENTRY_DSN_WORD_ADDIN` |
| `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE`, `SENTRY_MAX_REPEAT_EVENTS_PER_DAY`, `SENTRY_MAX_EVENTS_PER_DAY` | `backend`, `litt-whatsapp`, `litt-web` | opcionales (vacío = `production`, 0.1, 25 y 500) |

Para encenderlo, en este orden (cada paso se puede omitir y deja esa parte apagada):

1. Pegar los tres DSN en `/srv/litt/.env` sin imprimirlos (`bws run`), y recrear
   `backend`, `litt-whatsapp`, `litt-web` y `litt-word` (`up -d`). El servidor ya reporta y la
   política de contenido de las páginas abre al navegador **solo el origen del DSN**
   (`connect-src`); sin DSN no abre ninguno.
2. Construir las imágenes del navegador con el mismo DSN (§1): `--build-arg NEXT_PUBLIC_SENTRY_DSN`
   en `frontend/Dockerfile` y `--build-arg REACT_APP_SENTRY_DSN` en `word-addin/Dockerfile`. El DSN
   de la imagen y el del contenedor deben ser del mismo proyecto; si no, la política bloquea el envío.
3. Verificar en el contenedor: la línea `[sentry] enabled for api (environment …, release <SHA>)` del
   log del backend, y `sentry issue list asteroitt/litt-server` tras provocar un error de prueba.

Los DSN se pueden hornear en la imagen y verse en el paquete del navegador: un DSN solo permite
enviar eventos, no leer; aun así no se escribe en Git ni en el chat. Los mapas de fuente (trazas
legibles en el navegador y en el complemento) **no** se suben: eso exige `SENTRY_AUTH_TOKEN` en el
build y queda para otro cambio.

### Checklist: de dónde sale cada secreto

Los valores viven en Bitwarden Secrets Manager; se pasan al VPS con `bws run`
o por un canal seguro, sin imprimirlos ni copiarlos a Git, al chat o a un
recibo. Los que no salen de Bitwarden se generan en el VPS.

| Variable | Archivo en el VPS | Origen |
|---|---|---|
| `R2_ENDPOINT_URL` | `/srv/litt/.env` | BWS `LITT_R2_ENDPOINT_URL` |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | `/srv/litt/.env` | BWS `LITT_R2_DOCS_*` (token del bucket `litt-docs`) |
| `GOTRUE_SMTP_PASS` | `/srv/litt/.env` | BWS `NO_REPLY_ASTEROITT` (buzón `no-reply@asteroitt.com`) |
| `POSTGRES_PASSWORD`, `JWT_SECRET`, `DOWNLOAD_SIGNING_SECRET`, `USER_API_KEYS_ENCRYPTION_SECRET`, `AUTH_HANDOFF_ENCRYPTION_SECRET` | `/srv/litt/.env` | `openssl rand -hex 32` en el VPS |
| `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | `/srv/litt/.env` | `supabase-jwt.py` con el `JWT_SECRET` de arriba |
| `RESTIC_REPOSITORY` | `/etc/litt-restic.env` | `s3:` + valor de `LITT_R2_ENDPOINT_URL` + `/litt-backups` |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | `/etc/litt-restic.env` | BWS `LITT_R2_BACKUPS_*` (token del bucket `litt-backups`) |
| `RESTIC_PASSWORD` | `/etc/litt-restic.env` | BWS `LITT_RESTIC_PASSWORD` |

Opcionales (apagados o vacíos por defecto): `TYPESAFE_API_KEY` es una llave **de la
plataforma** (verificación de citas; con `LITT_CITATION_CHECK=enabled`, ver
`docs/citation-support-check.md`) y las variables `GOOGLE_*` configuran los conectores
de Google (`docs/google-workspace.md`); sin cliente OAuth ninguno se puede conectar, y
sin `GOOGLE_WORKSPACE_DISABLED_PROVIDERS` Drive queda apagado.

`LITT_MCP_SERVER` (`disabled` por defecto) enciende el servidor de autorización OAuth y el
endpoint `/mcp` del backend (`docs/mcp-server.md`). Con `enabled` hace falta
`LITT_MCP_PUBLIC_URL`, el origen https del host MCP (el emisor de los tokens y la URL del
recurso son `<origen>` y `<origen>/mcp`); sin él, en producción el servidor queda apagado y el
arranque lo avisa en el log. `LITT_MCP_ALLOWED_ORIGINS` lista los orígenes de navegador que
pueden llamar a `/mcp` (vacío: ninguno; Claude, ChatGPT y Hermes llaman sin `Origin`). El
host MCP de producción es `https://mcp.litt.asteroitt.com`: registro A sin proxy de
Cloudflare hacia el VPS y el bloque `mcp.litt.asteroitt.com` de `Caddyfile.litt`, que solo deja
pasar `/mcp`, `/oauth/*` y los `.well-known` de OAuth y los reenvía al gateway `/api` de la web
(`litt:3000`), igual que el resto de la API. Para encenderlo: `LITT_MCP_SERVER=enabled` y
`LITT_MCP_PUBLIC_URL=https://mcp.litt.asteroitt.com` en `/srv/litt/.env`, y recrear el backend.
Está encendido en producción desde el 2026-11-17 (`20261117c`). Comprobación desde fuera:
`/.well-known/oauth-authorization-server` → 200; `POST /mcp` sin token → 401 con
`resource_metadata`; `/` del host MCP → 404 (por diseño: solo deja pasar las rutas de MCP y OAuth).
Las tablas MCP necesitan `GRANT ... TO service_role` en su propia migración (PR #229).

**WhatsApp** (`docs/whatsapp.md`). Apagado por defecto. La conexión no corre en el backend: es el
servicio `litt-whatsapp` (la misma imagen `litt-backend:<SHA>` con el comando
`node --enable-source-maps dist/whatsapp.js`, `mem_limit: 768m` (la conversión de fotos HEIC corre en un proceso hijo de hasta 512 MB; `docs/media.md`), solo en `default` y `egress`, sin
puertos ni `edge`). Está en el perfil `whatsapp`, así que con el perfil apagado `config --services`
no lo lista y `litt-deploy.sh` no lo espera (el script exige que todo servicio de larga vida esté
corriendo). Para encenderlo hacen falta las dos cosas en `/srv/litt/.env`: `WHATSAPP_ENABLED=true` y
`COMPOSE_PROFILES=whatsapp`; después `$C up -d backend litt-whatsapp` (el backend solo dice que el
servidor la ofrece). Con `WHATSAPP_ENABLED` distinto de `true` el proceso termina con código 0 y
`restart: on-failure` no lo reinicia. `WHATSAPP_MAX_SESSIONS` (vacío: 10) limita cuántos despachos
conecta a la vez. Memoria medida y qué falta medir: `docs/whatsapp.md` §Memoria. La sesión guardada
va cifrada con `USER_API_KEYS_ENCRYPTION_SECRET`: sin esa llave una copia de respaldo no sirve, y con
ella equivale a la cuenta. Solo se agregó un servicio; ninguna red cambió de nombre.

Los demás valores del `.env` no son secretos y ya vienen en `.env.example`:
el bucket, el host, el puerto y el usuario SMTP y el remitente.

## 4. Primer arranque

Solo en una base vacía; los deploys siguientes usan `litt-deploy.sh` (§1). Para esta
primera vez, extraer el árbol a mano (`git archive` → `tar -xzf` en `/srv/litt`) y
cargar las imágenes antes de arrancar:

```bash
cd /srv/litt
C="docker compose --env-file .env -f deploy/prod/compose.yaml"
$C up -d db auth rest gateway        # base + auth (el init de postgres tarda ~2-5 min)
$C up db-init                        # esquema completo + migraciones pendientes (one-shot)
$C up -d --remove-orphans            # backend + litt-web + litt-word
$C ps                                # db, auth, auth-edge, gateway, backend, litt-web y litt-word: healthy; rest no tiene healthcheck (solo running); db-init termina y sale
```

## 5. Caddy compartido (quirúrgico)

El bloque manda todo a `litt:3000` (servicio `litt-web`), salvo `/auth/v1/verify`, que va
a `litt-auth:8000` (`auth-edge`). Esa es la ruta del enlace del correo de
invitación. Los correos de confirmación, recuperación y cambio de correo apuntan
a `/auth/confirm` (§Decisiones y pendientes) y no usan esa ruta. `auth-edge`
responde 404 a cualquier otra ruta y a cualquier consulta que no sea
exactamente `token=…&type=invite[&redirect_to=…]`, así que la red del Caddy
compartido no alcanza el signup, el token, la API admin ni PostgREST, y GoTrue
no recibe otro tipo de enlace por aquí.

Un deploy normal no toca el Caddyfile. Para cambiar el bloque `litt` hay que seguir
`HOST-RULES.md` §1: respaldar `/srv/edge/conf/Caddyfile` y probar **todos** sus dominios
antes y después de recargar. Si cambió algún dominio ajeno, restaurar el respaldo y
recargar de nuevo; `caddy validate` no detecta que se perdió el bloque de otra app.

```bash
C=/srv/edge/conf/Caddyfile; B="$C.bak-$(date -u +%Y%m%dT%H%M%SZ)"; sudo -n cp "$C" "$B"
probe() { for d in $(grep -oE '^[a-z0-9.-]+\.[a-z]+ \{' "$B" | cut -d' ' -f1 | sort -u); do
  printf '%s %s\n' "$d" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "https://$d/")"; done; }
probe > /tmp/edge.before
# Editar SOLO entre `# BEGIN litt` y `# END litt` (contenido de deploy/prod/Caddyfile.litt).
sudo -n docker exec edge-caddy-1 caddy validate --config /etc/caddy/Caddyfile
sudo -n docker exec edge-caddy-1 caddy reload   --config /etc/caddy/Caddyfile
probe > /tmp/edge.after; diff /tmp/edge.before /tmp/edge.after   # si cambió uno ajeno: sudo -n cp "$B" "$C" y recargar
```

El bloque define un fragmento propio (`litt_solicitud`), que cada sitio importa: retira de la
solicitud las cabeceras con la dirección del cliente que nada de LiTT lee (`X-Real-IP`,
`CF-Connecting-IP`, `True-Client-IP`, `X-Client-IP`, `X-Cluster-Client-IP`, `Fastly-Client-IP`,
`Forwarded`, `Client-IP`, `X-Original-Forwarded-For`, `X-Envoy-External-Address`,
`X-Appengine-User-IP`, `X-ProxyUser-Ip`, `X-Forwarded`, `Forwarded-For`; la única dirección es la de
`X-Forwarded-For`) y acota el cuerpo de la solicitud (`request_body`, 64 MiB, por encima de los 50 MiB
del JSON autenticado del API; los documentos van directo a R2 por URL firmada y no pasan por el
Caddy). El bloque **no pone tope a las conexiones hacia los upstreams**: un tope en el bloque
(`max_conns_per_host`) hace esperar sin plazo a todas las solicitudes posteriores cuando se llena, y
basta un cliente para llenarlo. Lo que acota las conexiones es
`HTTP_MAX_CONNECTIONS` de los propios servidores (§Límites y topes opcionales), las opciones
globales del Caddy compartido y el cortafuegos del host. Tampoco hay plazos de lectura o escritura
en el bloque: cortarían una respuesta por eventos de varios minutos. Los plazos, el tamaño de
cabeceras y el límite de conexiones por cliente van en las opciones globales del Caddy compartido
y en el cortafuegos del host, que son del operador del servidor, no de este repositorio. Si cambia un nombre de
fragmento, no debe chocar con los de otras apps del Caddyfile compartido. La prueba es
`proxy-block.test.sh`. Si una CDN se pone delante del Caddy, hay que revisar este bloque:
`{client_ip}` sería la dirección de la CDN, no la del visitante, y el límite por dirección dejaría de
distinguir visitantes (hoy el registro DNS no pasa por proxy).

`/srv/edge/conf/` se monta como directorio, así que editar el archivo en sitio es seguro
(el antiguo bind de archivo suelto dejaba al Caddy leyendo una copia vieja).

**Nombres en la red compartida.** Solo `litt-web` (alias `litt`), `auth-edge` (alias
`litt-auth`) y `litt-word` (alias `litt-word`) entran a la red del ingress, `edge`, que comparten otras apps. Compose da a cada servicio
su nombre como alias en todas sus redes, así que esos servicios deben tener nombres
únicos en el host (`frontend`, `backend` y `web` ya son de otras apps) y sus llamadas
internas usan alias propios (`litt-backend`, `litt-gotrue`). Antes de agregar un
servicio a esa red, revisar `docker network inspect edge`.

## Dirección del cliente (límites por IP)

El backend limita por IP (inicio de sesión, registro, correos, MCP y el límite
general) y toma la dirección del último valor de `X-Forwarded-For` que le manda
el salto de la app (`litt-web` o `litt-word`); por eso `compose.yaml` fija
`TRUST_PROXY_HOPS: '1'`. El Caddy y una CDN no cuentan como saltos: el salto de
la app reenvía exactamente una dirección.

**Secreto del borde.** `LITT_EDGE_SECRET` es un valor aleatorio que el Caddy
compartido manda en `X-Litt-Edge` (con `X-Forwarded-For {client_ip}`, ver
`Caddyfile.litt`). `litt-web` y `litt-word` solo aceptan la dirección que
reciben si ese encabezado coincide con su propia variable; en cualquier otro caso
usan la dirección del contenedor que les habló, ignoran su `X-Forwarded-For` y
nunca reenvían `X-Litt-Edge`. Debe tener **el mismo valor en dos lugares**:
`/srv/litt/.env` (compose no arranca sin él) y el entorno del contenedor
`edge-caddy-1` (el compose de `/srv/edge`, fuera de este repositorio). Se genera
con `openssl rand -hex 32` y no se imprime ni se copia a Git.

**Orden seguro del despliegue.**

1. Poner `LITT_EDGE_SECRET` en `/srv/litt/.env` y en el entorno del Caddy
   compartido, y recrear `edge-caddy-1` para que lo lea (`caddy reload` no
   actualiza el entorno del proceso).
2. Aplicar el bloque nuevo de `Caddyfile.litt` con el procedimiento de §5. Las
   imágenes anteriores siguen funcionando igual: reciben la dirección única y
   copian `X-Litt-Edge` al backend por la red interna, que no lo registra. Por
   eso conviene no dejar pasar tiempo entre este paso y el siguiente.
3. Desplegar las imágenes nuevas (§1), que ya leen el secreto. Ese `up -d`
   recrea `auth-edge` (cambia su entorno y su plantilla); cualquier cambio
   posterior solo a `auth-edge.conf` exige recrearlo a mano para que lo lea:
   `$C up -d --force-recreate auth-edge`.

El bloque del Caddy y `auth-edge` dependen de la misma cadena: el orden de los
pasos 1 a 3 sirve también para `/auth/v1/verify`, y aquí no es opcional. Si el
Caddy no manda el secreto cuando `auth-edge` ya lo exige, todos los visitantes
comparten un solo cupo (el de la dirección del Caddy): unas pocas solicitudes
de cualquiera bastan para que las invitaciones de los demás respondan 429
mientras dure ese estado. Se nota en el log de `auth-edge`
(`$C logs auth-edge | grep 'limiting requests'` muestra la dirección del Caddy
en vez de la de un visitante); se corrige completando los pasos 1 y 2.

**Límite en `/auth/v1/verify` (`auth-edge`).** `auth-edge` también recibe
`LITT_EDGE_SECRET` (compose no arranca sin él) y usa la misma regla: con
`X-Litt-Edge` igual al secreto toma la dirección de `X-Forwarded-For` que manda
el Caddy; en cualquier otro caso usa la dirección TCP de quien llama y ignora su
`X-Forwarded-For` (un contenedor vecino de la red `edge` que le hable directo
queda limitado por su propia dirección). A GoTrue nunca le llega `X-Litt-Edge`;
su `X-Forwarded-For` es esa dirección. Si la variable queda vacía nadie es de
confianza; si no está definida, nginx no arranca (compose ya lo impide). El
límite es de 10 solicitudes por minuto por dirección, con una ráfaga de 10 más;
el resto recibe 429. Una persona que abre su invitación hace una solicitud (un
escáner de correo o un reintento suman pocas); una oficina entera detrás de una
sola dirección tendría que abrir más de 20 invitaciones en el mismo minuto para
notarlo. El límite acota el volumen por visitante; no es la única protección de
los enlaces. Los valores están en `auth-edge.conf` (`rate=10r/m`, `burst=10`).
Un 429 no gasta la invitación: el mismo enlace funciona al reintentar. Si GoTrue
no pudiera descargar las plantillas de LiTT usaría las suyas, cuyos enlaces de
confirmación, recuperación y cambio de correo apuntan a esta ruta y aquí reciben
404; hay que restablecer las plantillas (`$C restart auth`) y pedir el correo de
nuevo.

**Falla por secreto ausente o distinto** (en `.env` o en el Caddy): los saltos
tratan al Caddy como no confiable y el backend ve la dirección del salto, no la
del visitante. Todos los visitantes comparten un solo cupo de límite por IP:
falla del lado seguro, pero molesta (llegan 429 a todos). Se corrige igualando el
valor.

**Comprobación posterior (solo lectura).** Sin imprimir el secreto:
`docker exec edge-caddy-1 sh -c 'test -n "$LITT_EDGE_SECRET" && echo definido'`;
`docker exec litt-litt-web-1 sh -c 'test -n "$LITT_EDGE_SECRET" && echo definido'`
(y `litt-litt-word-1`); comparar `sha256sum` de los tres valores (cada contenedor
con `printf %s "$LITT_EDGE_SECRET" | sha256sum`), que deben ser iguales;
`caddy validate`; y desde dos redes distintas, `curl -s -o /dev/null -w '%{http_code}\n'
https://litt.asteroitt.com/api/health` debe responder 200 sin 429 para ninguna.
La comparación de `sha256sum` es la que detecta un valor distinto antes de que
alguien reciba un 429.

El Caddy en nivel de log `debug` escribe los encabezados que manda, incluido
`X-Litt-Edge`: no activarlo en producción, o rotar el secreto después.

**Rotación.** Generar un valor nuevo; ponerlo en `/srv/litt/.env` y en el entorno
del Caddy; recrear `litt-web` y `litt-word` (`$C up -d litt-web litt-word`) y
`edge-caddy-1` en la misma ventana. Entre ambos pasos hay una ventana corta en la
que se aplica la falla descrita arriba. No hay periodo de convivencia de dos
valores.

**El día que se encienda Cloudflare** hacen falta dos cambios más, ambos en el
servidor y fuera de este repositorio:

1. En las opciones globales del Caddy compartido, **antes** de activar el
   proxy de Cloudflare:

   ```
   {
       servers {
           trusted_proxies static <rangos de Cloudflare>
           client_ip_headers CF-Connecting-IP
       }
   }
   ```

   Con eso `{client_ip}` es el visitante real; sin ello sería la dirección de
   Cloudflare. El bloque es global: aplica a todos los sitios de ese Caddy, no
   solo a los de LiTT.
2. **Después** de activar el proxy, cerrar 80/443 a todo lo que no sea
   Cloudflare (firewall del host), para que el tráfico público entre solo por
   Cloudflare.

El orden acordado es desplegar primero esta cadena y después encender
Cloudflare. Queda aparte, sin hacer aquí, mover `litt-web`, `litt-word` y
`auth-edge` a una red de ingreso solo de LiTT (hoy comparten `edge` con otras apps).

## Cabeceras de seguridad de las páginas

Las páginas de la web y del complemento de Word (no el Caddy) envían estas
cabeceras; el código las define, así que un deploy normal no toca el Caddyfile:

| Cabecera | Valor |
|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (sin `preload`) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | cámara, micrófono, geolocalización, pagos y USB desactivados |
| `X-Frame-Options` | `DENY` en la web (el complemento de Word no la envía: Word lo enmarca) |
| `Content-Security-Policy` | web: `frontend/src/proxy.ts` (un nonce por petición) y `frontend/src/app/lib/securityHeaders.ts`; complemento: `word-addin/server.mjs` |

En `/api/*` de la web, estas cabeceras reemplazan a las del backend con el mismo
nombre (HSTS, marco), salvo `Referrer-Policy`, que ahí conserva el valor del
backend (`no-referrer`); en el proxy del complemento prevalecen las del
backend. El Caddy no
agrega ninguna de estas cabeceras: no repetirlas en `Caddyfile.litt`, porque una
copia con otro valor se sumaría a la del código (dos `Content-Security-Policy`
se aplican las dos).

La política de la web solo nombra hosts de terceros para el selector de
archivos de Google Drive; el visor de PDF carga sus fuentes, decodificadores de imagen, mapas de caracteres y perfil de color del propio origen
(`/pdfjs/standard_fonts/`, `/pdfjs/wasm/`, `/pdfjs/cmaps/` y `/pdfjs/iccs/`, que `npm run build` copia desde `pdfjs-dist`).

**Variables** (las leen `litt-web` y `litt-word`; `compose.yaml` ya las pasa):

- `R2_ENDPOINT_URL`: de ahí sale el origen del almacén al que el navegador
  sube y baja archivos con URL firmadas (`connect-src` e `img-src`). Este
  `compose.yaml` no pasa `R2_PUBLIC_ENDPOINT_URL` a ningún servicio; el código
  la prefiere cuando existe (como el backend), y así la usa el entorno local.
  Si el valor no coincide con el que firma el backend, las subidas de archivos
  fallan en el navegador.
- `LITT_CSP_REPORT_ONLY` (vacío por defecto = la política **se aplica**).
  Con `true` o `1` la política se envía como `Content-Security-Policy-Report-Only`:
  el navegador solo anota las violaciones en su consola y no bloquea nada.
  Es el retroceso sin cambio de código si una pantalla se rompe tras un deploy:
  poner `LITT_CSP_REPORT_ONLY=true` en `/srv/litt/.env` y recrear los
  contenedores (`$C up -d litt-web litt-word`). `X-Frame-Options` y el resto de
  las cabeceras siguen aplicándose. No hay endpoint de reportes.

Comprobación tras un deploy (`/connect/authorize` y `/login` deben traer
`frame-ancestors 'none'` y `X-Frame-Options: DENY`; el panel de Word, un
`frame-ancestors` con los orígenes de Office y ningún `X-Frame-Options`):

```bash
curl -sI https://litt.asteroitt.com/login | grep -i 'content-security\|x-frame\|strict-transport'
curl -sI https://word.litt.asteroitt.com/taskpane.html | grep -i 'content-security\|x-frame\|strict-transport'
```

Los orígenes de Microsoft que pueden enmarcar el panel
(`OFFICE_FRAME_ANCESTORS` en `word-addin/server.mjs`) no salen de una lista
oficial: Microsoft no publica una para las páginas que enmarcan un complemento.
Abrir el panel en Word en la web (desde OneDrive y desde SharePoint) y en Word de
escritorio antes de dar el deploy por bueno; si la consola del navegador reporta
un origen que falta, agregarlo a esa lista.

## Los lectores de archivos (usuarios, capacidades y límites del contenedor `backend`)

El contenedor `backend` no corre como root. La imagen crea dos usuarios sin shell
de inicio de sesión:

| Usuario | uid | Para qué | Posee |
|---|---|---|---|
| `litt-api` | 10001 | la API, sus hilos de trabajo y los trabajos; también abre contenido de documentos en unas pocas operaciones dentro del propio proceso (ver «Otros límites conocidos») | su `HOME` (`/home/litt-api`, modo 0700) |
| `litt-reader` | 48217 | los procesos que leen las subidas para extraer texto, las convierten con LibreOffice y leen los archivos enlazados de Drive: el lector (`src/lib/extraction/isolated.ts`), LibreOffice en cualquiera de sus rutas (el lector lo inicia, y la conversión a PDF de las subidas la hace un ayudante `convertChild.js`) y el proceso de lectura de Drive (inactivo en producción) | nada, salvo su directorio temporal (`/tmp/mike-extraction-*`, `/tmp/litt-convert-*`, modo 0700) |

El contenedor arranca como root solo para que el entrypoint (`/usr/local/bin/litt-entrypoint`)
pase a `litt-api`. A partir de ahí, los lectores se inician como `litt-reader` con
`setpriv`, después de `prlimit` (los topes de memoria siguen aplicando). Un lector no
tiene capacidades, no puede obtenerlas (`no_new_privs`), no tiene grupos adicionales y,
al ser otro usuario, no puede leer el entorno ni los archivos de la API ni el entorno de
PID 1. Todo proceso hijo de la API se inicia por un único lanzador
(`launchChild` en `src/lib/extraction/readerUser.ts`; `childProcessGuard.test.ts` exige que
cada archivo que inicia procesos lo use): los que abren contenido de personas corren como
`litt-reader` (la lectura de subidas para extraer texto, la conversión con LibreOffice y la lectura de archivos de Drive); cualquier otro hijo se inicia sin capacidades (heredables ni ambientales)
y sin poder obtenerlas. La API no puede enviar señales a un proceso de otro usuario, así que un lector
se termina de dos maneras, y ninguna depende de que el lector coopere:

- **El segador (`src/lib/extraction/reaper.ts`).** Cada lector se inicia en su propio grupo de
  procesos y la API guarda el identificador del grupo. Para terminarlo (al vencer el plazo del
  trabajo, al retirar o parar el lector, al abortar un trabajo y al apagarse la API) inicia un
  proceso pequeño de confianza, sin contenido externo, con solo dos argumentos (el grupo y el
  uid de `litt-reader`) y un entorno vacío, que conserva las capacidades de la API y toma el
  uid del lector **solo como uid efectivo** (`seteuid`): el real y el guardado siguen siendo
  los de `litt-api`. Con eso puede enviar `SIGKILL` al grupo (que alcanza a un proceso
  detenido con `SIGSTOP`), y un lector no puede enviarle señales, trazarlo ni leer su entorno ni
  su memoria. Lo que puede señalar lo decide el núcleo, no una comprobación del ayudante: como
  su uid real sigue siendo el de `litt-api`, el núcleo le permite señalar también procesos de
  `litt-api`; el código solo rechaza un grupo menor o igual a 1, el suyo y el de su padre, y no
  comprueba a quién pertenece el grupo. Por eso solo se le da el grupo que la API creó para un
  lector. Es el único modo del lanzador que conserva las capacidades de la API
  (`childProcessGuard.test.ts`). El trabajo **no espera** al lector: al vencer el plazo
  termina con el mismo error de siempre (`parser deadline exceeded`, `conversion.timeout`, el
  rechazo del lector de Drive) tras, como mucho, `REAPER_WAIT_MS` (2 s) y libera su lugar
  haya o no cierre del proceso. El directorio temporal del lector tampoco hace esperar a un
  trabajo: crearlo (como `litt-reader`) tiene un tope de 5 s (`READER_SCRATCH_CREATE_MS`) y, si
  falla o vence, el trabajo falla de inmediato; borrarlo (tope de 10 s,
  `READER_SCRATCH_REMOVE_MS`) ocurre **después** de que el trabajo terminó y liberó su lugar,
  se avisa una sola vez en el registro (`[extraction]`) si falla y no se reintenta (lo que
  quede lo borra la limpieza del arranque). Por tanto, **lo más que un trabajo retiene su
  lugar es su plazo + 2 s (espera del segador) + 5 s (crear el directorio)**, haga lo que haga
  el lector.
- **La tubería** (la entrada estándar del lector, o un descriptor propio del ayudante de
  conversión): el proceso, con un hilo propio, termina su grupo de procesos, LibreOffice
  incluido. Se mantiene porque es lo que termina al grupo cuando la API misma muere.

LibreOffice, además, arranca con un perfil propio de cada conversión (`registrymodifications.xcu`,
en `src/lib/convert.ts`): no carga imágenes, objetos ni secciones enlazados de un documento, no
actualiza vínculos, no ejecuta macros y manda HTTP(S) a un proxy en el puerto 9 del propio
contenedor, donde no hay nada, así que el convertidor no sale a la red. El importador se elige
por los bytes del archivo (Word, PowerPoint o RTF, de cualquier generación), nunca por su
nombre; un archivo de otro formato no se entrega a LibreOffice y la conversión falla como
`conversion_failed`. No hay jaula `chroot`: exigiría que el contenedor corriera como root con
`CAP_SYS_CHROOT`, y LibreOffice ya corre como `litt-reader`, sin capacidades.

Cada proceso de `litt-reader` se inicia con un tope de procesos del usuario
(`prlimit --nproc`, 256 por defecto; `EXTRACTION_READER_PROCESS_LIMIT`, 0 lo quita): el tope
cuenta procesos e hilos de todos los lectores juntos, y su razón es que un lector que se
bifurque sin freno agote su propia cuota y no el `pids_limit` del contenedor, que la API
necesita para seguir iniciando procesos (incluido el segador, que se inicia sin tope porque
cuenta contra el usuario de la API). El pico medido de `litt-reader` con el analizador, dos
conversiones y dos lecturas de Drive a la vez fue de 56 procesos e hilos (laboratorio con LibreOffice real; una subida de seis archivos contra la pila local completa, 40 muestreados), unas cuatro veces menos que el tope (laboratorio, no producción;
sin espacio de nombres de usuario, el kernel cuenta por uid del anfitrión, como se explica
abajo).

**El tope se comparte con todo proceso de ese uid en el anfitrión.** El kernel cuenta los
procesos de un usuario por número de uid en todo el anfitrión (el contenedor no tiene espacio
de nombres de usuario), no por contenedor. Por eso la imagen da a `litt-reader` el uid y gid
**48217**, un número que otras imágenes difícilmente usan (10001 y 10002 son comunes). Aun
así, cualquier otro proceso o contenedor del anfitrión que corra con uid 48217 gasta la
cuota de los lectores, y dos pilas de esta imagen en el mismo anfitrión **comparten** una
sola cuota: `EXTRACTION_READER_PROCESS_LIMIT` es por lanzamiento, la cuenta es por anfitrión.
Si la cuota se agota desde fuera, los lectores arrancan pero no pueden crear sus hilos: las
subidas esperan hasta su plazo y fallan (con errores como `document_too_large` por plazo o
memoria, o `conversion_timeout`); la API sigue arriba. Comprobación **en el anfitrión**, antes
del primer despliegue y cuando las subidas agoten su plazo sin causa visible (cuenta los
procesos e hilos con ese uid, de todos los contenedores; en reposo debe dar 0 o un número
pequeño, muy por debajo de 256):

```bash
ps -eLo uid= | awk '$1 == 48217' | wc -l      # tareas (procesos e hilos) del uid 48217 en todo el anfitrión
ps -eo uid=,pid=,args= | awk '$1 == 48217'    # quién las tiene (en reposo, ninguna)
```

Si da un número alto con la pila en reposo, algo ajeno usa ese uid: cámbialo de uno de los
dos lados (en esta imagen, el uid de `litt-reader` en `backend/Dockerfile`; nada más lo nombra:
el lanzador y el segador lo leen por nombre de `/etc/passwd` en cada arranque).

Al arrancar, antes de aceptar trabajo, la API borra como `litt-reader` lo que ese usuario
posee directamente bajo el directorio temporal (solo entradas suyas, sin seguir enlaces, con
plazo de 20 s; un fallo se avisa una vez y no impide el arranque): son los directorios de
trabajos que una parada o un reinicio interrumpieron, con copias de archivos subidos. No lo
hace si el usuario lector es el mismo de la API. El proceso de trabajo que se inicia por
separado (`src/worker.ts`, con `WORKERS_MODE=none` en la API; el `compose.yaml` de producción
no lo usa) hace la misma comprobación de arranque que la API (en producción se niega a
arrancar en los mismos casos y con el mismo mensaje) y la misma limpieza. Un proceso de
trabajo iniciado aparte **no debe compartir el directorio temporal ni el usuario lector con una
API en marcha**: cada uno borra al arrancar lo que el usuario lector tenga bajo el directorio
temporal, y compartirlos borraría el trabajo en curso del otro.

Límites conocidos: todos los lectores comparten un solo usuario, así que un lector que
ejecute código ajeno puede enviar señales a otros lectores y leer su directorio temporal
mientras viva; un proceso que se sale del grupo (`setsid`) no lo alcanza la muerte del grupo
y vive hasta que se reinicia o se recrea el contenedor (en `main` ese proceso habría sido root); los
lectores comparten la red del contenedor; lo que un lector devuelve (el PDF) no tiene tope de
tamaño, como en `main`; y un proceso hijo iniciado fuera del lanzador heredaría las dos
capacidades de la API, que el proceso de la API ya tiene.

Otros límites conocidos:

- **Estas operaciones leen contenido de documentos dentro del proceso de la API**, como
  `litt-api` (ya no root) y no como `litt-reader`: aplicar o rechazar un cambio con control de
  cambios en un `.docx`, las ediciones de documentos del asistente y su publicación, y la
  importación de un playbook desde un `.pdf` o `.docx`. Mover ese código a un lector no forma
  parte de esta entrega.
- Un directorio temporal cuya creación termina justo después de su tope puede quedar, vacío,
  hasta el siguiente arranque.
- El número de borrados que corren a la vez solo lo acota la rapidez con que terminan los
  trabajos, cada uno durante 10 s como máximo; lo que un borrado no pudo eliminar queda
  (legible solo por el usuario lector) hasta el siguiente arranque.

Qué puede hacer un proceso de `litt-reader` que sobrevive (por ejemplo, uno que salió de su
grupo con `setsid`): vive hasta que el contenedor se **reinicia o se recrea** (un
`docker compose restart backend` basta: los procesos mueren con el espacio de PIDs del
contenedor). Mientras vive puede hacer fallar la lectura de **todas** las subidas siguientes
(cada una termina igualmente en su tope y libera su lugar, pero falla), retener toda la cuota
de procesos del usuario lector, y leer o cambiar el directorio temporal de otros trabajos.
No hay mecanismo propio que lo termine en esta entrega. Lo que ve el operador: subidas que
fallan por plazo (`conversion_timeout`, `parser deadline exceeded`, errores al crear el
directorio temporal) y procesos de `litt-reader` presentes **sin que haya una subida en curso**;
para listarlos dentro del contenedor:

```bash
$C exec -T backend sh -c 'for d in /proc/[0-9]*; do u=$(awk "/^Uid:/{print \$2}" $d/status 2>/dev/null); [ "$u" = 48217 ] && echo "$d $(tr "\0" " " < $d/cmdline | cut -c1-110)"; done'
```

Si aparece alguno en reposo (o la cuota del anfitrión de arriba no explica los fallos), el
operador reinicia el backend: `$C restart backend`.

Ajustes de `backend` en `compose.yaml` y por qué:

| Ajuste | Motivo |
|---|---|
| `init: true` | PID 1 es un init (tini) que recoge procesos hijos terminados |
| `cap_drop: [ALL]`, `cap_add: [SETUID, SETGID, KILL]` | Tres capacidades en el contenedor; cada una la tiene un solo actor. `SETUID` y `SETGID`: la API las conserva (efectivas, permitidas y ambientales), y ninguna otra, para iniciar a los lectores como otro usuario. `KILL`: solo el init (PID 1, root), para pasar la señal de `docker stop` a la API, que es otro usuario. La API no tiene `KILL` (su CapEff y CapAmb son `c0`) y no puede obtenerla: con `no-new-privileges`, ni siquiera cambiar a uid 0 con `SETUID` y ejecutar otro programa se la da (queda en el conjunto limitante, no en el permitido). Los lectores no conservan ninguna |
| `security_opt: [no-new-privileges:true]` | Ningún proceso del contenedor obtiene privilegios por un binario setuid o con capacidades de archivo |
| `pids_limit: 512` | Cuenta procesos e hilos del contenedor completo; los lectores tienen además su propio tope por usuario (arriba), muy por debajo de este. Una subida de seis archivos de todos los tipos contra la pila local completa midió un máximo de 77 (en reposo, 28 a 48), con la API, tres hilos de trabajo, lectores y LibreOffice; no es una medida de producción; el límite deja un margen amplio y frena una bifurcación descontrolada. Súbelo solo si `docker stats` o los registros muestran `Resource temporarily unavailable` bajo carga real |

Los hilos de trabajo (`worker_threads`) comparten el proceso de la API: corren como
`litt-api` con las mismas dos capacidades y el mismo entorno, y no abren contenido de
personas por sí mismos para extraer texto, convertir ni leer archivos de Drive (eso lo hace un
proceso `litt-reader`); sí lo abren las operaciones de «Otros límites conocidos». Lo que un lector
comprometido alcanza: los archivos que `litt-reader` posee (solo su directorio temporal),
los world-readable de la imagen, `/tmp` compartido (modo 1777) y la red del contenedor
(los lectores no la necesitan; quitarla exige un espacio de nombres de red propio por
proceso, que pide `CAP_SYS_ADMIN` o un contenedor aparte: no entra en esta entrega).
La lectura de un archivo de Drive le da al proceso lector el archivo descargado ya abierto
(un descriptor más; el archivo es de la API, modo 0600): el lector lo lee desde ahí, y la API
no lee ni guarda en memoria nada en proporción al archivo.

`docker stop`: la imagen arranca la API directamente (`node dist/index.js`, no `npm start`) y
`KILL` en el init permite que la señal le llegue: la API ejecuta su propio cierre (en el
registro `Shutting down gracefully (SIGTERM)` y `Shutdown complete`; código de salida 0). Sin
`KILL`, el init no puede enviar la señal a otro usuario y falla (`[FATAL tini (1)] Unexpected
error when forwarding signal`, código 1). Con `npm start`, que corre la API tras un `sh -c`
que termina con la señal sin pasarla, el cierre de la API no se ejecuta en ningún caso.

El backend se niega a arrancar en producción (`NODE_ENV=production`, Linux) si los lectores
no pueden correr como `litt-reader`: falta `EXTRACTION_READER_USER` (la imagen lo trae puesto),
falta `setpriv`, el contenedor no tiene `SETUID` y `SETGID`, o la comprobación, que pregunta
al propio proceso cambiado (con los argumentos de un lector, una vez por arranque) su usuario
y grupo numéricos y sus grupos suplementarios, recibe usuario o grupo 0, el mismo usuario o
grupo con el que corre el proceso, algún grupo suplementario o una respuesta ilegible (los
lectores correrían como root o como la API sin aviso).
El proceso de trabajo independiente hace la misma comprobación. En producción
(`NODE_ENV=production`) `EXTRACTION_ISOLATION=off` **no es válido**: el API y el proceso de
trabajo se niegan a arrancar (línea de error `EXTRACTION_ISOLATION=off is not allowed in
production` y salida distinta de cero), porque el análisis de archivos subidos correría dentro
del proceso y sin límites. Ni `compose.yaml` ni el `.env` de producción lo ponen; quítalo si lo
tienes. Solo desarrollo y pruebas pueden apagarlo. En desarrollo, y donde no hay un
segundo usuario (macOS, CI), el lector corre como el usuario de la API y el arranque avisa
con una línea `[extraction]`.

Si el contenedor no tiene `SETUID` y `SETGID` (por ejemplo `cap_drop: [ALL]` sin `cap_add`), el
entrypoint lo dice en una línea (`litt-entrypoint: cannot start: the container needs the SETUID and SETGID
capabilities …`) y termina con código 1, en vez del mensaje de `setpriv`.

Qué comprobar después de un despliegue (sin imprimir el `.env`):

```bash
C="docker compose --env-file /srv/litt/.env -f /srv/litt/compose.yaml"
# `docker exec` entra como root con otras capacidades: se leen PID 1 y el proceso de la API en /proc
$C exec -T backend sh -c 'for d in /proc/1 $(for p in /proc/[0-9]*; do tr "\0" " " <$p/cmdline | grep -q "^node .*dist/index.js" && echo $p; done); do echo "$d $(tr "\0" " " <$d/cmdline | cut -c1-60)"; grep -E "^(Uid|CapEff|CapAmb|NoNewPrivs):" $d/status | tr "\n" " "; echo; done'
# PID 1: docker-init, uid 0, CapEff 00000000000000e0 (SETUID, SETGID y KILL), NoNewPrivs 1
# API: node ... dist/index.js, uid 10001, CapEff y CapAmb 00000000000000c0 (solo SETUID y SETGID), NoNewPrivs 1
docker inspect "$($C ps -q backend)" --format '{{.HostConfig.Init}} {{json .HostConfig.CapDrop}} {{json .HostConfig.CapAdd}} {{json .HostConfig.SecurityOpt}} {{.HostConfig.PidsLimit}}'
$C logs backend 2>&1 | grep '\[extraction\]'     # sin salida: no hay aviso de lectores como la API
# Tras un reinicio en mitad de un trabajo, el registro dice cuántas entradas de scratch borró: [extraction] removed N leftover reader scratch entries
```

Y que la parada sea ordenada (en una ventana sin tráfico; el contenedor se reinicia solo con `restart: unless-stopped` al volver a levantarlo con `up -d`):

```bash
$C stop backend; docker inspect --format '{{.State.ExitCode}}' "$($C ps -aq backend)"   # 0
$C logs --tail 3 backend 2>&1       # ... Shutting down gracefully (SIGTERM) / Shutdown complete; sin "[FATAL tini"
$C up -d backend
```

Sube un `.pdf`, un `.docx`, un `.xlsx`, un `.doc`, un `.pptx` y un `.ppt` de prueba y comprueba que se
leen y que los de Word y presentaciones se convierten a PDF. Mientras se convierte o se lee uno,
el proceso es de otro usuario (la imagen no trae `ps`; se lee `/proc`):

```bash
$C exec -T backend sh -c 'for d in /proc/[0-9]*; do u=$(awk "/^Uid:/{print \$2}" $d/status 2>/dev/null); [ "$u" = 48217 ] && echo "$u $(tr "\0" " " < $d/cmdline | cut -c1-110)"; done'
# 48217 ... node ... /app/dist/lib/extraction/process.js  |  node /app/dist/lib/convertChild.js ...  |  soffice.bin ...
# Al terminar la carga, sin salida: no queda ningún proceso de litt-reader
```

## 6. DNS

Registro `A litt` → `78.47.184.224` en Cloudflare (igual que `contextlexmx`).
Verificar propagación con DoH (`cloudflare-dns.com/dns-query`); el certificado
ACME lo emite Caddy solo cuando el DNS resuelve.

## 7. Respaldo (restic en Cloudflare R2)

1. Destino: el bucket R2 `litt-backups`, que ya existe, con su propio token S3
   limitado a ese bucket. No se usa el token de `litt-docs`. Hetzner Object
   Storage queda como destino futuro posible, cambiando solo `RESTIC_REPOSITORY`
   y su token.
   **Custodia:** `RESTIC_PASSWORD` vive en Bitwarden (`LITT_RESTIC_PASSWORD`)
   además de en el VPS; sin ella el respaldo no se puede restaurar.
2. En el VPS, crear `/etc/litt-restic.env` (600 root:root) a partir de
   `deploy/prod/litt-restic.env.example`, con los valores de la checklist de
   §3 y sin imprimirlos:
   `RESTIC_REPOSITORY=s3:https://<account-id>.r2.cloudflarestorage.com/litt-backups`,
   `RESTIC_PASSWORD`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` y
   `AWS_DEFAULT_REGION=auto`. La primera vez, `restic init` con ese entorno
   cargado.
3. `install -m 700 -o root -g root deploy/prod/litt-backup.sh /usr/local/sbin/litt-backup.sh`
   + `sha256sum` comparado en ambos lados.
   El script crea `backups/` en modo 700 y deja `db.dump` en modo 600 (solo la
   cuenta que corre el respaldo lo lee); el dump se escribe a un archivo nuevo y
   reemplaza al anterior solo si `pg_dump` terminó bien. Quien instaló una copia
   anterior del script la instala de nuevo con el mismo `install -m 700 ...`.
   `LITT_APP_DIR` y `LITT_RESTIC_ENV` (por omisión `/srv/litt` y
   `/etc/litt-restic.env`) existen solo para `litt-backup.test.sh`.
4. Cron (root, sin pisar): `45 3 * * * /usr/local/sbin/litt-backup.sh >> /var/log/litt-backup.log 2>&1`
5. Correrlo una vez y **probar la restauración con profundidad**:
   `restic restore latest --target /tmp/litt-restore` →
   `pg_restore --list /tmp/litt-restore/srv/litt/backups/db.dump` (dump legible) →
   carga en una base temporal aislada (`createdb` + `pg_restore` + conteos
   mínimos dentro del contenedor `db`) → borrar la base temporal.
   El script verifica los secretos fail-closed (regulares, modo 600, dueño
   confiable) e integridad (`restic check` diario; `--read-data-subset=10%` el
   día 01).
6. **Retención: 30 respaldos diarios** (`restic forget --keep-daily 30
   --prune`), sin semanales ni mensuales (decisión del dueño, 2026-10-24). Es
   lo que hace verdadero el recibo de borrado de cuenta: los respaldos nunca se
   editan, y la última copia que contiene una cuenta borrada se elimina 30 días
   después del borrado. `keep-daily` cuenta días *con* respaldo: si el cron
   deja de correr, las copias viejas sobreviven esos días de más, así que una
   falla del respaldo se atiende el mismo día.

## 8. Verificación final (con Iván en el navegador)

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://litt.asteroitt.com          # 200 (login)
curl -s https://litt.asteroitt.com/api/health                     # {"ok":true,"commit":"<SHA>"}
curl -s https://word.litt.asteroitt.com/api/health                # el mismo, por el complemento de Word (§9)
```
`/api/health` debe mostrar el `LITT_SOURCE_COMMIT` desplegado.

El enlace **Código fuente** no se comprueba con `curl`: `/login` se entrega
como una página que el navegador arma al cargar, así que el HTML que devuelve
`curl` no contiene el enlace. Se comprueba en el navegador:

1. Abrir `https://litt.asteroitt.com/login`.
2. Al pie, el enlace **Código fuente** debe abrir
   `https://github.com/IvanJS17/litt/tree/<SHA>` con el mismo
   `LITT_SOURCE_COMMIT`, y GitHub debe mostrar ese commit (no un 404).
3. Repetir en Ajustes → Acerca de y en el add-in de Word (Ajustes).
Luego: abrir en el navegador y crear la cuenta del owner. Debe llegar el
correo de confirmación de `LiTT <no-reply@asteroitt.com>`, con un enlace a
`https://litt.asteroitt.com/auth/confirm…` que, al abrirlo, regresa a la app
con la cuenta confirmada. Si no llega, revisar `$C logs auth` (sin imprimir el
`.env`). Después, dar de alta la llave de IA (Ajustes) y subir un documento de
prueba. Comprobar también «Olvidé mi contraseña» con la misma cuenta.

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://litt.asteroitt.com/auth/v1/signup   # 404 (auth-edge solo expone /verify)
curl -s -o /dev/null -w '%{http_code}\n' 'https://litt.asteroitt.com/auth/v1/verify?token=x&type=recovery'   # 404 (solo type=invite)
```

### Publicar el release de producción

Solo después de una verificación final correcta (arriba), publica un release de
GitHub. Cada despliegue a producción tiene su release, con la etiqueta
`prod-YYYYMMDDx`, donde `x` es una letra que distingue despliegues del mismo día.
Usa el `RELEASE_SHA` que quedó fijado en el VPS (el mismo que reporta `/api/health`):

```bash
SHA=<RELEASE_SHA desplegado>
gh release create prod-YYYYMMDDx --repo IvanJS17/litt --target "$SHA" \
  --title "prod-YYYYMMDDx" --notes "Despliegue de producción. Commit: $SHA"
```

Antes, revisa `gh release list --repo IvanJS17/litt` para no reutilizar una
etiqueta. El release no sustituye a la verificación: no lo publiques si el
despliegue falló o si `/api/health` no reporta ese SHA.

## 9. Complemento de Word (`word.litt.asteroitt.com`)

Decisión de Iván (7-nov-2026): el complemento se publica en
`https://word.litt.asteroitt.com` con un manifiesto propio de LiTT, y el
administrador de Microsoft 365 de cada despacho lo instala para todos desde
«Aplicaciones integradas» (implementación centralizada) siguiendo
[`word-addin-install.md`](word-addin-install.md). AppSource queda para después.

**Servicio.** `litt-word` (imagen `litt-word:<SHA>`, puerto interno 3200) sirve el
panel, `manifest.xml` y los iconos, y reenvía `/api/*` a `http://litt-backend:3001`
(`WORD_ADDIN_BACKEND_ORIGIN`). Así la API queda en el mismo origen que el panel y la
cookie de sesión es de primera parte en Word de escritorio y en la web. Solo los
archivos con hash de contenido se guardan en caché como inmutables; `manifest.xml`,
el HTML y los iconos van con `no-cache`.

**Manifiesto.** `word-addin/manifest.xml` es la fuente; el build
(`scripts/build-manifest.js`) cambia `https://localhost:3200` por
`WORD_ADDIN_PUBLIC_URL` y deja el resultado en `dist/manifest.xml`, que es lo que se
publica en `https://word.litt.asteroitt.com/manifest.xml`. El `<Id>` de LiTT es
`462ba401-01f2-4b55-ad88-f4722c3a29fa` y **no cambia nunca**: Microsoft 365 identifica
el complemento por él, y uno nuevo obligaría a cada despacho a quitarlo e instalarlo
de nuevo. Cada cambio del manifiesto sube `<Version>`.

**Variables** (`/srv/litt/.env`, §3; nunca en el repo):

| Variable | Valor | Uso |
|---|---|---|
| `WORD_ADDIN_URL` | `https://word.litt.asteroitt.com` | El backend acepta ese origen, usa cookies particionadas para Word en la web y habilita el traspaso de sesión. También forma la segunda entrada de `GOTRUE_URI_ALLOW_LIST`. `compose.yaml` y `litt-deploy.sh` no arrancan sin ella. |
| `AUTH_HANDOFF_ENCRYPTION_SECRET` | `openssl rand -hex 32` en el VPS | Cifra los boletos del traspaso de sesión. El backend no arranca si falta o tiene menos de 32 caracteres con `WORD_ADDIN_URL` puesto. |

La URL de regreso del inicio de sesión con un proveedor externo dentro de Word es
`https://word.litt.asteroitt.com/oauth-dialog.html`. En GoTrue va en
`GOTRUE_URI_ALLOW_LIST` (lista separada por comas; GoTrue v2.189.0 la lee como
`URIAllowList []string`), y `compose.yaml` ya la arma como
`${PUBLIC_URL},${WORD_ADDIN_URL}/oauth-dialog.html`. Hoy no hay proveedores externos
activos (`GOTRUE_EXTERNAL_GOOGLE_ENABLED=false`); la entrada deja listo el día en que
se active uno. La tabla del traspaso (`20260825_01_auth_handoff_tickets.sql`) ya está
en el esquema y en las migraciones que aplica `db-init`.

**DNS.** `A word.litt` → `78.47.184.224`, la misma IP que `litt`, **sin proxy de
Cloudflare (nube gris)**: el certificado universal de Cloudflare cubre
`*.asteroitt.com` pero no un segundo nivel como `*.litt.asteroitt.com`, así que con
proxy el navegador no tendría un certificado válido. Caddy emite el suyo por ACME en
cuanto el nombre resuelve a la IP. Verificar con DoH (`cloudflare-dns.com/dns-query`)
antes de recargar Caddy.

**Caddy.** `Caddyfile.litt` trae los bloques `word.litt.asteroitt.com` y `mcp.litt.asteroitt.com` →
`litt-word:3200` dentro de los mismos marcadores `# BEGIN litt` / `# END litt`. Se
aplica con el procedimiento de §5: respaldo, `probe` de **todos** los dominios antes,
editar solo entre los marcadores, `caddy validate`, `caddy reload`, `probe` después y
`diff`. Si cambió un dominio ajeno, restaurar el respaldo y recargar. `word.litt`
aparece en el `probe` de después (el de antes no lo conoce), lo esperado es `200`.

El 2026-11-11 el bloque de `word.litt.asteroitt.com` que está en vivo en el Caddy
compartido ya coincide con el de `Caddyfile.litt`.

### Checklist de la primera publicación

1. [ ] Este PR revisado y en `main`; el SHA de `main` es el que se construye (§1).
2. [ ] En `/srv/litt/.env` (sin imprimirlo): agregar `WORD_ADDIN_URL=https://word.litt.asteroitt.com`
       y `AUTH_HANDOFF_ENCRYPTION_SECRET=<openssl rand -hex 32>`. Comprobar con
       `grep -c '^WORD_ADDIN_URL=\|^AUTH_HANDOFF_ENCRYPTION_SECRET=' /srv/litt/.env` → `2`.
3. [x] DNS `A word.litt` → `78.47.184.224`, sin proxy; resuelve por DoH
       (hecho el 2026-11-11).
4. [ ] Construir las tres imágenes y desplegar con `litt-deploy.sh` (§1). El script
       comprueba que `litt-word` esté healthy y que su manifiesto apunte a `WORD_ADDIN_URL`.
5. [ ] Caddy: bloque `word.litt.asteroitt.com` con el procedimiento de §5; ningún dominio
       ajeno cambia en el `diff`.
6. [ ] Verificar desde fuera:
       ```bash
       curl -s https://word.litt.asteroitt.com/health                      # {"ok":true}
       curl -s https://word.litt.asteroitt.com/manifest.xml | grep -c 'word.litt.asteroitt.com'   # > 0
       curl -s https://word.litt.asteroitt.com/manifest.xml | grep -c localhost                   # 0
       curl -s https://word.litt.asteroitt.com/api/health                  # {"ok":true,"commit":"<SHA>"}
       curl -s -o /dev/null -w '%{http_code}\n' https://word.litt.asteroitt.com/taskpane.html     # 200
       ```
7. [ ] Prueba con Iván: instalación manual (sideload) en Word en la web con ese
       `manifest.xml` (`word-addin-install.md` §Instalación manual), inicio de sesión,
       una pregunta en el chat con respuesta en streaming y el enlace **Código fuente** de
       Ajustes → `https://github.com/IvanJS17/litt/tree/<SHA>`.
8. [ ] Entregar `word-addin-install.md` al administrador de Microsoft 365 del primer
       despacho.

En los deploys siguientes basta el paso 4. Si cambia el manifiesto (nueva `<Version>`),
el administrador lo actualiza desde «Aplicaciones integradas» (ver la guía).

## Decisiones y pendientes conocidos

- **Drive (Google): NO activado** — la publicación a Drive no tiene conector
  real todavía. Verificado en este mismo PR: no existen enlaces visibles hacia
  las páginas de Drive (solo accesibles por URL manual) y el backend responde
  `drivePublicationUnavailable` de forma fail-closed. El workstream del conector
  real (self-serve) reescribirá esas páginas cuando se apruebe.
- **Código de los enlaces de correo**: `compose.yaml` fija
  `GOTRUE_MAILER_OTP_LENGTH=10`, el máximo de GoTrue v2.189.0 (el default es 6).
  La vigencia (`GOTRUE_MAILER_OTP_EXP`, 24 h por default) no cambia: las
  invitaciones se abren horas después. Los enlaces enviados antes del cambio
  siguen sirviendo hasta que venzan; basta recrear `auth`
  (`docker compose up -d auth`).
- **Invitación a una cuenta de cliente**: la envía el **backend** (no GoTrue, cuyas
  plantillas crean una identidad de despacho) con la misma cuenta SMTP del correo
  del sistema, desde `LiTT <no-reply@asteroitt.com>`. Usa las mismas variables del
  `.env` (`GOTRUE_SMTP_*`), que `compose.yaml` pasa al `backend` como
  `LITT_SMTP_HOST`, `LITT_SMTP_PORT`, `LITT_SMTP_USER`, `LITT_SMTP_PASS`,
  `LITT_SMTP_FROM` y `LITT_SMTP_SENDER_NAME`: ningún secreto nuevo. El 587 exige
  STARTTLS (a diferencia de GoTrue, el backend no envía sin cifrar) y el 465 usa
  TLS implícito; cada espera está acotada a 15 s. Si falta alguna de las cinco
  primeras, el backend arranca con «invitation email is off» y rechaza invitar
  (409). Con el correo encendido, nadie recibe nada mientras el interruptor
  «Cuentas de cliente» del despacho siga apagado.
- **Correo del sistema (SMTP)**: lo envía GoTrue desde `LiTT
  <no-reply@asteroitt.com>`, por el puerto 587 de
  `svgs440.serverneubox.com.mx`, el nombre del servidor Neubox, que es para el
  que vale su certificado. No se usa `mail.asteroitt.com`, porque pasa por el
  proxy de Cloudflare y el SMTP no lo atraviesa. El 465 de Neubox dejó de
  responder el 2026-11-09 y desde entonces el correo sale por el 587
  (`GOTRUE_SMTP_PORT=587`, que también es el default de `compose.yaml`).
  Cómo se cifra el 587: GoTrue v2.189.0 envía con `gopkg.in/gomail.v2`
  (`internal/mailer/mailmeclient/mailmeclient.go` llama a
  `gomail.NewDialer(host, port, user, pass)`; `go.mod` fija
  `gopkg.in/gomail.v2 v2.0.0-20160411212932-81ebce5c23df`). En ese commit,
  `smtp.go` de [go-gomail/gomail](https://github.com/go-gomail/gomail/blob/81ebce5c23dfd25c6c67194b37d3dd3f338c98b1/smtp.go)
  fija `SSL: port == 465` en `NewDialer`; con `SSL` en falso, `Dial` abre la
  conexión sin cifrar y, si el servidor anuncia la extensión `STARTTLS`, llama a
  `StartTLS`. Es decir, en el 587 hay STARTTLS cuando el servidor lo ofrece; si
  no lo ofreciera, gomail seguiría sin cifrar. El enlace de invitación apunta a
  `https://litt.asteroitt.com/auth/v1/verify` (§5) y regresa a la app.
  **Recuperación de contraseña, confirmación de registro y cambio de correo**:
  los enlaces de estos tres correos no pasan por `/auth/v1/verify` (PKCE exige
  el mismo navegador que inició el flujo); apuntan a
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<tipo>&next=<pantalla>`
  (`GOTRUE_SITE_URL` = `PUBLIC_URL`) con `type=recovery` → `/reset-password`,
  `type=signup` → `/onboarding/profile` y `type=email_change` →
  `/settings?emailChange=processed`. La página `/auth/confirm` no gasta el
  token al cargar (los escáneres de correo abren los enlaces): lo verifica el
  backend (`POST /api/auth/verify-otp`, solo esos tres tipos) cuando la persona
  pulsa el botón, y deja la sesión en cookie, así que funciona en cualquier
  navegador. El cambio de correo conserva la doble confirmación de GoTrue
  (`GOTRUE_MAILER_SECURE_EMAIL_CHANGE_ENABLED`, activo por defecto): llega un
  correo a cada dirección con su propio `token_hash`; el primer enlace solo
  registra su mitad (la página lo avisa) y el cambio se aplica con el segundo.
  El correo `invite` sigue con `{{ .ConfirmationURL }}` (flujo implícito, no
  PKCE). **Tras desplegar `litt-web`, `litt-auth` recarga las
  plantillas solo**: GoTrue v2.189.0 las guarda en caché y las vuelve a leer
  al pasar `TemplateMaxAge` (10 minutos); durante esa ventana puede seguir
  enviando las anteriores. Reiniciar `litt-auth` (`$C restart auth`) lo hace
  inmediato; probar los correos después de la recarga o del reinicio. El
  backend no tiene credenciales de correo: al invitar a un correo sin cuenta
  pide a GoTrue (`inviteUserByEmail`) que envíe la invitación; quien ya tiene
  cuenta ve su invitación dentro de la app.
- **Correos de GoTrue en español**: las plantillas (`invite`, `confirmation`,
  `recovery`, `email_change`, `reauthentication`) están en `frontend/public/email-templates/` y GoTrue las lee de
  `http://litt-web:3000/email-templates/` por la red interna; los asuntos van en
  `GOTRUE_MAILER_SUBJECTS_*`. Si `litt-web` no responde, GoTrue no puede enviar.
- **Signup abierto con confirmación de correo** (`GOTRUE_MAILER_AUTOCONFIRM=false`):
  una cuenta nueva no entra hasta confirmar su correo. Cerrar el signup
  (`DISABLE_SIGNUP=true`) cuando todo el equipo tenga cuenta.
- **Beta por invitación** (`PLATFORM_ADMIN_EMAILS`, correos separados por
  comas): con valor, el registro exige invitación (de despacho o de plataforma)
  o ser administrador, `POST /auth/oauth` se cierra y solo los administradores
  o quien tenga una invitación de plataforma crean despacho; vacío = abierto.
  En ese modo el registro no crea la cuenta con la contraseña que escribe quien
  llama: GoTrue manda el enlace de invitación al correo y la contraseña se
  define desde ese enlace (igual que con las invitaciones), y «reenviar
  invitación» vuelve a mandar ese correo. El backend (un solo proceso)
  recuerda en memoria las direcciones a las que ya mandó ese correo y las que
  está atendiendo: otra petición de registro para la misma dirección, simultánea
  o posterior, venga de la dirección de red que venga, no manda otro correo
  hasta pasados 10 minutos (el enlace ya enviado sigue valiendo). Reiniciar el
  backend borra esa memoria. La respuesta al registro anónimo es siempre la
  misma (201, mismo cuerpo, sin cookies), esté o no invitada, sea
  administradora o ya tenga cuenta la dirección: el servidor responde primero
  y solo después revisa la dirección y, si procede, pide a GoTrue el correo de
  invitación; quien recibe el correo es la única que lo sabe.
  **Una sola vez tras desplegar este cambio, solo en despliegues por invitación**
  (no en uno con registro abierto, donde una cuenta sin confirmar con contraseña
  es lo normal para quien aún no abre su correo; por eso no es una migración y
  LiTT no escribe en el esquema de GoTrue): las cuentas que nunca se
  confirmaron dejan de tener contraseña, así que la única entrada es un enlace
  enviado al correo. Contar y limpiar:

  ```bash
  cd /srv/litt; C="docker compose --env-file .env -f deploy/prod/compose.yaml"
  $C exec -T db psql -U supabase_admin -d postgres -tAc "select count(*) from auth.users where email_confirmed_at is null and encrypted_password <> ''"
  $C exec -T db psql -U supabase_admin -d postgres -tAc "update auth.users set encrypted_password = '' where email_confirmed_at is null and encrypted_password <> ''"
  ```

  Repetirlo no hace daño (la segunda vez actualiza 0 filas) y no toca cuentas
  confirmadas. Quien ya tenía un enlace viejo lo abre y entra sin contraseña
  (la fija desde «Recuperar contraseña» o con una invitación nueva).
- **Login con Google**: deshabilitado (requiere credenciales de sistema).
- **Documentos en R2** (`litt-docs`): el respaldo NO los incluye (política de
  borrado definitivo sin retención oculta); R2 es el almacén durable.
- **Solo Cloudflare R2 por ahora**: documentos y respaldos, en buckets y con
  tokens separados (§7 para el destino futuro).
- **Esquema y upgrades de la base**: un solo mecanismo, el de upstream. El
  servicio `db-init` carga `backend/schema.sql` solo si la base está vacía (el
  esquema registra en `public.schema_migrations` todas las migraciones que ya
  contiene) y en cada arranque corre `backend/scripts/migrate.sh up`, que
  aplica cada migración pendiente una sola vez, en orden y con candado. Un
  upgrade es: árbol del release nuevo + imágenes nuevas + `$C up db-init` antes
  de `$C up -d`. Una base con esquema pero sin ledger hace que `db-init` falle
  pidiendo un `baseline`; no se repite nada a ciegas. Procedimiento general:
  [`../../docs/deployment.md`](../../docs/deployment.md) §Database setup. La
  serie antigua `*_recovery_*` y su orden manual ya no existen.
- **Colas de trabajo**: sin Redis. El backend usa la cola en PostgreSQL y corre
  los workers en un hilo propio (`WORKERS_MODE` por defecto).
- **Telemetría**: ninguna de uso ni analítica. Los errores pueden ir al proyecto
  propio de LiTT en Sentry (decisión del dueño, 2026-12-14), solo si hay DSN y
  ya filtrados; sin grabación de pantalla y nunca a la cuenta del proyecto
  original (§Informes de errores).
- **Egreso de `auth`**: GoTrue está en la red `egress` solo para el SMTP
  saliente; el resto del stack, salvo el backend, sigue en la red interna.
