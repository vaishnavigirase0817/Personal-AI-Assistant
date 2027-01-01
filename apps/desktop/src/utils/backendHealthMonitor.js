export function createBackendHealthMonitor({
  checkHealth,
  onRecovered = () => {},
  onOffline = () => {},
  retryIntervalMs = 5000,
  heartbeatIntervalMs = 30000,
} = {}) {
  let timerId = null;
  let inFlight = false;
  let disposed = false;
  let isCurrentlyOffline = false;

  function clearTimer() {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  function scheduleNext() {
    if (disposed) {
      return;
    }
    clearTimer();
    const delay = isCurrentlyOffline ? retryIntervalMs : heartbeatIntervalMs;
    if (delay <= 0) {
      return;
    }
    timerId = setTimeout(() => {
      void runCheck();
    }, delay);
  }

  async function runCheck() {
    if (disposed || inFlight || typeof checkHealth !== 'function') {
      return null;
    }
    inFlight = true;
    let health = null;
    try {
      health = await checkHealth();
      if (disposed) {
        return health;
      }
      if (health?.ok) {
        if (isCurrentlyOffline) {
          isCurrentlyOffline = false;
          await onRecovered(health);
        }
      } else {
        isCurrentlyOffline = true;
        onOffline(health?.message || 'Failed to fetch');
      }
    } catch (error) {
      if (!disposed) {
        isCurrentlyOffline = true;
        onOffline(error?.message || 'Failed to fetch');
      }
    } finally {
      inFlight = false;
      if (!disposed) {
        scheduleNext();
      }
    }
    return health;
  }

  function start({ initiallyOffline = false } = {}) {
    disposed = false;
    isCurrentlyOffline = Boolean(initiallyOffline);
    scheduleNext();
  }

  function setOffline(offline = true) {
    const next = Boolean(offline);
    if (isCurrentlyOffline === next) {
      return;
    }
    isCurrentlyOffline = next;
    if (!disposed) {
      scheduleNext();
    }
  }

  function stop() {
    disposed = true;
    clearTimer();
  }

  return {
    start,
    stop,
    runCheck,
    setOffline,
    isRunning: () => !disposed && timerId !== null,
    isInFlight: () => inFlight,
  };
}
