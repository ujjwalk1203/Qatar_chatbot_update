import { useMemo, useState } from "react";
import { IconDown, IconUp, IconSort } from "./icons.js";
import { t, getLang } from "../i18n/index.js";

/**
 * Sortable table with Excel-style per-column filters.
 * columns: [{ key, label, render?(row), value?(row), filter?: "text" | "select" | false, align? }]
 */
export function DataTable({
  columns,
  rows,
  rowKey = "id",
  onRowClick,
  selectable = false,
  selected = [],
  onSelectedChange,
  emptyText,
  initialSort,
  maxHeight,
}) {
  const [sort, setSort] = useState(initialSort || null);
  const [filters, setFilters] = useState({});

  const valueOf = (col, row) => (col.value ? col.value(row) : row[col.key]);

  const options = useMemo(() => {
    const o = {};
    for (const c of columns)
      if (c.filter === "select")
        o[c.key] = [...new Set(rows.map((r) => String(valueOf(c, r) ?? "")))]
          .filter(Boolean)
          .sort();
    return o;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, rows]);

  const shown = useMemo(() => {
    let out = rows.filter((r) =>
      columns.every((c) => {
        const f = filters[c.key];
        if (!f) return true;
        const v = String(valueOf(c, r) ?? "").toLowerCase();
        return c.filter === "select"
          ? v === f.toLowerCase()
          : v.includes(f.toLowerCase());
      })
    );
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col) {
        out = [...out].sort((a, b) => {
          const va = valueOf(col, a);
          const vb = valueOf(col, b);
          const cmp =
            typeof va === "number" && typeof vb === "number"
              ? va - vb
              : String(va ?? "").localeCompare(String(vb ?? ""), getLang(), {
                  numeric: true,
                });
          return sort.dir === "asc" ? cmp : -cmp;
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, columns, filters, sort]);

  const hasFilters = columns.some((c) => c.filter);
  const allSelected =
    shown.length > 0 && shown.every((r) => selected.includes(r[rowKey]));
  const toggle = (id) =>
    onSelectedChange?.(
      selected.includes(id)
        ? selected.filter((x) => x !== id)
        : [...selected, id]
    );

  return (
    <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined}>
      <table className="data">
        <thead>
          <tr>
            {selectable && (
              <th style={{ width: 32 }}>
                <input
                  type="checkbox"
                  aria-label={t("Select all")}
                  checked={allSelected}
                  onChange={() =>
                    onSelectedChange?.(
                      allSelected ? [] : shown.map((r) => r[rowKey])
                    )
                  }
                />
              </th>
            )}
            {columns.map((c) => (
              <th
                key={c.key}
                style={{ textAlign: c.align || "start" }}
                aria-sort={
                  sort?.key === c.key
                    ? sort.dir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
              >
                {c.sortable === false ? (
                  c.label
                ) : (
                  <button
                    onClick={() =>
                      setSort((s) =>
                        s?.key === c.key
                          ? {
                              key: c.key,
                              dir: s.dir === "asc" ? "desc" : "asc",
                            }
                          : { key: c.key, dir: "asc" }
                      )
                    }
                  >
                    {c.label}
                    {sort?.key === c.key ? (
                      sort.dir === "asc" ? (
                        <IconUp size={12} />
                      ) : (
                        <IconDown size={12} />
                      )
                    ) : (
                      <IconSort size={12} opacity={0.4} />
                    )}
                  </button>
                )}
              </th>
            ))}
          </tr>
          {hasFilters && (
            <tr className="filter-row">
              {selectable && <th />}
              {columns.map((c) => (
                <th key={c.key}>
                  {c.filter === "select" ? (
                    <select
                      className="input"
                      aria-label={t("Filter {column}", { column: c.label })}
                      value={filters[c.key] || ""}
                      onChange={(e) =>
                        setFilters((f) => ({ ...f, [c.key]: e.target.value }))
                      }
                    >
                      <option value="">{t("All")}</option>
                      {options[c.key].map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : c.filter === "text" ? (
                    <input
                      className="input"
                      aria-label={t("Filter {column}", { column: c.label })}
                      placeholder={t("Filter")}
                      value={filters[c.key] || ""}
                      onChange={(e) =>
                        setFilters((f) => ({ ...f, [c.key]: e.target.value }))
                      }
                    />
                  ) : null}
                </th>
              ))}
            </tr>
          )}
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr
              key={r[rowKey]}
              className={`${onRowClick ? "clickable" : ""} ${
                selected.includes(r[rowKey]) ? "selected" : ""
              }`}
              onClick={() => onRowClick?.(r)}
            >
              {selectable && (
                <td onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={t("Select {id}", { id: r[rowKey] })}
                    checked={selected.includes(r[rowKey])}
                    onChange={() => toggle(r[rowKey])}
                  />
                </td>
              )}
              {columns.map((c) => (
                <td key={c.key} style={{ textAlign: c.align || "start" }}>
                  {c.render ? c.render(r) : valueOf(c, r) ?? "-"}
                </td>
              ))}
            </tr>
          ))}
          {shown.length === 0 && (
            <tr>
              <td
                colSpan={columns.length + (selectable ? 1 : 0)}
                className="empty"
              >
                {emptyText ?? t("Nothing to show.")}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
