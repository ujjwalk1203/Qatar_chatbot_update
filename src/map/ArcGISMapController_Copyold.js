// ArcGIS Maps SDK for JavaScript implementation of the DMS map.
//
// React components never touch the SDK directly - they call this controller
// (zoom, select, query, flash...) and receive callbacks. The prototype feeds
// it client-side features built from the demo store; for production replace
// _makeFeatureLayer() with FeatureLayer({ url }) pointing at the Utility
// Network feature services (structure lines / structure junctions) published
// from CRA's ArcGIS Enterprise, and keep the rest.

import esriConfig from "@arcgis/core/config";
import * as intl from "@arcgis/core/intl";
import { getLang } from "../i18n/index.js";
import ArcGISMap from "@arcgis/core/Map";
import MapView from "@arcgis/core/views/MapView";
import Basemap from "@arcgis/core/Basemap";
import TileLayer from "@arcgis/core/layers/TileLayer";
import VectorTileLayer from "@arcgis/core/layers/VectorTileLayer";
import FeatureLayer from "@arcgis/core/layers/FeatureLayer";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";
import Graphic from "@arcgis/core/Graphic";
import Point from "@arcgis/core/geometry/Point";
import Polyline from "@arcgis/core/geometry/Polyline";
import Polygon from "@arcgis/core/geometry/Polygon";
import Extent from "@arcgis/core/geometry/Extent";
import SpatialReference from "@arcgis/core/geometry/SpatialReference";
import * as projection from "@arcgis/core/geometry/projection";
import * as webMercatorUtils from "@arcgis/core/geometry/support/webMercatorUtils";
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import SketchViewModel from "@arcgis/core/widgets/Sketch/SketchViewModel";
import "@arcgis/core/assets/esri/themes/light/main.css";

import { pathLengthMeters } from "../domain/geo.js";
import { DUCT_FIELDS, MH_FIELDS } from "./fields.js";

const WGS84 = { wkid: 4326 };
const SELECT_COLOR = [0, 214, 255, 0.85];

export class ArcGISMapController {
  constructor({ container, onSelectionChange, onIdentify, onMeasure, onPointer, onHistoryChange, onReady }) {
    this.container = container;
    this.cb = { onSelectionChange, onIdentify, onMeasure, onPointer, onHistoryChange, onReady };
    this.selection = new Set();
    this.index = new Map(); // assetId -> { kind, coords }
    this.tool = "pan";
    this.history = [];
    this.historyIdx = -1;
    this.navigatingHistory = false;
    this.defs = { ducts: null, manholes: null };
    this.visible = { ducts: true, manholes: true, projects: true, buildings: false };
    this.destroyed = false;
    this.handles = [];
  }

  async init({ center, zoom, basemap, apiKey, assetsPath }) {
    if (assetsPath) esriConfig.assetsPath = assetsPath;
    if (apiKey) esriConfig.apiKey = apiKey;

    this.projectsLayer = new GraphicsLayer({ id: "projects", title: "CRA projects", visible: this.visible.projects });
    this.buildingsLayer = new GraphicsLayer({ id: "buildings", title: "Buildings (blue plates)", visible: this.visible.buildings });
    this.selectionLayer = new GraphicsLayer({ id: "selection", title: "Selection", listMode: "hide" });
    this.flashLayer = new GraphicsLayer({ id: "flash", listMode: "hide" });
    this.markerLayer = new GraphicsLayer({ id: "marker", listMode: "hide" });
    this.sketchLayer = new GraphicsLayer({ id: "sketch", listMode: "hide" });

    // SDK texts (attribution, number formats) follow the app language; the
    // map itself is never mirrored.
    try {
      intl.setLocale(getLang());
    } catch {
      /* locale not supported by this SDK build */
    }

    this.map = new ArcGISMap({
      basemap: this._basemap(basemap),
      layers: [this.projectsLayer, this.buildingsLayer, this.selectionLayer],
    });
    this.view = new MapView({
      container: this.container,
      map: this.map,
      center,
      zoom,
      ui: { components: ["attribution"] },
      constraints: { minZoom: 11, maxZoom: 21, rotationEnabled: false },
    });
    try {
      this.view.popupEnabled = false;
    } catch {
      /* older SDK versions */
    }
    await this.view.when();
    if (this.destroyed) return;

    this.map.addMany([this.flashLayer, this.markerLayer, this.sketchLayer]);

    this.sketch = new SketchViewModel({
      view: this.view,
      layer: this.sketchLayer,
      polylineSymbol: { type: "simple-line", color: [255, 72, 0, 1], width: 2.5, style: "short-dash" },
      polygonSymbol: { type: "simple-fill", color: [0, 214, 255, 0.12], outline: { color: [0, 150, 200, 1], width: 1.5 } },
      updateOnGraphicClick: false,
    });
    this.handles.push(this.sketch.on("create", (e) => this._onSketch(e)));
    this.handles.push(this.view.on("click", (e) => this._onClick(e)));
    this.handles.push(
      this.view.on("pointer-move", (e) => {
        const p = this.view.toMap({ x: e.x, y: e.y });
        if (!p) return;
        const g = webMercatorUtils.webMercatorToGeographic(p);
        this.cb.onPointer?.({ lon: g.x, lat: g.y, qng: this._toQng(g) });
      })
    );
    this.handles.push(reactiveUtils.when(() => this.view?.stationary, () => this._recordExtent()));
    projection.load().catch(() => {}); // for Zoom-to-XY in Qatar National Grid
    this.cb.onReady?.();
  }

