(function initMiniAssistant() {
  const api = window.miniAssistantAPI;
  const shellEl = document.getElementById('mini-shell');
  const statusEl = document.getElementById('mini-status-text');
  const logoEl = document.getElementById('mini-logo');
  const openBtn = document.getElementById('mini-open-btn');
  const listenBtn = document.getElementById('mini-listen-btn');
  const pauseBtn = document.getElementById('mini-pause-btn');
  const pauseIcon = document.getElementById('mini-pause-icon');
  const muteBtn = document.getElementById('mini-mute-btn');
  const muteSlash = document.getElementById('mini-mute-slash');
  const hideBtn = document.getElementById('mini-hide-btn');
  const exitBtn = document.getElementById('mini-exit-btn');

  function formatStatusLabel(state) {
    if (!state) return 'Background Ready';
    if (state.locked) return 'Sign in required';
    if (state.muted) return 'Mic Muted';
    if (state.paused) return 'Listening Paused';
    switch (state.phase) {
      case 'preparing':
        return 'Preparing Mic...';
      case 'listening':
        return 'Listening...';
      case 'processing':
        return 'Transcribing...';
      case 'executing':
        return 'Executing task...';
      case 'speaking':
        return 'Task Done';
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

    shellEl.dataset.state = visualState;
    statusEl.textContent = formatStatusLabel(state);

    if (state.iconDataUrl && logoEl.getAttribute('src') !== state.iconDataUrl) {
      logoEl.setAttribute('src', state.iconDataUrl);
    }

    if (pauseIcon) {
      pauseIcon.textContent = state.paused ? '▶' : 'II';
    }
    pauseBtn.classList.toggle('mini-ctrl-btn--paused', Boolean(state.paused));
    pauseBtn.title = state.paused ? 'Resume listening' : 'Pause listening';

    muteBtn.classList.toggle('mini-ctrl-btn--active', Boolean(state.muted));
    muteBtn.title = state.muted ? 'Unmute microphone' : 'Mute microphone';
    if (muteSlash) {
      muteSlash.style.display = state.muted ? 'inline' : 'none';
    }
    if (listenBtn) {
      listenBtn.disabled = Boolean(state.muted);
    }
  }

  if (!api) return;

  openBtn?.addEventListener('click', () => api.openMainWindow());
  listenBtn?.addEventListener('click', () => api.triggerListen());
  pauseBtn?.addEventListener('click', () => api.togglePause());
  muteBtn?.addEventListener('click', () => api.toggleMute());
  hideBtn?.addEventListener('click', () => api.hideMiniWindow());
  exitBtn?.addEventListener('click', () => api.exitApp());

  api.onStateChange((state) => render(state));
  api.getState().then((state) => render(state)).catch(() => {});
})();
