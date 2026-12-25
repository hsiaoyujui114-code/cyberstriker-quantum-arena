# CyberStriker 雲端存檔設定（Firebase，約 10 分鐘）

舊的雲端（kvdb.io 公開 bucket）沒有密碼，知道網址的人就能讀寫任何人的存檔，
所以 2026-11-22 拿掉了。現在改接 Firebase：玩家用 Google 帳號登入，
每個人只能讀寫自己的存檔（`saves/{uid}`），免費額度對這個遊戲來說夠用，
不用自己架 server。

## 1. 開 Firebase 專案

1. 到 [console.firebase.google.com](https://console.firebase.google.com)，用 Google 帳號登入。
2. 「新增專案」，名字隨便（例如 `cyberstriker-save`），Google Analytics 關掉也可以。
3. 左邊選「Firestore Database」→「建立資料庫」→ 正式版模式 → 位置選 `asia-east1`（台灣最近）。

## 2. 開 Google 登入

左邊選「Authentication」→「登入方式」→ 啟用 `Google`。

## 3. 貼規則

左邊 Firestore Database →「規則」頁面，把倉庫根目錄 `firestore.rules` 的內容整份貼上去取代原本的規則，按「發布」。

## 4. 貼設定到程式碼

1. 左邊「專案設定」（齒輪）→「你的應用程式」→ 新增網頁應用程式（`</>`），名字隨便。
2. 它會給你一段 `firebaseConfig`，把裡面的值貼到 `js/firebase-config.js`，把 `FIREBASE_CONFIG = null` 換掉。
3. 重新打包：`npm run build`（會產生新的 `js/bundle.js`），推上 GitHub。

完成後：玩家按「用 Google 登入並同步雲端」，進度就會同步到雲端；
只填信箱登入的話，進度還是只存在那台電腦，不會同步。
換電腦時用同一個 Google 帳號登入，進度會自動合併回來（兩邊取最大值，不會遺失）。
`CY-SAVE-` 存檔代碼還是可以用，當作備用搬移方法。

## 注意

- `firebaseConfig` 裡的 apiKey 是公開識別碼，放進公開倉庫沒關係，真正的安全靠 `firestore.rules`。
- 免費額度（Spark）：每天 5 萬次讀取、2 萬次寫入。遊戲是打完一場才上傳一次（10 秒內多次存檔只推一次），遠遠用不完。
