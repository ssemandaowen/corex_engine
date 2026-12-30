import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import * as monaco from "monaco-editor";
import type { editor } from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
import { strategiesApi } from "../../../core/api/strategies";
import type { StrategyManifest } from "../../../core/contracts/strategyManifest";
import type { StrategyDiagnostic } from "../../../core/contracts/strategies";
import type { EditorPreferences, EditorViewState } from "../state/workspace";
import { registerStrategyModelDisposer } from "../lib/modelDisposalRegistry";
import { APP_THEMES, readCssToken, useThemeStore } from "../../../core/theme/theme";



type ManifestMemberSuggestion = {
  path: string;
  signature: string;
  scope: string;
  example: string;
  description: string;
  insertText: string;
  kind: string;
};

type ManifestIndicatorSuggestion = {
  name: string;
  signature: string;
  category: string;
  description: string;
  insertText: string;
};

function manifestString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function manifestRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function isManifestAuthoringAllowed(classification: string): boolean {
  return !["deprecated", "internal", "removed"].includes(classification.toLowerCase());
}

function manifestMemberSuggestions(manifest: StrategyManifest): ManifestMemberSuggestion[] {
  return (manifest.editor?.members ?? [])
    .filter((member) => isManifestAuthoringAllowed(member.classification))
    .map((member) => {
      const raw = member as unknown as Record<string, unknown>;
      const path = manifestString(raw.path, member.id || member.name);
      return {
        path,
        signature: manifestString(raw.signature, path),
        scope: manifestString(raw.scope, member.owner),
        example: manifestString(raw.example),
        description: manifestString(raw.description),
        insertText: manifestString(raw.insertText, path),
        kind: member.kind,
      };
    });
}

function manifestIndicatorSuggestions(manifest: StrategyManifest): ManifestIndicatorSuggestion[] {
  const raw = manifest.indicators as unknown;
  const entries: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray(manifestRecord(raw).items)
      ? manifestRecord(raw).items as unknown[]
      : Object.entries(manifestRecord(raw)).map(([name, value]) => ({ name, ...manifestRecord(value) }));

  return entries.flatMap((entry) => {
    const item = manifestRecord(entry);
    const name = manifestString(item.name || item.id);
    if (!name || !isManifestAuthoringAllowed(manifestString(item.classification, "canonical"))) return [];
    return [{
      name,
      signature: manifestString(item.signature, name),
      category: manifestString(item.category, "indicator"),
      description: manifestString(item.description),
      insertText: manifestString(item.insertText, name),
    }];
  });
}

export interface CodeEditorHandle {
  focus: () => void;
  goTo: (line?: number, column?: number) => void;
  flush: () => void;
}

interface CodeEditorProps {
  documentId: string;
  value: string;
  onChange: (value: string) => void;
  diagnostics?: StrategyDiagnostic[];
  readOnly?: boolean;
  viewState?: EditorViewState;
  preferences?: EditorPreferences;
  onViewStateChange?: (state: EditorViewState) => void;
}

type MonacoEnvironment = {
  getWorker: (_workerId: string, label: string) => Worker;
};

const globalWithMonaco = globalThis as typeof globalThis & { MonacoEnvironment?: MonacoEnvironment };
if (!globalWithMonaco.MonacoEnvironment) {
  globalWithMonaco.MonacoEnvironment = {
    getWorker(_workerId, label) {
      if (label === "typescript" || label === "javascript") return new TypeScriptWorker();
      return new EditorWorker();
    },
  };
}

function stripHash(color: string, fallback: string): string {
  const clean = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean.slice(1);
  if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    return clean.slice(1).split("").map((c) => c + c).join("");
  }
  return fallback;
}

