export async function onRequestGet({ env }) {
  // 대시보드와 이 API는 Cloudflare Access로 보호하세요.
  const rows = await env.DB.prepare(
    `SELECT id, category, lecture, title, date, created_at, updated_at
     FROM activities ORDER BY updated_at DESC LIMIT 300`
  ).all();
  const state = await env.DB.prepare(
    "SELECT value FROM sync_state WHERE key='last_sync'"
  ).first();
  return Response.json(
    { items: rows.results || [], last_sync: state?.value || null },
    { headers: { "Cache-Control": "no-store" } }
  );
}
