export function PageLoading() {
  return (
    <section className="page" aria-live="polite" aria-busy="true">
      <div className="page-heading">
        <div><div className="loading-line short" /><div className="loading-line long" /></div>
      </div>
      <div className="loading-panel">
        <div className="loading-line medium" />
        <div className="loading-line long" />
      </div>
    </section>
  );
}
