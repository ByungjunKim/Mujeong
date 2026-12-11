// 연구용 챗봇(계획 → 찾기 → 답하기 → 검사하기)과 캐릭터 챗봇(아는 것의 경계를 그래프로 계산). 14주차 실습 C 노트 6–7번을 『무정』 한 편에 맞춰 옮김.
import { D, norm, label } from './data.js';
import { S, llm } from './llm.js';
import { search, pickUtterances, embedderSettled, EMB } from './search.js';
import { findPerson, toolSpeakers, toolWhoSaid, toolCooccur, toolTalkAbout, answerGraph, tableText } from './graph.js';

const PLAN = `이광수의 장편소설 『무정』(1917)의 지식 그래프와 원문에 질문합니다. 질문을 읽고 JSON으로만 계획을 답합니다.
{"route": "tool" | "graph" | "search", "tool": "speakers | who_said | cooccur | talk_about | 빈 글자",
 "person": "중심 인물 이름 또는 빈 글자", "other": "두 번째 인물 이름 또는 빈 글자", "quote": "누가 한 말인지 묻는 그 말 또는 빈 글자",
 "queries": ["route가 search일 때만: 같은 것을 찾는 다른 검색 문장 최대 2개. 원문에 나올 법한 낱말(유서 · 편지 · 장소 · 인물 이름 등)로 바꿔 쓰기. 질문에 없는 사실을 지어 넣지 않기"]CHAPTERS}
- tool: 아래 네 도구 가운데 하나로 세어서 답할 수 있는 질문
  speakers(말이 많은 인물) · who_said(이 말을 누가 했나) · cooccur(person과 자주 함께 나오는 인물) · talk_about(person이 other를 입에 올린 말)
- graph: 개수 · 순위 · 몇 장에 나오나 · 장소 · 단체처럼 세어서 답하지만 네 도구에 없는 질문 (그래프 질의를 새로 써야 하는 질문)
- search: 장면 · 주제 · 생각 · 묘사처럼 원문을 읽어야 답하는 질문`;
const PLAN_CH = `,
 "chapters": [route가 search일 때만: 위 [장 색인]을 보고 답이 적혀 있을 장 번호를 가능성이 높은 순서로 최대 3개. 편지 · 연설 · 노래의 내용을 물으면 그것이 실제로 읽히거나 말해지는 장. 짐작이 안 되면 빈 배열]`;
let DIGEST = null;                                       // 장 색인: 늘 같은 글을 맨 앞에 두어 DeepSeek 캐시에 걸리게 함
const digest = () => DIGEST ??= D.NOTES ? '[장 색인] 『무정』 126장의 장별 요약입니다. 장을 고르는 데만 쓰고, 여기 적힌 내용으로 답하지 않습니다.\n' +
  [...D.NOTES].sort((a, b) => a[0] - b[0]).map(([c, v]) => `${c}장: ${v.summary} (${(v.keywords || []).join(', ')})`).join('\n') + '\n\n' : '';
// 고른 장을 통째로 읽기(한 장은 1,850~3,455자). 이미 찾은 문단은 빼고, 모두 합쳐 budget 자까지
export function readChapters(chs, have, budget = 10000) {
  const out = []; let n = 0;
  for (const c of chs) for (const q of D.P.filter(p => p.chapter === c)) {
    if (have.has(q.id) || (n += q.text.length) > budget) continue;
    out.push({ pid: q.id, ch: q.chapter, order: q.order, text: q.text, persons: (D.personsIn.get(q.id) || []).map(i => D.NAME.get(i) || i),
      said: (D.usIn.get(q.id) || []).map(u => [u.speaker || '화자 미상', u.kind, u.text]), read: true });
  }
  return out;
}

const SYSTEM = "당신은 한국 근대소설 연구를 돕는 조수입니다. 아래 [근거]는 이광수 『무정』(1917)의 문단입니다. [근거]에 있는 내용만으로 한국어로 다섯 문장 안에서 답하세요. " +
  "문장마다 끝에 근거의 대괄호 이름을 그대로 붙입니다(예: [16장-3]). " +
  "원문을 따옴표로 인용할 때는 글자를 바꾸지 마세요. 근거가 질문의 일부만 다루면 있는 만큼만 답하고 무엇이 없는지 밝히세요. " +
  "근거에 없으면 '근거에서 찾지 못했습니다'라고만 답하세요. '· 누구의 말/속마음' 줄은 TEI 태깅에서 온 화자 정보입니다.";

