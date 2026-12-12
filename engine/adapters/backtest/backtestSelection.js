"use strict";

/**
 * BT-2 S2 — provider and dataset selection (D1/D2, 2026-11-29).
 *
 * This module resolves the pieces a queued backtest must pin so a job can
 * never silently switch provider, credentials, dataset or annualization after
 * submission. It is pure orchestration around the existing resolver and
 * upload records: it does not read files, touch the database, or call the
 * legacy BacktestManager.
 *
 * Decisions implemented here:
 *  - D1: market calendar catalogue + fail-closed symbol inference.
 *  - D2: server-side provider pin (no credentials) + exact-revision re-check.
 */

const { resolveInstrument } = require("corex-broker-contract");
const {
    MARKET_CALENDAR_VERSION,
    JOB_TIMEFRAMES,
    CALENDAR_BY_ASSET_CLASS,
    resolveMarketCalendar: resolvePackageCalendar,
    resolveAnnualization: resolvePackageAnnualization,
    applyBarRange,
    barSourceWithRange
} = require("corex-backtest");

const SHA256_RE = /^[a-f0-9]{64}$/;

function selectionError(code, message) {
    const error = new Error(message);
    error.code = code;
    error.retryable = false;
    return error;
}

function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const child of Object.values(value)) deepFreeze(child);
    }
    return value;
}

// ─── D1: market calendar ────────────────────────────────────────────────────

/**
 * The package owns calendar resolution. This engine boundary supplies only the
 * instrument asset-class port (`corex-broker-contract`) and must never add a
 * fallback: gold, indices and unknown instruments fail closed.
 */
function assetClassFor(symbol) {
    return resolveInstrument(String(symbol || "")).assetClass;
}

function resolveMarketCalendar({ symbol, requestedCalendar } = {}) {
    return resolvePackageCalendar({
        symbol,
        requestedCalendar,
        resolveAssetClass: assetClassFor
    });
}

function resolveAnnualization({ symbol, timeframe, requestedCalendar } = {}) {
    return resolvePackageAnnualization({
        symbol,
        timeframe,
        requestedCalendar,
        resolveAssetClass: assetClassFor
    });
}

/** Annualisation for a v1 job specification. */
function resolveJobAnnualization(args = {}) {
    return resolveAnnualization(args);
}

// ─── D2: provider selection pin ─────────────────────────────────────────────

function pinProviderSelection({ snapshot } = {}) {
    if (!snapshot || typeof snapshot !== "object") {
        throw selectionError("CONNECTION_PIN_INVALID", "A resolved connection snapshot is required");
    }
    if (snapshot.purpose !== "data") {
        throw selectionError("CONNECTION_PIN_INVALID", "Provider pin requires a data-purpose connection snapshot");
    }
    const accountId = String(snapshot.accountId || "").trim();
    const connectionId = String(snapshot.connectionId || "").trim();
    const providerId = String(snapshot.connectorType || "").trim();
    const settingsVersion = Number(snapshot.settingsVersion);
    const settingsHash = String(snapshot.configHash || "").trim().toLowerCase();
    const manifestVersion = String(snapshot.providerManifestVersion || "").trim();
    if (!accountId || !connectionId || !providerId) {
        throw selectionError("CONNECTION_PIN_INVALID", "Connection snapshot is missing accountId, connectionId or connectorType");
    }
    if (!manifestVersion) {
        throw selectionError("CONNECTION_PIN_INVALID", "Connection snapshot has no provider manifest version");
    }
    if (!Number.isSafeInteger(settingsVersion) || settingsVersion < 1) {
        throw selectionError("CONNECTION_PIN_INVALID", "Connection snapshot has an invalid settingsVersion");
    }
    if (!SHA256_RE.test(settingsHash)) {
        throw selectionError("CONNECTION_PIN_INVALID", "Connection snapshot has an invalid configHash");
    }
    if (!snapshot.config || typeof snapshot.config !== "object" || Array.isArray(snapshot.config)) {
        throw selectionError("CONNECTION_PIN_INVALID", "Connection snapshot has no canonical config");
    }

    return deepFreeze({
        accountId,
        connectionId,
        settingsVersion,
        providerId,
        manifestVersion,
        settingsHash,
        options: deepClone(snapshot.config)
    });
}

/**
 * Resolve and pin a provider selection at enqueue. Credentials are resolved by
 * the resolver but deliberately dropped here: a queue payload never carries
 * decrypted secrets.
 */
async function selectProvider({ resolver, accountId, connectionId } = {}) {
    if (!resolver || typeof resolver.resolve !== "function") {
        throw new TypeError("A connection resolver with resolve() is required");
    }
    const account = String(accountId || "").trim();
    const id = String(connectionId || "").trim();
    if (!account || !id) {
        throw selectionError("CONNECTION_ID_REQUIRED", "accountId and connectionId are required to select a provider");
    }
    const resolved = await resolver.resolve({ accountId: account, connectionId: id, purpose: "data" });
    return pinProviderSelection({ snapshot: resolved.snapshot });
}

