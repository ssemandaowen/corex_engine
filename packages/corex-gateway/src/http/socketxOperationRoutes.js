"use strict";

const express = require("express");

function createSocketXOperationRouter({ inbox } = {}) {
    if (!inbox) throw new Error("SOCKETX_OPERATION_INBOX_REQUIRED");
    const router = express.Router();

    router.get("/operations/:messageId", async (req, res) => {
        const userId = String(req.user?.sub || req.user?.userId || "").trim();
        const accountId = String(req.query?.accountId || "").trim();
        const messageId = String(req.params?.messageId || "").trim();
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        if (!accountId) return res.status(400).json({ success: false, error: "SOCKETX_ACCOUNT_ID_REQUIRED" });
        if (!messageId) return res.status(400).json({ success: false, error: "SOCKETX_MESSAGE_ID_REQUIRED" });

        try {
            const operation = await inbox.getOperationStatus({ accountId, userId, messageId });
            if (!operation) return res.status(404).json({ success: false, error: "SOCKETX_OPERATION_NOT_FOUND" });
            return res.json({ success: true, payload: operation });
        } catch (error) {
            return res.status(500).json({ success: false, error: "SOCKETX_OPERATION_LOOKUP_FAILED" });
        }
    });

    return router;
}

module.exports = { createSocketXOperationRouter };
