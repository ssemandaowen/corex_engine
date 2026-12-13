"use strict";

jest.mock("@core/services/postgres", () => ({
    query: jest.fn(),
    hasDbConfig: () => true
}));
jest.mock("@core/core/loader/StrategyLoader", () => ({
    validateSource: jest.fn(),
    reload: jest.fn(),
    invalidate: jest.fn(),
    getMeta: jest.fn(() => null),
    getActiveInstance: jest.fn(() => null),
    getSchemaState: jest.fn(),
    isStartInFlight: jest.fn(() => false)
}));
jest.mock("@core/core/runtime/RuntimeRegistry", () => ({
    findOwnedByStrategy: jest.fn(() => []),
    claimStrategyDeletion: jest.fn(),
    releaseStrategyDeletion: jest.fn()
}));
jest.mock("@utils/stateController", () => ({
    getStatus: jest.fn(() => "STOPPED")
}));

const db = require("@core/services/postgres");
const loader = require("@core/core/loader/StrategyLoader");
const router = require("@core/routes/strategyController");
const { StrategyManifest } = require("corex-strategy-engine");

function findHandler(path, method) {
    const layer = router.stack.find(
        (entry) => entry.route && entry.route.path === path && entry.route.methods[method]
    );
    if (!layer) throw new Error(`Route not found: ${method.toUpperCase()} ${path}`);
    return layer.route.stack[0].handle;
}

function makeRes() {
    let resolve;
    const done = new Promise((r) => { resolve = r; });
    const res = {
        statusCode: 200,
        body: null,
        headers: {},
        set(name, value) { this.headers[name] = value; return this; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; resolve(this); return this; },
        end() { resolve(this); return this; }
    };
    return { res, done };
}

function req({ id = "Alpha", body = {}, sub = "u1", headers = {} } = {}) {
    return {
        params: { id }, body, user: { sub }, headers,
        get(name) { return headers[String(name).toLowerCase()] || headers[name]; }
    };
}

beforeEach(() => {
    db.query.mockReset();
    loader.validateSource.mockReset();
    loader.reload.mockReset();
    loader.invalidate.mockReset();
});

describe("GET /api/strategies/manifest", () => {
    test("serves the generated contract with a fingerprint ETag and private cache policy", async () => {
        const expected = StrategyManifest.getStrategyManifestPayload();
        const { res, done } = makeRes();
        await findHandler("/manifest", "get")(req(), res);
        await done;

        expect(res.statusCode).toBe(200);
        expect(res.headers.ETag).toBe("\"" + expected.sourceFingerprint + "\"");
        expect(res.headers["Cache-Control"]).toBe("private, max-age=300, must-revalidate");
        expect(res.body).toEqual({ success: true, payload: expected });
    });

    test("returns 304 when the contract fingerprint is unchanged", async () => {
        const expected = StrategyManifest.getStrategyManifestPayload();
        const { res, done } = makeRes();
        await findHandler("/manifest", "get")(req({ headers: { "if-none-match": "\"" + expected.sourceFingerprint + "\"" } }), res);
        await done;

        expect(res.statusCode).toBe(304);
        expect(res.body).toBeNull();
    });
});

describe("GET /api/strategies/docs", () => {
    test("lists the server-managed plots guide", async () => {
        const { res, done } = makeRes();
        await findHandler("/docs", "get")({}, res);
        await done;

        expect(res.body.payload).toEqual(expect.arrayContaining([
            expect.objectContaining({ slug: "plots", title: "Strategy Plots" })
        ]));
    });

    test("serves the plots guide from the strategy-engine package", async () => {
        const { res, done } = makeRes();
        await findHandler("/docs/:slug", "get")({ params: { slug: "plots" } }, res);
        await done;

        expect(res.statusCode).toBe(200);
        expect(res.body.payload.content).toContain("Strategy Plots and Chart Telemetry");
        expect(res.body.payload.content).toContain("ctx.plot");
        expect(res.body.payload.content).toContain("STRATEGY_PLOT_UPDATE");
    });
});

describe("GET /api/strategies/:id ownership", () => {
    test("scopes the requested strategy to the authenticated user before reading source", async () => {
        db.query.mockResolvedValue({ rows: [] });

        const { res, done } = makeRes();
        await findHandler("/:id", "get")(req({ id: "Alpha", sub: "user-b" }), res);
        await done;

        expect(res.statusCode).toBe(404);
        expect(db.query).toHaveBeenCalledWith(
            expect.stringContaining("WHERE name = $1"),
            ["user-b::Alpha"]
        );
    });
});

