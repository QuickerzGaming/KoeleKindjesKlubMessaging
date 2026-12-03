// ─────────────────────────────────────────────────────────────────────────────
//  config.js — all keys and settings live here, away from the app code.
//
//  NOTE: this file is still served to the browser (that is how a static site
//  works). The Firebase web config below is designed to be public; what protects
//  your data is firestore.rules and storage.rules. Never put secrets such as
//  private API keys or admin credentials in this file.
// ─────────────────────────────────────────────────────────────────────────────

export const firebaseConfig = {
  apiKey: "AIzaSyCSRCt_jdWovA0NOaUi5fgSlBNP7DCKzKk",
  authDomain: "koele-kindjes-klub-messaging.firebaseapp.com",
  databaseURL: "https://koele-kindjes-klub-messaging-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "koele-kindjes-klub-messaging",
  storageBucket: "koele-kindjes-klub-messaging.firebasestorage.app",
  messagingSenderId: "19707562437",
  appId: "1:19707562437:web:05c3e944afa62b79b063ac",
  measurementId: "G-4N3D9DBX46"
};

// ─── File transfer: Cloudinary (free plan) ───────────────────────────────────
// 1. Make a free account at https://cloudinary.com
// 2. cloudName: shown on your Dashboard (top left), e.g. "dab12cd3e"
// 3. uploadPreset: Settings > Upload > Upload presets > Add preset,
//    set "Signing mode" to UNSIGNED, copy its name here.
// Both values are safe to be public. Never put your Cloudinary API *secret* here.
export const CLOUDINARY = {
  cloudName: "YOUR_CLOUD_NAME",
  uploadPreset: "YOUR_UPLOAD_PRESET"
};

export const APP_SETTINGS = {
  // Largest file a user can send, in MB.
  // Cloudinary's free plan allows 10 MB per non-image file (images/video are allowed larger).
  maxFileMB: 10
};
