const VALID_MODIFIERS = new Set([
  'commandorcontrol',
  'cmdorctrl',
  'control',
  'ctrl',
  'command',
  'cmd',
  'alt',
  'option',
  'altgr',
  'shift',
  'super',
  'meta',
]);

const DEFAULT_SHORTCUTS = Object.freeze({
  inAppChordVoice: 'Tab+V',
  inAppChordChat: 'Tab+C',
  globalVoice: 'CommandOrControl+Shift+V',
  globalChat: 'CommandOrControl+Shift+C',
});

function validateGlobalAccelerator(rawAccelerator) {
  if (typeof rawAccelerator !== 'string' || !rawAccelerator.trim()) {
    return { valid: false, error: 'Shortcut accelerator must be a non-empty string.' };
  }

  const trimmed = rawAccelerator.trim();
  const parts = trimmed
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length < 2 || parts.length > 4) {
    return {
      valid: false,
      error: 'Global shortcuts must combine 1–3 OS modifiers (e.g. Ctrl+Shift) with one key.',
    };
  }

  const key = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1);

  if (modifiers.some((m) => m.toLowerCase() === 'tab')) {
    return {
      valid: false,
      error:
        'Tab cannot act as a reliable system-wide OS modifier (reserved for in-app Tab+V / Tab+C). Use Ctrl+Shift+V / Ctrl+Shift+C or Alt+Shift+V / Alt+Shift+C for global shortcuts.',
    };
  }

  if (!modifiers.every((m) => VALID_MODIFIERS.has(m.toLowerCase()))) {
    return {
      valid: false,
      error: `Unsupported OS modifier in "${trimmed}". Use CommandOrControl, Ctrl, Alt, or Shift.`,
    };
  }

  if (!/^[A-Za-z0-9]$|^F([1-9]|1[0-2])$|^Space$/i.test(key)) {
    return {
      valid: false,
      error: `Unsupported trigger key "${key}" in global shortcut.`,
    };
  }

  const normalizedMods = modifiers.map((m) => {
    const low = m.toLowerCase();
    if (low === 'ctrl' || low === 'control' || low === 'cmdorctrl' || low === 'commandorcontrol') {
      return 'CommandOrControl';
    }
    if (low === 'shift') return 'Shift';
    if (low === 'alt' || low === 'option') return 'Alt';
    return m;
  });

  if (new Set(normalizedMods).size !== normalizedMods.length) {
    return { valid: false, error: 'Duplicate modifier in shortcut accelerator.' };
  }

  const normalizedKey = key.length === 1 ? key.toUpperCase() : key;
  return {
    valid: true,
    accelerator: [...normalizedMods, normalizedKey].join('+'),
  };
}

function createShortcutManager({ globalShortcutApi, onTriggerMode } = {}) {
  let activeConfig = { ...DEFAULT_SHORTCUTS };
  let registeredAccelerators = [];

  function unregisterAll() {
    if (!globalShortcutApi) {
      registeredAccelerators = [];
      return;
    }
    for (const acc of registeredAccelerators) {
      try {
        globalShortcutApi.unregister(acc);
      } catch {
        // Ignore cleanup errors during shutdown
      }
    }
    try {
      globalShortcutApi.unregisterAll();
    } catch {
      // Ignore cleanup errors during shutdown
    }
    registeredAccelerators = [];
  }

  function applyShortcuts(nextShortcuts = {}) {
    const voiceCheck = validateGlobalAccelerator(
      nextShortcuts.globalVoice ?? activeConfig.globalVoice,
    );
    if (!voiceCheck.valid) {
      return { ok: false, error: voiceCheck.error, shortcuts: { ...activeConfig } };
    }

    const chatCheck = validateGlobalAccelerator(nextShortcuts.globalChat ?? activeConfig.globalChat);
    if (!chatCheck.valid) {
      return { ok: false, error: chatCheck.error, shortcuts: { ...activeConfig } };
    }

    if (voiceCheck.accelerator === chatCheck.accelerator) {
      return {
        ok: false,
        error: 'Voice and Command global shortcuts must use different key combinations.',
        shortcuts: { ...activeConfig },
      };
    }

    unregisterAll();

    const warnings = [];
    const registered = [];

    if (globalShortcutApi) {
      const registerOne = (acc, mode) => {
        if (globalShortcutApi.isRegistered?.(acc)) {
          warnings.push(`Shortcut ${acc} is already claimed by another application.`);
          return false;
        }
        const ok = globalShortcutApi.register(acc, () => {
          onTriggerMode?.(mode);
        });
        if (!ok) {
          warnings.push(`OS could not register global shortcut ${acc}.`);
          return false;
        }
        registered.push(acc);
        return true;
      };

      registerOne(voiceCheck.accelerator, 'voice');
      registerOne(chatCheck.accelerator, 'chat');
    }

    registeredAccelerators = registered;
    activeConfig = {
      inAppChordVoice: 'Tab+V',
      inAppChordChat: 'Tab+C',
      globalVoice: voiceCheck.accelerator,
      globalChat: chatCheck.accelerator,
    };

    return {
      ok: true,
      shortcuts: { ...activeConfig },
      registeredGlobal: [...registeredAccelerators],
      warnings,
    };
  }

  function getShortcuts() {
    return {
      ...activeConfig,
      registeredGlobal: [...registeredAccelerators],
    };
  }

  return {
    applyShortcuts,
    getShortcuts,
    unregisterAll,
  };
}

module.exports = {
  DEFAULT_SHORTCUTS,
  createShortcutManager,
  validateGlobalAccelerator,
};
