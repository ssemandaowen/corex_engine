import { MessageSquareOff } from "lucide-react";
import { publicStrategyId } from "../lib/params";

interface BuildHistoryPanelProps {
  strategyId: string;
}

export function BuildHistoryPanel({ strategyId }: BuildHistoryPanelProps) {
  return (
    <div className="h-full min-h-0 overflow-y-auto p-4 grid gap-3 content-start">
      <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-dashed border-[var(--cx-border-strong)] bg-[var(--cx-bg-elevated)]">
        <MessageSquareOff size={16} className="text-[var(--cx-warn)] shrink-0 mt-0.5" />
        <div className="grid gap-1.5 min-w-0">
          <strong className="text-[12.5px] font-semibold text-[var(--cx-text)]">
            Conversation history service unavailable
          </strong>
          <p className="text-[11.5px] text-[var(--cx-text-secondary)] m-0 leading-relaxed">
            Persistent strategy assistant threads, generated method artifacts, and code-revision attribution for{" "}
            <code className="font-mono text-[var(--cx-text)]">{publicStrategyId(strategyId)}</code>{" "}
            require an authenticated backend conversation API. Local browser storage is not used as a substitute for server persistence.
          </p>
          <div className="mt-1 grid gap-1 text-[11px] font-mono text-[var(--cx-text-muted)]">
            <span className="font-sans font-medium text-[var(--cx-text-secondary)]">Required backend endpoints (not yet implemented):</span>
            <span>GET/POST /api/strategies/:strategyId/conversations</span>
            <span>GET /api/strategies/:strategyId/conversations/:conversationId</span>
            <span>POST /api/strategies/:strategyId/conversations/:conversationId/messages</span>
            <span>PATCH/DELETE /api/strategies/:strategyId/conversations/:conversationId</span>
          </div>
        </div>
      </div>
    </div>
  );
}
