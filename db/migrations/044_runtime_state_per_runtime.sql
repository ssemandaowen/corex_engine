BEGIN;

ALTER TABLE strategy_runtimes
    ADD COLUMN IF NOT EXISTS runtime_state_data JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Legacy state lived on strategies and cannot be attributed safely when a
-- strategy already has multiple runtime identities. Backfill only the
-- unambiguous one-runtime-per-owner cases; ambiguous runtimes start isolated.
UPDATE strategy_runtimes AS runtime_row
SET runtime_state_data = strategy_row.runtime_state_data
FROM strategies AS strategy_row
WHERE strategy_row.name = runtime_row.strategy_name
  AND strategy_row.user_id = runtime_row.user_id
  AND strategy_row.runtime_state_data IS NOT NULL
  AND strategy_row.runtime_state_data <> '{}'::jsonb
  AND (
      SELECT COUNT(*)
      FROM strategy_runtimes AS same_strategy
      WHERE same_strategy.user_id = runtime_row.user_id
        AND same_strategy.strategy_name = runtime_row.strategy_name
  ) = 1;

COMMENT ON COLUMN strategy_runtimes.runtime_state_data IS
    'Persistent this.state payload owned by this runtime_id and user_id. Never share state between symbols or modes.';

COMMIT;
