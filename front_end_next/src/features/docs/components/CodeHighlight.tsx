import { useState, type ReactNode } from "react";
import { Check, Copy, Terminal } from "lucide-react";

const JS_KEYWORDS = new Set([
  "abstract", "as", "async", "await", "break", "case", "catch", "class", "const",
  "continue", "debugger", "default", "delete", "do", "else", "enum", "export",
  "extends", "false", "finally", "for", "from", "function", "if", "implements",
  "import", "in", "instanceof", "interface", "let", "new", "null", "of",
  "package", "private", "protected", "public", "readonly", "return", "static",
  "super", "switch", "this", "throw", "true", "try", "type", "typeof",
  "undefined", "var", "void", "while", "with", "yield",
]);

const BASH_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "for", "do", "done", "while", "until",
  "case", "esac", "in", "function", "export", "local", "return", "exit", "set",
  "npm", "npx", "node", "curl", "git",
]);

const BUILTIN_TYPES = new Set([
  "Array", "Boolean", "Date", "Error", "Map", "Math", "Number", "Object",
  "Promise", "Record", "RegExp", "Set", "String", "Symbol", "unknown", "never",
  "any", "boolean", "number", "string", "object",
]);

type TokenKind = "plain" | "kw" | "str" | "num" | "cmt" | "fn" | "type" | "op";

interface HighlightToken {
  kind: TokenKind;
  text: string;
}

const TOKEN_CLASS: Record<TokenKind, string | undefined> = {
  plain: undefined,
  kw: "cx-tok-kw",
  str: "cx-tok-str",
  num: "cx-tok-num",
  cmt: "cx-tok-cmt",
  fn: "cx-tok-fn",
  type: "cx-tok-type",
  op: "cx-tok-op",
};

function tokenizeLine(line: string, lang: string, inBlockComment: boolean): { tokens: HighlightToken[]; inBlockComment: boolean } {
  const tokens: HighlightToken[] = [];
  const lowerLang = lang.toLowerCase();
  const isJs = ["js", "jsx", "ts", "tsx", "javascript", "typescript", "mjs", "cjs"].includes(lowerLang);
  const isJson = lowerLang === "json";
  const isShell = ["sh", "bash", "zsh", "shell"].includes(lowerLang);

  let i = 0;
  let blockComment = inBlockComment;

  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += text;
    } else {
      tokens.push({ kind, text });
    }
  };

  while (i < line.length) {
    if (blockComment) {
      const end = line.indexOf("*/", i);
      if (end === -1) {
        push("cmt", line.slice(i));
        i = line.length;
      } else {
        push("cmt", line.slice(i, end + 2));
        i = end + 2;
        blockComment = false;
      }
      continue;
    }

    const ch = line[i];

    // Comments
    if ((isJs || isJson) && ch === "/" && line[i + 1] === "/") {
      push("cmt", line.slice(i));
      break;
    }
    if (isJs && ch === "/" && line[i + 1] === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end === -1) {
        push("cmt", line.slice(i));
        blockComment = true;
        break;
      }
      push("cmt", line.slice(i, end + 2));
      i = end + 2;
      continue;
    }
    if (isShell && ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      push("cmt", line.slice(i));
      break;
    }

    // Strings & template literals
    if (ch === '"' || ch === "'" || (isJs && ch === "`")) {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      const literal = line.slice(i, j);
      // JSON property keys look distinct from values
      if (isJson && /^\s*:/.test(line.slice(j))) {
        push("type", literal);
      } else {
        push("str", literal);
      }
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      const numMatch = /^(?:0x[0-9a-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)/.exec(line.slice(i));
      if (numMatch) {
        push("num", numMatch[0]);
        i += numMatch[0].length;
        continue;
      }
    }

    // Identifiers / keywords / function calls / types
    if (/[A-Za-z_$]/.test(ch)) {
      const idMatch = /^[A-Za-z_$][A-Za-z0-9_$-]*/.exec(line.slice(i));
      if (idMatch) {
        const word = idMatch[0];
        const nextChar = line[i + word.length];
        if (isJson && (word === "true" || word === "false" || word === "null")) {
          push("kw", word);
        } else if (isJs && JS_KEYWORDS.has(word)) {
          push("kw", word);
        } else if (isShell && BASH_KEYWORDS.has(word)) {
          push("kw", word);
        } else if (BUILTIN_TYPES.has(word) || (isJs && /^[A-Z][A-Za-z0-9]*$/.test(word))) {
          push("type", word);
        } else if (nextChar === "(") {
          push("fn", word);
        } else {
          push("plain", word);
        }
        i += word.length;
        continue;
      }
    }

    // Operators & punctuation
    if (/[=<>!+\-*/%&|^~?:{}]/.test(ch)) {
      push("op", ch);
      i += 1;
      continue;
    }

    push("plain", ch);
    i += 1;
  }

  return { tokens, inBlockComment: blockComment };
}

export function highlightCodeLines(code: string, lang: string): ReactNode[][] {
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  let inBlockComment = false;
  return lines.map((line, lineIdx) => {
    const res = tokenizeLine(line, lang, inBlockComment);
    inBlockComment = res.inBlockComment;
    if (!res.tokens.length) return [" "];
    return res.tokens.map((tok, tokIdx) => {
      const cls = TOKEN_CLASS[tok.kind];
      return cls ? (
        <span key={`${lineIdx}-${tokIdx}`} className={cls}>
          {tok.text}
        </span>
      ) : (
        tok.text
      );
    });
  });
}

export function CodeHighlight({ code, language }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);
  const lang = (language || "text").trim();
  const lines = highlightCodeLines(code, lang);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="cx-code-block">
      <div className="cx-code-header">
        <span className="inline-flex items-center gap-1.5 font-mono uppercase tracking-wider text-[10.5px]">
          <Terminal size={12} />
          {lang || "plaintext"}
        </span>
        <button
          type="button"
          onClick={() => void copyCode()}
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] text-[11px] text-[var(--cx-text-secondary)] hover:text-[var(--cx-text)] hover:border-[var(--cx-border-strong)] transition-colors"
        >
          {copied ? <Check size={12} className="text-[var(--cx-good)]" /> : <Copy size={12} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="cx-code-pre">
        <code>
          {lines.map((lineNodes, idx) => (
            <div key={idx} className="flex min-w-max">
              <span
                aria-hidden="true"
                className="select-none w-9 pr-3 text-right text-[var(--cx-text-muted)]/55 shrink-0"
              >
                {idx + 1}
              </span>
              <span className="flex-1">{lineNodes}</span>
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}
