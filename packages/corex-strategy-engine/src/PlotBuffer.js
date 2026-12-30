"use strict";

class PlotBuffer {
    constructor({ maxSeriesCount = 20, maxPointsPerSeries = 1000, maxMarks = 200 } = {}) {
        this.maxSeriesCount = maxSeriesCount;
        this.maxPointsPerSeries = maxPointsPerSeries;
        this.maxMarks = maxMarks;
        this.onChange = null;
        this._notifyScheduled = false;

        this.seriesMap = new Map();
        this._lastName = null;
        this._lastSeries = null;
        
        this.marks = new Array(maxMarks);
        this.marksSize = 0;
        this.marksWriteIndex = 0;
        this.marksTotalWritten = 0;
        this.marksLastReadTotal = 0;
    }

    _getOrCreateSeries(name) {
        if (name === this._lastName && this._lastSeries) {
            return this._lastSeries;
        }
        let series = this.seriesMap.get(name);
        if (!series) {
            if (this.seriesMap.size >= this.maxSeriesCount) {
                throw new Error(`[PlotBuffer] Maximum series count (${this.maxSeriesCount}) exceeded for series '${name}'.`);
            }
            series = {
                time: new Float64Array(this.maxPointsPerSeries),
                value: new Float64Array(this.maxPointsPerSeries),
                version: new Float64Array(this.maxPointsPerSeries),
                timestampIndex: null,
                lastTimestamp: null,
                lastIndex: -1,
                size: 0,
                writeIndex: 0,
                totalWritten: 0,
                lastReadTotal: 0,
                metadata: null
            };
            this.seriesMap.set(name, series);
        }
        this._lastName = name;
        this._lastSeries = series;
        return series;
    }

    plot(name, value, time = Date.now(), options = null) {
        const val = Number(value);
        if (!Number.isFinite(val)) return;
        const t = Number(time);
        const timestamp = Number.isFinite(t) ? t : Date.now();

        const series = this._getOrCreateSeries(name);
        const normalizedOptions = this._normalizeMetadata(options);
        if (normalizedOptions) {
            series.metadata = series.metadata
                ? { ...series.metadata, ...normalizedOptions }
                : normalizedOptions;
        } else if (!series.metadata) {
            series.metadata = this._normalizeMetadata(null);
        }
        let existingIndex = series.lastTimestamp === timestamp ? series.lastIndex : -1;
        if (existingIndex < 0 && series.timestampIndex) {
            const indexed = series.timestampIndex.get(timestamp);
            if (indexed !== undefined && series.time[indexed] === timestamp) existingIndex = indexed;
        } else if (existingIndex < 0 && series.size > 0 && timestamp < series.lastTimestamp) {
            series.timestampIndex = new Map();
            for (let i = 0; i < series.size; i++) {
                const idx = (series.writeIndex - series.size + i + this.maxPointsPerSeries) % this.maxPointsPerSeries;
                series.timestampIndex.set(series.time[idx], idx);
            }
            const indexed = series.timestampIndex.get(timestamp);
            if (indexed !== undefined && series.time[indexed] === timestamp) existingIndex = indexed;
        }

        series.totalWritten++;
        if (existingIndex >= 0) {
            series.value[existingIndex] = val;
            series.version[existingIndex] = series.totalWritten;
        } else {
            const idx = series.writeIndex;
            if (series.timestampIndex && series.size === this.maxPointsPerSeries) {
                const overwrittenTime = series.time[idx];
                if (series.timestampIndex.get(overwrittenTime) === idx) {
                    series.timestampIndex.delete(overwrittenTime);
                }
            }
            series.time[idx] = timestamp;
            series.value[idx] = val;
            series.version[idx] = series.totalWritten;
            if (series.timestampIndex) series.timestampIndex.set(timestamp, idx);
            series.lastTimestamp = timestamp;
            series.lastIndex = idx;
            series.writeIndex = (series.writeIndex + 1) % this.maxPointsPerSeries;
            if (series.size < this.maxPointsPerSeries) series.size++;
        }
        this._notifyChange();
    }

