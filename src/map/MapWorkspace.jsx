import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import { MapController } from "./mapEngine.js";
import { appConfig } from "../config/appConfig.js";
import {
  IconZoomIn, IconZoomOut, IconFullExtent, IconBack, IconForward, IconPan, IconSelect, IconBox, IconClear, IconFilter,
  IconLayers, IconTable, IconXY, IconSearch, IconMeasure, IconStreetView, IconFlash, IconChat, IconAdjust,
} from "../components/icons.js";
import { LayersPanel, SelectByAttributePanel, DefinitionQueryPanel, ZoomToXYPanel, SearchPanel, AttributesPanel, MeasurePanel } from "./panels/MapPanels.jsx";
import { ChatPanel } from "./panels/ChatPanel.jsx";
import { Tooltip } from "../components/Tooltip.jsx";
import { t, tx } from "../i18n/index.js";

function PaletteButton({ icon: Icon, label, on, onClick, disabled, className = "", keyHint }) {
  // The tooltip renders in a portal so the palette's overflow scroll can't clip it.
  return (
    <Tooltip label={label} keyHint={keyHint} placement="start">
      <button
        className={`icon-btn ${on ? "on" : ""} ${className}`}
        aria-label={label}
        aria-keyshortcuts={keyHint === "Esc" ? "Escape" : keyHint}
        aria-pressed={on || undefined}
        onClick={onClick}
        disabled={disabled}
      >
        <Icon size={19} />
      </button>
    </Tooltip>
  );
}

const TOOL_HINTS = {
  select: "Click ducts or manholes to add or remove them from the selection. Esc clears.",
  "select-box": "Drag a box to select everything inside it.",
  measure: "Click to add points, double-click to finish the measurement.",
  streetview: "Click a location to open street-level imagery in a new tab (viewing aid only).",
};
const toolHint = (tool) => (TOOL_HINTS[tool] ? t(TOOL_HINTS[tool]) : null);

/**
 * Map workspace shared by the operator and CRA portals: map, right-side tool
 * palette (tender 2.4.1 / 3.3.2 / 3.4.2), floating tool panels and an
 * optional work panel (children) for the active task.
 */
