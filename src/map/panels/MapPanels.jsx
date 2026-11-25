import { useMemo, useRef, useState } from "react";
import { IconClose, IconPin, IconDownload } from "../../components/icons.js";
import { QUERYABLE_FIELDS, fieldLabel } from "../fields.js";
import { useAppState } from "../../hooks/useAppState.js";
import { searchAll } from "../../services/selectors.js";
import { exportCSV, exportGeoJSON, exportShapefile, assetsToGeoJSON } from "../../services/exporters.js";
import { formatLength } from "../../domain/geo.js";
import { t, tx } from "../../i18n/index.js";

// Movable floating panel (tender: "movable layer list")
export function FloatingPanel({ title, onClose, children, initial = { top: 12, insetInlineEnd: 12 }, width = 300 }) {
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const start = (e) => {
    if (e.target.closest("button")) return;
    const rect = ref.current.getBoundingClientRect();
    const parent = ref.current.offsetParent.getBoundingClientRect();
    const dx = e.clientX - rect.left;
    const dy = e.clientY - rect.top;
    const move = (ev) => setPos({ left: Math.max(0, ev.clientX - parent.left - dx), top: Math.max(0, ev.clientY - parent.top - dy) });
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <section ref={ref} className="floating" style={{ width, ...(pos || initial) }} aria-label={title}>
      <header onPointerDown={start}>
        <h3>{title}</h3>
        <button className="icon-btn" style={{ width: 26, height: 26 }} aria-label={t("Close")} onClick={onClose}>
          <IconClose size={15} />
        </button>
      </header>
      <div className="body">{children}</div>
    </section>
  );
}

const Swatch = ({ item, point }) =>
  point ? (
    <svg className="legend-swatch" viewBox="0 0 26 10" style={{ width: 14 }}>
      <circle cx="5" cy="5" r="4" fill={item.color} stroke={item.outline} strokeWidth="1.2" />
    </svg>
  ) : (
    <svg className="legend-swatch" viewBox="0 0 26 10">
      <line x1="1" y1="5" x2="25" y2="5" stroke={item.color} strokeWidth={Math.min(item.width, 5)} strokeLinecap="round" strokeDasharray={item.style === "solid" ? undefined : item.style.includes("dot") ? "1 3" : "5 3"} />
    </svg>
  );