function buildMonacoTheme(isDark: boolean): monaco.editor.IStandaloneThemeData {
  const bg = readCssToken("--cx-bg-sunken", isDark ? "#090e14" : "#eef2f7");
  const surface = readCssToken("--cx-bg-surface", isDark ? "#121923" : "#ffffff");
  const elevated = readCssToken("--cx-bg-elevated", isDark ? "#17202d" : "#f8fafd");
  const border = readCssToken("--cx-border", isDark ? "#212d3d" : "#dce3ee");
  const borderStrong = readCssToken("--cx-border-strong", isDark ? "#314258" : "#c3cede");
  const text = readCssToken("--cx-text", isDark ? "#e6edf6" : "#0f172a");
  const muted = readCssToken("--cx-text-muted", isDark ? "#7b8ba1" : "#64748b");
  const accent = readCssToken("--cx-accent", isDark ? "#5b9bf3" : "#2563eb");
  const bad = readCssToken("--cx-bad", isDark ? "#ef6f6f" : "#dc2626");
  const warn = readCssToken("--cx-warn", isDark ? "#e6ae4c" : "#b45309");

  const kw = stripHash(readCssToken("--cx-syntax-kw", "#c792ea"), "c792ea");
  const str = stripHash(readCssToken("--cx-syntax-str", "#a9dc76"), "a9dc76");
  const num = stripHash(readCssToken("--cx-syntax-num", "#f78c6c"), "f78c6c");
  const cmt = stripHash(readCssToken("--cx-syntax-cmt", "#637389"), "637389");
  const fn = stripHash(readCssToken("--cx-syntax-fn", "#78a9ff"), "78a9ff");
  const type = stripHash(readCssToken("--cx-syntax-type", "#7dd3fc"), "7dd3fc");
  const op = stripHash(readCssToken("--cx-syntax-op", "#89ddff"), "89ddff");

  return {
    base: isDark ? "vs-dark" : "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: cmt, fontStyle: "italic" },
      { token: "keyword", foreground: kw },
      { token: "string", foreground: str },
      { token: "number", foreground: num },
      { token: "identifier.function", foreground: fn },
      { token: "type", foreground: type },
      { token: "delimiter", foreground: op },
    ],
    colors: {
      "editor.background": bg,
      "editor.foreground": text,
      "editorLineNumber.foreground": muted,
      "editorLineNumber.activeForeground": text,
      "editorCursor.foreground": accent,
      "editor.selectionBackground": isDark ? "#264061" : "#bfdbfe",
      "editor.inactiveSelectionBackground": isDark ? "#1b2e46" : "#dbeafe",
      "editor.lineHighlightBackground": surface,
      "editorIndentGuide.background1": border,
      "editorIndentGuide.activeBackground1": borderStrong,
      "editorWidget.background": elevated,
      "editorWidget.border": borderStrong,
      "editorSuggestWidget.background": elevated,
      "editorSuggestWidget.border": borderStrong,
      "editorSuggestWidget.selectedBackground": isDark ? "#22344d" : "#e2e8f0",
      "editorGutter.background": bg,
      "editorError.foreground": bad,
      "editorWarning.foreground": warn,
    },
  };
}

function modelUriFor(documentId: string) {
  return monaco.Uri.parse(`corex://strategies/${encodeURIComponent(documentId)}.js`);
}

const fullViewStatesByDocId = new Map<string, editor.ICodeEditorViewState | null>();

registerStrategyModelDisposer(
  (documentId) => {
    fullViewStatesByDocId.delete(documentId);
    const model = monaco.editor.getModel(modelUriFor(documentId));
    if (model && !model.isDisposed()) {
      model.dispose();
    }
  },
  () => {
    fullViewStatesByDocId.clear();
    for (const model of monaco.editor.getModels()) {
      if (model.uri.scheme === "corex" && !model.isDisposed()) {
        model.dispose();
      }
    }
  },
);

function applyDiagnosticsToModel(model: monaco.editor.ITextModel, diagnostics: StrategyDiagnostic[]) {
  if (model.isDisposed()) return;
  const markers: monaco.editor.IMarkerData[] = diagnostics.map((item) => {
    const lineNumber = Math.min(Math.max(1, item.line || 1), model.getLineCount());
    const maxColumn = model.getLineMaxColumn(lineNumber);
    const startColumn = Math.min(Math.max(1, item.column || 1), maxColumn);
    const severity = String(item.severity || "error").toLowerCase();
    return {
      severity: severity === "warning"
        ? monaco.MarkerSeverity.Warning
        : severity === "info" || severity === "hint"
          ? monaco.MarkerSeverity.Info
          : monaco.MarkerSeverity.Error,
      message: item.message,
      code: item.code,
      startLineNumber: lineNumber,
      endLineNumber: lineNumber,
      startColumn,
      endColumn: Math.min(maxColumn, startColumn + 1),
      source: "CoreX compiler",
    };
  });
  monaco.editor.setModelMarkers(model, "corex-compiler", markers);
}

/**
 * Direct Monaco host (React 19 StrictMode-safe):
 * - Creates and disposes its own `monaco.editor.IStandaloneCodeEditor` cleanly inside `useEffect`.
 * - Caches one `ITextModel` per strategy URI so switching tabs swaps models in <1ms
 *   and preserves full undo/redo history + syntax tokenization across mounts.
 * - Debounces Zustand buffer updates (~120ms) and flushes immediately on tab switch/unmount.
 */
