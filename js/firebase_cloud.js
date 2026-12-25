// Firebase 雲端存檔（2026-11-22，取代不安全的 kvdb.io 公開 bucket）
//
// 只有「用 Google 登入」會連雲端：Firebase Auth 彈出 Google 登入視窗，
// 拿到 uid 之後，存檔存在 Firestore 的 saves/{uid}，規則只准本人讀寫
// （見倉庫根目錄 firestore.rules）。只填信箱登入的帳號沒有 uid，
// 進度只存在這台瀏覽器，雲端函式會直接回傳 null/false，不會報錯。
// 沒設定 FIREBASE_CONFIG 之前，所有函式都是安全的空操作，遊戲照玩。

import { initializeApp, getApps } from "firebase/app";
import { getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged } from "firebase/auth";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { FIREBASE_CONFIG } from "./firebase-config.js";

let _fb = null;

export function isFirebaseConfigured() {
  return !!FIREBASE_CONFIG && !!FIREBASE_CONFIG.apiKey && !!FIREBASE_CONFIG.projectId;
}

function ensureFirebase() {
  if (!isFirebaseConfigured()) return null;
  if (typeof window === "undefined") return null;
  if (!_fb) {
    const app = getApps().length ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
    _fb = { app, auth: getAuth(app), db: getFirestore(app) };
  }
  return _fb;
}

/** 彈出 Google 登入視窗，成功回傳 { ok, uid, email, displayName, photoURL } */
export async function firebaseSignInWithGoogle() {
  const fb = ensureFirebase();
  if (!fb) return { ok: false, reason: "not-configured" };
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(fb.auth, provider);
  const u = cred.user;
  return { ok: true, uid: u.uid, email: u.email, displayName: u.displayName, photoURL: u.photoURL };
}

/** 頁面重整後，Firebase 會自己記住登入狀態；等第一次狀態回來，拿回 uid/email */
export function firebaseRestoreSession() {
  const fb = ensureFirebase();
  if (!fb) return Promise.resolve(null);
  if (fb.auth.currentUser) {
    const u = fb.auth.currentUser;
    return Promise.resolve({ uid: u.uid, email: u.email });
  }
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(fb.auth, (u) => {
      unsub();
      resolve(u ? { uid: u.uid, email: u.email } : null);
    });
  });
}

export function firebaseCurrentUid() {
  const fb = ensureFirebase();
  return fb?.auth?.currentUser?.uid || null;
}

/** 讀雲端存檔：沒有設定、沒登入、或雲端沒有這份存檔，都回傳 null */
export async function firebaseFetchSave(uid) {
  const fb = ensureFirebase();
  if (!fb || !uid) return null;
  const snap = await getDoc(doc(fb.db, "saves", uid));
  return snap.exists() ? snap.data() : null;
}

/** 寫雲端存檔：整份覆蓋（merge），回傳是否成功 */
export async function firebaseUploadSave(uid, userData) {
  const fb = ensureFirebase();
  if (!fb || !uid) return false;
  const clean = { ...userData };
  await setDoc(doc(fb.db, "saves", uid), { ...clean, updatedAt: serverTimestamp() }, { merge: true });
  return true;
}