export function LayersPanel({ ctrl, legend, symbologyModes, symbology, onSymbology, onClose }) {
  const [, force] = useState(0);
  const layers = ctrl.current?.getLayers() || [];
  return (
    <FloatingPanel title={t("Layers & legend")} onClose={onClose}>
      <div className="stack" style={{ gap: 8 }}>
        {layers.map((l) => (
          <label key={l.id} className="check">
            <input
              type="checkbox"
              checked={l.visible}
              onChange={(e) => {
                ctrl.current.setLayerVisible(l.id, e.target.checked);
                force((n) => n + 1);
              }}
            />
            {t(l.title)}
          </label>
        ))}
        {symbologyModes && (
          <label className="field">
            <span>{t("Show duct spans by")}</span>
            <select className="input" value={symbology} onChange={(e) => onSymbology(e.target.value)}>
              {Object.entries(symbologyModes).map(([k, m]) => (
                <option key={k} value={k}>
                  {t(m.label)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="divider" />
        <strong className="small">{t("Duct spans")}</strong>
        {legend?.ducts.map((i) => (
          <div className="legend-row" key={i.value}>
            <Swatch item={i} />
            {t(i.label)}
          </div>
        ))}
        <strong className="small">{t("Manholes")}</strong>
        {legend?.manholes.map((i) => (
          <div className="legend-row" key={i.value}>
            <Swatch item={i} point />
            {t(i.label)}
          </div>
        ))}
      </div>
    </FloatingPanel>
  );
}

const quote = (v) => `'${String(v).replace(/'/g, "''")}'`;

export function SelectByAttributePanel({ ctrl, onClose }) {
  const [layer, setLayer] = useState("ducts");
  const [field, setField] = useState("zone");
  const [op, setOp] = useState("=");
  const [value, setValue] = useState("");
  const [mode, setMode] = useState("new");
  const [msg, setMsg] = useState(null);
  const fields = QUERYABLE_FIELDS[layer];
  const type = fields.find((f) => f.name === field)?.type || "string";

  const run = async () => {
    if (value === "") return setMsg({ tone: "critical", text: t("Enter a value.") });
    let where;
    if (op === "LIKE") where = `${field} LIKE ${quote(`%${value}%`)}`;
    else if (type === "string") where = `${field} ${op} ${quote(value)}`;
    else {
      if (!Number.isFinite(Number(value))) return setMsg({ tone: "critical", text: t("{field} needs a number.", { field: t(fieldLabel(field)) }) });
      where = `${field} ${op} ${Number(value)}`;
    }
    try {
      const ids = await ctrl.current.selectByAttribute(layer, where, mode);
      setMsg({ tone: "good", text: t("{n} feature(s) matched ({where}).", { n: ids.length, where }) });
    } catch (e) {
      setMsg({ tone: "critical", text: tx(e.message) });
    }
  };

  return (
    <FloatingPanel title={t("Select by attribute")} onClose={onClose} width={320}>
      <div className="stack" style={{ gap: 10 }}>
        <label className="field">
          <span>{t("Layer")}</span>
          <select className="input" value={layer} onChange={(e) => { setLayer(e.target.value); setField("zone"); }}>
            <option value="ducts">{t("Duct spans")}</option>
            <option value="manholes">{t("Manholes & joint boxes")}</option>
          </select>
        </label>
        <div className="form-grid" style={{ gridTemplateColumns: "1.4fr 0.8fr" }}>
          <label className="field">
            <span>{t("Field")}</span>
            <select className="input" value={field} onChange={(e) => setField(e.target.value)}>
              {fields.map((f) => (
                <option key={f.name} value={f.name}>
                  {t(f.label)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("Operator")}</span>
            <select className="input" value={op} onChange={(e) => setOp(e.target.value)}>
              {["=", "<>", ">", ">=", "<", "<=", ...(type === "string" ? ["LIKE"] : [])].map((o) => (
                <option key={o} value={o}>
                  {o === "LIKE" ? t("contains") : o}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span>{t("Value")}</span>
          <input className="input" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} placeholder={t("e.g. {value}", { value: type === "string" ? "IPL" : "61" })} />
        </label>
        <div className="seg" role="group" aria-label={t("Selection mode")}>
          {[["new", "New selection"], ["add", "Add"], ["remove", "Remove"]].map(([k, l]) => (
            <button key={k} className={mode === k ? "on" : ""} onClick={() => setMode(k)}>
              {t(l)}
            </button>
          ))}
        </div>
        <button className="btn primary" onClick={run}>
          {t("Select features")}
        </button>
        {msg && <div className={`alert ${msg.tone}`}>{msg.text}</div>}
      </div>
    </FloatingPanel>
  );
}

const PRESETS = {
  ducts: ["zone = 61", "availability = 'available'", "peakPct >= 75", "lifecycle = 'IPL'", "ductClass = '6-way'"],
  manholes: ["zone = 60", "assetType = 'Joint box'", "lifecycle = 'IPL'", "locked = 'Yes' OR restricted = 'Yes'"],
};

export function DefinitionQueryPanel({ ctrl, onClose }) {
  const [layer, setLayer] = useState("ducts");
  const [expr, setExpr] = useState("");
  const [msg, setMsg] = useState(null);
  const apply = async (e) => {
    try {
      await ctrl.current.setDefinitionExpression(layer, e);
      setMsg({ tone: "good", text: e ? t(layer === "ducts" ? "Showing only spans where {expr}." : "Showing only manholes where {expr}.", { expr: e }) : t("Filter cleared - all features visible.") });
    } catch (err) {
      setMsg({ tone: "critical", text: t("The expression is not valid: {error}", { error: tx(err.message) }) });
    }
  };
  return (
    <FloatingPanel title={t("Definition query")} onClose={onClose} width={340}>
      <div className="stack" style={{ gap: 10 }}>
        <label className="field">
          <span>{t("Layer")}</span>
          <select className="input" value={layer} onChange={(e) => setLayer(e.target.value)}>
            <option value="ducts">{t("Duct spans")}</option>
            <option value="manholes">{t("Manholes & joint boxes")}</option>
          </select>
        </label>
        <label className="field">
          <span>{t("Expression (SQL)")}</span>
          <textarea className="input" dir="ltr" rows={3} value={expr} onChange={(e) => setExpr(e.target.value)} placeholder="zone = 61 AND availability = 'available'" />
          <span className="hint">{t("Fields:")} <span dir="ltr">{QUERYABLE_FIELDS[layer].map((f) => f.name).join(", ")}</span></span>
        </label>
        <div className="chips">
          {PRESETS[layer].map((p) => (
            <button key={p} className="chip" dir="ltr" style={{ paddingInlineEnd: 8, cursor: "pointer" }} onClick={() => setExpr(p)}>
              {p}
            </button>
          ))}
        </div>
        <div className="btn-row">
          <button className="btn primary" onClick={() => apply(expr.trim())} disabled={!expr.trim()}>
            {t("Apply filter")}
          </button>
          <button className="btn" onClick={() => { setExpr(""); apply(""); }}>
            {t("Reset")}
          </button>
        </div>
        {msg && <div className={`alert ${msg.tone}`}>{msg.text}</div>}
      </div>
    </FloatingPanel>
  );
}

export function ZoomToXYPanel({ ctrl, onClose }) {
  const [sr, setSr] = useState("QNG");
  const [x, setX] = useState("");
  const [y, setY] = useState("");
  const [msg, setMsg] = useState(null);
  const go = async () => {
    try {
      const r = await ctrl.current.zoomToXY({ x, y, sr });
      setMsg({ tone: "good", text: t("Located {lat}, {lon}", { lat: r.lat.toFixed(6), lon: r.lon.toFixed(6) }) });
    } catch (e) {
      setMsg({ tone: "critical", text: tx(e.message) });
    }
  };
  return (
    <FloatingPanel title={t("Zoom to XY")} onClose={onClose} width={300}>
      <div className="stack" style={{ gap: 10 }}>
        <div className="seg" role="group" aria-label={t("Coordinate system")}>
          <button className={sr === "QNG" ? "on" : ""} onClick={() => setSr("QNG")}>{t("Qatar National Grid")}</button>
          <button className={sr === "WGS84" ? "on" : ""} onClick={() => setSr("WGS84")}>{t("Lat / Long")}</button>
        </div>
        <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <label className="field">
            <span>{t(sr === "QNG" ? "Easting (m)" : "Longitude")}</span>
            <input className="input num" value={x} onChange={(e) => setX(e.target.value)} placeholder={sr === "QNG" ? "231230" : "51.5260"} />
          </label>
          <label className="field">
            <span>{t(sr === "QNG" ? "Northing (m)" : "Latitude")}</span>
            <input className="input num" value={y} onChange={(e) => setY(e.target.value)} placeholder={sr === "QNG" ? "396390" : "25.3205"} onKeyDown={(e) => e.key === "Enter" && go()} />
          </label>
        </div>
        <button className="btn primary" onClick={go} disabled={!x || !y}>
          <IconPin size={16} /> {t("Go to location")}
        </button>
        {msg && <div className={`alert ${msg.tone}`}>{msg.text}</div>}
      </div>
    </FloatingPanel>
  );
}

export function SearchPanel({ ctrl, onSelect, onClose }) {
  const state = useAppState();
  const [kind, setKind] = useState("keyword");
  const [text, setText] = useState("");
  const [b, setB] = useState({ building: "", street: "", zone: "" });
  const [results, setResults] = useState(null);
  const run = () => setResults(searchAll(state, { kind, text, ...b }));
  const pick = (r) => {
    if (r.type === "point") ctrl.current.showLocation(r.coords, r.label);
    if (r.type === "project") ctrl.current.zoomToRing(r.ring, r.label);
    if (r.type === "asset") {
      onSelect?.(r.assetIds);
      ctrl.current.zoomToAssets(r.assetIds);
    }
  };
  return (
    <FloatingPanel title={t("Search")} onClose={onClose} width={340}>
      <div className="stack" style={{ gap: 10 }}>
        <div className="tabs" role="tablist">
          {[["keyword", "Features"], ["pin", "PIN"], ["building", "Building"], ["project", "CRA projects"]].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""} onClick={() => { setKind(k); setResults(null); setText(""); }}>
              {t(l)}
            </button>
          ))}
        </div>
        {kind === "building" ? (
          <div className="form-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
            {[["building", "Building"], ["street", "Street"], ["zone", "Zone"]].map(([k, l]) => (
              <label className="field" key={k}>
                <span>{t(`${l} no.`)}</span>
                <input className="input num" value={b[k]} onChange={(e) => setB({ ...b, [k]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && run()} />
              </label>
            ))}
          </div>
        ) : (
          <input
            className="input"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && run()}
            placeholder={t({ keyword: "Duct, manhole or street (e.g. DS-0012, Street 824)", pin: "PIN number (e.g. 6000101)", project: "Project name or ID" }[kind])}
          />
        )}
        <button className="btn primary" onClick={run}>
          {t("Search")}
        </button>
        {results && (
          <ul className="result-list">
            {results.length === 0 && <li className="muted small">{t("No matches.")}</li>}
            {results.map((r, i) => (
              <li key={i}>
                <button onClick={() => pick(r)}>
                  <div className="id">{tx(r.label)}</div>
                  <div className="sub">{tx(r.sub)}</div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </FloatingPanel>
  );
}

export function AttributesPanel({ ctrl, features, selection, identified, onClose }) {
  const state = useAppState();
  const ids = selection?.length ? selection : identified ? [identified] : [];
  const rows = useMemo(() => {
    const all = [...(features?.ducts || []), ...(features?.manholes || [])];
    return ids.map((id) => all.find((f) => f.assetId === id)?.attributes).filter(Boolean);
  }, [ids, features]);
  const cols = ["assetId", "assetType", "zone", "street", "lifecycle", "ductClass", "lengthM", "peakPct", "availability", "size", "splices", "locked"];

  return (
    <FloatingPanel title={t("Attributes ({n})", { n: rows.length })} onClose={onClose} width={420} initial={{ bottom: 40, insetInlineStart: 12 }}>
      {rows.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>{t("Click a feature with the pan tool, or select features, to see their attributes.")}</p>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          <div className="table-wrap" style={{ maxHeight: 260 }}>
            <table className="data">
              <thead>
                <tr>
                  {cols.filter((c) => rows.some((r) => r[c] != null && r[c] !== "")).map((c) => (
                    <th key={c}>{t(fieldLabel(c))}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.assetId} className="clickable" onClick={() => ctrl.current.zoomToAssets([r.assetId])}>
                    {cols.filter((c) => rows.some((x) => x[c] != null && x[c] !== "")).map((c) => (
                      <td key={c} className={c === "assetId" ? "id" : ""}>
                        {r[c] === null || r[c] === undefined ? "-" : c === "assetId" || typeof r[c] === "number" ? r[c] : tx(String(r[c]))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="btn-row">
            <span className="small muted">{t("Export {n} selected:", { n: rows.length })}</span>
            <button className="btn small" onClick={() => exportCSV(rows, cols.map((c) => ({ key: c, label: t(fieldLabel(c)) })), "dms-selection.csv")}>
              <IconDownload size={14} /> CSV
            </button>
            <button className="btn small" onClick={() => exportShapefile(assetsToGeoJSON(ids, state.network), "dms-selection.zip").catch((e) => alert(tx(e.message)))}>
              {t("Shapefile")}
            </button>
            <button className="btn small" onClick={() => exportGeoJSON(assetsToGeoJSON(ids, state.network), "dms-selection.geojson")}>
              GeoJSON
            </button>
          </div>
        </div>
      )}
    </FloatingPanel>
  );
}

export function MeasurePanel({ value, onClear, onClose }) {
  return (
    <FloatingPanel title={t("Measure distance")} onClose={onClose} width={240} initial={{ top: 12, insetInlineStart: 12 }}>
      <div className="stack" style={{ gap: 8 }}>
        <div style={{ fontSize: 24, fontWeight: 600 }} className="num">
          {value != null ? formatLength(value) : "-"}
        </div>
        <p className="small muted" style={{ margin: 0 }}>{t("Click points on the map; double-click to finish. Geodesic length.")}</p>
        <button className="btn small" onClick={onClear}>
          {t("Clear")}
        </button>
      </div>
    </FloatingPanel>
  );
}
