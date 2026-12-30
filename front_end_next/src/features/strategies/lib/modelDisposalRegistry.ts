type ModelDisposer = (documentId: string) => void;
type AllModelsDisposer = () => void;

let disposeOneHandler: ModelDisposer | null = null;
let disposeAllHandler: AllModelsDisposer | null = null;

export function registerStrategyModelDisposer(
  disposeOne: ModelDisposer,
  disposeAll: AllModelsDisposer,
): () => void {
  disposeOneHandler = disposeOne;
  disposeAllHandler = disposeAll;
  return () => {
    if (disposeOneHandler === disposeOne) disposeOneHandler = null;
    if (disposeAllHandler === disposeAll) disposeAllHandler = null;
  };
}

export function disposeStrategyModel(documentId: string) {
  disposeOneHandler?.(documentId);
}

export function disposeAllStrategyModels() {
  disposeAllHandler?.();
}
