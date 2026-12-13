
"use strict";

const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const loader = require("@core/core/loader/StrategyLoader");
const db = require("@core/services/postgres");
const stateManager = require("@utils/stateController");
const runtimeRegistry = require("@core/core/runtime/RuntimeRegistry");
const { bus, EVENTS } = require("@events/bus");
const logger = require("@utils/logger");
const { StrategyManifest } = require("corex-strategy-engine");
const { getStrategyManifestPayload } = StrategyManifest;
const { toScopedId, fromScopedId, scopedLikePrefix } = require("@core/services/userScope");

// HELPER: Check if strategy is untouchable.
//
// The registry is authoritative for "is a runtime running or being created".
// stateManager is a UI-facing state ledger and can be stale in either
// direction (ACTIVE with no runtime, STOPPED while a runtime still runs), so it
// is only a secondary signal: the registry decides, the ledger corroborates.
const ownedRuntimes = (id) => runtimeRegistry.findOwnedByStrategy(id);

const isStrategyBusy = (id) => {
    if (ownedRuntimes(id).length > 0) return true;
    const status = stateManager.getStatus(id);
    return ["ACTIVE", "WARMING_UP", "STOPPING"].includes(status);
};

const getUserId = (req) => String(req.user?.sub || "").trim();
const scopedIdFor = (req, id) => toScopedId(getUserId(req), id);
const unscopedIdFor = (req, id) => fromScopedId(getUserId(req), id);

// Strategy ids are user-visible names. Normalise whitespace the same way the
// original create route did, then reject anything the scoped-id sanitiser
// would otherwise silently rewrite.
const normalizeStrategyName = (value) => {
    const plain = String(value || "").trim().replace(/\s+/g, "_").replace(/\.js$/, "");
    if (!plain) return "";
    return /^[A-Za-z0-9_.-]{1,64}$/.test(plain) ? plain : "";
};

const emitUserLog = (req, message, extra = {}) => {
    try {
        const userId = getUserId(req);
        if (!userId) return;
        bus.emit(
            EVENTS.SYSTEM.LOG,
            { level: "info", module: "STRATEGY_API", message: String(message || ""), ...(extra || {}) },
            { ts: Date.now(), category: "system", userId }
        );
    } catch {
        // best-effort
    }
};

// 1. LIST ALL
router.get("/", (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    db.query(
        `SELECT name, description, created_at, updated_at, schema, runtime_params, compiled_metadata
         FROM strategies
         WHERE name LIKE $1
         ORDER BY name ASC`
        ,
        [scopedLikePrefix(userId)]
    ).then(({ rows }) => {
        const strategies = rows.map((row) => {
            const id = unscopedIdFor(req, row.name);
            if (!id) return null;
            const meta = loader.getMeta(row.name);
            const liveInstance = loader.getActiveInstance(row.name);
            const schema = meta?.schema || row.schema || {};
            const schemaError = meta?.schemaError
                || row.compiled_metadata?.schemaError
                || null;
            const schemaStatus = (meta?.status === "ERROR" || schemaError)
                ? "COMPILE_ERROR"
                : (schema && typeof schema === "object" && Object.keys(schema).length ? "OK" : "NO_PARAMS");
            // FIX (Owen, Jul 2026): this used to be `liveInstance?.symbols || []` —
            // which is only ever populated while a runtime is ALREADY running.
            // For a stopped strategy (the normal case right before you launch
            // it) this was always [], so the frontend launcher had no way to
            // know which symbol(s) the strategy actually supports and fell
            // back to a hardcoded 'EURUSD' default — which is why you were
            // getting "Symbol 'EURUSD' is not supported... Available: BTC/USD"
            // on strategies that only ever declared BTC/USD. Now falls back to
            // the compiled metadata's declared symbol universe.
            const declaredSymbols = (meta?.metadata?.symbols || []).map((s) => String(s).toUpperCase());
            return {
                id,
                name: id,
                description: row.description || "",
                symbols: (liveInstance?.symbols && liveInstance.symbols.length ? liveInstance.symbols : declaredSymbols),
                schema,
                schemaStatus,
                params: liveInstance?.params || row.runtime_params || {},
                createdAt: row.created_at ? new Date(row.created_at).getTime() : null,
                lastModified: row.updated_at ? new Date(row.updated_at).getTime() : null,
                status: stateManager.getStatus(row.name)
            };
        }).filter(Boolean);
        res.json({ success: true, payload: strategies });
    }).catch((err) => {
        res.status(500).json({ success: false, error: "LIST_FAILED", message: err.message });
    });
});

