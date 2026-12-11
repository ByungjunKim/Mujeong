// 그래프 도구(노트 4번 칸)와 Text2Cypher(13주차 실습 B). Neo4j가 켜져 있으면 Cypher로, 꺼져 있으면 CSV에서 같은 값을 계산.
import { D, norm, label } from './data.js';
import { S, cypher, llm } from './llm.js';
import { embedQ, dot, sparseU } from './search.js';

export function findPerson(s) {
  if (!s) return null; const n = norm(s); if (!n) return null;
  for (const exact of [true, false]) for (const r of D.PERSON) {
    const names = [r.name, ...r.aliases.split('|')].filter(Boolean).map(norm);
    if (exact ? names.includes(n) : names.some(x => x.length > 1 && (x.includes(n) || n.includes(x)))) return r.id;
  }
  return null;
}
const table = (cols, rows, extra = {}) => ({ cols, rows, ...extra });
export const tableText = t => [t.cols.join('\t'), ...t.rows.map(r => t.cols.map(c => r[c]).join('\t'))].join('\n');

async function viaNeo4j(stmt, params, fallback) {
  if (S.worker.neo4j) { try { const t = await cypher(stmt, params); if (t.rows.length) return { ...t, via: 'Neo4j', cypher: stmt }; } catch (e) { /* 아래 CSV 계산으로 */ } }
  return { ...fallback(), via: 'CSV' };
}

export function speakersCSV(n = 5) {
  const t = new Map();
  for (const u of D.U) for (const w of u.who) { if (!D.NAME.has(w)) continue; const r = t.get(w) || { 인물: D.NAME.get(w), 말: 0, 속마음: 0, 합: 0 }; r[u.kind]++; r.합++; t.set(w, r); }
  return table(['인물', '말', '속마음', '합'], [...t.values()].sort((a, b) => b.합 - a.합).slice(0, n));
}
export const toolSpeakers = (n = 5) => viaNeo4j(
  "MATCH (p:Person)-[r:SAYS|THINKS]->(u:Utterance) RETURN p.name AS 인물, sum(CASE WHEN type(r) = 'SAYS' THEN 1 ELSE 0 END) AS 말, sum(CASE WHEN type(r) = 'THINKS' THEN 1 ELSE 0 END) AS 속마음, count(u) AS 합 ORDER BY 합 DESC LIMIT toInteger($n)",
  { n }, () => speakersCSV(n));

export function cooccurCSV(pid, n = 5) {
  const c = new Map();
  for (const para of D.parasOf.get(pid) || []) for (const o of D.personsIn.get(para) || []) if (o !== pid) c.set(o, (c.get(o) || 0) + 1);
  return table(['인물', '함께 나온 문단 수'], [...c].sort((a, b) => b[1] - a[1]).slice(0, n).map(([i, v]) => ({ 인물: D.NAME.get(i) || i, '함께 나온 문단 수': v })));
}
export const toolCooccur = (pid, n = 5) => viaNeo4j(
  'MATCH (:Person {id: $id})-[:MENTIONED_IN]->(para:Paragraph)<-[:MENTIONED_IN]-(b:Person) WHERE b.id <> $id RETURN b.name AS 인물, count(DISTINCT para) AS `함께 나온 문단 수` ORDER BY `함께 나온 문단 수` DESC LIMIT toInteger($n)',
  { id: pid, n }, () => cooccurCSV(pid, n));