/**
 * Resolve the active paper account for a backtest.
 *
 * An explicit accountId must be owned by the caller, active and of type
 * `paper`. When omitted, the approved default-account rule applies
 * (`trading_accounts.is_default` for the caller's paper accounts).
 */
async function resolvePaperAccount({ db, userId, accountId } = {}) {
    const owner = String(userId || "").trim();
    if (!owner) {
        throw selectionError("AUTHENTICATED_USER_REQUIRED", "An authenticated user is required to select a backtest account");
    }
    if (!db || typeof db.query !== "function") {
        throw new TypeError("A database adapter with query() is required");
    }
    const requested = String(accountId || "").trim();
    const { rows } = requested
        ? await db.query(
            `SELECT account_id, type, status FROM trading_accounts
             WHERE account_id = $1 AND user_id = $2
             LIMIT 1`,
            [requested, owner]
        )
        : await db.query(
            `SELECT account_id, type, status FROM trading_accounts
             WHERE user_id = $1 AND type = 'paper' AND status = 'active' AND is_default = true
             LIMIT 1`,
            [owner]
        );
    const row = rows?.[0];
    if (!row) {
        throw selectionError(
            requested ? "TRADING_ACCOUNT_NOT_FOUND_OR_NOT_OWNED" : "TRADING_ACCOUNT_REQUIRED",
            requested
                ? "The selected trading account is unavailable to this user"
                : "No default paper trading account is available to this user"
        );
    }
    if (row.status !== "active") {
        throw selectionError("TRADING_ACCOUNT_NOT_FOUND_OR_NOT_OWNED", "The selected trading account is not active");
    }
    if (row.type !== "paper") {
        throw selectionError("PAPER_ACCOUNT_REQUIRED", "Backtesting requires a paper trading account");
    }
    return { accountId: String(row.account_id), type: row.type, status: row.status };
}

/**
 * Select a provider for an authenticated backtest request after verifying the
 * trading account is active, owned by the caller and a paper account. The DB
 * dependency is injected so this boundary remains testable.
 */
async function selectOwnedProvider({ db, resolver, userId, accountId, connectionId } = {}) {
    const account = await resolvePaperAccount({ db, userId, accountId });
    return selectProvider({ resolver, accountId: account.accountId, connectionId });
}

/**
 * The complete online-selection boundary used by the HTTP route.
 *
 * Every online job must name an account-owned data connection. The account may
 * be explicit or resolved from the caller's default paper account. Credentials
 * never leave the resolver: the returned pin is secret-free and frozen.
 */
async function resolveBacktestProviderSelection({ db, resolver, userId, accountId, connectionId } = {}) {
    const id = String(connectionId || "").trim();
    if (!id) {
        throw selectionError(
            "DATA_CONNECTION_REQUIRED",
            "An account-owned data connection is required for online backtests"
        );
    }
    const account = await resolvePaperAccount({ db, userId, accountId });
    return selectProvider({ resolver, accountId: account.accountId, connectionId: id });
}

/**
 * Re-resolve the exact pinned revision for execution. Fails closed when the
 * pin is absent or when the resolver returns anything other than the pinned
 * version/hash. This is the guard against "expected version unavailable"
 * silently degrading to the latest settings.
 */
async function resolvePinnedProvider({ resolver, pin } = {}) {
    if (!resolver || typeof resolver.resolve !== "function") {
        throw new TypeError("A connection resolver with resolve() is required");
    }
    if (!pin || !Number.isSafeInteger(Number(pin.settingsVersion)) || Number(pin.settingsVersion) < 1) {
        throw selectionError("CONNECTION_PIN_REQUIRED", "Execution requires a pinned settingsVersion; refusing to resolve the latest settings");
    }
    if (!String(pin.manifestVersion || "").trim()) {
        throw selectionError("CONNECTION_PIN_REQUIRED", "Execution requires the pinned provider manifest version");
    }
    const expectedVersion = Number(pin.settingsVersion);
    const resolved = await resolver.resolve({
        accountId: pin.accountId,
        connectionId: pin.connectionId,
        purpose: "data",
        expectedSettingsVersion: expectedVersion
    });

    const snapshot = resolved.snapshot || {};
    const actualVersion = Number(snapshot.settingsVersion);
    if (
        actualVersion !== expectedVersion ||
        String(snapshot.configHash || "").toLowerCase() !== String(pin.settingsHash || "").toLowerCase() ||
        String(snapshot.connectorType || "") !== String(pin.providerId || "") ||
        String(snapshot.accountId || "") !== String(pin.accountId || "") ||
        String(snapshot.connectionId || "") !== String(pin.connectionId || "") ||
        String(snapshot.providerManifestVersion || "") !== String(pin.manifestVersion || "")
    ) {
        throw selectionError(
            "CONNECTION_PIN_MISMATCH",
            "Resolved provider snapshot does not match the pinned account/connection/manifest/version/hash"
        );
    }
    return { snapshot, credentials: resolved.credentials };
}

