"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { PassThrough, pipeline } = require("node:stream");
const { createGunzip } = require("node:zlib");
const { BarSource } = require("../../../packages/corex-backtest/src/data/BarSource");
const { createHeaderNormalizingStream } = require("./contractNormalization");

function datasetError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

function isInside(root, target) {
    const relative = path.relative(root, target);
    return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

async function sha256File(filePath) {
    const hash = crypto.createHash("sha256");
    await new Promise((resolve, reject) => {
        const stream = fs.createReadStream(filePath);
        stream.on("data", (chunk) => hash.update(chunk));
        stream.on("error", reject);
        stream.on("end", resolve);
    });
    return hash.digest("hex");
}

class LegacyDatasetAdapter {
    constructor({ getUploadForUser, uploadsRoot, maxBytes = 50 * 1024 * 1024, batchSize = 2048 } = {}) {
        if (typeof getUploadForUser !== "function") {
            throw new TypeError("getUploadForUser(userId, datasetId) is required");
        }
        if (!uploadsRoot) throw new TypeError("uploadsRoot is required");
        if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new TypeError("maxBytes must be a positive integer");
        if (!Number.isInteger(batchSize) || batchSize < 1) throw new TypeError("batchSize must be a positive integer");
        this.getUploadForUser = getUploadForUser;
        this.uploadsRoot = path.resolve(uploadsRoot);
        this.maxBytes = maxBytes;
        this.batchSize = batchSize;
    }

    async open({ userId, datasetId, digest, signal } = {}) {
        const uid = String(userId || "").trim();
        const id = String(datasetId || "").trim();
        const expectedDigest = String(digest || "").trim().toLowerCase();
        if (!uid || !id) throw datasetError("DATASET_IDENTITY_REQUIRED", "userId and datasetId are required");
        if (!/^[a-f0-9]{64}$/.test(expectedDigest)) {
            throw datasetError("DATASET_DIGEST_REQUIRED", "A SHA-256 dataset digest is required");
        }

        const record = await this.getUploadForUser(uid, id);
        if (!record) throw datasetError("DATASET_NOT_FOUND", "Dataset was not found for this user");
        const storedDigest = String(record.digest || "").trim().toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(storedDigest) || storedDigest !== expectedDigest) {
            throw datasetError("DATASET_DIGEST_MISMATCH", "Dataset digest does not match the user-scoped upload record");
        }

        const recordedPath = record.symbolPath || record.symbol_path || record.dedupPath || record.dedup_path;
        if (!recordedPath) throw datasetError("DATASET_PATH_MISSING", "Dataset upload record has no stored file path");

        let rootReal;
        let fileReal;
        try {
            [rootReal, fileReal] = await Promise.all([
                fs.promises.realpath(this.uploadsRoot),
                fs.promises.realpath(path.resolve(recordedPath))
            ]);
        } catch (cause) {
            throw datasetError("DATASET_FILE_UNAVAILABLE", `Dataset file is unavailable: ${cause.message}`);
        }
        if (!isInside(rootReal, fileReal)) {
            throw datasetError("DATASET_PATH_INVALID", "Stored dataset path resolves outside the uploads directory");
        }

        const stat = await fs.promises.stat(fileReal);
        if (!stat.isFile()) throw datasetError("DATASET_FILE_INVALID", "Dataset path is not a regular file");
        if (stat.size > this.maxBytes) {
            throw datasetError("DATASET_TOO_LARGE", `Dataset exceeds the configured ${this.maxBytes}-byte limit`);
        }

        const actualDigest = await sha256File(fileReal);
        const expected = Buffer.from(expectedDigest, "hex");
        const actual = Buffer.from(actualDigest, "hex");
        if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
            throw datasetError("DATASET_CONTENT_HASH_MISMATCH", "Dataset file content does not match its recorded SHA-256 digest");
        }

        // Decompress (when needed), rewrite the CSV header to the package
        // column contract (Date/Time/timestamp, o/h/l/c, price, …), then hand
        // the normalized stream to BarSource without a second gunzip stage.
        const output = new PassThrough();
        const stages = [fs.createReadStream(fileReal)];
        if (fileReal.toLowerCase().endsWith(".gz")) stages.push(createGunzip());
        stages.push(createHeaderNormalizingStream(), output);
        pipeline(...stages, (error) => {
            if (error) output.destroy(error);
        });

        const barSource = new BarSource(output, {
            gzip: false,
            maxBytes: this.maxBytes,
            batchSize: this.batchSize,
            signal
        });

        return Object.freeze({
            kind: "dataset",
            id,
            digest: actualDigest,
            symbol: record.symbol || null,
            source: record.source || "upload",
            barsCount: record.barsCount == null ? null : Number(record.barsCount),
            barSource
        });
    }
}

module.exports = { LegacyDatasetAdapter, sha256File };