// 1b. STRATEGY MANIFEST (must be before /:id route)
router.get("/manifest", (req, res) => {
    try {
        const payload = getStrategyManifestPayload();
        const etag = `"${payload.sourceFingerprint}"`;
        res.set("ETag", etag);
        res.set("Cache-Control", "private, max-age=300, must-revalidate");
        if (req.get("If-None-Match") === etag) return res.status(304).end();
        return res.json({ success: true, payload });
    } catch (err) {
        return res.status(500).json({ success: false, error: "MANIFEST_FAILED", message: err.message });
    }
});

// 1c. SCHEMA STATE (compiled on demand, persisted before responding)
// Must be before /:id for readability; Express matches /:id/schema separately
// either way.
router.get("/:id/schema", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    const idRaw = String(req.params.id || "").trim();
    const id = scopedIdFor(req, idRaw);
    if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });
    try {
        const state = await loader.getSchemaState(id);
        if (!state) return res.status(404).json({ success: false, error: "Strategy not found" });
        return res.json({ success: true, payload: state });
    } catch (err) {
        return res.status(500).json({ success: false, error: "SCHEMA_FAILED", message: err.message });
    }
});


// 1d. VALIDATE SOURCE (dry run against the authoritative compiler)
//
// Runs the same compiler pass the bootloader uses, but never writes the source
// or the metadata registry. The console uses this for its "Validate" action and
// before saving so a tab cannot persist source the engine would fail to compile.
router.post("/:id/validate", async (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    const id = scopedIdFor(req, String(req.params.id || "").trim());
    if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });

    const code = req.body && req.body.code;
    if (typeof code !== "string") {
        return res.status(400).json({ success: false, error: "INVALID_CODE" });
    }

    try {
        // Only validate source for a strategy this user actually owns. Compiling
        // executes the supplied code, so this must not become a free execution
        // surface for arbitrary ids.
        const { rows } = await db.query(
            "SELECT name FROM strategies WHERE name = $1 LIMIT 1",
            [id]
        );
        if (!rows?.[0]) return res.status(404).json({ success: false, error: "Strategy not found" });

        const result = await loader.validateSource(code, id);
        const diagnostics = [];

        if (!result.ok) {
            const loc = extractErrorLocation(result.stack ? { stack: result.stack } : result.message);
            diagnostics.push({
                severity: "error",
                code: result.error || "COMPILE_FAILED",
                message: result.message || result.error || "Strategy failed to compile.",
                ...(loc ? { line: loc.line, column: loc.column } : {})
            });
            return res.json({
                success: true,
                payload: {
                    valid: false,
                    checkedSource: "unsaved",
                    checkedAt: Date.now(),
                    diagnostics,
                    schema: {},
                    symbols: []
                }
            });
        }

        if (result.schemaError) {
            diagnostics.push({
                severity: "warning",
                code: "SCHEMA_ERROR",
                message: `defineSchema() failed: ${result.schemaError}`
            });
        }

        return res.json({
            success: true,
            payload: {
                valid: true,
                checkedSource: "unsaved",
                checkedAt: Date.now(),
                diagnostics,
                schema: result.schema || {},
                symbols: result.symbols || [],
                metadata: result.metadata || {}
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: "VALIDATE_FAILED", message: err.message });
    }
});


