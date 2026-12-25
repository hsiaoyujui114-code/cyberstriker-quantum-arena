// CyberStriker 全球排行榜後端（Cloudflare Worker + D1，2026-12-25）
//
// 部署在 Alan 的 Cloudflare 帳號：
//   Worker 名稱：cyberstriker-leaderboard
//   D1 資料庫：cyberstriker-leaderboard（表 players，binding 名稱 DB）
//   網址：https://cyberstriker-leaderboard.hsiaoyujui114.workers.dev
//
// API：
//   GET  /api/leaderboard?limit=50
//        → { ok:true, players:[{uid,name,wins,losses,draws,total,updated_at}, ...] }
//          排序：勝場多→勝率高→先達到的人在前
//   POST /api/score  { uid, name, wins, losses, draws }
//        → { ok:true, rank }（同一個 uid 會覆蓋更新自己的成績）
//
// 注意：成績是遊戲前端自己送上來的，沒有登入驗證，懂程式的人可以亂填。
// 之後要防作弊，再加帳號驗證或伺服器結算。

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

const WIN_RATE_SQL = "CAST(wins AS REAL) / MAX(1, wins + losses + draws)";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS });
    }

    if (url.pathname === "/api/leaderboard" && request.method === "GET") {
      const rawLimit = parseInt(url.searchParams.get("limit") || "50", 10);
      const limit = Math.min(100, Math.max(1, Number.isNaN(rawLimit) ? 50 : rawLimit));
      const { results } = await env.DB.prepare(
        `SELECT uid, name, wins, losses, draws,
                (wins + losses + draws) AS total, updated_at
           FROM players
          WHERE (wins + losses + draws) > 0
          ORDER BY wins DESC, ${WIN_RATE_SQL} DESC, updated_at ASC
          LIMIT ?`
      )
        .bind(limit)
        .all();
      return json({ ok: true, players: results });
    }

    if (url.pathname === "/api/score" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ ok: false, error: "bad json" }, 400);
      }
      const uid = String(body.uid || "").slice(0, 64);
      const name = String(body.name || "").trim().slice(0, 24);
      const wins = body.wins | 0;
      const losses = body.losses | 0;
      const draws = body.draws | 0;
      if (!uid || !name) {
        return json({ ok: false, error: "missing uid or name" }, 400);
      }
      if ([wins, losses, draws].some((n) => n < 0 || n > 100000)) {
        return json({ ok: false, error: "bad numbers" }, 400);
      }
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO players (uid, name, wins, losses, draws, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(uid) DO UPDATE SET
           name = excluded.name,
           wins = excluded.wins,
           losses = excluded.losses,
           draws = excluded.draws,
           updated_at = excluded.updated_at`
      )
        .bind(uid, name, wins, losses, draws, now)
        .run();

      const total = wins + losses + draws;
      const rankRow = await env.DB.prepare(
        `SELECT COUNT(*) + 1 AS rank
           FROM players
          WHERE (wins + losses + draws) > 0
            AND (wins > ?
                 OR (wins = ? AND ${WIN_RATE_SQL} > CAST(? AS REAL) / MAX(1, ?)))`
      )
        .bind(wins, wins, wins, total)
        .first();
      return json({ ok: true, rank: rankRow ? rankRow.rank : null });
    }

    return json({ ok: false, error: "not found" }, 404);
  },
};
