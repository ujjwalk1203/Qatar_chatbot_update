import { t } from "../../i18n/index.js";

// Sign-in page artwork: a small duct network that draws itself like a plan,
// in the three lifecycle states the DMS tracks. In-service spans carry light
// pulses (fibre); design spans are dashed. Decorative only (aria-hidden).
// With "reduce motion" switched on, the finished drawing is shown without animation.

// Manholes (joint boxes) - x, y and when the duct reaches them (s)
const MH = {
  A: [24, 232, 0.2], B: [110, 214, 0.45], C: [200, 192, 0.7], D: [290, 162, 0.95], E: [380, 122, 1.2], F: [432, 100, 1.45],
  C2: [190, 110, 1.1], C3: [183, 52, 1.35], D2: [299, 240, 1.3], B2: [102, 140, 0.95], B3: [97, 72, 1.2], K: [278, 40, 1.75], E2: [372, 42, 1.9],
};
// Duct spans: from, to, lifecycle, start of the draw (s)
const SPANS = [
  ["A", "B", "ipl", 0.0], ["B", "C", "ipl", 0.25], ["C", "D", "ipl", 0.5], ["D", "E", "ipl", 0.75], ["E", "F", "ipl", 1.0],
  ["C", "C2", "ipl", 0.75], ["C2", "C3", "ipl", 1.0], ["D", "D2", "ipl", 1.0],
  ["B", "B2", "pda", 0.6], ["B2", "B3", "pda", 0.85], ["C3", "K", "pda", 1.35],
  ["E", "E2", "pla", 1.6], ["K", "E2", "pla", 1.7],
];
// Streets under the ducts
const STREETS = [
  "M-10 236 L110 214 L200 192 L290 162 L380 122 L450 92",
  "M210 270 L200 192 L190 110 L182 -10",
  "M114 270 L110 214 L102 140 L95 -10",
  "M303 270 L290 162 L278 40 L274 -10",
  "M392 270 L380 122 L372 42 L368 -10",
  "M-10 76 L97 72 L183 52 L278 40 L372 42 L450 34",
];
// Light pulses along in-service routes: path, duration, delay (s)
const PULSES = [
  ["M24 232 L110 214 L200 192 L290 162 L380 122 L432 100", 6, 2.2],
  ["M200 192 L190 110 L183 52", 3.6, 3.6],
  ["M290 162 L299 240", 2.6, 4.6],
];

const line = (a, b) => `M${MH[a][0]} ${MH[a][1]} L${MH[b][0]} ${MH[b][1]}`;

export function LoginNetworkArt() {
  const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  return (
    <figure className="login-net">
      <svg viewBox="0 0 440 260" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <filter id="net-glow" x="-200%" y="-200%" width="500%" height="500%">
            <feGaussianBlur stdDeviation="2.4" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g className="net-streets">
          {STREETS.map((d) => <path key={d} d={d} />)}
        </g>
        {SPANS.map(([a, b, kind, delay]) => (
          <path key={a + b} className={`net-duct ${kind}`} d={line(a, b)} pathLength={kind === "pla" ? undefined : 1} style={{ "--d": `${delay}s` }} />
        ))}
        {Object.entries(MH).map(([id, [x, y, delay]]) => (
          <rect key={id} className="net-mh" x={x - 4} y={y - 4} width="8" height="8" rx="1.5" style={{ "--d": `${delay}s` }} />
        ))}
        {!reduce &&
          PULSES.map(([d, dur, begin]) => (
            <circle key={d} className="net-pulse" r="3" filter="url(#net-glow)" opacity="0">
              <animateMotion dur={`${dur}s`} begin={`${begin}s`} repeatCount="indefinite" path={d} keyPoints="0;1;1" keyTimes="0;0.6;1" calcMode="linear" />
              <animate attributeName="opacity" dur={`${dur}s`} begin={`${begin}s`} repeatCount="indefinite" values="0;1;1;0;0" keyTimes="0;0.04;0.56;0.6;1" />
            </circle>
          ))}
      </svg>
      <figcaption className="login-net-legend">
        <span><svg viewBox="0 0 26 8" aria-hidden="true"><path className="net-duct ipl still" d="M1 4 H25" /><circle className="net-pulse" cx="17" cy="4" r="2.4" /></svg>{t("In service")}</span>
        <span><svg viewBox="0 0 26 8" aria-hidden="true"><path className="net-duct pda still" d="M1 4 H25" /></svg>{t("Under construction")}</span>
        <span><svg viewBox="0 0 26 8" aria-hidden="true"><path className="net-duct pla still" d="M1 4 H25" /></svg>{t("In design")}</span>
      </figcaption>
    </figure>
  );
}
