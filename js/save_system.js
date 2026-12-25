/**
 * 《CyberStriker: Quantum Arena》
 * 本機存檔系統 (Save System)
 * 進度只存在這台瀏覽器的 localStorage。2026-11-22 起停用雲端同步：
 * 舊的雲端用 kvdb.io 公開 bucket、沒有密碼，知道網址的人就能讀寫
 * 別人的存檔（Email、能量幣、造型全在裡面）。換電腦請用下方的
 * CY-SAVE- 量子存檔代碼手動搬移，不要再把存檔推上公開雲端。
 */

import { antiCheat } from './engine/anti_cheat.js';
import {
  isFirebaseConfigured,
  firebaseSignInWithGoogle,
  firebaseRestoreSession,
  firebaseCurrentUid,
  firebaseFetchSave,
  firebaseUploadSave
} from './firebase_cloud.js';

const STORAGE_KEY_CURRENT = "cyberstriker_current_session";
const STORAGE_KEY_ACCOUNTS = "cyberstriker_cloud_accounts";

/**
 * 輔助：安全 UTF-8 Base64 編碼（支援中文字符）
 */
function utf8ToBase64(str) {
  try {
    if (typeof btoa === "function") {
      return btoa(unescape(encodeURIComponent(str)));
    }
    return Buffer.from(str, "utf8").toString("base64");
  } catch (e) {
    return btoa(str);
  }
}

/**
 * 輔助：安全 UTF-8 Base64 解碼
 */
function base64ToUtf8(b64) {
  try {
    if (typeof atob === "function") {
      return decodeURIComponent(escape(atob(b64)));
    }
    return Buffer.from(b64, "base64").toString("utf8");
  } catch (e) {
    return atob(b64);
  }
}

function safeGetItem(key) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      return localStorage.getItem(key);
    }
  } catch (e) {}
  return null;
}

function safeSetItem(key, val) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      localStorage.setItem(key, val);
    }
  } catch (e) {}
}

