// Network topology helpers: route contiguity, manholes along a route and the
// ducts that meet at a manhole. In production these questions are answered by
// Utility Network connectivity associations / traces; the logic is the same.

import { bearingDeg, wallForBearing } from "./geo.js";

export function indexNetwork(network) {
  const mh = Object.fromEntries(network.manholes.map((m) => [m.assetId, m]));
  const duct = Object.fromEntries(network.ducts.map((d) => [d.assetId, d]));
  return { mh, duct };
}

/**
 * Check that the selected spans form one continuous route with no branches.
 * @returns {{ ok, reason?, components, manholes, ends }}
 */
export function checkContiguity(ducts) {
  if (ducts.length === 0) return { ok: false, reason: "Select at least one duct span.", components: 0, manholes: [] };

  const adj = new Map();
  const add = (a, b) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a).push(b);
  };
  for (const d of ducts) {
    add(d.fromMh, d.assetId);
    add(d.toMh, d.assetId);
  }

  // connected components over spans, linked through shared manholes
  const seen = new Set();
  let components = 0;
  for (const d of ducts) {
    if (seen.has(d.assetId)) continue;
    components++;
    const stack = [d];
    while (stack.length) {
      const cur = stack.pop();
      if (seen.has(cur.assetId)) continue;
      seen.add(cur.assetId);
      for (const m of [cur.fromMh, cur.toMh]) {
        for (const nId of adj.get(m) || []) {
          if (!seen.has(nId)) stack.push(ducts.find((x) => x.assetId === nId));
        }
      }
    }
  }

  const manholes = [...adj.keys()];
  const degrees = manholes.map((m) => adj.get(m).length);
  const ends = manholes.filter((m) => adj.get(m).length === 1);

  if (components > 1) {
    return { ok: false, reason: `Spans are not contiguous (${components} separate groups). Select a continuous route.`, components, manholes, ends };
  }
  if (degrees.some((n) => n > 2)) {
    const at = manholes.filter((m) => adj.get(m).length > 2);
    return { ok: false, reason: `Route branches at ${at.join(", ")}. A reservation must follow one route.`, components, manholes, ends };
  }
  return { ok: true, components, manholes, ends };
}

// Order the spans of a valid route from one end to the other
export function orderRoute(ducts) {
  const res = checkContiguity(ducts);
  if (!res.ok) return ducts;
  const start = res.ends[0] ?? ducts[0].fromMh;
  const remaining = [...ducts];
  const ordered = [];
  let at = start;
  while (remaining.length) {
    const i = remaining.findIndex((d) => d.fromMh === at || d.toMh === at);
    if (i < 0) break;
    const [d] = remaining.splice(i, 1);
    ordered.push(d);
    at = d.fromMh === at ? d.toMh : d.fromMh;
  }
  return ordered;
}

// Ducts entering a manhole, with the wall they come in through
export function ductsAtManhole(network, mhId) {
  const { mh } = indexNetwork(network);
  const here = mh[mhId];
  if (!here) return [];
  return network.ducts
    .filter((d) => d.fromMh === mhId || d.toMh === mhId)
    .map((d) => {
      const otherId = d.fromMh === mhId ? d.toMh : d.fromMh;
      const other = mh[otherId];
      const bearing = other ? bearingDeg(here.coords, other.coords) : 0;
      return { duct: d, otherId, bearing, wall: wallForBearing(bearing) };
    });
}
