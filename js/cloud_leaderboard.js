// 全球排行榜（Cloudflare Worker + D1，2026-12-25）
//
// 後端程式在倉庫的 cloudflare/worker.js，部署在 Alan 的 Cloudflare 帳號。
// 所有人打開遊戲看到的是同一個榜：打完一場自動把戰績送上去，
// 打開排行榜分頁時也會先送一次自己目前的戰績再抓榜單。
// 訪客模式不上榜（名字都是「訪客戰士」，分不出誰是誰），登入帳號才上榜。
// 連不上後端時回傳失敗，畫面會老實顯示連不上，不會假裝有資料。

export const LEADERBOARD_API =
  "https://cyberstriker-leaderboard.hsiaoyujui114.workers.dev";

const TIMEOUT_MS = 8000;

async function fetchJson(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(LEADERBOARD_API + path, {
      ...options,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 把自己的戰績送上全球榜。成功回 { ok:true, rank }，失敗回 { ok:false }。
export async function submitCloudScore({ uid, name, wins, losses, draws }) {
  if (!uid || !name) return { ok: false };
  const data = await fetchJson("/api/score", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uid, name, wins, losses, draws }),
  });
  if (!data || !data.ok) return { ok: false };
  return { ok: true, rank: data.rank ?? null };
}

// 抓全球榜前 limit 名。成功回玩家陣列，失敗回 null（跟「榜上沒人」的空陣列分開）。
export async function fetchCloudLeaderboard(limit = 50) {
  const data = await fetchJson(`/api/leaderboard?limit=${limit}`);
  if (!data || !data.ok || !Array.isArray(data.players)) return null;
  return data.players;
}
