// Reference values used across the DMS. Lists that CRA administrators can
// change (cable types, splice types, purposes, remarks, thresholds) are
// seeded from DEFAULT_RULES into the store and edited in Admin.

export const OPERATORS = {
  OOREDOO: { code: "OOREDOO", name: "Ooredoo", prefix: "O", email: "duct.requests@ooredoo.qa" },
  VODAFONE: { code: "VODAFONE", name: "Vodafone Qatar", prefix: "V", email: "duct.requests@vodafone.qa" },
  QNBN: { code: "QNBN", name: "QNBN", prefix: "Q", email: "duct.requests@qnbn.qa" },
};
export const OPERATOR_CODES = Object.keys(OPERATORS);

export const ROLES = {
  OPERATOR_ADMIN: { label: "Operator admin", portal: "operator" },
  OPERATOR_USER: { label: "Operator user", portal: "operator" },
  EXTERNAL_STAKEHOLDER: { label: "Ashghal consultant / contractor", portal: "external" },
  CRA_ADMIN: { label: "CRA system administrator", portal: "cra" },
  CRA_SUPERVISOR: { label: "CRA supervisor / approver", portal: "cra" },
  CRA_REVIEWER: { label: "CRA reviewer", portal: "cra" },
  CRA_INSPECTOR: { label: "CRA field inspector", portal: "cra" },
};

export const REQUEST_TYPES = {
  DUCT_RESERVATION: "Duct space reservation",
  MANHOLE_ACCESS: "Manhole access",
};

// Lifecycle statuses (tender 3.3.5 and 3.4.6)
export const STATUS = {
  SUBMITTED: { label: "Submitted", tone: "info" },
  UNDER_REVIEW: { label: "Under review", tone: "info" },
  REVISION_REQUIRED: { label: "Revision required", tone: "warning" },
  RESERVED: { label: "Reserved", tone: "good" },
  APPROVED: { label: "Approved", tone: "good" },
  REJECTED: { label: "Rejected", tone: "critical" },
  COMPLETION_NOTICE: { label: "Completion notice sent", tone: "info" },
  IN_SERVICE: { label: "In service", tone: "good" },
  COMPLETED: { label: "Work completed", tone: "good" },
  CLOSED: { label: "Closed", tone: "neutral" },
  EXPIRED: { label: "Expired", tone: "serious" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export const OPEN_FOR_REVIEW = ["SUBMITTED", "UNDER_REVIEW", "COMPLETION_NOTICE"];
export const ACTIVE_RESERVATION = ["RESERVED"];
// Statuses whose cables still occupy duct space
export const HOLDS_SPACE = ["SUBMITTED", "UNDER_REVIEW", "REVISION_REQUIRED", "RESERVED", "COMPLETION_NOTICE", "IN_SERVICE"];
export const BLOCKS_MANHOLE_DATES = ["SUBMITTED", "UNDER_REVIEW", "REVISION_REQUIRED", "APPROVED"];

// Utility Network lifecycle status of assets (tender 3.2)
export const LIFECYCLE = {
  PLA: { label: "Planned add (design)", short: "Design" },
  PDA: { label: "Pending add (construction)", short: "Construction" },
  IPL: { label: "In place", short: "In place" },
};

// Infrastructure work order stages (tender 3.2) and the CRA progress indicator
export const WO_STAGES = [
  { code: "DD", label: "Detailed design" },
  { code: "UNDER_CONSTRUCTION", label: "Under construction" },
  { code: "CONSTRUCTION_COMPLETE", label: "Construction complete" },
  { code: "WO_COMPLETE", label: "Work order complete" },
];
export const PROGRESS_STEPS = ["Design", "Construction", "As-built", "In service", "Completion"];

export const DEFAULT_RULES = {
  allowedUtilizationPct: 75,
  reservationValidityMonths: 6,
  extensionMonths: 3,
  maxManholesPerRequest: 100,
  maxCablesPerRequest: 12,
  accessMinLeadDays: 2,
  accessMaxDurationDays: 30,
  slaReviewWorkingDays: 5,
  slaRevisionDays: 10,
  slaPostWorkDays: 30,
  slaWarningHours: 24,
  maxFileSizeMb: 25,
  allowedFileTypes: ["pdf", "dwg", "dgn", "xlsx", "xls", "csv", "jpg", "jpeg", "png", "zip", "shp", "doc", "docx"],
  mandatoryRemarks: true,
  approvalLevels: 1,
  abuseRejectionThreshold: 3,
  cableTypes: [
    { code: "SMF-24", label: "Single-mode fibre 24F", diameterMm: 10 },
    { code: "SMF-48", label: "Single-mode fibre 48F", diameterMm: 12 },
    { code: "SMF-96", label: "Single-mode fibre 96F", diameterMm: 14 },
    { code: "SMF-144", label: "Single-mode fibre 144F", diameterMm: 16 },
    { code: "SMF-288", label: "Single-mode fibre 288F", diameterMm: 20 },
    { code: "CU-100", label: "Copper 100 pair", diameterMm: 24 },
  ],
  spliceTypes: [
    { code: "STRAIGHT", label: "Straight-through joint" },
    { code: "BRANCH", label: "Branch joint" },
    { code: "LOOP", label: "Loop-through (no splice)" },
    { code: "TERMINATION", label: "Termination / ODF" },
  ],
  accessPurposes: [
    { code: "CABLE_INSTALL", label: "Cable installation", requiresReservation: true },
    { code: "SPLICING", label: "Splicing", requiresReservation: true },
    { code: "MAINTENANCE", label: "Maintenance", requiresReservation: false },
    { code: "INSPECTION", label: "Inspection / survey", requiresReservation: false },
    { code: "BLOCKAGE", label: "Blockage clearance", requiresReservation: false },
  ],
  remarkPresets: [
    "Capacity available as requested",
    "Insufficient free capacity on one or more spans",
    "Route is not contiguous",
    "Conflicts with another approved activity",
    "Supporting drawings missing or unclear",
    "Spans under construction / not handed over",
  ],
};

export const MAX_SEARCH_RESULTS = 25;
