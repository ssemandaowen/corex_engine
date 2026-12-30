import { useEffect } from "react";
import { Eye, EyeOff, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import {
  TRADINGVIEW_PLOT_COLORS,
  type PlotLineStyle,
  type PlotPaneMode,
  type PlotRenderType,
  type PlotSeriesSettings,
  type StrategyPlotSeries,
} from "../lib/strategyPlots";

interface PlotSettingsPopoverProps {
  name: string;
  series?: StrategyPlotSeries;
  settings: PlotSeriesSettings;
  onChange: (patch: Partial<PlotSeriesSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}

export function PlotSettingsPopover({
  name,
  series,
  settings,
  onChange,
  onReset,
  onClose,
}: PlotSettingsPopoverProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const metaParts = [
    series?.placement ? `placement: ${series.placement}` : null,
    series?.paneName ? `pane: ${series.paneName}` : null,
    series?.group ? `group: ${series.group}` : null,
  ].filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-[190] flex items-center justify-center p-4 bg-[var(--cx-backdrop)] backdrop-blur-xs"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-[360px] rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg-surface)] shadow-[var(--cx-shadow-window)] overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={`${name} plot settings`}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-3 h-3 rounded-xs shrink-0 border border-black/20"
              style={{ backgroundColor: settings.color }}
            />
            <SlidersHorizontal size={14} className="text-[var(--cx-accent)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[13.5px] font-semibold text-[var(--cx-text)] m-0 truncate">{name}</h2>
              {metaParts.length > 0 && (
                <p className="text-[10px] font-mono text-[var(--cx-text-muted)] m-0 truncate">
                  {metaParts.join(" · ")}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            className="cx-icon-btn w-7 h-7"
            aria-label="Close plot settings"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        <div className="p-4 grid gap-4 text-[12px]">
          <div className="flex items-center justify-between gap-3">
            <span className="font-medium text-[var(--cx-text-secondary)]">Visibility on chart</span>
            <button
              type="button"
              className="cx-btn-secondary py-1 px-2.5 text-[11.5px]"
              onClick={() => onChange({ visible: !settings.visible })}
            >
              {settings.visible ? <Eye size={13} /> : <EyeOff size={13} />}
              <span>{settings.visible ? "Visible" : "Hidden"}</span>
            </button>
          </div>

          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-[var(--cx-text-secondary)]">Color</span>
              <label className="flex items-center gap-1.5 text-[11px] font-mono text-[var(--cx-text-muted)] cursor-pointer">
                <span>Custom</span>
                <input
                  type="color"
                  value={settings.color}
                  onChange={(event) => onChange({ color: event.target.value })}
                  className="w-6 h-6 rounded border border-[var(--cx-border)] bg-transparent cursor-pointer p-0"
                  aria-label="Custom plot color"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {TRADINGVIEW_PLOT_COLORS.map((swatch) => {
                const active = settings.color.toLowerCase() === swatch.toLowerCase();
                return (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => onChange({ color: swatch })}
                    aria-label={`Color ${swatch}`}
                    aria-pressed={active}
                    className={`w-6 h-6 rounded-md border transition-transform ${
                      active ? "scale-110 ring-2 ring-[var(--cx-accent)] border-white" : "border-[var(--cx-border)] hover:scale-105"
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="grid gap-1.5 font-medium text-[var(--cx-text-secondary)]">
              <span>Series type</span>
              <select
                className="cx-select"
                value={settings.type || "line"}
                onChange={(event) => onChange({ type: event.target.value as PlotRenderType })}
              >
                <option value="line">Line</option>
                <option value="area">Area</option>
                <option value="histogram">Histogram</option>
              </select>
            </label>

            <label className="grid gap-1.5 font-medium text-[var(--cx-text-secondary)]">
              <span>Thickness</span>
              <select
                className="cx-select"
                value={settings.lineWidth}
                onChange={(event) => onChange({ lineWidth: Number(event.target.value) })}
                disabled={settings.type === "histogram"}
              >
                {[1, 2, 3, 4].map((w) => (
                  <option key={w} value={w}>{w} px</option>
                ))}
              </select>
            </label>

            <label className="grid gap-1.5 font-medium text-[var(--cx-text-secondary)]">
              <span>Line style</span>
              <select
                className="cx-select"
                value={settings.lineStyle}
                onChange={(event) => onChange({ lineStyle: event.target.value as PlotLineStyle })}
                disabled={settings.type === "histogram"}
              >
                <option value="solid">Solid</option>
                <option value="dashed">Dashed</option>
                <option value="dotted">Dotted</option>
              </select>
            </label>
          </div>

          <label className="grid gap-1.5 font-medium text-[var(--cx-text-secondary)]">
            <span>Chart placement</span>
            <select
              className="cx-select"
              value={settings.pane}
              onChange={(event) => onChange({ pane: event.target.value as PlotPaneMode })}
            >
              <option value="auto">Auto (use strategy metadata)</option>
              <option value="overlay">Overlay on main price chart</option>
              <option value="separate">Separate chart pane</option>
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
          <button
            type="button"
            className="cx-btn-ghost py-1 px-2.5 text-[11.5px]"
            onClick={onReset}
          >
            <RotateCcw size={12} /> Reset defaults
          </button>
          <button
            type="button"
            className="cx-btn-primary py-1 px-3.5 text-[12px]"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