    _normalizeMetadata(options) {
        const raw = options && typeof options === "object" ? options : {};
        const placement = raw.placement === "pane" ? "pane" : "overlay";
        const pane = raw.pane == null
            ? (placement === "pane" ? "Pane" : "Overlay")
            : String(raw.pane);
        const type = raw.type === "histogram" || raw.type === "line" || raw.type === "area"
            ? raw.type
            : "line";
        const style = raw.style && typeof raw.style === "object" ? { ...raw.style } : {};
        if (raw.color != null) style.color = String(raw.color);
        return {
            placement,
            pane,
            type,
            group: raw.group == null ? null : String(raw.group),
            min: Number.isFinite(Number(raw.min)) ? Number(raw.min) : null,
            max: Number.isFinite(Number(raw.max)) ? Number(raw.max) : null,
            style
        };
    }

    mark(name, message, time = Date.now()) {
        const t = Number(time);
        const timestamp = Number.isFinite(t) ? t : Date.now();
        const msg = String(message || "");

        const idx = this.marksWriteIndex;
        this.marks[idx] = { time: timestamp, name: String(name), message: msg };
        this.marksWriteIndex = (this.marksWriteIndex + 1) % this.maxMarks;
        if (this.marksSize < this.maxMarks) {
            this.marksSize++;
        }
        this.marksTotalWritten++;
        this._notifyChange();
    }

    _notifyChange() {
        if (typeof this.onChange !== "function" || this._notifyScheduled) return;
        this._notifyScheduled = true;
        queueMicrotask(() => {
            this._notifyScheduled = false;
            if (typeof this.onChange !== "function") return;
            try { this.onChange(); } catch { /* plotting must never break strategy execution */ }
        });
    }

    snapshotPointCount() {
        let count = 0;
        for (const series of this.seriesMap.values()) count += series.size;
        return count;
    }

    getPlotSnapshot() {
        const series = {};
        const seriesMetadata = {};
        for (const [name, seriesBuffer] of this.seriesMap) {
            const count = seriesBuffer.size;
            const points = new Array(count);
            for (let i = 0; i < count; i++) {
                const idx = (seriesBuffer.writeIndex - count + i + this.maxPointsPerSeries) % this.maxPointsPerSeries;
                points[i] = { time: seriesBuffer.time[idx], value: seriesBuffer.value[idx] };
            }
            series[name] = points;
            seriesMetadata[name] = seriesBuffer.metadata || this._normalizeMetadata(null);
        }
        const marks = [];
        for (let i = 0; i < this.marksSize; i++) {
            const idx = (this.marksWriteIndex - this.marksSize + i + this.maxMarks) % this.maxMarks;
            if (this.marks[idx]) marks.push({ ...this.marks[idx] });
        }
        return { series, seriesMetadata, marks };
    }

    getPlotDelta() {
        const seriesDelta = {};

        for (const [name, series] of this.seriesMap) {
            if (series.totalWritten <= series.lastReadTotal) continue;

            const points = [];
            const capacity = this.maxPointsPerSeries;
            for (let i = 0; i < series.size; i++) {
                const idx = (series.writeIndex - series.size + i + capacity) % capacity;
                if (series.version[idx] > series.lastReadTotal) {
                    points.push({ time: series.time[idx], value: series.value[idx] });
                }
            }

            series.lastReadTotal = series.totalWritten;
            if (points.length > 0) seriesDelta[name] = points;
        }

        const marksUnread = this.marksTotalWritten - this.marksLastReadTotal;
        const marksDelta = [];
        if (marksUnread > 0) {
            const count = Math.min(this.maxMarks, marksUnread);
            const capacity = this.maxMarks;
            const writeIdx = this.marksWriteIndex;

            for (let i = 0; i < count; i++) {
                const idx = (writeIdx - count + i + capacity) % capacity;
                const m = this.marks[idx];
                if (m) {
                    marksDelta.push({ ...m });
                }
            }
            this.marksLastReadTotal = this.marksTotalWritten;
        }

        const seriesMetadata = {};
        for (const [name, series] of this.seriesMap) {
            if (series.metadata) seriesMetadata[name] = series.metadata;
        }
        return {
            series: Object.fromEntries(Object.entries(seriesDelta).map(([name, entry]) => [name, Array.isArray(entry) ? entry : entry.points])),
            seriesMetadata,
            marks: marksDelta
        };
    }
}

module.exports = PlotBuffer;
