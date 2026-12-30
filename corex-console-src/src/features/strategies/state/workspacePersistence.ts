import { z } from "zod";

const EditorViewStateSchema = z.object({
  lineNumber: z.number().int().min(1).max(10_000_000),
  column: z.number().int().min(1).max(100_000),
  scrollTop: z.number().finite().min(0).max(100_000_000),
  scrollLeft: z.number().finite().min(0).max(100_000_000),
}).strict();

const WorkspaceSnapshotSchema = z.object({
  version: z.literal(1),
  openStrategyIds: z.array(z.string().min(1).max(128)).max(100),
  activeStrategyId: z.string().min(1).max(128).nullable(),
  inspectorTab: z.enum(["parameters", "properties"]),
  dockTab: z.enum(["diagnostics", "runtime", "activity", "history"]),
  dockOpen: z.boolean(),
  explorerOpen: z.boolean(),
  inspectorOpen: z.boolean(),
  editorStates: z.record(z.string().min(1).max(128), EditorViewStateSchema).optional(),
  editorPreferences: z.object({
    fontSize: z.number().int().min(10).max(24),
    minimap: z.boolean(),
    wordWrap: z.enum(["off", "on"]),
  }).strict().optional(),
}).strict();

export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>;

export interface WorkspaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function workspaceStorageKey(userId: string) {
  return `corex:strategies-workspace:v1:${encodeURIComponent(userId)}`;
}

export function readWorkspaceSnapshot(
  userId: string,
  storage: WorkspaceStorage | undefined = typeof window === "undefined" ? undefined : window.localStorage,
): WorkspaceSnapshot | null {
  if (!userId || !storage) return null;
  try {
    const raw = storage.getItem(workspaceStorageKey(userId));
    if (!raw) return null;
    const parsed = WorkspaceSnapshotSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeWorkspaceSnapshot(
  userId: string,
  snapshot: WorkspaceSnapshot,
  storage: WorkspaceStorage | undefined = typeof window === "undefined" ? undefined : window.localStorage,
) {
  if (!userId || !storage) return false;
  const parsed = WorkspaceSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) return false;
  try {
    storage.setItem(workspaceStorageKey(userId), JSON.stringify(parsed.data));
    return true;
  } catch {
    return false;
  }
}
