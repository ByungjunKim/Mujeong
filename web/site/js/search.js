// 하이브리드 검색: 뜻(E5-small 벡터 내적) + 글자(2–3글자 조각 TF-IDF), 순위 역수 합(RRF)으로 섞기 (노트 3번 칸)
import { CONFIG } from './config.js';
import { D } from './data.js';

export const EMB = { state: 'off', note: '', extractor: null };      // off → loading → ready | failed

let loading = null;
export function loadEmbedder(onState = () => {}) { return loading || (loading = loadEmbedder1(onState)); }
// 모델을 받는 중이면 끝날 때까지 기다림(첫 질문이 문자열 검색만으로 답해지지 않게)
export async function embedderSettled() { if (loading) await loading; return EMB.state === 'ready'; }
async function loadEmbedder1(onState) {
  if (EMB.state === 'ready') return;
  if (!D.V) { EMB.state = 'failed'; EMB.note = '벡터 꾸러미가 없어 임베딩 모델을 받지 않음'; onState(EMB); return; }
  EMB.state = 'loading'; EMB.note = '임베딩 모델 받는 중(처음 한 번, 약 118MB)'; onState(EMB);
  try {
    const T = await import(/* @vite-ignore */ CONFIG.TRANSFORMERS);
    EMB.extractor = await T.pipeline('feature-extraction', CONFIG.EMBED_MODEL, {
      dtype: 'q8',
      progress_callback: p => { if (p.status === 'progress' && /onnx/.test(p.file || '')) { EMB.note = `임베딩 모델 받는 중 ${Math.round(p.progress || 0)}%`; onState(EMB); } },
    });
    EMB.state = 'ready'; EMB.note = 'E5-small (브라우저에서 실행)';
  } catch (e) {
    EMB.state = 'failed'; EMB.note = '임베딩 모델을 받지 못함 → 문자열 검색만 사용 (' + String(e.message || e).slice(0, 80) + ')';
  }
  onState(EMB);
}

const QCACHE = new Map();
export async function embedQ(q) {                     // 질문 벡터. 모델이 준비되지 않았으면 null
  if (EMB.state !== 'ready') return null;
  if (QCACHE.has(q)) return QCACHE.get(q);
  const out = await EMB.extractor('query: ' + q, { pooling: 'mean', normalize: true });
  const v = Float32Array.from(out.data); QCACHE.set(q, v); return v;
}

export function dot(M, i, v) { let s = 0; const o = i * M.d; for (let j = 0; j < M.d; j++) s += M.data[o + j] * v[j]; return s; }

// scikit-learn TfidfVectorizer(analyzer="char", ngram_range=(2, 3), sublinear_tf=True, min_df=2)와 같은 계산
export class CharTfidf {
  constructor(texts) {
    const n = texts.length, tfs = texts.map(t => this.count(t)), df = new Map();
    for (const tf of tfs) for (const g of tf.keys()) df.set(g, (df.get(g) || 0) + 1);
    this.idf = new Map(); this.post = new Map(); this.n = n;
    for (const [g, c] of df) if (c >= 2) this.idf.set(g, Math.log((1 + n) / (1 + c)) + 1);
    tfs.forEach((tf, i) => {
      const w = []; let ss = 0;
      for (const [g, c] of tf) { const idf = this.idf.get(g); if (idf) { const x = (1 + Math.log(c)) * idf; w.push([g, x]); ss += x * x; } }
      const nrm = Math.sqrt(ss) || 1;
      for (const [g, x] of w) { let p = this.post.get(g); if (!p) this.post.set(g, p = []); p.push(i, x / nrm); }
    });
  }
  count(t) {
    t = String(t).toLowerCase().replace(/\s\s+/g, ' '); const tf = new Map();
    for (const k of [2, 3]) for (let i = 0; i + k <= t.length; i++) { const g = t.substr(i, k); tf.set(g, (tf.get(g) || 0) + 1); }
    return tf;
  }
  scores(q) {
    const s = new Float32Array(this.n), w = []; let ss = 0;
    for (const [g, c] of this.count(q)) { const idf = this.idf.get(g); if (idf) { const x = (1 + Math.log(c)) * idf; w.push([g, x]); ss += x * x; } }
    const nrm = Math.sqrt(ss) || 1;
    for (const [g, x] of w) { const p = this.post.get(g); for (let i = 0; i < p.length; i += 2) s[p[i]] += p[i + 1] * x / nrm; }
    return s;
  }
}

