export function PageLoading() {
  return (
    <div className="cx-page-scroll p-6" aria-live="polite" aria-busy="true">
      <div className="max-w-[1400px] mx-auto grid gap-4">
        <div className="h-6 w-40 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
        <div className="h-4 w-72 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
        <div className="h-44 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-3 content-start">
          <div className="h-3 w-48 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          <div className="h-3 w-96 max-w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
        </div>
      </div>
    </div>
  );
}
