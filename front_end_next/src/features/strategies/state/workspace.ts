import { create } from "zustand";
import type { ParamSpecMap, StrategyDiagnostic } from "../../../core/contracts/strategies";

export type InspectorTab = "parameters" | "properties";
export type DockTab = "diagnostics" | "runtime" | "activity";
export type DiagnosticsSource = "unsaved" | "saved";
export type ValidationStatus = "unknown" | "valid" | "invalid";

export interface EditorViewState {
  lineNumber: number;
  column: number;
  scrollTop: number;
  scrollLeft: number;
}

export interface EditorPreferences {
  fontSize: number;
  minimap: boolean;
  wordWrap: "off" | "on";
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  fontSize: 13,
  minimap: true,
  wordWrap: "off",
};

export interface OpenStrategyDoc {
  id: string;
  name: string;
  code: string;
  savedCode: string;
  description: string;
  schema: ParamSpecMap;
  params: Record<string, unknown>;
  symbols: string[];
  schemaStatus: string;
  createdAt: number | null;
  /** Server revision of `savedCode`; sent back on save for stale-write checks. */
  updatedAt: number | null;
  diagnostics: StrategyDiagnostic[];
  diagnosticsSource: DiagnosticsSource;
  diagnosticsAt: number | null;
  validationStatus: ValidationStatus;
  /** Set when the server rejected a save because the row moved on. */
  staleAt: number | null;
}

export function isDirty(doc: OpenStrategyDoc | null | undefined) {
  return Boolean(doc && doc.code !== doc.savedCode);
}

interface WorkspaceState {
  docs: Record<string, OpenStrategyDoc>;
  order: string[];
  activeId: string | null;
  inspectorTab: InspectorTab;
  dockTab: DockTab;
  dockOpen: boolean;
  explorerOpen: boolean;
  inspectorOpen: boolean;
  editorStates: Record<string, EditorViewState>;
  editorPreferences: EditorPreferences;
  setEditorPreferences: (patch: Partial<EditorPreferences>) => void;
  setEditorViewState: (id: string, viewState: EditorViewState) => void;
  openDoc: (doc: OpenStrategyDoc) => void;
  setActive: (id: string | null) => void;
  closeDoc: (id: string) => void;
  updateCode: (id: string, code: string) => void;
  setSaved: (id: string, patch: {
    code: string;
    updatedAt: number | null;
    schema?: ParamSpecMap;
    params?: Record<string, unknown>;
    description?: string;
    symbols?: string[];
  }) => void;
  setDiagnostics: (
    id: string,
    diagnostics: StrategyDiagnostic[],
    source: DiagnosticsSource,
    status: ValidationStatus,
    schema?: ParamSpecMap,
    symbols?: string[],
  ) => void;
  setStale: (id: string, staleAt: number | null) => void;
  updateParams: (id: string, params: Record<string, unknown>) => void;
  updateDescription: (id: string, description: string) => void;
  /** Description saves bump the row's updated_at on the server. */
  applyMetadata: (id: string, description: string, updatedAt: number | null) => void;
  setSchema: (id: string, schema: ParamSpecMap, schemaStatus?: string) => void;
  renameDoc: (oldId: string, newId: string, updatedAt?: number | null) => void;
  reloadedDoc: (id: string, patch: {
    code: string;
    description: string;
    schema: ParamSpecMap;
    schemaStatus?: string;
    params: Record<string, unknown>;
    symbols?: string[];
    updatedAt: number | null;
  }) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setDockTab: (tab: DockTab) => void;
  restoreUiState: (state: {
    inspectorTab: InspectorTab;
    dockTab: DockTab;
    dockOpen: boolean;
    explorerOpen: boolean;
    inspectorOpen: boolean;
    editorStates: Record<string, EditorViewState>;
    editorPreferences: EditorPreferences;
  }) => void;
  toggleDock: () => void;
  toggleExplorer: () => void;
  toggleInspector: () => void;
  clearWorkspace: () => void;
}

const PATCH = (id: string, patch: Partial<OpenStrategyDoc>) =>
  (state: WorkspaceState): Partial<WorkspaceState> => {
    const doc = state.docs[id];
    if (!doc) return {};
    return { docs: { ...state.docs, [id]: { ...doc, ...patch } } };
  };

