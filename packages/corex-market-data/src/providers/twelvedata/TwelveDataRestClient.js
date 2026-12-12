"use strict";

const axios = require("axios");
const http = require("http");
const https = require("https");

const INTERVALS = Object.freeze({
    "1m": "1min",
    "5m": "5min",
    "15m": "15min",
    "1h": "1h",
    "4h": "4h",
    "1d": "1day"
});

class TwelveDataRestClient {
    constructor({ config, getApiKey, normalize }) {
        this.config = config;
        this.getApiKey = getApiKey;
        this.normalize = normalize;
        this.httpClient = axios.create({
            timeout: 15000,
            httpAgent: new http.Agent({ keepAlive: true }),
            httpsAgent: new https.Agent({ keepAlive: true })
        });
    }

    async fetchHistory({ symbol, interval = "1m", outputsize = 500, signal }) {
        const apiKey = this.getApiKey();
        if (!apiKey) {
            const error = new Error("Twelve Data API key is missing for this account connection.");
            error.code = "PROVIDER_KEY_MISSING";
            throw error;
        }

        const response = await this.httpClient.get(`${this.config.restBase}/time_series`, {
            params: {
                symbol,
                interval: INTERVALS[interval] || interval,
                outputsize,
                apikey: apiKey
            },
            ...(signal ? { signal } : {})
        });

        const values = response?.data?.values;
        if (response?.data?.status === "error" || !Array.isArray(values)) {
            const error = new Error(response?.data?.message || `Twelve Data returned no candle values for ${symbol}.`);
            error.code = "DATA_UNAVAILABLE";
            throw error;
        }

        return values
            .map((value) => this.normalize(value, symbol))
            .filter((bar) => Number.isFinite(bar.time) && Number.isFinite(bar.open) &&
                Number.isFinite(bar.high) && Number.isFinite(bar.low) && Number.isFinite(bar.close))
            .sort((a, b) => a.time - b.time);
    }

    async fetchLatestPrice(symbol) {
        const apiKey = this.getApiKey();
        if (!apiKey || !symbol) return null;
        const response = await this.httpClient.get(`${this.config.restBase}/price`, {
            params: { symbol, apikey: apiKey }
        });
        if (response?.data?.status === "error") return null;
        const price = Number(response?.data?.price);
        if (!Number.isFinite(price) || price <= 0) return null;
        return this.normalize({ symbol, price, timestamp: Date.now() });
    }

    cleanup() {
        this.httpClient?.defaults?.httpAgent?.destroy?.();
        this.httpClient?.defaults?.httpsAgent?.destroy?.();
    }
}

module.exports = { TwelveDataRestClient, INTERVALS };
