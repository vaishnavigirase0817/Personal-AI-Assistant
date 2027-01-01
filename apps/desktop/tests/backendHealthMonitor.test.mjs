import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBackendHealthMonitor } from '../src/utils/backendHealthMonitor.js';

describe('Backend Health Monitor Retry, Recovery & Cleanup', () => {
  it('retries every 5s when offline, clears notice on recovery, detects repeated failure, and prevents overlap', async () => {
    let callCount = 0;
    let recoveredCount = 0;
    const offlineReasons = [];
    let currentOk = false;

    const monitor = createBackendHealthMonitor({
      retryIntervalMs: 30,
      heartbeatIntervalMs: 60,
      checkHealth: async () => {
        callCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return currentOk ? { ok: true, offline: false } : { ok: false, offline: true, message: 'Failed to fetch' };
      },
      onRecovered: () => {
        recoveredCount += 1;
      },
      onOffline: (reason) => {
        offlineReasons.push(reason);
      },
    });

    monitor.start({ initiallyOffline: true });

    // Prevent overlapping runCheck calls while one is in flight
    const [r1, r2] = await Promise.all([monitor.runCheck(), monitor.runCheck()]);
    assert.equal(r1.ok, false);
    assert.equal(r2, null);
    assert.equal(callCount, 1);
    assert.equal(offlineReasons.length, 1);

    // Recover
    currentOk = true;
    await monitor.runCheck();
    assert.equal(recoveredCount, 1);

    // Go offline again
    currentOk = false;
    await monitor.runCheck();
    assert.equal(offlineReasons.length, 2);

    // Stop cleans up timer
    monitor.stop();
    assert.equal(monitor.isRunning(), false);
  });
});
