// Export helpers (tender 3.3.5, 3.3.8, 3.4.9): CSV, Excel, GeoJSON, Shapefile,
// HTML report and print-to-PDF. Callers pass only data the user may see, so
// exports keep operator-level isolation.

import { t, isRtl, getLang, locale } from "../i18n/index.js";

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const cell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// columns: [{ key, label, value?(row) }]
export function exportCSV(rows, columns, filename) {
  const lines = [columns.map((c) => cell(c.label)).join(","), ...rows.map((r) => columns.map((c) => cell(c.value ? c.value(r) : r[c.key])).join(","))];
  downloadBlob(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), filename);
}

export async function exportExcel(rows, columns, filename, sheetName = "Export") {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "CRA DMS";
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  ws.columns = columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, c.label.length + 4) }));
  rows.forEach((r) => ws.addRow(Object.fromEntries(columns.map((c) => [c.key, c.value ? c.value(r) : r[c.key]]))));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1, rightToLeft: isRtl() }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
}

export function exportGeoJSON(featureCollection, filename) {
  downloadBlob(new Blob([JSON.stringify(featureCollection, null, 1)], { type: "application/geo+json" }), filename);
}

// Zipped Shapefile. Production can also use an ArcGIS "Extract Data"
// geoprocessing service to return the ZIP from the server.
export async function exportShapefile(featureCollection, filename) {
  const shpwrite = (await import("@mapbox/shp-write")).default;
  const out = await shpwrite.zip(featureCollection, {
    outputType: "blob",
    compression: "DEFLATE",
    types: { point: "manholes", polyline: "duct_spans", polygon: "areas" },
  });
  downloadBlob(out instanceof Blob ? out : new Blob([out], { type: "application/zip" }), filename);
}

export function exportHTML(title, rows, columns, filename) {
  const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  const html = `<!doctype html><html lang="${getLang()}" dir="${isRtl() ? "rtl" : "ltr"}"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:"IBM Plex Sans Arabic",Segoe UI,Tahoma,Arial,sans-serif;margin:24px;color:#1d2125}h1{font-size:18px;color:#8a1538}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #d7dce2;padding:5px 7px;text-align:start}th{background:#f6f8fa}</style>
</head><body><h1>${esc(title)}</h1><p>${esc(t("Generated {date} - CRA Duct Management System", { date: new Date().toLocaleString(locale()) }))}</p>
<table><thead><tr>${columns.map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>
${rows.map((r) => `<tr>${columns.map((c) => `<td>${esc(c.value ? c.value(r) : r[c.key])}</td>`).join("")}</tr>`).join("\n")}
</tbody></table></body></html>`;
  downloadBlob(new Blob([html], { type: "text/html" }), filename);
}

export const printPage = () => window.print();

// GeoJSON for requests: their duct spans and manholes
export function requestsToGeoJSON(requests, network) {
  const duct = Object.fromEntries(network.ducts.map((d) => [d.assetId, d]));
  const mh = Object.fromEntries(network.manholes.map((m) => [m.assetId, m]));
  const features = [];
  for (const r of requests) {
    const props = { request_id: r.id, type: r.type, status: r.status, operator: r.operator, submitted: r.submittedAt?.slice(0, 10) };
    for (const id of r.ductIds || []) if (duct[id]) features.push({ type: "Feature", geometry: { type: "LineString", coordinates: duct[id].coords }, properties: { ...props, asset_id: id, length_m: duct[id].lengthM } });
    for (const id of r.manholeIds || []) if (mh[id]) features.push({ type: "Feature", geometry: { type: "Point", coordinates: mh[id].coords }, properties: { ...props, asset_id: id } });
  }
  return { type: "FeatureCollection", features };
}

export function assetsToGeoJSON(assetIds, network) {
  const set = new Set(assetIds);
  const features = [
    ...network.ducts.filter((d) => set.has(d.assetId)).map((d) => ({ type: "Feature", geometry: { type: "LineString", coordinates: d.coords }, properties: { asset_id: d.assetId, class: d.ductClass, length_m: d.lengthM, zone: d.zone, street: d.street, lifecycle: d.lifecycle } })),
    ...network.manholes.filter((m) => set.has(m.assetId)).map((m) => ({ type: "Feature", geometry: { type: "Point", coordinates: m.coords }, properties: { asset_id: m.assetId, type: m.mhType, zone: m.zone, street: m.street, lifecycle: m.lifecycle } })),
  ];
  return { type: "FeatureCollection", features };
}
