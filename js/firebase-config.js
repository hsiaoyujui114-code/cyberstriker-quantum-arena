// Firebase 雲端存檔設定（2026-11-22，取代不安全的 kvdb.io 公開 bucket）
//
// 設定方法（大約 10 分鐘，在電腦上做）：
//   1. 到 console.firebase.google.com，用你的 Google 帳號開一個專案（名字隨便，例如 cyberstriker-save）。
//   2. 左邊選「Firestore Database」→ 建立資料庫 → 正式版模式 → 位置選 asia-east1（台灣最近）。
//   3. 左邊選「Authentication」→ 登入方式 → 啟用 Google。
//   4. 左邊「專案設定」→「你的應用程式」→ 新增網頁應用程式（</>），把給你的 firebaseConfig 貼在下面，取代 null。
//   5. 把倉庫根目錄的 firestore.rules 貼到 Firestore 的「規則」頁面，取代原本的規則，按發布。
//      （規則的意思：只有登入的本人能讀寫自己的 saves/{uid} 文件，別人連看都看不到。）
//
// 還沒設定之前，遊戲照樣能玩：存檔只存在這台瀏覽器，「立即同步」會提醒你還沒設定。
// apiKey 這些是公開識別碼，放進公開倉庫沒關係，真正的安全靠 firestore.rules。
// 只有「用 Google 登入」會連雲端；只填信箱登入的話，進度只存在這台電腦。

export const FIREBASE_CONFIG = null;

/* 範例（不要直接取消註解，要貼你自己的）：
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSy...",
  authDomain: "cyberstriker-save.firebaseapp.com",
  projectId: "cyberstriker-save",
  storageBucket: "cyberstriker-save.firebasestorage.app",
  messagingSenderId: "123456789012",
  appId: "1:123456789012:web:abcdef1234567890"
};
*/
