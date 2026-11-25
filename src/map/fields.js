// Attribute schema of the map layers (shared by the map engine and the query tools)
export const DUCT_FIELDS = [
  ["assetId", "string"], ["assetType", "string"], ["sym", "string"], ["ductClass", "string"], ["bores", "integer"],
  ["lengthM", "integer"], ["zone", "integer"], ["street", "string"], ["fromMh", "string"], ["toMh", "string"],
  ["lifecycle", "string"], ["utilPct", "integer"], ["peakPct", "integer"], ["availability", "string"],
  ["blocked", "string"], ["locked", "string"], ["projectId", "string"], ["progressPct", "integer"], ["myRequests", "string"],
];
export const MH_FIELDS = [
  ["assetId", "string"], ["assetType", "string"], ["sym", "string"], ["size", "string"], ["zone", "integer"],
  ["street", "string"], ["lifecycle", "string"], ["locked", "string"], ["restricted", "string"], ["splices", "integer"],
  ["projectId", "string"], ["progressPct", "integer"],
];
const LABELS = {
  assetId: "Asset ID", assetType: "Type", ductClass: "Duct class", bores: "Bores", lengthM: "Length (m)", zone: "Zone", street: "Street",
  fromMh: "From manhole", toMh: "To manhole", lifecycle: "Lifecycle", utilPct: "Average use %", peakPct: "Fullest bore %",
  availability: "Availability", blocked: "Blocked", locked: "Locked", projectId: "Project", progressPct: "Construction progress %",
  size: "Size", restricted: "Restricted", splices: "Splices", myRequests: "My requests",
};
export const fieldLabel = (f) => LABELS[f] || f;
export const QUERYABLE_FIELDS = {
  ducts: DUCT_FIELDS.filter(([n]) => !["sym", "myRequests"].includes(n)).map(([name, type]) => ({ name, type, label: fieldLabel(name) })),
  manholes: MH_FIELDS.filter(([n]) => n !== "sym").map(([name, type]) => ({ name, type, label: fieldLabel(name) })),
};
