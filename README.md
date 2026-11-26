# CRA Duct Management System – web prototype

A React web application for the Communications Regulatory Authority (CRA) Duct
Management System, built from **Section 3 (Scope of Work)** of tender
CRA-2026-001. It contains both portals the tender asks for:

- **Telecom Service Providers portal** (Ooredoo, Vodafone, QNBN): network map,
  duct space and splice reservations, manhole access requests, request tracking,
  post-approval actions and exports.
- **Regulator portal** (CRA staff): review queue with SLA timers, review
  workspace with capacity checks, approvals and overrides, infrastructure work
  orders (design → construction → as-built), field inspections, reports and
  dashboards, audit log and administration.
- **Ashghal consultants / contractors**: construction progress updates and
  as-built uploads on work orders.

The map runs on the **ArcGIS Maps SDK for JavaScript** (`@arcgis/core`), as the
tender requires an Esri-only GIS platform.

> **Prototype status.** All screens and business rules work against a sample
> duct network for West Bay, Doha, stored in the browser. Server-side parts
> (Utility Network edits, DWG conversion, e-mail delivery, Survey123, Power BI,
> the language model behind the chatbot) are simulated behind clearly marked
> interfaces so they can be replaced by real services. See
> [`docs/REQUIREMENTS_TRACEABILITY.md`](docs/REQUIREMENTS_TRACEABILITY.md) for
> what is implemented, simulated or out of scope, clause by clause.

---

## Quick start

Requirements: **Node.js 18.18 or later** and internet access for `npm install`.

```bash
npm install        # also copies the ArcGIS SDK assets into public/assets
npm run dev        # opens http://localhost:5173
```

