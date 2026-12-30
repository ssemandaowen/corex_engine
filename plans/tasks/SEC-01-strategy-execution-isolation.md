# SEC-01 — Strategy execution isolation and execution-authority containment

**Status:** IN PROGRESS — capability-containment slice started; sandbox architecture and runtime integration in progress.  
**Owner:** Owen Ssemanda  
**Started:** 2026-12-20  
**Scope:** CX-AUD-28 / SEC-01 and newly confirmed CX-AUD-38.

## Objective

Treat user-authored strategy source as untrusted code. It must not execute with the engine process's privileges, access host secrets or internal modules, or receive an execution-capable broker/driver object. Strategy code may calculate and return normalized intents only. The trusted engine remains responsible for validation, risk checks, execution, accounting, persistence and lifecycle ownership.

## Verified current-state evidence

1. The current strategy module loader compiles user strategy source in the engine Node.js process. The AST scanner and vm.compileFunction() do not isolate the source from process globals. A computed constructor access was previously reproduced against Node v22.20.0.
2. RuntimeLifecycle.boot() previously passed the live broker to the overridable strategy instance method _attachRuntime(). The package implementation stored it as this._brokerRef; strategy hooks are bound to the instance. A strategy could therefore access the broker and call CoreXPaperDriver.submit() directly, outside ExecutionAuthority.submit() and BaseBroker.handle()'s risk-validator path.
3. The backtest adapter also previously attached its runtime broker to the strategy instance, and SymbolBinder retained a broker option in its attach contract.
4. The existing engine/modules/strategyRuntime/workerPool.js is dormant, forks one shared child process, and has a private activeStrategies map separate from the authoritative RuntimeRegistry. It is not an OS sandbox and is not a safe production execution path.
5. MarketFeed._feedRuntime() already serializes per-runtime dispatch asynchronously, while strategy hooks themselves remain synchronous. Any remote executor must preserve synchronous hooks inside the sandbox and await the host-to-sandbox dispatch at the outer feed boundary.

## Hard invariants

- RuntimeRegistry in the trusted engine remains the single authoritative runtime lifecycle registry. A sandbox-local map may hold execution instances only; it must not become a second runtime ledger.
- ExecutionAuthority and CoreX Accounting remain in the trusted parent. A sandbox may return a typed strategy intent; it may never submit, modify or cancel broker orders directly.
- Never pass a broker, driver, connection, credential, database client, filesystem handle, event bus or engine service into user strategy code.
- Expose only narrow immutable data snapshots and explicitly versioned strategy inputs.
- No strategy sandbox network access, host filesystem access, secret environment, child-process capability or arbitrary module loading.
- Enforce CPU, memory, process-count, message-size and wall-clock limits outside the strategy process. Kill and reconcile a sandbox that exceeds its limits.
- No fallback to in-process vm, an ordinary fork() child or worker threads when the approved sandbox runtime is unavailable. Fail closed.
- Keep LIVE trading disabled. Do not apply migrations or enable a new execution path without the appropriate acceptance gate.

## Implementation slices

### A. Remove execution-capable broker references from strategy objects

- Add a broker-owned getStrategyAccountSnapshot() returning only immutable balance and equity.
- Change live runtime attachment, market-feed refresh, symbol binding and backtest strategy attachment to pass safe account/position snapshots, never the broker object.
- Keep strategy sizing functional using the safe snapshot; update it from the trusted broker at the runtime dispatch boundary.
- Add regression tests for broker-reference absence, snapshot filtering/immutability, live attachment, market-feed refresh and backtest attachment.
- This is defense-in-depth, not a claim that the process-global VM escape is fixed.

### B. Select and implement an OS-level sandbox provider

