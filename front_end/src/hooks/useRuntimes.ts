import { useEffect } from 'react';
import { useDataStore } from '../store/dataStore';

/**
 * Runtime membership is sourced from the engine's FEED_METRICS WebSocket
 * stream. No client-side timer or repeated REST telemetry request is used.
 * The optional argument is retained for compatibility with existing callers.
 */
export function useRuntimes(_legacyRefreshIntervalMs?: number) {
  const feedMetrics = useDataStore((state) => state.feedMetrics);
  const setRuntimes = useDataStore((state) => state.setRuntimes);

  useEffect(() => {
    const entries = feedMetrics?.engine?.strategies || [];
    const runtimes = entries.map((entry: any) => {
      const scopedName = String(entry.strategyName || '');
      const strategyId = scopedName.includes('::')
        ? scopedName.split('::').slice(1).join('::')
        : scopedName;
      return {
        ...entry,
        id: strategyId,
        strategyId,
        runtimeId: entry.id,
      };
    }).filter((entry: any) => !!entry.strategyId);

    setRuntimes(runtimes);
  }, [feedMetrics, setRuntimes]);
}