Sign in with one of the demo accounts listed under the form (click one to
fill in the e-mail). The password for all of them is **`CraDms@2026`**. The
role of the account decides which portal you see. See
[Sign-in and passwords](#sign-in-and-passwords) for forgot password, lockout
and the real API.

**Tip:** open the operator portal in one browser tab and the regulator portal
in another. Data is shared between tabs, so you can submit a reservation as
Ooredoo and approve it as CRA, then watch the status and notifications change.

To start over, use **Reset demo data** on the sign-in page or in
Administration → Data import / export.

### Other commands

| Command | What it does |
|---|---|
| `npm test` | Runs the business-rule tests (capacity, contiguity, IDs, date conflicts, SLA, permissions, chatbot parser) with Node's built-in test runner |
| `npm run build` | Production build into `dist/` (static files – host on IIS, Azure App Service or Nginx inside CRA's Azure Qatar region) |
| `npm run preview` | Serves the production build locally |

---

## Try these scenarios

| As | Do this | What you should see |
|---|---|---|
| Rahul Menon (Ooredoo) | Press **S**, click two connected spans and a manhole, open **Duct space & splice reservation** (right-hand palette), choose a cable type, **Check availability**, **Submit** | Cross-section with the new cables in orange, a Reservation ID starting with **O-**, the request in *My requests* |
| Rahul Menon | Select a span with a **grey dashed** line (locked) or an orange/teal dashed one (construction/design) and check availability | The request is refused with the reason |
| Rahul Menon | **Manhole access request** on MH-1011 with dates 5–8 days ahead | Date conflict with an existing booking, and **Use next free dates** |
| Aisha Al-Sulaiti (CRA reviewer) | Review queue → open the new request → **Start review & lock** → remarks → **Approve** | Request becomes *Reserved* for 6 months; operator gets a notification and e-mail |
| Hassan Al-Emadi (admin) | Administration → Rules & SLA → set allowed utilisation to 30% | Reviewers can no longer approve busy spans; only a supervisor can, with an override justification (logged twice) |
| Noora Al-Mansoori (supervisor) | Work orders → **Import design (DWG)** → start construction → approve Ashghal's update | Assets move PLA → PDA; progress shown per asset |
| Khalid Nasser (Ashghal) | Work orders → West Bay North → **Upload as-built** | Validation report; CRA can then complete the work order and assets become In Place |
| Anyone | Map → chat icon → "pending reservations", then "only approved" | Results respect your role; operators only see their own requests |

---

## Project structure

```
src/
  config/appConfig.js        Deployment settings (auth mode, Portal URL, basemap, integrations)
  domain/                    Pure business rules – no React, no SDK (unit tested)
    constants.js             Operators, roles, statuses, default CRA rules and dropdown lists
    capacity.js              Bore / sub-duct utilisation and cable allocation (75% rule)
    network.js               Route contiguity, route ordering, ducts entering a manhole
    requests.js              Reservation & access validation, IDs (O/V/Q), SLA, expiry
    permissions.js           Role-based access and operator data isolation
    chat.js                  Chatbot intent parser and answer engine
    dates.js, geo.js         Calendar (Sun–Thu working week) and geodesic helpers
  data/
    seed.js                  Sample West Bay network, users, e-mail templates
    initialState.js          Builds demo requests in every lifecycle stage
    store.js                 In-browser store (atomic transactions, multi-tab sync, scheduled jobs)
  services/
    api.js                   ← The only API the screens call. Replace with REST calls for production.
    workflow.js              Mock backend: every workflow transaction + audit + notifications
    selectors.js             Map symbology, notifications, search
    exporters.js             CSV, Excel, GeoJSON, Shapefile, HTML, print-to-PDF
  map/
    ArcGISMapController.js   ← All ArcGIS SDK code (layers, selection, query, measure, XY, flash)
    MapWorkspace.jsx         Map + right-side tool palette + keyboard shortcuts
    panels/                  Layer list, select by attribute, definition query, search, XY, attributes, chatbot
  components/                Cross-section view, manhole layout (butterfly) view, tables, badges, modals
  features/
    operator/                Map & requests, reservation and access panels, My requests, dashboard
    cra/                     Review queue & workspace, network map, work orders, inspections, reports, audit, admin
    common/                  Shell, sign-in, notifications, shared request details
  auth/                      Demo sign-in and ArcGIS Portal OAuth (SSO) with group → role mapping
```

The rule of thumb: **screens depend on `services/api.js` and the map
controller interface, never on the mock backend or SDK classes directly.**

---

## Connecting to CRA's ArcGIS Enterprise

1. Copy `.env.example` to `.env.local` and fill in the values.
2. **Sign-in (SSO):** to use single sign-on instead of DMS passwords, set `VITE_AUTH_MODE=portal`, `VITE_PORTAL_URL` and
   `VITE_OAUTH_APP_ID` (register the app in Portal). Portal federates SAML SSO
   with CRA Azure AD; DMS roles come from Portal group names – edit
   `auth.groupRoleMap` in `src/config/appConfig.js` to match CRA's groups.
3. **Basemap:** set `VITE_BASEMAP_URL` to the Qatar National GISNet tile or
   vector-tile service (CGIS-MM). Without it the app uses OpenStreetMap for
   development.
4. **Network data:** in `src/map/ArcGISMapController.js`, replace
   `_makeFeatureLayer()` (client-side features) with
   `new FeatureLayer({ url })` pointing at the Utility Network layers
   (structure lines = duct spans, structure junctions = manholes). Capacity
   comes from containment associations (cables in bores/sub-ducts), queried
   with the SDK's Utility Network support.
5. **Workflow backend:** replace each function in `src/services/api.js` with a
   call to the DMS workflow service. `src/services/workflow.js` documents the
   exact behaviour each endpoint must have (status transitions, validation,
   audit entries, notifications, e-mails), and `src/domain/` can be reused on
   the server so rules are identical on both sides.
6. **Integrations:** `VITE_SURVEY123_FORM_URL` (inspection form),
   `VITE_POWERBI_EMBED_URL` (management dashboard), `VITE_CHATBOT_ENDPOINT`
   (language-model service returning the same intent structure as
   `domain/chat.js` `parseQuery`).

The ArcGIS assets (workers, projection engine) are served from `/assets` on
your own server – nothing is loaded from the public Esri CDN, which suits
CRA's in-country hosting requirement.

---

## Map tools and shortcuts

Right-side palette, matching the existing ENE toolset (tender 2.4.1, 3.3.2, 3.4.2):
zoom in/out, full extent, previous/next extent, pan/identify, select, select by
box, select by attribute, unselect, flash, layer list & legend (movable),
definition query, attribute table with export, search (features, PIN, building
blue plate, CRA projects), zoom to XY (Qatar National Grid or lat/long),
measure, Street View (opens a new tab – viewing aid only), and the request
tools.

| Key | Action |
|---|---|
| S | Select tool |
| B | Select by box |
| Esc | Clear selection |
| M | Measure |
| F | Full extent |
| + / − | Zoom |
| L | Layers & legend |

---

## Arabic and English

The whole interface is available in English and Arabic. Use the **EN | ع**
switch in the top bar (or on the sign-in page). The choice is remembered in
the browser; Arabic switches the page to right-to-left: the side menu moves to
the right, the map tool palette to the left and its tooltips open to the right.
The map itself and the duct/manhole drawings are never mirrored.

How it works (`src/i18n/`):

- English text in the code is the key: `t("Review queue")`, with
  `{placeholders}` for values: `t("{n} selected", { n })`.
- Arabic is in `ar-common.js` (shell, shared parts, map), `ar-screens.js`
  (portal pages) and `ar-system.js` (messages from the business rules and the
  sample data). Counts can give Arabic plural forms as
  `{ one, two, few, many, other }`.
- Business rules keep producing English (stored notifications, history notes,
  validation errors, audit details). `tx(text)` translates them when shown,
  by exact match or by the `{a}` patterns in `ar-system.js`. Text typed by
  users (remarks, descriptions) is shown as typed.
- Dates use `ar-QA` with Latin digits, so IDs, coordinates and dates read the
  same in both languages. E-mails are sent and logged as written in the
  templates (Admin > Notifications).
- To add a string: wrap it in `t("...")` and add the Arabic line to the
  matching `ar-*.js` file. In Arabic mode, `window.__i18nMissing` lists any key
  that has no translation yet.

## Sign-in and passwords

Everyone signs in with an e-mail address and password (or with single sign-on
when `VITE_AUTH_MODE=portal`).

| Feature | How it behaves |
|---|---|
| Sign in | Wrong e-mail and wrong password give the same message. 5 wrong passwords lock the account for 15 minutes. |
| Idle sign-out | After 3 minutes without mouse, keyboard or touch activity in any DMS tab the user is signed out ("You were signed out because the portal was idle for 3 minutes"). A countdown dialog appears 30 seconds before, with **Stay signed in**. A session left idle in a closed tab is not restored. Change with `VITE_SESSION_TIMEOUT_MINUTES` / `VITE_SESSION_WARNING_SECONDS`. |
| Keep me signed in | Ticked: the session survives closing the browser for 7 days. Not ticked: it ends when the browser closes (at most 12 hours). The idle sign-out still applies. |
| Forgot password? | Enter the e-mail → a 6-digit code is e-mailed (valid 10 minutes, 5 tries, new code after 60 seconds) → enter the code → choose a new password. All other sessions of the account are signed out. |
| Change password | Key icon in the top bar. Other devices are signed out. |
| New users | Administration → Users → Add user. The account has no password ("Password not set"); the user gets a code by e-mail, valid 24 hours, to choose one. **Send password code** sends a new one. |
| Suspend | The user's session can no longer be renewed: in demo mode they are signed out at once; with the API, within 15 minutes at most (when the access token expires). |
| Password rules | At least 10 characters, upper and lower case, a digit and a symbol, and not the name part of the e-mail address. |

Tokens: the API returns a short-lived JWT access token (15 minutes) that the app
keeps **in memory only**, and sets a refresh token in an `httpOnly`,
`Secure`, `SameSite=Strict` cookie that JavaScript cannot read. The app renews
the access token a minute before it expires and restores the session on
reload. Refresh tokens are rotated on every use; reusing an old one signs out
all of that user's sessions.

**Modes** (`VITE_AUTH_MODE`):

- `demo` (default) – `src/auth/mockAuthServer.js` runs the same endpoints in
  the browser, so the whole flow can be tried without a server. E-mails are
  not sent: the code appears in a "Demo inbox" box on the code screen and in
  Administration → Notifications → Outgoing e-mail log (code masked). **Reset demo data** on the sign-in page
  also resets passwords and locks.
- `api` – the ASP.NET Core API in `../cra-dms-api` (see its README). For
  development set `VITE_AUTH_MODE=api` in `.env.local`, run the API on
  https://localhost:7180, and `npm run dev` proxies `/api` to it.
- `portal` – single sign-on through Portal for ArcGIS (below); no passwords in
  DMS.

Code: `src/auth/authApi.js` (client, token handling, `authFetch()` for future
API calls), `src/auth/AuthContext.jsx` (session, silent renewal, inactivity
timeout), `src/features/common/LoginPage.jsx` (sign-in, forgot password,
code, new password), `src/components/ChangePasswordDialog.jsx`,
`src/auth/passwordPolicy.js`.

## Dependencies and licences

Kept deliberately small (tender: CRA must approve every dependency and must be
able to maintain the code):

| Package | Purpose | Licence |
|---|---|---|
| react, react-dom | UI | MIT |
| @arcgis/core | Map and GIS (Esri – platform licence provided by CRA/CGIS) | Esri terms |
| react-icons | Tabler icon set | MIT |
| exceljs | Excel export | MIT |
| @mapbox/shp-write | Shapefile export | BSD-style (confirm before approval) |
| vite, @vitejs/plugin-react | Build tooling (dev only) | MIT |

Routing, state and tables are small in-house modules, so there is no
framework lock-in beyond React.

---

## Testing notes

- `npm test` covers the business rules (28 tests).
- The whole UI was exercised end to end in Chromium (operator, reviewer,
  supervisor, admin, Ashghal and inspector flows) with no runtime errors.
- **The ArcGIS map module could not be run during development** because the
  build environment had no access to the npm registry; it was compiled and
  checked against the SDK module paths, and the UI was tested with a stand-in
  map. Run `npm run dev` and check the map first: layers, selection, select by
  box and Zoom to XY (Qatar National Grid) are the parts to verify.

---

## CI/CD

`azure-pipelines.yml` installs dependencies, runs the tests and publishes the
`dist/` folder as a build artefact for deployment to CRA's Azure environment
(tender 3.1 – code kept in Azure DevOps with CI/CD pipelines).
