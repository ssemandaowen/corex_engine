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
    <div
      className="flex items-center h-9 px-1.5 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] shrink-0 overflow-hidden"
      role="tablist"
      aria-label="Open strategies"
      onKeyDown={handleKeyDown}
    >
      <div className="flex items-center gap-1 overflow-x-auto flex-1 min-w-0">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div
              key={tab.id}
              className={`flex items-center rounded-md border transition-colors shrink-0 ${
                active
                  ? "bg-[var(--cx-bg-active)] border-[var(--cx-accent)]/45 text-[var(--cx-text)]"
                  : "bg-transparent border-transparent text-[var(--cx-text-muted)] hover:bg-[var(--cx-bg-hover)] hover:text-[var(--cx-text)]"
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 bg-transparent border-0 text-[12px] font-medium whitespace-nowrap"
                title={tab.dirty ? `${tab.name} — unsaved changes` : tab.name}
                onClick={() => onSelect(tab.id)}
              >
                <FileCode2 size={13} className={active ? "text-[var(--cx-accent)]" : "opacity-70"} />
                <span>{tab.name}</span>
                {tab.invalid && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[var(--cx-bad)]"
                    title="Last validation failed"
                    aria-label="Last validation failed"
                  />
                )}
                {tab.dirty && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[var(--cx-warn)]"
                    title="Unsaved changes"
                    aria-label="Unsaved changes"
                  />
                )}
              </button>
              <button
                type="button"
                className="cx-icon-btn w-5 h-5 mr-1 rounded text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                aria-label={`Close ${tab.name}`}
                title={`Close ${tab.name}`}
                onClick={() => onClose(tab.id)}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        {!tabs.length && (
          <span className="px-2.5 text-[11.5px] text-[var(--cx-text-muted)]">No open strategy documents</span>
        )}
      </div>
    </div>
  );
}
