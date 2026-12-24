export function createTabChordTracker({ onSwitchMode, windowMs = 800, nowFn = () => Date.now() }) {
  let tabHeld = false;
  let tabDownAt = 0;

  function reset() {
    tabHeld = false;
    tabDownAt = 0;
  }

  function handleKeyDown(event) {
    if (!event || typeof event.key !== 'string') {
      return { matched: false };
    }

    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      if (!tabHeld) {
        tabHeld = true;
        tabDownAt = nowFn();
      }
      return { matched: false };
    }

    if (!tabHeld) {
      return { matched: false };
    }

    if (nowFn() - tabDownAt > windowMs) {
      reset();
      return { matched: false };
    }

    const lowerKey = event.key.toLowerCase();
    if (lowerKey === 'v' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault?.();
      reset();
      onSwitchMode?.('voice', 'tab-chord');
      return { matched: true, mode: 'voice' };
    }

    if (lowerKey === 'c' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault?.();
      reset();
      onSwitchMode?.('chat', 'tab-chord');
      return { matched: true, mode: 'chat' };
    }

    return { matched: false };
  }

  function handleKeyUp(event) {
    if (event?.key === 'Tab') {
      reset();
    }
  }

  return {
    handleKeyDown,
    handleKeyUp,
    reset,
  };
}
