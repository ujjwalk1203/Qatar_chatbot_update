import { STATUS } from "../domain/constants.js";
import { slaState } from "../domain/requests.js";
import { formatDuration } from "../domain/dates.js";
import { IconGood, IconBad, IconClock, IconWarning, IconInfo, IconSla } from "./icons.js";
import { t, tx } from "../i18n/index.js";
import { formatDateTime } from "../domain/dates.js";

const TONE_ICON = { good: IconGood, critical: IconBad, warning: IconWarning, serious: IconWarning, info: IconInfo, neutral: IconClock };

// Status colour is always paired with an icon and a label
export function StatusBadge({ status }) {
  const s = STATUS[status] || { label: status, tone: "neutral" };
  const Icon = TONE_ICON[s.tone] || IconInfo;
  return (
    <span className={`badge ${s.tone}`}>
      <Icon size={13} aria-hidden="true" />
      {STATUS[status] ? t(s.label) : status}
    </span>
  );
}

export function SlaBadge({ request, rules, compact = false }) {
  const sla = slaState(request, rules);
  if (!sla) return null;
  const tone = sla.state === "breached" ? "critical" : sla.state === "due-soon" ? "warning" : "outline";
  const text = sla.state === "breached" ? t("Overdue {time}", { time: formatDuration(sla.hoursLeft) }) : t("{time} left", { time: formatDuration(sla.hoursLeft) });
  const kind = t(sla.kind);
  return (
    <span className={`badge ${tone}`} title={t("{kind} due {date}", { kind, date: formatDateTime(sla.due) })}>
      <IconSla size={13} aria-hidden="true" />
      {compact ? text : `${kind}: ${text}`}
    </span>
  );
}

export function ErrorBox({ error, title }) {
  if (!error) return null;
  return (
    <div className="alert critical" role="alert">
      <IconBad size={18} style={{ flex: "none" }} />
      <div>
        <strong>{title || tx(error.message)}</strong>
        {error.details?.length > 0 && (
          <ul>
            {error.details.map((d, i) => (
              <li key={i}>{tx(d)}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function Notice({ tone = "info", children }) {
  const Icon = tone === "good" ? IconGood : tone === "critical" ? IconBad : tone === "warning" ? IconWarning : IconInfo;
  return (
    <div className={`alert ${tone}`}>
      <Icon size={18} style={{ flex: "none" }} />
      <div>{children}</div>
    </div>
  );
}

export function ProgressStepper({ steps, current }) {
  return (
    <div className="stepper" aria-label={t("Progress: {step}", { step: steps[current] ?? t("complete") })}>
      {steps.map((s, i) => (
        <span key={s} style={{ display: "contents" }}>
          {i > 0 && <span className={`bar ${i <= current ? "done" : ""}`} />}
          <span className={`step ${i < current ? "done" : i === current ? "current" : ""}`}>
            <span className="dot">{i < current ? "✓" : i + 1}</span>
            {s}
          </span>
        </span>
      ))}
    </div>
  );
}