let X = null, XU = null;
export function buildSparse() { X = new CharTfidf(D.chunks.map(c => c.text)); }
export function sparseU() { return XU || (XU = new CharTfidf(D.U.map(u => u.text))); }

function topIdx(idx, score, n) { return idx.map((i, j) => [i, score[j]]).sort((a, b) => b[1] - a[1]).slice(0, n); }

export async function search(q, { k = 6, person = null, until = null, since = null, mode = 'hybrid', wSparse = CONFIG.W_SPARSE, pool = 50 } = {}) {
  const idx = [];
  D.chunks.forEach((c, i) => {
    if (until != null && c.order > until) return;
    if (since != null && c.order < since) return;
    if (person && !c.person_ids.includes(person)) return;
    idx.push(i);
  });
  if (!idx.length) return [];
  const score = new Map(), qv = mode !== 'sparse' ? await embedQ(q) : null;
  if (qv && D.V) topIdx(idx, idx.map(i => dot(D.V, i, qv)), pool).forEach(([i], r) => score.set(i, (score.get(i) || 0) + 1 / (60 + r)));
  if (!qv || (mode !== 'dense' && wSparse > 0)) {
    const s = X.scores(q);
    const w = qv ? wSparse : 1;
    topIdx(idx, idx.map(i => s[i]), pool).forEach(([i, v], r) => { if (v > 0) score.set(i, (score.get(i) || 0) + w / (60 + r)); });
  }
  const hits = [], seen = new Set();
  for (const [i, sc] of [...score].sort((a, b) => b[1] - a[1])) {
    const c = D.chunks[i]; if (seen.has(c.pid)) continue;
    seen.add(c.pid); hits.push({ ...c, score: sc });
    if (hits.length === k) break;
  }
  return hits;
}

// 발화 가운데 질문과 가까운 것 고르기: 벡터가 있으면 뜻으로, 없으면 글자 조각으로
export async function pickUtterances(us, q, n) {
  if (!us.length || n <= 0) return [];
  const qv = await embedQ(q);
  let sc;
  if (qv && D.VU) sc = us.map(u => dot(D.VU, u.i, qv));
  else { const s = sparseU().scores(q); sc = us.map(u => s[u.i]); }
  return us.map((u, j) => [u, sc[j]]).sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
}

// 노트 3-1번의 『무정』 질문 10개(정답 장 범위)
export const GOLD_MJ = [['영채가 죽기로 마음먹고 남긴 편지에는 무슨 말이 적혀 있나?', 50, 51], ['삼랑진에서 수해를 만난 뒤 인물들은 무엇을 하기로 하는가?', 119, 123],
  ['조선 사람에게 과학과 교육이 필요하다고 말하는 대목', 122, 126], ['영채가 기차에서 병욱을 처음 만나는 장면', 86, 89],
  ['월화가 대동강에 몸을 던져 죽는 장면', 33, 36], ['형식과 선형이 약혼하는 장면', 76, 85],
  ['형식이 김장로의 집에서 처음 영어를 가르치는 장면', 1, 5], ['영채가 청량리에서 욕을 당하는 장면', 37, 42],
  ['배학감에 반대하여 학생들이 동맹 퇴학을 하려는 사건', 19, 26], ['선형이 질투를 느끼는 장면', 113, 118]];

export async function evalSearch() {
  const rows = [];
  for (const [name, opt] of [['dense (뜻, 기본값)', { mode: 'dense' }], ['sparse (글자)', { mode: 'sparse' }], ['hybrid (뜻 1 : 글자 1)', { wSparse: 1 }], ['hybrid (뜻 1 : 글자 0.3)', { wSparse: 0.3 }]]) {
    if (opt.mode === 'dense' && EMB.state !== 'ready') { rows.push({ 방식: name, '정답 장을 찾은 질문': '모델 없음', '맞은 문단 합': '-' }); continue; }
    let found = 0, sum = 0;
    for (const [q, a, b] of GOLD_MJ) { const n = (await search(q, { k: 5, ...opt })).filter(h => a <= h.ch && h.ch <= b).length; found += n > 0; sum += n; }
    rows.push({ 방식: name, '정답 장을 찾은 질문': `${found}/10`, '맞은 문단 합': sum });
  }
  return rows;
}
