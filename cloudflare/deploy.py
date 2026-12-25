#!/usr/bin/env python3
"""Deploy CyberStriker leaderboard backend to Alan's Cloudflare account.

Steps (idempotent where possible):
1. Ensure a workers.dev subdomain exists (hsiaoyujui114, fallback hsiaoyujui114-code).
2. Ensure D1 database 'cyberstriker-leaderboard' exists; create players table.
3. Upload Worker 'cyberstriker-leaderboard' with D1 binding DB.
4. Enable the workers.dev route for the script.
Prints the execute result JSON.
"""
import json
import subprocess
import sys
from pathlib import Path

WORKER_CODE = Path(
    "~/workspace/github-staging/cyberstriker-quantum-arena/cloudflare/worker.js"
).expanduser().read_text(encoding="utf-8")

EXECUTE_JS = r"""
async () => {
  const log = [];
  const acct = accountId;

  // 1. workers.dev subdomain
  let subdomain = null;
  try {
    const s = await cloudflare.request({ method: "GET", path: `/accounts/${acct}/workers/subdomain` });
    subdomain = s.result && s.result.subdomain;
    log.push("subdomain exists: " + subdomain);
  } catch (e) {
    log.push("no subdomain yet (" + e.message.slice(0, 80) + ")");
  }
  if (!subdomain) {
    for (const candidate of ["hsiaoyujui114", "hsiaoyujui114-code"]) {
      try {
        const s = await cloudflare.request({
          method: "PUT",
          path: `/accounts/${acct}/workers/subdomain`,
          body: { subdomain: candidate },
        });
        subdomain = s.result.subdomain;
        log.push("subdomain created: " + subdomain);
        break;
      } catch (e) {
        log.push("subdomain " + candidate + " failed: " + e.message.slice(0, 160));
      }
    }
  }
  if (!subdomain) {
    return { ok: false, step: "subdomain", log };
  }

  // 2. D1 database
  const list = await cloudflare.request({ method: "GET", path: `/accounts/${acct}/d1/database` });
  let db = (list.result || []).find((d) => d.name === "cyberstriker-leaderboard");
  if (db) {
    log.push("d1 exists: " + db.uuid);
  } else {
    const created = await cloudflare.request({
      method: "POST",
      path: `/accounts/${acct}/d1/database`,
      body: { name: "cyberstriker-leaderboard" },
    });
    db = created.result;
    log.push("d1 created: " + db.uuid);
  }

  // 3. table
  await cloudflare.request({
    method: "POST",
    path: `/accounts/${acct}/d1/database/${db.uuid}/query`,
    body: {
      sql: "CREATE TABLE IF NOT EXISTS players (uid TEXT PRIMARY KEY, name TEXT NOT NULL, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)",
    },
  });
  log.push("table players ready");

  // 4. upload worker
  const code = __WORKER_CODE__;
  const metadata = {
    main_module: "worker.js",
    compatibility_date: "2025-01-01",
    bindings: [{ type: "d1", name: "DB", id: db.uuid }],
  };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("worker.js", new Blob([code], { type: "application/javascript+module" }), "worker.js");
  await cloudflare.request({
    method: "PUT",
    path: `/accounts/${acct}/workers/scripts/cyberstriker-leaderboard`,
    body: form,
  });
  log.push("worker uploaded");

  // 5. enable workers.dev route
  await cloudflare.request({
    method: "POST",
    path: `/accounts/${acct}/workers/scripts/cyberstriker-leaderboard/subdomain`,
    body: { enabled: true },
  });
  log.push("workers.dev route enabled");

  return {
    ok: true,
    subdomain,
    dbUuid: db.uuid,
    url: `https://cyberstriker-leaderboard.${subdomain}.workers.dev`,
    log,
  };
}
""".replace("__WORKER_CODE__", json.dumps(WORKER_CODE))

args = json.dumps({"code": EXECUTE_JS})
proc = subprocess.run(
    ["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", args],
    capture_output=True,
    text=True,
    timeout=300,
)
print(proc.stdout)
if proc.returncode != 0:
    print("STDERR:", proc.stderr, file=sys.stderr)
sys.exit(proc.returncode)
