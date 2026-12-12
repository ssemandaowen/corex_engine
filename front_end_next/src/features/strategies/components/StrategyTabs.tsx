import type { KeyboardEvent } from "react";
import { FileCode2, X } from "lucide-react";

export interface StrategyTabItem {
  id: string;
  name: string;
  dirty: boolean;
  invalid: boolean;
}

interface StrategyTabsProps {
  tabs: StrategyTabItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}

/**
 * Open-document strip. Tabs are session state only: a saved strategy appears
 * here after it is opened, and closing a tab never deletes the definition.
 */
export function StrategyTabs({
  tabs,
  activeId,
  onSelect,
  onClose,
}: StrategyTabsProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (!tabs.length) return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.id === activeId);
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(index + step + tabs.length) % tabs.length];
    if (next) onSelect(next.id);
  };

  return (
    <div className="strategy-tabs" role="tablist" aria-label="Open strategies" onKeyDown={handleKeyDown}>
      <div className="strategy-tab-scroll">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div key={tab.id} className={`strategy-tab ${active ? "active" : ""} ${tab.dirty ? "dirty" : ""}`}>
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="strategy-tab-label"
                title={tab.dirty ? `${tab.name} — unsaved changes` : tab.name}
                onClick={() => onSelect(tab.id)}
              >
                <FileCode2 size={13} />
                <span>{tab.name}</span>
                {tab.invalid && <span className="strategy-tab-invalid" title="Last validation failed" aria-label="Last validation failed" />}
                {tab.dirty && <span className="strategy-tab-dirty" title="Unsaved changes" aria-label="Unsaved changes" />}
              </button>
              <button
                type="button"
                className="strategy-tab-close"
                aria-label={`Close ${tab.name}`}
                title={`Close ${tab.name}`}
                onClick={() => onClose(tab.id)}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
        {!tabs.length && <span className="strategy-tabs-empty">No open strategy documents</span>}
      </div>
    </div>
  );
}