  _basemap(cfg) {
    if (cfg?.type === "tile" && cfg.url) return new Basemap({ baseLayers: [new TileLayer({ url: cfg.url })], title: "Qatar National GISNet" });
    if (cfg?.type === "vector-tile" && cfg.url) return new Basemap({ baseLayers: [new VectorTileLayer({ url: cfg.url })], title: "Qatar National GISNet" });
    return cfg?.id || "osm";
  }

  // ---------- data ----------
  setData(features) {
    if (!this.map) return;
    this.index.clear();
    for (const d of features.ducts) this.index.set(d.assetId, { kind: "duct", coords: d.coords });
    for (const m of features.manholes) this.index.set(m.assetId, { kind: "manhole", coords: m.coords });

    for (const key of ["ductLayer", "mhLayer"]) if (this[key]) this.map.remove(this[key]);
    this.ductLayer = this._makeFeatureLayer("ducts", "Duct spans", "polyline", features.ducts, DUCT_FIELDS, this._lineRenderer(features.legend.ducts));
    this.mhLayer = this._makeFeatureLayer("manholes", "Manholes & joint boxes", "point", features.manholes, MH_FIELDS, this._pointRenderer(features.legend.manholes));
    this.ductLayer.labelingInfo = [
      {
        labelExpressionInfo: { expression: "$feature.assetId" },
        labelPlacement: "center-along",
        symbol: { type: "text", color: "#3a3a3a", haloColor: "white", haloSize: 1, font: { size: 8 } },
        minScale: 2500,
      },
    ];
    this.mhLayer.labelingInfo = [
      {
        labelExpressionInfo: { expression: "$feature.assetId" },
        labelPlacement: "above-center",
        symbol: { type: "text", color: "#1f2328", haloColor: "white", haloSize: 1.2, font: { size: 8, weight: "bold" } },
        minScale: 6000,
      },
    ];
    const at = this.map.layers.indexOf(this.selectionLayer);
    this.map.add(this.ductLayer, at);
    this.map.add(this.mhLayer, at + 1);

    this.projectsLayer.removeAll();
    this.projectsLayer.addMany(
      features.projects.map(
        (p) =>
          new Graphic({
            geometry: new Polygon({ rings: [p.ring], spatialReference: WGS84 }),
            symbol: { type: "simple-fill", color: [...hexToRgb(p.color), 0.08], outline: { color: p.color, width: 1.5, style: "dash" } },
            attributes: { projectId: p.projectId, name: p.name, stage: p.stage },
          })
      )
    );
    this.buildingsLayer.removeAll();
    this.buildingsLayer.addMany(
      features.buildings.map(
        (b) =>
          new Graphic({
            geometry: new Point({ x: b.coords[0], y: b.coords[1], spatialReference: WGS84 }),
            symbol: { type: "simple-marker", style: "square", size: 7, color: [24, 79, 149, 0.9], outline: { color: "white", width: 1 } },
            attributes: { ...b },
          })
      )
    );
    if (!this.fullExtent) this.fullExtent = this._extentOf([...features.ducts, ...features.manholes].flatMap((f) => (Array.isArray(f.coords[0]) ? f.coords : [f.coords])));
    this._drawSelection();
  }