// 1e. STRATEGY DOCUMENTATION
// Markdown is stored with the strategy-engine package and served by the API.
// Keep this explicit allowlist: clients can request a known document slug, never
// an arbitrary filesystem path.
const STRATEGY_DOCS_DIR = path.resolve(__dirname, "../../packages/corex-strategy-engine/docs");
const STRATEGY_DOCS = Object.freeze([
    { slug: "authoring-guide", title: "Strategy Authoring Guide", file: "AUTHORING_GUIDE.md", summary: "Detailed guide to the CoreX JavaScript strategy contract." },
    { slug: "plots", title: "Strategy Plots", file: "PLOTS.md", summary: "How to publish numeric series and event markers to the Analysis workspace." },
    { slug: "package-overview", title: "Package Overview", file: "../README.md", summary: "Package status, runtime pipeline and design constraints." },
    { slug: "template", title: "Canonical Strategy Template", file: "../src/strategyTemplate.txt", summary: "The exact starter source used when creating a strategy." },
    { slug: "api", title: "Package API", file: "API.md", summary: "Public package exports and API reference." },
    { slug: "architecture", title: "Architecture and Boundaries", file: "ARCHITECTURE.md", summary: "Runtime pipeline and package/application responsibilities." },
    { slug: "indicators", title: "Indicator Catalogue", file: "INDICATORS.md", summary: "Registered indicator families, readiness and parity status." },
    { slug: "known-issues", title: "Known Issues", file: "KNOWN_ISSUES.md", summary: "Documented limitations and outstanding correctness work." }
]);

router.get("/docs", (_req, res) => {
    res.set("Cache-Control", "private, max-age=300");
    return res.json({ success: true, payload: STRATEGY_DOCS.map(({ slug, title, summary }) => ({ slug, title, summary })) });
});

router.get("/docs/:slug", async (req, res) => {
    const doc = STRATEGY_DOCS.find((entry) => entry.slug === String(req.params.slug || ""));
    if (!doc) return res.status(404).json({ success: false, error: "DOC_NOT_FOUND" });
    try {
        const filePath = path.join(STRATEGY_DOCS_DIR, doc.file);
        const content = await fs.promises.readFile(filePath, "utf8");
        const revision = crypto.createHash("sha256").update(content).digest("hex");
        res.set("Cache-Control", "private, max-age=300");
        res.set("ETag", `W/"${revision}"`);
        return res.json({
            success: true,
            payload: {
                slug: doc.slug,
                title: doc.title,
                summary: doc.summary,
                content,
                revision
            }
        });
    } catch (err) {
        logger.error?.(`Strategy documentation unavailable: ${doc.file}`, err);
        return res.status(500).json({ success: false, error: "DOC_READ_FAILED" });
    }
});

// 2. READ CODE (For the Editor)
//
// `updatedAt` and `scriptHash` are additive read fields used by the console for
// optimistic concurrency: the editor sends the row's `updatedAt` back when it
// saves so a stale tab cannot silently overwrite a newer server version.
const readStrategyPayload = async (req, res) => {
    const idRaw = String(req.params.id || "").trim();
    const id = scopedIdFor(req, idRaw);
    if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });
    try {
        const { rows } = await db.query(
            `SELECT name, description, script_body, script_hash, schema, runtime_params, created_at, updated_at
             FROM strategies
             WHERE name = $1
             LIMIT 1`,
            [id]
        );
        if (!rows[0]) return res.status(404).json({ success: false, error: "Strategy not found" });
        return res.json({
            success: true,
            payload: {
                id: idRaw,
                code: rows[0].script_body || "",
                description: rows[0].description || "",
                schema: rows[0].schema || {},
                params: rows[0].runtime_params || {},
                scriptHash: rows[0].script_hash || null,
                createdAt: rows[0].created_at ? new Date(rows[0].created_at).getTime() : null,
                updatedAt: rows[0].updated_at ? new Date(rows[0].updated_at).getTime() : null
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: "READ_FAILED", message: err.message });
    }
};

