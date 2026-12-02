import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isRtl } from "../i18n/index.js";

const SHOW_DELAY = 250; // ms before the first tooltip appears
const AUTO_HIDE = 4000; // ms the label stays visible while hovering; set 3000–5000 as preferred
const WARM_WINDOW = 400; // ms after hiding during which the next tooltip appears instantly
const GAP = 10; // px between the anchor and the tooltip
const MARGIN = 8; // px kept clear of the viewport edge

let lastHiddenAt = 0;

/**
 * Hover / focus tooltip rendered in a portal on document.body with fixed
 * positioning, so it is never clipped by a scrolling or overflow-hidden
 * parent (e.g. the right-side map tool palette).
 *
 * Wraps its child in a span so it also works for disabled buttons, which do
 * not fire mouse events themselves. The tooltip is visual only (aria-hidden);
 * give the child its own accessible name (aria-label) and, for shortcuts,
 * aria-keyshortcuts.
 */
export function Tooltip({ label, keyHint, placement: preferred = "start", children }) {
  // "start"/"end" follow the reading direction: in Arabic the tool palette sits
  // on the left of the map, so its tooltips open to the right.
  const placement = preferred === "start" ? (isRtl() ? "right" : "left") : preferred === "end" ? (isRtl() ? "left" : "right") : preferred;
  const anchor = useRef(null);
  const tipEl = useRef(null);
  const timer = useRef(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const id = useId();

  const show = useCallback(() => {
    clearTimeout(timer.current);
    const warm = Date.now() - lastHiddenAt < WARM_WINDOW;
    timer.current = setTimeout(() => setOpen(true), warm ? 0 : SHOW_DELAY);
  }, []);

  const hide = useCallback(() => {
    clearTimeout(timer.current);
    setOpen((was) => {
      if (was) lastHiddenAt = Date.now();
      return false;
    });
    setPos(null);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Auto-hide after AUTO_HIDE ms even if the pointer stays on the tool.
  // Moving off and back onto the tool (mouseenter) shows it again.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(hide, AUTO_HIDE);
    return () => clearTimeout(t);
  }, [open, hide]);

  // Position next to the anchor, flipping sides and clamping to the viewport.
  useLayoutEffect(() => {
    if (!open || !anchor.current || !tipEl.current) return;
    const a = anchor.current.getBoundingClientRect();
    const t = tipEl.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let side = placement;
    if (side === "left" && a.left - GAP - t.width < MARGIN) side = "right";
    else if (side === "right" && a.right + GAP + t.width > vw - MARGIN) side = "left";
    const left = side === "left" ? a.left - GAP - t.width : a.right + GAP;
    const top = Math.min(Math.max(a.top + a.height / 2 - t.height / 2, MARGIN), vh - t.height - MARGIN);
    setPos({ left, top, side });
  }, [open, placement, label, keyHint]);

  // Hide when the page scrolls/resizes under it or Esc is pressed.
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && hide();
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, hide]);

  if (!label) return children;

  return (
    <>
      <span
        ref={anchor}
        className="tip-anchor"
        // Touch taps do not open the tooltip (it would cover the panel the tap opens);
        // mouse hover and keyboard focus still do.
        onPointerEnter={(e) => e.pointerType !== "touch" && show()}
        onPointerLeave={hide}
        onFocus={(e) => {
          try {
            if (!e.target.matches(":focus-visible")) return;
          } catch {
            /* old browser: show anyway */
          }
          show();
        }}
        onBlur={hide}
        onPointerDown={hide}
      >
        {children}
      </span>
      {open &&
        createPortal(
          <div
            ref={tipEl}
            id={id}
            role="tooltip"
            aria-hidden="true"
            className={`tooltip ${pos ? `tooltip-${pos.side} is-visible` : ""}`}
            style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
          >
            <span>{label}</span>
            {keyHint && <kbd>{keyHint}</kbd>}
          </div>,
          document.body
        )}
    </>
  );
}
