export function StartupScreen() {
  return (
    <main
      className="relative h-[100dvh] w-full overflow-hidden bg-[var(--cx-bg-canvas)] flex items-center justify-center p-6"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="sr-only">Loading CoreX…</span>

      <div
        className="relative flex items-center justify-center w-24 h-24 cx-auth-enter"
        aria-hidden="true"
      >
        <div className="cx-boot-pulse absolute inset-0 rounded-full bg-[var(--cx-accent-soft)] blur-xl" />
        <img
          src="/corex.svg"
          alt=""
          className="cx-boot-mark relative w-14 h-14 object-contain select-none"
        />
      </div>
    </main>
  );
}
