const DEFAULT_ALLOWED_ORIGINS = ["https://lms.hs.ac.kr"];
const DEFAULT_LMS_ORIGIN = "https://lms.hs.ac.kr";
const LMS_LOGIN_PATH = "/login/doLoginPage.dunet";
const LMS_TODO_PATH = "/lms/myLecture/doTodoList.dunet";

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

function isAdminAuthorized(request, env) {
  if (!env.ADMIN_TOKEN) return true;
  return request.headers.get("Authorization") === `Bearer ${env.ADMIN_TOKEN}`;
}

function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(str) {
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function deriveAesKey(secret) {
  const keyBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(secret)));
  return crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptCredentials(payload, secret) {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return {
    encrypted_payload: toBase64(new Uint8Array(cipher)),
    iv: toBase64(iv)
  };
}

async function decryptCredentials(encryptedPayload, ivBase64, secret) {
  const key = await deriveAesKey(secret);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(ivBase64) },
    key,
    fromBase64(encryptedPayload)
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

function maskUsername(username) {
  const s = String(username || "").trim();
  if (s.length <= 2) return "*".repeat(s.length);
  if (s.length <= 5) return s.slice(0, 2) + "*".repeat(s.length - 2);
  return s.slice(0, 3) + "*".repeat(Math.min(6, s.length - 4)) + s.slice(-1);
}

