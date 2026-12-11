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

if (dense && V && process.argv.includes('--lab')) {                        // 임시 실험: 코랩 설정(PyTorch 질문 벡터, 섞기 1:1)과 웹 설정(ONNX q8, 뜻만) 견주기
  const PT = JSON.parse(fs.readFileSync('/tmp/qvec.json', 'utf8'));
  const { pipeline } = await import('@huggingface/transformers');
  const ex = await pipeline('feature-extraction', 'Xenova/multilingual-e5-small', { dtype: 'q8' });
  const sims = v => { const s = new Array(V.n); for (let i = 0; i < V.n; i++) { let x = 0; for (let j = 0; j < V.d; j++) x += V.data[i * V.d + j] * v[j]; s[i] = x; } return s; };
  const rank = (s, w) => new Map([...s.entries()].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([i, v], r) => [i, v > 0 ? w / (60 + r) : 0]));
  const mix = (d, sp, w) => { const sc = new Array(chunks.length).fill(0); for (const m of [rank(d, 1), ...(w ? [rank(sp, w)] : [])]) for (const [i, v] of m) sc[i] += v; return sc; };
  const lab = h => h.pid.replace('ch', '').replace('_p', '-');
  const tot = {};
  console.log('\n[견주기] 질문마다 위 6개 문단 (* = 정답 장)');
  for (const [q, a, b] of GOLD_MJ) {
    const q8 = (await ex('query: ' + q, { pooling: 'mean', normalize: true })).data, pt = PT[q], sp = Array.from(X.scores(q));
    let cos = 0; for (let j = 0; j < V.d; j++) cos += q8[j] * pt[j];
    console.log(`- ${q} (${a}–${b}장) · 두 질문 벡터의 코사인 ${cos.toFixed(3)}`);
    for (const [name, sc] of [['코랩: PyTorch · 섞기 1:1', mix(sims(pt), sp, 1)], ['PyTorch · 뜻만', mix(sims(pt), sp, 0)], ['웹(지금): q8 · 뜻만', mix(sims(q8), sp, 0)], ['q8 · 섞기 1:1', mix(sims(q8), sp, 1)], ['q8 · 섞기 1:0.3', mix(sims(q8), sp, 0.3)]]) {
      const t = top(sc, 6), n = t.filter(h => a <= h.ch && h.ch <= b).length;
      tot[name] = tot[name] || [0, 0]; tot[name][0] += n > 0; tot[name][1] += n;
      console.log(`    ${name}: ` + t.map(h => lab(h) + (a <= h.ch && h.ch <= b ? '*' : '')).join(' '));
    }
  }
  console.log('\n[견주기] 합계 (위 6개): ' + Object.entries(tot).map(([n, [f, s]]) => `${n} ${f}/10 · ${s}`).join(' | '));
}