  _makeFeatureLayer(id, title, geometryType, items, fieldDefs, renderer) {
    const source = items.map(
      (f, i) =>
        new Graphic({
          geometry:
            geometryType === "polyline"
              ? new Polyline({ paths: [f.coords], spatialReference: WGS84 })
              : new Point({ x: f.coords[0], y: f.coords[1], spatialReference: WGS84 }),
          attributes: { ObjectID: i + 1, ...f.attributes },
        })
    );
    return new FeatureLayer({
      id,
      title,
      source,
      objectIdField: "ObjectID",
      fields: [{ name: "ObjectID", type: "oid" }, ...fieldDefs.map(([name, type]) => ({ name, type, alias: name }))],
      geometryType,
      spatialReference: WGS84,
      renderer,
      outFields: ["*"],
      popupEnabled: false,
      labelsVisible: true,
      visible: this.visible[id],
      definitionExpression: this.defs[id] || null,
    });
  }

  _lineRenderer(items) {
    return {
      type: "unique-value",
      field: "sym",
      defaultSymbol: { type: "simple-line", color: "#9e9e9e", width: 3 },
      uniqueValueInfos: items.map((it) => ({ value: it.value, label: it.label, symbol: { type: "simple-line", color: it.color, width: it.width, style: it.style, cap: "round" } })),
    };
  }

  _pointRenderer(items) {
    return {
      type: "unique-value",
      field: "sym",
      defaultSymbol: { type: "simple-marker", size: 9, color: "white", outline: { color: "#333", width: 1.2 } },
      uniqueValueInfos: items.map((it) => ({ value: it.value, label: it.label, symbol: { type: "simple-marker", size: 10, color: it.color, outline: { color: it.outline, width: 1.4 } } })),
    };
  }

  // ---------- layers ----------
  getLayers() {
    return [
      { id: "manholes", title: "Manholes & joint boxes", visible: this.visible.manholes },
      { id: "ducts", title: "Duct spans", visible: this.visible.ducts },
      { id: "projects", title: "CRA projects", visible: this.visible.projects },
      { id: "buildings", title: "Buildings (blue plates)", visible: this.visible.buildings },
    ];
  }

  setLayerVisible(id, visible) {
    this.visible[id] = visible;
    const layer = { ducts: this.ductLayer, manholes: this.mhLayer, projects: this.projectsLayer, buildings: this.buildingsLayer }[id];
    if (layer) layer.visible = visible;
  }

  async setDefinitionExpression(layerId, expr) {
    const layer = layerId === "ducts" ? this.ductLayer : this.mhLayer;
    if (expr) {
      await layer.queryFeatureCount({ where: expr }); // throws on an invalid expression
    }
    this.defs[layerId] = expr || null;
    layer.definitionExpression = expr || null;
  }

  // ---------- tools ----------
  setTool(tool) {
    this.sketch?.cancel();
    this.tool = tool;
    if (tool === "select-box") this.sketch.create("rectangle");
    if (tool === "measure") {
      this.sketchLayer.removeAll();
      this.sketch.create("polyline");
    }
    if (this.container) this.container.style.cursor = tool === "select" || tool === "streetview" ? "crosshair" : "";
  }

