-- Bind each persisted runtime to the trading account that owns its execution state.
-- Existing rows remain nullable and restore under their legacy user scope.
ALTER TABLE strategy_runtimes
    ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES trading_accounts(account_id);

CREATE INDEX IF NOT EXISTS idx_strategy_runtimes_account_active
    ON strategy_runtimes(account_id, actual_state)
    WHERE actual_state = 'ACTIVE';
