import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  indexedDBLocalPersistence,
  initializeAuth,
  onIdTokenChanged,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';

const viteEnv = import.meta.env || {};

const firebaseConfig = {
  apiKey: viteEnv.VITE_FIREBASE_API_KEY || '',
  authDomain: viteEnv.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: viteEnv.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: viteEnv.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: viteEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: viteEnv.VITE_FIREBASE_APP_ID || '',
};

const REQUIRED_KEYS = [
  ['VITE_FIREBASE_API_KEY', firebaseConfig.apiKey, 'your-firebase-web-api-key'],
  ['VITE_FIREBASE_AUTH_DOMAIN', firebaseConfig.authDomain, 'your-project-id'],
  ['VITE_FIREBASE_PROJECT_ID', firebaseConfig.projectId, 'your-firebase-project-id'],
  ['VITE_FIREBASE_APP_ID', firebaseConfig.appId, 'your-web-app-id'],
];

export const missingFirebaseKeys = REQUIRED_KEYS.filter(
  ([, value, placeholder]) => !value || value.includes(placeholder),
).map(([envName]) => envName);

export const isFirebaseConfigured = missingFirebaseKeys.length === 0;
export const googleOAuthClientId = (viteEnv.VITE_GOOGLE_OAUTH_CLIENT_ID || '').trim();
export const isGoogleOAuthConfigured = Boolean(
  googleOAuthClientId &&
    !googleOAuthClientId.includes('your-google-oauth-client-id') &&
    googleOAuthClientId.includes('.apps.googleusercontent.com'),
);

let firebaseApp = null;
let firebaseAuth = null;

if (isFirebaseConfigured) {
  firebaseApp = initializeApp(firebaseConfig);
  firebaseAuth = initializeAuth(firebaseApp, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
}

export function getAuthClient() {
  return firebaseAuth;
}

export function mapFirebaseAuthError(error) {
  const code = error && error.code ? String(error.code) : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email address or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication.';
    case 'auth/user-token-expired':
      return 'Your session expired. Please sign in again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This host domain is not authorized in Firebase Authentication Authorized Domains.';
    default: {
      const rawMessage = error && error.message ? String(error.message) : 'Authentication failed.';
      return rawMessage.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
    }
  }
}

export async function registerWithEmail({ fullName, email, password }) {
  if (!firebaseAuth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  const credential = await createUserWithEmailAndPassword(firebaseAuth, email, password);
  if (fullName && fullName.trim()) {
    await updateProfile(credential.user, { displayName: fullName.trim() });
    await credential.user.getIdToken(true);
  }
  return credential.user;
}

export async function signInWithEmail({ email, password }) {
  if (!firebaseAuth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  const credential = await signInWithEmailAndPassword(firebaseAuth, email, password);
  return credential.user;
}

export async function signInWithGoogle({
  win = typeof window !== 'undefined' ? window : null,
  clientId = googleOAuthClientId,
} = {}) {
  const trimmedClientId = typeof clientId === 'string' ? clientId.trim() : '';
  const hasDesktopClientId = Boolean(
    trimmedClientId &&
      !trimmedClientId.includes('your-google-oauth-client-id') &&
      trimmedClientId.includes('.apps.googleusercontent.com'),
  );
  const desktopApi = win && win.desktopAPI ? win.desktopAPI : null;
  const pageProtocol = win?.location?.protocol || '';

  // When a Desktop Google OAuth Client ID is explicitly configured in Electron, use system-browser PKCE.
  if (desktopApi && typeof desktopApi.startGoogleSignIn === 'function' && hasDesktopClientId) {
    const ipcResult = await desktopApi.startGoogleSignIn(trimmedClientId);
    if (ipcResult && ipcResult.ok === false) {
      throw new Error(ipcResult.error || 'Google Sign-In failed.');
    }
    const idToken = ipcResult?.idToken;
    if (!idToken) {
      throw new Error('Google Sign-In did not return a valid identity token.');
    }

    if (!firebaseAuth) {
      throw new Error('Firebase Authentication is not configured.');
    }
    const credential = GoogleAuthProvider.credential(idToken);
    const result = await signInWithCredential(firebaseAuth, credential);
    return result.user;
  }

  // Packaged Electron over file:// requires a Desktop OAuth Client ID for external PKCE sign-in.
  if (desktopApi && pageProtocol === 'file:' && !hasDesktopClientId) {
    throw new Error(
      'Google Sign-In in the packaged file:// build requires VITE_GOOGLE_OAUTH_CLIENT_ID in apps/desktop/.env. You can sign in or create an account with Email & Password right now.',
    );
  }

  if (!firebaseAuth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(firebaseAuth, provider);
  return result.user;
}

export async function resetUserPassword(email) {
  if (!firebaseAuth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  await sendPasswordResetEmail(firebaseAuth, email);
}

export async function signOutUser() {
  if (!firebaseAuth) {
    return;
  }
  await signOut(firebaseAuth);
}

export function subscribeToAuthState(callback) {
  if (!firebaseAuth) {
    callback(null);
    return () => {};
  }
  return onIdTokenChanged(firebaseAuth, callback);
}
