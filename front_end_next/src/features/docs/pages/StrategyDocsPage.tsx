import { Fragment, useMemo, useState } from "react";
import type { JSX, ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, FileText, Search, Terminal } from "lucide-react";
import { http } from "../../../core/api/http";
import "./strategy-docs.css";

type DocEntry = { slug: string; title: string; summary: string };
type DocContent = DocEntry & { content: string; revision: string };
const docLinks: Record<string, string> = {
  "AUTHORING_GUIDE.md": "authoring-guide", "API.md": "api", "ARCHITECTURE.md": "architecture",
  "INDICATORS.md": "indicators", "KNOWN_ISSUES.md": "known-issues",
  "../README.md": "package-overview", "../src/strategyTemplate.txt": "template",
};

function inlineMarkdown(source: string, key: string, navigate: (slug: string) => void) {
  const token = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let index = 0;
  for (const match of source.matchAll(token)) {
    const start = match.index ?? 0;
    if (start > cursor) nodes.push(source.slice(cursor, start));
    if (match[1]) nodes.push(<code key={`${key}-${index++}`}>{match[1]}</code>);
    else if (match[2]) nodes.push(<strong key={`${key}-${index++}`}>{match[2]}</strong>);
    else if (match[3]) nodes.push(<em key={`${key}-${index++}`}>{match[3]}</em>);
    else {
      const href = match[5];
      const slug = docLinks[href.split("#")[0]];
      if (slug) nodes.push(<a key={`${key}-${index++}`} href={`#doc/${slug}`} onClick={(event) => { event.preventDefault(); navigate(slug); }}>{match[4]}</a>);
      else if (/^https:\/\//i.test(href)) nodes.push(<a key={`${key}-${index++}`} href={href} target="_blank" rel="noreferrer noopener">{match[4]}</a>);
      else nodes.push(match[4]);
    }
    cursor = start + match[0].length;
  }
  if (cursor < source.length) nodes.push(source.slice(cursor));
  return nodes.map((node, i) => <Fragment key={`${key}-tail-${i}`}>{node}</Fragment>);
}

function MarkdownContent({ markdown, navigate }: { markdown: string; navigate: (slug: string) => void }) {
  const blocks = useMemo(() => {
    const lines = markdown.replace(/\r\n/g, "\n").split("\n");
    const out: Array<{ type: string; value: string; lang?: string }> = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (line.startsWith("```")) {
        const lang = line.slice(3).trim(); const code: string[] = []; i++;
        while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
        if (i < lines.length) i++;
        out.push({ type: "code", value: code.join("\n"), lang }); continue;
      }
      if (/^#{1,4}\s/.test(line)) { out.push({ type: `h${line.match(/^#+/)?.[0].length || 2}`, value: line.replace(/^#{1,4}\s+/, "") }); i++; continue; }
      if (/^\|.*\|$/.test(line.trim())) { const rows: string[] = []; while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]); out.push({ type: "table", value: rows.join("\n") }); continue; }
      if (/^>\s?/.test(line)) { const q: string[] = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, "")); out.push({ type: "quote", value: q.join(" ") }); continue; }
      if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
        const ordered = /^\d+\.\s+/.test(line); const pattern = ordered ? /^\d+\.\s+/ : /^[-*]\s+/; const items: string[] = [];
        while (i < lines.length && pattern.test(lines[i])) items.push(lines[i++].replace(pattern, ""));
        out.push({ type: ordered ? "ol" : "ul", value: items.join("\n") }); continue;
      }
      const paragraph = [line.trim()]; i++;
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>\s?|[-*]\s+|\d+\.\s+|\|.*\|$)/.test(lines[i])) paragraph.push(lines[i++].trim());
      out.push({ type: "p", value: paragraph.join(" ") });
    }
    return out;
  }, [markdown]);
  const renderInline = (value: string, key: string) => inlineMarkdown(value, key, navigate);
  return <div className="docs-markdown">{blocks.map((block, index) => {
    const key = `md-${index}`;
    if (block.type === "code") return <div className="docs-code" key={key}><div className="docs-code-toolbar"><span><Terminal size={13} /> {block.lang || "Code"}</span><button type="button" onClick={() => void navigator.clipboard.writeText(block.value)}>Copy</button></div><pre><code>{block.value}</code></pre></div>;
    if (block.type === "p") return <p key={key}>{renderInline(block.value, key)}</p>;
    if (block.type === "quote") return <blockquote key={key}>{renderInline(block.value, key)}</blockquote>;
    if (block.type === "ul" || block.type === "ol") { const Tag = block.type; return <Tag key={key}>{block.value.split("\n").map((item, n) => <li key={n}>{renderInline(item, `${key}-${n}`)}</li>)}</Tag>; }
    if (block.type === "table") {
      const rows = block.value.split("\n").filter((row) => !/^\|?\s*:?-{3,}/.test(row.trim())).map((row) => row.split("|").slice(1, -1).map((cell) => cell.trim()));
      return <div className="docs-table-wrap" key={key}><table><thead><tr>{(rows[0] || []).map((cell, n) => <th key={n}>{renderInline(cell, `${key}-h-${n}`)}</th>)}</tr></thead><tbody>{rows.slice(1).map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{renderInline(cell, `${key}-${r}-${c}`)}</td>)}</tr>)}</tbody></table></div>;
    }
    const Heading = (`h${Number(block.type.slice(1))}`) as keyof JSX.IntrinsicElements;
    return <Heading key={key}>{renderInline(block.value, key)}</Heading>;
  })}</div>;
}

