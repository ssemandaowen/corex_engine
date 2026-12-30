import { Copy, FilePlus2, Pencil, Search, Trash2, Workflow, X } from "lucide-react";
import type { StrategySummary } from "../../../core/contracts/strategies";

type SortKey = "name" | "updated" | "status";

interface StrategyExplorerProps {
  strategies: StrategySummary[];
  loading: boolean;
  errorMessage?: string;
  query: string;
  onQuery: (value: string) => void;
  sort: SortKey;
  onSort: (value: SortKey) => void;
  activeId: string | null;
  openIds: string[];
  openingId: string | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onRename: (strategy: StrategySummary) => void;
  onDuplicate: (strategy: StrategySummary) => void;
  onDelete: (strategy: StrategySummary) => void;
  collapsed: boolean;
  onToggle: () => void;
}

function statusTone(value?: string): "good" | "bad" | "warn" | "neutral" {
  const status = String(value || "UNKNOWN").toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(status)) return "good";
  if (["ERROR", "COMPILE_ERROR", "FAILED"].includes(status)) return "bad";
  if (["WARMING_UP", "STOPPING", "PAUSED"].includes(status)) return "warn";
  return "neutral";
}

function relativeTime(value?: number | null) {
  if (!value) return "No timestamp";
  const diff = Date.now() - value;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

export function StrategyExplorer({
  strategies,
  loading,
  errorMessage,
  query,
  onQuery,
  sort,
  onSort,
  activeId,
  openIds,
  openingId,
  onOpen,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
  collapsed,
  onToggle,
}: StrategyExplorerProps) {
  if (collapsed) {
    return (
      <aside className="cx-ide-explorer" data-collapsed="true" aria-label="Strategy explorer">
        <button className="cx-icon-btn" type="button" title="Show strategy explorer" aria-label="Show strategy explorer" onClick={onToggle}>
          <Workflow size={16} />
        </button>
        <button className="cx-icon-btn" type="button" title="Create strategy" aria-label="Create strategy" onClick={onCreate}>
          <FilePlus2 size={16} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="cx-ide-explorer" data-collapsed="false" aria-label="Strategy explorer">
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] shrink-0">
        <div className="min-w-0">
          <p className="text-[9.5px] font-semibold uppercase tracking-widest text-[var(--cx-text-muted)] m-0">Explorer</p>
          <h2 className="text-[13.5px] font-semibold text-[var(--cx-text)] m-0">Strategies</h2>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button className="cx-icon-btn" type="button" title="Create strategy" aria-label="Create strategy" onClick={onCreate}>
            <FilePlus2 size={15} />
          </button>
          <button className="cx-icon-btn" type="button" title="Hide explorer" aria-label="Hide strategy explorer" onClick={onToggle}>
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="p-2.5 grid gap-2 border-b border-[var(--cx-border)] shrink-0">
        <label className="flex items-center gap-2 px-2.5 h-8 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] text-[var(--cx-text-muted)] focus-within:border-[var(--cx-accent)]">
          <Search size={13} className="shrink-0" />
          <input
            type="search"
            className="w-full min-w-0 bg-transparent border-0 outline-none text-[12px] text-[var(--cx-text)] placeholder:text-[var(--cx-text-muted)]"
            placeholder="Search strategies…"
            aria-label="Search strategies"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
        </label>
        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--cx-text-muted)]">
          <span>{strategies.length} saved</span>
          <select
            aria-label="Sort strategies"
            className="bg-[var(--cx-bg-sunken)] border border-[var(--cx-border)] rounded px-2 py-0.5 text-[11px] text-[var(--cx-text-secondary)] outline-none"
            value={sort}
            onChange={(event) => onSort(event.target.value as SortKey)}
          >
            <option value="name">Name</option>
            <option value="updated">Last modified</option>
            <option value="status">Status</option>
          </select>
        </div>
      </div>

      {errorMessage && (
        <p className="m-2.5 p-2 rounded border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] text-[11.5px] text-[var(--cx-bad)]" role="alert">
          {errorMessage}
        </p>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto p-1.5">
        {loading && (
          <div className="p-3 grid gap-2">
            <div className="h-3.5 w-2/3 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
            <div className="h-3.5 w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
            <div className="h-3.5 w-4/5 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          </div>
        )}

        {!loading && !strategies.length && (
          <div className="p-4 text-center grid gap-2">
            <p className="text-[12px] text-[var(--cx-text-muted)] m-0">
              {query ? "No saved strategies match this search." : "No strategies yet."}
            </p>
            {!query && (
              <button className="cx-btn-ghost mx-auto" type="button" onClick={onCreate}>
                Create first strategy
              </button>
            )}
          </div>
        )}

        <ul className="m-0 p-0 list-none grid gap-1">
          {strategies.map((strategy) => {
            const isActive = strategy.id === activeId;
            const isOpen = openIds.includes(strategy.id);
            return (
              <li
                key={strategy.id}
                className={`group rounded-md border transition-colors ${
                  isActive
                    ? "bg-[var(--cx-bg-active)] border-[var(--cx-accent)]/40"
                    : "border-transparent hover:bg-[var(--cx-bg-hover)]"
                }`}
              >
                <div className="flex items-center gap-1 pr-1">
                  <button
                    type="button"
                    className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 text-left bg-transparent border-0"
                    onClick={() => onOpen(strategy.id)}
                    title={`Open ${strategy.name}`}
                    aria-current={isActive ? "page" : undefined}
                    disabled={openingId === strategy.id}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isActive
                          ? "bg-[var(--cx-accent)]"
                          : isOpen
                            ? "bg-[var(--cx-good)]"
                            : "bg-[var(--cx-border-strong)]"
                      }`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 grid">
                      <strong className="text-[12px] font-medium text-[var(--cx-text)] truncate">{strategy.name}</strong>
                      <small className="text-[10.5px] text-[var(--cx-text-muted)] truncate">
                        {openingId === strategy.id ? "Opening…" : relativeTime(strategy.lastModified)}
                        {isOpen ? " · open" : ""}
                      </small>
                    </span>
                    <span className="cx-status-badge text-[9.5px] px-1.5 py-0.5" data-tone={statusTone(strategy.status)}>
                      {strategy.status || "UNKNOWN"}
                    </span>
                  </button>
                </div>
                <div className="flex items-center justify-between px-2 pb-1.5 gap-1">
                  {strategy.schemaStatus && strategy.schemaStatus !== "OK" ? (
                    <span className={`text-[10px] font-mono ${strategy.schemaStatus === "COMPILE_ERROR" ? "text-[var(--cx-bad)]" : "text-[var(--cx-text-muted)]"}`}>
                      {strategy.schemaStatus}
                    </span>
                  ) : (
                    <span className="text-[10px] text-[var(--cx-text-muted)] truncate">
                      {strategy.symbols.length ? strategy.symbols.join(", ") : "No symbols"}
                    </span>
                  )}
                  <div className="flex items-center gap-0.5 opacity-75 group-hover:opacity-100">
                    <button className="cx-icon-btn w-6 h-6" type="button" title={`Rename ${strategy.name}`} aria-label={`Rename ${strategy.name}`} onClick={() => onRename(strategy)}>
                      <Pencil size={12} />
                    </button>
                    <button className="cx-icon-btn w-6 h-6" type="button" title={`Duplicate ${strategy.name}`} aria-label={`Duplicate ${strategy.name}`} onClick={() => onDuplicate(strategy)}>
                      <Copy size={12} />
                    </button>
                    <button className="cx-icon-btn w-6 h-6 hover:text-[var(--cx-bad)]" type="button" title={`Delete ${strategy.name}`} aria-label={`Delete ${strategy.name}`} onClick={() => onDelete(strategy)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}

export type { SortKey };
