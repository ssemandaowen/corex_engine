import { SlidersHorizontal } from "lucide-react";

interface Props {
  title: string;
  description: string;
}

export function FeaturePlaceholder({ title, description }: Props) {
  return (
    <div className="cx-page-scroll p-6">
      <div className="max-w-[1400px] mx-auto">
        <header className="mb-6">
          <h1 className="text-[22px] font-semibold tracking-tight text-[var(--cx-text)] m-0">{title}</h1>
          <p className="text-[12.5px] text-[var(--cx-text-muted)] mt-1 mb-0">{description}</p>
        </header>
        <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-10 flex flex-col items-center justify-center text-center">
          <div className="w-10 h-10 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)] mb-3">
            <SlidersHorizontal size={18} />
          </div>
          <h2 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Module ready</h2>
          <p className="text-[12px] text-[var(--cx-text-muted)] max-w-md mt-2 mb-0">
            This module renders live server-backed state when connected to the CoreX engine.
          </p>
        </div>
      </div>
    </div>
  );
}
