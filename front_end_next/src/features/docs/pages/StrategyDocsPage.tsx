import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, Code2, FileText, Hash, RefreshCw, Search, ShieldCheck, Terminal } from "lucide-react";
import { http } from "../../../core/api/http";
import { strategiesApi } from "../../../core/api/strategies";
import type { StrategyManifest } from "../../../core/contracts/strategyManifest";
import { extractHeadings, MarkdownRenderer } from "../components/MarkdownRenderer";

interface DocEntry {
  slug: string;
  title: string;
  summary: string;
}

interface DocContent extends DocEntry {
  content: string;
  revision: string;
}

interface NormalizedManifestMember {
  path: string;
  name: string;
  kind: string;
  scope: string;
  signature: string;
  description: string;
  example: string;
  classification: string;
}

interface NormalizedManifestIndicator {
  name: string;
  category: string;
  signature: string;
  description: string;
  classification: string;
}

function isManifestAuthoringAllowed(classification: string): boolean {
  const normalized = classification.toLowerCase();
  return normalized !== "deprecated" && normalized !== "internal" && normalized !== "removed";
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function normalizeManifestMembers(manifest: StrategyManifest): NormalizedManifestMember[] {
  const rawMembers = manifest.editor?.members ?? [];
  return rawMembers.map((member) => {
    const rec = asRecord(member);
    const name = str(member.name || member.id);
    const path = str(rec.path, name || member.id);
    return {
      path,
      name,
      kind: str(member.kind, "member"),
      scope: str(rec.scope || member.owner, "strategy"),
      signature: str(rec.signature, name || path),
      description: str(rec.description),
      example: str(rec.example),
      classification: str(member.classification, "canonical"),
    };
  });
}

function normalizeManifestIndicators(manifest: StrategyManifest): NormalizedManifestIndicator[] {
  const raw = manifest.indicators as unknown;
  const items: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray(asRecord(raw).items)
      ? asRecord(raw).items as unknown[]
      : Object.entries(asRecord(raw)).map(([key, value]) => ({ name: key, ...asRecord(value) }));

  return items.flatMap((entry) => {
    const rec = asRecord(entry);
    const name = str(rec.name || rec.id);
    if (!name) return [];
    return [{
      name,
      category: str(rec.category, "indicator"),
      signature: str(rec.signature, name),
      description: str(rec.description),
      classification: str(rec.classification, "canonical"),
    }];
  });
}

const MANIFEST_SLUG = "__manifest__";

const MANIFEST_HEADINGS = [
  { id: "manifest-overview", text: "Contract Overview", level: 2 },
  { id: "manifest-authoring", text: "Authoring API", level: 2 },
  { id: "manifest-indicators", text: "Indicators", level: 2 },
  { id: "manifest-parameters", text: "Parameter Dialect", level: 2 },
  { id: "manifest-lifecycle", text: "Deprecated & Internal", level: 2 },
  { id: "manifest-security", text: "Compatibility & Security", level: 2 },
];

export default function StrategyDocsPage() {
  const [activeSlug, setActiveSlug] = useState("authoring-guide");
  const [pendingHash, setPendingHash] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const readerRef = useRef<HTMLDivElement | null>(null);

  const docsQuery = useQuery({
    queryKey: ["strategy-docs", "index"],
    queryFn: async () => (await http.get<{ success: boolean; payload: DocEntry[] }>("/api/strategies/docs")).data.payload,
    staleTime: 300_000,
  });

  const manifestQuery = useQuery({
    queryKey: ["strategies", "manifest"],
    queryFn: strategiesApi.manifest,
    staleTime: 300_000,
    retry: false,
  });

  const docs = docsQuery.data || [];
  const isManifestView = activeSlug === MANIFEST_SLUG;
  const activeDoc = isManifestView ? undefined : (docs.find((doc) => doc.slug === activeSlug) || docs[0]);

  const contentQuery = useQuery({
    queryKey: ["strategy-docs", "content", activeDoc?.slug],
    queryFn: async () => (await http.get<{ success: boolean; payload: DocContent }>(`/api/strategies/docs/${activeDoc!.slug}`)).data.payload,
    enabled: Boolean(activeDoc) && !isManifestView,
    staleTime: 300_000,
  });

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return docs;
    return docs.filter((doc) => `${doc.title} ${doc.summary} ${doc.slug}`.toLowerCase().includes(query));
  }, [docs, search]);

  const manifest = manifestQuery.data;
  const manifestData = useMemo(() => {
    if (!manifest) return null;
    const raw = asRecord(manifest);
    const members = normalizeManifestMembers(manifest);
    const indicators = normalizeManifestIndicators(manifest);
    const paramDialect = asRecord(raw.paramDialect ?? manifest.parameters);
    const compatibility = asRecord(raw.compatibility ?? manifest.runtime);
    const security = asRecord(raw.security ?? manifest.authoring);
    const query = search.trim().toLowerCase();

    const matchMember = (m: NormalizedManifestMember) =>
      !query || `${m.name} ${m.path} ${m.signature} ${m.description} ${m.scope} ${m.classification}`.toLowerCase().includes(query);
    const matchIndicator = (i: NormalizedManifestIndicator) =>
      !query || `${i.name} ${i.category} ${i.signature} ${i.description}`.toLowerCase().includes(query);

    const matchedMembers = members.filter(matchMember);
    const matchedIndicators = indicators.filter(matchIndicator);
    return {
      version: manifest.apiVersion,
      sourceFingerprint: manifest.sourceFingerprint,
      memberCount: members.length,
      indicatorCount: indicators.length,
      paramDialect,
      compatibility,
      security,
      supportedMembers: matchedMembers.filter((m) => isManifestAuthoringAllowed(m.classification)),
      restrictedMembers: matchedMembers.filter((m) => !isManifestAuthoringAllowed(m.classification)),
      supportedIndicators: matchedIndicators.filter((i) => isManifestAuthoringAllowed(i.classification)),
      restrictedIndicators: matchedIndicators.filter((i) => !isManifestAuthoringAllowed(i.classification)),
    };
  }, [manifest, search]);

  const headings = useMemo(() => {
    if (isManifestView) return MANIFEST_HEADINGS;
    return contentQuery.data?.content ? extractHeadings(contentQuery.data.content) : [];
  }, [contentQuery.data?.content, isManifestView]);

  const scrollToHeading = (id: string) => {
    const container = readerRef.current;
    if (!container) return;
    const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id;
    const target = container.querySelector<HTMLElement>(`#${escaped}`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  useEffect(() => {
    if (isManifestView) {
      if (readerRef.current) readerRef.current.scrollTop = 0;
      return;
    }
    if (!contentQuery.data) return;
    if (pendingHash) {
      const targetHash = pendingHash;
      setPendingHash(null);
      window.requestAnimationFrame(() => scrollToHeading(targetHash));
    } else if (readerRef.current) {
      readerRef.current.scrollTop = 0;
    }
  }, [activeDoc?.slug, contentQuery.data, pendingHash, isManifestView]);

  const navigate = (slug: string, hash?: string) => {
    if (slug === MANIFEST_SLUG || docs.some((doc) => doc.slug === slug)) {
      if (hash) setPendingHash(hash);
      setActiveSlug(slug);
    }
  };

  return (
    <section className="cx-docs-shell">
      {/* ── Left VS Code Explorer Pane ── */}
      <aside className="cx-docs-sidebar" aria-label="Documentation explorer">
        <div className="px-3.5 py-2.5 border-b border-[var(--cx-border)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen size={14} className="text-[var(--cx-accent)] shrink-0" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--cx-text-secondary)] truncate">
              Documentation
            </span>
          </div>
          <span className="text-[10px] font-mono text-[var(--cx-text-muted)]">{docs.length + (manifestData ? 1 : 0)}</span>
        </div>

        <div className="p-2.5 border-b border-[var(--cx-border)]">
          <label className="relative block">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--cx-text-muted)] pointer-events-none" />
            <input
              className="cx-input pl-8 py-1.5 text-[12px]"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter references…"
              aria-label="Search documentation"
            />
          </label>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto p-2 grid gap-0.5 content-start" aria-label="Strategy documentation">
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">
            Generated Contract
          </div>
          <button
            type="button"
            onClick={() => navigate(MANIFEST_SLUG)}
            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left text-[12px] transition-colors ${
              isManifestView
                ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)] font-medium"
                : "text-[var(--cx-text-secondary)] hover:bg-[var(--cx-bg-hover)] hover:text-[var(--cx-text)]"
            }`}
          >
            <Code2 size={13} className={isManifestView ? "text-[var(--cx-accent)] shrink-0" : "text-[var(--cx-text-muted)] shrink-0"} />
            <span className="flex-1 truncate">API Manifest Reference</span>
            {manifestData && <span className="text-[10px] font-mono text-[var(--cx-text-muted)]">v{manifestData.version}</span>}
            {isManifestView && <ChevronRight size={13} className="text-[var(--cx-accent)] shrink-0" />}
          </button>

          <div className="px-2 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">
            Strategy Engine
          </div>
          {filtered.map((doc) => {
            const selected = !isManifestView && activeDoc?.slug === doc.slug;
            return (
              <button
                key={doc.slug}
                type="button"
                onClick={() => navigate(doc.slug)}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left text-[12px] transition-colors ${
                  selected
                    ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)] font-medium"
                    : "text-[var(--cx-text-secondary)] hover:bg-[var(--cx-bg-hover)] hover:text-[var(--cx-text)]"
                }`}
              >
                <FileText size={13} className={selected ? "text-[var(--cx-accent)] shrink-0" : "text-[var(--cx-text-muted)] shrink-0"} />
                <span className="flex-1 truncate">{doc.title}</span>
                {selected && <ChevronRight size={13} className="text-[var(--cx-accent)] shrink-0" />}
              </button>
            );
          })}
          {!docsQuery.isLoading && !docsQuery.isError && filtered.length === 0 && (
            <p className="text-[11.5px] text-[var(--cx-text-muted)] px-2.5 py-3 m-0">No matching documents.</p>
          )}
        </nav>

        <div className="px-3.5 py-2.5 border-t border-[var(--cx-border)] flex items-center gap-2 text-[11px] text-[var(--cx-text-muted)]">
          <Terminal size={13} className="shrink-0" />
          <span className="leading-snug">Canonical API &amp; Manifest</span>
        </div>
      </aside>

      {/* ── Center Reader ── */}
      <article ref={readerRef} className="cx-docs-reader">
        {isManifestView ? (
          <div className="max-w-[900px] grid gap-6">
            <header className="pb-5 border-b border-[var(--cx-border)]" id="manifest-overview">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono uppercase tracking-wider text-[var(--cx-text-muted)] mb-2">
                <span>GET /api/strategies/manifest</span>
                <button
                  type="button"
                  className="cx-btn-ghost py-0.5 px-2 text-[11px] normal-case tracking-normal"
                  onClick={() => void manifestQuery.refetch()}
                  disabled={manifestQuery.isFetching}
                >
                  <RefreshCw size={12} className={manifestQuery.isFetching ? "animate-spin" : ""} />
                  {manifestQuery.isFetching ? "Checking ETag…" : "Refresh manifest"}
                </button>
              </div>
              <h1 className="text-[24px] font-semibold tracking-tight text-[var(--cx-text)] m-0">
                Strategy API Manifest Reference
              </h1>
              <p className="text-[13px] text-[var(--cx-text-muted)] mt-2 mb-0 leading-relaxed">
                Generated runtime, authoring, indicator, and parameter contract fetched directly from the CoreX engine.
              </p>
            </header>

            {manifestQuery.isLoading && (
              <p className="text-[12.5px] text-[var(--cx-text-muted)] m-0">Loading canonical strategy manifest…</p>
            )}

            {manifestQuery.isError && (
              <div className="p-4 rounded-lg border border-[var(--cx-warn)]/40 bg-[var(--cx-warn-soft)] grid gap-2.5">
                <strong className="text-[13px] text-[var(--cx-text)]">Strategy manifest unavailable</strong>
                <span className="text-[12px] text-[var(--cx-text-secondary)]">
                  Could not load /api/strategies/manifest from the engine.
                </span>
                <div>
                  <button type="button" className="cx-btn-secondary text-[11.5px] py-1 px-3" onClick={() => void manifestQuery.refetch()}>
                    <RefreshCw size={12} /> Retry
                  </button>
                </div>
              </div>
            )}

            {manifestData && (
              <>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 m-0">
                  <div className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
                    <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">API version</dt>
                    <dd className="m-0 mt-1 text-[14px] font-mono font-semibold text-[var(--cx-text)]">{manifestData.version}</dd>
                  </div>
                  <div className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
                    <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">Authoring members</dt>
                    <dd className="m-0 mt-1 text-[14px] font-mono font-semibold text-[var(--cx-text)]">{manifestData.memberCount}</dd>
                  </div>
                  <div className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
                    <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">Indicators</dt>
                    <dd className="m-0 mt-1 text-[14px] font-mono font-semibold text-[var(--cx-text)]">{manifestData.indicatorCount}</dd>
                  </div>
                  <div className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
                    <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">Fingerprint</dt>
                    <dd className="m-0 mt-1 text-[12px] font-mono text-[var(--cx-text-secondary)] truncate" title={manifestData.sourceFingerprint}>
                      {manifestData.sourceFingerprint ? manifestData.sourceFingerprint.slice(0, 14) : "—"}
                    </dd>
                  </div>
                </dl>

                <section className="grid gap-3" id="manifest-authoring">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">
                      Authoring API ({manifestData.supportedMembers.length})
                    </h2>
                    <span className="cx-status-badge" data-tone="good">Active in Monaco autocomplete</span>
                  </div>
                  {manifestData.supportedMembers.length ? (
                    <div className="grid gap-2">
                      {manifestData.supportedMembers.map((member) => (
                        <div key={member.path} className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] grid gap-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <code className="text-[12.5px] font-mono font-semibold text-[var(--cx-accent)]">{member.signature}</code>
                            <div className="flex items-center gap-1.5">
                              <span className="cx-status-badge text-[10px]">{member.kind}</span>
                              <span className="cx-status-badge text-[10px] font-mono">{member.scope}</span>
                            </div>
                          </div>
                          {member.description && (
                            <p className="text-[12px] text-[var(--cx-text-secondary)] m-0">{member.description}</p>
                          )}
                          {member.example && (
                            <pre className="m-0 mt-1 p-2 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] text-[11px] font-mono text-[var(--cx-text)] overflow-x-auto">
                              {member.example}
                            </pre>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12px] text-[var(--cx-text-muted)] m-0">No matching authoring members.</p>
                  )}
                </section>

                <section className="grid gap-3" id="manifest-indicators">
                  <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">
                    Indicators ({manifestData.supportedIndicators.length})
                  </h2>
                  {manifestData.supportedIndicators.length ? (
                    <div className="overflow-x-auto border border-[var(--cx-border)] rounded-lg bg-[var(--cx-bg-surface)]">
                      <table className="w-full border-collapse text-[12px]">
                        <thead>
                          <tr className="border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] text-left text-[11px] uppercase tracking-wider text-[var(--cx-text-muted)]">
                            <th className="py-2 px-3 font-semibold">Indicator</th>
                            <th className="py-2 px-3 font-semibold">Category</th>
                            <th className="py-2 px-3 font-semibold">Signature</th>
                            <th className="py-2 px-3 font-semibold">Description</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--cx-border)]">
                          {manifestData.supportedIndicators.map((ind) => (
                            <tr key={ind.name} className="hover:bg-[var(--cx-bg-hover)]">
                              <td className="py-2 px-3 font-mono font-semibold text-[var(--cx-text)]">{ind.name}</td>
                              <td className="py-2 px-3 text-[var(--cx-text-muted)]">{ind.category}</td>
                              <td className="py-2 px-3 font-mono text-[var(--cx-accent)]">{ind.signature}</td>
                              <td className="py-2 px-3 text-[var(--cx-text-secondary)]">{ind.description || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-[12px] text-[var(--cx-text-muted)] m-0">No matching indicators.</p>
                  )}
                </section>

                <section className="grid gap-2.5" id="manifest-parameters">
                  <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">Parameter Dialect</h2>
                  {Object.keys(manifestData.paramDialect).length ? (
                    <pre className="m-0 p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] text-[11.5px] font-mono text-[var(--cx-text-secondary)] overflow-x-auto">
                      {JSON.stringify(manifestData.paramDialect, null, 2)}
                    </pre>
                  ) : (
                    <p className="text-[12px] text-[var(--cx-text-muted)] m-0">No parameter dialect details included in manifest.</p>
                  )}
                </section>

                <section className="grid gap-3" id="manifest-lifecycle">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">
                      Deprecated, Internal &amp; Removed ({manifestData.restrictedMembers.length + manifestData.restrictedIndicators.length})
                    </h2>
                    <span className="cx-status-badge" data-tone="warn">Excluded from editor suggestions</span>
                  </div>
                  {(manifestData.restrictedMembers.length > 0 || manifestData.restrictedIndicators.length > 0) ? (
                    <div className="grid gap-2">
                      {manifestData.restrictedMembers.map((member) => (
                        <div key={`restricted-${member.path}`} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
                          <div className="min-w-0">
                            <code className="text-[12px] font-mono text-[var(--cx-text)]">{member.signature}</code>
                            {member.description && (
                              <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">{member.description}</p>
                            )}
                          </div>
                          <span
                            className="cx-status-badge uppercase text-[10px]"
                            data-tone={member.classification === "removed" ? "bad" : "warn"}
                          >
                            {member.classification}
                          </span>
                        </div>
                      ))}
                      {manifestData.restrictedIndicators.map((ind) => (
                        <div key={`restricted-ind-${ind.name}`} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
                          <div className="min-w-0">
                            <code className="text-[12px] font-mono text-[var(--cx-text)]">{ind.signature}</code>
                            {ind.description && (
                              <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">{ind.description}</p>
                            )}
                          </div>
                          <span
                            className="cx-status-badge uppercase text-[10px]"
                            data-tone={ind.classification === "removed" ? "bad" : "warn"}
                          >
                            {ind.classification}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12px] text-[var(--cx-text-muted)] m-0">No deprecated, internal, or removed entries matched.</p>
                  )}
                </section>

                <section className="grid gap-3" id="manifest-security">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={16} className="text-[var(--cx-accent)]" />
                    <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">Compatibility &amp; Security</h2>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] grid gap-1.5">
                      <strong className="text-[12px] text-[var(--cx-text)]">Compatibility</strong>
                      <pre className="m-0 text-[11px] font-mono text-[var(--cx-text-secondary)] overflow-x-auto">
                        {Object.keys(manifestData.compatibility).length ? JSON.stringify(manifestData.compatibility, null, 2) : "Not specified"}
                      </pre>
                    </div>
                    <div className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] grid gap-1.5">
                      <strong className="text-[12px] text-[var(--cx-text)]">Security sandbox rules</strong>
                      <pre className="m-0 text-[11px] font-mono text-[var(--cx-text-secondary)] overflow-x-auto">
                        {Object.keys(manifestData.security).length ? JSON.stringify(manifestData.security, null, 2) : "Not specified"}
                      </pre>
                    </div>
                  </div>
                </section>
              </>
            )}
          </div>
        ) : (
          <>
            {docsQuery.isLoading && (
              <p className="text-[12.5px] text-[var(--cx-text-muted)]">Loading documentation index…</p>
            )}

            {docsQuery.isError && (
              <div className="max-w-[640px] p-4 rounded-lg border border-[var(--cx-warn)]/40 bg-[var(--cx-warn-soft)] grid gap-2.5">
                <strong className="text-[13px] text-[var(--cx-text)]">Documentation unavailable</strong>
                <span className="text-[12px] text-[var(--cx-text-secondary)]">
                  The CoreX API could not load the documentation index. Verify the engine is running, or open API Manifest Reference in the sidebar.
                </span>
                <div>
                  <button type="button" className="cx-btn-secondary text-[11.5px] py-1 px-3" onClick={() => void docsQuery.refetch()}>
                    <RefreshCw size={12} /> Retry
                  </button>
                </div>
              </div>
            )}

            {activeDoc && (
              <div className="max-w-[820px]">
                <header className="pb-5 mb-6 border-b border-[var(--cx-border)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono uppercase tracking-wider text-[var(--cx-text-muted)] mb-2">
                    <span>corex-strategy-engine / {activeDoc.slug}.md</span>
                    <span>
                      {contentQuery.data?.revision
                        ? `rev ${contentQuery.data.revision.slice(0, 12)}`
                        : "server reference"}
                    </span>
                  </div>
                  <h1 className="text-[24px] font-semibold tracking-tight text-[var(--cx-text)] m-0">
                    {activeDoc.title}
                  </h1>
                  {activeDoc.summary && (
                    <p className="text-[13.5px] text-[var(--cx-text-muted)] mt-2 mb-0 leading-relaxed">
                      {activeDoc.summary}
                    </p>
                  )}
                </header>

                {contentQuery.isLoading && (
                  <div className="grid gap-2.5 py-4">
                    <div className="h-4 w-2/3 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
                    <div className="h-4 w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
                    <div className="h-4 w-4/5 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
                  </div>
                )}

                {contentQuery.isError && (
                  <div className="p-4 rounded-lg border border-[var(--cx-warn)]/40 bg-[var(--cx-warn-soft)] grid gap-2.5">
                    <strong className="text-[13px] text-[var(--cx-text)]">Could not load this document</strong>
                    <span className="text-[12px] text-[var(--cx-text-secondary)]">
                      Retry the request or choose another document from the explorer.
                    </span>
                    <div>
                      <button type="button" className="cx-btn-secondary text-[11.5px] py-1 px-3" onClick={() => void contentQuery.refetch()}>
                        <RefreshCw size={12} /> Retry
                      </button>
                    </div>
                  </div>
                )}

                {contentQuery.data && (
                  <MarkdownRenderer
                    markdown={contentQuery.data.content}
                    navigate={navigate}
                    onAnchorClick={scrollToHeading}
                  />
                )}
              </div>
            )}
          </>
        )}
      </article>

      {/* ── Right Outline TOC Pane ── */}
      <aside className="cx-docs-outline" aria-label="On this page">
        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)] mb-2.5 px-1.5">
          <Hash size={12} />
          <span>On this page</span>
        </div>
        {headings.length ? (
          <nav className="grid gap-0.5">
            {headings.map((heading) => (
              <button
                key={heading.id}
                type="button"
                onClick={() => scrollToHeading(heading.id)}
                className={`text-left py-1 px-1.5 rounded text-[11.5px] text-[var(--cx-text-secondary)] hover:bg-[var(--cx-bg-hover)] hover:text-[var(--cx-text)] truncate transition-colors ${
                  heading.level === 3 ? "pl-4 text-[11px]" : heading.level === 4 ? "pl-6 text-[10.5px] text-[var(--cx-text-muted)]" : ""
                }`}
                title={heading.text}
              >
                {heading.text}
              </button>
            ))}
          </nav>
        ) : (
          <p className="text-[11px] text-[var(--cx-text-muted)] px-1.5 m-0">
            No section headings in this document.
          </p>
        )}
      </aside>
    </section>
  );
}