describe("POST /api/strategies/:id/validate", () => {
    const handler = () => findHandler("/:id/validate", "post");

    test("returns a valid result from the authoritative compiler without persisting", async () => {
        db.query.mockResolvedValue({ rows: [{ name: "u1::Alpha" }] });
        loader.validateSource.mockResolvedValue({
            ok: true,
            schema: { quantity: { type: "number", default: 1 } },
            symbols: ["BTC/USD"],
            metadata: { className: "Alpha", timeframe: "1m" }
        });

        const { res, done } = makeRes();
        await handler()(req({ body: { code: "module.exports = class {}" } }), res);
        await done;

        expect(res.statusCode).toBe(200);
        expect(res.body.payload.valid).toBe(true);
        expect(res.body.payload.diagnostics).toEqual([]);
        expect(res.body.payload.symbols).toEqual(["BTC/USD"]);
        expect(res.body.payload.checkedSource).toBe("unsaved");
        expect(loader.validateSource).toHaveBeenCalledWith("module.exports = class {}", "u1::Alpha");
        expect(loader.reload).not.toHaveBeenCalled();
    });

    test("returns real compiler diagnostics with a source location", async () => {
        db.query.mockResolvedValue({ rows: [{ name: "u1::Alpha" }] });
        loader.validateSource.mockResolvedValue({
            ok: false,
            error: "COMPILE_FAILED",
            message: "Unexpected token '}'",
            stack: "db://strategies/u1::Alpha.js:3:7\n    at ..."
        });

        const { res, done } = makeRes();
        await handler()(req({ body: { code: "broken" } }), res);
        await done;

        expect(res.statusCode).toBe(200);
        expect(res.body.payload.valid).toBe(false);
        expect(res.body.payload.diagnostics).toHaveLength(1);
        expect(res.body.payload.diagnostics[0]).toMatchObject({
            severity: "error",
            line: 3,
            column: 7
        });
    });

    test("refuses to validate a strategy the user does not own", async () => {
        db.query.mockResolvedValue({ rows: [] });

        const { res, done } = makeRes();
        await handler()(req({ body: { code: "x" } }), res);
        await done;

        expect(res.statusCode).toBe(404);
        expect(loader.validateSource).not.toHaveBeenCalled();
    });
});

describe("PUT /api/strategies/:id", () => {
    const handler = () => findHandler("/:id", "put");

    test("does not persist invalid source", async () => {
        loader.validateSource.mockResolvedValue({
            ok: false,
            error: "COMPILE_FAILED",
            message: "boom",
            stack: "db://strategies/u1::Alpha.js:9:2"
        });

        const { res, done } = makeRes();
        await handler()(req({ body: { code: "invalid" } }), res);
        await done;

        expect(res.statusCode).toBe(422);
        expect(res.body.error).toBe("VALIDATION_FAILED");
        expect(res.body.diagnostics[0]).toMatchObject({ line: 9, column: 2 });
        expect(db.query).not.toHaveBeenCalled();
    });

    test("rejects a stale save instead of overwriting newer work", async () => {
        loader.validateSource.mockResolvedValue({ ok: true, schema: {}, symbols: [] });
        db.query
            .mockResolvedValueOnce({ rowCount: 0, rows: [] })
            .mockResolvedValueOnce({ rows: [{ updated_at: new Date("2026-02-01T00:00:00Z") }] });

        const { res, done } = makeRes();
        await handler()(req({ body: { code: "module.exports = class {}", baseUpdatedAt: 1_700_000_000_000 } }), res);
        await done;

        expect(res.statusCode).toBe(409);
        expect(res.body.error).toBe("STALE_STRATEGY");
        expect(loader.reload).not.toHaveBeenCalled();
    });

    test("saves and reloads a valid, fresh version", async () => {
        loader.validateSource.mockResolvedValue({ ok: true, schema: {}, symbols: [] });
        loader.reload.mockResolvedValue({});
        db.query
            .mockResolvedValueOnce({ rowCount: 1, rows: [{ updated_at: new Date("2026-02-02T00:00:00Z") }] })
            .mockResolvedValueOnce({
                rows: [{
                    script_body: "module.exports = class {}",
                    description: "",
                    schema: {},
                    runtime_params: {},
                    updated_at: new Date("2026-02-02T00:00:00Z")
                }]
            });

        const { res, done } = makeRes();
        await handler()(req({ body: { code: "module.exports = class {}", baseUpdatedAt: 1_700_000_000_000 } }), res);
        await done;

        expect(res.statusCode).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.updatedAt).toBe(Date.parse("2026-02-02T00:00:00Z"));
        expect(loader.reload).toHaveBeenCalledWith("u1::Alpha");
    });
});

describe("POST /api/strategies/:id/duplicate", () => {
    const handler = () => findHandler("/:id/duplicate", "post");

    test("copies source into a new identity and reloads it", async () => {
        db.query
            .mockResolvedValueOnce({ rows: [{ script_body: "module.exports = class {}", description: "" }] })
            .mockResolvedValueOnce({ rowCount: 1 });
        loader.reload.mockResolvedValue({});

        const { res, done } = makeRes();
        await handler()(req({ body: { name: "AlphaCopy" } }), res);
        await done;

        expect(res.statusCode).toBe(200);
        expect(res.body.payload).toEqual({ id: "AlphaCopy", name: "AlphaCopy" });
        expect(loader.reload).toHaveBeenCalledWith("u1::AlphaCopy");
    });

    test("reports a duplicate name without claiming success", async () => {
        db.query
            .mockResolvedValueOnce({ rows: [{ script_body: "x", description: "" }] })
            .mockResolvedValueOnce({ rowCount: 0 });

        const { res, done } = makeRes();
        await handler()(req({ body: { name: "Taken" } }), res);
        await done;

        expect(res.statusCode).toBe(409);
        expect(res.body.error).toBe("STRATEGY_ALREADY_EXISTS");
        expect(loader.reload).not.toHaveBeenCalled();
    });
});

describe("PATCH /api/strategies/:id/metadata", () => {
    const handler = () => findHandler("/:id/metadata", "patch");

    test("updates the description and returns the new revision", async () => {
        db.query.mockResolvedValue({
            rowCount: 1,
            rows: [{ description: "Trend follower", updated_at: new Date("2026-03-01T00:00:00Z") }]
        });

        const { res, done } = makeRes();
        await handler()(req({ body: { description: "Trend follower" } }), res);
        await done;

        expect(res.statusCode).toBe(200);
        expect(res.body.payload.description).toBe("Trend follower");
        expect(res.body.payload.updatedAt).toBe(Date.parse("2026-03-01T00:00:00Z"));
    });
});
