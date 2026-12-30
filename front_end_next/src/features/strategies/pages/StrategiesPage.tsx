import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  FileCode2,
  History,
  Loader2,
  MessageSquareOff,
  PanelRightClose,
  PanelRightOpen,
  Save,
  Settings2,
  Terminal,
  Undo2,
  Workflow,
  X,
} from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import { runtimesApi } from "../../../core/api/runtimes";
import { strategiesApi } from "../../../core/api/strategies";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import {
  readWorkspaceSnapshot,
  workspaceStorageKey,
  writeWorkspaceSnapshot,
} from "../state/workspacePersistence";
import {
  DiagnosticsSchema,
  type StrategyDiagnostic,
  type StrategySummary,
} from "../../../core/contracts/strategies";
import { ConfirmDialog, TextPromptDialog, UnsavedChangesDialog } from "../../../core/ui/dialogs";
import { useStrategyWorkspace, isDirty, type OpenStrategyDoc } from "../state/workspace";
import { countDiagnostics, formatSourceStats, publicStrategyId } from "../lib/params";
import type { CodeEditorHandle } from "../components/CodeEditor";
import { StrategyExplorer, type SortKey } from "../components/StrategyExplorer";
import { StrategyTabs } from "../components/StrategyTabs";
import { ParametersPanel } from "../components/ParametersPanel";
import { PropertiesPanel } from "../components/PropertiesPanel";
import { DiagnosticsPanel } from "../components/DiagnosticsPanel";
import { RuntimePanel } from "../components/RuntimePanel";
import { ActivityPanel } from "../components/ActivityPanel";
import { BuildHistoryPanel } from "../components/BuildHistoryPanel";

type NoticeTone = "good" | "bad" | "warn" | "info";

interface Notice {
  tone: NoticeTone;
  title: string;
  message: string;
}

type Prompt =
  | { kind: "create"; name: string; error: string }
  | { kind: "rename"; target: StrategySummary; name: string; error: string }
  | { kind: "duplicate"; target: StrategySummary; name: string; error: string };

const CodeEditor = lazy(() => import("../components/CodeEditor").then((module) => ({ default: module.CodeEditor })));

const NAME_HINT = "1–64 characters: letters, numbers, dots, underscores or hyphens. Spaces become underscores.";

function normalizeStrategyName(value: string) {
  const plain = value.trim().replace(/\s+/g, "_").replace(/\.js$/, "");
  return /^[A-Za-z0-9_.-]{1,64}$/.test(plain) ? plain : "";
}

function fieldErrorText(value: unknown) {
  if (!value || typeof value !== "object") return "";
  return Object.entries(value as Record<string, unknown>)
    .map(([field, message]) => `${field}: ${String(message)}`)
    .join(" · ");
}