export default function StrategyDocsPage() {
  const [activeSlug, setActiveSlug] = useState("authoring-guide");
  const [search, setSearch] = useState("");
  const docsQuery = useQuery({
    queryKey: ["strategy-docs", "index"],
    queryFn: async () => (await http.get<{ success: boolean; payload: DocEntry[] }>("/api/strategies/docs")).data.payload,
    staleTime: 300_000,
  });
  const docs = docsQuery.data || [];
  const activeDoc = docs.find((doc) => doc.slug === activeSlug) || docs[0];
  const contentQuery = useQuery({
    queryKey: ["strategy-docs", "content", activeDoc?.slug],
    queryFn: async () => (await http.get<{ success: boolean; payload: DocContent }>(`/api/strategies/docs/${activeDoc!.slug}`)).data.payload,
    enabled: Boolean(activeDoc),
    staleTime: 300_000,
  });
  const filtered = docs.filter((doc) => `${doc.title} ${doc.summary}`.toLowerCase().includes(search.trim().toLowerCase()));
  const navigate = (slug: string) => { if (docs.some((doc) => doc.slug === slug)) setActiveSlug(slug); };

  return <div className="page strategy-docs-page">
    <header className="page-heading docs-page-heading">
      <div><p className="eyebrow">COREX DEVELOPER GUIDE</p><h1>Strategy documentation</h1><p className="muted">Server-managed Markdown references for writing, validating and operating CoreX strategies.</p></div>
      <div className="docs-version"><BookOpen size={15} /><span>Backend documentation</span></div>
    </header>
    <div className="docs-layout">
      <aside className="docs-sidebar">
        <label className="docs-search"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search documentation" aria-label="Search documentation" /></label>
        <nav aria-label="Strategy documentation"><div className="docs-nav-group"><span>STRATEGY ENGINE</span>
          {filtered.map((doc) => <button type="button" key={doc.slug} className={activeDoc?.slug === doc.slug ? "active" : ""} onClick={() => setActiveSlug(doc.slug)}><FileText size={13} />{doc.title}<ChevronRight size={13} /></button>)}
        </div>{!docsQuery.isLoading && !docsQuery.isError && filtered.length === 0 && <p className="docs-no-results">No matching documents.</p>}</nav>
        <div className="docs-sidebar-foot"><Terminal size={14} /><span>Markdown is served by the CoreX API.<br />The frontend does not own doc content.</span></div>
      </aside>
      <article className="docs-article">
        {docsQuery.isLoading && <p className="muted">Loading documentation index…</p>}
        {docsQuery.isError && <div className="docs-callout warning"><strong>Documentation unavailable</strong><span>The CoreX API could not load the index. Check that the engine is running.</span><button type="button" onClick={() => void docsQuery.refetch()}>Retry</button></div>}
        {activeDoc && <>
          <div className="docs-article-kicker"><span>COREX STRATEGY ENGINE</span><span>SERVER-SERVED MARKDOWN</span></div>
          <h2>{activeDoc.title}</h2><p className="docs-summary">{activeDoc.summary}</p>
          {contentQuery.isLoading && <p className="muted">Loading document…</p>}
          {contentQuery.isError && <div className="docs-callout warning"><strong>Could not load this document</strong><span>Retry the request or select another document.</span><button type="button" onClick={() => void contentQuery.refetch()}>Retry</button></div>}
          {contentQuery.data && <MarkdownContent markdown={contentQuery.data.content} navigate={navigate} />}
          <div className="docs-article-footer"><span>corex-strategy-engine/docs</span><span>{contentQuery.data?.revision ? `Revision ${contentQuery.data.revision.slice(0, 12)}` : "API-managed content"}</span></div>
        </>}
      </article>
    </div>
  </div>;
}
