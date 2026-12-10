# MCP connectors

**Status:** Notion and Airtable presets shipped in production (PR #198). Google is not enabled (no OAuth client); Microsoft 365 and Dropbox are not built.

LiTT connects to remote [Model Context Protocol](https://modelcontextprotocol.io)
servers from **Settings > Connectors**. Installed connectors appear under
**Installed**. Hosted providers appear under **Discover**, and an arbitrary
remote server can be added with **+ Custom**. Google Drive, Gmail and Google
Calendar are listed the same way. The
page shows placeholder cards until every connector source has answered, so a
card never appears in one list and then moves or disappears.

## Workspace availability

Connectors are per workspace. A user keeps a separate set of connections for
their Personal workspace and for each team organization they belong to, and
**Settings > Connectors** shows and changes the set for the workspace selected
in the workspace switcher. Each set is private to the user: an organization's
owners and other members cannot see or use it.

A conversation uses only the connections of the workspace it is in. Assistant
chats, project chats and tabular chats in an organization use the user's
connections for that organization, and pending connector write approvals
resume against them. Word add-in chats do the same for the workspace they were
started in. Personal chats use the Personal set. A tool from another workspace's connector is never offered, and
a call naming one resolves to nothing.

Each connector table records the workspace in `org_id` (null for Personal).
A connection made for an organization is tied to the user's membership, so
leaving the organization, being removed from it, or its permanent deletion
deletes those connections and their stored credentials. Connections made
before workspaces had their own became Personal connections.

Existing deployments must apply
`backend/migrations/20261022_01_workspace_connectors.sql` before running this
backend. Fresh installations already include it in `backend/schema.sql`.

Every connector endpoint takes `?workspace=personal` or `?workspace=<org id>`;
without it a request acts on Personal. A workspace the user does not belong
to answers 404 with `code: "workspace_not_found"`. Endpoints addressed by an
MCP connector's id act on that connector wherever it is. OAuth sign-ins
remember the workspace they were started in, so the callback completes that
workspace's connection.

Organization-owned connections shared by every member are not supported.

## Authentication pathways

### Dynamic client registration

Most hosted MCP servers support OAuth Dynamic Client Registration (DCR). The
user adds the server and completes the provider's consent screen; the
deployment does not need provider-specific credentials. LiTT suggests two hosted
servers under Discover, **Notion** and **Airtable**; both are signed in with the
person's own account, per person and per workspace. Any other hosted server is
added through **+ Custom**.

Servers that use a bearer token or custom headers can be added through
**+ Custom**. Credentials are encrypted at rest. Failed registration does not
leave an incomplete connector installed.

### Pre-configured OAuth clients

Some providers do not support DCR. The person operating LiTT must create one
OAuth client with the provider and configure its credentials in
`backend/.env`. Each LiTT user can then authorize their own provider account.

- [Slack](#slack)
- [Google-hosted MCP servers](#google-hosted-mcp-servers)

If the deployment is not configured, LiTT rejects the connector before saving
it. The warning links to this guide rather than assuming a callback URI for the
deployment.

## Redirect URIs

MCP callback URIs are derived from `API_PUBLIC_URL`, which must be the
browser-reachable frontend gateway including its `/api` prefix. The frontend
proxies `/api/*` to the backend, so an internal backend port or container name
must not appear in a provider configuration.

| Deployment | `API_PUBLIC_URL` | Provider redirect URI |
| --- | --- | --- |
| Local development | `http://localhost:3000/api` | `http://localhost:3000/api/user/mcp-connectors/oauth/callback` |
| Production | `https://<your-mike-host>/api` | `https://<your-mike-host>/api/user/mcp-connectors/oauth/callback` |

The provider redirect URI must match byte-for-byte. Some providers impose
additional requirements; Slack requires HTTPS.

The callback only forwards the browser to the signed-in `/api/user/mcp-connectors/oauth/finish`
page, which redeems the authorization code. It completes only for the signed-in
person who started that connection. Someone else gets the failure page; a
signed-out browser gets the API's sign-in error (401) instead of a page, so the
window does not report back and the connection screen notices only by its
periodic check. In both cases the pending connection stays unused.

## Credentials and servers

- A connector's stored credentials (bearer token, header values, OAuth sign-in)
  belong to the server origin they were entered or issued for. They are used
  only while that origin is the origin of the connector's current server
  address; otherwise the connector behaves as if it had none and asks to be set
  up again. Changing the server address to another origin also removes them;
  enter or authorize them again for the new server. Renaming, or changing only
  the path, keeps them. Connectors saved before the origin was recorded keep
  working; the next time any of their settings is saved the origin is recorded.
- An OAuth sign-in is bound to the authorization server that issued it. If a
  server later names a different authorization server, the connector asks to
  be reconnected instead of reusing the old sign-in. Connectors authorized
  before this was recorded ask to be reconnected once, when their access token
  expires. A sign-in is also used only for the origin of the server address it
  was issued for.
- The protected-resource metadata of a server must describe that server (same
  origin, a path equal to or a prefix of the connector URL).
- The pre-configured Google and Slack clients are kept in `backend/.env` only.
  A client is used only when the server's metadata names exactly the provider's
  authorization server as its authorization server (Google:
  `https://accounts.google.com`; Slack: `https://mcp.slack.com`; a trailing `/`
  is accepted, any other path is not), and its secret is sent only to a token
  endpoint that is `https` on the provider's own token host (Google:
  `oauth2.googleapis.com`; Slack: `slack.com`). The same check runs on every
  authorization, refresh and re-discovery, including the background refresh
  of a stored sign-in (a sign-in that records no server address is not
  refreshed); a server that names anything else fails to connect and
  the secret is not sent. A provider whose token endpoint moves stops
  connecting until the list of token hosts in
  `backend/src/lib/mcp/providers.ts` is updated. After upgrading, rotate the
  client secret if it was ever configured on a deployment that stored it per
  person.

## Slack

Slack's hosted endpoint is `https://mcp.slack.com/mcp`. Slack does not support
DCR, so the deployment needs a Slack app created by someone with app-creation
rights in the workspace.

1. Open [Slack app management](https://api.slack.com/apps) and create an app.
   The quickest route is **From an app manifest**: paste
   [`slack-mcp-app-manifest.example.json`](slack-mcp-app-manifest.example.json)
   and replace its redirect-URL placeholder. The manifest configures the bot
   user, the agent feature (`features.assistant_view`), and OAuth scopes.
2. Under the app's **Agents** settings, enable **Slack MCP Server**. Under
   **OAuth & Permissions**, enable PKCE. These settings are not represented in
   the app manifest and must be enabled manually.
3. Register
   `https://<your-mike-host>/api/user/mcp-connectors/oauth/callback` as a
   redirect URI. Slack requires HTTPS. For local development, run an HTTPS
   tunnel against the frontend on port 3000, set
   `API_PUBLIC_URL=https://<tunnel-host>/api`, and register the matching tunnel
   callback. Quick-tunnel hostnames change when restarted, so update both
   values together.
4. Set `SLACK_MCP_OAUTH_CLIENT_ID` and
   `SLACK_MCP_OAUTH_CLIENT_SECRET` in `backend/.env`, then restart the backend.
5. Slack is not one of the suggested servers under Discover. In LiTT, go to
   **Settings > Connectors > + Custom**, add `https://mcp.slack.com/mcp`,
   and approve the consent screen. A workspace owner or administrator may
   need to approve the app first.

Slack requests read/search scopes and several write scopes, so the assistant
can post and edit messages. See [write actions](#write-actions-and-approvals)
to require approval for each one. If granting write scopes is not acceptable,
remove the corresponding user scopes from the app manifest.

## Google-hosted MCP servers

Google-hosted MCP servers under `*.googleapis.com` also require a
pre-configured OAuth client.

1. In Google Cloud Console, create an OAuth client under **APIs & Services >
   Credentials > Create credentials > OAuth client ID > Web application**.
2. Register the MCP callback URI described above.
3. Enable both the base API and its MCP service in the same project. For Google
   Drive, these are `drive.googleapis.com` and `drivemcp.googleapis.com`.
4. Set `GOOGLE_MCP_OAUTH_CLIENT_ID` and
   `GOOGLE_MCP_OAUTH_CLIENT_SECRET` in `backend/.env`, then restart the backend.

Google MCP endpoint paths may be versioned. Use the provider's documented URL;
for example, the Drive endpoint is
`https://drivemcp.googleapis.com/mcp/v1`, not `/mcp`.

## Security and tool controls

- Connector bearer tokens, custom headers, and OAuth tokens are encrypted at
  rest using `MCP_CONNECTORS_ENCRYPTION_SECRET`.
- Remote URLs are subject to LiTT's outbound SSRF protections.
- Connector tools are cached after successful registration and can be enabled
  or disabled from the connector's Manage dialog.

## Write actions and approvals

Every connector — MCP servers such as Slack, and Google Drive, Gmail and
Calendar — has write access by default: the assistant can use a tool that
changes data as soon as the connector is installed. A tool counts as a write
unless its server explicitly marks it read-only and non-destructive; the Manage
dialog labels those tools **Write**.

Turn on **Read-only** in the Manage dialog to disable every write tool. The
write switches stay off and unavailable while this setting is on; read tools
keep their individual settings. Turning it off restores the saved per-tool
choices. This also covers newly discovered write tools and pending approvals,
and survives tool refreshes and Google reconnection. MCP write classification
uses the server's annotations, so servers must report their tools accurately.

Existing deployments must apply
`backend/migrations/20261002_03_connector_read_only.sql` and
`backend/migrations/20261002_05_mcp_oauth_grants.sql`. Fresh installations
already include these settings in `backend/schema.sql`.

With **Ask for permission for write actions** on in a connector's Manage
dialog, each write is reviewed first. The assistant's turn then pauses with an
approval in the same popup it uses for questions, showing the exact action and
its arguments. **Approve** runs that action and the turn continues with its
result; **Reject** tells the assistant it did not run. The server runs the
action it stored with the approval, never arguments sent by the browser, and
each approval runs at most once. It does not run if the connector or tool was
turned off, deleted, or replaced in the meantime. Changing the server URL,
credentials, or authorized account invalidates a pending approval. Routine
OAuth token refresh does not.

Approvals are available in the LiTT assistant and project chats. The Word
add-in and tabular review cannot show them, so a write that needs approval is
refused there. The person is not shown the explanation of the refusal: the model receives it,
and the client receives it too but does not display it.

This setting is on by default for every new connector, and it was switched on
once for the connectors that were already linked when it became the default
(`backend/migrations/20261126_95_litt_connectors_ask_before_writing.sql`). Turn
it off in a connector's Manage dialog to let the assistant write without
asking; turning it off stays off.

Tool results, including connector content, are untrusted: a message or email
can contain instructions meant for the assistant. Leaving writes unapproved
lets such content trigger actions as the connected account.

## ContextLex MX (legal source)

ContextLex MX is a Mexican legislation and jurisprudence service. LiTT can use it
as a **legal source**: the assistant consults it, cites an article or a tesis,
and the citation opens in the document panel with the cited passage
highlighted. It is an experimental feature, off by default.

**Who signs in and who pays.** Each person connects ContextLex MX under
**Settings > Connectors > Discover** with their own ContextLex MX account (the
same OAuth sign-in as any other connector: dynamic client registration, PKCE,
scope `legislation:read`, the `/mcp` address as the resource; the access token
lasts one hour and the refresh token rotates). Each firm pays its own account
with the service. LiTT holds no key of its own and shares nothing between firms
or people: every opening of a citation asks again with the viewer's connection.

**Turning it on.**

- The deployment names the source in `LITT_LEGAL_SOURCES`, for example
  `contextlex-mx=https://contextlexmx.asteroitt.com/mcp` (see
  `deploy/prod/README.md`). Empty: no source is offered and no card appears. Only
  that exact address is treated as the source; the address is never in the code.
- Each workspace has a switch, **off by default**. In a firm, an owner or an
  administrator turns it on in the firm's **General** settings; in the personal
  space the person turns it on under **Connectors**. While it is off the
  connector card is not offered and the tools are neither offered nor run.

**Tools.** A closed, read-only list that the registry fixes in code (a firm cannot
add to it): `resolve_instrument`, `search_legislation`, `get_provision`,
`list_provisions`, `list_coverage`, `validate_citation`, `compare_versions`,
`search_jurisprudence`, `get_jurisprudence`. The text of a search is limited to
500 characters (200 for jurisprudence, 120 for coverage), a reference to 300–500,
and LiTT sends at most 60 calls a minute per person. `get_provision` is asked
without the neighbouring articles. The words the assistant searches for are sent
to ContextLex MX and shown in the citation («Buscó: …»). Subagents are not
offered these tools, because a subagent's transcript is stored and the text of a
source never is.

**Citations.**

- `get_provision` and `get_jurisprudence` answers become citations. The citation
  stores the reference, the title, the link, what was searched, when it was
  asked and the validity ContextLex MX accredits. It stores **no source text**:
  the panel reads it again with the viewer's own connection, and without one says
  to connect ContextLex MX.
- The answer must be the article asked for (the law and the provision are
  compared with the call's arguments) and LiTT must have received all of it.
  ContextLex MX has no «truncated» flag, so LiTT decides: a result is cited only
  if it arrived whole and carries its full text. A result of this source may be
  up to 200,000 characters (the general MCP cap of 60,000 does not change); a
  longer one is not cited and the assistant is told the text is partial.
- A link is called **official** only when the answer gives `official_publication_url`;
  otherwise it is `source_url` with a neutral label. Without `effective_from` the
  citation says «Vigencia no acreditada por ContextLex MX», never «vigente».
- At the end of the turn every quote is checked word for word against the full
  text (no tolerance for accents or punctuation), and every provision cited is
  checked again by the server with `validate_citation`: repealed, without text or
  not found are marked on the citation.

**When ContextLex MX fails.** The answer carries the label «no verificado: falla de
ContextLex MX», written by the server from its own record of the failed call (the
model cannot remove it), and each failed search appears as «Buscó: … · falló». A
person without a connection is told to connect it; a spent query limit is said so.
A request's own error (an unknown article, a date the service has no text for) is
not counted as a failure of the service.

**Revisar fundamentos.** A button in the document view and in the Word add-in
checks the legal citations of one document with ContextLex MX's
`review_foundations`. It is not a tool of the assistant: it is outside the closed
list above, and the registry fixes it as a *button tool* that runs only when a
person presses the button (`userInitiated`), with that person's own connection.

- **Notice first.** Pressing the button opens a notice that the **whole text of
  the document** goes to ContextLex MX and counts against the firm's ContextLex
  MX quota. Nothing is read or sent until the person confirms; the request
  carries `confirmed: true` and the server refuses without it.
- **Where it is offered.** Only where the deployment names the source and the
  workspace switch is on (the document's workspace; the personal one in Word).
  Without a connection the answer says to connect ContextLex MX.
- **Bounded, never cut.** ContextLex MX takes up to 250,000 characters; a longer
  document is refused with a clear message, and a document with more citations
  than ContextLex MX reviews at once says so.
- **Who may send it.** The person must be able to read the document now: the
  stored text is read with the database's own authorization at the moment of the
  request. In Word the text is what the person has open.
- **Result.** One row per citation: status (verified, misattributed, not found,
  ambiguous, not in the collection), law and article, whether the article
  supports the clause (yes, no, doubtful) with its confidence, and a «revisión
  humana» mark where a person must read it (ContextLex MX's flag, or anything it
  did not confirm). It is *support for review, not legal advice*. The answer goes
  to the client and is **not stored**; it carries no article text. On the web an
  article opens with the same read-again mechanism as a cited provision; the
  Word pane has no panel to open it in.
- **When ContextLex MX fails.** The server answers `unavailable` with the failure
  (`not_connected`, `quota` or `failed`) and the client shows the fixed label
  «no verificado: falla de ContextLex MX»; a failed review never looks done.
- **Record.** Each send adds an insert-only activity record
  (`document.foundations_review_sent`) with the document, the surface and the
  number of characters, and no content.

**System tools.** The registry also has `systemTools`: tools LiTT's own scheduled
work runs, never the assistant. They are `list_dof_notices` (Diario Oficial
notices, for «Cambios de ley») and `list_coverage` (the materia of a notice's law;
the assistant keeps its own, looser use of `list_coverage` on the closed list). A
system call reaches ONLY the system tools: nothing else on the closed list and no
button's tool. A system tool is not offered to the chat, a subagent, the connected-applications catalog or the
Word add-in; it runs only for the `law-alerts` module, with the connection of
the one person it names (never a colleague's, even if they have one) and only if
the firm's switch is on and that person is an active member who is not in
training. Its arguments are bounded in the registry (`since` a date, `work` up to
300 characters, `status` one of `detected`, `reconciled`, `mismatch`, `limit` 1–100,
`offset` 0–10,000) and the answer is read strictly: a malformed or oversized one
is refused whole. A notice with no `https` link is not called official. Each run
leaves an insert-only row in `law_alert_runs` (who, when, the query sent, how
many notices, and a static failure code) and an audit event, with no notice and
no token; a failure is shown with the «no verificado: falla de ContextLex MX»
label. The audit event is best-effort: if it cannot be written the run is still
recorded (the audit helper never throws), so `law_alert_runs` is the complete
record. The daily sweep, the stored notices and the alerts are described in
[law-alerts.md](law-alerts.md), which also says in plain words what «Cambios de ley» does and never does, and
which ContextLex MX account it uses.

**Not here.** `list_changes` is outside this list. Legal Data Hunter is not
enabled; it would be a second entry of the same registry.

Existing deployments must apply
`backend/migrations/20261203_01_litt_legal_sources_flag.sql` and
`backend/migrations/20261209_08_litt_law_alert_runs.sql` and
`backend/migrations/20261209_11_litt_law_alert_sweep.sql`. Fresh installations
already include them in `backend/schema.sql`.
