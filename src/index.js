const DEFAULT_ALLOWED_ORIGINS = ["https://lms.hs.ac.kr"];

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS.join(","))
    .split(",").map(value => value.trim()).filter(Boolean);
}

function corsHeaders(origin, env) {
  const allowed = allowedOrigins(env);
  const permitted = Boolean(origin) && allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": permitted ? origin : "null",
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400"
  };
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function requireDatabase(env) {
  return env.DB && typeof env.DB.prepare === "function";
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function getActivities(env) {
  if (!requireDatabase(env)) {
    return json({ error: "database_not_configured", message: "D1 binding 'DB' is not configured for this Worker." }, 503);
  }
  try {
    const [rows, state] = await Promise.all([
      env.DB.prepare("SELECT id, category, lecture, title, date, created_at, updated_at FROM activities ORDER BY updated_at DESC LIMIT 300").all(),
      env.DB.prepare("SELECT value FROM sync_state WHERE key = 'last_sync'").first()
    ]);
    return json({ items: rows.results || [], last_sync: state?.value || null });
  } catch (error) {
    console.error("GET /api/activities failed", error);
    return json({ error: "database_query_failed", message: "D1 tables may be missing. Run schema.sql in the D1 console." }, 500);
  }
}

async function postSync(request, env) {
  const origin = request.headers.get("Origin") || "";
  const headers = corsHeaders(origin, env);
  if (!origin || headers["Access-Control-Allow-Origin"] === "null") {
    return json({ error: "origin_not_allowed" }, 403, headers);
  }
  if (!env.COLLECTOR_TOKEN) return json({ error: "collector_token_not_configured" }, 503, headers);
  if (request.headers.get("Authorization") !== `Bearer ${env.COLLECTOR_TOKEN}`) {
    return json({ error: "unauthorized" }, 401, headers);
  }
  if (!requireDatabase(env)) return json({ error: "database_not_configured" }, 503, headers);

  let body;
  try { body = await request.json(); }
  catch { return json({ error: "invalid_json" }, 400, headers); }
  if (!body || !Array.isArray(body.items) || body.items.length > 300) {
    return json({ error: "invalid_items", message: "items must be an array with at most 300 entries." }, 400, headers);
  }

  const now = new Date().toISOString();
  try {
    const statements = [];
    for (const raw of body.items) {
      if (!raw || typeof raw !== "object") continue;
      const category = String(raw.category || "기타").trim().slice(0, 40);
      const lecture = String(raw.lecture || "강의명 미상").trim().slice(0, 160);
      const title = String(raw.title || "제목 없음").trim().slice(0, 300);
      const date = String(raw.date || "").trim().slice(0, 100);
      const sourceKey = String(raw.source_key || "").trim().slice(0, 500);
      // Include visible fields so repeated/empty LMS hrefs do not collapse unrelated entries.
      const id = await sha256([sourceKey, category, lecture, title, date].join("\u001f"));
      statements.push(env.DB.prepare(`
        INSERT INTO activities (id, category, lecture, title, date, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          category = excluded.category,
          lecture = excluded.lecture,
          title = excluded.title,
          date = excluded.date,
          updated_at = excluded.updated_at
      `).bind(id, category, lecture, title, date, now, now));
    }
    if (statements.length) await env.DB.batch(statements);
    await env.DB.prepare(`
      INSERT INTO sync_state (key, value) VALUES ('last_sync', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).bind(now).run();
    return json({ ok: true, received: statements.length, synced_at: now }, 200, headers);
  } catch (error) {
    console.error("POST /api/sync failed", error);
    return json({ error: "database_write_failed", message: "Check that schema.sql has been executed and D1 is bound as DB." }, 500, headers);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/activities") {
      if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      return getActivities(env);
    }
    if (url.pathname === "/api/sync") {
      if (request.method === "OPTIONS") {
        const origin = request.headers.get("Origin") || "";
        const headers = corsHeaders(origin, env);
        return new Response(null, { status: origin && headers["Access-Control-Allow-Origin"] !== "null" ? 204 : 403, headers });
      }
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { Allow: "POST, OPTIONS" });
      return postSync(request, env);
    }
    return env.ASSETS.fetch(request);
  }
};