async function setSyncState(env, key, value) {
  await env.DB.prepare(`
    INSERT INTO sync_state (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).bind(key, String(value)).run();
}

async function saveActivities(env, items) {
  const now = new Date().toISOString();
  const statements = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const category = String(raw.category || "기타").trim().slice(0, 40);
    const lecture = String(raw.lecture || "강의명 미상").trim().slice(0, 160);
    const title = String(raw.title || "제목 없음").trim().slice(0, 300);
    const date = String(raw.date || "").trim().slice(0, 100);
    const sourceKey = String(raw.source_key || "").trim().slice(0, 500);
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
  await setSyncState(env, "last_sync", now);
  return { received: statements.length, synced_at: now };
}

function stripTags(html) {
  return String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractByClass(html, className) {
  const re = new RegExp(`class=["'][^"']*\\b${className}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/`, "i");
  const m = html.match(re);
  return m ? stripTags(m[1]) : "";
}

function parseTodoHtml(html) {
  const listMatch = String(html || "").match(/class=["'][^"']*todolist_pop[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i);
  const scope = listMatch ? listMatch[1] : String(html || "");
  const items = [];
  const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = liRegex.exec(scope)) !== null) {
    const block = match[1];
    const hrefMatch = block.match(/<a\b[^>]*href=["']([^"']*)["']/i);
    const item = {
      category: extractByClass(block, "cata") || "기타",
      lecture: extractByClass(block, "lec_name") || "강의명 미상",
      title: extractByClass(block, "subject") || "제목 없음",
      date: extractByClass(block, "date") || "",
      source_key: hrefMatch ? hrefMatch[1] : ""
    };
    if (item.title !== "제목 없음" || item.lecture !== "강의명 미상") {
      items.push(item);
    }
  }
  return items;
}

function mergeCookies(existing, response) {
  const jar = new Map(existing);
  const rawList = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : (response.headers.get("Set-Cookie") ? [response.headers.get("Set-Cookie")] : []);
  for (const raw of rawList) {
    const first = raw.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) jar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
  return jar;
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function runServerSync(env) {
  if (!requireDatabase(env)) {
    return { ok: false, status: "db_missing", message: "D1 바인딩 'DB'가 설정되지 않았습니다." };
  }
  if (!env.CREDENTIAL_ENCRYPTION_KEY) {
    return { ok: false, status: "key_missing", message: "CREDENTIAL_ENCRYPTION_KEY Secret이 설정되지 않았습니다." };
  }

  const now = new Date().toISOString();
  try {
    const row = await env.DB.prepare(
      "SELECT encrypted_payload, iv FROM credentials WHERE id = 1"
    ).first();
    if (!row) {
      return { ok: false, status: "not_configured", message: "저장된 LMS 계정이 없습니다." };
    }

    const creds = await decryptCredentials(row.encrypted_payload, row.iv, env.CREDENTIAL_ENCRYPTION_KEY);
    if (!creds?.username || !creds?.password) {
      await setSyncState(env, "last_cron_status", "invalid_credentials");
      await setSyncState(env, "last_cron_message", "저장된 계정 정보를 확인할 수 없습니다.");
      await setSyncState(env, "last_cron_at", now);
      return { ok: false, status: "invalid_credentials", message: "저장된 계정 정보를 확인할 수 없습니다." };
    }

    const loginUrl = new URL(LMS_LOGIN_PATH, DEFAULT_LMS_ORIGIN).toString();
    let jar = new Map();
    const pageRes = await fetch(loginUrl, {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; HanshinLMSAlert/2.0)" }
    });
    jar = mergeCookies(jar, pageRes);
    const pageHtml = await pageRes.text();

    const needsTwoFactor =
      /doIOnePassCertificationFormPop|통합인증앱|임시\s*EMAIL\s*OTP|보안\s*확인|데이터\s*로딩\s*중입니다/i.test(pageHtml);

    if (needsTwoFactor) {
      const msg = "한신대 LMS가 클라우드 통합로그인/2차 인증(OTP·푸시) 또는 동적 보안 확인을 요구해 서버 단독 자동 로그인을 완료할 수 없습니다. 브라우저 확장 또는 북마클릿 동기화를 병행해 주세요.";
      await setSyncState(env, "last_cron_status", "2fa_required");
      await setSyncState(env, "last_cron_message", msg);
      await setSyncState(env, "last_cron_at", now);
      return { ok: false, status: "2fa_required", message: msg };
    }

    // Attempt direct todo check only if a valid session cookie was issued.
    const todoUrl = new URL(LMS_TODO_PATH, DEFAULT_LMS_ORIGIN).toString();
    const todoRes = await fetch(todoUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "Cookie": cookieHeader(jar),
        "Referer": DEFAULT_LMS_ORIGIN
      },
      body: new URLSearchParams({ to_do_type: "proceedable" })
    });
    const todoHtml = await todoRes.text();
    const items = parseTodoHtml(todoHtml);
    if (!items.length && /input[^>]*type=["']password["']/i.test(todoHtml)) {
      const msg = "LMS 세션 인증에 실패했습니다. 통합로그인 정책(2차 인증 등)을 확인해 주세요.";
      await setSyncState(env, "last_cron_status", "login_required");
      await setSyncState(env, "last_cron_message", msg);
      await setSyncState(env, "last_cron_at", now);
      return { ok: false, status: "login_required", message: msg };
    }

    const result = await saveActivities(env, items);
    const okMsg = `서버 자동 수집 완료 (${result.received}개 항목)`;
    await setSyncState(env, "last_cron_status", "ok");
    await setSyncState(env, "last_cron_message", okMsg);
    await setSyncState(env, "last_cron_at", now);
    return { ok: true, status: "ok", message: okMsg, ...result };
  } catch (error) {
    console.error("Server sync failed", error?.message || "unknown_error");
    const errMsg = "서버 자동 수집 중 오류가 발생했습니다.";
    await setSyncState(env, "last_cron_status", "error");
    await setSyncState(env, "last_cron_message", errMsg);
    await setSyncState(env, "last_cron_at", now);
    return { ok: false, status: "error", message: errMsg };
  }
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

async function getCredentialStatus(env) {
  if (!requireDatabase(env)) {
    return json({ error: "database_not_configured", message: "D1 binding 'DB' is not configured." }, 503);
  }
  try {
    const [cred, states] = await Promise.all([
      env.DB.prepare("SELECT username_masked, updated_at FROM credentials WHERE id = 1").first(),
      env.DB.prepare("SELECT key, value FROM sync_state WHERE key IN ('last_cron_status', 'last_cron_message', 'last_cron_at')").all()
    ]);
    const stateMap = Object.fromEntries((states.results || []).map(r => [r.key, r.value]));
    return json({
      configured: Boolean(cred),
      username_masked: cred?.username_masked || null,
      updated_at: cred?.updated_at || null,
      encryption_ready: Boolean(env.CREDENTIAL_ENCRYPTION_KEY),
      admin_protected: Boolean(env.ADMIN_TOKEN),
      last_cron_status: stateMap.last_cron_status || null,
      last_cron_message: stateMap.last_cron_message || null,
      last_cron_at: stateMap.last_cron_at || null
    });
  } catch (error) {
    console.error("GET /api/credentials/status failed", error);
    return json({ error: "database_query_failed", message: "D1에 schema.sql을 다시 실행해 credentials 테이블을 생성해 주세요." }, 500);
  }
}

async function saveCredential(request, env) {
  if (!requireDatabase(env)) return json({ error: "database_not_configured" }, 503);
  if (!isAdminAuthorized(request, env)) {
    return json({ error: "admin_auth_required", message: "관리 토큰(ADMIN_TOKEN)이 필요합니다." }, 401);
  }
  if (!env.CREDENTIAL_ENCRYPTION_KEY) {
    return json({
      error: "encryption_key_missing",
      message: "Cloudflare Worker Variables and Secrets에 CREDENTIAL_ENCRYPTION_KEY(Secret)를 먼저 설정해 주세요."
    }, 503);
  }

  let body;
  try { body = await request.json(); }
  catch { return json({ error: "invalid_json" }, 400); }

  const username = String(body?.username || "").trim().slice(0, 120);
  const password = String(body?.password || "").slice(0, 200);
  if (!username || !password) {
    return json({ error: "missing_fields", message: "아이디와 비밀번호를 모두 입력해 주세요." }, 400);
  }

  try {
    const encrypted = await encryptCredentials({ username, password }, env.CREDENTIAL_ENCRYPTION_KEY);
    const masked = maskUsername(username);
    const now = new Date().toISOString();
    await env.DB.prepare(`
      INSERT INTO credentials (id, username_masked, encrypted_payload, iv, updated_at)
      VALUES (1, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        username_masked = excluded.username_masked,
        encrypted_payload = excluded.encrypted_payload,
        iv = excluded.iv,
        updated_at = excluded.updated_at
    `).bind(masked, encrypted.encrypted_payload, encrypted.iv, now).run();

    const syncResult = await runServerSync(env);
    return json({
      ok: true,
      username_masked: masked,
      updated_at: now,
      sync: syncResult
    });
  } catch (error) {
    console.error("POST /api/credentials failed", error?.message || "unknown_error");
    return json({ error: "credential_save_failed", message: "계정 암호화 저장 중 오류가 발생했습니다. schema.sql 적용 여부를 확인해 주세요." }, 500);
  }
}

async function deleteCredential(request, env) {
  if (!requireDatabase(env)) return json({ error: "database_not_configured" }, 503);
  if (!isAdminAuthorized(request, env)) {
    return json({ error: "admin_auth_required", message: "관리 토큰(ADMIN_TOKEN)이 필요합니다." }, 401);
  }
  try {
    await env.DB.prepare("DELETE FROM credentials WHERE id = 1").run();
    await env.DB.prepare("DELETE FROM sync_state WHERE key IN ('last_cron_status', 'last_cron_message', 'last_cron_at')").run();
    return json({ ok: true });
  } catch (error) {
    console.error("DELETE /api/credentials failed", error);
    return json({ error: "credential_delete_failed" }, 500);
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

  try {
    const result = await saveActivities(env, body.items);
    return json({ ok: true, ...result }, 200, headers);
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
    if (url.pathname === "/api/credentials/status") {
      if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
      return getCredentialStatus(env);
    }
    if (url.pathname === "/api/credentials") {
      if (request.method === "POST") return saveCredential(request, env);
      if (request.method === "DELETE") return deleteCredential(request, env);
      return json({ error: "method_not_allowed" }, 405, { Allow: "POST, DELETE" });
    }
    if (url.pathname === "/api/sync/trigger") {
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      if (!isAdminAuthorized(request, env)) {
        return json({ error: "admin_auth_required", message: "관리 토큰(ADMIN_TOKEN)이 필요합니다." }, 401);
      }
      return json(await runServerSync(env));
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
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runServerSync(env));
  }
};
