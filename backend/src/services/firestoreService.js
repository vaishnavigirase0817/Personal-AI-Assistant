const { ApiError } = require('../middleware/validate');

const DEFAULT_PREFERENCES = {
  assistantSettings: {
    assistantName: 'Personal AI',
  },
  permissionSettings: {
    allowSafeActions: true,
    allowWorkspaceFiles: true,
    requireConfirmationForFinancial: true,
    requireConfirmationForAuth: true,
    requireConfirmationForSensitive: true,
  },
  voiceSettings: {
    enabled: false,
    preferredLocale: 'en-US',
  },
  interfaceSettings: {
    theme: 'light',
    reducedMotion: false,
  },
};

function createFirestoreService(getDb) {
  function requireDb() {
    const db = getDb();
    if (!db) {
      throw new ApiError(
        503,
        'FIRESTORE_NOT_CONFIGURED',
        'Firestore database is not configured on the server.',
      );
    }
    return db;
  }

  function userDocRef(db, uid) {
    return db.collection('users').doc(uid);
  }

  function preferencesDocRef(db, uid) {
    return userDocRef(db, uid).collection('preferences').doc('default');
  }

  function conversationsColRef(db, uid) {
    return userDocRef(db, uid).collection('conversations');
  }

  function devicesColRef(db, uid) {
    return userDocRef(db, uid).collection('devices');
  }

  async function verifyAndSyncUserProfile(uid, tokenUser) {
    const db = requireDb();
    const ref = userDocRef(db, uid);
    const snap = await ref.get();
    const now = new Date().toISOString();

    if (!snap.exists) {
      const newProfile = {
        uid,
        displayName: tokenUser.displayName || tokenUser.email.split('@')[0] || 'Assistant User',
        email: tokenUser.email || '',
        photoURL: tokenUser.photoURL || '',
        createdAt: now,
        updatedAt: now,
      };
      await ref.set(newProfile);

      const prefRef = preferencesDocRef(db, uid);
      const prefSnap = await prefRef.get();
      if (!prefSnap.exists) {
        await prefRef.set({
          ...DEFAULT_PREFERENCES,
          updatedAt: now,
        });
      }
      return newProfile;
    }

    const existing = snap.data();
    const synced = {
      ...existing,
      uid,
      email: tokenUser.email || existing.email || '',
      updatedAt: now,
    };
    await ref.set(synced, { merge: true });
    return synced;
  }

  async function getUserProfile(uid, tokenUser) {
    return verifyAndSyncUserProfile(uid, tokenUser);
  }

  async function updateUserProfile(uid, tokenUser, updates) {
    const db = requireDb();
    await verifyAndSyncUserProfile(uid, tokenUser);
    const ref = userDocRef(db, uid);
    const now = new Date().toISOString();
    await ref.set(
      {
        ...updates,
        updatedAt: now,
      },
      { merge: true },
    );
    const updatedSnap = await ref.get();
    return updatedSnap.data();
  }

  async function getUserPreferences(uid) {
    const db = requireDb();
    const ref = preferencesDocRef(db, uid);
    const snap = await ref.get();
    if (!snap.exists) {
      const now = new Date().toISOString();
      const initial = { ...DEFAULT_PREFERENCES, updatedAt: now };
      await ref.set(initial);
      return initial;
    }
    const data = snap.data();
    return {
      assistantSettings: data.assistantSettings || DEFAULT_PREFERENCES.assistantSettings,
      permissionSettings: {
        ...(data.permissionSettings || DEFAULT_PREFERENCES.permissionSettings),
        requireConfirmationForFinancial: true,
        requireConfirmationForAuth: true,
        requireConfirmationForSensitive: true,
      },
      voiceSettings: data.voiceSettings || DEFAULT_PREFERENCES.voiceSettings,
      interfaceSettings: {
        ...(data.interfaceSettings || DEFAULT_PREFERENCES.interfaceSettings),
        theme: 'light',
      },
      updatedAt: data.updatedAt || null,
    };
  }

  async function updateUserPreferences(uid, updates) {
    const db = requireDb();
    const current = await getUserPreferences(uid);
    const next = {
      assistantSettings: updates.assistantSettings
        ? { ...current.assistantSettings, ...updates.assistantSettings }
        : current.assistantSettings,
      permissionSettings: updates.permissionSettings
        ? {
            ...current.permissionSettings,
            ...updates.permissionSettings,
            requireConfirmationForFinancial: true,
            requireConfirmationForAuth: true,
            requireConfirmationForSensitive: true,
          }
        : current.permissionSettings,
      voiceSettings: updates.voiceSettings
        ? { ...current.voiceSettings, ...updates.voiceSettings }
        : current.voiceSettings,
      interfaceSettings: updates.interfaceSettings
        ? { ...current.interfaceSettings, ...updates.interfaceSettings, theme: 'light' }
        : current.interfaceSettings,
      updatedAt: new Date().toISOString(),
    };

    await preferencesDocRef(db, uid).set(next, { merge: true });
    return next;
  }

  async function createConversation(uid, { title }) {
    const db = requireDb();
    const now = new Date().toISOString();
    const ref = conversationsColRef(db, uid).doc();
    const conversation = {
      id: ref.id,
      title,
      createdAt: now,
      updatedAt: now,
      lastMessagePreview: '',
    };
    await ref.set(conversation);
    return conversation;
  }

  async function listConversations(uid) {
    const db = requireDb();
    const snapshot = await conversationsColRef(db, uid).orderBy('updatedAt', 'desc').limit(100).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  }

  async function requireOwnedConversation(db, uid, conversationId) {
    const convRef = conversationsColRef(db, uid).doc(conversationId);
    const convSnap = await convRef.get();
    if (!convSnap.exists) {
      throw new ApiError(
        404,
        'CONVERSATION_NOT_FOUND',
        'Conversation not found for this authenticated user.',
      );
    }
    return { convRef, convData: convSnap.data() };
  }

  async function getConversationMessages(uid, conversationId) {
    const db = requireDb();
    const { convRef } = await requireOwnedConversation(db, uid, conversationId);
    const msgSnap = await convRef.collection('messages').orderBy('createdAt', 'asc').limit(200).get();
    return msgSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  }

  async function saveConversationMessage(uid, conversationId, messageInput) {
    const db = requireDb();
    const { convRef, convData } = await requireOwnedConversation(db, uid, conversationId);
    const now = new Date().toISOString();
    const msgRef = convRef.collection('messages').doc();
    const messageRecord = {
      id: msgRef.id,
      role: messageInput.role,
      content: messageInput.content,
      status: messageInput.status,
      ...(messageInput.planSummary ? { planSummary: messageInput.planSummary } : {}),
      createdAt: now,
    };

    await msgRef.set(messageRecord);

    const shouldAutoTitle =
      messageInput.role === 'user' &&
      (convData.title === 'New Session' || convData.title === 'Current Session') &&
      !convData.lastMessagePreview;

    const nextTitle = shouldAutoTitle
      ? messageInput.content.slice(0, 36) + (messageInput.content.length > 36 ? '…' : '')
      : convData.title;

    await convRef.set(
      {
        title: nextTitle,
        updatedAt: now,
        lastMessagePreview: messageInput.content.slice(0, 120),
      },
      { merge: true },
    );

    return { message: messageRecord, conversationTitle: nextTitle, updatedAt: now };
  }

  async function deleteConversation(uid, conversationId) {
    const db = requireDb();
    const { convRef } = await requireOwnedConversation(db, uid, conversationId);
    const messagesSnap = await convRef.collection('messages').get();

    for (const msgDoc of messagesSnap.docs) {
      await msgDoc.ref.delete();
    }
    await convRef.delete();
    return { deleted: true, conversationId };
  }

  async function registerDevice(uid, payload) {
    const db = requireDb();
    const now = new Date().toISOString();
    const colRef = devicesColRef(db, uid);
    const deviceRef = payload.deviceId ? colRef.doc(payload.deviceId) : colRef.doc();
    const existingSnap = await deviceRef.get();

    const record = {
      id: deviceRef.id,
      deviceName: payload.deviceName,
      platform: payload.platform,
      appVersion: payload.appVersion,
      registeredAt: existingSnap.exists ? existingSnap.data().registeredAt : now,
      lastSeenAt: now,
      status: 'online',
    };

    await deviceRef.set(record, { merge: true });
    return record;
  }

  async function listDevices(uid) {
    const db = requireDb();
    const snapshot = await devicesColRef(db, uid).orderBy('lastSeenAt', 'desc').limit(50).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  }

  async function updateDevice(uid, deviceId, updates) {
    const db = requireDb();
    const ref = devicesColRef(db, uid).doc(deviceId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device not found for this authenticated user.');
    }
    await ref.set(
      {
        ...updates,
        lastSeenAt: updates.lastSeenAt || new Date().toISOString(),
      },
      { merge: true },
    );
    const updated = await ref.get();
    return { id: updated.id, ...updated.data() };
  }

  async function unregisterDevice(uid, deviceId) {
    const db = requireDb();
    const ref = devicesColRef(db, uid).doc(deviceId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device not found for this authenticated user.');
    }
    await ref.delete();
    return { deleted: true, deviceId };
  }

  return {
    createConversation,
    deleteConversation,
    getConversationMessages,
    getUserPreferences,
    getUserProfile,
    listConversations,
    listDevices,
    registerDevice,
    saveConversationMessage,
    unregisterDevice,
    updateDevice,
    updateUserPreferences,
    updateUserProfile,
    verifyAndSyncUserProfile,
  };
}

module.exports = { DEFAULT_PREFERENCES, createFirestoreService };