router.get("/:id", readStrategyPayload);

// Backward compatibility: /strategies/:id/code
router.get("/:id/code", readStrategyPayload);



// 2. CREATE NEW (The Template Injector)
const handleCreate = async (req, res) => {
    const { name } = req.body;
    const plainId = normalizeStrategyName(name);
    const id = plainId ? scopedIdFor(req, plainId) : "";
    if (!id) {
        return res.status(400).json({
            success: false,
            error: "INVALID_NAME",
            message: "Use 1–64 letters, numbers, dots, underscores or hyphens."
        });
    }
    const templatePath = path.resolve(__dirname, "../../packages/corex-strategy-engine/src/strategyTemplate.txt");
    let template;
    try {
        template = await fs.promises.readFile(templatePath, "utf8");
    } catch {
        return res.status(500).json({
            success: false,
            error: "STRATEGY_TEMPLATE_UNAVAILABLE",
            message: "The package-owned strategy template could not be loaded."
        });
    }
    const hydrated = template.replace(/\$\{name\}/g, plainId);
    const hash = crypto.createHash("sha256").update(hydrated).digest("hex");

    try {
        const result = await db.query(
            `INSERT INTO strategies (name, script_body, script_hash, user_id, updated_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (name) DO NOTHING`,
            [id, hydrated, hash, getUserId(req)]
        );
        if (result.rowCount === 0) {
            return res.status(400).json({ success: false, error: "Strategy already exists" });
        }
        await loader.reload(id);
        emitUserLog(req, `Strategy created: ${plainId}`);
        return res.json({ success: true, payload: { id: plainId } });
    } catch (err) {
        return res.status(500).json({ success: false, error: "CREATE_FAILED", message: err.message });
    }
};

// PHASE 2: Consolidate duplicate routes — use standard REST pattern
router.post("/", handleCreate);

// 2b. DUPLICATE (copy source into a new independent strategy identity)
// Only the definition is copied. Runtime instances, executions, parameters and
// trading history belong to the source identity and are never duplicated.
router.post("/:id/duplicate", async (req, res) => {
    const sourceId = scopedIdFor(req, String(req.params.id || "").trim());
    if (!sourceId) return res.status(400).json({ success: false, error: "INVALID_ID" });

    const plainName = normalizeStrategyName(req.body && req.body.name);
    if (!plainName) {
        return res.status(400).json({
            success: false,
            error: "INVALID_NAME",
            message: "Use 1–64 letters, numbers, dots, underscores or hyphens."
        });
    }
    const newId = scopedIdFor(req, plainName);
    if (newId === sourceId) {
        return res.status(400).json({ success: false, error: "INVALID_NAME", message: "The copy needs a different name." });
    }

    try {
        const { rows } = await db.query(
            "SELECT script_body, description FROM strategies WHERE name = $1 LIMIT 1",
            [sourceId]
        );
        if (!rows?.[0]) return res.status(404).json({ success: false, error: "Strategy not found" });

        const code = rows[0].script_body || "";
        const hash = crypto.createHash("sha256").update(code).digest("hex");
        const description = rows[0].description ? `${rows[0].description} (copy)` : "";
        const result = await db.query(
            `INSERT INTO strategies (name, script_body, script_hash, description, user_id, updated_at)
             VALUES ($1, $2, $3, $4, $5, NOW())
             ON CONFLICT (name) DO NOTHING`,
            [newId, code, hash, description, getUserId(req)]
        );
        if (result.rowCount === 0) {
            return res.status(409).json({
                success: false,
                error: "STRATEGY_ALREADY_EXISTS",
                message: `A strategy named "${plainName}" already exists.`
            });
        }

        await loader.reload(newId);
        emitUserLog(req, `Strategy duplicated: ${req.params.id} -> ${plainName}`);
        return res.json({ success: true, payload: { id: plainName, name: plainName } });
    } catch (err) {
        return res.status(500).json({ success: false, error: "DUPLICATE_FAILED", message: err.message });
    }
});


