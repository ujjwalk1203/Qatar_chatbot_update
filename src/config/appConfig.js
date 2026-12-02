// Deployment configuration. Values come from Vite environment variables
// (see .env.example). Business rules that CRA administrators can change at
// runtime (thresholds, SLA days, dropdown lists) live in the data store and
// are edited from Admin > Rules & lists - not here.

const env = import.meta.env ?? {};

export const appConfig = {
  appName: "CRA Duct Management System",
  shortName: "CRA DMS",

  auth: {
    // How users sign in:
    //  "demo"   - e-mail + password against the in-browser mock auth service
    //             (same endpoints and rules as the ASP.NET Core API)
    //  "api"    - e-mail + password against the DMS auth API (cra-dms-api):
    //             JWT access token in memory, refresh token in an httpOnly cookie
    //  "portal" - OAuth 2.0 single sign-on through Portal for ArcGIS (Azure AD)
    mode: env.VITE_AUTH_MODE || "demo",
    // Base URL of the auth API. Empty = same origin; in development the Vite
    // dev server proxies /api to VITE_API_PROXY_TARGET (see vite.config.js).
    apiBaseUrl: (env.VITE_API_BASE_URL || "").replace(/\/$/, ""),
    // Demo mode only: password of the sample accounts
    demoPassword: env.VITE_DEMO_PASSWORD || "CraDms@2026",
    accessTokenMinutes: Number(env.VITE_DEMO_ACCESS_MINUTES) || 15,
    refreshTokenDays: 7,
    portalUrl: env.VITE_PORTAL_URL || "https://gis.cra.gov.qa/portal",
    oauthAppId: env.VITE_OAUTH_APP_ID || "",
    // Portal group name -> DMS role. Roles are derived from AD group
    // membership synced into Portal (tender 3.10, item 1).
    groupRoleMap: {
      "DMS CRA Administrators": "CRA_ADMIN",
      "DMS CRA Supervisors": "CRA_SUPERVISOR",
      "DMS CRA Reviewers": "CRA_REVIEWER",
      "DMS CRA Field Inspectors": "CRA_INSPECTOR",
      "DMS Ooredoo Admins": "OPERATOR_ADMIN:OOREDOO",
      "DMS Ooredoo Users": "OPERATOR_USER:OOREDOO",
      "DMS Vodafone Admins": "OPERATOR_ADMIN:VODAFONE",
      "DMS Vodafone Users": "OPERATOR_USER:VODAFONE",
      "DMS QNBN Admins": "OPERATOR_ADMIN:QNBN",
      "DMS QNBN Users": "OPERATOR_USER:QNBN",
      "DMS Ashghal Contractors": "EXTERNAL_STAKEHOLDER",
    },
    // Sign out after this many minutes without activity; warn this many seconds before
    sessionTimeoutMinutes: Number(env.VITE_SESSION_TIMEOUT_MINUTES) || 3,
    sessionWarningSeconds: Number(env.VITE_SESSION_WARNING_SECONDS) || 30,
  },

  arcgis: {
    apiKey: env.VITE_ARCGIS_API_KEY || "",
    // Assets copied to /public/assets by scripts/copy-arcgis-assets.mjs
    assetsPath: "/assets",
    // Basemap: Qatar National GISNet service when configured, otherwise
    // Esri World Street Map (no key needed) for development.
    // (OpenStreetMap's own tile servers block apps like this one with
    // "Access blocked - tile usage policy", so they are not used.)
    basemap: env.VITE_BASEMAP_URL
      ? { type: env.VITE_BASEMAP_TYPE || "tile", url: env.VITE_BASEMAP_URL, title: "Qatar National GISNet" }
      : { type: "tile", url: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer", title: "World Street Map" },
    center: [51.526, 25.3205], // West Bay, Doha (centre of the sample network)
    zoom: 16,
    // QND95 / Qatar National Grid
    qatarNationalGridWkid: 2932,
  },

  integrations: {
    survey123FormUrl: env.VITE_SURVEY123_FORM_URL || "",
    powerBiEmbedUrl: env.VITE_POWERBI_EMBED_URL || "",
    chatbotEndpoint: env.VITE_CHATBOT_ENDPOINT || "",
    chatbotApiKey: env.VITE_CHATBOT_API_KEY || env.VITE_GEMINI_API_KEY || env.VITE_OPENAI_API_KEY || "",
    chatbotProvider: env.VITE_CHATBOT_PROVIDER || (env.VITE_GEMINI_API_KEY ? "gemini" : env.VITE_OPENAI_API_KEY ? "openai" : ""),
    chatbotModel: env.VITE_CHATBOT_MODEL || "",
  },

  // Demo data is kept in the browser so the prototype runs without a backend.
  storageKey: "cra-dms-demo-v1",
};