const LOCATE = `아래 [근거]는 『무정』에서 질문으로 찾은 문단입니다. 이 문단들만 읽고 질문에 제대로 답할 수 있는지 판단해 JSON으로만 답합니다.
{"enough": true | false, "read": [{"label": "49장-1", "dir": "after" | "before"}]}
- enough가 true이면 read는 빈 배열
- enough가 false이면, 답이 이어질 법한 근거를 최대 2개 골라 그 뒤(after)나 앞(before)을 더 읽게 합니다. label은 [근거]에 있는 대괄호 이름 그대로
  (예: 편지를 꺼내는 문단만 있고 편지 내용이 없으면 그 문단의 after · 사건의 결과만 있고 까닭이 없으면 before)
- 질문이 편지 · 유서 · 연설 · 노래처럼 글이나 말의 '내용'을 물으면, 그것을 가지고 나오거나 읽기 시작하는 문단을 골라 after. 그 일을 나중에 돌이켜 말하는 문단은 고르지 않음
- 이어 읽을 만한 곳이 없으면 read는 빈 배열`;

// 한 문단에서 이어 읽기: after는 그 장의 끝과 다음 장 끝까지, before는 앞 장 처음부터 그 문단 앞까지 (『무정』 한 장은 2~3천 자)
export function readOn(pid, dir = 'after', budget = 7000) {
  const p = D.PID.get(pid); if (!p) return [];
  const out = []; let n = 0;
  for (let o = p.order + (dir === 'before' ? -1 : 1); ; o += dir === 'before' ? -1 : 1) {
    const q = D.BYORDER.get(o);
    if (!q || Math.abs(q.chapter - p.chapter) > 1 || (n += q.text.length) > budget) break;
    out.push(q);
  }
  if (dir === 'before') out.reverse();
  return out.map(q => ({ pid: q.id, ch: q.chapter, order: q.order, text: q.text, persons: (D.personsIn.get(q.id) || []).map(i => D.NAME.get(i) || i),
    said: (D.usIn.get(q.id) || []).map(u => [u.speaker || '화자 미상', u.kind, u.text]), read: true }));
}
const pidOf = lab => { const m = /(\d+)장-(\d+)/.exec(lab || ''); return m ? `ch${m[1]}_p${m[2]}` : ''; };

// 질문과 바꿔 쓴 검색 문장들로 각각 찾아 순위를 합침(RRF). 원래 질문은 두 번 셈
async function searchMany(qs, k) {
  if (qs.length === 1) return search(qs[0], { k });
  const score = new Map(), keep = new Map();
  for (const [j, q] of qs.entries()) (await search(q, { k: 20 })).forEach((h, r) => { keep.set(h.pid, keep.get(h.pid) || h); score.set(h.pid, (score.get(h.pid) || 0) + (j ? 1 : 2) / (60 + r)); });
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, k).map(([pid, sc]) => ({ ...keep.get(pid), score: sc }));
}

export function expand(hits, side = 120) {
  return hits.map(h => ({ ...h, said: (D.usIn.get(h.pid) || []).map(u => [u.speaker || '화자 미상', u.kind, u.text]),
    before: (D.BYORDER.get(h.order - 1)?.text || '').slice(-side), after: (D.BYORDER.get(h.order + 1)?.text || '').slice(0, side) }));
}
export function block(h) {
  const lines = [`[${label(h.pid)}] (등장: ${h.persons.slice(0, 6).join(', ') || '없음'})`];
  if (h.read) return lines.concat(h.text, (h.said || []).slice(0, 4).map(([s, kind, t]) => `  · ${s}의 ${kind}: “${t.slice(0, 80)}”`)).join('\n');
  if (h.before) lines.push(`(앞 문단) …${h.before}`);
  lines.push(h.text);
  if (h.after) lines.push(`(뒤 문단) ${h.after}…`);
  for (const [s, kind, t] of (h.said || []).slice(0, 8)) lines.push(`  · ${s}의 ${kind}: “${t.slice(0, 120)}”`);
  return lines.join('\n');
}

const notFound = a => a.length < 60 && a.includes('찾지 못했습니다');        // 답 전체가 '근거에서 찾지 못했습니다'인 때만(일부만 없다는 말은 답으로 침)

