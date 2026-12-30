let sessionController = new AbortController();

export function rotateSessionRequests() {
  sessionController.abort();
  sessionController = new AbortController();
}

export function sessionRequestSignal(existing?: AbortSignal): AbortSignal {
  return existing
    ? AbortSignal.any([existing, sessionController.signal])
    : sessionController.signal;
}
