// DeepSeek 호출. 기본은 방문자가 넣은 자기 키(브라우저 탭에만 보관). 시연 모드는 Worker가 가진 키를 접속 코드로 씀.
import { CONFIG } from './config.js';

export const S = {
  key: sessionStorage.getItem('mj_key') || '',        // 방문자 키: 탭을 닫으면 사라짐. 저장소 · 서버에 보내 두지 않음
  code: sessionStorage.getItem('mj_code') || '',      // 시연 접속 코드
  worker: { url: CONFIG.WORKER_URL.replace(/\/$/, ''), ok: false, neo4j: false, demo: false, admin: false, feedback: false, note: '' },
  direct: null,                                       // 브라우저 → DeepSeek 직접 호출이 되는지 (null = 아직 모름)
  usage: { calls: 0, miss: 0, hit: 0, out: 0 },
};
export function setKey(k) { S.key = k.trim(); S.key ? sessionStorage.setItem('mj_key', S.key) : sessionStorage.removeItem('mj_key'); S.direct = null; }
export function setCode(c) { S.code = c.trim(); S.code ? sessionStorage.setItem('mj_code', S.code) : sessionStorage.removeItem('mj_code'); }
export const llmMode = () => S.key ? 'own' : (S.code && S.worker.demo ? 'demo' : 'none');

export async function checkWorker() {
  const w = S.worker;
  if (!w.url) { w.note = 'Worker 주소가 설정되지 않음'; return w; }
  try {
    const r = await fetch(w.url + '/health', { signal: AbortSignal.timeout(20000) });
    const j = await r.json();
    Object.assign(w, { ok: true, neo4j: !!j.neo4j, demo: !!j.demo, admin: !!j.admin, feedback: !!j.feedback, note: j.note || '' });
  } catch (e) { Object.assign(w, { ok: false, neo4j: false, demo: false, note: 'Worker에 닿지 않음' }); }
  return w;
}

// 운영자: 시연 모드 켜기 · 끄기 · 상태. 비밀번호와 키는 이 호출에만 쓰고 브라우저에 저장하지 않음
export async function adminDemo(password, body) {
  const r = await fetch(S.worker.url + '/admin/demo', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('요청 실패 ' + r.status));
  return j;
}

// 익명 의견 남기기: Worker가 이 저장소의 GitHub 이슈로 올림. 키 · 접속 코드는 보내지 않음
export async function sendFeedback(body) {
  const r = await fetch(S.worker.url + '/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('보내지 못함 ' + r.status));
  return j;
}

export async function cypher(statement, parameters = {}) {     // Neo4j 읽기 질의 → [{열: 값}]
  if (!S.worker.neo4j) throw new Error('Neo4j가 꺼져 있음');
  const r = await fetch(S.worker.url + '/cypher', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ statement, parameters }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('Neo4j 질의 실패 ' + r.status));
  return { cols: j.fields || [], rows: (j.values || []).map(v => Object.fromEntries((j.fields || []).map((f, i) => [f, v[i]]))) };
}

async function post(url, headers, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || ('LLM 호출 실패 ' + r.status));
  return j;
}

export async function llm(messages, { temperature = 0.3, max_tokens = 900, json = false } = {}) {
  const body = { model: CONFIG.MODEL, messages, temperature, max_tokens, thinking: { type: 'disabled' } };
  if (json) body.response_format = { type: 'json_object' };
  const mode = llmMode(); let j;
  if (mode === 'none') throw new Error('DeepSeek API 키를 먼저 넣어 주세요(오른쪽 위 설정).');
  if (mode === 'demo') { try { j = await post(S.worker.url + '/llm', { 'X-Demo-Code': S.code }, body); } catch (e) { if (/접속 코드가 맞지/.test(e.message)) setCode(''); throw e; } }   // 틀린 코드는 지워서 위쪽 칸이 다시 나오게
  else {
    if (S.direct !== false) {
      try { j = await post(CONFIG.DEEPSEEK_URL, { Authorization: 'Bearer ' + S.key }, body); S.direct = true; }
      catch (e) { if (!(e instanceof TypeError) || !S.worker.ok) { if (e instanceof TypeError) throw new Error('브라우저에서 DeepSeek에 직접 닿지 못했고(CORS 또는 네트워크), 거쳐 갈 Worker도 없음'); throw e; } S.direct = false; }
    }
    if (!j) j = await post(S.worker.url + '/llm', { Authorization: 'Bearer ' + S.key }, body);   // 직접 호출이 막히면 Worker를 거침(키는 저장하지 않고 전달만)
  }
  const u = j.usage || {}, hit = u.prompt_cache_hit_tokens || 0;
  S.usage.calls++; S.usage.hit += hit; S.usage.miss += (u.prompt_tokens || 0) - hit; S.usage.out += u.completion_tokens || 0;
  const text = j.choices?.[0]?.message?.content || '';
  if (!json) return text;
  try { return JSON.parse(text); } catch { const m = /\{[\s\S]*\}/.exec(text); try { return m ? JSON.parse(m[0]) : {}; } catch { return {}; } }
}

// 어림 비용(달러): 비싼 시간대 값으로 계산 → 실제 청구는 이보다 같거나 적음
export const cost = () => (S.usage.miss * 0.30 + S.usage.hit * 0.006 + S.usage.out * 1.20) / 1e6;