export default function StrategiesPage() {
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const restoredForUserRef = useRef<string | null>(null);
  const docs = useStrategyWorkspace((state) => state.docs);
  const order = useStrategyWorkspace((state) => state.order);
  const activeId = useStrategyWorkspace((state) => state.activeId);
  const inspectorTab = useStrategyWorkspace((state) => state.inspectorTab);
  const dockTab = useStrategyWorkspace((state) => state.dockTab);
  const dockOpen = useStrategyWorkspace((state) => state.dockOpen);
  const explorerOpen = useStrategyWorkspace((state) => state.explorerOpen);
  const inspectorOpen = useStrategyWorkspace((state) => state.inspectorOpen);
  const editorStates = useStrategyWorkspace((state) => state.editorStates);
  const editorPreferences = useStrategyWorkspace((state) => state.editorPreferences);
  const navigate = useNavigate();

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const openingIdsRef = useRef<Set<string>>(new Set());
  const savingRef = useRef<string | null>(null);
  const validatingRef = useRef<string | null>(null);

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("updated");
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [reloadingId, setReloadingId] = useState<string | null>(null);
  const [validatingId, setValidatingId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [applyingParams, setApplyingParams] = useState(false);
  const [resettingParams, setResettingParams] = useState(false);
  const [savingDescription, setSavingDescription] = useState(false);

  const [notice, setNotice] = useState<Notice | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [promptBusy, setPromptBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StrategySummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [closeTarget, setCloseTarget] = useState<string | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState("");
  const [revertTarget, setRevertTarget] = useState<string | null>(null);
  const [resetParamsOpen, setResetParamsOpen] = useState(false);

  const strategiesQuery = useQuery({
    queryKey: ["strategies", userId],
    queryFn: strategiesApi.list,
    refetchOnWindowFocus: true,
  });
  const runtimesQuery = useQuery({
    queryKey: ["runtimes", userId],
    queryFn: runtimesApi.list,
    enabled: Boolean(activeId),
  });
  const accountsQuery = useQuery({
    queryKey: ["accounts", userId],
    queryFn: ({ signal }) => accountsApi.list(signal),
    enabled: dockOpen && dockTab === "runtime",
  });

  const activeDoc: OpenStrategyDoc | null = activeId ? docs[activeId] || null : null;
  const activeDocId = activeDoc?.id || "";
  const dirtyCount = order.reduce((total, id) => total + (docs[id] && isDirty(docs[id]) ? 1 : 0), 0);
  const openTabs = useMemo(() => order
    .map((id) => docs[id])
    .filter((doc): doc is OpenStrategyDoc => Boolean(doc))
    .map((doc) => ({
      id: doc.id,
      name: doc.name,
      dirty: isDirty(doc),
      invalid: doc.validationStatus === "invalid",
    })), [order, docs]);

  const sortedStrategies = useMemo(() => {
    const search = query.trim().toLowerCase();
    const list = (strategiesQuery.data || []).filter((strategy) => {
      if (!search) return true;
      return strategy.name.toLowerCase().includes(search)
        || String(strategy.description || "").toLowerCase().includes(search)
        || strategy.symbols.some((symbol) => symbol.toLowerCase().includes(search));
    });
    return [...list].sort((a, b) => {
      if (sort === "updated") return (b.lastModified || 0) - (a.lastModified || 0) || a.name.localeCompare(b.name);
      if (sort === "status") return String(a.status || "").localeCompare(String(b.status || "")) || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
  }, [strategiesQuery.data, query, sort]);

  const strategyRuntimes = useMemo(
    () => (runtimesQuery.data || []).filter((runtime) => activeDocId && runtime.strategyId === activeDocId),
    [runtimesQuery.data, activeDocId],
  );
  const runtimeIds = useMemo(() => strategyRuntimes.map((runtime) => runtime.runtimeId), [strategyRuntimes]);
  const showNotice = useCallback((tone: NoticeTone, title: string, message: string) => {
    setNotice({ tone, title, message });
  }, []);
  const isCurrentUser = useCallback(
    () => Boolean(userId) && useSession.getState().user?.id === userId,
    [userId],
  );

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 4_500);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  // Keep open docs' summary metadata (such as declared symbols and schemaStatus) fresh after server changes
  useEffect(() => {
    if (strategiesQuery.data?.length) {
      useStrategyWorkspace.getState().syncSummaryMetadata(strategiesQuery.data);
    }
  }, [strategiesQuery.data]);

  const refreshLists = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["strategies"] });
    void queryClient.invalidateQueries({ queryKey: ["runtimes"] });
  }, [queryClient]);

  const fetchDoc = useCallback(async (id: string, fallback?: StrategySummary): Promise<OpenStrategyDoc | null> => {
    const cached = queryClient.getQueryData<StrategySummary[]>(["strategies", userId])?.find((item) => item.id === id);
    const summary = cached || fallback;
    const [detail, schemaState] = await Promise.all([
      strategiesApi.get(id),
      strategiesApi.schemaState(id).catch(() => null),
    ]);
    if (!isCurrentUser()) return null;
    const schema = schemaState ? schemaState.schema : detail.schema;
    const compileFailed = schemaState?.status === "COMPILE_ERROR";
    const diagnostics: StrategyDiagnostic[] = compileFailed && schemaState.error
      ? [{ severity: "error", code: "SCHEMA_STATE", message: schemaState.error }]
      : [];
    return {
      id,
      name: id,
      code: detail.code,
      savedCode: detail.code,
      description: detail.description || "",
      schema,
      params: detail.params,
      symbols: detail.symbols ?? schemaState?.symbols ?? summary?.symbols ?? [],
      schemaStatus: detail.schemaStatus || schemaState?.status || summary?.schemaStatus || "UNKNOWN",
      createdAt: detail.createdAt ?? summary?.createdAt ?? null,
      updatedAt: detail.updatedAt ?? null,
      diagnostics,
      diagnosticsSource: "saved",
      diagnosticsAt: diagnostics.length ? Date.now() : null,
      validationStatus: diagnostics.length ? "invalid" : "unknown",
      staleAt: null,
    };
  }, [queryClient, userId, isCurrentUser]);

  const openStrategy = useCallback(async (id: string, fallback?: StrategySummary) => {
    editorRef.current?.flush();
    const state = useStrategyWorkspace.getState();
    if (state.docs[id]) {
      state.setActive(id);
      return;
    }
    if (openingIdsRef.current.has(id)) return;
    openingIdsRef.current.add(id);
    setOpeningId(id);
    try {
      const doc = await fetchDoc(id, fallback);
      if (doc && isCurrentUser()) {
        useStrategyWorkspace.getState().openDoc(doc);
      }
    } catch (error) {
      showNotice("bad", "Strategy could not be opened", toApiError(error).message);
    } finally {
      openingIdsRef.current.delete(id);
      setOpeningId((current) => (current === id ? null : current));
    }
  }, [fetchDoc, showNotice, isCurrentUser]);

  // Restore saved workspace layout & open tabs in parallel (faithfully respecting closed tabs & collapsed panels)
  useEffect(() => {
    if (!userId || !strategiesQuery.isSuccess || restoredForUserRef.current === userId) return;
    const snapshot = readWorkspaceSnapshot(userId);
    if (!snapshot) {
      restoredForUserRef.current = userId;
      return;
    }

    useStrategyWorkspace.getState().restoreUiState({
      inspectorTab: snapshot.inspectorTab,
      dockTab: snapshot.dockTab,
      dockOpen: snapshot.dockOpen,
      explorerOpen: snapshot.explorerOpen,
      inspectorOpen: snapshot.inspectorOpen,
      editorStates: snapshot.editorStates || {},
      editorPreferences: snapshot.editorPreferences || useStrategyWorkspace.getState().editorPreferences,
    });

    let cancelled = false;
    void (async () => {
      const available = new Map((strategiesQuery.data || []).map((item) => [item.id, item]));
      const idsToOpen = snapshot.openStrategyIds.filter((id) => available.has(id));
      const loadedDocs = await Promise.all(
        idsToOpen.map((id) => fetchDoc(id, available.get(id)).catch(() => null)),
      );
      if (cancelled || !isCurrentUser()) return;
      const store = useStrategyWorkspace.getState();
      for (const doc of loadedDocs) {
        if (doc) store.openDoc(doc);
      }
      if (snapshot.activeStrategyId && available.has(snapshot.activeStrategyId)) {
        store.setActive(snapshot.activeStrategyId);
      } else {
        store.setActive(loadedDocs.find(Boolean)?.id ?? null);
      }
      restoredForUserRef.current = userId;
    })();

    return () => { cancelled = true; };
  }, [userId, strategiesQuery.isSuccess, strategiesQuery.data, fetchDoc, isCurrentUser]);

  // Persist workspace snapshot on every state change once restored
  useEffect(() => {
    if (!userId || restoredForUserRef.current !== userId || !strategiesQuery.isSuccess) return;
    writeWorkspaceSnapshot(userId, {
      version: 1,
      openStrategyIds: order,
      activeStrategyId: activeId,
      inspectorTab,
      dockTab,
      dockOpen,
      explorerOpen,
      inspectorOpen,
      editorStates,
      editorPreferences,
    });
  }, [userId, strategiesQuery.isSuccess, order, activeId, inspectorTab, dockTab, dockOpen, explorerOpen, inspectorOpen, editorStates, editorPreferences]);

  // Multi-tab browser synchronization when the same user edits preferences/tabs in another browser tab
  useEffect(() => {
    if (!userId) return;
    const expectedKey = workspaceStorageKey(userId);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== expectedKey || !event.newValue) return;
      const next = readWorkspaceSnapshot(userId);
      if (!next) return;
      useStrategyWorkspace.getState().restoreUiState({
        inspectorTab: next.inspectorTab,
        dockTab: next.dockTab,
        dockOpen: next.dockOpen,
        explorerOpen: next.explorerOpen,
        inspectorOpen: next.inspectorOpen,
        editorStates: next.editorStates || {},
        editorPreferences: next.editorPreferences || useStrategyWorkspace.getState().editorPreferences,
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  const saveDoc = useCallback(async (doc: OpenStrategyDoc, options?: { force?: boolean }) => {
    if (savingRef.current) return false;
    editorRef.current?.flush();
    const latestDoc = useStrategyWorkspace.getState().docs[doc.id] || doc;
    savingRef.current = latestDoc.id;
    setSavingId(latestDoc.id);
    try {
      const saved = await strategiesApi.save(latestDoc.id, latestDoc.code, options?.force ? null : latestDoc.updatedAt);
      if (!isCurrentUser()) return false;
      // Fetch authoritative schemaState/summary if save payload omitted symbols
      const [summaryList, schemaState] = await Promise.all([
        strategiesApi.list().catch(() => null),
        strategiesApi.schemaState(latestDoc.id).catch(() => null),
      ]);
      const freshSummary = summaryList?.find((item) => item.id === latestDoc.id);
      const nextSymbols = saved.symbols ?? schemaState?.symbols ?? freshSummary?.symbols;
      const nextSchemaStatus = saved.schemaStatus ?? schemaState?.status ?? freshSummary?.schemaStatus;
      useStrategyWorkspace.getState().setSaved(latestDoc.id, {
        code: saved.code,
        updatedAt: saved.updatedAt ?? null,
        schema: saved.schema,
        params: saved.params,
        description: saved.description ?? undefined,
        symbols: nextSymbols,
        schemaStatus: nextSchemaStatus,
      });
      showNotice("good", "Strategy saved", `The engine compiled and stored ${publicStrategyId(saved.id)}.`);
      refreshLists();
      return true;
    } catch (error) {
      if (!isCurrentUser()) return false;
      const api = toApiError(error);
      if (api.code === "STALE_STRATEGY") {
        const details = api.details as { updatedAt?: number | null } | undefined;
        useStrategyWorkspace.getState().setStale(latestDoc.id, details?.updatedAt ?? null);
        showNotice("warn", "Save rejected: newer server revision", api.message);
      } else if (Array.isArray(api.diagnostics) && api.diagnostics.length) {
        const parsed = DiagnosticsSchema.safeParse(api.diagnostics);
        const diagnostics: StrategyDiagnostic[] = parsed.success && parsed.data.length
          ? parsed.data
          : [{ severity: "error", code: api.code, message: api.message }];
        useStrategyWorkspace.getState().setDiagnostics(latestDoc.id, diagnostics, "unsaved", "invalid");
        useStrategyWorkspace.getState().setDockTab("diagnostics");
        showNotice("bad", "Strategy was not saved", api.message);
      } else {
        showNotice("bad", "Strategy was not saved", api.message);
      }
      return false;
    } finally {
      savingRef.current = null;
      setSavingId(null);
    }
  }, [refreshLists, showNotice, isCurrentUser]);

  const validateDoc = useCallback(async (doc: OpenStrategyDoc) => {
    if (validatingRef.current) return;
    editorRef.current?.flush();
    const latestDoc = useStrategyWorkspace.getState().docs[doc.id] || doc;
    validatingRef.current = latestDoc.id;
    setValidatingId(latestDoc.id);
    try {
      const result = await strategiesApi.validate(latestDoc.id, latestDoc.code);
      if (!isCurrentUser()) return;
      const store = useStrategyWorkspace.getState();
      const nextSchemaStatus = result.valid
        ? (Object.keys(result.schema).length ? "OK" : "NO_PARAMS")
        : "COMPILE_ERROR";
      store.setDiagnostics(
        latestDoc.id,
        result.diagnostics,
        "unsaved",
        result.valid ? "valid" : "invalid",
        result.valid ? result.schema : undefined,
        result.symbols,
        nextSchemaStatus,
      );
      store.setDockTab("diagnostics");
      if (result.valid) {
        const count = Object.keys(result.schema).length;
        showNotice(
          "good",
          "Compiler accepted the buffer",
          `Compiled cleanly${count ? ` with ${count} parameter${count === 1 ? "" : "s"}` : ""}${result.symbols.length ? ` · Symbols: ${result.symbols.join(", ")}` : ""}.`,
        );
      } else {
        const first = result.diagnostics[0];
        showNotice(
          "bad",
          "Validation failed",
          first ? `${first.message}${first.line ? ` (line ${first.line})` : ""}` : "The engine rejected the source.",
        );
      }
    } catch (error) {
      if (!isCurrentUser()) return;
      showNotice("bad", "Validation request failed", toApiError(error).message);
    } finally {
      validatingRef.current = null;
      setValidatingId(null);
    }
  }, [showNotice, isCurrentUser]);

  const saveActiveDoc = useCallback(() => {
    editorRef.current?.flush();
    const state = useStrategyWorkspace.getState();
    const doc = state.activeId ? state.docs[state.activeId] : null;
    if (!doc) return;
    if (doc.staleAt !== null) {
      showNotice("warn", "Resolve the server revision first", "Reload the newer server source or explicitly overwrite it before saving again.");
      return;
    }
    void saveDoc(doc);
  }, [saveDoc, showNotice]);

  const validateActiveDoc = useCallback(() => {
    editorRef.current?.flush();
    const state = useStrategyWorkspace.getState();
    const doc = state.activeId ? state.docs[state.activeId] : null;
    if (doc) void validateDoc(doc);
  }, [validateDoc]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        if (!activeId) return;
        event.preventDefault();
        saveActiveDoc();
      } else if (event.key === "Enter") {
        if (!activeId) return;
        event.preventDefault();
        validateActiveDoc();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [activeId, saveActiveDoc, validateActiveDoc]);

  useEffect(() => {
    if (!dirtyCount) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirtyCount]);

  const requestClose = (id: string) => {
    editorRef.current?.flush();
    const doc = useStrategyWorkspace.getState().docs[id];
    if (!doc) return;
    if (isDirty(doc)) {
      setCloseError("");
      setCloseTarget(id);
      return;
    }
    useStrategyWorkspace.getState().closeDoc(id);
  };

  const closeTargetDoc = closeTarget ? docs[closeTarget] || null : null;

  const confirmCloseSave = async () => {
    if (!closeTargetDoc) return;
    setCloseBusy(true);
    setCloseError("");
    const ok = await saveDoc(closeTargetDoc);
    setCloseBusy(false);
    if (ok) {
      useStrategyWorkspace.getState().closeDoc(closeTargetDoc.id);
      setCloseTarget(null);
    } else {
      setCloseError("The save did not succeed. Resolve the diagnostics or discard the changes.");
    }
  };

  const confirmDiscardClose = () => {
    if (!closeTargetDoc) return;
    useStrategyWorkspace.getState().closeDoc(closeTargetDoc.id);
    setCloseTarget(null);
    setCloseError("");
  };

  const reloadActive = async () => {
    if (!activeDoc) return;
    setReloadingId(activeDoc.id);
    try {
      const [detail, schemaState] = await Promise.all([
        strategiesApi.get(activeDoc.id),
        strategiesApi.schemaState(activeDoc.id).catch(() => null),
      ]);
      if (!isCurrentUser()) return;
      const store = useStrategyWorkspace.getState();
      store.reloadedDoc(activeDoc.id, {
        code: detail.code,
        description: detail.description || "",
        schema: schemaState ? schemaState.schema : detail.schema,
        schemaStatus: detail.schemaStatus || schemaState?.status,
        symbols: detail.symbols ?? schemaState?.symbols,
        params: detail.params,
        updatedAt: detail.updatedAt ?? null,
      });
      if (schemaState?.status === "COMPILE_ERROR" && schemaState.error) {
        store.setDiagnostics(
          activeDoc.id,
          [{ severity: "error", code: "SCHEMA_STATE", message: schemaState.error }],
          "saved",
          "invalid",
          schemaState.schema,
          schemaState.symbols,
        );
      }
      showNotice("info", "Reloaded server version", "The tab now matches the authoritative database revision.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Reload failed", toApiError(error).message);
    } finally {
      setReloadingId(null);
    }
  };

  const submitPrompt = async () => {
    if (!prompt || promptBusy) return;
    const cleaned = normalizeStrategyName(prompt.name);
    if (!cleaned) {
      setPrompt((current) => current ? { ...current, error: NAME_HINT } as Prompt : current);
      return;
    }
    setPromptBusy(true);
    setPrompt((current) => current ? { ...current, error: "" } as Prompt : current);
    try {
      if (prompt.kind === "create") {
        const id = await strategiesApi.create(cleaned);
        if (!isCurrentUser()) return;
        await queryClient.invalidateQueries({ queryKey: ["strategies"] });
        if (!isCurrentUser()) return;
        setPrompt(null);
        showNotice("good", "Strategy created", `${cleaned} was created from the engine template.`);
        await openStrategy(id, {
          id,
          name: id,
          symbols: [],
          schema: {},
          params: {},
          description: "",
          createdAt: Date.now(),
          lastModified: Date.now(),
          status: "STOPPED",
        });
      } else if (prompt.kind === "rename") {
        const result = await strategiesApi.rename(prompt.target.id, cleaned);
        if (!isCurrentUser()) return;
        useStrategyWorkspace.getState().renameDoc(prompt.target.id, result.id, result.updatedAt);
        setPrompt(null);
        showNotice("good", "Strategy renamed", `The identity is now ${result.id}; source and history were preserved.`);
        refreshLists();
      } else {
        const newId = await strategiesApi.duplicate(prompt.target.id, cleaned);
        if (!isCurrentUser()) return;
        await queryClient.invalidateQueries({ queryKey: ["strategies"] });
        if (!isCurrentUser()) return;
        setPrompt(null);
        showNotice("good", "Strategy duplicated", `${cleaned} contains the copied source.`);
        await openStrategy(newId, {
          ...prompt.target,
          id: newId,
          name: newId,
          description: prompt.target.description ? `${prompt.target.description} (copy)` : "",
          lastModified: Date.now(),
          createdAt: Date.now(),
          status: "STOPPED",
        });
      }
    } catch (error) {
      if (!isCurrentUser()) return;
      const message = toApiError(error).message;
      setPrompt((current) => current ? { ...current, error: message } as Prompt : current);
    } finally {
      setPromptBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    const target = deleteTarget;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await strategiesApi.remove(target.id);
      if (!isCurrentUser()) return;
      const store = useStrategyWorkspace.getState();
      if (store.docs[target.id]) store.closeDoc(target.id);
      setDeleteTarget(null);
      showNotice("good", "Strategy deleted", `${target.name} was removed from the engine database.`);
      refreshLists();
    } catch (error) {
      setDeleteError(toApiError(error).message);
    } finally {
      setDeleteBusy(false);
    }
  };

  const startRuntime = async (input: { accountId: string; symbol: string; timeframe: string; params: Record<string, unknown> }) => {
    if (!activeDoc || starting) return;
    setStarting(true);
    try {
      const result = await runtimesApi.start(activeDoc.id, input);
      if (!isCurrentUser()) return;
      showNotice("good", "Runtime start accepted", `Registered ${result.symbol} in ${result.mode} mode. Opening Analysis.`);
      refreshLists();
      navigate(`/analysis?runtimeId=${encodeURIComponent(result.runtimeId)}`);
    } catch (error) {
      showNotice("bad", "Runtime was not started", toApiError(error).message);
    } finally {
      setStarting(false);
    }
  };

  const stopRuntime = async (runtime: { runtimeId: string; strategyId: string }) => {
    if (stoppingId) return;
    setStoppingId(runtime.runtimeId);
    try {
      await runtimesApi.stop(runtime.strategyId, runtime.runtimeId);
      if (!isCurrentUser()) return;
      showNotice("info", "Stop requested", "The engine is closing this runtime instance.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Runtime was not stopped", toApiError(error).message);
    } finally {
      setStoppingId(null);
    }
  };

  const restartRuntime = async () => {
    if (!activeDoc || restarting) return;
    setRestarting(true);
    try {
      await runtimesApi.restart(activeDoc.id);
      if (!isCurrentUser()) return;
      showNotice("info", "Restart requested", "The engine is restarting registered instances of this strategy.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Runtime was not restarted", toApiError(error).message);
    } finally {
      setRestarting(false);
    }
  };

  const applyParameters = async (values: Record<string, unknown>) => {
    if (!activeDoc || applyingParams) return;
    const id = activeDoc.id;
    setApplyingParams(true);
    try {
      const result = await runtimesApi.patchParams(id, values);
      if (!isCurrentUser()) return;
      const detail = await strategiesApi.get(id);
      if (!isCurrentUser()) return;
      useStrategyWorkspace.getState().updateParams(id, detail.params);
      showNotice(
        "good",
        "Parameters accepted",
        result.message || (strategyRuntimes.length
          ? "Validated, persisted, and hot-swapped the patch."
          : "Validated and persisted for the next start."),
      );
      refreshLists();
    } catch (error) {
      const api = toApiError(error);
      const fields = fieldErrorText(api.errors);
      showNotice("bad", "Parameters were not applied", fields ? `${api.message} ${fields}` : api.message);
    } finally {
      setApplyingParams(false);
    }
  };

  const confirmResetParameters = async () => {
    if (!activeDoc || resettingParams) return;
    const id = activeDoc.id;
    setResettingParams(true);
    try {
      await runtimesApi.resetParams(id);
      if (!isCurrentUser()) return;
      const detail = await strategiesApi.get(id);
      if (!isCurrentUser()) return;
      useStrategyWorkspace.getState().updateParams(id, detail.params);
      setResetParamsOpen(false);
      showNotice("good", "Defaults restored", "Parameters were reset to schema defaults.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Defaults were not restored", toApiError(error).message);
    } finally {
      setResettingParams(false);
    }
  };

  const saveDescription = async (description: string) => {
    if (!activeDoc || savingDescription) return;
    const id = activeDoc.id;
    setSavingDescription(true);
    try {
      const result = await strategiesApi.updateMetadata(id, description);
      useStrategyWorkspace.getState().applyMetadata(id, result?.description ?? description, result?.updatedAt ?? activeDoc.updatedAt);
      showNotice("good", "Description saved", "Definition metadata was stored by the engine.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Description was not saved", toApiError(error).message);
    } finally {
      setSavingDescription(false);
    }
  };

  const promptCopy = prompt
    ? prompt.kind === "create"
      ? {
        title: "Create strategy",
        description: "Creates a new strategy from the engine-owned template and opens it here.",
        label: "Strategy name",
        confirm: "Create & open",
        placeholder: "e.g. MomentumBreakout",
      }
      : prompt.kind === "rename"
        ? {
          title: `Rename ${prompt.target.name}`,
          description: "Keeps source, parameters, and history; only the identity changes.",
          label: "New name",
          confirm: "Rename strategy",
          placeholder: "New strategy name",
        }
        : {
          title: `Duplicate ${prompt.target.name}`,
          description: "Copies saved source into a new identity. Runtime instances are not copied.",
          label: "New strategy name",
          confirm: "Duplicate & open",
          placeholder: `${prompt.target.name}_copy`,
        }
    : null;

  const runtimeError = runtimesQuery.isError ? toApiError(runtimesQuery.error).message : "";
  const diagnosticsCounts = activeDoc ? countDiagnostics(activeDoc.diagnostics) : { errors: 0, warnings: 0, total: 0 };
  const sourceStats = activeDoc ? formatSourceStats(activeDoc.code) : null;
  const parametersKey = activeDoc
    ? `${activeDoc.id}:${activeDoc.updatedAt ?? "none"}:${Object.keys(activeDoc.schema).join("|")}:${JSON.stringify(activeDoc.params)}`
    : "none";

  return (
    <section className="cx-ide-root">
      {notice && (
        <div
          className={`fixed bottom-11 right-5 z-[160] max-w-[380px] flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border shadow-[var(--cx-shadow-popover)] bg-[var(--cx-bg-elevated)] ${
            notice.tone === "bad"
              ? "border-[var(--cx-bad)]/50 text-[var(--cx-bad)]"
              : notice.tone === "warn"
                ? "border-[var(--cx-warn)]/50 text-[var(--cx-warn)]"
                : notice.tone === "good"
                  ? "border-[var(--cx-good)]/50 text-[var(--cx-good)]"
                  : "border-[var(--cx-border-strong)] text-[var(--cx-text)]"
          }`}
          role="status"
          aria-live="polite"
        >
          <div className="min-w-0 flex-1 grid gap-0.5">
            <span className="text-[12px] font-semibold">{notice.title}</span>
            <p className="text-[11.5px] text-[var(--cx-text-secondary)] m-0">{notice.message}</p>
          </div>
          <button className="cx-icon-btn w-6 h-6 shrink-0" type="button" aria-label="Dismiss message" title="Dismiss" onClick={() => setNotice(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      <div className="cx-ide-body">
        <StrategyExplorer
          strategies={sortedStrategies}
          loading={strategiesQuery.isLoading}
          errorMessage={strategiesQuery.isError ? toApiError(strategiesQuery.error).message : undefined}
          query={query}
          onQuery={setQuery}
          sort={sort}
          onSort={setSort}
          activeId={activeId}
          openIds={order}
          openingId={openingId}
          onOpen={(id) => { void openStrategy(id); }}
          onCreate={() => setPrompt({ kind: "create", name: "", error: "" })}
          onRename={(strategy) => setPrompt({ kind: "rename", target: strategy, name: strategy.name, error: "" })}
          onDuplicate={(strategy) => setPrompt({ kind: "duplicate", target: strategy, name: `${strategy.name}_copy`, error: "" })}
          onDelete={(strategy) => { setDeleteError(""); setDeleteTarget(strategy); }}
          collapsed={!explorerOpen}
          onToggle={() => useStrategyWorkspace.getState().toggleExplorer()}
        />

        <div className="cx-ide-main">
          <StrategyTabs
            tabs={openTabs}
            activeId={activeId}
            onSelect={(id) => {
              editorRef.current?.flush();
              useStrategyWorkspace.getState().setActive(id);
            }}
            onClose={requestClose}
          />

          {!activeDoc ? (
            <div className="flex-1 min-h-0 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] flex flex-col items-center justify-center p-8 text-center">
              <div className="w-12 h-12 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)] mb-3">
                <Workflow size={24} />
              </div>
              <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">Open a strategy to start editing</h2>
              <p className="max-w-[460px] text-[12.5px] text-[var(--cx-text-muted)] mt-2 mb-4">
                Saved definitions live in the CoreX engine database. Select one from the explorer or create a new strategy from the template.
              </p>
              <div className="flex items-center gap-2.5">
                <button className="cx-btn-primary" type="button" onClick={() => setPrompt({ kind: "create", name: "", error: "" })}>
                  Create strategy
                </button>
                {order.length > 0 && activeId === null && (
                  <button className="cx-btn-secondary" type="button" onClick={() => useStrategyWorkspace.getState().setActive(order[0])}>
                    Reopen {publicStrategyId(order[0])}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="cx-ide-split" data-inspector={String(inspectorOpen)}>
                <div className="cx-ide-editor-col">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--cx-border)] bg-[var(--cx-bg-surface)] shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCode2 size={14} className="text-[var(--cx-accent)] shrink-0" />
                      <strong className="text-[12.5px] font-semibold text-[var(--cx-text)] truncate">{publicStrategyId(activeDoc.id)}</strong>
                      <span className="cx-status-badge" data-tone={isDirty(activeDoc) ? "warn" : "good"}>
                        {isDirty(activeDoc) ? "Unsaved edits" : "Saved"}
                      </span>
                      {activeDoc.staleAt !== null && <span className="cx-status-badge" data-tone="bad">Server changed</span>}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        className="cx-icon-btn"
                        type="button"
                        onClick={() => setRevertTarget(activeDoc.id)}
                        disabled={!isDirty(activeDoc) || savingId === activeDoc.id}
                        aria-label="Revert changes"
                        title="Revert changes"
                      >
                        <Undo2 size={14} />
                      </button>

                      <button
                        className={`${isDirty(activeDoc) ? "cx-btn-primary" : "cx-btn-ghost"} py-1 px-2.5 text-[11.5px]`}
                        type="button"
                        onClick={() => { void saveDoc(activeDoc); }}
                        disabled={!isDirty(activeDoc) || savingId === activeDoc.id || activeDoc.staleAt !== null}
                        aria-label={savingId === activeDoc.id ? "Saving strategy" : isDirty(activeDoc) ? "Compile and save strategy changes" : "All changes saved"}
                        title={activeDoc.staleAt !== null ? "Resolve the newer server revision first" : savingId === activeDoc.id ? "Compiling and saving…" : isDirty(activeDoc) ? "Compile & save changes (Ctrl/Cmd+S)" : "All changes saved"}
                      >
                        {savingId === activeDoc.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : isDirty(activeDoc) ? (
                          <Save size={13} />
                        ) : (
                          <Check size={13} className="text-[var(--cx-good)]" />
                        )}
                        <span>{savingId === activeDoc.id ? "Saving…" : isDirty(activeDoc) ? "Save" : "Saved"}</span>
                      </button>

                      <details className="relative">
                        <summary className="cx-icon-btn list-none cursor-pointer" aria-label="Editor settings" title="Editor settings">
                          <Settings2 size={14} />
                        </summary>
                        <div className="absolute right-0 top-full mt-1.5 z-40 w-52 p-3 rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-bg-elevated)] shadow-[var(--cx-shadow-popover)] grid gap-2.5">
                          <label className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--cx-text-secondary)]">
                            <span>Font size</span>
                            <select
                              className="bg-[var(--cx-bg-sunken)] border border-[var(--cx-border)] rounded px-1.5 py-0.5 text-[11px]"
                              value={editorPreferences.fontSize}
                              onChange={(event) => useStrategyWorkspace.getState().setEditorPreferences({ fontSize: Number(event.target.value) })}
                            >
                              {[11, 12, 13, 14, 15, 16, 18].map((size) => <option key={size} value={size}>{size}px</option>)}
                            </select>
                          </label>
                          <label className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--cx-text-secondary)] cursor-pointer">
                            <span>Minimap</span>
                            <input
                              type="checkbox"
                              checked={editorPreferences.minimap}
                              onChange={(event) => useStrategyWorkspace.getState().setEditorPreferences({ minimap: event.target.checked })}
                            />
                          </label>
                          <label className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--cx-text-secondary)]">
                            <span>Word wrap</span>
                            <select
                              className="bg-[var(--cx-bg-sunken)] border border-[var(--cx-border)] rounded px-1.5 py-0.5 text-[11px]"
                              value={editorPreferences.wordWrap}
                              onChange={(event) => useStrategyWorkspace.getState().setEditorPreferences({ wordWrap: event.target.value as "off" | "on" })}
                            >
                              <option value="off">Off</option>
                              <option value="on">On</option>
                            </select>
                          </label>
                        </div>
                      </details>

                      <button
                        className="cx-icon-btn"
                        type="button"
                        title={inspectorOpen ? "Hide parameters and properties" : "Show parameters and properties"}
                        aria-label={inspectorOpen ? "Hide parameters and properties" : "Show parameters and properties"}
                        aria-expanded={inspectorOpen}
                        onClick={() => useStrategyWorkspace.getState().toggleInspector()}
                      >
                        {inspectorOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
                      </button>
                    </div>
                  </div>

                  {activeDoc.staleAt !== null && (
                    <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 border-b border-[var(--cx-warn)]/40 bg-[var(--cx-warn-soft)] text-[var(--cx-text)] shrink-0" role="alert">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertTriangle size={16} className="text-[var(--cx-warn)] shrink-0 mt-0.5" />
                        <div className="text-[11.5px]">
                          <strong className="block text-[var(--cx-warn)]">This strategy changed on the server</strong>
                          <p className="m-0 text-[var(--cx-text-secondary)]">
                            Saving would overwrite a newer database revision
                            {activeDoc.staleAt ? ` from ${new Date(activeDoc.staleAt).toLocaleString()}` : ""}.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button className="cx-btn-secondary py-1 px-2.5 text-[11px]" type="button" onClick={() => { void reloadActive(); }} disabled={reloadingId !== null}>
                          {reloadingId ? "Reloading…" : "Reload server version"}
                        </button>
                        <button
                          className="cx-btn-danger py-1 px-2.5 text-[11px]"
                          type="button"
                          onClick={() => { void saveDoc(activeDoc, { force: true }); }}
                          disabled={savingId !== null || reloadingId !== null}
                        >
                          Overwrite with buffer
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex-1 min-h-0 flex overflow-hidden">
                    <Suspense
                      fallback={
                        <div className="flex-1 flex items-center justify-center text-[12px] text-[var(--cx-text-muted)]">
                          Loading Monaco editor…
                        </div>
                      }
                    >
                      <CodeEditor
                        documentId={activeDoc.id}
                        ref={editorRef}
                        value={activeDoc.code}
                        diagnostics={activeDoc.diagnostics}
                        viewState={editorStates[activeDoc.id]}
                        preferences={editorPreferences}
                        onViewStateChange={(viewState) => useStrategyWorkspace.getState().setEditorViewState(activeDoc.id, viewState)}
                        onChange={(code) => useStrategyWorkspace.getState().updateCode(activeDoc.id, code)}
                      />
                    </Suspense>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 px-3 py-1 border-t border-[var(--cx-border)] bg-[var(--cx-bg-surface)] text-[11px] text-[var(--cx-text-muted)] shrink-0">
                    <span className="font-mono">{sourceStats ? `${sourceStats.lines} lines · ${sourceStats.characters} chars` : ""}</span>
                    <span>JavaScript · Monaco</span>
                    <span className={diagnosticsCounts.errors ? "text-[var(--cx-bad)]" : diagnosticsCounts.warnings ? "text-[var(--cx-warn)]" : "text-[var(--cx-good)]"}>
                      {validatingId === activeDoc.id
                        ? "Validating…"
                        : diagnosticsCounts.errors
                          ? `${diagnosticsCounts.errors} error${diagnosticsCounts.errors === 1 ? "" : "s"}`
                          : diagnosticsCounts.warnings
                            ? `${diagnosticsCounts.warnings} warning${diagnosticsCounts.warnings === 1 ? "" : "s"}`
                            : activeDoc.validationStatus === "valid" ? "Validated" : "Not validated"}
                    </span>
                    <span>{activeDoc.schemaStatus || "Schema unknown"}</span>
                    <span className="flex-1" />
                    <span className="hidden sm:inline">Ctrl/Cmd+S compile &amp; save</span>
                  </div>
                </div>

                {inspectorOpen && (
                  <aside className="cx-ide-inspector" aria-label="Strategy inspector">
                    <div className="flex border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] shrink-0" role="tablist" aria-label="Strategy inspector sections">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={inspectorTab === "parameters"}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[12px] font-medium border-b-2 transition-colors ${
                          inspectorTab === "parameters"
                            ? "border-[var(--cx-accent)] text-[var(--cx-text)] bg-[var(--cx-bg-surface)]"
                            : "border-transparent text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                        }`}
                        onClick={() => useStrategyWorkspace.getState().setInspectorTab("parameters")}
                      >
                        Parameters
                        <span className="px-1.5 py-0.2 rounded bg-[var(--cx-bg-sunken)] text-[10.5px] font-mono">
                          {Object.keys(activeDoc.schema).length}
                        </span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={inspectorTab === "properties"}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[12px] font-medium border-b-2 transition-colors ${
                          inspectorTab === "properties"
                            ? "border-[var(--cx-accent)] text-[var(--cx-text)] bg-[var(--cx-bg-surface)]"
                            : "border-transparent text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                        }`}
                        onClick={() => useStrategyWorkspace.getState().setInspectorTab("properties")}
                      >
                        Properties
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto">
                      {inspectorTab === "parameters" ? (
                        <ParametersPanel
                          key={parametersKey}
                          doc={activeDoc}
                          runtimeCount={strategyRuntimes.length}
                          applying={applyingParams}
                          resetting={resettingParams}
                          onApply={(values) => { void applyParameters(values); }}
                          onReset={() => setResetParamsOpen(true)}
                        />
                      ) : (
                        <PropertiesPanel
                          key={activeDoc.id}
                          doc={activeDoc}
                          runtimeCount={strategyRuntimes.length}
                          savingDescription={savingDescription}
                          onSaveDescription={(description) => { void saveDescription(description); }}
                          onRename={() => {
                            const summary = sortedStrategies.find((item) => item.id === activeDoc.id);
                            if (summary) setPrompt({ kind: "rename", target: summary, name: summary.name, error: "" });
                            else showNotice("warn", "Rename unavailable", "The strategy list has not loaded its current identity yet.");
                          }}
                        />
                      )}
                    </div>
                  </aside>
                )}
              </div>

              <div className="cx-ide-dock" data-open={String(dockOpen)}>
                <div className="flex items-center gap-1 px-2.5 h-9 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] shrink-0" role="tablist" aria-label="Workspace output">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockTab === "diagnostics"}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors ${
                      dockTab === "diagnostics" && dockOpen
                        ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)]"
                        : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                    }`}
                    onClick={() => useStrategyWorkspace.getState().setDockTab("diagnostics")}
                  >
                    <Terminal size={13} /> Diagnostics
                    {diagnosticsCounts.errors > 0 && (
                      <span className="px-1.5 rounded bg-[var(--cx-bad-soft)] text-[var(--cx-bad)] text-[10px] font-mono">
                        {diagnosticsCounts.errors}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockTab === "runtime"}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors ${
                      dockTab === "runtime" && dockOpen
                        ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)]"
                        : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                    }`}
                    onClick={() => useStrategyWorkspace.getState().setDockTab("runtime")}
                  >
                    <Activity size={13} /> Runtime
                    {strategyRuntimes.length > 0 && (
                      <span className="px-1.5 rounded bg-[var(--cx-good-soft)] text-[var(--cx-good)] text-[10px] font-mono">
                        {strategyRuntimes.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockTab === "activity"}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors ${
                      dockTab === "activity" && dockOpen
                        ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)]"
                        : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                    }`}
                    onClick={() => useStrategyWorkspace.getState().setDockTab("activity")}
                  >
                    <History size={13} /> Activity
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockTab === "history"}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors ${
                      dockTab === "history" && dockOpen
                        ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)]"
                        : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                    }`}
                    onClick={() => useStrategyWorkspace.getState().setDockTab("history")}
                  >
                    <MessageSquareOff size={13} /> Build History
                  </button>
                  <span className="flex-1" />
                  <button
                    className="cx-icon-btn w-7 h-7"
                    type="button"
                    title={dockOpen ? "Collapse output panel" : "Expand output panel"}
                    aria-label={dockOpen ? "Collapse output panel" : "Expand output panel"}
                    onClick={() => useStrategyWorkspace.getState().toggleDock()}
                  >
                    {dockOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                  </button>
                </div>

                {dockOpen && (
                  <div className="flex-1 min-h-0 overflow-hidden">
                    {dockTab === "diagnostics" && (
                      <DiagnosticsPanel
                        doc={activeDoc}
                        onNavigate={(line, column) => editorRef.current?.goTo(line, column)}
                      />
                    )}
                    {dockTab === "runtime" && (
                      <RuntimePanel
                        doc={activeDoc}
                        runtimes={strategyRuntimes}
                        loading={runtimesQuery.isLoading}
                        errorMessage={runtimeError}
                        accounts={accountsQuery.data || []}
                        runtimeIds={runtimeIds}
                        starting={starting}
                        restarting={restarting}
                        stoppingId={stoppingId}
                        onStart={(input) => { void startRuntime(input); }}
                        onStop={(runtime) => { void stopRuntime(runtime); }}
                        onRestart={() => { void restartRuntime(); }}
                      />
                    )}
                    {dockTab === "activity" && (
                      <ActivityPanel doc={activeDoc} runtimeIds={runtimeIds} />
                    )}
                    {dockTab === "history" && (
                      <BuildHistoryPanel strategyId={activeDoc.id} />
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {prompt && promptCopy && (
        <TextPromptDialog
          title={promptCopy.title}
          description={promptCopy.description}
          label={promptCopy.label}
          value={prompt.name}
          placeholder={promptCopy.placeholder}
          confirmLabel={promptCopy.confirm}
          busy={promptBusy}
          error={prompt.error}
          hint={NAME_HINT}
          onChange={(name) => setPrompt((current) => current ? { ...current, name } as Prompt : current)}
          onSubmit={() => { void submitPrompt(); }}
          onCancel={() => { setPrompt(null); setPromptBusy(false); }}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete strategy"
          message={(
            <>
              Delete <strong>{deleteTarget.name}</strong>? This removes the saved definition
              and its runtime bindings from the engine. Trading history is not deleted.
              {docs[deleteTarget.id] && isDirty(docs[deleteTarget.id])
                ? " Unsaved changes in the open tab will be lost."
                : ""}
              {deleteError && <span className="block mt-2 text-[var(--cx-bad)]" role="alert">{deleteError}</span>}
            </>
          )}
          confirmLabel="Delete strategy"
          busy={deleteBusy}
          onConfirm={() => { void confirmDelete(); }}
          onCancel={() => { setDeleteTarget(null); setDeleteError(""); }}
        />
      )}

      {closeTargetDoc && (
        <UnsavedChangesDialog
          name={closeTargetDoc.name}
          busy={closeBusy}
          error={closeError}
          onSave={() => { void confirmCloseSave(); }}
          onDiscard={confirmDiscardClose}
          onCancel={() => { setCloseTarget(null); setCloseError(""); }}
        />
      )}

      {revertTarget && docs[revertTarget] && (
        <ConfirmDialog
          title="Revert unsaved changes"
          message={(
            <>
              Discard every change in <strong>{docs[revertTarget].name}</strong> and
              restore the source last saved on the engine?
            </>
          )}
          confirmLabel="Discard edits"
          onConfirm={() => {
            useStrategyWorkspace.getState().updateCode(revertTarget, docs[revertTarget].savedCode);
            setRevertTarget(null);
          }}
          onCancel={() => setRevertTarget(null)}
        />
      )}

      {resetParamsOpen && activeDoc && (
        <ConfirmDialog
          title="Restore parameter defaults"
          message={(
            <>
              Reset the parameters of <strong>{activeDoc.name}</strong> to the
              defaults published by its schema? The engine persists defaults immediately.
            </>
          )}
          confirmLabel="Restore defaults"
          busy={resettingParams}
          onConfirm={() => { void confirmResetParameters(); }}
          onCancel={() => setResetParamsOpen(false)}
        />
      )}
    </section>
  );
}
