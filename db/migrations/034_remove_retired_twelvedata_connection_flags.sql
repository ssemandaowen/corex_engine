-- Remove obsolete Twelve Data connection flags that were never consumed by the
-- provider runtime. WebSocket/REST policy is owned by the market-data service.
-- Credentials and all other provider settings remain untouched.

BEGIN;

UPDATE connections
SET config_json = config_json - 'wsEnabled' - 'restFallback' - 'rateLimit',
    settings_version = settings_version + 1
WHERE LOWER(connector_type) = 'twelvedata'
  AND (
      config_json ? 'wsEnabled'
      OR config_json ? 'restFallback'
      OR config_json ? 'rateLimit'
  );

COMMIT;