  async _onClick(event) {
    if (this.tool === "select-box" || this.tool === "measure") return;
    if (this.tool === "streetview") {
      const g = webMercatorUtils.webMercatorToGeographic(event.mapPoint);
      // Viewing aid only - Street View is opened in a new tab, never embedded (tender 3.3.2 note)
      window.open(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${g.y.toFixed(6)},${g.x.toFixed(6)}`, "_blank", "noopener");
      return;
    }
    const res = await this.view.hitTest(event, { include: [this.mhLayer, this.ductLayer].filter(Boolean) });
    const hit = res.results.find((r) => r.type === "graphic" && r.graphic?.attributes?.assetId);
    const id = hit?.graphic.attributes.assetId;
    if (this.tool === "select") {
      if (!id) return;
      if (this.selection.has(id)) this.selection.delete(id);
      else this.selection.add(id);
      this._selectionChanged();
    } else if (id) {
      this.cb.onIdentify?.(id);
    }
  }

  async _onSketch(e) {
    if (e.state !== "complete") return;
    const geom = e.graphic.geometry;
    if (this.tool === "select-box") {
      this.sketchLayer.remove(e.graphic);
      const area = geom.spatialReference?.isWebMercator ? webMercatorUtils.webMercatorToGeographic(geom) : geom;
      const ids = [];
      for (const layer of [this.ductLayer, this.mhLayer]) {
        if (!layer?.visible) continue;
        const { features } = await layer.queryFeatures({ geometry: area, spatialRelationship: "intersects", outFields: ["assetId"], returnGeometry: false });
        ids.push(...features.map((f) => f.attributes.assetId));
      }
      ids.forEach((id) => this.selection.add(id));
      this._selectionChanged();
      this.sketch.create("rectangle"); // stay in box mode
    }
    if (this.tool === "measure") {
      const geo = geom.spatialReference?.isWebMercator ? webMercatorUtils.webMercatorToGeographic(geom) : geom;
      const meters = geo.paths.reduce((s, path) => s + pathLengthMeters(path), 0);
      const last = geom.paths.at(-1).at(-1);
      this.sketchLayer.add(
        new Graphic({
          geometry: new Point({ x: last[0], y: last[1], spatialReference: geom.spatialReference }),
          symbol: { type: "text", text: meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters.toFixed(1)} m`, color: "#a33b00", haloColor: "white", haloSize: 2, font: { size: 11, weight: "bold" }, yoffset: 10 },
        })
      );
      this.cb.onMeasure?.(meters);
    }
  }

  clearMeasurement() {
    this.sketchLayer?.removeAll();
  }

  // ---------- selection ----------
  setSelection(ids) {
    this.selection = new Set(ids);
    this._selectionChanged(false);
  }

  clearSelection() {
    this.selection.clear();
    this._selectionChanged();
  }

  _selectionChanged(notify = true) {
    this._drawSelection();
    if (notify) this.cb.onSelectionChange?.([...this.selection]);
  }

  _drawSelection() {
    if (!this.selectionLayer) return;
    this.selectionLayer.removeAll();
    for (const id of this.selection) {
      const g = this._graphicFor(id, "select");
      if (g) this.selectionLayer.add(g);
    }
  }

  _graphicFor(id, purpose) {
    const f = this.index.get(id);
    if (!f) return null;
    const color = purpose === "flash" ? [255, 230, 0, 1] : SELECT_COLOR;
    if (f.kind === "duct") {
      return new Graphic({ geometry: new Polyline({ paths: [f.coords], spatialReference: WGS84 }), symbol: { type: "simple-line", color, width: purpose === "flash" ? 12 : 10, cap: "round" } });
    }
    return new Graphic({
      geometry: new Point({ x: f.coords[0], y: f.coords[1], spatialReference: WGS84 }),
      symbol: { type: "simple-marker", size: purpose === "flash" ? 26 : 20, color: [0, 0, 0, 0], outline: { color, width: 4 } },
    });
  }

  async selectByAttribute(layerId, where, mode = "new") {
    const layer = layerId === "ducts" ? this.ductLayer : this.mhLayer;
    const { features } = await layer.queryFeatures({ where, outFields: ["assetId"], returnGeometry: false });
    const ids = features.map((f) => f.attributes.assetId);
    if (mode === "new") this.selection = new Set(ids);
    else if (mode === "add") ids.forEach((id) => this.selection.add(id));
    else if (mode === "remove") ids.forEach((id) => this.selection.delete(id));
    this._selectionChanged();
    return ids;
  }

  // ---------- navigation ----------
  zoomIn() {
    this.view?.goTo({ zoom: this.view.zoom + 1 });
  }
  zoomOut() {
    this.view?.goTo({ zoom: this.view.zoom - 1 });
  }
  goFullExtent() {
    if (this.fullExtent) this.view.goTo(this.fullExtent.clone().expand(1.15));
  }

  _recordExtent() {
    if (!this.view?.extent) return;
    if (this.navigatingHistory) {
      this.navigatingHistory = false;
      return;
    }
    const ext = this.view.extent.clone();
    const last = this.history[this.historyIdx];
    if (last && last.equals(ext)) return;
    this.history = this.history.slice(0, this.historyIdx + 1);
    this.history.push(ext);
    if (this.history.length > 50) this.history.shift();
    this.historyIdx = this.history.length - 1;
    this._emitHistory();
  }

  _emitHistory() {
    this.cb.onHistoryChange?.({ canBack: this.historyIdx > 0, canForward: this.historyIdx < this.history.length - 1 });
  }

  prevExtent() {
    if (this.historyIdx <= 0) return;
    this.historyIdx--;
    this.navigatingHistory = true;
    this.view.goTo(this.history[this.historyIdx]);
    this._emitHistory();
  }

  nextExtent() {
    if (this.historyIdx >= this.history.length - 1) return;
    this.historyIdx++;
    this.navigatingHistory = true;
    this.view.goTo(this.history[this.historyIdx]);
    this._emitHistory();
  }

  async zoomToAssets(ids, { flash = true } = {}) {
    const geoms = ids.map((id) => this._graphicFor(id, "select")?.geometry).filter(Boolean);
    if (!geoms.length) return false;
    if (geoms.length === 1 && geoms[0].type === "point") await this.view.goTo({ target: geoms[0], zoom: 19 });
    else await this.view.goTo({ target: geoms }, { duration: 700 });
    if (this.view.zoom > 19) this.view.zoom = 19;
    if (flash) this.flash(ids);
    return true;
  }

  flash(ids) {
    const graphics = ids.map((id) => this._graphicFor(id, "flash")).filter(Boolean);
    this.flashLayer.removeAll();
    this.flashLayer.addMany(graphics);
    let n = 0;
    clearInterval(this._flashTimer);
    this._flashTimer = setInterval(() => {
      this.flashLayer.visible = !this.flashLayer.visible;
      if (++n >= 8) {
        clearInterval(this._flashTimer);
        this.flashLayer.removeAll();
        this.flashLayer.visible = true;
      }
    }, 220);
  }

  async zoomToXY({ x, y, sr }) {
    let lon = Number(x);
    let lat = Number(y);
    if (sr === "QNG") {
      await projection.load();
      const p = projection.project(new Point({ x: Number(x), y: Number(y), spatialReference: { wkid: 2932 } }), SpatialReference.WGS84);
      lon = p.x;
      lat = p.y;
    }
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error("Those coordinates are not valid.");
    this.showLocation([lon, lat], sr === "QNG" ? `E ${x}, N ${y}` : `${lat.toFixed(6)}, ${lon.toFixed(6)}`);
    return { lon, lat };
  }

  showLocation([lon, lat], label = "") {
    const pt = new Point({ x: lon, y: lat, spatialReference: WGS84 });
    this.markerLayer.removeAll();
    this.markerLayer.addMany([
      new Graphic({ geometry: pt, symbol: { type: "simple-marker", style: "diamond", size: 16, color: [138, 21, 56, 0.95], outline: { color: "white", width: 2 } } }),
      new Graphic({ geometry: pt, symbol: { type: "text", text: label, color: "#8A1538", haloColor: "white", haloSize: 2, font: { size: 10, weight: "bold" }, yoffset: 16 } }),
    ]);
    this.view.goTo({ target: pt, zoom: 19 });
  }

  zoomToRing(ring, label = "") {
    const poly = new Polygon({ rings: [ring], spatialReference: WGS84 });
    this.markerLayer.removeAll();
    this.markerLayer.add(new Graphic({ geometry: poly, symbol: { type: "simple-fill", color: [138, 21, 56, 0.08], outline: { color: [138, 21, 56, 1], width: 3 } } }));
    if (label) this.markerLayer.add(new Graphic({ geometry: poly.centroid, symbol: { type: "text", text: label, color: "#8A1538", haloColor: "white", haloSize: 2, font: { size: 11, weight: "bold" } } }));
    this.view.goTo(poly.extent.expand(1.3));
  }

  clearMarkers() {
    this.markerLayer?.removeAll();
  }

  _toQng(g) {
    try {
      if (!projection.isLoaded()) return null;
      const p = projection.project(new Point({ x: g.x, y: g.y, spatialReference: WGS84 }), new SpatialReference({ wkid: 2932 }));
      return p ? { x: p.x, y: p.y } : null;
    } catch {
      return null;
    }
  }

  _extentOf(coords) {
    let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
    for (const [x, y] of coords) {
      xmin = Math.min(xmin, x); ymin = Math.min(ymin, y); xmax = Math.max(xmax, x); ymax = Math.max(ymax, y);
    }
    return new Extent({ xmin, ymin, xmax, ymax, spatialReference: WGS84 });
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this._flashTimer);
    this.handles.forEach((h) => h?.remove?.());
    this.sketch?.destroy();
    this.view?.destroy();
    this.view = null;
    this.map = null;
  }
}

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
