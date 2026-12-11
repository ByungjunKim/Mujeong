// 시연 페이지의 검색을 Node에서 재 보기: 글자(TF-IDF) 검색과, 브라우저와 같은 ONNX 모델로 만든 질문 벡터의 뜻 검색
//   node web/tools/check_search.mjs graph/v3/ rag/v3/ [--dense]
// --dense: @huggingface/transformers 를 설치해 두어야 함(브라우저가 쓰는 것과 같은 Xenova/multilingual-e5-small q8)
import fs from 'node:fs'; import zlib from 'node:zlib'; import path from 'node:path';
import { parseCSV, parseNpy } from '../site/js/data.js';
import { CharTfidf, GOLD_MJ } from '../site/js/search.js';

const [G, R] = process.argv.slice(2), dense = process.argv.includes('--dense');
const P = parseCSV(fs.readFileSync(path.join(G, 'nodes_Paragraph.csv'), 'utf8'));
let chunks = P.map(p => ({ pid: p.id, ch: +p.chapter, text: p.text })), V = null;
if (R && fs.existsSync(path.join(R, 'chunks.json.gz'))) {
  chunks = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(R, 'chunks.json.gz'))).toString('utf8'));
  const b = fs.readFileSync(path.join(R, 'paragraph_vectors.f16.npy')); V = parseNpy(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  console.log(`청크 ${chunks.length} · 벡터 ${V.n}×${V.d}`);
}
const X = new CharTfidf(chunks.map(c => c.text));
const top = (score, k = 5) => { const seen = new Set(), out = []; for (const [i] of [...score.entries()].sort((a, b) => b[1] - a[1])) { if (seen.has(chunks[i].pid)) continue; seen.add(chunks[i].pid); out.push(chunks[i]); if (out.length === k) break; } return out; };
const report = (name, fn) => Promise.all(GOLD_MJ.map(async ([q, a, b]) => (await fn(q)).filter(h => a <= h.ch && h.ch <= b).length)).then(ns => console.log(`${name}: 정답 장을 찾은 질문 ${ns.filter(n => n > 0).length}/10 · 맞은 문단 합 ${ns.reduce((x, y) => x + y, 0)}`));
await report('sparse (글자)', q => top(Array.from(X.scores(q))));
if (dense && V) {
  const { pipeline } = await import('@huggingface/transformers');
  const ex = await pipeline('feature-extraction', 'Xenova/multilingual-e5-small', { dtype: 'q8' });
  const emb = async q => (await ex('query: ' + q, { pooling: 'mean', normalize: true })).data;
  const dn = async q => { const v = await emb(q), s = new Array(V.n); for (let i = 0; i < V.n; i++) { let x = 0; for (let j = 0; j < V.d; j++) x += V.data[i * V.d + j] * v[j]; s[i] = x; } return s; };
  await report('dense (뜻, 브라우저와 같은 ONNX q8 질문 벡터)', async q => top(await dn(q)));
  console.log('\n질문마다 뜻 검색 위 8개 문단 (정답 장 범위)');
  for (const [q, a, b] of GOLD_MJ) console.log(`- ${q} (${a}–${b}장): ` + top(await dn(q), 8).map(h => h.pid.replace('ch', '').replace('_p', '-')).join(' '));

  const rank = (s, w) => new Map([...s.entries()].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([i], r) => [i, w / (60 + r)]));
  for (const w of [1, 0.5, 0.3]) await report(`hybrid (RRF 뜻 1 : 글자 ${w})`, async q => {
    const sc = new Array(chunks.length).fill(0);
    for (const m of [rank(await dn(q), 1), rank(Array.from(X.scores(q)), w)]) for (const [i, v] of m) sc[i] += v;
    return top(sc);
  });
}

