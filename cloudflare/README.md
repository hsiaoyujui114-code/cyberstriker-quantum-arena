# CyberStriker 全球排行榜後端（Cloudflare）

2026-12-25 建立，部署在 Alan 的 Cloudflare 帳號（hsiaoyujui114@gmail.com），免費版。

## 有什麼

- **Worker**：`cyberstriker-leaderboard`
  網址：https://cyberstriker-leaderboard.hsiaoyujui114.workers.dev
- **D1 資料庫**：`cyberstriker-leaderboard`，表 `players`（uid、name、wins、losses、draws、updated_at）
- **workers.dev 子網域**：`hsiaoyujui114`（帳號共用，之後其他遊戲的後端也用這個）

## API

- `GET /api/leaderboard?limit=50`
  → `{ ok:true, players:[{uid,name,wins,losses,draws,total,updated_at}] }`
  排序：勝場多 → 勝率高 → 先達到的人在前。
- `POST /api/score`，body `{ uid, name, wins, losses, draws }`
  → `{ ok:true, rank }`。同一個 uid 會覆蓋更新自己的成績。

## 遊戲怎麼接

- `js/cloud_leaderboard.js`：送成績、抓榜單（8 秒逾時，失敗不丟錯）。
- 打完一場（非重播）自動送；打開排行榜分頁時先送自己目前的戰績再抓榜。
- 訪客模式不上榜（名字都是「訪客戰士」），登入帳號才上榜。
- 結算畫面會多顯示「全球排名第 N 名」。

## 注意

- 成績是遊戲前端自己送的，沒有登入驗證，懂程式的人可以亂填分數。
  之後要防作弊，再加帳號驗證或伺服器結算。
- 改了 `worker.js` 要重新部署：跑 `python3 cloudflare/deploy.py`
  （用 Muse 的 Cloudflare 連接部署，步驟都在裡面，重跑不會重複建資料庫）。
- 雲端存檔還是 Firebase 那條路（還沒開專案）；排行榜先用 Cloudflare，不用等 Firebase。