export function talkAboutCSV(a, b, n = 6) {
  const ids = D.refersTo.get(b) || new Set(), m = D.U.filter(u => u.who.includes(a) && ids.has(u.id));
  return table(['근거', '말 · 속마음', '발화'], m.slice(0, n).map(u => ({ 근거: label(u.paragraph), '말 · 속마음': u.kind, 발화: u.text.slice(0, 90) })), { count: m.length });
}
export async function toolTalkAbout(a, b, n = 6) {
  const t = await viaNeo4j(
    "MATCH (:Person {id: $a})-[r:SAYS|THINKS]->(u:Utterance)-[:REFERS_TO]->(:Person {id: $b}) MATCH (u)-[:IN]->(para:Paragraph) WITH DISTINCT u, r, para ORDER BY para.order LIMIT toInteger($n) RETURN para.id AS 근거, CASE type(r) WHEN 'SAYS' THEN '말' ELSE '속마음' END AS `말 · 속마음`, substring(u.text, 0, 90) AS 발화",
    { a, b, n }, () => talkAboutCSV(a, b, n));
  if (t.via === 'Neo4j') for (const r of t.rows) r.근거 = label(r.근거);
  return t;
}

// 어떤 말을 누가 했는지: 글자가 그대로 들어 있는 발화, 없으면 뜻(또는 글자 조각)이 가까운 발화. 글자 대조라서 늘 브라우저에서 계산.
export async function toolWhoSaid(quote) {
  const n = norm(quote); let m = n ? D.U.filter(u => norm(u.text).includes(n)) : [], how = '글자 그대로';
  if (!m.length) {
    const qv = await embedQ(quote); let sc;
    if (qv && D.VU) { sc = D.U.map(u => dot(D.VU, u.i, qv)); how = '비슷한 발화(그대로는 없음)'; }
    else { const s = sparseU().scores(quote); sc = D.U.map(u => s[u.i]); how = '글자가 비슷한 발화(그대로는 없음)'; }
    m = D.U.map((u, i) => [u, sc[i]]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
  }
  return table(['찾은 방법', '화자', '말 · 속마음', '근거', '발화'], m.slice(0, 5).map(u => ({ '찾은 방법': how, 화자: u.speaker, '말 · 속마음': u.kind, 근거: label(u.paragraph), 발화: u.text.slice(0, 80) })), { via: 'CSV' });
}

// ---------- Text2Cypher ----------
function idTable() {
  return [...D.parasOf].map(([id, s]) => [id, s.size]).sort((a, b) => b[1] - a[1]).slice(0, 40)
    .map(([id]) => { const p = D.PERSON.find(r => r.id === id); return p ? `${p.id}\t${p.name}\t${p.aliases.slice(0, 40)}` : null; }).filter(Boolean).join('\n');
}
const cypherSystem = () => `당신은 Neo4j 5 Cypher 전문가입니다. 이광수 『무정』 지식 그래프에 던질 Cypher 질의 하나를 씁니다.
[스키마]
노드 (:Person {id, name, aliases, sex}) aliases는 '|'로 이어 붙인 별칭 / (:Place {id, name}) / (:Org {id, name}) / (:Chapter {id, n, order, title}) order는 정수(1–${D.maxChapter})
     (:Paragraph {id, chapter, seq, order, text}) chapter는 글자 → toInteger(p.chapter), order는 정수 / (:Utterance {id, text, aloud, chapter, paragraph}) aloud='false'면 속마음
관계 (:Paragraph)-[:IN]->(:Chapter) / (:Person|Place|Org)-[:MENTIONED_IN {surface, tag}]->(:Paragraph) / (:Person)-[:SAYS]->(:Utterance) / (:Person)-[:THINKS]->(:Utterance)
     (:Utterance)-[:IN]->(:Paragraph) / (:Utterance)-[:REFERS_TO]->(:Person)
     '함께 등장'은 저장되어 있지 않다: (a)-[:MENTIONED_IN]->(p:Paragraph)<-[:MENTIONED_IN]-(b) 로 계산한다.
[인물 ID 표] id, 이름, 별칭
${idTable()}
[규칙]
- 읽기 전용: MATCH · WHERE · WITH · RETURN · ORDER BY · LIMIT만 쓴다. 결과는 30행 이하.
- 표에 있는 인물은 id로 찾고, 없으면 p.name CONTAINS '…' OR p.aliases CONTAINS '…' 로 찾는다.
- 원문 근거가 필요하면 para.id를 '근거'라는 이름으로, 글(text)과 함께 돌려준다.
- 그래프로 답할 수 없는 질문이면 cypher를 빈 글자로 둔다.
[예시]
누가 가장 많이 말하나? → MATCH (p:Person)-[:SAYS]->(u:Utterance) RETURN p.name AS 인물, count(u) AS 발화 ORDER BY 발화 DESC LIMIT 10
형식이 말하면서 영채를 가리킨 발화는? → MATCH (:Person {id:'LHS'})-[:SAYS]->(u:Utterance)-[:REFERS_TO]->(:Person {id:'PYC'}) MATCH (u)-[:IN]->(para:Paragraph) RETURN para.id AS 근거, u.text AS 발화 ORDER BY para.order LIMIT 30
영채는 몇 장에 나오나? → MATCH (:Person {id:'PYC'})-[:MENTIONED_IN]->(:Paragraph)-[:IN]->(c:Chapter) RETURN c.n AS 장, count(*) AS 문단 ORDER BY c.order
형식과 같은 문단에 가장 많이 나온 인물은? → MATCH (:Person {id:'LHS'})-[:MENTIONED_IN]->(para:Paragraph)<-[:MENTIONED_IN]-(b:Person) WHERE b.id <> 'LHS' RETURN b.name AS 인물, count(DISTINCT para) AS 문단 ORDER BY 문단 DESC LIMIT 10
JSON으로만 답한다: {"cypher": "..."}`;

export const FORBIDDEN = /\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP|LOAD|FOREACH|CALL)\b/i;

