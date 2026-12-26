# The map of Settings

**Status:** Shipped in production (PRs #193, #195); no flag.

Settings has **two homes**, and each thing lives in exactly one of them:

- **Ajustes** (`personal`): what is mine. Only I see it and it applies to me.
- **Ajustes del despacho · \<nombre\>** (`firm`): what the firm decides. It
  applies to everyone who works in that firm's space. A member can read some
  of it; owners and administrators change it.

The map is written once, in code: [`frontend/src/app/lib/settingsMap.ts`](../frontend/src/app/lib/settingsMap.ts).
It declares the groups, the tabs, their routes, their home, who is offered each
one, and the catalog keys of each tab's name and help text. Everything that
draws or searches Settings reads from it:

| Reads the map | For |
| --- | --- |
| `SettingsLayoutClient` (`/settings/**`) | the desktop sidebar with its group headings, the tabs, the line «Estos ajustes son tuyos…» |
| `/settings/menu` (the phone list, drawn by `SettingsShell`) | the same groups as the desktop |
| `OrganizationSettingsShell` (`/organizations/[id]/settings/**`) | the firm's sidebar, the heading «Ajustes del despacho · \<nombre\>» |
| `settingsSearch` | each search entry names a tab id from the map |
| `settingsMap.test.ts` | fails when a page is not in the map (see below) |

Each tab may also carry `audienceKeys`: labels of who it applies to («Solo para
ti», «Lo ven todos los miembros», «Solo propietarios»), drawn by `SettingsShell`
under the help text. The help text says what the tab is for and what it
changes; the labels say who.

## The map

```
Ajustes (lo mío)
  Mi cuenta ............... Cuenta · Seguridad · Privacidad y datos · Almacenamiento · Nombres de archivo · Mi actividad
  Mi forma de trabajar .... Personalización · Memoria · Apariencia · Asistente · Preferencias de modelos
  Mis llaves y servicios .. Mis llaves de IA · Búsqueda web · Lectura de escaneados · Conectores · Aplicaciones conectadas
  Mi formación ............ Mi formación (+ aprendices y Panel del mentor, dentro, si soy mentor)
  Mis despachos ........... lista e invitaciones; cada despacho abre «Ajustes del despacho»
  Administración de la plataforma ... Invitaciones a la beta · Estadísticas de la beta (solo admin de plataforma; incluye los conteos de la verificación de citas por banda y por día)

Ajustes del despacho · <nombre>
  Despacho ................ General · Miembros
  Llaves y servicios ...... Llaves del despacho · Lectura de escaneados · Modelos y búsqueda del despacho · WhatsApp      (propietario y administrador)
  Formación y control ..... Formación · Auditoría (propietario y administrador) · Privacidad y datos (solo propietario) · Almacenamiento (propietario y administrador) · Nombres de archivo (propietario y administrador)
```

| Tab | Home | Route | Offered to |
| --- | --- | --- | --- |
| Cuenta | personal | `/settings` | everyone |
| Seguridad | personal | `/settings/security` | everyone |
| Privacidad y datos | personal | `/settings/privacy-data` | everyone, unless the firm lets members neither export nor delete (the opt-out «Verificar mis citas con TypeSafe» is shown to everyone, whatever the firm decides, but only where the deployment runs the check) |
| Almacenamiento | personal | `/settings/storage` | everyone (how much of my personal storage space is in use: a meter, «X de Y en uso», and a notice from 80 %) |
| Nombres de archivo | personal | `/settings/file-names` | everyone (how files are named when they leave my personal space; in a firm's space the page points to the firm's). [`download-naming.md`](download-naming.md) |
| Mi actividad | personal | `/settings/my-activity` | everyone |
| Personalización, Memoria, Apariencia (theme Light / Dark / Auto, text size) | personal | `/settings/personalisation`, `/memory`, `/appearance` | everyone |
| Asistente | personal | `/settings/assistant` | everyone |
| Preferencias de modelos | personal | `/settings/models` | everyone |
| Mis llaves de IA | personal | `/settings/byok` | everyone |
| Búsqueda web | personal | `/settings/web-search` | everyone |
| Lectura de escaneados | personal | `/settings/scan-reading` | everyone (my LandingAI key; my document types, personal space only) |
| Conectores | personal | `/settings/connectors` | everyone |
| Aplicaciones conectadas | personal | `/settings/connected-apps` | everyone (the AI apps, like Claude, let into my LiTT account: workspaces, permissions, last use, remove access; where the server does not offer MCP connections the tab says so) |
| Mi formación | personal | `/settings/training` (+ `/mentor`, `/contrast`, `/reading/:id`) | everyone; the mentor sections appear inside it |
| Mis despachos | personal | `/settings/organizations` | everyone |
| Invitaciones a la beta, Estadísticas de la beta | personal | `/settings/beta-invitations`, `/settings/beta-stats` | platform administrators |
| General, Miembros | firm | `/organizations/:orgId/settings`, `/members` | every member |
| Llaves del despacho | firm | `/organizations/:orgId/settings/providers` | owners and administrators |
| Lectura de escaneados | firm | `/organizations/:orgId/settings/scan-reading` | owners and administrators |
| Modelos y búsqueda del despacho | firm | `/organizations/:orgId/settings/models-search` | owners and administrators (the «Modelo de Donna» of her channel work, on a key the firm itself saved; the default model for titles, tabular reviews and memory, among the models the firm offers; web search on or off in the firm's space and with which service the firm has a key for; asks for the second factor; each change is an event in the log) |
| WhatsApp | firm | `/organizations/:orgId/settings/whatsapp` | owners and administrators (link the firm's own WhatsApp number by scanning a code, see whether it is connected, assign each group the number is in to one matter, and the setup guide; where the server does not offer it the tab says so; every change asks for the second factor and is an event in the log). [`whatsapp.md`](whatsapp.md) |
| Formación | firm | `/organizations/:orgId/settings/training` | every member (owners and administrators also manage mentors) |
| Auditoría | firm | `/organizations/:orgId/settings/audit` | owners and administrators |
| Privacidad y datos | firm | `/organizations/:orgId/settings/privacy-data` | owners |
| Almacenamiento | firm | `/organizations/:orgId/settings/storage` | owners and administrators (how much of the firm's shared storage space is in use; a member who opens the address is told the settings are not available) |
| Nombres de archivo | firm | `/organizations/:orgId/settings/file-names` | owners and administrators (how files are named when they leave the firm's space; asks for the second factor when the account has one; each change is an event in the log). [`download-naming.md`](download-naming.md) |

«Límite mensual por miembro» is part of the firm's «Llaves del despacho» tab (owners and administrators, once the firm has a key): each member's jobs this month on the firm's key and a limit in jobs that the owner or an administrator can set, change or remove (the owner's own limit only the owner). Zero stops the member's five kinds of job on the firm's key (generating one cell of a review again is a tabular run and counts); other work on that key is neither counted nor refused, and a job that fails before any model is called is normally not counted (the cases where it still counts are in `docs/followups.md`, «Monthly limit on the firm's key»). Removing the firm's last key keeps the limits: they apply again when a key is saved. No new tab.

## Icons

Each tab has a Lucide `icon` in the map (`SettingsTabIconName`, drawn through
`components/settings/settingsTabIcons.ts`): 16 px, in the colour of the label,
`aria-hidden`. The same concept has the same icon in both homes.

| Home | Tab → icon |
| --- | --- |
| personal | Cuenta `UserRound` · Seguridad `ShieldCheck` · Privacidad y datos `FolderLock` · Almacenamiento `HardDrive` · Nombres de archivo `FileText` · Mi actividad `History` · Personalización `UserPen` · Memoria `Brain` · Apariencia `SunMoon` · Asistente `MessageSquareText` · Preferencias de modelos `Cpu` · Mis llaves de IA `KeyRound` · Búsqueda web `Globe` · Lectura de escaneados `ScanText` · Conectores `Plug` · Aplicaciones conectadas `Blocks` · Mi formación `GraduationCap` · Mis despachos `Building2` · Invitaciones a la beta `MailPlus` · Estadísticas de la beta `ChartColumn` |
| firm | General `Building2` · Miembros `Users` · Llaves del despacho `KeyRound` · Lectura de escaneados `ScanText` · Modelos y búsqueda del despacho `Cpu` · Formación `GraduationCap` · Auditoría `ScrollText` · Privacidad y datos `FolderLock` · Almacenamiento `HardDrive` · Nombres de archivo `FileText` |

## Where each thing lives (no duplicates)

| Thing | Lives in | The other home |
| --- | --- | --- |
| AI keys | Personal: Mis llaves de IA. Firm: Llaves del despacho | When the firm blocks a member's own keys, «Mis llaves de IA» says so and links to «Ajustes del despacho → Llaves del despacho» (or says whom to ask). It never repeats the firm's form. |
| Use of AI keys | Personal: a section of Mis llaves de IA (your own use, any key; anchor `#api-key-usage`). Firm: a section of Llaves del despacho (the firm's keys by member, owners and administrators) | A person never sees another's use; a member never sees the firm's. No new tab. |
| Web search keys and choice | Personal: Búsqueda web. Firm: the search keys inside Llaves del despacho | Same link. |
| LandingAI key | Personal: Lectura de escaneados. Firm: Llaves del despacho | — |
| The three «llaves propias» switches (AI, web search, scans) | Firm: Llaves del despacho | — |
| Download and delete your data by function (projects, library, playbooks, skills, chats, tabular reviews, memory), and «Descargar todo» (one ZIP of what you can open today) | Personal: Privacidad y datos, in the workspace you are in. Sections of that tab, not new tabs. The firm's Privacidad y datos (owners) keeps its own deletes of chats, tabular reviews, matters and memory; nothing there or here deletes the firm's library, skills or playbooks (the firm's data is never deleted: a skill or playbook published to the whole firm stays when you «Borrar todo», and goes only one by one from its own page) | — |
| «Verificar mis citas con TypeSafe» (opt-out of the citation check; what it stores shows as «Revisar esta cita» only for the low band) | Personal: Privacidad y datos, the first card. Not a firm setting: the check is the platform's, there is no key to save and the firm has no switch | — |
| File name convention | Personal: Nombres de archivo (personal space only). Firm: Nombres de archivo | In a firm's space the personal page links to the firm's. |
| Document types for splitting a case file | Personal: Lectura de escaneados (personal space only). Firm: Lectura de escaneados | In a firm's space the personal page links to the firm's list. |
| Request counts of the firm's retainer matters (numbers only, owners and administrators) | Firm: General, below the request types (`RequestCountsSettings`). Not a new tab | — |
| «Buena para formación» mark of each request type (read by every member, set by owners and administrators; asks for the second factor when the account has one) | Firm: General, in the request types list (`RequestTypesSettings`), not archived types only. Not a new tab | [`request-triage.md`](request-triage.md#the-training-route): only a marked type can be offered as a training route. |
| The firm's requests mailbox over IMAP: one dedicated mailbox, rules by sender that only suggest a matter, and every email «Por revisar» until a lawyer accepts or discards it (owners and administrators; asks for the second factor when the account has one) | Firm: General, below the Donna usage (`EmailIntakeSettings`, «Buzón de solicitudes»). Not a new tab | [`email-intake.md`](email-intake.md). Members do not see it. |
| Capacity and practice areas of a person (read by the person, set by owners, administrators and a pupil's mentor) | Firm: General, below the request types (`PersonCapacitySettings`, «Mi capacidad»). Not a new tab | [`person-capacity.md`](person-capacity.md). Under it, owners and administrators also see «Carga del equipo» (`PersonTeamLoadSettings`): open requests per person, numbers only. |
| Mentors and pupils; the firm's criteria | Firm: Formación | «Mi formación» (personal) has only what is mine. |
| «Usar fuentes legales» (legal sources such as ContextLex MX; off until turned on) | Personal: Conectores, above Discover (my own space). Firm: General, below «Cuentas administradas por el despacho» (owners and administrators). Not a new tab | In a firm's Conectores a member who cannot change it is told that the owners and administrators manage it; the form is not repeated. Each person still connects their own account in Conectores. |
| Models of the internal tasks (titles, tabular reviews, memory) and web search, as the firm sets them | Personal: «Preferencias de modelos» and «Búsqueda web» (my own choice). Firm: Modelos y búsqueda del despacho (the default, and whether the web is searched in the firm's space) | In a firm's space a member's choice stands only where the firm offers that model, and web search is off when the firm turned it off, the firm's service applies only to the families the member has on, and a new tabular review is preselected with the model that applies in the firm's space; there is no firm subagent model, because chat subagents run on the user's own routes (Settings > Subagents) or the conversation's model; each personal page says so in its first row and links administrators to the firm's tab. Quick actions and response details stay personal; the firm does not govern them. The «Modelo de Donna» is a separate setting: it runs only work with no person behind it (an email a direct rule sends) on the firm's key and never falls back to a member's model or key; a person's chat keeps their own selection among what the firm's keys and router lists allow. |

## Old addresses

A moved route only redirects; there is no second copy of the page
(`SETTINGS_REDIRECTS` in the map, and the guard checks each one has a page):

| Old | New |
| --- | --- |
| `/settings/features` | `/settings/assistant` |
| `/settings/firm-criteria` | the active firm's `/organizations/:orgId/settings/training` (or `/settings/organizations` when there is none) |
| `/organizations/:orgId/settings/private-content` | `/organizations/:orgId/settings/audit` |
| `/organizations/:orgId` | `/organizations/:orgId/settings` |

## Adding a tab or a section (also what to do with one that comes from upstream)

1. Decide the **home**: is it mine, or the firm's? If a firm member could also
   see it from the personal side, the personal side gets a link
   (`SettingsCrossLink`: «Lo administra tu despacho → Ajustes del despacho»), not a copy.
2. Add it to `SETTINGS_TABS` in `settingsMap.ts`: id, home, group, route,
   who is offered it, and the title and help keys. Add the keys to **both**
   catalogs under `settings.map.tab.*` or `settings.map.firmTab.*`, written to
   the rules in [`i18n.md`](i18n.md#writing-the-text-of-settings).
3. Add the page. The route is the map's `path`; a detail page of the tab goes
   in its `subpaths`; an old address goes in `SETTINGS_REDIRECTS` and its page only
   calls `redirect(...)`.
4. Add search entries (`lib/settingsSearch.ts`) whose `tabId` is the tab's id.
5. `npx vitest run src/app/lib/settingsMap.test.ts` (in `frontend/`). It fails
   with the page it does not know. Do not loosen the test: put the page in the map.

## What the guard checks (`settingsMap.test.ts`)

- every `page.tsx` under `app/(pages)/settings/**` and
  `app/(pages)/organizations/[id]/settings/**` is a tab, a detail page of a tab,
  a redirect, or the phone home;
- every tab has a home, a group of that home, a page, an id and a path used once,
  and a name and a help text (at most 160 characters) in both catalogs;
- every redirect has a page that forwards, to a place in the map;
- every search entry belongs to a tab of the personal map.

## Layout

- Desktop: the sidebar shows the groups as headings, then their tabs, from 820 px of
  content width up (also at 125 % text). Below that the tabs run in one strip and the
  headings disappear.
- «Miembros» and «Auditoría» of a firm are full table pages, drawn without the sidebar;
  their heading reads «Ajustes del despacho · \<nombre\>» and leads back to General.
- Phone: `/settings/menu` is the grouped list (the same groups; each row at least
  44 px tall) with the line to the firm's settings above it. A personal section opens
  with a back button. The firm's settings have no list: the heading
  «Ajustes del despacho · \<nombre\>» and the strip of tabs are always on screen.
- The line at the top of Ajustes («Estos ajustes son tuyos. Lo de tu despacho está en
  Ajustes del despacho →») appears when the person belongs to a firm. The firm's
  frame has the mirror line («Estos ajustes son de \<nombre\>. Los tuyos están en Ajustes →»).
- The account menu in the sidebar has the entry **Ajustes del despacho** when a firm's
  space is active.
