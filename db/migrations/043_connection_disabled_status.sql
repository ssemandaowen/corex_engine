-- Persist the account owner's ability to disable a connector without revoking it.
-- Revoked remains terminal for normal connection use; disabled connections can be re-enabled.

BEGIN;

ALTER TABLE connections
    DROP CONSTRAINT IF EXISTS connections_status_check;

ALTER TABLE connections
    ADD CONSTRAINT connections_status_check
    CHECK (status IN ('active', 'disabled', 'revoked'));

COMMIT;
