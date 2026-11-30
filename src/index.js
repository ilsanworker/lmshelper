function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "https://lms.hs.ac.kr").split(",").map(v => v.trim()).filter(Boolean);
  const permitted = allowed.includes(origin);
  return {"Access-Control-Allow-Origin": permitted ? origin : "null","Vary":"Origin","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Max-Age":"86400"};
}
function json(body,status=200,headers={}) {
  return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8",...headers}});
}
async function hash(value) {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
async function activities(env) {
  const rows=await env.DB.prepare(`SELECT id,category,lecture,title,date,created_at,updated_at FROM activities ORDER BY updated_at DESC LIMIT 300`).all();
  const state=await env.DB.prepare("SELECT value FROM sync_state WHERE key='last_sync'").first();
  return json({items:rows.results||[],last_sync:state?.value||null},200,{"Cache-Control":"no-store"});
}
async function sync(request,env) {
  const headers=corsHeaders(request.headers.get("Origin")||"",env);
  if(headers["Access-Control-Allow-Origin"]==="null") return json({error:"origin_not_allowed"},403,headers);
  if(!env.COLLECTOR_TOKEN||request.headers.get("Authorization")!==`Bearer ${env.COLLECTOR_TOKEN}`) return json({error:"unauthorized"},401,headers);
  let body; try{body=await request.json()}catch{return json({error:"invalid_json"},400,headers)}
  if(!Array.isArray(body.items)||body.items.length>300) return json({error:"invalid_items"},400,headers);
  const now=new Date().toISOString(),statements=[];
  for(const raw of body.items){
    const item={category:String(raw.category||"기타").slice(0,40),lecture:String(raw.lecture||"강의명 미상").slice(0,160),title:String(raw.title||"제목 없음").slice(0,300),date:String(raw.date||"").slice(0,100),source_key:String(raw.source_key||"").slice(0,500)};
    const id=await hash(item.source_key||[item.category,item.lecture,item.title,item.date].join("|"));
    statements.push(env.DB.prepare(`INSERT INTO activities(id,category,lecture,title,date,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,lecture=excluded.lecture,title=excluded.title,date=excluded.date,updated_at=excluded.updated_at`).bind(id,item.category,item.lecture,item.title,item.date,now,now));
  }
  if(statements.length) await env.DB.batch(statements);
  await env.DB.prepare(`INSERT INTO sync_state(key,value) VALUES('last_sync',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).bind(now).run();
  return json({ok:true,received:statements.length,synced_at:now},200,headers);
}
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(url.pathname==="/api/activities"&&request.method==="GET") return activities(env);
    if(url.pathname==="/api/sync"){
      if(request.method==="OPTIONS") return new Response(null,{status:204,headers:corsHeaders(request.headers.get("Origin")||"",env)});
      if(request.method==="POST") return sync(request,env);
      return json({error:"method_not_allowed"},405,{Allow:"POST, OPTIONS"});
    }
    return env.ASSETS.fetch(request);
  }
};
