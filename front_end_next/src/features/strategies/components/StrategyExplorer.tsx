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

function statusTone(value?: string) {
  const status = String(value || "UNKNOWN").toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(status)) return "good";
  if (["ERROR", "COMPILE_ERROR", "FAILED"].includes(status)) return "bad";
  if (["WARMING_UP", "STOPPING", "PAUSED"].includes(status)) return "warn";
  return "neutral";
}

function relativeTime(value?: number | null) {
  if (!value) return "No saved timestamp";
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
      <aside className="strategy-explorer collapsed" aria-label="Strategy explorer">
        <button className="icon-button" type="button" title="Show strategy explorer" aria-label="Show strategy explorer" onClick={onToggle}>
          <Workflow size={16} />
        </button>
        <button className="icon-button" type="button" title="Create strategy" aria-label="Create strategy" onClick={onCreate}>
          <FilePlus2 size={16} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="strategy-explorer" aria-label="Strategy explorer">
      <div className="explorer-heading">
        <div>
          <p className="eyebrow">EXPLORER</p>
          <h2>Strategies</h2>
        </div>
        <div className="explorer-heading-actions">
          <button className="icon-button" type="button" title="Create strategy" aria-label="Create strategy" onClick={onCreate}>
            <FilePlus2 size={16} />
          </button>
          <button className="icon-button" type="button" title="Hide explorer" aria-label="Hide strategy explorer" onClick={onToggle}>
            <X size={15} />
          </button>
        </div>
      </div>

      <label className="explorer-search">
        <Search size={13} />
        <input
          type="search"
          placeholder="Search strategies…"
          aria-label="Search strategies"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      </label>

      <div className="explorer-sort">
        <span>{strategies.length} saved</span>
        <select aria-label="Sort strategies" value={sort} onChange={(event) => onSort(event.target.value as SortKey)}>
          <option value="name">Name</option>
          <option value="updated">Last modified</option>
          <option value="status">Status</option>
        </select>
      </div>

      {errorMessage && <p className="explorer-error" role="alert">{errorMessage}</p>}
      {loading && (
        <div className="explorer-loading">
          <div className="loading-line short" />
          <div className="loading-line long" />
          <div className="loading-line medium" />
        </div>
      )}

      {!loading && !strategies.length && (
        <div className="explorer-empty">
          <p>{query ? "No saved strategies match this search." : "No strategies yet."}</p>
          {!query && <button className="quiet-button" type="button" onClick={onCreate}>Create the first strategy</button>}
        </div>
      )}

      <ul className="explorer-list">
        {strategies.map((strategy) => {
          const isActive = strategy.id === activeId;
          const isOpen = openIds.includes(strategy.id);
          return (
            <li key={strategy.id} className={`explorer-item ${isActive ? "active" : ""} ${isOpen ? "is-open" : ""}`}>
              <button
                type="button"
                className="explorer-open"
                onClick={() => onOpen(strategy.id)}
                title={`Open ${strategy.name}`}
                aria-current={isActive ? "page" : undefined}
                disabled={openingId === strategy.id}
              >
                <span className="explorer-dot" aria-hidden="true" />
                <span className="explorer-item-copy">
                  <strong>{strategy.name}</strong>
                  <small>
                    {openingId === strategy.id ? "Opening…" : relativeTime(strategy.lastModified)}
                    {isOpen ? " · open" : ""}
                  </small>
                </span>
                <span className={`status-tag ${statusTone(strategy.status)}`}>{strategy.status || "UNKNOWN"}</span>
              </button>
              <div className="explorer-actions">
                <button className="icon-button" type="button" title={`Rename ${strategy.name}`} aria-label={`Rename ${strategy.name}`} onClick={() => onRename(strategy)}>
                  <Pencil size={13} />
                </button>
                <button className="icon-button" type="button" title={`Duplicate ${strategy.name}`} aria-label={`Duplicate ${strategy.name}`} onClick={() => onDuplicate(strategy)}>
                  <Copy size={13} />
                </button>
                <button className="icon-button danger-icon" type="button" title={`Delete ${strategy.name}`} aria-label={`Delete ${strategy.name}`} onClick={() => onDelete(strategy)}>
                  <Trash2 size={13} />
                </button>
              </div>
              {strategy.schemaStatus && strategy.schemaStatus !== "OK" && (
                <span className={`explorer-schema ${strategy.schemaStatus === "COMPILE_ERROR" ? "bad" : ""}`}>{strategy.schemaStatus}</span>
              )}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

export type { SortKey };
