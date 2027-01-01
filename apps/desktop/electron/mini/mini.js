(function initMiniAssistant() {
  const api = window.miniAssistantAPI;
  const shellEl = document.getElementById('mini-shell');
  const logoBtn = document.getElementById('mini-logo-btn');
  const logoEl = document.getElementById('mini-logo');
  const panelEl = document.getElementById('mini-panel');
  const statusEl = document.getElementById('mini-status-text');
  const listenBtn = document.getElementById('mini-listen-btn');
  const pauseBtn = document.getElementById('mini-pause-btn');
  const pauseLabel = document.getElementById('mini-pause-label');
  const muteBtn = document.getElementById('mini-mute-btn');
  const muteLabel = document.getElementById('mini-mute-label');
  const expandBtn = document.getElementById('mini-expand-btn');
  const minBtn = document.getElementById('mini-min-btn');
  const hideBtn = document.getElementById('mini-hide-btn');
  const openBtn = document.getElementById('mini-open-btn');
  const exitBtn = document.getElementById('mini-exit-btn');
  const resizeHandle = document.getElementById('mini-resize-handle');
  const sizeBtns = Array.from(document.querySelectorAll('.mini-size-btn'));
  const cmdForm = document.getElementById('mini-cmd-form');
  const cmdInput = document.getElementById('mini-cmd-input');
  const responseEl = document.getElementById('mini-response');

  let currentExpanded = false;
  let currentMinimized = false;
  let resizing = false;
  let dragging = false;
  let dragged = false;
  let startScreenX = 0;
  let startScreenY = 0;
  let longPressTimer = null;
  let longPressFired = false;
  let spaceHoldTimer = null;
  let spaceHoldFired = false;

  function clearLongPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  function formatStatusLabel(state) {
    if (!state) return 'Background Ready';
    if (state.locked) return 'Sign in required';
    if (state.muted) return 'Mic Muted';
    if (state.paused) return 'Listening Paused';
    switch (state.phase) {
      case 'preparing':
        return 'Preparing Mic...';
      case 'wake_detected':
        return 'Wake Detected!';
      case 'listening':
        return 'Listening...';
      case 'processing':
        return 'Transcribing...';
      case 'executing':
        return 'Executing...';
      case 'speaking':
        return 'Task Done';
      case 'error':
        return state.statusText || 'Mic Error';
      default:
        return state.statusText || 'Background Ready';
    }
  }

  function render(state) {
    if (!state) return;
    let visualState = state.phase || 'standby';
    if (state.locked) visualState = 'locked';
    else if (state.muted) visualState = 'muted';
    else if (state.paused) visualState = 'paused';

    currentExpanded = Boolean(state.expanded);
    currentMinimized = Boolean(state.minimized);
    shellEl.dataset.state = visualState;
    shellEl.dataset.expanded = String(currentExpanded);
    shellEl.dataset.minimized = String(currentMinimized);
    panelEl.hidden = !currentExpanded || currentMinimized;
    const baseStatus = formatStatusLabel(state);
    const appLabel =
      state.activeApplication && state.activeApplication !== 'Desktop'
        ? ` • ${state.activeApplication}`
        : '';
    statusEl.textContent = `${baseStatus}${appLabel}`;

    sizeBtns.forEach((btn) => {
      btn.classList.toggle('mini-size-btn--active', btn.dataset.size === state.sizePreset);
    });

    if (expandBtn) {
      expandBtn.textContent = currentExpanded ? '▴' : '▾';
    }

    if (state.iconDataUrl && logoEl.getAttribute('src') !== state.iconDataUrl) {
      logoEl.setAttribute('src', state.iconDataUrl);
    }

    if (pauseLabel) {
      pauseLabel.textContent = state.paused ? 'Resume' : 'Pause';
    }
    pauseBtn?.classList.toggle('mini-ctrl-btn--paused', Boolean(state.paused));

    if (muteLabel) {
      muteLabel.textContent = state.muted ? 'Unmute' : 'Mute';
    }
    muteBtn?.classList.toggle('mini-ctrl-btn--active', Boolean(state.muted));

    if (listenBtn) {
      listenBtn.disabled = Boolean(state.muted);
    }
    if (responseEl && state.lastResponse) {
      responseEl.textContent = state.lastResponse;
    }

    const d = state.diag || {};
    const setD = (id, val) => {
      const el = document.getElementById(id);
      if (el && val) el.textContent = val;
    };
    setD('d-mic', d.microphone || (state.muted ? 'INACTIVE' : 'ACTIVE'));
    setD('d-audio', d.audioInput || 'NO AUDIO');
    setD('d-wake', d.wakeEngine || 'STOPPED');
    setD('d-word', d.wakeWord || 'WAITING');
    setD('d-cmd', d.commandCapture || 'INACTIVE');
    setD('d-whisper', d.whisper || 'READY');
    setD('d-task', d.taskEngine || 'READY');
  }

  if (!api) return;

  logoBtn?.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    dragged = false;
    longPressFired = false;
    startScreenX = e.screenX;
    startScreenY = e.screenY;
    logoBtn.setPointerCapture?.(e.pointerId);
    api.startDrag?.();

    clearLongPress();
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      if (!dragged) {
        longPressFired = true;
        api.triggerListen();
      }
    }, 3000);
  });

  window.addEventListener('pointermove', (e) => {
    if (resizing) {
      api.updateResize?.();
      return;
    }
    if (!dragging) return;
    const dx = e.screenX - startScreenX;
    const dy = e.screenY - startScreenY;
    if (dragged || Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragged = true;
      clearLongPress();
      api.updateDrag?.();
    }
  });

  window.addEventListener('pointerup', () => {
    clearLongPress();
    if (resizing) {
      resizing = false;
      api.endResize?.();
      return;
    }
    if (!dragging) return;
    dragging = false;
    if (dragged) {
      api.endDrag?.();
    }
  });

  window.addEventListener('pointercancel', () => {
    clearLongPress();
    resizing = false;
    dragging = false;
  });

  resizeHandle?.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    resizing = true;
    resizeHandle.setPointerCapture?.(e.pointerId);
    api.startResize?.();
  });

  logoBtn?.addEventListener('click', () => {
    if (dragged || longPressFired) {
      dragged = false;
      longPressFired = false;
      return;
    }
    if (currentMinimized) {
      api.setMinimized?.(false);
      return;
    }
    api.openMainWindow();
  });

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (spaceHoldTimer || spaceHoldFired) return;
    spaceHoldTimer = setTimeout(() => {
      spaceHoldTimer = null;
      spaceHoldFired = true;
      api.triggerListen();
    }, 3000);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return;
    if (spaceHoldTimer) {
      clearTimeout(spaceHoldTimer);
      spaceHoldTimer = null;
    }
    spaceHoldFired = false;
  });

  listenBtn?.addEventListener('click', () => api.triggerListen());
  pauseBtn?.addEventListener('click', () => api.togglePause());
  muteBtn?.addEventListener('click', () => api.toggleMute());
  expandBtn?.addEventListener('click', () => api.setExpanded(!currentExpanded));
  minBtn?.addEventListener('click', () => api.setMinimized?.(true));
  hideBtn?.addEventListener('click', () => api.hideMiniWindow());
  openBtn?.addEventListener('click', () => api.openMainWindow());
  exitBtn?.addEventListener('click', () => api.exitApp());
  sizeBtns.forEach((btn) => {
    btn.addEventListener('click', () => api.setSizePreset?.(btn.dataset.size));
  });

  cmdForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = (cmdInput?.value || '').trim();
    if (!val) return;
    cmdInput.value = '';
    api.submitCommand?.(val);
  });

  api.onStateChange((state) => render(state));
  api.getState().then((state) => render(state)).catch(() => {});
})();