export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  {
    documentId,
    value,
    onChange,
    diagnostics = [],
    readOnly = false,
    viewState,
    preferences = { fontSize: 13, minimap: true, wordWrap: "off" },
    onViewStateChange,
  },
  ref,
) {
  const themeId = useThemeStore((state) => state.theme);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const fullViewStatesRef = useRef(fullViewStatesByDocId);
  const activeDocIdRef = useRef<string>(documentId);
  const suppressingChangeRef = useRef(false);

  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  const latestViewStateRef = useRef(viewState);
  latestViewStateRef.current = viewState;

  const latestDiagnosticsRef = useRef(diagnostics);
  latestDiagnosticsRef.current = diagnostics;

  const latestPreferencesRef = useRef(preferences);
  latestPreferencesRef.current = preferences;

  const latestReadOnlyRef = useRef(readOnly);
  latestReadOnlyRef.current = readOnly;

  const latestThemeIdRef = useRef(themeId);
  latestThemeIdRef.current = themeId;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const viewStateCallbackRef = useRef(onViewStateChange);
  viewStateCallbackRef.current = onViewStateChange;

  const pendingCodeRef = useRef<{ docId: string; code: string } | null>(null);
  const changeTimerRef = useRef<number | null>(null);
  const viewStateTimerRef = useRef<number | null>(null);
  const pendingViewStateRef = useRef<{ docId: string; state: EditorViewState } | null>(null);

  const flushPendingCode = useCallback(() => {
    if (changeTimerRef.current !== null) {
      window.clearTimeout(changeTimerRef.current);
      changeTimerRef.current = null;
    }
    const pending = pendingCodeRef.current;
    pendingCodeRef.current = null;
    if (pending && pending.docId === activeDocIdRef.current) {
      onChangeRef.current(pending.code);
    }
  }, []);

  const flushViewState = useCallback(() => {
    if (viewStateTimerRef.current !== null) {
      window.clearTimeout(viewStateTimerRef.current);
      viewStateTimerRef.current = null;
    }
    const pending = pendingViewStateRef.current;
    pendingViewStateRef.current = null;
    if (pending && pending.docId === activeDocIdRef.current) {
      viewStateCallbackRef.current?.(pending.state);
    }
  }, []);

  useImperativeHandle(ref, () => ({
    focus() {
      editorRef.current?.focus();
    },
    goTo(line, column) {
      const instance = editorRef.current;
      const model = instance?.getModel();
      if (!instance || !model || model.isDisposed() || !line || line < 1) return;
      const lineNumber = Math.min(line, model.getLineCount());
      const position = {
        lineNumber,
        column: Math.min(Math.max(1, column || 1), model.getLineMaxColumn(lineNumber)),
      };
      instance.setPosition(position);
      instance.revealPositionInCenter(position);
      instance.focus();
    },
    flush() {
      flushPendingCode();
      flushViewState();
    },
  }), [flushPendingCode, flushViewState]);

  const defineActiveTheme = useCallback((id: string) => {
    const meta = APP_THEMES.find((item) => item.id === id);
    const themeData = buildMonacoTheme(meta?.isDark ?? true);
    monaco.editor.defineTheme("corex-theme", themeData);
    monaco.editor.setTheme("corex-theme");
  }, []);

  const manifestQuery = useQuery({
    queryKey: ["strategies", "manifest"],
    queryFn: strategiesApi.manifest,
    staleTime: 300_000,
    retry: false,
  });

  useEffect(() => {
    defineActiveTheme(themeId);
  }, [defineActiveTheme, themeId]);

  useEffect(() => {
    const manifest = manifestQuery.data;
    if (!manifest) return;
    const supportedMembers = manifestMemberSuggestions(manifest);
    const supportedIndicators = manifestIndicatorSuggestions(manifest);
    if (!supportedMembers.length && !supportedIndicators.length) return;

    const disposable = monaco.languages.registerCompletionItemProvider("javascript", {
      triggerCharacters: ["."],
      provideCompletionItems(model, position) {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const memberSuggestions: monaco.languages.CompletionItem[] = supportedMembers.map((member) => {
          const kindLower = member.kind.toLowerCase();
          const kind = kindLower.includes("method")
            ? monaco.languages.CompletionItemKind.Method
            : kindLower.includes("prop") || kindLower.includes("field")
              ? monaco.languages.CompletionItemKind.Property
              : kindLower.includes("const")
                ? monaco.languages.CompletionItemKind.Constant
                : kindLower.includes("class")
                  ? monaco.languages.CompletionItemKind.Class
                  : monaco.languages.CompletionItemKind.Function;
          return {
            label: member.path,
            kind,
            detail: `${member.signature} (${member.scope})`,
            documentation: member.example
              ? `${member.description}\n\nExample:\n${member.example}`.trim()
              : member.description || undefined,
            insertText: member.insertText || member.path,
            range,
          };
        });
        const indicatorSuggestions: monaco.languages.CompletionItem[] = supportedIndicators.map((indicator) => ({
          label: indicator.name,
          kind: monaco.languages.CompletionItemKind.Function,
          detail: `${indicator.signature} [${indicator.category}]`,
          documentation: indicator.description || undefined,
          insertText: indicator.insertText || indicator.name,
          range,
        }));
        return {
          suggestions: [...memberSuggestions, ...indicatorSuggestions],
        };
      },
    });
    return () => disposable.dispose();
  }, [manifestQuery.data]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    defineActiveTheme(latestThemeIdRef.current);

    const docId = activeDocIdRef.current;
    const uri = modelUriFor(docId);
    let model = monaco.editor.getModel(uri);
    if (!model || model.isDisposed()) {
      model = monaco.editor.createModel(latestValueRef.current, "javascript", uri);
    } else if (model.getValue() !== latestValueRef.current) {
      suppressingChangeRef.current = true;
      model.setValue(latestValueRef.current);
      suppressingChangeRef.current = false;
    }

    const monoFont = readCssToken(
      "--cx-font-mono",
      "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    );
    const prefs = latestPreferencesRef.current;

    const instance = monaco.editor.create(container, {
      model,
      theme: "corex-theme",
      automaticLayout: true,
      readOnly: latestReadOnlyRef.current,
      fontSize: prefs.fontSize,
      lineHeight: 21,
      fontFamily: monoFont,
      minimap: { enabled: prefs.minimap, scale: 0.8 },
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      cursorSmoothCaretAnimation: "on",
      renderLineHighlight: "all",
      renderWhitespace: "selection",
      tabSize: 2,
      insertSpaces: true,
      wordWrap: prefs.wordWrap,
      folding: true,
      glyphMargin: true,
      bracketPairColorization: { enabled: true },
      guides: { indentation: true, bracketPairs: true },
      suggest: { preview: true, showWords: true },
      quickSuggestions: true,
      parameterHints: { enabled: true },
    });

    editorRef.current = instance;

    const savedFull = fullViewStatesRef.current.get(docId);
    const initialView = latestViewStateRef.current;
    if (savedFull) {
      instance.restoreViewState(savedFull);
    } else if (initialView) {
      const lineNumber = Math.min(Math.max(1, initialView.lineNumber), model.getLineCount());
      instance.setPosition({
        lineNumber,
        column: Math.min(Math.max(1, initialView.column), model.getLineMaxColumn(lineNumber)),
      });
      instance.setScrollPosition({
        scrollTop: initialView.scrollTop,
        scrollLeft: initialView.scrollLeft,
      });
    }

    applyDiagnosticsToModel(model, latestDiagnosticsRef.current);

    const scheduleCodeSync = () => {
      if (suppressingChangeRef.current) return;
      const currentModel = instance.getModel();
      if (!currentModel || currentModel.isDisposed()) return;
      const targetDocId = activeDocIdRef.current;
      pendingCodeRef.current = { docId: targetDocId, code: currentModel.getValue() };
      if (changeTimerRef.current !== null) window.clearTimeout(changeTimerRef.current);
      changeTimerRef.current = window.setTimeout(() => {
        changeTimerRef.current = null;
        const pending = pendingCodeRef.current;
        pendingCodeRef.current = null;
        if (pending && pending.docId === activeDocIdRef.current) {
          onChangeRef.current(pending.code);
        }
      }, 120);
    };

    const captureViewState = () => {
      const position = instance.getPosition();
      const targetDocId = activeDocIdRef.current;
      fullViewStatesRef.current.set(targetDocId, instance.saveViewState());
      pendingViewStateRef.current = {
        docId: targetDocId,
        state: {
          lineNumber: position?.lineNumber || 1,
          column: position?.column || 1,
          scrollTop: instance.getScrollTop(),
          scrollLeft: instance.getScrollLeft(),
        },
      };
      if (viewStateTimerRef.current !== null) window.clearTimeout(viewStateTimerRef.current);
      viewStateTimerRef.current = window.setTimeout(() => {
        viewStateTimerRef.current = null;
        const next = pendingViewStateRef.current;
        pendingViewStateRef.current = null;
        if (next && next.docId === activeDocIdRef.current) {
          viewStateCallbackRef.current?.(next.state);
        }
      }, 300);
    };

    const disposables: monaco.IDisposable[] = [
      instance.onDidChangeModelContent(scheduleCodeSync),
      instance.onDidChangeCursorPosition(captureViewState),
      instance.onDidScrollChange(captureViewState),
      instance.onDidBlurEditorText(() => {
        flushPendingCode();
        flushViewState();
      }),
    ];

    const resizeObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          if (editorRef.current === instance) {
            instance.layout();
          }
        })
      : null;
    resizeObserver?.observe(container);

    return () => {
      flushPendingCode();
      flushViewState();
      resizeObserver?.disconnect();
      disposables.forEach((d) => d.dispose());
      if (activeDocIdRef.current) {
        try {
          fullViewStatesRef.current.set(activeDocIdRef.current, instance.saveViewState());
        } catch {
          // Ignore if already tearing down
        }
      }
      try {
        instance.setModel(null);
      } catch {
        // Ignore if already disposed
      }
      editorRef.current = null;
      instance.dispose();
    };
  }, [defineActiveTheme, flushPendingCode, flushViewState]);

  // Swap per-strategy Monaco ITextModel when documentId changes without unmounting Monaco
  useEffect(() => {
    const instance = editorRef.current;
    const prevDocId = activeDocIdRef.current;

    if (prevDocId && prevDocId !== documentId) {
      if (changeTimerRef.current !== null) {
        window.clearTimeout(changeTimerRef.current);
        changeTimerRef.current = null;
      }
      if (pendingCodeRef.current && pendingCodeRef.current.docId === prevDocId) {
        onChangeRef.current(pendingCodeRef.current.code);
        pendingCodeRef.current = null;
      }
      if (instance) {
        try {
          fullViewStatesRef.current.set(prevDocId, instance.saveViewState());
        } catch {
          // Ignore if tearing down
        }
      }
      if (pendingViewStateRef.current && pendingViewStateRef.current.docId === prevDocId) {
        viewStateCallbackRef.current?.(pendingViewStateRef.current.state);
        pendingViewStateRef.current = null;
      }
    }

    activeDocIdRef.current = documentId;
    if (!instance) return;

    const uri = modelUriFor(documentId);
    let model = monaco.editor.getModel(uri);
    const nextValue = latestValueRef.current;
    if (!model || model.isDisposed()) {
      model = monaco.editor.createModel(nextValue, "javascript", uri);
    } else if (model.getValue() !== nextValue) {
      suppressingChangeRef.current = true;
      model.setValue(nextValue);
      suppressingChangeRef.current = false;
    }

    if (instance.getModel() !== model) {
      instance.setModel(model);
    }

    const savedFull = fullViewStatesRef.current.get(documentId);
    const targetViewState = latestViewStateRef.current;
    if (savedFull) {
      instance.restoreViewState(savedFull);
    } else if (targetViewState) {
      const lineNumber = Math.min(Math.max(1, targetViewState.lineNumber), model.getLineCount());
      instance.setPosition({
        lineNumber,
        column: Math.min(Math.max(1, targetViewState.column), model.getLineMaxColumn(lineNumber)),
      });
      instance.setScrollPosition({ scrollTop: targetViewState.scrollTop, scrollLeft: targetViewState.scrollLeft });
    } else {
      instance.setPosition({ lineNumber: 1, column: 1 });
      instance.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
    }
  }, [documentId]);

  // Synchronize external resets (e.g., Reload from server or Revert changes) into active model
  useEffect(() => {
    const instance = editorRef.current;
    if (!instance) return;
    if (pendingCodeRef.current && pendingCodeRef.current.docId === documentId) return;
    const uri = modelUriFor(documentId);
    const model = monaco.editor.getModel(uri);
    if (model && !model.isDisposed() && model.getValue() !== value) {
      suppressingChangeRef.current = true;
      const saved = instance.saveViewState();
      model.setValue(value);
      if (saved) instance.restoreViewState(saved);
      suppressingChangeRef.current = false;
    }
  }, [value, documentId]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      readOnly,
      fontSize: preferences.fontSize,
      minimap: { enabled: preferences.minimap, scale: 0.8 },
      wordWrap: preferences.wordWrap,
    });
  }, [preferences, readOnly]);

  // Update compiler markers only when diagnostics or active documentId changes
  useEffect(() => {
    const instance = editorRef.current;
    const model = instance?.getModel();
    if (!instance || !model || model.isDisposed()) return;
    applyDiagnosticsToModel(model, diagnostics);
  }, [diagnostics, documentId]);

  return (
    <div
      ref={containerRef}
      className="flex-1 min-h-0 w-full h-full relative bg-[var(--cx-bg-sunken)]"
    />
  );
});