function buildProviderData(pin) {
    if (!pin || typeof pin !== "object") {
        throw selectionError("CONNECTION_PIN_INVALID", "A provider pin is required");
    }
    const providerId = String(pin.providerId || "").trim();
    const connectionId = String(pin.connectionId || "").trim();
    const settingsVersion = Number(pin.settingsVersion);
    const settingsHash = String(pin.settingsHash || "").trim().toLowerCase();
    if (!providerId || !connectionId) {
        throw selectionError("CONNECTION_PIN_INVALID", "Provider pin is missing providerId or connectionId");
    }
    if (!Number.isSafeInteger(settingsVersion) || settingsVersion < 1) {
        throw selectionError("CONNECTION_PIN_INVALID", "Provider pin has an invalid settingsVersion");
    }
    if (!SHA256_RE.test(settingsHash)) {
        throw selectionError("CONNECTION_PIN_INVALID", "Provider pin has an invalid settingsHash");
    }
    if (!pin.options || typeof pin.options !== "object" || Array.isArray(pin.options)) {
        throw selectionError("CONNECTION_PIN_INVALID", "Provider pin has no canonical options");
    }
    return deepFreeze({
        kind: "provider",
        provider: {
            providerId,
            connectionId,
            // The package contract expects a string settings version.
            settingsVersion: String(settingsVersion),
            options: deepClone(pin.options),
            settingsHash
        }
    });
}

// ─── Dataset selection pin ──────────────────────────────────────────────────

/**
 * Reduce a user-scoped upload record to an identity-only dataset reference.
 * Paths never leave this boundary.
 */
function pinDatasetSelection(upload) {
    if (!upload || typeof upload !== "object") {
        throw selectionError("DATASET_REFERENCE_INVALID", "A user-scoped upload record is required");
    }
    const id = String(upload.id || "").trim();
    const digest = String(upload.digest || upload.contentHash || "").trim().toLowerCase();
    if (!id) {
        throw selectionError("DATASET_REFERENCE_INVALID", "Upload record has no dataset id");
    }
    if (!SHA256_RE.test(digest)) {
        throw selectionError("DATASET_REFERENCE_INVALID", "Upload record has no valid SHA-256 content hash");
    }
    return deepFreeze({
        datasetRef: { id, contentHash: digest },
        meta: {
            barsCount: upload.barsCount == null ? null : Number(upload.barsCount),
            symbol: upload.symbol ? String(upload.symbol) : null,
            source: upload.source ? String(upload.source) : null
        }
    });
}

function buildDatasetData({ datasetRef, range } = {}) {
    if (!datasetRef || typeof datasetRef !== "object") {
        throw selectionError("DATASET_REFERENCE_INVALID", "A dataset reference is required");
    }
    const id = String(datasetRef.id || "").trim();
    const contentHash = String(datasetRef.contentHash || "").trim().toLowerCase();
    if (!id || !SHA256_RE.test(contentHash)) {
        throw selectionError("DATASET_REFERENCE_INVALID", "Dataset reference must pin id and SHA-256 contentHash");
    }
    const data = { kind: "dataset", datasetRef: { id, contentHash } };
    if (range) {
        if (range.mode !== "dates") {
            throw selectionError("RANGE_MODE_INVALID", "The package dataset spec only accepts date ranges; points are applied at acquisition");
        }
        data.range = { start: range.start, end: range.end };
    }
    return deepFreeze(data);
}

// ─── Range descriptors and acquisition-side slicing ────────────────────────

function describeRequestedRange({ rangeMode, rangePoints, rangeStart, rangeEnd, availableBars } = {}) {
    const mode = String(rangeMode || "points").trim().toLowerCase();

    if (mode === "points") {
        const points = Number(rangePoints);
        if (!Number.isInteger(points) || points < 1) {
            throw selectionError("RANGE_REQUIRED", "Points range requires a positive integer");
        }
        if (availableBars != null && Number.isFinite(Number(availableBars)) && points > Number(availableBars)) {
            throw selectionError(
                "RANGE_EXCEEDS_DATASET",
                `Requested ${points} bars but only ${availableBars} are available`
            );
        }
        return deepFreeze({ mode: "points", points });
    }

    if (mode === "dates") {
        const start = Date.parse(String(rangeStart || ""));
        const end = Date.parse(String(rangeEnd || ""));
        if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
            throw selectionError("RANGE_REQUIRED", "Date range requires a valid start before end");
        }
        return deepFreeze({
            mode: "dates",
            start: new Date(start).toISOString(),
            end: new Date(end).toISOString()
        });
    }

    throw selectionError("RANGE_MODE_INVALID", `Unsupported range mode "${mode}"`);
}

// Range slicing (`applyBarRange`, `barSourceWithRange`) is package-owned and
// re-exported above; no engine copy exists.

module.exports = {
    MARKET_CALENDAR_VERSION,
    JOB_TIMEFRAMES,
    CALENDAR_BY_ASSET_CLASS,
    resolveMarketCalendar,
    resolveAnnualization,
    resolveJobAnnualization,
    pinProviderSelection,
    selectProvider,
    resolvePaperAccount,
    selectOwnedProvider,
    resolveBacktestProviderSelection,
    resolvePinnedProvider,
    buildProviderData,
    pinDatasetSelection,
    buildDatasetData,
    describeRequestedRange,
    applyBarRange,
    barSourceWithRange
};