if (dense && V && process.argv.includes('--lab')) {                        // 실험: 고칠 방법 비교
  const { pipeline } = await import('@huggingface/transformers');
  const ex = await pipeline('feature-extraction', 'Xenova/multilingual-e5-small', { dtype: 'q8' });
  const emb = async (q, pre = 'query: ') => (await ex(pre + q, { pooling: 'mean', normalize: true })).data;
  const sims = v => { const s = new Array(V.n); for (let i = 0; i < V.n; i++) { let x = 0; for (let j = 0; j < V.d; j++) x += V.data[i * V.d + j] * v[j]; s[i] = x; } return s; };
  const order = s => [...s.entries()].sort((a, b) => b[1] - a[1]).map(([i]) => i);
  const lab = i => chunks[i].pid.replace('ch', '').replace('_p', '-');
  const goldRank = (o, a, b) => o.findIndex(i => a <= chunks[i].ch && chunks[i].ch <= b) + 1;
  const chs = [...new Set(chunks.map(c => c.ch))];
  const chRank = (s, a, b, n = 3) => { const sc = chs.map(c => { const v = s.filter((_, i) => chunks[i].ch === c).sort((x, y) => y - x).slice(0, n); return [c, v.reduce((x, y) => x + y, 0) / v.length]; }).sort((x, y) => y[1] - x[1]); return [sc.findIndex(([c]) => a <= c && c <= b) + 1, sc.slice(0, 5).map(([c]) => c).join(',')]; };
  const win = (s, w) => s.map((_, i) => { let x = 0, n = 0; for (let j = i; j < Math.min(i + w, s.length); j++) { x += s[j]; n++; } return x / n; });
  console.log('\n[실험] 정답 장의 첫 순위 — 뜻 / 글자 / 창3 / 창5 / 장(위3 평균) / 장(평균) · 장 순위 위 5');
  for (const [q, a, b] of GOLD_MJ) {
    const d = sims(await emb(q)), sp = Array.from(X.scores(q));
    const c3 = chRank(d, a, b, 3), ca = chRank(d, a, b, 999);
    console.log(`- ${q.slice(0, 22)}: ${goldRank(order(d), a, b)} / ${goldRank(order(sp), a, b)} / ${goldRank(order(win(d, 3)), a, b)} / ${goldRank(order(win(d, 5)), a, b)} / ${c3[0]} / ${ca[0]} · ${c3[1]} | ${ca[1]}`);
  }
  const show = async (name, q, pre) => { const d = sims(await emb(q, pre)), o = order(d); const body = o.map((i, r) => [i, r + 1]).filter(([i]) => chunks[i].ch === 50).map(([i, r]) => `${lab(i)}:${r}`).slice(0, 10).join(' '); console.log(`- ${name}: 위 8 = ${o.slice(0, 8).map(lab).join(' ')} · 50장 순위 = ${body} · 창5 위 4 = ${order(win(d, 5)).slice(0, 4).map(lab).join(' ')}`); return d; };
  console.log('\n[실험] 편지 질문을 바꿔 물었을 때');
  const Q = '영채가 죽기로 마음먹고 남긴 편지에는 무슨 말이 적혀 있나?';
  const d0 = await show('원래 질문', Q);
  const d1 = await show('바꿔 쓰기 1', '영채가 형식에게 남긴 유서의 내용');
  const d2 = await show('바꿔 쓰기 2', '영채의 편지 본문: 선생님께 올리는 글, 이 몸은 죽으러 갑니다');
  const H = '선생님, 저는 더러워진 몸으로 더 살 수 없어 죽으러 갑니다. 아버지와 오라버니를 뵐 낯이 없고 선생님께 지은 죄가 큽니다. 대동강 물에 이 몸을 던지려 하오니 부디 저를 잊어 주십시오.';
  const d3 = await show('가상 본문(query)', H); const d4 = await show('가상 본문(passage)', H, 'passage: ');
  const mix = d0.map((x, i) => Math.max(x, d1[i], d2[i], d3[i]));
  console.log(`- 넷 가운데 가장 높은 점수: 위 10 = ${order(mix).slice(0, 10).map(lab).join(' ')}`);
  const rr = new Array(V.n).fill(0); for (const d of [d0, d1, d2, d3]) order(d).slice(0, 50).forEach((i, r) => rr[i] += 1 / (60 + r));
  console.log(`- 넷의 순위 합(RRF): 위 10 = ${order(rr).slice(0, 10).map(lab).join(' ')}`);
}