export const MapWorkspace = forwardRef(function MapWorkspace(
  { features, selection, onSelectionChange, taskTools = [], activeTask, onTask, children, symbologyModes, symbology, onSymbology, onIdentify, chat = true, hint },
  ref
) {
  const container = useRef(null);
  const ctrl = useRef(null);
  const [ready, setReady] = useState(false);
  const [tool, setTool] = useState("pan");
  const [panel, setPanel] = useState(null);
  const [history, setHistory] = useState({ canBack: false, canForward: false });
  const [pointer, setPointer] = useState(null);
  const [measure, setMeasure] = useState(null);
  const [identified, setIdentified] = useState(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [mapError, setMapError] = useState(null);
  const selRef = useRef(onSelectionChange);
  selRef.current = onSelectionChange;
  const idRef = useRef(onIdentify);
  idRef.current = onIdentify;

  useEffect(() => {
    const c = new MapController({
      container: container.current,
      onSelectionChange: (ids) => selRef.current?.(ids),
      onIdentify: (id) => {
        setIdentified(id);
        if (idRef.current) idRef.current(id);
        else setPanel("attributes");
      },
      onMeasure: (m) => setMeasure(m),
      onPointer: (p) => setPointer(p),
      onHistoryChange: setHistory,
      onReady: () => setReady(true),
    });
    ctrl.current = c;
    c.init({ ...appConfig.arcgis, basemap: appConfig.arcgis.basemap }).catch((e) => {
      if (!c.destroyed) setMapError(e.message);
    });
    return () => {
      c.destroy();
      ctrl.current = null;
    };
  }, []);

  useEffect(() => {
    if (ready && features) ctrl.current?.setData(features);
  }, [ready, features]);

  useEffect(() => {
    if (ready) ctrl.current?.setSelection(selection || []);
  }, [ready, selection]);

  useImperativeHandle(ref, () => ({
    zoomToAssets: (ids, opts) => ctrl.current?.zoomToAssets(ids, opts),
    flash: (ids) => ctrl.current?.flash(ids),
    showLocation: (c, l) => ctrl.current?.showLocation(c, l),
    zoomToRing: (r, l) => ctrl.current?.zoomToRing(r, l),
    get ready() {
      return ready;
    },
  }), [ready]);

  const chooseTool = useCallback((t) => {
    const next = tool === t ? "pan" : t;
    setTool(next);
    ctrl.current?.setTool(next);
    if (next === "measure") setPanel("measure");
  }, [tool]);

  const clear = useCallback(() => {
    ctrl.current?.clearSelection();
    ctrl.current?.clearMarkers();
    setTool("pan");
    ctrl.current?.setTool("pan");
  }, []);

  // Keyboard shortcuts (tender 3.4.13)
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "escape") clear();
      else if (k === "s") chooseTool("select");
      else if (k === "b") chooseTool("select-box");
      else if (k === "m") chooseTool("measure");
      else if (k === "f") ctrl.current?.goFullExtent();
      else if (k === "+" || k === "=") ctrl.current?.zoomIn();
      else if (k === "-") ctrl.current?.zoomOut();
      else if (k === "l") setPanel((p) => (p === "layers" ? null : "layers"));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chooseTool, clear]);

  const togglePanel = (p) => setPanel((cur) => (cur === p ? null : p));
  return (
    <div className="map-workspace">
      <div className="map-area">
        <div ref={container} className="map-canvas" />
        {mapError && <div className="map-hint" style={{ background: "var(--critical)" }}>{t("Map could not load: {error}", { error: tx(mapError) })}</div>}
        {!mapError && (toolHint(tool) || hint) && <div className="map-hint">{toolHint(tool) || hint}</div>}

        {panel === "layers" && <LayersPanel ctrl={ctrl} legend={features?.legend} symbologyModes={symbologyModes} symbology={symbology} onSymbology={onSymbology} onClose={() => setPanel(null)} />}
        {panel === "attr" && <SelectByAttributePanel ctrl={ctrl} onClose={() => setPanel(null)} />}
        {panel === "defq" && <DefinitionQueryPanel ctrl={ctrl} onClose={() => setPanel(null)} />}
        {panel === "xy" && <ZoomToXYPanel ctrl={ctrl} onClose={() => setPanel(null)} />}
        {panel === "search" && <SearchPanel ctrl={ctrl} onSelect={(ids) => onSelectionChange?.(ids)} onClose={() => setPanel(null)} />}
        {panel === "attributes" && <AttributesPanel ctrl={ctrl} features={features} selection={selection} identified={identified} onClose={() => setPanel(null)} />}
        {panel === "measure" && <MeasurePanel value={measure} onClear={() => { ctrl.current?.clearMeasurement(); setMeasure(null); }} onClose={() => { setPanel(null); if (tool === "measure") chooseTool("measure"); }} />}
        {chat && chatOpen && <ChatPanel ctrl={ctrl} onSelect={(ids) => onSelectionChange?.(ids)} onClose={() => setChatOpen(false)} />}

        {pointer && (
          <div className="map-statusbar num" aria-hidden="true">
            <span>{t("Lat {lat}, Long {lon}", { lat: pointer.lat.toFixed(6), lon: pointer.lon.toFixed(6) })}</span>
            {pointer.qng && <span>{t("QNG E {x}, N {y}", { x: pointer.qng.x.toFixed(1), y: pointer.qng.y.toFixed(1) })}</span>}
            {selection?.length > 0 && <span>{t("{n} selected", { n: selection.length })}</span>}
          </div>
        )}
      </div>

      {children}

      <nav className="palette" aria-label={t("Map tools")}>
        <PaletteButton icon={IconZoomIn} label={t("Zoom in")} keyHint="+" onClick={() => ctrl.current?.zoomIn()} />
        <PaletteButton icon={IconZoomOut} label={t("Zoom out")} keyHint="-" onClick={() => ctrl.current?.zoomOut()} />
        <PaletteButton icon={IconFullExtent} label={t("Full extent")} keyHint="F" onClick={() => ctrl.current?.goFullExtent()} />
        <PaletteButton icon={IconBack} className="flip-rtl" label={t("Previous extent")} disabled={!history.canBack} onClick={() => ctrl.current?.prevExtent()} />
        <PaletteButton icon={IconForward} className="flip-rtl" label={t("Next extent")} disabled={!history.canForward} onClick={() => ctrl.current?.nextExtent()} />
        <PaletteButton icon={IconPan} label={t("Pan / identify")} on={tool === "pan"} onClick={() => chooseTool("pan")} />
        <span className="sep" />
        <PaletteButton icon={IconSelect} label={t("Select")} keyHint="S" on={tool === "select"} onClick={() => chooseTool("select")} />
        <PaletteButton icon={IconBox} label={t("Select by box")} keyHint="B" on={tool === "select-box"} onClick={() => chooseTool("select-box")} />
        <PaletteButton icon={IconFilter} label={t("Select by attribute")} on={panel === "attr"} onClick={() => togglePanel("attr")} />
        <PaletteButton icon={IconClear} label={t("Unselect all")} keyHint="Esc" onClick={clear} />
        <PaletteButton icon={IconFlash} label={t("Flash selection")} disabled={!selection?.length} onClick={() => ctrl.current?.flash(selection)} />
        <span className="sep" />
        <PaletteButton icon={IconLayers} label={t("Layers & legend")} keyHint="L" on={panel === "layers"} onClick={() => togglePanel("layers")} />
        <PaletteButton icon={IconAdjust} label={t("Definition query")} on={panel === "defq"} onClick={() => togglePanel("defq")} />
        <PaletteButton icon={IconTable} label={t("Attributes")} on={panel === "attributes"} onClick={() => togglePanel("attributes")} />
        <PaletteButton icon={IconSearch} label={t("Search (PIN, building, project, feature)")} on={panel === "search"} onClick={() => togglePanel("search")} />
        <PaletteButton icon={IconXY} label={t("Zoom to XY")} on={panel === "xy"} onClick={() => togglePanel("xy")} />
        <PaletteButton icon={IconMeasure} label={t("Measure distance")} keyHint="M" on={tool === "measure"} onClick={() => chooseTool("measure")} />
        <PaletteButton icon={IconStreetView} label={t("Street View (opens new tab)")} on={tool === "streetview"} onClick={() => chooseTool("streetview")} />
        {taskTools.length > 0 && <span className="sep" />}
        {taskTools.map((t) => (
          <PaletteButton key={t.id} icon={t.icon} label={t.label} className="task" on={activeTask === t.id} onClick={() => onTask?.(activeTask === t.id ? null : t.id)} />
        ))}
        {chat && (
          <>
            <span className="sep" />
            <PaletteButton icon={IconChat} label={t("Ask the DMS assistant")} on={chatOpen} onClick={() => setChatOpen((o) => !o)} />
          </>
        )}
      </nav>
    </div>
  );
});
