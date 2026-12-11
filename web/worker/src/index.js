// 『무정』 시연 페이지의 중계 Worker
//   GET  /health  → { neo4j, demo }        Neo4j가 켜져 있는지, 시연 모드가 열려 있는지
//   POST /cypher  → Neo4j 읽기 질의        접속 정보는 Worker 비밀 값에만 있음
//   POST /llm     → DeepSeek 호출 중계     ① 시연 모드: 접속 코드가 맞으면 Worker가 가진 키로  ② 방문자 키: 받은 키를 저장 없이 전달만
//   POST /admin/demo → 운영자가 시연 모드를 켜고 끔  운영자 비밀번호가 맞아야 함. 시연용 키는 KV에 만료 시간과 함께 두고 브라우저로 돌려주지 않음
// 비밀 값: ADMIN_PASSWORD(운영자 비밀번호), NEO4J_URI · NEO4J_USERNAME · NEO4J_PASSWORD (· NEO4J_DATABASE), STORED_DEEPSEEK_KEY(페이지에서 시연 모드를 켤 때 쓸 키. 켜기 전에는 쓰이지 않음), 워크플로로 켠 시연 모드일 때만 DEEPSEEK_API_KEY · DEMO_CODE · DEMO_UNTIL
const MODEL = 'deepseek-flash';
const FORBIDDEN = /\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP|LOAD|FOREACH|CALL)\b/i;
const MAX_TOKENS = 1000, MAX_CHARS = 60000;

const json = (obj, status, cors) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });

function corsFor(req, env) {
  const origin = req.headers.get('Origin') || '', allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin);
  return { ok, headers: ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Demo-Code, X-Admin-Password', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {} };
}

