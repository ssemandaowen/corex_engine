export interface DocHeading {
  id: string;
  level: 1 | 2 | 3 | 4;
  text: string;
}

export interface ListItem {
  text: string;
  children: ListBlock[];
}

export interface ListBlock {
  type: "ul" | "ol";
  items: ListItem[];
}

export type MdBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; id: string; text: string }
  | { type: "code"; value: string; lang: string }
  | { type: "hr" }
  | { type: "quote"; paragraphs: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "p"; text: string }
  | ListBlock;

function stripInlineSyntax(text: string): string {
  return text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

export function slugifyHeading(text: string): string {
  return stripInlineSyntax(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-") || "section";
}

function splitTableCells(row: string): string[] {
  const trimmed = row.trim();
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i];
    if (ch === "`") {
      inCode = !inCode;
      current += ch;
    } else if (ch === "|" && !inCode && stripped[i - 1] !== "\\") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  return /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed)
    || /^\|?\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

function parseList(lines: string[], startIndex: number): { block: ListBlock; nextIndex: number } {
  const firstMatch = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[startIndex]);
  const baseIndent = firstMatch ? firstMatch[1].length : 0;
  const ordered = Boolean(firstMatch && /^\d+\./.test(firstMatch[2]));
  const items: ListItem[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      if (i + 1 < lines.length) {
        const nextMatch = /^(\s*)([-*+]|\d+\.)\s+/.exec(lines[i + 1]);
        if (nextMatch && nextMatch[1].length >= baseIndent) {
          i += 1;
          continue;
        }
      }
      break;
    }

    const match = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (!match) {
      if (items.length && /^\s{2,}\S/.test(line)) {
        items[items.length - 1].text += ` ${line.trim()}`;
        i += 1;
        continue;
      }
      break;
    }

    const indent = match[1].length;
    const itemOrdered = /^\d+\./.test(match[2]);

    if (indent < baseIndent) break;
    if (indent > baseIndent && items.length) {
      const nested = parseList(lines, i);
      items[items.length - 1].children.push(nested.block);
      i = nested.nextIndex;
      continue;
    }
    if (indent === baseIndent && itemOrdered !== ordered) break;

    items.push({ text: match[3].trim(), children: [] });
    i += 1;
  }

  return { block: { type: ordered ? "ol" : "ul", items }, nextIndex: i };
}

export function parseMarkdown(markdown: string): { blocks: MdBlock[]; headings: DocHeading[] } {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  const headings: DocHeading[] = [];
  const usedIds = new Map<string, number>();

  const uniqueHeadingId = (rawText: string) => {
    const base = slugifyHeading(rawText);
    const seen = usedIds.get(base) || 0;
    usedIds.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${seen + 1}`;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    const fenceMatch = /^(`{3,}|~{3,})\s*(.*)$/.exec(trimmed);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const lang = fenceMatch[2].trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const closeLine = lines[i].trim();
        if (closeLine.startsWith(fenceChar.repeat(fenceLen)) && closeLine.slice(fenceLen).trim() === "") {
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({ type: "code", value: codeLines.join("\n"), lang });
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      const text = headingMatch[2];
      const id = uniqueHeadingId(text);
      headings.push({ id, level, text: stripInlineSyntax(text) });
      blocks.push({ type: "heading", level, id, text });
      i += 1;
      continue;
    }

    if (
      (trimmed.startsWith("|") && trimmed.includes("|", 1))
      || (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      const rawRows: string[] = [line];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && lines[j].includes("|")) {
        rawRows.push(lines[j]);
        j += 1;
      }
      if (rawRows.length >= 2 && isTableSeparator(rawRows[1])) {
        const headers = splitTableCells(rawRows[0]);
        const rows = rawRows.slice(2).filter((r) => !isTableSeparator(r)).map(splitTableCells);
        blocks.push({ type: "table", headers, rows });
        i = j;
        continue;
      }
    }

    if (/^>\s?/.test(trimmed)) {
      const paragraphs: string[] = [];
      let current: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        const content = lines[i].trim().replace(/^>\s?/, "");
        if (!content.trim()) {
          if (current.length) {
            paragraphs.push(current.join(" "));
            current = [];
          }
        } else {
          current.push(content.trim());
        }
        i += 1;
      }
      if (current.length) paragraphs.push(current.join(" "));
      blocks.push({ type: "quote", paragraphs });
      continue;
    }

    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      const parsed = parseList(lines, i);
      blocks.push(parsed.block);
      i = parsed.nextIndex;
      continue;
    }

    const paragraph: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      const nextTrimmed = next.trim();
      if (
        !nextTrimmed
        || /^(`{3,}|~{3,})/.test(nextTrimmed)
        || /^#{1,4}\s/.test(nextTrimmed)
        || /^(?:---+|\*\*\*+|___+)$/.test(nextTrimmed)
        || /^>\s?/.test(nextTrimmed)
        || /^\s*(?:[-*+]|\d+\.)\s+/.test(next)
        || (nextTrimmed.startsWith("|") && nextTrimmed.includes("|", 1))
      ) {
        break;
      }
      paragraph.push(nextTrimmed);
      i += 1;
    }
    blocks.push({ type: "p", text: paragraph.join(" ") });
  }

  return { blocks, headings };
}

export function extractHeadings(markdown: string): DocHeading[] {
  return parseMarkdown(markdown).headings;
}