// 3. RENAME
router.patch("/:id/rename", (req, res) => {
    const { id: rawId } = req.params;
    const id = scopedIdFor(req, rawId);
    const newIdPlain = normalizeStrategyName(req.body && req.body.newName);
    const newId = newIdPlain ? scopedIdFor(req, newIdPlain) : "";

    if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });
    if (!newId) {
        return res.status(400).json({
            success: false,
            error: "INVALID_NAME",
            message: "Use 1–64 letters, numbers, dots, underscores or hyphens."
        });
    }
    if (newId === id) {
        return res.status(400).json({ success: false, error: "INVALID_NAME", message: "The new name matches the current name." });
    }

    if (isStrategyBusy(id)) {
        return res.status(403).json({ success: false, error: "Cannot rename a running strategy" });
    }

    db.query(
        "UPDATE strategies SET name = $2, updated_at = NOW() WHERE name = $1 RETURNING date_trunc('milliseconds', updated_at) AS updated_at",
        [id, newId]
    ).then(async ({ rowCount, rows }) => {
        if (rowCount === 0) return res.status(404).json({ success: false, error: "Strategy not found" });
        loader.invalidate(id);
        await loader.reload(newId);
        emitUserLog(req, `Strategy renamed: ${rawId} -> ${newIdPlain}`);
        res.json({
            success: true,
            message: "Strategy renamed successfully",
            payload: {
                id: newIdPlain,
                name: newIdPlain,
                updatedAt: rows?.[0]?.updated_at ? new Date(rows[0].updated_at).getTime() : null
            }
        });
    }).catch((err) => {
        if (err && err.code === "23505") {
            return res.status(409).json({
                success: false,
                error: "STRATEGY_ALREADY_EXISTS",
                message: `A strategy named "${newIdPlain}" already exists.`
            });
        }
        res.status(500).json({ success: false, error: "RENAME_FAILED", message: err.message });
    });
});

// 3b. METADATA (description only; the name has its own rename contract)
router.patch("/:id/metadata", async (req, res) => {
    const id = scopedIdFor(req, String(req.params.id || "").trim());
    if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });

    const description = req.body && req.body.description;
    if (description !== undefined && description !== null && typeof description !== "string") {
        return res.status(400).json({ success: false, error: "INVALID_DESCRIPTION" });
    }
    if (typeof description === "string" && description.length > 2000) {
        return res.status(400).json({ success: false, error: "DESCRIPTION_TOO_LONG", message: "Keep the description under 2000 characters." });
    }

    try {
        const { rowCount, rows } = await db.query(
            `UPDATE strategies
             SET description = $2, updated_at = NOW()
             WHERE name = $1
             RETURNING description, date_trunc('milliseconds', updated_at) AS updated_at`,
            [id, typeof description === "string" ? description : ""]
        );
        if (rowCount === 0) return res.status(404).json({ success: false, error: "Strategy not found" });
        emitUserLog(req, `Strategy metadata updated: ${req.params.id}`);
        return res.json({
            success: true,
            payload: {
                id: String(req.params.id || "").trim(),
                description: rows?.[0]?.description || "",
                updatedAt: rows?.[0]?.updated_at ? new Date(rows[0].updated_at).getTime() : null
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: "METADATA_UPDATE_FAILED", message: err.message });
    }
});

// Extract a { line, column } location from a thrown compile error.
// V8 embeds the offending position in the stack as `file:LINE:COL` (or
// `file:LINE` for bare syntax errors). We only trust positions that point
// inside the strategy source (`db://strategies/...`) so that security /
// validation errors from engine internals don't yield a spurious marker.
function extractErrorLocation(err) {
    const stack = err && err.stack ? String(err.stack) : "";
    const lines = stack.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
        if (!line.includes("db://strategies")) continue;
        const m = line.match(/:(\d+):(\d+)\s*$/) || line.match(/:(\d+)\s*$/);
        if (m) {
            const ln = parseInt(m[1], 10);
            if (Number.isFinite(ln) && ln > 0) {
                return { line: ln, column: m[2] ? parseInt(m[2], 10) : 1 };
            }
        }
    }
    return null;
}