export async function verify(answer, hits, judge = true) {
  const allowed = new Set(hits.map(h => label(h.pid)));
  const evidence = norm(hits.map(h => h.text + ' ' + (h.said || []).map(x => x[2]).join(' ')).join(' '));
  const cited = [...new Set([...answer.matchAll(/\[(\d+장-\d+)\]/g)].map(m => m[1]))];
  const quotes = [...answer.matchAll(/[“"]([^”"]{6,})[”"]/g)].map(m => m[1]);
  const out = { '제공되지 않은 근거 인용': cited.filter(c => !allowed.has(c)).sort(), '원문에 없는 따옴표 인용': quotes.filter(q => !evidence.includes(norm(q))) };
  if (judge && hits.length && !notFound(answer)) {
    try {
      const j = await llm([{ role: 'system', content: '답의 문장마다 [근거]가 그 내용을 뒷받침하는지 판정합니다. JSON으로만: {"문장": [{"n": 1, "판정": "뒷받침" | "일부" | "근거 없음", "까닭": "한 줄"}]}' },
        { role: 'user', content: `[근거]\n${hits.map(block).join('\n\n')}\n\n[답]\n${answer}` }], { temperature: 0, max_tokens: 900, json: true });
      out['문장 판정'] = (j.문장 || []).map(s => `${s.n}: ${s.판정}` + (s.판정 !== '뒷받침' ? ` — ${s.까닭}` : ''));
    } catch (e) { out['문장 판정'] = ['판정 호출 실패: ' + e.message]; }
  }
  return out;
}

export async function researchBot(question, { k = 8, judge = true, pick = true, onStep = () => {} } = {}) {
  onStep('계획 세우는 중');
  const idx = pick ? digest() : '';
  const plan = await llm([{ role: 'system', content: idx + PLAN.replace('CHAPTERS', idx ? PLAN_CH : '') }, { role: 'user', content: question }], { temperature: 0, max_tokens: 350, json: true });
  let route = plan.route || 'search'; const tool = plan.tool || ''; let note = '';
  if (route === 'tool') {
    onStep('그래프 도구로 세는 중');
    const p1 = findPerson(plan.person), p2 = findPerson(plan.other); let t = null;
    if (tool === 'speakers') t = await toolSpeakers();
    else if (tool === 'who_said' && plan.quote) t = await toolWhoSaid(plan.quote);
    else if (tool === 'cooccur' && p1) t = await toolCooccur(p1);
    else if (tool === 'talk_about' && p1 && p2) t = await toolTalkAbout(p1, p2);
    if (t && t.rows.length) {
      const name = `${tool}(${[D.NAME.get(p1), D.NAME.get(p2), plan.quote].filter(Boolean).join(', ')})`;
      const answer = await llm([{ role: 'system', content: '아래 표는 TEI 지식 그래프에서 코드로 센 결과입니다. 표에 있는 값만으로 질문에 한국어 두세 문장으로 답하세요. 표에 없는 것은 말하지 마세요.' },
        { role: 'user', content: `[도구] ${name}\n[표]\n${tableText(t)}\n\n[질문] ${question}` }], { max_tokens: 400 });
      return { 길: `tool · ${name} · ${t.via === 'Neo4j' ? 'Neo4j 질의' : '브라우저 계산(CSV)'}`, 답: answer, 표: t, cypher: t.cypher || '', 검사: {} };
    }
    route = 'graph';                                     // 도구로 못 풀면 그래프 질의로
  }
  if (route === 'graph') {
    if (S.worker.neo4j) {
      onStep('Cypher 질의 쓰는 중');
      const g = await answerGraph(question);
      if (g.answer) return { 길: 'graph · Text2Cypher · Neo4j 질의', 답: g.answer, 표: g.table, cypher: g.cypher, 검사: {} };
      note = 'Cypher로 답을 얻지 못해 원문 검색으로 답함' + (g.note ? ` (${g.note})` : '');
    } else note = 'Neo4j가 꺼져 있어 새 그래프 질의를 쓸 수 없음 → 원문 검색으로 답함';
  }
  if (EMB.state === 'loading') onStep('임베딩 모델 받는 중(처음 한 번, 약 118MB)');
  if (!(await embedderSettled())) note = [note, '임베딩 모델을 쓸 수 없어 문자열 검색만으로 찾음 → 정확도가 낮을 수 있음'].filter(Boolean).join(' / ');
  onStep('원문 찾는 중');
  const more = (Array.isArray(plan.queries) ? plan.queries : []).filter(q => typeof q === 'string' && q.trim() && q.trim() !== question).slice(0, 2);
  let hits = expand(await searchMany([question, ...more], k)), ctx = hits.map(block).join('\n\n'), way = 'search · 원문 검색';
  if (more.length) way += ` · 바꿔 쓴 검색 문장 ${more.length}개`;
  const first = hits, have = new Set(hits.map(h => h.pid)), used = new Set();
  const chs = idx ? [...new Set((Array.isArray(plan.chapters) ? plan.chapters : []).map(Number).filter(c => D.NOTES.has(c)))].slice(0, 3) : [];
  const whole = chs.length ? readChapters(chs, have) : [];
  if (whole.length) {                                                       // 장 색인으로 고른 장을 통째로 읽음 → 이어 읽기 판단 호출을 건너뜀
    whole.forEach(h => have.add(h.pid)); hits = hits.concat(whole);
    ctx += `\n\n(장 색인으로 고른 장: ${chs.map(c => c + '장').join(', ')})\n` + whole.map(block).join('\n\n');
    way += ` · 장 색인으로 고른 장(${chs.map(c => c + '장').join(', ')})`;
  } else try {
    onStep('찾은 문단으로 답할 수 있는지 보는 중');                // 편지처럼 여러 문단에 걸친 내용은 앞뒤를 이어 읽어야 나옴
    const loc = await llm([{ role: 'system', content: LOCATE }, { role: 'user', content: `[근거]\n${ctx}\n\n[질문] ${question}` }], { temperature: 0, max_tokens: 200, json: true });
    const spans = [];
    for (const r of (loc.enough === false && Array.isArray(loc.read) ? loc.read : []).slice(0, 2)) {
      if (!have.has(pidOf(r.label))) continue;                              // 넘겨준 근거에서만 이어 읽기
      const got = readOn(pidOf(r.label), r.dir === 'before' ? 'before' : 'after').filter(h => !have.has(h.pid));
      used.add(pidOf(r.label)); if (!got.length) continue;
      got.forEach(h => have.add(h.pid)); hits = hits.concat(got);
      spans.push(`${label(got[0].pid)}~${label(got[got.length - 1].pid)}`);
      ctx += `\n\n(이어 읽기: ${spans[spans.length - 1]})\n` + got.map(block).join('\n\n');
    }
    if (spans.length) way += ` · 이어 읽기(${spans.join(', ')})`;
  } catch (e) { note = [note, '이어 읽기 판단 호출 실패: ' + e.message].filter(Boolean).join(' / '); }
  onStep('답 쓰는 중');
  const ask = c => llm([{ role: 'system', content: SYSTEM }, { role: 'user', content: `[근거]\n${c}\n\n[질문] ${question}` }]);
  let answer = await ask(ctx);
  if (notFound(answer)) {                                                   // 그래도 못 찾으면: 아직 이어 읽지 않은 위쪽 문단 셋의 뒤를 읽고 한 번 더
    const spans = []; let ctx2 = first.map(block).join('\n\n');
    for (const h of first.filter(h => !used.has(h.pid)).slice(0, 3)) {
      const got = readOn(h.pid, 'after', 6000).filter(x => !have.has(x.pid)); if (!got.length) continue;
      got.forEach(x => have.add(x.pid)); hits = hits.concat(got);
      spans.push(`${label(got[0].pid)}~${label(got[got.length - 1].pid)}`);
      ctx2 += `\n\n(이어 읽기: ${spans[spans.length - 1]})\n` + got.map(block).join('\n\n');
    }
    if (spans.length) { onStep('다른 문단의 뒤를 이어 읽고 다시 답하는 중'); const a2 = await ask(ctx2); if (!notFound(a2)) { answer = a2; ctx = ctx2 + '\n\n(처음 이어 읽은 곳에서는 답을 찾지 못함)'; way += ` · 다시 이어 읽기(${spans.join(', ')})`; } }
  }
  if (judge) onStep('답을 근거와 대조하는 중');
  return { 길: way, 답: answer, 근거: ctx, hits, 검사: await verify(answer, hits, judge), 알림: note };
}

// ---------- 캐릭터 챗봇 ----------
export const upto = chapter => chapter == null ? null : Math.max(...D.P.filter(p => p.chapter <= chapter).map(p => p.order));

const MEET = new Map();
export function meetings(cid) {                         // 나와 같은 문단에 나온 인물마다 처음 함께 나온 문단
  if (MEET.has(cid)) return MEET.get(cid);
  const m = new Map(), mine = [...(D.parasOf.get(cid) || [])].map(id => D.PID.get(id)).filter(Boolean).sort((a, b) => a.order - b.order);
  for (const p of mine) for (const o of D.personsIn.get(p.id) || []) if (o !== cid && !m.has(o)) m.set(o, { pid: p.id, order: p.order });
  MEET.set(cid, m); return m;
}
// 둘이 처음 말을 주고받은 곳: 한쪽이 소리 내어 말한 문단에 다른 쪽이 나오고, 그 앞뒤 두 문단 안에서 둘 다 말을 함
const TALK = new Map(), SPOKE = new Map();
function spoke(cid) {
  if (!SPOKE.has(cid)) SPOKE.set(cid, new Set(D.U.filter(u => u.kind === '말' && u.who.includes(cid)).map(u => u.order)));
  return SPOKE.get(cid);
}
export function firstTalk(a, b) {
  const key = a < b ? a + '|' + b : b + '|' + a; if (TALK.has(key)) return TALK.get(key);
  const sa = spoke(a), sb = spoke(b), near = (set, o) => [-2, -1, 0, 1, 2].some(d => set.has(o + d));
  const inA = new Set([...(D.parasOf.get(a) || [])].map(id => D.PID.get(id)?.order)), inB = new Set([...(D.parasOf.get(b) || [])].map(id => D.PID.get(id)?.order));
  const cand = [...sa].filter(o => inB.has(o)).concat([...sb].filter(o => inA.has(o))).filter(o => near(sa, o) && near(sb, o)).sort((x, y) => x - y);
  const r = cand.length ? { pid: D.BYORDER.get(cand[0]).id, order: cand[0] } : null;
  TALK.set(key, r); return r;
}
// 여러 인물이 함께 쓰는 별칭(선생 · 처녀 등)과 '어떤 사람' 같은 막연한 별칭은 이름 찾기에 쓰지 않음
let ALIAS = null;
function namesOf(r) {
  if (!ALIAS) { ALIAS = new Map(); for (const p of D.PERSON) for (const a of new Set(p.aliases.split('|').map(norm))) if (a) ALIAS.set(a, (ALIAS.get(a) || 0) + 1); }
  return [norm(r.name), ...r.aliases.split('|').filter(a => !/^(어떤|한|그|이|저)\s/.test(a.trim())).map(norm).filter(a => ALIAS.get(a) === 1)].filter(x => x.length >= 2);
}
export function boundary(cid, message, until = null) {  // 질문에 이름이 나온 인물마다 '아는 사이인가'를 판정
  const meet = meetings(cid), nm = norm(message), lines = [];
  for (const r of D.PERSON) {
    if (r.id === cid) continue;
    if (!namesOf(r).some(x => nm.includes(x))) continue;
    const m = meet.get(r.id), t = firstTalk(cid, r.id);
    if (!m) lines.push(`- ${r.name}: 작품에 나오지만 나와 같은 자리에 나온 적이 없음 → 직접 아는 사이가 아님`);
    else if (until != null && m.order > until) lines.push(`- ${r.name}: [${label(m.pid)}]에서 처음 함께 나옴 → 지금 시점에는 아직 만나지 않은 사람. 모른다고 답할 것`);
    else if (t && (until == null || t.order <= until)) lines.push(`- ${r.name}: ${t.order > m.order ? `[${label(m.pid)}]에서 처음 함께 나오고 ` : ''}[${label(t.pid)}]에서 처음 말을 주고받음 → 아는 사이`);
    else lines.push(`- ${r.name}: [${label(m.pid)}]에서 같은 문단에 함께 나오지만, 지금 시점까지 둘이 말을 주고받는 장면은 태깅에 없음${t ? `(처음 말을 주고받는 곳은 [${label(t.pid)}])` : ''} → 이름이나 소문으로 아는 것일 수 있음. 직접 만났다고 단정하지 말고 아래 자료에 있는 사실만 말할 것`);
  }
  return lines;
}
export function card(cid, until = null) {
  const me = D.PERSON.find(r => r.id === cid), meet = meetings(cid), known = new Set([...meet].filter(([, m]) => until == null || m.order <= until).map(([i]) => i));
  const mine = D.U.filter(u => u.who.includes(cid) && (until == null || u.order <= until));
  const paras = [...(D.parasOf.get(cid) || [])], co = new Map();
  for (const para of paras) for (const o of D.personsIn.get(para) || []) if (known.has(o)) co.set(o, (co.get(o) || 0) + 1);
  return { id: cid, 이름: me.name, 별칭: me.aliases.replace(/\|/g, ', '), 성별: me.sex, 말: mine.filter(u => u.kind === '말').length, 속마음: mine.filter(u => u.kind === '속마음').length,
    '등장 문단': paras.filter(id => until == null || (D.PID.get(id)?.order ?? 0) <= until).length,
    '아는 사람': [...co].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([i]) => D.NAME.get(i) || i).join(', ') };
}
export async function layers(cid, message, until = null, k = 6, recent = true) {
  // 앎의 세 층. recent면 절반은 '지금 시점에 가까운 것'(작품 길이의 20% 안)에서 고름
  const end = until ?? D.maxOrder, since = recent ? Math.max(1, end - Math.floor(0.2 * D.maxOrder)) : null;
  const inMine = D.parasOf.get(cid) || new Set(), ok = D.U.filter(u => u.order <= end);
  const mine = ok.filter(u => u.who.includes(cid)), heard = ok.filter(u => !u.who.includes(cid) && inMine.has(u.paragraph) && u.kind === '말');
  const fmt = u => `(${label(u.paragraph)} · ${u.kind}) ${u.text.slice(0, 180)}`;
  const now = recent ? (await pickUtterances(mine.filter(u => u.order >= since), message, Math.floor(k / 2))).map(fmt) : [];
  const past = (await pickUtterances(recent ? mine.filter(u => u.order < since) : mine, message, k - now.length)).map(fmt);
  const hear = (await pickUtterances(heard, message, 4)).map(u => `(${label(u.paragraph)} · ${u.speaker}의 말) ${u.text.slice(0, 150)}`);
  let scenes = recent ? await search(message, { k: 2, person: cid, until: end, since }) : [];
  const seen = new Set(scenes.map(h => h.pid));
  scenes = expand(scenes.concat((await search(message, { k: 4, person: cid, until: end })).filter(h => !seen.has(h.pid)).slice(0, 4 - scenes.length)));
  return { now, past, hear, scenes };
}
export async function characterBot(cid, message, { history = [], chapter = null, recent = true } = {}) {
  await embedderSettled();
  const until = upto(chapter), c = card(cid, until), { now, past, hear, scenes } = await layers(cid, message, until, 6, recent), judge = boundary(cid, message, until);
  const when = chapter != null ? `${chapter}장까지` : '작품 끝까지';
  const system = `당신은 이광수의 소설 『무정』(1917)의 인물 '${c.이름}'입니다. 지금은 ${when}의 일을 겪은 시점입니다. 아래 자료에 근거해 1인칭으로, 작품 속 그 인물의 말투로 답합니다.
[인물 카드] 별칭: ${c.별칭} · 성별: ${c.성별} · 지금까지 아는 사람: ${c['아는 사람'] || '없음'}
[경계 판정 — 그래프에서 계산한 것. 반드시 따를 것]
${judge.join('\n') || '(질문에 작품 속 다른 인물의 이름이 없음)'}
[요즘의 나 — 지금 시점에 가까운 말과 속마음. 지난날과 생각이 달라졌으면 이쪽을 따를 것]
${now.join('\n') || '(없음)'}
[지나온 날의 말과 속마음]
${past.join('\n') || '(없음)'}
[내가 있는 자리에서 들은 말]
${hear.join('\n') || '(없음)'}
[내가 겪은 장면 — 내가 등장하는 문단]
${scenes.map(block).join('\n') || '(없음)'}
[규칙]
- 위 자료에 있는 일만 압니다. 경계 판정에서 '아직 만나지 않은 사람' · '아는 사이가 아님'으로 나온 인물, 자료에 없는 일, 소설 밖의 일(오늘날의 물건 · 사건)은 짐작하지 말고 인물답게 "모른다"고 말합니다.
- 서너 문장으로 답합니다. 작품 속 사실을 말할 때만 끝에 (${scenes.length ? label(scenes[0].pid) : '장-문단'})처럼 근거를 붙입니다.
- 사용자가 연기를 그만두라고 하면 그만둡니다.`;
  const answer = await llm([{ role: 'system', content: system }, ...history.slice(-6), { role: 'user', content: message }], { temperature: 0.7, max_tokens: 450 });
  return { 답: answer, '경계 판정': judge, '넘긴 자료': `최근 발화 ${now.length} · 이전 발화 ${past.length} · 들은 말 ${hear.length} · 장면 ${scenes.length}`, system };
}
export function castList(min = 15) {                    // 발화가 15개 이상인 인물
  const c = new Map();
  for (const u of D.U) for (const w of u.who) if (D.NAME.has(w)) c.set(w, (c.get(w) || 0) + 1);
  return [...c].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, name: D.NAME.get(id), n }));
}
