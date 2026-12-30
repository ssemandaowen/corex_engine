# CoreX Linux service

This service file runs the root `index.js` bootstrap under systemd. It restarts the process after an unhandled rejection or other non-zero exit and verifies the public `/healthz` endpoint before systemd considers startup complete.

## Install

1. Deploy the repository to `/opt/corex`.
2. Create a dedicated service account and environment file:

   ```sh
   sudo useradd --system --home /opt/corex --shell /usr/sbin/nologin corex
   sudo install -d -o corex -g corex /opt/corex
   sudo install -d -m 0750 -o root -g corex /etc/corex
   sudo install -m 0640 -o root -g corex /dev/null /etc/corex/corex.env
   ```

3. Put the production environment values in `/etc/corex/corex.env`. Do not commit secrets to this repository.
4. Install production dependencies and make the deployed files readable by the service account.
5. Install and start the unit:

   ```sh
   sudo install -m 0644 deploy/corex-engine.service /etc/systemd/system/corex-engine.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now corex-engine
   sudo systemctl status corex-engine
   ```

6. Inspect logs with:

   ```sh
   sudo journalctl -u corex-engine -f
   ```

The unit assumes Node is installed at `/usr/bin/node` and the application is deployed at `/opt/corex`. Adjust `User`, `Group`, `WorkingDirectory`, and `ExecStart` when the VM uses different paths.

## Health check

Run `node scripts/healthcheck.js` from the project root. It polls `http://127.0.0.1:$PORT/healthz` for up to 60 seconds by default. Override `COREX_HEALTH_URL`, `COREX_HEALTH_TIMEOUT_MS`, or `COREX_HEALTH_STARTUP_WINDOW_MS` when needed.

The endpoint is a process liveness check. Database and broader operational health remain available through the existing system health routes.