export function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export class SaveSystem {
  constructor() {
    this.currentUser = null;
    this.isGuest = false;
    this._firebaseUid = null; // 只有用 Google 登入才有；只填信箱登入沒有 uid，雲端不連線
    this._cloudUploadTimer = null;
    this.accounts = this._loadAccountsFromStorage();
    this.syncListeners = [];
    this.syncState = "idle"; // "idle" | "syncing" | "synced" | "error"
    this.lastSyncMessage = "本機存檔";
  }

  /**
   * 註冊雲端同步狀態變更監聽器
   */
  onSyncChange(fn) {
    if (typeof fn === "function") {
      this.syncListeners.push(fn);
    }
  }

  _setSyncState(state, message = "") {
    this.syncState = state;
    this.lastSyncMessage = message;
    this.syncListeners.forEach(fn => {
      try {
        fn(this.syncState, this.lastSyncMessage);
      } catch (e) {
        console.error("Error in sync listener:", e);
      }
    });
  }

  /**
   * 戰績欄位正規化：舊存檔只有 total/wins/losses/aiBeaten，
   * 補上 draws（平手）、currentStreak（目前連勝）、bestStreak（最高連勝）。
   * 注意：防竄改簽名只算 uid、能量幣、外觀和 wins，補欄位不會觸發誤判。
   */
  _normalizeStats(stats) {
    const s = stats || {};
    return {
      total: Number(s.total) || 0,
      wins: Number(s.wins) || 0,
      losses: Number(s.losses) || 0,
      draws: Number(s.draws) || 0,
      currentStreak: Number(s.currentStreak) || 0,
      bestStreak: Number(s.bestStreak) || 0,
      aiBeaten: {
        easy: !!(s.aiBeaten?.easy),
        normal: !!(s.aiBeaten?.normal),
        hard: !!(s.aiBeaten?.hard),
        nightmare: !!(s.aiBeaten?.nightmare)
      }
    };
  }

  _loadAccountsFromStorage() {
    try {
      const raw = safeGetItem(STORAGE_KEY_ACCOUNTS);
      if (raw) {
        const parsed = JSON.parse(raw);
        const defaultStarterSkins = ["skin_cyber_warrior", "skin_neon_shadow", "skin_pulse_enforcer"];

        for (const email in parsed) {
          if (parsed[email]) {
            parsed[email].stats = this._normalizeStats(parsed[email].stats);
            if (!Array.isArray(parsed[email].purchasedSkins)) {
              parsed[email].purchasedSkins = [];
            }
            if (!Array.isArray(parsed[email].skins)) {
              parsed[email].skins = [...defaultStarterSkins];
            }
            // 確保 3 套初始預設外觀都在
            defaultStarterSkins.forEach(sid => {
              if (!parsed[email].skins.includes(sid)) parsed[email].skins.push(sid);
            });
            // 雙向確保：purchasedSkins 內的所有造型都納入 skins，skins 內的所有非預設造型也都納入 purchasedSkins
            parsed[email].purchasedSkins.forEach(sid => {
              if (!parsed[email].skins.includes(sid)) parsed[email].skins.push(sid);
            });
            parsed[email].skins.forEach(sid => {
              if (!defaultStarterSkins.includes(sid) && !parsed[email].purchasedSkins.includes(sid)) {
                parsed[email].purchasedSkins.push(sid);
              }
            });
            // 穿戴外觀若未擁有則切回預設賽博武者
            if (!parsed[email].skins.includes(parsed[email].equippedSkin)) {
              parsed[email].equippedSkin = parsed[email].skins[0] || "skin_cyber_warrior";
            }
          }
        }
        return parsed;
      }
    } catch (e) {
      console.warn("Failed to parse saved accounts:", e);
    }

    // 不預載示範帳號：預載的 Gmail 會讓所有訪客共用並覆寫同一份雲端存檔，且可繞過 Google 登入
    const initialAccounts = {};

    safeSetItem(STORAGE_KEY_ACCOUNTS, JSON.stringify(initialAccounts));
    return initialAccounts;
  }

  _saveAccountsToStorage() {
    try {
      safeSetItem(STORAGE_KEY_ACCOUNTS, JSON.stringify(this.accounts));
    } catch (e) {
      console.error("Failed to persist accounts:", e);
    }
  }

  /**
   * 初始化系統：自動嘗試恢復前次登入（只讀本機）
   */
  init() {
    try {
      const lastSession = safeGetItem(STORAGE_KEY_CURRENT);
      if (lastSession) {
        const sessionData = JSON.parse(lastSession);
        if (sessionData.isGuest) {
          this.loginAsGuest(sessionData.user);
          return;
        } else if (sessionData.email) {
          const acc = this.accounts[sessionData.email] || sessionData.user;
          if (acc) {
            this.currentUser = acc;
            this.accounts[sessionData.email] = acc;
            antiCheat.verifySaveIntegrity(this.currentUser);
            this.currentUser.lastLogin = new Date().toISOString();
            this._saveAccountsToStorage();

            // 雲端同步已停用，這裡不再向外連線
            return;
          }
        }
      }
    } catch (e) {
      console.warn("Session resume failed, defaulting to first or guest:", e);
    }

    // 若無前次登入紀錄，初始為訪客身分，使開場能主動彈出登入授權儀供玩家輸入帳號
    this.loginAsGuest();
  }

  /**
   * 雲端存檔讀取（2026-11-22 改接 Firebase Firestore）。
   * 只有用 Google 登入（有 uid）才讀得到自己的 saves/{uid}；
   * 沒設定、沒登入、或雲端沒有存檔，都回傳 null（= 用本機進度）。
   */
  async fetchFromCloud(email) {
    try {
      const uid = this._firebaseUid || firebaseCurrentUid();
      if (!uid) return null;
      return await firebaseFetchSave(uid);
    } catch (e) {
      console.warn("Cloud fetch failed:", e);
      return null;
    }
  }

  /**
   * 雲端存檔寫入（Firebase Firestore saves/{uid}）。
   * 沒設定或沒用 Google 登入就回傳 false，進度照樣存在本機，不報錯。
   */
  async saveToCloud(userData) {
    try {
      if (!isFirebaseConfigured()) {
        this._setSyncState("idle", "雲端未設定（本機存檔）");
        return false;
      }
      const uid = this._firebaseUid || firebaseCurrentUid();
      if (!uid) return false;
      const ok = await firebaseUploadSave(uid, userData || this.currentUser);
      if (ok) this._setSyncState("synced", "已同步至雲端");
      return ok;
    } catch (e) {
      console.warn("Cloud save failed:", e);
      return false;
    }
  }

  /** 本機存檔後，排程把最新進度推上雲端（10 秒內多次存檔只推一次） */
  _scheduleCloudUpload() {
    if (!isFirebaseConfigured() || !(this._firebaseUid || firebaseCurrentUid())) return;
    if (this._cloudUploadTimer) clearTimeout(this._cloudUploadTimer);
    this._cloudUploadTimer = setTimeout(() => {
      this._cloudUploadTimer = null;
      this.saveToCloud(this.currentUser).catch(() => {});
    }, 10000);
  }

  /**
   * 智能合併演算法：確保任何裝置解鎖的造型與最高能量幣永遠不遺失
   */
  _mergeAccounts(cloud, local) {
    if (!cloud) return local;
    if (!local) return cloud;

    const cloudTime = new Date(cloud.updatedAt || 0).getTime();
    const localTime = new Date(local.updatedAt || 0).getTime();
    const defaultStarterSkins = ["skin_cyber_warrior", "skin_neon_shadow", "skin_pulse_enforcer"];

    // 購買紀錄與造型完整聯集（兩端購買或解鎖過之任何造型，100% 完整雙向繼承！）
    const cloudPurchased = Array.isArray(cloud.purchasedSkins) ? cloud.purchasedSkins : [];
    const localPurchased = Array.isArray(local.purchasedSkins) ? local.purchasedSkins : [];
    const cloudSkins = Array.isArray(cloud.skins) ? cloud.skins : [];
    const localSkins = Array.isArray(local.skins) ? local.skins : [];

    const mergedPurchased = Array.from(new Set([
      ...cloudPurchased,
      ...localPurchased,
      ...cloudSkins.filter(sid => !defaultStarterSkins.includes(sid)),
      ...localSkins.filter(sid => !defaultStarterSkins.includes(sid))
    ]));

    const allSkins = Array.from(new Set([
      ...defaultStarterSkins,
      ...cloudSkins,
      ...localSkins,
      ...mergedPurchased
    ]));

    // 當前穿戴外觀（優先遵從較新紀錄，且保證在擁有名單內）
    const newerAcc = cloudTime >= localTime ? cloud : local;
    let equipped = newerAcc.equippedSkin || cloud.equippedSkin || local.equippedSkin;
    if (!allSkins.includes(equipped)) {
      equipped = allSkins[0] || "skin_cyber_warrior";
    }

    // 能量幣與活動代幣：取兩端最大值，防止任何一方進度被覆蓋
    const credits = Math.max(Number(cloud.credits) || 0, Number(local.credits) || 0);
    const eventTokens = Math.max(Number(cloud.eventTokens) || 0, Number(local.eventTokens) || 0);

    // 戰績合併
    const stats = {
      total: Math.max(cloud.stats?.total || 0, local.stats?.total || 0),
      wins: Math.max(cloud.stats?.wins || 0, local.stats?.wins || 0),
      losses: Math.max(cloud.stats?.losses || 0, local.stats?.losses || 0),
      draws: Math.max(cloud.stats?.draws || 0, local.stats?.draws || 0),
      currentStreak: Number(newerAcc.stats?.currentStreak) || 0,
      bestStreak: Math.max(cloud.stats?.bestStreak || 0, local.stats?.bestStreak || 0),
      aiBeaten: {
        easy: !!(cloud.stats?.aiBeaten?.easy || local.stats?.aiBeaten?.easy),
        normal: !!(cloud.stats?.aiBeaten?.normal || local.stats?.aiBeaten?.normal),
        hard: !!(cloud.stats?.aiBeaten?.hard || local.stats?.aiBeaten?.hard),
        nightmare: !!(cloud.stats?.aiBeaten?.nightmare || local.stats?.aiBeaten?.nightmare)
      }
    };

    return {
      uid: cloud.uid || local.uid || ("CY-UID-" + Math.floor(100000 + Math.random() * 900000)),
      email: local.email || cloud.email,
      nickname: (local.nickname && local.nickname !== "量子先鋒") ? local.nickname : (cloud.nickname || local.nickname || "量子戰士"),
      avatar: cloud.avatar || local.avatar,
      credits: credits,
      eventTokens: eventTokens,
      purchasedSkins: mergedPurchased,
      skins: allSkins,
      equippedSkin: equipped,
      loadout: (Array.isArray(newerAcc.loadout) && newerAcc.loadout.length > 0) ? newerAcc.loadout : (cloud.loadout || local.loadout || ["SK-01", "SK-02", "SK-03", "SK-10", "SK-11"]),
      stats: stats,
      preferences: { ...(cloud.preferences || {}), ...(local.preferences || {}) },
      lastLogin: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }

  /**
   * 手動同步（Firebase 雙向同步）：抓雲端存檔，跟本機合併（取最大值、不遺失），再推回去。
   * 沒設定、沒用 Google 登入、或訪客帳號，都回傳失敗 + 原因。
   */
  async syncWithCloud(targetEmail = null) {
    if (!isFirebaseConfigured()) {
      return { success: false, reason: "雲端還沒設定：請先到 Firebase 開專案，把設定貼到 js/firebase-config.js（看 FIREBASE_SETUP.md）" };
    }
    if (this.isGuest || !this.currentUser || !this.currentUser.email || this.currentUser.email.includes("offline.local")) {
      return { success: false, reason: "訪客帳號無法同步雲端，請先用 Google 登入" };
    }
    const uid = this._firebaseUid || firebaseCurrentUid();
    if (!uid) {
      return { success: false, reason: "請先用 Google 登入（雲端存檔要登入才看得到，只填信箱登入不會同步）" };
    }

    this._setSyncState("syncing", "正在與雲端同步存檔");
    try {
      const remote = await this.fetchFromCloud();
      if (remote) {
        const merged = this._mergeAccounts(remote, this.currentUser);
        this.currentUser = merged;
        this.accounts[this.currentUser.email] = merged;
      }
      await this.saveToCloud(this.currentUser);
      this._saveAccountsToStorage();
      this._persistSession();
      this._setSyncState("synced", "已同步至雲端");
      return { success: true, user: this.currentUser, restoreSource: remote ? "cloud" : "local" };
    } catch (e) {
      console.warn("Cloud sync failed:", e);
      this._setSyncState("error", "雲端同步失敗，已保留本機進度");
      return { success: false, reason: "雲端同步失敗（網路或設定問題），進度還在本機： " + (e.message || e) };
    }
  }

  /**
   * 用 Google 登入（Firebase Auth 彈窗）：登入成功才有 uid，才能用雲端。
   * 登入後先抓雲端存檔跟本機合併，兩邊都不會丟。
   */
  async signInWithGoogle() {
    if (!isFirebaseConfigured()) {
      return { ok: false, reason: "not-configured" };
    }
    const res = await firebaseSignInWithGoogle();
    if (!res.ok) return res;
    this._firebaseUid = res.uid;
    const email = (res.email || "").trim().toLowerCase();
    if (!email) return { ok: false, reason: "no-email" };

    const login = await this.loginWithEmail(email, res.displayName || "");
    if (res.photoURL) {
      this.currentUser.avatar = res.photoURL;
      this._saveCurrent();
    }
    // 抓雲端合併（本機新帳號就直接推上去）
    try {
      const remote = await this.fetchFromCloud();
      if (remote) {
        const merged = this._mergeAccounts(remote, this.currentUser);
        this.currentUser = merged;
        this.accounts[email] = merged;
        this._saveAccountsToStorage();
        this._persistSession();
      }
      await this.saveToCloud(this.currentUser);
    } catch (e) {
      console.warn("Google login cloud merge failed (local progress kept):", e);
    }
    return { ok: true, user: this.currentUser, isNewUser: login.isNewUser, restoreSource: "cloud" };
  }

  /**
   * 頁面重整後：如果 Firebase 還記得登入，而且跟本機帳號是同一個信箱，
   * 就把 uid 接回來，背景默默同步一次（不跳提示）。
   */
  async restoreFirebaseSession() {
    try {
      if (!isFirebaseConfigured()) return false;
      const sess = await firebaseRestoreSession();
      if (!sess || !sess.uid || !sess.email) return false;
      if (!this.currentUser || !this.currentUser.email) return false;
      if (this.currentUser.email.toLowerCase() !== sess.email.toLowerCase()) return false;
      this._firebaseUid = sess.uid;
      this.syncWithCloud().catch(() => {});
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * 途徑一：手動輸入 Gmail 信箱（只讀本機存檔，雲端同步已停用）
   */
  async loginWithEmail(email, customNickname = "") {
    email = email.trim().toLowerCase();

    const localData = this.accounts[email] || null;
    let isNewUser = false;
    let restoreSource = "local";

    if (localData) {
      // 本機有紀錄：直接用本機進度
      restoreSource = "local";
      isNewUser = false;
      this.currentUser = localData;
      if (customNickname && customNickname.trim()) {
        this.currentUser.nickname = customNickname.trim().slice(0, 12);
      }
      this.currentUser.lastLogin = new Date().toISOString();
    } else {
      // 本機沒有：初次創建新帳號
      isNewUser = true;
      restoreSource = "new";
      const defaultNick = customNickname.trim() || email.split("@")[0];
      const newAccount = {
        uid: "CY-UID-" + Math.floor(100000 + Math.random() * 900000),
        email: email,
        nickname: defaultNick.slice(0, 12),
        avatar: "https://api.dicebear.com/7.x/bottts/svg?seed=" + encodeURIComponent(email),
        credits: 50000,
        eventTokens: 0,
        skins: [
          "skin_cyber_warrior", "skin_neon_shadow", "skin_pulse_enforcer"
        ],
        purchasedSkins: [],
        equippedSkin: "skin_cyber_warrior",
        loadout: ["SK-01", "SK-02", "SK-03", "SK-10", "SK-11"],
        stats: { total: 0, wins: 0, losses: 0, draws: 0, currentStreak: 0, bestStreak: 0, aiBeaten: { easy: false, normal: false, hard: false, nightmare: false } },
        preferences: { bgmVol: 0.4, sfxVol: 0.8, haptics: true },
        lastLogin: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      this.accounts[email] = newAccount;
      this.currentUser = newAccount;
    }

    this.isGuest = false;
    this._firebaseUid = null; // 只填信箱登入沒有 uid，雲端不連線
    this._persistSession();
    this._saveAccountsToStorage();
    this._setSyncState("idle", "已儲存於本機");

    return { user: this.currentUser, isNewUser, restoreSource };
  }

  /**
   * 途徑二：選擇電腦現有 Google 帳號清單一鍵切換
   */
  async switchAccount(email) {
    if (this.accounts[email]) {
      this.currentUser = this.accounts[email];
      this.currentUser.lastLogin = new Date().toISOString();
      this.isGuest = false;
      this._firebaseUid = null; // 切換帳號後要重新用 Google 登入才連雲端
      this._persistSession();
      this._saveAccountsToStorage();

      // 雲端同步已停用，帳號只存在本機
      return this.currentUser;
    }
    return null;
  }

  /**
   * 途徑三：訪客試玩體驗模式 (Guest Play Mode)
   */
  loginAsGuest(existingGuestData = null) {
    this.isGuest = true;
    this._firebaseUid = null;
    this.currentUser = existingGuestData || {
      uid: "CY-GUEST-" + Math.floor(1000 + Math.random() * 9000),
      email: "guest@offline.local",
      nickname: "訪客戰士",
      avatar: "https://api.dicebear.com/7.x/bottts/svg?seed=GuestStriker",
      credits: 50000,
      eventTokens: 0,
      skins: [
        "skin_cyber_warrior", "skin_neon_shadow", "skin_pulse_enforcer"
      ],
      purchasedSkins: [],
      equippedSkin: "skin_cyber_warrior",
      loadout: ["SK-01", "SK-02", "SK-03", "SK-10", "SK-11"],
      stats: { total: 0, wins: 0, losses: 0, draws: 0, currentStreak: 0, bestStreak: 0, aiBeaten: { easy: false, normal: false, hard: false, nightmare: false } },
      preferences: { bgmVol: 0.4, sfxVol: 0.8, haptics: true },
      lastLogin: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this._setSyncState("idle", "離線訪客模式");
    this._persistSession();
    return this.currentUser;
  }

  /**
   * 將訪客帳號綁定至真實 Gmail (資料無痛轉移，只存本機)
   */
  async bindGuestToEmail(email, nickname = "") {
    email = email.trim().toLowerCase();
    const isNew = !this.accounts[email];
    if (isNew) {
      this.currentUser.email = email;
      if (nickname.trim()) this.currentUser.nickname = nickname.trim().slice(0, 12);
      this.currentUser.isGuest = false;
      this.accounts[email] = { ...this.currentUser, updatedAt: new Date().toISOString() };
    } else {
      const existing = this.accounts[email];
      existing.credits += this.currentUser.credits;
      existing.stats = this._normalizeStats(existing.stats);
      const g = this._normalizeStats(this.currentUser.stats);
      existing.stats.total += g.total;
      existing.stats.wins += g.wins;
      existing.stats.losses += g.losses;
      existing.stats.draws += g.draws;
      existing.stats.bestStreak = Math.max(existing.stats.bestStreak, g.bestStreak);
      existing.stats.currentStreak = Math.max(existing.stats.currentStreak, g.currentStreak);
      this.currentUser = existing;
    }
    this.isGuest = false;
    this._persistSession();
    this._saveAccountsToStorage();
    await this.saveToCloud(this.currentUser);
    return this.currentUser;
  }

  /**
   * 取得所有本機已登記 Google 帳號卡片清單
   */
  getRegisteredAccountsList() {
    return Object.values(this.accounts).map(acc => ({
      email: acc.email,
      nickname: acc.nickname,
      avatar: acc.avatar,
      credits: acc.credits,
      lastLogin: acc.lastLogin || acc.updatedAt,
      isCurrent: !this.isGuest && this.currentUser && this.currentUser.email === acc.email
    }));
  }

  /**
   * 戰鬥獲勝/落敗經濟收益結算
   */
  recordBattleResult(won, difficulty = "normal", isAi = true, isDraw = false) {
    if (!this.currentUser) return { gained: 0, total: 0 };

    // 平手：+50 幣，記一場平手，連勝不中斷也不延長
    let gained = isDraw ? 50 : (won ? 350 : 120);
    if (won && (difficulty === "hard" || difficulty === "nightmare")) {
      gained += 200;
    }

    this.currentUser.credits += gained;
    this.currentUser.stats = this._normalizeStats(this.currentUser.stats);
    this.currentUser.stats.total++;
    if (isDraw) {
      this.currentUser.stats.draws++;
    } else if (won) {
      this.currentUser.stats.wins++;
      this.currentUser.stats.currentStreak++;
      this.currentUser.stats.bestStreak = Math.max(this.currentUser.stats.bestStreak, this.currentUser.stats.currentStreak);
      if (isAi && this.currentUser.stats.aiBeaten) {
        this.currentUser.stats.aiBeaten[difficulty] = true;
      }
    } else {
      this.currentUser.stats.losses++;
      this.currentUser.stats.currentStreak = 0;
    }

    this.currentUser.updatedAt = new Date().toISOString();
    this._saveCurrent();
    return { gained, total: this.currentUser.credits };
  }

  /**
   * 我的戰績：場次、勝敗平手、勝率、目前連勝、最高連勝
   */
  getMyStats() {
    const s = this._normalizeStats(this.currentUser?.stats);
    const winRate = s.total > 0 ? (s.wins / s.total) * 100 : 0;
    return { ...s, winRate };
  }

  /**
   * 本機排行榜：這台瀏覽器上登入過的帳號，依勝場排，勝場相同比勝率。
   * 雲端同步已停用，所以沒有全服排行——只有這台電腦的榜。
   * 訪客帳號不進榜（只存在工作階段裡）。
   */
  getLocalLeaderboard(limit = 10) {
    const rows = Object.values(this.accounts)
      .filter(acc => acc && acc.email && !String(acc.email).includes("offline.local"))
      .map(acc => {
        const s = this._normalizeStats(acc.stats);
        return {
          nickname: acc.nickname || "量子戰士",
          email: acc.email,
          avatar: acc.avatar || "",
          total: s.total,
          wins: s.wins,
          losses: s.losses,
          draws: s.draws,
          winRate: s.total > 0 ? (s.wins / s.total) * 100 : 0,
          currentStreak: s.currentStreak,
          bestStreak: s.bestStreak,
          isCurrent: !this.isGuest && this.currentUser && this.currentUser.email === acc.email
        };
      })
      .filter(r => r.total > 0)
      .sort((a, b) => (b.wins - a.wins) || (b.winRate - a.winRate) || (b.total - a.total) || (a.nickname.localeCompare(b.nickname, "zh-Hant")));
    return rows.slice(0, limit).map((r, i) => ({ rank: i + 1, ...r }));
  }

  equipSkin(skinId) {
    if (!this.currentUser) return false;
    if (!this.currentUser.skins.includes(skinId)) return false;
    this.currentUser.equippedSkin = skinId;
    this.currentUser.updatedAt = new Date().toISOString();
    this._saveCurrent();
    return true;
  }

  purchaseSkin(skinId, price) {
    if (!this.currentUser) return { success: false, reason: "未登入" };
    if (this.currentUser.skins.includes(skinId)) {
      return { success: false, reason: "已擁有此造型" };
    }
    if (this.currentUser.credits < price) {
      return { success: false, reason: "能量幣餘額不足（可領取每日戰備補給或進行對戰賺取能量幣）" };
    }
    this.currentUser.credits -= price;
    if (!Array.isArray(this.currentUser.purchasedSkins)) {
      this.currentUser.purchasedSkins = [];
    }
    if (!this.currentUser.purchasedSkins.includes(skinId)) {
      this.currentUser.purchasedSkins.push(skinId);
    }
    this.currentUser.skins.push(skinId);
    this.currentUser.equippedSkin = skinId;
    this.currentUser.updatedAt = new Date().toISOString();
    this._saveCurrent();
    return { success: true, remaining: this.currentUser.credits };
  }

  /**
   * 檢查當天是否可以領取戰備補給 (每日嚴格限領一次)
   */
  canClaimDailySupply() {
    const today = getTodayDateString();
    if (this.currentUser && this.currentUser.lastDailySupplyDate) {
      return this.currentUser.lastDailySupplyDate !== today;
    }
    const storedDate = safeGetItem("cyberstriker_daily_supply_date");
    if (storedDate === today) {
      return false;
    }
    return true;
  }

  /**
   * 領取每日戰備補給 (當天僅能領取 1 次，拿完隔日 00:00 才能再次領取)
   */
  claimDailySupply(amount = 1500) {
    if (!this.currentUser) return { success: false, reason: "未登入帳號" };
    const today = getTodayDateString();
    if (!this.canClaimDailySupply()) {
      return {
        success: false,
        reason: "今日戰備補給已領取完畢！每日僅限領取一次，請於明天再來領取！",
        nextReset: this.getTimeUntilNextDailyReset()
      };
    }

    this.currentUser.credits = (this.currentUser.credits || 0) + amount;
    this.currentUser.lastDailySupplyDate = today;
    safeSetItem("cyberstriker_daily_supply_date", today);
    this._saveCurrent();
    return {
      success: true,
      amount,
      newBalance: this.currentUser.credits,
      date: today
    };
  }

  /**
   * 計算距離隔日 00:00:00 重置剩餘時間
   */
  getTimeUntilNextDailyReset() {
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
    const diffMs = tomorrow - now;
    const hours = Math.floor(diffMs / (1000 * 60 * 60));
    const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    return `${hours} 小時 ${mins} 分鐘`;
  }

  updateLoadout(skillsArray) {
    if (Array.isArray(skillsArray) && skillsArray.length > 0) {
      safeSetItem('quantum_arena_last_loadout', JSON.stringify(skillsArray));
      if (this.currentUser) {
        this.currentUser.loadout = [...skillsArray];
        this.currentUser.updatedAt = new Date().toISOString();
        this._saveCurrent();
      }
    }
  }

  addCredits(amount) {
    // 防作弊：單次最多發放 5,000 幣，杜絕惡意控制台注入
    const num = Math.max(0, Math.min(5000, Number(amount) || 0));
    if (this.currentUser) {
      this.currentUser.credits = (Number(this.currentUser.credits) || 0) + num;
      this.currentUser.updatedAt = new Date().toISOString();
      this._saveCurrent();
      return this.currentUser.credits;
    }
    return 0;
  }

  savePreferences(prefs) {
    if (!this.currentUser) return;
    this.currentUser.preferences = { ...this.currentUser.preferences, ...prefs };
    this.currentUser.updatedAt = new Date().toISOString();
    this._saveCurrent();
  }

  /**
   * 存檔核心：寫入本機 localStorage（雲端同步已停用）
   */
  _saveCurrent() {
    if (this.currentUser) {
      this.currentUser.updatedAt = new Date().toISOString();
      // 數位簽名防篡改保護
      this.currentUser._sig = antiCheat.generateSaveSignature(this.currentUser);
    }

    if (!this.isGuest && this.currentUser && this.currentUser.email) {
      this.accounts[this.currentUser.email] = { ...this.currentUser };
      this._saveAccountsToStorage();
    }
    this._persistSession();
    // 有 Google 登入才排程上傳雲端；沒登入就只存本機
    this._scheduleCloudUpload();
  }

  _persistSession() {
    try {
      safeSetItem(STORAGE_KEY_CURRENT, JSON.stringify({
        isGuest: this.isGuest,
        email: this.currentUser ? this.currentUser.email : null,
        user: this.currentUser
      }));
    } catch (e) {
      console.error("Session write failed:", e);
    }
  }

  /**
   * 匯出萬用量子存檔代碼 (CY-SAVE-...)
   */
  exportSaveToken() {
    if (!this.currentUser) return "";
    try {
      const payload = JSON.stringify(this.currentUser);
      const b64 = utf8ToBase64(payload);
      return "CY-SAVE-" + b64;
    } catch (e) {
      console.error("Failed to export save token:", e);
      return "";
    }
  }

  /**
   * 導入萬用量子存檔代碼 (CY-SAVE-...)
   */
  async importSaveToken(tokenStr) {
    if (!tokenStr || !tokenStr.startsWith("CY-SAVE-")) {
      return { success: false, reason: "代碼格式無效，必須以 CY-SAVE- 開頭" };
    }

    try {
      const b64 = tokenStr.slice("CY-SAVE-".length).trim();
      const json = base64ToUtf8(b64);
      const imported = JSON.parse(json);

      if (!imported.email || !imported.skins) {
        return { success: false, reason: "代碼內容缺少必要遊戲欄位" };
      }

      const email = imported.email.toLowerCase();
      const existing = this.accounts[email] || null;
      const merged = this._mergeAccounts(imported, existing);

      this.accounts[email] = merged;
      this.currentUser = merged;
      this.isGuest = false;

      this._saveAccountsToStorage();
      this._persistSession();

      // 只存本機，不再上傳雲端
      return { success: true, user: merged };
    } catch (e) {
      console.error("Failed to parse save token:", e);
      return { success: false, reason: "存檔代碼解析失敗：" + e.message };
    }
  }

  exportDataJson() {
    return JSON.stringify(this.currentUser, null, 2);
  }

  importDataJson(jsonString) {
    try {
      const imported = JSON.parse(jsonString);
      if (!imported.email || !imported.uid) return false;

      const existing = this.accounts[imported.email];
      const merged = this._mergeAccounts(imported, existing);
      this.accounts[imported.email] = merged;
      this.currentUser = merged;
      this.isGuest = false;
      this._saveAccountsToStorage();
      this._persistSession();
      this.saveToCloud(merged).catch(console.warn);
      return true;
    } catch (e) {
      console.error("Failed to import data:", e);
      return false;
    }
  }
}

export const saveSystem = new SaveSystem();
