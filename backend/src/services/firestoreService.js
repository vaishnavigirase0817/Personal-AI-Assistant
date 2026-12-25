const { ApiError } = require('../middleware/validate');

const DEFAULT_PREFERENCES = {
  assistantSettings: {
    assistantName: 'ASTRIX',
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
    wakeWordEnabled: false,
    preferredLocale: 'en-US',
    whisperModel: 'base.en',
  },
  interfaceSettings: {
    theme: 'light',
    reducedMotion: false,
    preferredMode: null,
    shortcuts: {
      inAppChordVoice: 'Tab+V',
      inAppChordChat: 'Tab+C',
      globalVoice: 'CommandOrControl+Shift+V',
      globalChat: 'CommandOrControl+Shift+C',
    },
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

  function tasksColRef(db, uid) {
    return userDocRef(db, uid).collection('tasks');
  }

  async function deleteDocsInBatches(db, docRefs, batchSize = 400) {
    for (let i = 0; i < docRefs.length; i += batchSize) {
      const chunk = docRefs.slice(i, i + batchSize);
      if (typeof db.batch === 'function') {
        const batch = db.batch();
        for (const docRef of chunk) {
          batch.delete(docRef);
        }
        await batch.commit();
      } else {
        await Promise.all(chunk.map((docRef) => docRef.delete()));
      }
    }
  }

  async function runPaginatedQuery(colRef, query, { limit, cursor }) {
    let paginated = query;
    if (cursor) {
      const cursorSnap = await colRef.doc(cursor).get();
      if (!cursorSnap.exists) {
        throw new ApiError(400, 'INVALID_CURSOR', 'Pagination cursor does not exist.');
      }
      paginated = paginated.startAfter(cursorSnap);
    }

    const snapshot = await paginated.limit(limit + 1).get();
    const hasMore = snapshot.docs.length > limit;
    const pageDocs = hasMore ? snapshot.docs.slice(0, limit) : snapshot.docs;
    const items = pageDocs.map((doc) => ({ id: doc.id, ...doc.data() }));
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].id : null;

    return {
      items,
      pagination: {
        limit,
        hasMore,
        nextCursor,
      },
    };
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
    const nextEmail = tokenUser.email || existing.email || '';
    const needsSync = existing.uid !== uid || existing.email !== nextEmail;

    if (!needsSync) {
      return existing;
    }

    const synced = {
      ...existing,
      uid,
      email: nextEmail,
      updatedAt: now,
    };
    await ref.set(synced, { merge: true });
    return synced;
  }

  async function getUserProfile(uid, tokenUser) {
    const db = requireDb();
    const snap = await userDocRef(db, uid).get();
    if (snap.exists) {
      return snap.data();
    }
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
      voiceSettings: {
        ...DEFAULT_PREFERENCES.voiceSettings,
        ...(data.voiceSettings || {}),
      },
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

  async function listConversations(uid, { limit = 100, cursor = null } = {}) {
    const db = requireDb();
    const colRef = conversationsColRef(db, uid);
    return runPaginatedQuery(colRef, colRef.orderBy('updatedAt', 'desc'), { limit, cursor });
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

  async function getConversationMessages(uid, conversationId, { limit = 200, cursor = null } = {}) {
    const db = requireDb();
    const { convRef } = await requireOwnedConversation(db, uid, conversationId);
    const msgCol = convRef.collection('messages');
    return runPaginatedQuery(msgCol, msgCol.orderBy('createdAt', 'asc'), { limit, cursor });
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

  async function clearConversationMessages(uid, conversationId) {
    const db = requireDb();
    const { convRef } = await requireOwnedConversation(db, uid, conversationId);
    let deletedMessagesCount = 0;

    while (true) {
      const messagesSnap = await convRef.collection('messages').limit(400).get();
      if (messagesSnap.docs.length === 0) {
        break;
      }
      await deleteDocsInBatches(
        db,
        messagesSnap.docs.map((doc) => doc.ref),
        400,
      );
      deletedMessagesCount += messagesSnap.docs.length;
    }

    const now = new Date().toISOString();
    await convRef.set(
      {
        title: 'Current Session',
        updatedAt: now,
        lastMessagePreview: '',
      },
      { merge: true },
    );

    return { cleared: true, conversationId, deletedMessagesCount, updatedAt: now };
  }

  async function deleteConversation(uid, conversationId) {
    const db = requireDb();
    const { convRef } = await requireOwnedConversation(db, uid, conversationId);

    while (true) {
      const messagesSnap = await convRef.collection('messages').limit(400).get();
      if (messagesSnap.docs.length === 0) {
        break;
      }
      await deleteDocsInBatches(
        db,
        messagesSnap.docs.map((doc) => doc.ref),
        400,
      );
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

  async function listDevices(uid, { limit = 50, cursor = null } = {}) {
    const db = requireDb();
    const colRef = devicesColRef(db, uid);
    return runPaginatedQuery(colRef, colRef.orderBy('lastSeenAt', 'desc'), { limit, cursor });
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

  async function upsertTask(uid, payload) {
    const db = requireDb();
    const now = new Date().toISOString();
    const colRef = tasksColRef(db, uid);
    const taskRef = payload.taskId ? colRef.doc(payload.taskId) : colRef.doc();
    const existingSnap = await taskRef.get();

    const record = {
      id: taskRef.id,
      instruction: payload.instruction,
      goalSummary: payload.goalSummary,
      sourceMode: payload.sourceMode,
      targetApp: payload.targetApp,
      lifecycleState: payload.lifecycleState,
      currentStepLabel: payload.currentStepLabel,
      totalSteps: payload.totalSteps,
      completedSteps: payload.completedSteps,
      retryCount: payload.retryCount,
      statusMessage: payload.statusMessage,
      steps: payload.steps || [],
      createdAt: existingSnap.exists ? existingSnap.data().createdAt : now,
      updatedAt: now,
    };

    await taskRef.set(record, { merge: true });
    return record;
  }

  async function listTasks(uid, { limit = 50, cursor = null } = {}) {
    const db = requireDb();
    const colRef = tasksColRef(db, uid);
    return runPaginatedQuery(colRef, colRef.orderBy('updatedAt', 'desc'), { limit, cursor });
  }

  async function updateTask(uid, taskId, updates) {
    const db = requireDb();
    const ref = tasksColRef(db, uid).doc(taskId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new ApiError(404, 'TASK_NOT_FOUND', 'Task not found for this authenticated user.');
    }
    await ref.set(
      {
        ...updates,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
    const updated = await ref.get();
    return { id: updated.id, ...updated.data() };
  }

  async function deleteTask(uid, taskId) {
    const db = requireDb();
    const ref = tasksColRef(db, uid).doc(taskId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new ApiError(404, 'TASK_NOT_FOUND', 'Task not found for this authenticated user.');
    }
    await ref.delete();
    return { deleted: true, taskId };
  }

  return {
    clearConversationMessages,
    createConversation,
    deleteConversation,
    deleteTask,
    getConversationMessages,
    getUserPreferences,
    getUserProfile,
    listConversations,
    listDevices,
    listTasks,
    registerDevice,
    saveConversationMessage,
    unregisterDevice,
    updateDevice,
    updateTask,
    updateUserPreferences,
    updateUserProfile,
    upsertTask,
    verifyAndSyncUserProfile,
  };
}

module.exports = { DEFAULT_PREFERENCES, createFirestoreService };
