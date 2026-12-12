# BT-0 — Backtest discovery and characterization

Status: DONE — Owen accepted the checkpoint review to proceed (2026-11-23); evidence limitations remain logged.
Owner: ChatGPT switchboard; Kilo support limited to read-only BT-0a/0b
Baseline: f3baf97 on engine/s0-safety-net

## Scope and evidence
- BT-0a: report at .corex-handoff/reports/BT-0a.md — ownership inventory and finding statuses reviewed. Exact line references and full analytics formula/unit comparison remain less complete than the original acceptance checklist.
- BT-0b: report at .corex-handoff/reports/BT-0b.md — failed-job taxonomy totals 79; SELECT-only evidence and no stuck jobs reported. Per-group oldest/newest timestamps and exact source-line evidence remain incomplete.
- BT-0c: test/backtest-golden/baseline.test.js — 3/3 assertions passed (bar-fed golden, tick-fed golden, bar/tick parity). Jest remained alive due open asynchronous handles; the process was stopped after successful assertions. This limitation is recorded in plans/KNOWN_ISSUES.md.

## Owner disposition
Owen directly instructed ChatGPT to proceed with package implementation after the audits. This is treated as checkpoint 2 acceptance for starting BT-1, with the evidence limitations above carried forward rather than silently marked complete.

## Stops carried forward
- No DB writes.
- No strategy loader allow-list expansion.
- No OANDA removal.
- No frontend changes before BT-4.
- No BT-2 cutover until BT-1 is GREEN and the execution/protection/partial-exit ownership gaps are reconciled.
