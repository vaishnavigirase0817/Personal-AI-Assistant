function createContextHistory({ maxEntries = 25 } = {}) {
  const entries = [];

  function push(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
      return;
    }
    const prev = entries[entries.length - 1];
    if (
      prev &&
      prev.processName === snapshot.processName &&
      prev.windowTitle === snapshot.windowTitle &&
      prev.activeApplication === snapshot.activeApplication
    ) {
      return;
    }
    entries.push({
      activeApplication: snapshot.activeApplication || '',
      processName: snapshot.processName || '',
      windowTitle: snapshot.windowTitle || '',
      browserName: snapshot.browserName || '',
      handle: snapshot.handle || 0,
      timestamp: snapshot.timestamp || new Date().toISOString(),
    });
    if (entries.length > maxEntries) {
      entries.shift();
    }
  }

  function list() {
    return [...entries];
  }

  function clear() {
    entries.length = 0;
  }

  return { push, list, clear };
}

module.exports = { createContextHistory };
