// Public web configuration for Bored's separate Firebase project.
export const FIREBASE_CONFIG = Object.freeze({
  projectId: 'bored-arcade-live',
  appId: '1:191590757913:web:91eb3ed5735d6c10899c88',
  apiKey: 'AIzaSyDbe64hLQ2xEdZnfbis2qlsRCUYpfck76w',
  authDomain: 'bored-arcade-live.firebaseapp.com',
  databaseURL: 'https://bored-arcade-live-default-rtdb.firebaseio.com',
  messagingSenderId: '191590757913'
});
export const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';
// Keep disabled until the Firebase Auth bridge and production rules pass live checks.
export const FIREBASE_PRESENCE_ENABLED = false;