export async function text2cypher(question) {
  const msgs = [{ role: 'system', content: cypherSystem() }, { role: 'user', content: question }];
  let cy = '', last = '';
  for (let turn = 0; turn < 2; turn++) {
    cy = String((await llm(msgs, { temperature: 0, max_tokens: 400, json: true })).cypher || '').trim().replace(/;+\s*$/, '');
    if (!cy) return { cypher: '', table: null, note: '그래프로 답할 수 없는 질문으로 판단' };
    let fb;
    if (FORBIDDEN.test(cy)) fb = '읽기 전용 질의만 쓸 수 있습니다.';
    else try { const t = await cypher(cy); if (t.rows.length) return { cypher: cy, table: t }; fb = '결과가 0행입니다. 인물 id · 관계 방향 · 속성 이름을 확인하세요.'; } catch (e) { fb = '오류: ' + String(e.message).slice(0, 300); }
    last = fb; msgs.push({ role: 'assistant', content: JSON.stringify({ cypher: cy }) }, { role: 'user', content: fb + ' 고쳐서 다시 JSON으로 답하세요.' });
  }
  return { cypher: cy, table: null, note: last };
}

export async function answerGraph(question) {
  const r = await text2cypher(question);
  if (!r.table) return { ...r, answer: '' };
  let n = 0, size = 0;                                                     // 표가 길면 글자 수로 자름(장 번호 같은 짧은 행은 200행까지)
  for (const row of r.table.rows) { size += JSON.stringify(row).length; if (size > 9000 || n >= 200) break; n++; }
  const t = { cols: r.table.cols, rows: r.table.rows.slice(0, Math.max(n, 1)).map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 200) : v]))) };
  const answer = await llm([{ role: 'system', content: "당신은 『무정』 연구 조수입니다. 아래 [그래프 질의 결과]만 근거로 한국어로 간결하게 답하세요. 표에 없는 것은 말하지 마세요. 숫자는 표의 값을 그대로 씁니다. 표에 '근거' 열(ch16_p3 꼴)이 있으면 [16장-3]처럼 붙이세요." },
    { role: 'user', content: `[질문] ${question}\n[Cypher] ${r.cypher}\n[그래프 질의 결과] 모두 ${r.table.rows.length}행${t.rows.length < r.table.rows.length ? ` 가운데 앞 ${t.rows.length}행만 보임(답에 이 사실을 밝힐 것)` : ''}\n${tableText(t)}` }], { max_tokens: 700 });
  return { cypher: r.cypher, table: t, answer };
}