- Define a narrow StrategySandboxDriver interface for create/load/execute/update/health/terminate.
- Keep runtime lifecycle ownership, authorization, execution authority and accounting in the parent.
- Use a hardened OCI runtime such as gVisor (runsc) or Kata Containers/microVM, with read-only image, non-root UID, no capabilities, no-new-privileges, no network, bounded ephemeral scratch, seccomp/LSM policy, cgroup CPU/memory/PID limits and strict timeouts.
- Do not accept ordinary runc/fork() alone as the security boundary for hostile user code.
- Use versioned, schema-validated IPC with request IDs, per-runtime identity, payload limits and explicit message types. Never send broker or service objects.
- Confirm the deployment target and available OCI runtime before selecting the production default. Local Windows runtime availability has not been verified; the local MCP command allowlist did not permit Docker discovery.

### C. Integrate remote strategy dispatch without weakening the hook contract

- Keep onTick/onBar/onFill synchronous inside the isolated strategy runtime.
- Route the already-async per-runtime feed dispatch through a trusted execution port and await the sandbox response.
- Validate returned intents again in the parent and submit only through ExecutionAuthority.
- Persist strategy state through an explicit host-owned state protocol; the sandbox gets no database credentials or direct DB access.
- Reconcile sandbox health/termination with the parent RuntimeRegistry; no duplicate lifecycle authority.

### D. Security, recovery and performance acceptance

- Run the known VM escape probes only inside the actual sandbox and prove they cannot read host sentinel files, process secrets, engine modules or another tenant's state.
- Prove direct broker/driver access is impossible and every accepted intent crosses ExecutionAuthority and Accounting.
- Prove no network, child-process, filesystem or arbitrary module access from the sandbox.
- Test crash, timeout, memory exhaustion, process exhaustion, malformed IPC, stale response and restart/recovery behavior.
- Benchmark 1, 10 and 50 concurrent strategy runtimes; report p50/p95 dispatch latency, memory per sandbox, CPU fairness and recovery time. Do not assume the older worker-pool cost figures; their cited measurement artifact is absent.
- Only after backend contracts and capability reporting are stable, prepare the Google AI Studio frontend integration handoff. Frontend controls must reflect real backend capability and diagnostics, not assumed behavior.

## Verification completed in this task so far

- CX-AUD-34 stop-without-runtime regression fix: focused lifecycle/ownership selection passed 4/4 (unknown strategy, parked-reservation cleanup retry, safe runtime attachment, explicit-runtime ownership).
- CX-AUD-38 capability containment slice is implemented in the current working tree: BaseBroker now exposes only a frozen balance/equity snapshot; RuntimeLifecycle, SymbolBinder, MarketFeed and the backtest StrategyAdapter no longer pass/store a broker object on the strategy instance; strategy sizing reads the safe snapshot.
- Focused direct-containment tests passed 9/9 across runtimeOwnership, BaseBroker, StrategyRuntimeContract, MarketFeedRuntimeDispatch and backtest-package-strategy-port. Additional checks passed 7 runtime-injection tests and 149 strategy contract-conformance tests: 165 focused tests passed across 7 suites. The generated strategy API manifest was synchronized from the contract registry.
- CX-AUD-38 remains OPEN / MITIGATING: the direct broker-object path is closed in the reviewed host/adapter paths, but the in-process vm/process-global escape still exists. Do not claim strategy execution is safe until the OS-level sandbox and hostile-code probes pass.
- No production broker method, order, HTTP stop endpoint, migration, database write, runtime restart, full build, commit or push was performed.

## Open gates

1. Confirm the target production OS and approved sandbox runtime. Local discovery: docker, podman, nerdctl, containerd, runsc and kata-runtime are not on PATH; wsl.exe exists but the local MCP command allowlist does not permit invoking WSL. No local OCI sandbox can currently be exercised.
2. Design the versioned IPC contract and StrategySandboxDriver boundary around the existing async feed dispatch and synchronous strategy-hook contract.
3. Resolve the dormant worker's dual-registry design before wiring any worker execution path.
4. Do not mark SEC-01 complete until actual hostile-code probes pass against the real OS-level sandbox runtime.
