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

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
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
export const googleOAuthClientId = import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID || '';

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
    default:
      return error && error.message ? error.message : 'Authentication failed.';
  }
}

export async function registerWithEmail({ fullName, email, password }) {
  if (!firebaseAuth) {
    throw new Error('Firebase Authentication is not configured.');
  }
  const credential = await createUserWithEmailAndPassword(firebaseAuth, email, password);
  if (fullName && fullName.trim()) {
    await updateProfile(credential.user, { displayName: fullName.trim() });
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

export async function signInWithGoogle() {
  if (!firebaseAuth) {
    throw new Error('Firebase Authentication is not configured.');
  }

  const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
  if (desktopApi && typeof desktopApi.startGoogleSignIn === 'function') {
    const { idToken } = await desktopApi.startGoogleSignIn(googleOAuthClientId);
    const credential = GoogleAuthProvider.credential(idToken);
    const result = await signInWithCredential(firebaseAuth, credential);
    return result.user;
  }

  const provider = new GoogleAuthProvider();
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