// 4. UPDATE (Save with Hot-Reload)
//
// The source is validated against the authoritative compiler *before* it is
// persisted, so a save can never leave an uncompilable script_body in the DB.
// An optional `baseUpdatedAt` enables optimistic concurrency for the console:
// if another writer has changed the row since the editor loaded it, the save is
// rejected with 409 STALE_STRATEGY instead of silently overwriting newer work.
router.put("/:id", async (req, res) => {
    const id = scopedIdFor(req, req.params.id);
    if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });
    const { code, baseUpdatedAt } = req.body || {};
    if (!code || typeof code !== "string") {
        return res.status(400).json({ success: false, error: "INVALID_CODE" });
    }

    const hasBase = Number.isFinite(Number(baseUpdatedAt));
    const guard = hasBase ? Number(baseUpdatedAt) : null;

    try {
        const validation = await loader.validateSource(code, id);
        if (!validation.ok) {
            const loc = extractErrorLocation(validation.stack ? { stack: validation.stack } : validation.message);
            return res.status(422).json({
                success: false,
                error: "VALIDATION_FAILED",
                message: validation.message || "Strategy failed to compile and was not saved.",
                diagnostics: [{
                    severity: "error",
                    code: validation.error || "COMPILE_FAILED",
                    message: validation.message || "Strategy failed to compile.",
                    ...(loc ? { line: loc.line, column: loc.column } : {})
                }]
            });
        }

        const hash = crypto.createHash("sha256").update(code).digest("hex");
        let result;
        if (guard !== null) {
            result = await db.query(
                `UPDATE strategies
                 SET script_body = $2, script_hash = $3, updated_at = NOW()
                 WHERE name = $1
                   AND date_trunc('milliseconds', updated_at) <= to_timestamp($4 / 1000.0)
                 RETURNING date_trunc('milliseconds', updated_at) AS updated_at`,
                [id, code, hash, guard]
            );
        } else {
            result = await db.query(
                `UPDATE strategies
                 SET script_body = $2, script_hash = $3, updated_at = NOW()
                 WHERE name = $1
                 RETURNING date_trunc('milliseconds', updated_at) AS updated_at`,
                [id, code, hash]
            );
        }

        if (result.rowCount === 0) {
            if (guard !== null) {
                const existing = await db.query(
                    `SELECT date_trunc('milliseconds', updated_at) AS updated_at FROM strategies WHERE name = $1 LIMIT 1`,
                    [id]
                );
                if (existing.rows?.[0]) {
                    return res.status(409).json({
                        success: false,
                        error: "STALE_STRATEGY",
                        message: "This strategy was updated by someone else. Reload before saving to avoid overwriting newer work.",
                        details: {
                            updatedAt: existing.rows[0].updated_at
                                ? new Date(existing.rows[0].updated_at).getTime()
                                : null
                        }
                    });
                }
            }
            return res.status(404).json({ success: false, error: "Not found" });
        }

        await loader.reload(id);
        emitUserLog(req, `Strategy deployed: ${req.params.id}`);
        const { rows } = await db.query(
            "SELECT name, description, script_body, schema, runtime_params, date_trunc('milliseconds', updated_at) AS updated_at FROM strategies WHERE name = $1",
            [id]
        );
        res.json({
            success: true,
            message: `Saved and recompiled ${req.params.id}. Restart running instances to execute the new source.`,
            payload: {
                id: req.params.id,
                code: rows[0]?.script_body || "",
                description: rows[0]?.description || "",
                schema: rows[0]?.schema || {},
                params: rows[0]?.runtime_params || {},
                updatedAt: rows[0]?.updated_at ? new Date(rows[0].updated_at).getTime() : null
            }
        });
    } catch (err) {
        const loc = extractErrorLocation(err);
        res.status(500).json({
            success: false,
            error: err.message,
            ...(loc ? { details: loc } : {})
        });
    }
});

