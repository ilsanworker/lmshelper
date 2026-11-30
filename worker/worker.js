const HEADERS = {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"};
const json = (body,status=200,headers={}) => new Response(JSON.stringify(body),{status,headers:{...HEADERS,...headers}});
function cors(request,env){
  const origin=request.headers.get("Origin")||"";
  const allowed=(env.ALLOWED_ORIGINS||"").split(",").map(v=>v.trim()).filter(Boolean);
  return {"Access-Control-Allow-Origin":allowed.includes(origin)?origin:"null","Vary":"Origin","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Max-Age":"86400"};
}
function auth(req,secret){return Boolean(secret)&&req.headers.get("Authorization")==="Bearer "+secret}
async function digest(value){const data=new TextEncoder().encode(value);const hash=await crypto.subtle.digest("SHA-256",data);return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("")}
export default {async fetch(request,env){
 const ch=cors(request,env);if(request.method==="OPTIONS")return new Response(null,{status:204,headers:ch});
 const url=new URL(request.url);
 if(url.pathname==="/api/health"&&request.method==="GET")return json({ok:true,name:"Hanshin LMS Alert"},200,ch);
 if(url.pathname==="/api/sync"&&request.method==="POST"){
  if(!auth(request,env.COLLECTOR_TOKEN))return json({error:"unauthorized"},401,ch);
  let body;try{body=await request.json()}catch{return json({error:"invalid_json"},400,ch)}
  if(!Array.isArray(body.items)||body.items.length>300)return json({error:"invalid_items"},400,ch);
  const now=new Date().toISOString(),batch=[];
  for(const raw of body.items){
   const item={category:String(raw.category||"기타").slice(0,40),lecture:String(raw.lecture||"강의명 미상").slice(0,160),title:String(raw.title||"제목 없음").slice(0,300),date:String(raw.date||"").slice(0,100),source_key:String(raw.source_key||"").slice(0,500)};
   const id=await digest(item.source_key||[item.category,item.lecture,item.title,item.date].join("|"));
   batch.push(env.DB.prepare(`INSERT INTO activities(id,category,lecture,title,date,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,lecture=excluded.lecture,title=excluded.title,date=excluded.date,updated_at=excluded.updated_at`)
    .bind(id,item.category,item.lecture,item.title,item.date,now,now));
  }
  if(batch.length)await env.DB.batch(batch);
  await env.DB.prepare(`INSERT INTO sync_state(key,value) VALUES('last_sync',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).bind(now).run();
  return json({ok:true,received:batch.length,synced_at:now},200,ch);
 }
 if(url.pathname==="/api/activities"&&request.method==="GET"){
  if(!auth(request,env.DASHBOARD_TOKEN))return json({error:"unauthorized"},401,ch);
  const rows=await env.DB.prepare("SELECT id,category,lecture,title,date,created_at,updated_at FROM activities ORDER BY updated_at DESC LIMIT 300").all();
  const state=await env.DB.prepare("SELECT value FROM sync_state WHERE key='last_sync'").first();
  return json({items:rows.results||[],last_sync:state?.value||null},200,ch);
 }
 return json({error:"not_found"},404,ch);
}};