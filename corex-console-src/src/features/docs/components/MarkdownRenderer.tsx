import { Fragment, useMemo, type JSX, type ReactNode } from "react";
import { CodeHighlight } from "./CodeHighlight";
import {
  extractHeadings,
  parseMarkdown,
  slugifyHeading,
  type DocHeading,
  type ListBlock,
} from "../lib/markdownParser";

export { extractHeadings, slugifyHeading, type DocHeading };

export const DOC_LINKS: Record<string, string> = {
  "AUTHORING_GUIDE.md": "authoring-guide",
  "API.md": "api",
  "ARCHITECTURE.md": "architecture",
  "INDICATORS.md": "indicators",
  "KNOWN_ISSUES.md": "known-issues",
  "../README.md": "package-overview",
  "README.md": "package-overview",
  "../src/strategyTemplate.txt": "template",
};

function renderInline(
  source: string,
  key: string,
  navigate: (slug: string, hash?: string) => void,
  onAnchorClick?: (id: string) => void,
): ReactNode {
  const token = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[((?:`[^`]+`|[^\]])+)\]\(([^)\s]+)\)/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let index = 0;

  for (const match of source.matchAll(token)) {
    const start = match.index ?? 0;
    if (start > cursor) nodes.push(source.slice(cursor, start));

    if (match[1] !== undefined) {
      nodes.push(<code key={`${key}-${index++}`}>{match[1]}</code>);
    } else if (match[2] !== undefined) {
      nodes.push(<strong key={`${key}-${index++}`}>{match[2]}</strong>);
    } else if (match[3] !== undefined) {
      nodes.push(<em key={`${key}-${index++}`}>{match[3]}</em>);
    } else {
      const labelSource = match[4];
      const href = match[5];
      const labelNode = renderInline(labelSource, `${key}-lbl-${index}`, navigate, onAnchorClick);
      const [filePart, hashPart] = href.split("#");
      const normalizedFile = filePart.replace(/^\.\//, "");
      const docSlug = DOC_LINKS[filePart] || DOC_LINKS[normalizedFile];

      if (docSlug) {
        nodes.push(
          <a
            key={`${key}-${index++}`}
            href={`#doc/${docSlug}${hashPart ? `#${hashPart}` : ""}`}
            onClick={(event) => {
              event.preventDefault();
              navigate(docSlug, hashPart);
            }}
          >
            {labelNode}
          </a>,
        );
      } else if (href.startsWith("#")) {
        const anchorId = href.slice(1);
        nodes.push(
          <a
            key={`${key}-${index++}`}
            href={href}
            onClick={(event) => {
              event.preventDefault();
              onAnchorClick?.(anchorId);
            }}
          >
            {labelNode}
          </a>,
        );
      } else if (/^https:\/\//i.test(href)) {
        nodes.push(
          <a key={`${key}-${index++}`} href={href} target="_blank" rel="noreferrer noopener">
            {labelNode}
          </a>,
        );
      } else {
        nodes.push(<Fragment key={`${key}-${index++}`}>{labelNode}</Fragment>);
      }
    }

    cursor = start + match[0].length;
  }

  if (cursor < source.length) nodes.push(source.slice(cursor));
  return nodes.map((node, i) => <Fragment key={`${key}-tail-${i}`}>{node}</Fragment>);
}

function ListRenderer({
  block,
  blockKey,
  navigate,
  onAnchorClick,
}: {
  block: ListBlock;
  blockKey: string;
  navigate: (slug: string, hash?: string) => void;
  onAnchorClick?: (id: string) => void;
}) {
  const Tag = block.type;
  return (
    <Tag>
      {block.items.map((item, idx) => (
        <li key={`${blockKey}-${idx}`}>
          {renderInline(item.text, `${blockKey}-${idx}`, navigate, onAnchorClick)}
          {item.children.map((child, childIdx) => (
            <ListRenderer
              key={`${blockKey}-${idx}-sub-${childIdx}`}
              block={child}
              blockKey={`${blockKey}-${idx}-sub-${childIdx}`}
              navigate={navigate}
              onAnchorClick={onAnchorClick}
            />
          ))}
        </li>
      ))}
    </Tag>
  );
}

export function MarkdownRenderer({
  markdown,
  navigate,
  onAnchorClick,
}: {
  markdown: string;
  navigate: (slug: string, hash?: string) => void;
  onAnchorClick?: (id: string) => void;
}) {
  const { blocks } = useMemo(() => parseMarkdown(markdown), [markdown]);

  return (
    <div className="cx-markdown">
      {blocks.map((block, index) => {
        const key = `md-${index}`;
        if (block.type === "code") {
          return <CodeHighlight key={key} code={block.value} language={block.lang} />;
        }
        if (block.type === "hr") {
          return <hr key={key} />;
        }
        if (block.type === "p") {
          return <p key={key}>{renderInline(block.text, key, navigate, onAnchorClick)}</p>;
        }
        if (block.type === "quote") {
          return (
            <blockquote key={key}>
              {block.paragraphs.map((p, pIdx) => (
                <p key={`${key}-q-${pIdx}`}>{renderInline(p, `${key}-q-${pIdx}`, navigate, onAnchorClick)}</p>
              ))}
            </blockquote>
          );
        }
        if (block.type === "ul" || block.type === "ol") {
          return (
            <ListRenderer
              key={key}
              block={block}
              blockKey={key}
              navigate={navigate}
              onAnchorClick={onAnchorClick}
            />
          );
        }
        if (block.type === "table") {
          return (
            <div className="cx-md-table-wrap" key={key}>
              <table>
                <thead>
                  <tr>
                    {block.headers.map((cell, n) => (
                      <th key={n}>{renderInline(cell, `${key}-h-${n}`, navigate, onAnchorClick)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, r) => (
                    <tr key={r}>
                      {block.headers.map((_, c) => (
                        <td key={c}>
                          {renderInline(row[c] ?? "", `${key}-${r}-${c}`, navigate, onAnchorClick)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === "heading") {
          const Heading = (`h${block.level}`) as keyof JSX.IntrinsicElements;
          return (
            <Heading key={key} id={block.id}>
              {renderInline(block.text, key, navigate, onAnchorClick)}
            </Heading>
          );
        }

        return null;
      })}
    </div>
  );
}
