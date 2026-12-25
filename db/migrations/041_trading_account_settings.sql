-- Account-scoped, versioned risk configuration.
-- Only controls enforced by the universal risk gate are exposed as editable in v1.

BEGIN;

CREATE TABLE IF NOT EXISTS trading_account_settings (
    account_id TEXT PRIMARY KEY
        REFERENCES trading_accounts(account_id) ON DELETE RESTRICT,
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version > 0),
    settings_version BIGINT NOT NULL DEFAULT 1 CHECK (settings_version > 0),
    max_drawdown_pct NUMERIC(5,2) NOT NULL DEFAULT 10.00
        CHECK (max_drawdown_pct > 0 AND max_drawdown_pct <= 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE trading_account_settings IS
    'Account-owned, versioned risk configuration. Values are applied to new runtimes and pinned at runtime boot.';
COMMENT ON COLUMN trading_account_settings.max_drawdown_pct IS
    'Maximum percentage decline from runtime initial allocation before the universal risk gate blocks new entries.';

CREATE INDEX IF NOT EXISTS idx_trading_account_settings_updated
    ON trading_account_settings(updated_at DESC);

ALTER TABLE strategy_runtimes
    ADD COLUMN IF NOT EXISTS risk_schema_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS risk_settings_version BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS risk_max_drawdown_pct NUMERIC(5,2) NOT NULL DEFAULT 10.00,
    ADD COLUMN IF NOT EXISTS risk_initial_allocation NUMERIC(20,8) NOT NULL DEFAULT 100000;

ALTER TABLE strategy_runtimes
    ADD CONSTRAINT strategy_runtimes_risk_drawdown_pct_check
    CHECK (risk_max_drawdown_pct > 0 AND risk_max_drawdown_pct <= 100);

ALTER TABLE strategy_runtimes
    ADD CONSTRAINT strategy_runtimes_risk_initial_allocation_check
    CHECK (risk_initial_allocation > 0);

COMMIT;