export const useStrategyWorkspace = create<WorkspaceState>((set) => ({
  docs: {},
  order: [],
  activeId: null,
  inspectorTab: "parameters",
  dockTab: "diagnostics",
  dockOpen: true,
  explorerOpen: true,
  inspectorOpen: true,
  editorStates: {},
  editorPreferences: DEFAULT_EDITOR_PREFERENCES,

  setEditorPreferences: (patch) => set((state) => ({
    editorPreferences: { ...state.editorPreferences, ...patch },
  })),

  setEditorViewState: (id, viewState) => set((state) => {
    const current = state.editorStates[id];
    if (current && current.lineNumber === viewState.lineNumber
      && current.column === viewState.column
      && current.scrollTop === viewState.scrollTop
      && current.scrollLeft === viewState.scrollLeft) return {};
    return { editorStates: { ...state.editorStates, [id]: viewState } };
  }),

  openDoc: (doc) => set((state) => {
    if (state.docs[doc.id]) {
      // Re-opening an already-open document must never clobber unsaved edits.
      return { activeId: doc.id };
    }
    return {
      docs: { ...state.docs, [doc.id]: doc },
      order: [...state.order, doc.id],
      activeId: doc.id,
    };
  }),

  setActive: (id) => set({ activeId: id }),

  closeDoc: (id) => set((state) => {
    const order = state.order.filter((item) => item !== id);
    const docs = { ...state.docs };
    delete docs[id];
    const editorStates = { ...state.editorStates };
    delete editorStates[id];
    let activeId = state.activeId;
    if (activeId === id) {
      const index = state.order.indexOf(id);
      activeId = order[index] || order[index - 1] || null;
    }
    return { docs, order, activeId, editorStates };
  }),

  updateCode: (id, code) => set((state) => {
    const doc = state.docs[id];
    if (!doc || doc.code === code) return {};
    return {
      docs: { ...state.docs, [id]: { ...doc, code } },
    };
  }),

  setSaved: (id, patch) => set((state) => {
    const doc = state.docs[id];
    if (!doc) return {};
    return {
      docs: {
        ...state.docs,
        [id]: {
          ...doc,
          code: patch.code,
          savedCode: patch.code,
          updatedAt: patch.updatedAt,
          schema: patch.schema ?? doc.schema,
          params: patch.params ?? doc.params,
          description: patch.description ?? doc.description,
          symbols: patch.symbols ?? doc.symbols,
          diagnostics: [],
          diagnosticsSource: "saved",
          diagnosticsAt: Date.now(),
          validationStatus: "valid",
          staleAt: null,
        },
      },
    };
  }),

  setDiagnostics: (id, diagnostics, source, status, schema, symbols) => set((state) => {
    const doc = state.docs[id];
    if (!doc) return {};
    return {
      docs: {
        ...state.docs,
        [id]: {
          ...doc,
          diagnostics,
          diagnosticsSource: source,
          diagnosticsAt: Date.now(),
          validationStatus: status,
          // An explicitly supplied schema always wins, including an empty one:
          // "the compiler returned no parameters" must not leave an old schema
          // from a previous revision on screen. A validation verdict describes
          // the buffer, not the row revision, so it never clears staleAt.
          schema: schema !== undefined ? schema : doc.schema,
          symbols: symbols ?? doc.symbols,
        },
      },
    };
  }),

  setStale: (id, staleAt) => set(PATCH(id, { staleAt })),

  updateParams: (id, params) => set(PATCH(id, { params })),

  updateDescription: (id, description) => set(PATCH(id, { description })),

  applyMetadata: (id, description, updatedAt) => set(PATCH(id, { description, updatedAt })),

  setSchema: (id, schema, schemaStatus) => set(PATCH(id, {
    schema,
    ...(schemaStatus ? { schemaStatus } : {}),
  })),

  renameDoc: (oldId, newId, updatedAt) => set((state) => {
    const doc = state.docs[oldId];
    if (!doc) return {};
    const renamed: OpenStrategyDoc = {
      ...doc,
      id: newId,
      name: newId,
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    };
    const docs = { ...state.docs };
    delete docs[oldId];
    docs[newId] = renamed;
    const editorStates = { ...state.editorStates };
    if (editorStates[oldId]) {
      editorStates[newId] = editorStates[oldId];
      delete editorStates[oldId];
    }
    return {
      docs,
      editorStates,
      order: state.order.map((item) => (item === oldId ? newId : item)),
      activeId: state.activeId === oldId ? newId : state.activeId,
    };
  }),

  reloadedDoc: (id, patch) => set((state) => {
    const doc = state.docs[id];
    if (!doc) return {};
    return {
      docs: {
        ...state.docs,
        [id]: {
          ...doc,
          code: patch.code,
          savedCode: patch.code,
          description: patch.description,
          schema: patch.schema,
          ...(patch.schemaStatus ? { schemaStatus: patch.schemaStatus } : {}),
          params: patch.params,
          symbols: patch.symbols ?? doc.symbols,
          updatedAt: patch.updatedAt,
          diagnostics: [],
          diagnosticsSource: "saved",
          diagnosticsAt: null,
          validationStatus: "unknown",
          staleAt: null,
        },
      },
    };
  }),

  setInspectorTab: (inspectorTab) => set({ inspectorTab }),
  setDockTab: (dockTab) => set({ dockTab, dockOpen: true }),
  restoreUiState: (ui) => set(ui),
  toggleDock: () => set((state) => ({ dockOpen: !state.dockOpen })),
  toggleExplorer: () => set((state) => ({ explorerOpen: !state.explorerOpen })),
  toggleInspector: () => set((state) => ({ inspectorOpen: !state.inspectorOpen })),

  clearWorkspace: () => set({
    docs: {},
    order: [],
    activeId: null,
    inspectorTab: "parameters",
    dockTab: "diagnostics",
    dockOpen: true,
    explorerOpen: true,
    inspectorOpen: true,
    editorStates: {},
    editorPreferences: DEFAULT_EDITOR_PREFERENCES,
  }),
}));
