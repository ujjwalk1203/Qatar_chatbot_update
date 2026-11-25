# Requirements traceability – Section 3 (Scope of Work)

Tender CRA-2026-001. Status key:

- **Built** – working in the prototype UI and business rules.
- **Simulated** – the screen and workflow exist; the server-side processing is
  mocked behind `services/api.js` / `services/workflow.js` and must be
  implemented in the backend.
- **Backend / infra** – not a front-end deliverable (platform, migration,
  hosting); noted for completeness.

| Clause | Requirement | Status | Where |
|---|---|---|---|
| 3.1.1 | ArcGIS Enterprise DEV/UAT/PROD/DR, Azure Qatar, architecture, backup, Oracle schema conversion | Backend / infra | ArcGIS assets self-hosted (`scripts/copy-arcgis-assets.mjs`), CI in `azure-pipelines.yml` |
| 3.1.2 | Utility Network model, capacity tracking, cross-section visualisation, topology validation | Built (UI) / Backend (UN schema) | `domain/capacity.js`, `components/CrossSectionView.jsx`; UN layers plug into `map/ArcGISMapController.js` |
| 3.1.2 | CRA admins update domains, rules, categories without vendor | Built | Admin → Rules & SLA, Models & lists (`features/cra/AdminPage.jsx`) |
| 3.1.2 | Validation automation, AI/ML validation (optional) | Simulated | Work order validation (`workflow.validateAssets`), Admin → Data import (`runDataImport`) |
| 3.1.3 | Workflow modules, task queues, admin consoles | Built | Review queue, review workspace, work orders, inspections, admin |
| 3.1.3 | Multi-stage approvals, rework loops, notifications | Built | `workflow.decide` (approve / reject / modification / return / escalate, optional 2-level approval) |
| 3.1.3 | Form validation, geometry checks, capacity rules | Built | `domain/requests.js` `validateReservation`, `validateAccessRequest` |
| 3.1.3 | Real-time capacity, detail views, conflict detection, operator statistics | Built | Cross-section, manhole layout, map symbology modes, reports |
| 3.1.3 | Automated assignment, SLA timers, alerts, escalations | Built | `slaState`, `runScheduledJobs` (store runs every minute), bulk assign |
| 3.1.3 | In-system alerts, attachments, messaging (replace e-mail) | Built | Notifications bell/page, request conversation, attachments |
| 3.1.3 | CRA Progress Status Indicator (Design → Completion) | Built | `ProgressStepper` on work orders and requests |
| 3.1.3 | First-come-first-serve, clash detection, concurrency control | Built | Space held from submission (`placeCables`), date clash checks, review lock |
| 3.1.3 | Complete audit log | Built | `workflow.audit`, Audit log page (append-only in UI) |
| 3.2.1 | DD: DWG upload, Design Import Tool, validation, work order, status PLA, no operator requests | Built (UI) / Simulated (DWG conversion) | Work orders → Import design (`workflow.importDesign`); PLA blocks requests |
| 3.2.2 | Construction: contractor uploads, work-order versions, CRA approval before DEFAULT, change detection, status PDA | Built (UI) / Simulated (drawing overlay, versioning) | Construction update dialog, change table, Approve & post |
| 3.2.3 | As-built SHP/DWG, validation, Complete → Work Order Complete, status IPL, archive, requests allowed | Built (UI) / Simulated (file parsing) | Upload as-built, transitions, assets set to IPL |
| 3.3 | Operator portal: map, reservations, access, uploads, tracking/export, in-service, Ashghal updates | Built | `features/operator/*`, Ashghal role on work orders |
| 3.3.1 | Operator login, Operator Admin/User roles, organisation isolation, login/activity logs | Built | `auth/`, `domain/permissions.js`, LOGIN/LOGOUT audit entries |
| 3.3.2 | GIS tools: zoom/pan/full extent, prev/next extent, zoom-to-XY (QNG + lat/long), select by map/box/attribute, unselect, definition query, movable layer list, attributes, PIN, blue plate, CRA projects, feature search, Street View (viewing aid), flash, measure | Built | `map/MapWorkspace.jsx`, `map/panels/MapPanels.jsx`, `map/ArcGISMapController.js` |
| 3.3.3 | Reservation: multi-select, 100-manhole limit, reservation tool, auto view mode, capacity view, cross-section (bores, sub-ducts), cable/splice inputs from CRA lists, availability check, Reservation ID with O/V/Q prefix, report, export | Built | `features/operator/ReservationPanel.jsx`, `domain/requests.js` |
| 3.3.3 | Contiguous spans, geometry/attribute validation, status Requested → Reserved/Rejected, persistence | Built | `domain/network.js checkContiguity`, workflow |
| 3.3.4 | Manhole access: search/select, purpose list, dates, contractor, linked reservation required, tabular list, ID, layout view, date conflicts, alternatives, invalid-submission checks, work order, alerts, CRA routing, Open → In Review → Approved/Rejected | Built | `features/operator/AccessPanel.jsx`, `validateAccessRequest`, `suggestFreeWindow` |
| 3.3.5 | Dashboard, search, status history, Excel-style filters, export CSV/Excel/PDF/Shapefile | Built | `MyRequestsPage.jsx`, `RequestDrawer.jsx`, `components/DataTable.jsx`, `services/exporters.js` |
| 3.3.6 | Completion / in-service notice, blockage report, as-built upload, modification/extension, 6-month rule | Built | Request drawer actions, Blockage panel, expiry job |
| 3.3.7 | Validation alerts, approval alerts, capacity warnings, "Locked by CRA", e-mails | Built (e-mails logged, not sent) | Toasts/alerts, lock notices, e-mail log (Notifications → E-mail log) |
| 3.3.8 | Export logs and selected features with operator isolation | Built | Exports on My requests, Attributes panel |
| 3.3.9 | Chrome/Edge, responsive, mobile monitoring views, multi-select | Built | Responsive CSS; dashboards and lists work on phones |
| 3.4 | Regulator portal incl. DWG/PDF comparison, inspections, reports, configuration | Built / Simulated (drawing comparison) | `features/cra/*` |
| 3.4.1 | SSO, the six CRA/operator/external roles, session timeout, account management | Built | `auth/portalAuth.js` (Portal OAuth + AD group mapping), `AuthContext` idle timeout, Admin → Users |
| 3.4.2 | CRA GIS tools + symbology for construction updates, reservation states, in-service vs projects, locked/blocked, operator usage | Built | Symbology modes in `services/selectors.js` (`SYMBOLOGY_MODES`) |
| 3.4.3 | Open from queue, auto-zoom to request, inspect occupancy and history, symbology | Built | `ReviewPage.jsx` |
| 3.4.4 | Cross-section occupied vs free, cables with reservation details, manhole layout with proposed splices, threshold checks, conflict flags, supervisor override | Built | `reviewChecks`, override with dual audit entries |
| 3.4.5 | Approve, reject (comments), request modification, return, escalate/override; mandatory remarks | Built | Decision panel |
| 3.4.6 | Submitted → Under Review → Approved/Rejected/Revision → Reserved → In-Service/Closed | Built | `domain/constants.js STATUS`, workflow |
| 3.4.7 | Work orders on approval, completion notice, field verification, inspector assignment, Survey123, snag lists, corrective workflow | Built / Survey123 link via config | `InspectionsPage.jsx` |
| 3.4.8 | Configurable dashboards, operator analytics, Power BI, periodic templates, NLP chatbot with zoom/highlight and follow-ups | Built (Power BI embed via config; chatbot with local parser or LLM endpoint) | `ReportsPage.jsx`, `map/panels/ChatPanel.jsx`, `domain/chat.js` |
| 3.4.9 | Request history, reviewer decisions, reports PDF/CSV/DOC, misuse detection, immutable actions | Built (DOC via HTML export) | Audit log, reports, usage patterns |
| 3.4.10 | Branded notifications, e-mail + in-system, SLA reminders | Built (e-mail templates editable; delivery is backend) | Admin → Notifications |
| 3.4.11 | Configurable SLA timers, breach escalation | Built | Admin → Rules & SLA, `runScheduledJobs` |
| 3.4.12 | Real-time validation, capacity warnings, SLA alerts, conflicts, lock notices | Built | Throughout |
| 3.4.13 | < 5 s map load, < 3 s search, multi-select, keyboard shortcuts | Built (shortcuts); performance to verify with real services | `MapWorkspace` shortcuts |
| 3.5 | User/role management, lifecycle control, overrides, reassignment, lock/unlock requests and segments, limits and validity, bulk processing, policies, oversight, broadcasts, maintenance window, e-mail templates | Built | Admin pages, queue bulk actions, asset lock on network map |
| 3.6 | Import/export tool (DWG, DGN, SHP, GDB), validation, AI checks, reports, configurable exports | Simulated (validation report) / Built (exports) | Admin → Data import / export |
| 3.7 | Billing and invoicing (optional) | Not in this prototype | – |
| 3.8 | Multi-format uploads, size limits, versions | Built (metadata only; storage is backend/DMS) | `components/FilePicker.jsx`, versioned attachments |
| 3.9 | Survey123 inspections, geotagged photos, CRA templates | Built (geotag from asset, Survey123 link) | `InspectionsPage.jsx` |
| 3.10 | AD SSO, corporate e-mail, document management, CGIS, Portal/APIM integration | Backend / config | `appConfig.js`, `.env.example` |
| 3.11–3.15 | Data migration, training, UAT, documentation, support | Outside the web client | – |