// 5. DELETE
router.delete("/:id", async (req, res) => {
    const id = scopedIdFor(req, req.params.id);
    const userId = getUserId(req);

    // Ownership gate: a strategy may only be deleted when no runtime of this
    // (user-scoped) identity is registered or reserved. The registry entry's
    // strategyName is the scoped id, so this cannot block another user's delete.
    const ownsAnyRuntime = () => ownedRuntimes(id).filter(
        (runtime) => runtime.userId === userId || runtime.userId === "system"
    );

    // A start owns nothing until it reserves its runtime identity (it loads and
    // compiles the strategy first), so an in-flight start is invisible to the
    // registry. Deleting under it would commit while that start is mid-boot and
    // let the runtime come up against a strategy row that no longer exists.
    const startInFlight = typeof loader.isStartInFlight === "function" && loader.isStartInFlight(id);

    if (ownsAnyRuntime().length > 0 || isStrategyBusy(id) || startInFlight) {
        return res.status(403).json({ success: false, error: "Cannot delete while strategy is active" });
    }

    // Exclusive deletion claim: from here until the claim is released, no
    // runtime can be created for this strategy, so the DELETE cannot race a
    // creation. The claim is always released (success, failure or 404).
    let claimToken;
    try {
        claimToken = runtimeRegistry.claimStrategyDeletion({ strategyName: id, userId });
    } catch (err) {
        if (err.code === "STRATEGY_DELETE_IN_PROGRESS") {
            return res.status(409).json({
                success: false,
                error: "DELETE_IN_PROGRESS",
                message: `Strategy ${req.params.id} is already being deleted`
            });
        }
        if (err.code === "STRATEGY_OWNED_BY_RUNTIME") {
            return res.status(403).json({ success: false, error: "Cannot delete while strategy is active" });
        }
        return res.status(500).json({ success: false, error: "DELETE_FAILED", message: err.message });
    }

    try {
        // The strategy row and its desired-state rows are one commit: deleting
        // the strategy while leaving strategy_runtimes ACTIVE would make a later
        // re-registration of the same name start by itself on the next boot.
        // strategy_runtimes has no FK, so nothing else would remove those rows.
        // Nothing may be committed unless the strategy row was actually deleted:
        // a missing strategy throws, which rolls the whole transaction back.
        const NOT_FOUND = Symbol("strategy_not_found");
        let result;
        try {
            result = await db.withTransaction(async (client) => {
                const { rowCount } = await client.query(
                    "DELETE FROM strategies WHERE name = $1",
                    [id]
                );

                if (rowCount === 0) throw NOT_FOUND;

                // A strategy that never had a runtime row deletes zero rows here.
                const runtimes = await client.query(
                    "DELETE FROM strategy_runtimes WHERE strategy_name = $1",
                    [id]
                );
                return { runtimesDeleted: runtimes.rowCount || 0 };
            });
        } catch (err) {
            if (err === NOT_FOUND) {
                return res.status(404).json({ success: false, error: "Strategy not found" });
            }
            throw err;
        }

        loader.invalidate(id);
        emitUserLog(
            req,
            `Strategy deleted: ${req.params.id}` +
            (result.runtimesDeleted
                ? ` (${result.runtimesDeleted} runtime record(s) removed)`
                : "")
        );
        res.json({ success: true, message: "Purged." });
    } catch (err) {
        res.status(500).json({ success: false, error: "DELETE_FAILED", message: err.message });
    } finally {
        // Released on success, on DB failure and on 404, so a failed delete
        // never blocks a later attempt (or a later start).
        runtimeRegistry.releaseStrategyDeletion(claimToken);
    }
});

module.exports = router;
