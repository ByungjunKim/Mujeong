// 그래프 CSV와 벡터 꾸러미를 읽어 메모리에 올림 (노트의 1–2번 칸)
import { CONFIG } from './config.js';

export function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift();
  return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

function half(h) {                                   // float16 → 수
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}

export function parseNpy(buf) {                      // float16 · float32 2차원 배열만
  const dv = new DataView(buf), major = dv.getUint8(6);
  const hlen = major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true), off = (major === 1 ? 10 : 12) + hlen;
  const head = new TextDecoder().decode(new Uint8Array(buf, major === 1 ? 10 : 12, hlen));
  const descr = /'descr':\s*'([^']+)'/.exec(head)[1], shape = /'shape':\s*\(([^)]*)\)/.exec(head)[1].split(',').map(s => parseInt(s)).filter(n => !isNaN(n));
  const [n, d] = shape; let data;
  if (descr === '<f2') { const u = new Uint16Array(buf.slice(off, off + n * d * 2)); data = new Float32Array(n * d); for (let i = 0; i < u.length; i++) data[i] = half(u[i]); }
  else if (descr === '<f4') data = new Float32Array(buf.slice(off, off + n * d * 4));
  else throw new Error('지원하지 않는 npy 형식: ' + descr);
  return { n, d, data };
}

export const norm = s => String(s || '').replace(/[\s"'“”‘’()（）〔〕·.,!?…]/g, '');
export const label = pid => { const m = /ch(\d+)_p(\d+)/.exec(pid); return m ? `${m[1]}장-${m[2]}` : pid; };

export const D = { ready: false };

async function getText(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return r.text(); }
async function csv(name) { return parseCSV(await getText(CONFIG.GRAPH + name)); }

export async function loadData(onStep = () => {}) {
  onStep('그래프 CSV 읽는 중');
  const [P, U, PERSON, MENTION, REFERS, MANIFEST] = await Promise.all([
    csv('nodes_Paragraph.csv'), csv('nodes_Utterance.csv'), csv('nodes_Person.csv'),
    csv('rels_MENTIONED_IN_Person_Paragraph.csv'), csv('rels_REFERS_TO_Utterance_Person.csv'),
    fetch(CONFIG.GRAPH + 'MANIFEST.json').then(r => r.ok ? r.json() : {}).catch(() => ({})),
  ]);
  for (const p of P) { p.chapter = +p.chapter; p.seq = +p.seq; p.order = +p.order; }
  P.sort((a, b) => a.order - b.order);
  const PID = new Map(P.map(p => [p.id, p])), BYORDER = new Map(P.map(p => [p.order, p]));
  const NAME = new Map(PERSON.map(r => [r.id, r.name]));
  U.forEach((u, i) => {
    u.i = i; u.chapter = +u.chapter; u.who = u.who.split(/\s+/).filter(Boolean).map(w => w.replace(/^#/, ''));
    u.order = PID.get(u.paragraph)?.order ?? 0;
    u.speaker = u.who.map(w => NAME.get(w) || '화자 미상').join(', ');
    u.kind = u.aloud === 'false' ? '속마음' : '말';
  });
  const parasOf = new Map(), personsIn = new Map();           // 인물 → 등장 문단, 문단 → 등장 인물(나온 순서)
  for (const m of MENTION) {
    if (!parasOf.has(m.start)) parasOf.set(m.start, new Set());
    parasOf.get(m.start).add(m.end);
    if (!personsIn.has(m.end)) personsIn.set(m.end, []);
    const a = personsIn.get(m.end); if (!a.includes(m.start)) a.push(m.start);
  }
  const refersTo = new Map();                                 // 가리킨 인물 → 발화 ID
  for (const r of REFERS) { if (!refersTo.has(r.end)) refersTo.set(r.end, new Set()); refersTo.get(r.end).add(r.start); }
  const usIn = new Map();
  for (const u of U) { if (!usIn.has(u.paragraph)) usIn.set(u.paragraph, []); usIn.get(u.paragraph).push(u); }

  onStep('청크 · 벡터 읽는 중');
  let chunks = null, V = null, VU = null, ragNote = '';
  try {
    const r = await fetch(CONFIG.RAG + 'chunks.json');
    if (!r.ok) throw new Error('chunks.json ' + r.status);
    chunks = await r.json();
    const [a, b] = await Promise.all(['paragraph_vectors.f16.npy', 'utterance_vectors.f16.npy'].map(n => fetch(CONFIG.RAG + n).then(x => { if (!x.ok) throw new Error(n + ' ' + x.status); return x.arrayBuffer(); })));
    V = parseNpy(a); VU = parseNpy(b);
    if (V.n !== chunks.length || VU.n !== U.length) { ragNote = `벡터 개수가 그래프와 다름(청크 ${V.n}/${chunks.length}, 발화 ${VU.n}/${U.length}) → 글자 검색만 사용`; V = VU = null; }
  } catch (e) {
    ragNote = '벡터 꾸러미 없음 → 글자 검색만 사용'; V = VU = null;
  }
  let NOTES = null;                                      // 장 요약 색인(있으면): 질문이 가리키는 장을 고르는 데만 씀
  try { const r = await fetch(CONFIG.RAG + 'chapter_notes.json'); if (r.ok) { const j = await r.json(); NOTES = new Map(Object.entries(j).filter(([k, v]) => /^\d+$/.test(k) && v.summary).map(([k, v]) => [+k, v])); if (!NOTES.size) NOTES = null; } } catch (e) { NOTES = null; }
  if (!chunks) chunks = P.map(p => ({ pid: p.id, ch: p.chapter, order: p.order, part: 1, parts: 1, text: p.text }));
  for (const c of chunks) { c.person_ids = personsIn.get(c.pid) || []; c.persons = c.person_ids.map(i => NAME.get(i) || i); }
  Object.assign(D, { ready: true, P, U, PERSON, NAME, PID, BYORDER, MENTION, parasOf, personsIn, refersTo, usIn, chunks, V, VU, ragNote, MANIFEST, NOTES,
                     maxOrder: P[P.length - 1].order, maxChapter: Math.max(...P.map(p => p.chapter)) });
  return D;
}
