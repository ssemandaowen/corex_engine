import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Info,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import type { AccountingSnapshot, TradingAccount } from "../../../core/contracts/accounts";
import { toApiError } from "../../../core/api/http";
import {
  formatDecimalDisplay,
  formatMovementDirection,
  formatTimestamp,
  generateIdempotencyKey,
  valuationTone,
} from "../lib/format";
import { ConfirmDialog } from "../../../core/ui/dialogs";

interface AccountFundsSectionProps {
  account: TradingAccount;
  userId: string | null;
  accounting?: AccountingSnapshot;
  accountingLoading: boolean;
  accountingError: unknown;
  onRetryAccounting: () => void;
}

export function AccountFundsSection({
  account,
  userId,
  accounting,
  accountingLoading,
  accountingError,
  onRetryAccounting,
}: AccountFundsSectionProps) {
  const queryClient = useQueryClient();
  const activeAccountRef = useRef(account.accountId);
  activeAccountRef.current = account.accountId;

  const isPaper = account.type === "paper";
  const isArchived = account.status === "archived";
  const functionalCurrency = (accounting?.currency || "USD").toUpperCase();

  const [direction, setDirection] = useState<"deposit" | "withdrawal">("deposit");
  const [amountText, setAmountText] = useState("");
  const [reason, setReason] = useState("Manual account funding");
  const [reference, setReference] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [pendingConfirm, setPendingConfirm] = useState<{
    accountId: string;
    direction: "deposit" | "withdrawal";
    amount: number;
    currency: string;
    reason: string;
    reference: string;
    idempotencyKey: string;
  } | null>(null);
  const [formError, setFormError] = useState("");
  const [banner, setBanner] = useState<{ tone: "good" | "warn"; text: string } | null>(null);

  useEffect(() => {
    setAmountText("");
    setReason("Manual account funding");
    setReference("");
    setIdempotencyKey(generateIdempotencyKey());
    setPendingConfirm(null);
    setFormError("");
    setBanner(null);
  }, [account.accountId, userId]);

  const movementsQuery = useQuery({
    queryKey: ["accounts", "funds-movements", account.accountId, userId],
    queryFn: ({ signal }) => accountsApi.listFundsMovements(account.accountId, 50, signal),
    enabled: isPaper,
    retry: false,
  });

  const transferMutation = useMutation({
    mutationFn: async (input: {
      accountId: string;
      direction: "deposit" | "withdrawal";
      amount: number;
      currency: string;
      reason: string;
      reference: string;
      idempotencyKey: string;
    }) => {
      const payload = {
        amount: input.amount,
        currency: input.currency,
        reason: input.reason,
        ...(input.reference ? { reference: input.reference } : {}),
        idempotencyKey: input.idempotencyKey,
      };
      const result = input.direction === "deposit"
        ? await accountsApi.depositFunds(input.accountId, payload)
        : await accountsApi.withdrawFunds(input.accountId, payload);
      return { result, targetAccountId: input.accountId, direction: input.direction };
    },
    onSuccess: async ({ result, targetAccountId, direction: dir }) => {
      if (result.accounting) {
        queryClient.setQueryData(["accounts", "accounting", targetAccountId, userId], result.accounting);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["accounts", "accounting", targetAccountId, userId] }),
        queryClient.invalidateQueries({ queryKey: ["accounts", "funds-movements", targetAccountId, userId] }),
        queryClient.invalidateQueries({ queryKey: ["accounts", "diagnostics", targetAccountId, userId] }),
      ]);
      if (activeAccountRef.current !== targetAccountId) return;

      setPendingConfirm(null);
      setFormError("");
      setAmountText("");
      setReference("");
      setIdempotencyKey(generateIdempotencyKey());

      if (result.refreshPending) {
        setBanner({
          tone: "warn",
          text: "Journal movement was posted, and the accounting snapshot is still refreshing. Use Refresh if balances have not settled yet—do not resubmit.",
        });
      } else {
        setBanner({
          tone: "good",
          text: `${dir === "deposit" ? "PAPER deposit" : "PAPER withdrawal"} recorded in CoreX Accounting.`,
        });
      }
    },
    onError: (reasonErr, variables) => {
      if (activeAccountRef.current !== variables.accountId) return;
      setPendingConfirm(null);
      // Intentionally preserve idempotencyKey so operator retry reuses the same request key
      setFormError(toApiError(reasonErr).message);
    },
  });

  const handleFieldEdit = () => {
    setFormError("");
    if (!transferMutation.isPending) {
      setIdempotencyKey(generateIdempotencyKey());
    }
  };

  const handleValidateAndConfirm = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError("");
    setBanner(null);
    if (!isPaper) {
      setFormError("Funding operations are unavailable for LIVE accounts.");
      return;
    }
    if (isArchived) {
      setFormError("Archived accounts cannot post cash movements.");
      return;
    }
    const parsedAmount = Number(amountText);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError("Enter a positive amount greater than zero.");
      return;
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      setFormError("Enter a reason for this ledger adjustment.");
      return;
    }
    setPendingConfirm({
      accountId: account.accountId,
      direction,
      amount: parsedAmount,
      currency: functionalCurrency,
      reason: cleanReason,
      reference: reference.trim(),
      idempotencyKey,
    });
  };

  const cashEntries = Object.entries(accounting?.cashByCurrency || {});
  const movements = movementsQuery.data?.movements || [];
  const accErr = accountingError ? toApiError(accountingError) : null;
  const movErr = movementsQuery.isError ? toApiError(movementsQuery.error) : null;

  return (
    <div className="grid gap-4">
      {/* Authoritative read-only accounting strip */}
      {accountingLoading && (
        <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-2.5">
          <div className="h-4 w-44 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          <div className="h-4 w-72 max-w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
        </div>
      )}

      {accErr && (
        accErr.code === "ACCOUNTING_BOOK_NOT_FOUND" ? (
          <div className="rounded-lg border border-dashed border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-6 text-center grid gap-1.5">
            <ShieldCheck size={20} className="mx-auto text-[var(--cx-accent)]" />
            <strong className="text-[13.5px] text-[var(--cx-text)]">No accounting book initialized</strong>
            <span className="text-[12px] text-[var(--cx-text-muted)]">No CoreX Accounting book exists for this account yet.</span>
          </div>
        ) : (
          <div className="rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] p-4 flex flex-wrap items-center justify-between gap-3" role="alert">
            <div className="flex items-start gap-2.5 text-[var(--cx-bad)]">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <div>
                <strong className="block text-[12.5px]">Could not load accounting snapshot</strong>
                <p className="text-[12px] m-0 mt-0.5">{accErr.message}</p>
              </div>
            </div>
            <button type="button" className="cx-btn-secondary py-1 px-3 text-[11.5px]" onClick={onRetryAccounting}>
              <RefreshCw size={12} /> Retry
            </button>
          </div>
        )
      )}

      {accounting && (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] text-[11.5px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--cx-text)]">CoreX Accounting Snapshot (Read-Only)</span>
              <span className="cx-status-badge text-[10px]" data-tone={valuationTone(accounting.valuationStatus)}>
                Valuation: {accounting.valuationStatus || "UNAVAILABLE"}
              </span>
              {accounting.currency && <span className="cx-status-badge text-[10px] font-mono">{accounting.currency}</span>}
            </div>
            <button type="button" className="cx-btn-ghost py-0.5 px-2 text-[11px]" onClick={onRetryAccounting}>
              <RefreshCw size={12} /> Refresh snapshot
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border border-[var(--cx-border)] rounded-lg bg-[var(--cx-bg-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--cx-border)]">
            {[
              {
                label: "Balance",
                hint: "Net book cash across CASH ledgers in functional currency — not withdrawable cash.",
                val: formatDecimalDisplay(accounting.balance, accounting.currency),
              },
              {
                label: "Equity",
                hint: "Marked net liquidation value: net cash total plus marked inventory value in functional currency.",
                val: formatDecimalDisplay(accounting.equity, accounting.currency),
              },
              {
                label: "Total Unrealized",
                hint: "Server-computed unrealized P&L. Remains Unavailable when open-lot cost basis is unavailable.",
                val: formatDecimalDisplay(accounting.totalUnrealized, accounting.currency),
              },
              {
                label: "Used Margin",
                hint: "Server-derived margin from marked inventory value divided by account leverage.",
                val: formatDecimalDisplay(accounting.usedMargin, accounting.currency),
              },
              {
                label: "Available Margin",
                hint: "Server-derived free margin: Equity minus Used Margin.",
                val: formatDecimalDisplay(accounting.availableMargin, accounting.currency),
              },
              {
                label: "Margin Level",
                hint: "Server-derived ratio: Equity divided by Used Margin × 100.",
                val: formatDecimalDisplay(accounting.marginLevel),
              },
            ].map(({ label, hint, val }) => (
              <div key={label} className="p-3.5 grid gap-1" title={hint}>
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--cx-text-muted)]">
                  <span>{label}</span>
                  <Info size={11} className="shrink-0 opacity-75" aria-label={hint} />
                </span>
                <strong className={`text-[13.5px] font-mono truncate ${val.unavailable ? "text-[var(--cx-warn)] font-medium" : "text-[var(--cx-text)]"}`} title={val.text}>
                  {val.text}
                </strong>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-[var(--cx-text-muted)] m-0 px-1">
            Balance is net book cash across CASH ledgers (not withdrawable cash). Withdrawals are checked against the functional account-cash ledger and post-withdrawal margin floor (equity ≥ used margin).
          </p>

          {cashEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)]">
              <span className="text-[11.5px] font-semibold text-[var(--cx-text-secondary)] mr-1">Cash by Currency:</span>
              {cashEntries.map(([currencyCode, amount]) => {
                const display = formatDecimalDisplay(amount);
                return (
                  <div key={currencyCode} className="px-2.5 py-1 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] font-mono text-[11.5px]">
                    <span className="text-[var(--cx-text-muted)] mr-1.5">{currencyCode}</span>
                    <strong className={display.unavailable ? "text-[var(--cx-warn)]" : "text-[var(--cx-text)]"}>{display.text}</strong>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!isPaper ? (
        <section className="rounded-lg border border-[var(--cx-warn)]/40 bg-[var(--cx-warn-soft)] p-5 flex items-start gap-3">
          <ShieldAlert size={18} className="text-[var(--cx-warn)] shrink-0 mt-0.5" />
          <div className="grid gap-1">
            <strong className="text-[13px] text-[var(--cx-text)]">LIVE funding operations are unavailable</strong>
            <p className="text-[12px] text-[var(--cx-text-secondary)] m-0">
              LIVE broker deposits, withdrawals, and live execution remain disabled. Manual CoreX ledger adjustments are only available on PAPER accounts.
            </p>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
          {/* PAPER Cash Movement Form */}
          <section className="lg:col-span-2 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-3.5 content-start">
            <div className="pb-2.5 border-b border-[var(--cx-border)]">
              <h3 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">PAPER Ledger Adjustment</h3>
              <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-1 flex items-center gap-1.5">
                <Info size={13} className="text-[var(--cx-accent)] shrink-0" />
                <span>Manual PAPER ledger adjustment — no external payment is initiated.</span>
              </p>
            </div>

            {banner && (
              <div
                className={`p-3 rounded-md border text-[12px] ${
                  banner.tone === "warn"
                    ? "border-[var(--cx-warn)]/40 bg-[var(--cx-warn-soft)] text-[var(--cx-text)]"
                    : "border-[var(--cx-good)]/40 bg-[var(--cx-good-soft)] text-[var(--cx-text)]"
                }`}
                role="status"
              >
                {banner.text}
              </div>
            )}

            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
              <button
                type="button"
                disabled={transferMutation.isPending}
                onClick={() => {
                  setDirection("deposit");
                  setReason((curr) => curr === "Manual account withdrawal" ? "Manual account funding" : curr);
                  handleFieldEdit();
                }}
                className={`py-1.5 px-2.5 rounded text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                  direction === "deposit"
                    ? "bg-[var(--cx-bg-elevated)] text-[var(--cx-text)] border border-[var(--cx-border)]"
                    : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)] border border-transparent"
                }`}
              >
                <ArrowDownLeft size={13} /> Deposit
              </button>
              <button
                type="button"
                disabled={transferMutation.isPending}
                onClick={() => {
                  setDirection("withdrawal");
                  setReason((curr) => curr === "Manual account funding" ? "Manual account withdrawal" : curr);
                  handleFieldEdit();
                }}
                className={`py-1.5 px-2.5 rounded text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                  direction === "withdrawal"
                    ? "bg-[var(--cx-bg-elevated)] text-[var(--cx-text)] border border-[var(--cx-border)]"
                    : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)] border border-transparent"
                }`}
              >
                <ArrowUpRight size={13} /> Withdrawal
              </button>
            </div>

            <form className="grid gap-3" onSubmit={handleValidateAndConfirm}>
              <div className="grid grid-cols-3 gap-2.5">
                <label className="col-span-2 grid gap-1 text-[11.5px] font-medium text-[var(--cx-text-secondary)]">
                  <span>Amount</span>
                  <input
                    className="cx-input font-mono"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="100.00"
                    disabled={isArchived || transferMutation.isPending}
                    value={amountText}
                    onChange={(event) => {
                      setAmountText(event.target.value);
                      handleFieldEdit();
                    }}
                    required
                  />
                </label>
                <label className="grid gap-1 text-[11.5px] font-medium text-[var(--cx-text-secondary)]">
                  <span>Currency</span>
                  <input
                    className="cx-input font-mono text-[var(--cx-text-muted)]"
                    value={functionalCurrency}
                    readOnly
                    aria-label="Functional currency"
                  />
                </label>
              </div>

              <label className="grid gap-1 text-[11.5px] font-medium text-[var(--cx-text-secondary)]">
                <span>Reason</span>
                <input
                  className="cx-input"
                  maxLength={160}
                  disabled={isArchived || transferMutation.isPending}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    handleFieldEdit();
                  }}
                  required
                />
              </label>

              <label className="grid gap-1 text-[11.5px] font-medium text-[var(--cx-text-secondary)]">
                <span>Reference (optional)</span>
                <input
                  className="cx-input font-mono text-[12px]"
                  maxLength={80}
                  placeholder="Optional tracking reference"
                  disabled={isArchived || transferMutation.isPending}
                  value={reference}
                  onChange={(event) => {
                    setReference(event.target.value);
                    handleFieldEdit();
                  }}
                />
              </label>

              <div className="text-[10.5px] font-mono text-[var(--cx-text-muted)] truncate" title={idempotencyKey}>
                Request key: {idempotencyKey}
              </div>

              {formError && (
                <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">
                  {formError}
                </p>
              )}

              {isArchived && (
                <p className="text-[11.5px] text-[var(--cx-warn)] m-0">
                  Archived accounts cannot post cash movements. Restore the account in Account Configuration first.
                </p>
              )}

              <button
                type="submit"
                className="cx-btn-primary w-full"
                disabled={isArchived || transferMutation.isPending}
              >
                {transferMutation.isPending
                  ? "Posting ledger adjustment…"
                  : direction === "deposit"
                    ? "Review PAPER deposit"
                    : "Review PAPER withdrawal"}
              </button>
            </form>
          </section>

          {/* Journal-backed PAPER cash movement history */}
          <section className="lg:col-span-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] overflow-hidden grid content-start">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
              <div>
                <h3 className="text-[13.5px] font-semibold text-[var(--cx-text)] m-0">PAPER Ledger History</h3>
                <p className="text-[11px] text-[var(--cx-text-muted)] m-0">Journal-backed deposits and withdrawals (latest 50).</p>
              </div>
              <button
                type="button"
                className="cx-btn-ghost py-1 px-2 text-[11px]"
                onClick={() => void movementsQuery.refetch()}
                disabled={movementsQuery.isFetching}
              >
                <RefreshCw size={12} className={movementsQuery.isFetching ? "animate-spin" : ""} /> Refresh
              </button>
            </div>

            {movementsQuery.isLoading && (
              <div className="p-4 grid gap-2">
                <div className="h-4 w-48 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
                <div className="h-4 w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
              </div>
            )}

            {movErr && (
              <div className="p-4 grid gap-2">
                <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">{movErr.message}</p>
                <div>
                  <button type="button" className="cx-btn-secondary py-1 px-2.5 text-[11px]" onClick={() => void movementsQuery.refetch()}>
                    Retry
                  </button>
                </div>
              </div>
            )}

            {movementsQuery.isSuccess && movements.length === 0 && (
              <p className="text-[12px] text-[var(--cx-text-muted)] p-6 m-0 text-center">
                No deposit or withdrawal movements recorded for this PAPER account yet.
              </p>
            )}

            {movementsQuery.isSuccess && movements.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] text-left text-[11px] text-[var(--cx-text-muted)]">
                      <th className="py-2 px-3 font-medium">Type</th>
                      <th className="py-2 px-3 font-medium text-right">Amount</th>
                      <th className="py-2 px-3 font-medium">Reason &amp; Reference</th>
                      <th className="py-2 px-3 font-medium">Journal</th>
                      <th className="py-2 px-3 font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--cx-border)]">
                    {movements.map((mov, idx) => {
                      const dir = formatMovementDirection(mov);
                      const amt = formatDecimalDisplay(mov.amount, mov.currency || functionalCurrency);
                      const journalRef = mov.journalId || mov.journalEntryId || mov.id || mov.movementId;
                      return (
                        <tr key={mov.movementId || mov.id || `${dir}-${idx}`} className="hover:bg-[var(--cx-bg-hover)]">
                          <td className="py-2 px-3">
                            <span className="cx-status-badge text-[10px]" data-tone={dir === "DEPOSIT" ? "good" : "warn"}>
                              {dir}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-mono text-right font-semibold text-[var(--cx-text)]">
                            {amt.text}
                          </td>
                          <td className="py-2 px-3">
                            <div className="text-[var(--cx-text)]">{mov.reason || "—"}</div>
                            {mov.reference && <div className="text-[10.5px] font-mono text-[var(--cx-text-muted)]">ref: {mov.reference}</div>}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-[var(--cx-text-muted)]">
                            {journalRef ? String(journalRef).slice(0, 14) : "—"}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-[var(--cx-text-muted)] whitespace-nowrap">
                            {formatTimestamp(mov.createdAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {pendingConfirm && (
        <ConfirmDialog
          title={pendingConfirm.direction === "deposit" ? "Confirm PAPER deposit?" : "Confirm PAPER withdrawal?"}
          message={`Post a manual PAPER ledger ${pendingConfirm.direction} of ${pendingConfirm.amount} ${pendingConfirm.currency} (${pendingConfirm.reason})? Manual PAPER ledger adjustment — no external payment is initiated.`}
          confirmLabel={pendingConfirm.direction === "deposit" ? "Confirm deposit" : "Confirm withdrawal"}
          busy={transferMutation.isPending}
          onCancel={() => {
            if (!transferMutation.isPending) setPendingConfirm(null);
          }}
          onConfirm={() => {
            if (!transferMutation.isPending) {
              transferMutation.mutate(pendingConfirm);
            }
          }}
        />
      )}
    </div>
  );
}
