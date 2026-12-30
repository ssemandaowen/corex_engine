import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { GripHorizontal, Maximize2, Minus, X } from "lucide-react";

let topZIndex = 200;

interface FloatingWindowProps {
  open: boolean;
  title: string;
  subtitle?: string;
  width?: number;
  initialX?: number;
  initialY?: number;
  minimized?: boolean;
  onMinimizeChange?: (minimized: boolean) => void;
  onClose: () => void;
  canClose?: boolean;
  children: ReactNode;
}

/**
 * Modeless, draggable desktop-like window.
 * Never blocks the rest of the workspace behind a full-screen dimmed overlay.
 */
export function FloatingWindow({
  open,
  title,
  subtitle,
  width = 720,
  initialX,
  initialY,
  minimized: controlledMinimized,
  onMinimizeChange,
  onClose,
  canClose = true,
  children,
}: FloatingWindowProps) {
  const windowRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [internalMinimized, setInternalMinimized] = useState(false);
  const minimized = controlledMinimized ?? internalMinimized;
  const setMinimized = (next: boolean) => {
    setInternalMinimized(next);
    onMinimizeChange?.(next);
  };

  const [zIndex, setZIndex] = useState(() => ++topZIndex);
  const [pos, setPos] = useState(() => {
    if (typeof window === "undefined") return { x: 80, y: 72 };
    const defaultX = initialX ?? Math.max(16, Math.round((window.innerWidth - Math.min(width, window.innerWidth - 32)) / 2));
    const defaultY = initialY ?? 68;
    return { x: defaultX, y: defaultY };
  });

  useEffect(() => {
    if (open) setZIndex(++topZIndex);
  }, [open]);

  useLayoutEffect(() => {
    const el = windowRef.current;
    if (!el) return;
    el.style.setProperty("--cx-win-x", `${pos.x}px`);
    el.style.setProperty("--cx-win-y", `${pos.y}px`);
    el.style.setProperty("--cx-win-w", `${width}px`);
    el.style.zIndex = String(zIndex);
  }, [pos.x, pos.y, width, zIndex, open, minimized]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      setPos((current) => ({
        x: Math.max(8, Math.min(current.x, window.innerWidth - 240)),
        y: Math.max(8, Math.min(current.y, window.innerHeight - 60)),
      }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  if (!open) return null;

  const bringToFront = () => setZIndex(++topZIndex);

  if (minimized) {
    return (
      <div
        ref={windowRef}
        className="fixed bottom-9 right-4 flex items-center gap-2.5 px-3 py-2 rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-bg-elevated)] shadow-[var(--cx-shadow-window)]"
        style={{ zIndex }}
        onMouseDown={bringToFront}
      >
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-[var(--cx-text)] truncate">{title}</div>
          {subtitle && <div className="text-[10.5px] text-[var(--cx-text-muted)] truncate">{subtitle}</div>}
        </div>
        <button
          type="button"
          className="cx-icon-btn"
          title="Restore window"
          aria-label={`Restore ${title}`}
          onClick={() => setMinimized(false)}
        >
          <Maximize2 size={14} />
        </button>
        {canClose && (
          <button
            type="button"
            className="cx-icon-btn"
            title="Close window"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={windowRef}
      role="dialog"
      aria-modal="false"
      aria-label={title}
      className="cx-float-window"
      onMouseDown={bringToFront}
    >
      <div
        className="cx-float-titlebar"
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = {
            startX: event.clientX,
            startY: event.clientY,
            origX: pos.x,
            origY: pos.y,
          };
        }}
        onPointerMove={(event) => {
          if (!dragRef.current) return;
          const nextX = Math.max(8, Math.min(window.innerWidth - 220, dragRef.current.origX + (event.clientX - dragRef.current.startX)));
          const nextY = Math.max(8, Math.min(window.innerHeight - 60, dragRef.current.origY + (event.clientY - dragRef.current.startY)));
          setPos({ x: nextX, y: nextY });
        }}
        onPointerUp={(event) => {
          dragRef.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => { dragRef.current = null; }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal size={14} className="text-[var(--cx-text-muted)] shrink-0" />
          <span className="text-[12.5px] font-semibold text-[var(--cx-text)] truncate">{title}</span>
          {subtitle && <span className="text-[11px] text-[var(--cx-text-muted)] truncate hidden sm:inline">· {subtitle}</span>}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            className="cx-icon-btn"
            title="Minimize window"
            aria-label={`Minimize ${title}`}
            onClick={() => setMinimized(true)}
          >
            <Minus size={14} />
          </button>
          {canClose && (
            <button
              type="button"
              className="cx-icon-btn"
              title="Close window"
              aria-label={`Close ${title}`}
              onClick={onClose}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
      <div className="cx-float-body">{children}</div>
    </div>
  );
}