// 데이터베이스 이름: 정해 주지 않으면 'neo4j' → 주소의 첫 마디(인스턴스 ID) → 사용자 이름 순서로 있는 것을 찾아 기억함
const neo4jHost = env => env.NEO4J_URI.replace(/^[a-z0-9+]+:\/\//i, '').replace(/[:/].*$/, '');
let dbName = null;
async function runCypher(env, statement, parameters = {}, ms = 15000) {
  if (!env.NEO4J_URI || !env.NEO4J_USERNAME || !env.NEO4J_PASSWORD) return { ok: false, status: 503, error: 'Neo4j 접속 정보가 설정되지 않음' };
  const host = neo4jHost(env), names = dbName ? [dbName] : [...new Set([env.NEO4J_DATABASE, 'neo4j', host.split('.')[0], env.NEO4J_USERNAME].filter(Boolean))];
  let last = { ok: false, status: 503, error: 'Neo4j 데이터베이스를 찾지 못함' };
  for (const db of names) {
    let r;
    try {
      r = await fetch(`https://${host}/db/${db}/query/v2`, { method: 'POST', signal: AbortSignal.timeout(ms),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Basic ' + btoa(`${env.NEO4J_USERNAME}:${env.NEO4J_PASSWORD}`) },
        body: JSON.stringify({ statement, parameters, accessMode: 'Read' }) });
    } catch (e) { return { ok: false, status: 503, error: 'Neo4j에 닿지 않음(꺼져 있거나 멈춘 상태)' }; }
    const j = await r.json().catch(() => null);
    if (j?.errors?.some(e => /DatabaseNotFound/.test(e.code || ''))) continue;
    dbName = db;
    if (!r.ok || !j || j.errors?.length) return { ok: false, status: r.status >= 500 || !j ? 503 : 400, error: j?.errors?.[0]?.message || `Neo4j 응답 ${r.status}` };
    return { ok: true, fields: j.data?.fields || [], values: j.data?.values || [] };
  }
  return last;
}

let healthCache = { at: 0, neo4j: false };                 // 같은 Worker 인스턴스 안에서 30초 동안 다시 묻지 않음
async function neo4jUp(env) {
  if (Date.now() - healthCache.at < 30000) return healthCache.neo4j;
  const r = await runCypher(env, 'RETURN 1 AS ok', {}, 8000);
  healthCache = { at: Date.now(), neo4j: r.ok };
  return r.ok;
}

// 시연 모드의 상태: ① 워크플로가 넣은 비밀 값(DEEPSEEK_API_KEY · DEMO_CODE · DEMO_UNTIL) 또는 ② 운영자가 페이지에서 켠 것(KV의 'demo', 만료되면 KV가 스스로 지움)
let demoCache = { at: 0, value: null };
async function demoState(env, fresh = false) {
  const now = Date.now() / 1000;
  if (env.DEEPSEEK_API_KEY && env.DEMO_CODE && (!env.DEMO_UNTIL || now < Number(env.DEMO_UNTIL))) return { key: env.DEEPSEEK_API_KEY, code: env.DEMO_CODE, until: Number(env.DEMO_UNTIL) || null };
  if (!env.STATE) return null;
  if (!fresh && Date.now() - demoCache.at < 15000) return demoCache.value;
  let v = await env.STATE.get('demo', 'json');
  if (v && v.stored && !v.key) v = { ...v, key: env.STORED_DEEPSEEK_KEY || '' };   // 키를 KV에 두지 않고 Worker에 미리 넣어 둔 키를 씀
  if (v && !(v.key && v.code && now < v.until)) v = null;
  demoCache = { at: Date.now(), value: v };
  return v;
}
const adminReady = env => !!(env.STATE && env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.length >= 12);
function same(a, b) {                                      // 길이와 내용을 끝까지 견줌
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function handleLlm(req, env, cors) {
  const b = await req.json().catch(() => null);
  if (!b || !Array.isArray(b.messages) || !b.messages.length) return json({ error: 'messages가 필요함' }, 400, cors);
  const messages = b.messages.filter(m => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string').map(m => ({ role: m.role, content: m.content }));
  if (messages.reduce((n, m) => n + m.content.length, 0) > MAX_CHARS) return json({ error: '입력이 너무 김' }, 413, cors);
  const code = req.headers.get('X-Demo-Code'), auth = req.headers.get('Authorization') || '';
  let key;
  if (code) {
    const demo = await demoState(env);
    if (!demo) return json({ error: '시연 모드가 꺼져 있음' }, 403, cors);
    // 짧은 코드를 하나씩 대 보는 것을 막음: 10분에 20번 넘게 틀리면 그 10분 동안 시연 모드 호출을 모두 거절
    const slot = 'codefail:' + Math.floor(Date.now() / 600000), fails = env.STATE ? Number(await env.STATE.get(slot)) || 0 : 0;
    if (fails >= 20) return json({ error: '접속 코드를 여러 번 틀려 시연 모드가 잠시 잠김. 10분 뒤에 다시' }, 429, cors);
    if (!same(code, demo.code)) {
      if (env.STATE) await env.STATE.put(slot, String(fails + 1), { expirationTtl: 1200 });
      return json({ error: '접속 코드가 맞지 않음' }, 403, cors);
    }
    key = demo.key;
  } else if (/^Bearer\s+\S+/.test(auth)) key = auth.replace(/^Bearer\s+/, '');
  else return json({ error: 'API 키 또는 접속 코드가 필요함' }, 401, cors);
  // 모델 · 생각 끄기 · 출력 길이는 Worker가 정함(다른 모델로 바꿔 부를 수 없음)
  const body = { model: MODEL, messages, temperature: Math.min(Math.max(Number(b.temperature) || 0, 0), 1.5), max_tokens: Math.min(Number(b.max_tokens) || 900, MAX_TOKENS), thinking: { type: 'disabled' } };
  if (b.response_format?.type === 'json_object') body.response_format = { type: 'json_object' };
  let r;
  try { r = await fetch('https://api.deepseek.com/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) }); }
  catch (e) { return json({ error: 'DeepSeek에 닿지 않음' }, 502, cors); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: j.error?.message || `DeepSeek 응답 ${r.status}` }, r.status, cors);
  return json({ choices: [{ message: { content: j.choices?.[0]?.message?.content || '' } }], usage: j.usage || {} }, 200, cors);
}

// 운영자: 시연 모드 켜기 · 끄기 · 상태 보기. 비밀번호가 10분에 10번 넘게 틀리면 그 10분 동안 잠금
async function handleAdmin(req, env, cors) {
  if (!adminReady(env)) return json({ error: '운영자 기능이 설정되지 않음(ADMIN_PASSWORD 12글자 이상 · KV)' }, 503, cors);
  const slot = 'fail:' + Math.floor(Date.now() / 600000), fails = Number(await env.STATE.get(slot)) || 0;
  if (fails >= 10) return json({ error: '비밀번호를 여러 번 틀려 잠김. 10분 뒤에 다시' }, 429, cors);
  if (!same(req.headers.get('X-Admin-Password') || '', env.ADMIN_PASSWORD)) {
    await env.STATE.put(slot, String(fails + 1), { expirationTtl: 1200 });
    return json({ error: '운영자 비밀번호가 맞지 않음' }, 403, cors);
  }
  const b = await req.json().catch(() => ({})), now = Math.floor(Date.now() / 1000);
  if (b.action === 'on') {
    const key = String(b.key || '').trim(), code = String(b.code || '').trim(), hours = Number(b.hours) || 0;
    const stored = !key;                                 // 키 칸을 비우면 배포 때 저장소 비밀 값에서 넣어 둔 키를 씀
    if (stored && !env.STORED_DEEPSEEK_KEY) return json({ error: '넣어 둔 키가 없음: 저장소 비밀 값 DEEPSEEK_API_KEY를 넣고 Worker를 다시 배포하거나, 키를 직접 넣기' }, 400, cors);
    if (!stored && !/^sk-\S{10,}$/.test(key)) return json({ error: 'DeepSeek 키는 sk-로 시작하는 값' }, 400, cors);
    if (code.length < 4 || code.length > 64) return json({ error: '접속 코드는 4–64글자' }, 400, cors);
    if (!(hours >= 0.5 && hours <= 72)) return json({ error: '켜 둘 시간은 0.5–72' }, 400, cors);
    const until = now + Math.round(hours * 3600);
    await env.STATE.put('demo', JSON.stringify(stored ? { stored: true, code, until } : { key, code, until }), { expiration: until });
  } else if (b.action === 'off') await env.STATE.delete('demo');
  else if (b.action !== 'status') return json({ error: 'action은 on · off · status' }, 400, cors);
  demoCache = { at: 0, value: null };
  const d = await demoState(env, true);
  return json({ demo: !!d, until: d?.until || null, stored: !!env.STORED_DEEPSEEK_KEY, source: d ? (d.key === env.DEEPSEEK_API_KEY ? 'workflow' : 'admin') : null }, 200, cors);
}

async function handleCypher(req, env, cors) {
  const b = await req.json().catch(() => null), statement = b && typeof b.statement === 'string' ? b.statement.trim() : '';
  if (!statement || statement.length > 4000) return json({ error: '질의가 비었거나 너무 김' }, 400, cors);
  if (FORBIDDEN.test(statement)) return json({ error: '읽기 전용 질의만 받음' }, 400, cors);
  const r = await runCypher(env, statement, b.parameters && typeof b.parameters === 'object' ? b.parameters : {});
  if (!r.ok) return json({ error: r.error }, r.status, cors);
  return json({ fields: r.fields, values: r.values.slice(0, 200) }, 200, cors);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), c = corsFor(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: c.ok ? 204 : 403, headers: c.headers });
    if (req.method === 'GET' && url.pathname === '/health') return json({ neo4j: await neo4jUp(env), demo: !!(await demoState(env)), admin: adminReady(env) }, 200, c.headers);
    if (req.method !== 'POST') return json({ error: '없는 주소' }, 404, c.headers);
    if (!c.ok) return json({ error: '허용되지 않은 곳에서 온 요청' }, 403, {});
    if (url.pathname === '/llm') return handleLlm(req, env, c.headers);
    if (url.pathname === '/admin/demo') return handleAdmin(req, env, c.headers);
    if (url.pathname === '/cypher') return handleCypher(req, env, c.headers);
    return json({ error: '없는 주소' }, 404, c.headers);
  },
};
