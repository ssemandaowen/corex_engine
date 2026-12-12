"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { LegacyDatasetAdapter } = require("../engine/adapters/backtest/LegacyDatasetAdapter");

const CSV = [
    "time,open,high,low,close,volume",
    "1000,100,102,99,101,10",
    "2000,101,104,100,103,12"
].join("\n") + "\n";

function digest(buffer) {
    return crypto.createHash("sha256").update(buffer).digest("hex");
}

describe("LegacyDatasetAdapter", () => {
    let tempRoot;
    let uploadsRoot;

    beforeEach(async () => {
        tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "corex-bt-dataset-"));
        uploadsRoot = path.join(tempRoot, "uploads");
        await fs.promises.mkdir(uploadsRoot, { recursive: true });
    });

    afterEach(async () => {
        await fs.promises.rm(tempRoot, { recursive: true, force: true });
    });

    test("resolves a user-scoped dataset, verifies its digest and streams normalized bars", async () => {
        const bytes = Buffer.from(CSV);
        const filePath = path.join(uploadsRoot, "dataset.csv");
        await fs.promises.writeFile(filePath, bytes);
        const expectedDigest = digest(bytes);
        const getUploadForUser = jest.fn(async (userId, datasetId) => {
            expect(userId).toBe("user-1");
            expect(datasetId).toBe("upload-1");
            return {
                id: "upload-1",
                userId: "user-1",
                digest: expectedDigest,
                symbol: "EURUSD",
                symbolPath: filePath,
                source: "manual",
                barsCount: 2
            };
        });
        const adapter = new LegacyDatasetAdapter({ getUploadForUser, uploadsRoot, batchSize: 1 });

        const opened = await adapter.open({
            userId: "user-1",
            datasetId: "upload-1",
            digest: expectedDigest
        });
        const chunks = [];
        for await (const chunk of opened.barSource.chunks()) chunks.push(chunk);

        expect(getUploadForUser).toHaveBeenCalledWith("user-1", "upload-1");
        expect(opened).toMatchObject({ kind: "dataset", id: "upload-1", digest: expectedDigest, symbol: "EURUSD" });
        expect(chunks).toHaveLength(2);
        expect(Array.from(chunks[0].close)).toEqual([101]);
        expect(Array.from(chunks[1].close)).toEqual([103]);
    });

    test("streams gzip uploads using the stored file and verifies the compressed-byte digest", async () => {
        const bytes = zlib.gzipSync(Buffer.from(CSV));
        const filePath = path.join(uploadsRoot, "dataset.csv.gz");
        await fs.promises.writeFile(filePath, bytes);
        const expectedDigest = digest(bytes);
        const adapter = new LegacyDatasetAdapter({
            getUploadForUser: async () => ({ id: "upload-gz", digest: expectedDigest, symbolPath: filePath }),
            uploadsRoot
        });

        const opened = await adapter.open({ userId: "user-1", datasetId: "upload-gz", digest: expectedDigest });
        const closes = [];
        for await (const chunk of opened.barSource.chunks()) closes.push(...chunk.close);

        expect(closes).toEqual([101, 103]);
    });

    test("normalizes legacy CSV headers before BarSource consumes them", async () => {
        const legacyCsv = [
            "Date,Open,High,Low,Close,Volume",
            "2024-01-01T00:00:00Z,100,102,99,101,10",
            "2024-01-02T00:00:00Z,101,104,100,103,12"
        ].join("\n") + "\n";
        const bytes = Buffer.from(legacyCsv);
        const filePath = path.join(uploadsRoot, "legacy-header.csv");
        await fs.promises.writeFile(filePath, bytes);
        const expectedDigest = digest(bytes);
        const adapter = new LegacyDatasetAdapter({
            getUploadForUser: async () => ({ id: "upload-legacy", digest: expectedDigest, symbolPath: filePath }),
            uploadsRoot,
            batchSize: 1
        });

        const opened = await adapter.open({ userId: "user-1", datasetId: "upload-legacy", digest: expectedDigest });
        const closes = [];
        for await (const chunk of opened.barSource.chunks()) closes.push(...chunk.close);

        expect(closes).toEqual([101, 103]);
    });

    test("rejects digest mismatch and paths outside the managed uploads root", async () => {
        const bytes = Buffer.from(CSV);
        const outsidePath = path.join(tempRoot, "outside.csv");
        await fs.promises.writeFile(outsidePath, bytes);
        const expectedDigest = digest(bytes);
        const adapter = new LegacyDatasetAdapter({
            getUploadForUser: async () => ({ id: "upload-escape", digest: expectedDigest, symbolPath: outsidePath }),
            uploadsRoot
        });

        await expect(adapter.open({
            userId: "user-1",
            datasetId: "upload-escape",
            digest: expectedDigest
        })).rejects.toMatchObject({ code: "DATASET_PATH_INVALID" });

        await expect(adapter.open({
            userId: "user-1",
            datasetId: "upload-escape",
            digest: "0".repeat(64)
        })).rejects.toMatchObject({ code: "DATASET_DIGEST_MISMATCH" });
    });

    test("does not resolve a dataset without both user and dataset identity", async () => {
        const getUploadForUser = jest.fn();
        const adapter = new LegacyDatasetAdapter({ getUploadForUser, uploadsRoot });

        await expect(adapter.open({ datasetId: "upload-1", digest: "a".repeat(64) }))
            .rejects.toMatchObject({ code: "DATASET_IDENTITY_REQUIRED" });
        expect(getUploadForUser).not.toHaveBeenCalled();
    });
});
