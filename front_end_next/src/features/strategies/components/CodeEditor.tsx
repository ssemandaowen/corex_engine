import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import type { editor } from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
import type { StrategyDiagnostic } from "../../../core/contracts/strategies";
import type { EditorPreferences, EditorViewState } from "../state/workspace";

export interface CodeEditorHandle {
  focus: () => void;
  goTo: (line?: number, column?: number) => void;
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

(globalThis as typeof globalThis & { MonacoEnvironment?: MonacoEnvironment }).MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === "typescript" || label === "javascript") return new TypeScriptWorker();
    return new EditorWorker();
  },
};

loader.config({ monaco });

const corexTheme: monaco.editor.IStandaloneThemeData = {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "718096", fontStyle: "italic" },
    { token: "keyword", foreground: "c792ea" },
    { token: "string", foreground: "c3e88d" },
    { token: "number", foreground: "f78c6c" },
    { token: "function", foreground: "82aaff" },
  ],
  colors: {
    "editor.background": "#0a0f16",
    "editor.foreground": "#dbe6f2",
    "editorLineNumber.foreground": "#485b70",
    "editorLineNumber.activeForeground": "#9db4cc",
    "editorCursor.foreground": "#7fb4ff",
    "editor.selectionBackground": "#29415f",
    "editor.inactiveSelectionBackground": "#1d3047",
    "editor.lineHighlightBackground": "#101a27",
    "editorIndentGuide.background1": "#1b2938",
    "editorIndentGuide.activeBackground1": "#334c68",
    "editorWidget.background": "#141d29",
    "editorWidget.border": "#253243",
    "editorSuggestWidget.background": "#141d29",
    "editorSuggestWidget.border": "#253243",
    "editorSuggestWidget.selectedBackground": "#203047",
    "editorGutter.background": "#0a0f16",
    "editorError.foreground": "#ee7777",
    "editorWarning.foreground": "#e7b45d",
  },
};

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { documentId, value, onChange, diagnostics = [], readOnly = false, viewState, preferences = { fontSize: 13, minimap: true, wordWrap: "off" }, onViewStateChange },
  ref,
) {
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monaco | null>(null);
  const viewStateCallbackRef = useRef(onViewStateChange);
  const pendingViewStateRef = useRef<EditorViewState | null>(null);
  const viewStateTimerRef = useRef<number | null>(null);
  const viewStateDisposablesRef = useRef<monaco.IDisposable[]>([]);
  viewStateCallbackRef.current = onViewStateChange;

  useImperativeHandle(ref, () => ({
    focus() {
      editorRef.current?.focus();
    },
    goTo(line, column) {
      const instance = editorRef.current;
      const model = instance?.getModel();
      if (!instance || !model || !line || line < 1) return;
      const lineNumber = Math.min(line, model.getLineCount());
      const position = {
        lineNumber,
        column: Math.min(Math.max(1, column || 1), model.getLineMaxColumn(lineNumber)),
      };
      instance.setPosition(position);
      instance.revealPositionInCenter(position);
      instance.focus();
    },
  }), []);

  useEffect(() => () => {
    if (viewStateTimerRef.current !== null) window.clearTimeout(viewStateTimerRef.current);
    if (pendingViewStateRef.current) viewStateCallbackRef.current?.(pendingViewStateRef.current);
    pendingViewStateRef.current = null;
    viewStateDisposablesRef.current.forEach((disposable) => disposable.dispose());
    viewStateDisposablesRef.current = [];
    editorRef.current = null;
    monacoRef.current = null;
  }, []);

  useEffect(() => {
    const instance = editorRef.current;
    const model = instance?.getModel();
    if (!instance || !model) return;
    if (!viewState) {
      instance.setPosition({ lineNumber: 1, column: 1 });
      instance.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
      return;
    }
    const lineNumber = Math.min(Math.max(1, viewState.lineNumber), model.getLineCount());
    instance.setPosition({
      lineNumber,
      column: Math.min(Math.max(1, viewState.column), model.getLineMaxColumn(lineNumber)),
    });
    instance.setScrollPosition({ scrollTop: viewState.scrollTop, scrollLeft: viewState.scrollLeft });
  }, [documentId]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      fontSize: preferences.fontSize,
      minimap: { enabled: preferences.minimap, scale: 0.8 },
      wordWrap: preferences.wordWrap,
    });
  }, [preferences]);

  useEffect(() => {
    const instance = editorRef.current;
    const monacoInstance = monacoRef.current;
    const model = instance?.getModel();
    if (!instance || !monacoInstance || !model) return;

    const markers: monaco.editor.IMarkerData[] = diagnostics.map((item) => {
      const lineNumber = Math.min(Math.max(1, item.line || 1), model.getLineCount());
      const maxColumn = model.getLineMaxColumn(lineNumber);
      const startColumn = Math.min(Math.max(1, item.column || 1), maxColumn);
      const severity = String(item.severity || "error").toLowerCase();
      return {
        severity: severity === "warning"
          ? monacoInstance.MarkerSeverity.Warning
          : severity === "info" || severity === "hint"
            ? monacoInstance.MarkerSeverity.Info
            : monacoInstance.MarkerSeverity.Error,
        message: item.message,
        code: item.code,
        startLineNumber: lineNumber,
        endLineNumber: lineNumber,
        startColumn,
        endColumn: Math.min(maxColumn, startColumn + 1),
        source: "CoreX compiler",
      };
    });
    monacoInstance.editor.setModelMarkers(model, "corex-compiler", markers);
  }, [diagnostics, value]);

  return (
    <div className="strategy-code-editor">
      <Editor
        height="100%"
        width="100%"
        language="javascript"
        theme="corex-dark"
        value={value}
        onChange={(nextValue) => onChange(nextValue ?? "")}
        onMount={(instance, monacoInstance) => {
          editorRef.current = instance;
          monacoRef.current = monacoInstance;
          const model = instance.getModel();
          if (viewState && model) {
            const lineNumber = Math.min(Math.max(1, viewState.lineNumber), model.getLineCount());
            instance.setPosition({
              lineNumber,
              column: Math.min(Math.max(1, viewState.column), model.getLineMaxColumn(lineNumber)),
            });
            instance.setScrollPosition({
              scrollTop: viewState.scrollTop,
              scrollLeft: viewState.scrollLeft,
            });
          }
          const captureViewState = () => {
            const position = instance.getPosition();
            pendingViewStateRef.current = {
              lineNumber: position?.lineNumber || 1,
              column: position?.column || 1,
              scrollTop: instance.getScrollTop(),
              scrollLeft: instance.getScrollLeft(),
            };
            if (viewStateTimerRef.current !== null) window.clearTimeout(viewStateTimerRef.current);
            viewStateTimerRef.current = window.setTimeout(() => {
              viewStateTimerRef.current = null;
              const next = pendingViewStateRef.current;
              pendingViewStateRef.current = null;
              if (next) viewStateCallbackRef.current?.(next);
            }, 300);
          };
          viewStateDisposablesRef.current = [
            instance.onDidChangeCursorPosition(captureViewState),
            instance.onDidScrollChange(captureViewState),
          ];
          monacoInstance.editor.defineTheme("corex-dark", corexTheme);
          monacoInstance.editor.setTheme("corex-dark");
          instance.updateOptions({
            automaticLayout: true,
            readOnly,
            fontSize: preferences.fontSize,
            lineHeight: 21,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            minimap: { enabled: preferences.minimap, scale: 0.8 },
            scrollBeyondLastLine: false,
            smoothScrolling: true,
            cursorSmoothCaretAnimation: "on",
            renderLineHighlight: "all",
            renderWhitespace: "selection",
            tabSize: 2,
            insertSpaces: true,
            wordWrap: preferences.wordWrap,
            folding: true,
            glyphMargin: true,
            bracketPairColorization: { enabled: true },
            guides: { indentation: true, bracketPairs: true },
            suggest: { preview: true, showWords: true },
            quickSuggestions: true,
            parameterHints: { enabled: true },
          });
        }}
        options={{
          automaticLayout: true,
          readOnly,
          minimap: { enabled: preferences.minimap, scale: 0.8 },
          scrollBeyondLastLine: false,
          tabSize: 2,
          insertSpaces: true,
          wordWrap: preferences.wordWrap,
          folding: true,
          glyphMargin: true,
          bracketPairColorization: { enabled: true },
          guides: { indentation: true, bracketPairs: true },
          quickSuggestions: true,
          parameterHints: { enabled: true },
        }}
        loading={<div className="editor-loading">Loading Monaco editor…</div>}
      />
    </div>
  );
});
