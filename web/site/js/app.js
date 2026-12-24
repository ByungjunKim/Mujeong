import { CONFIG } from './config.js';
import { D, loadData } from './data.js';
import { S, setKey, setCode, checkWorker, llmMode, cost, adminDemo, sendFeedback } from './llm.js';
import { EMB, loadEmbedder, buildSparse, evalSearch } from './search.js';
import { researchBot, characterBot, card, castList } from './bots.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tableHTML = t => `<table><tr>${t.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>${t.rows.map(r => `<tr>${t.cols.map(c => `<td>${esc(r[c])}</td>`).join('')}</tr>`).join('')}</table>`;
let dataNote = '데이터 읽는 중';

function renderStatus() {
  const b = (cls, text, title = '') => `<span class="badge ${cls}" title="${esc(title)}">${esc(text)}</span>`;
  const mode = llmMode(), w = S.worker;
  $('#status').innerHTML = [
    D.ready ? b('ok', `그래프 ${CONFIG.VERSION}: 문단 ${D.P.length.toLocaleString()} · 발화 ${D.U.length.toLocaleString()} · 인물 ${D.PERSON.length}`) : b('warn', dataNote),
    EMB.state === 'ready' ? b('ok', '검색: 의미 검색(임베딩)', EMB.note) : EMB.state === 'loading' ? b('warn', EMB.note) : b('off', '검색: 문자열 검색만', EMB.note || D.ragNote || ''),
    w.neo4j ? b('ok', 'Neo4j 켜짐: Cypher 질의 사용') : b('off', 'Neo4j 꺼짐: 브라우저 계산으로 대체', w.note),
    mode === 'own' ? b('ok', 'LLM: 내 API 키') : mode === 'demo' ? b('ok', 'LLM: 시연 모드') : b('warn', 'LLM: API 키 필요'),
  ].join('');
  // 위쪽 띠: 시연 모드가 켜져 있으면 알리고, 키도 접속 코드도 없으면 바로 넣을 칸을 보임(확인을 누르면 닫힘)
  const bar = $('#demo-bar'); bar.hidden = !w.demo;
  if (w.demo) { bar.className = 'demo-bar' + (mode === 'demo' ? ' using' : ''); bar.textContent = mode === 'demo' ? '● 시연 모드 켜짐 · 접속 코드로 사용 중 (API 키 없이 쓰는 중)' : mode === 'own' ? '● 시연 모드 켜짐 · 지금은 내 API 키로 사용 중' : '● 시연 모드 켜짐 · 안내받은 접속 코드를 아래에 넣으면 API 키 없이 쓸 수 있음'; }
  const kb = $('#key-bar'), want = mode === 'none' ? (w.demo ? 'code' : 'key') : '';
  if (kb.dataset.want !== want) {
    kb.dataset.want = want; kb.hidden = !want; $('#kb-input').value = '';
    $('#kb-title').textContent = want === 'code' ? '시연 접속 코드' : 'DeepSeek API 키';
    $('#kb-input').placeholder = want === 'code' ? '안내받은 코드' : 'sk-…';
    $('#kb-hint').innerHTML = want === 'code' ? '내 API 키로 쓰려면 오른쪽 위 설정에서' : '키는 이 탭에만 두고 탭을 닫으면 지워짐 · <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener">키 발급</a>';
  }
  $('#demo-box').hidden = !w.demo;
  $('#admin-box').hidden = !(w.admin && new URLSearchParams(location.search).has('admin'));   // 주소 끝에 ?admin 을 붙였을 때만 보임
  $('#usage').textContent = S.usage.calls ? `이번 탭에서 호출 ${S.usage.calls}회 · 입력 ${(S.usage.miss + S.usage.hit).toLocaleString()} · 출력 ${S.usage.out.toLocaleString()} 토큰 · 어림 비용 $${cost().toFixed(4)} 이하(비싼 시간대 값으로 계산)` : '';
}

// ---------- 탭 · 설정 ----------
$$('.tabs button').forEach(btn => btn.onclick = () => {
  $$('.tabs button').forEach(x => x.classList.toggle('on', x === btn));
  $$('main > section').forEach(s => s.hidden = s.id !== 'tab-' + btn.dataset.tab);
});
$('#btn-settings').onclick = () => { $('#in-key').value = S.key; $('#in-code').value = S.code; renderStatus(); $('#settings').showModal(); };
let toastTimer;
function toast(text) { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); }
const modeText = () => ({ own: '내 API 키로 사용', demo: '시연 접속 코드로 사용', none: 'API 키가 없음' }[llmMode()]);
$('#btn-close').onclick = () => { setKey($('#in-key').value); setCode($('#in-code').value); $('#settings').close(); renderStatus(); toast('설정을 반영함 · ' + modeText()); };
$('#btn-cancel').onclick = () => $('#settings').close();          // 바꾼 내용을 버림(다시 열면 지금 값으로 채워짐)
$('#key-bar').onsubmit = e => {
  e.preventDefault(); const v = $('#kb-input').value.trim(); if (!v) return;
  if ($('#key-bar').dataset.want === 'code') setCode(v); else setKey(v);
  renderStatus(); toast('반영함 · ' + modeText());
};
$('#btn-eval').onclick = async () => {
  $('#eval-out').textContent = '점검 중…';
  const rows = await evalSearch();
  $('#eval-out').innerHTML = tableHTML({ cols: Object.keys(rows[0]), rows }) + '<p class="hint">질문 10개마다 위 5개 문단 가운데 정답 장 범위에 든 문단을 셈.</p>';
};

// 의견 남기기: 익명으로 받아 저장소 이슈로 올림(Worker의 /feedback)
$('#btn-feedback').onclick = () => {
  const on = S.worker.feedback;
  $('#fb-form').hidden = !on; $('#fb-off').hidden = on; $('#fb-send').hidden = !on; $('#fb-out').textContent = '';
  $('#feedback').showModal(); if (on) $('#fb-text').focus();
};
$('#fb-cancel').onclick = () => $('#feedback').close();
$('#f-feedback').onsubmit = async e => {
  e.preventDefault();
  const out = $('#fb-out'), btn = $('#fb-send'), text = $('#fb-text').value.trim();
  if (text.length < 5) { out.textContent = '의견을 다섯 글자 이상 적어 주세요.'; $('#fb-text').focus(); return; }
  btn.disabled = true; out.textContent = '보내는 중…';
  try {
    const j = await sendFeedback({ kind: $('input[name=fb-kind]:checked').value, text, name: $('#fb-name').value, website: $('#fb-website').value, tab: $('.tabs button.on')?.dataset.tab || '' });
    $('#fb-text').value = '';
    out.innerHTML = '의견을 남겼습니다. 고맙습니다.' + (j.url ? ` <a href="${esc(j.url)}" target="_blank" rel="noopener">남긴 의견 보기(#${esc(j.number)})</a>` : '');
  } catch (err) { out.textContent = '남기지 못했습니다: ' + err.message; }
  btn.disabled = false;
};

// 운영자: 시연 모드 관리
for (const action of ['on', 'off', 'status']) $('#ad-' + action).onclick = async () => {
  const out = $('#ad-out'); out.textContent = '요청 중…';
  try {
    const j = await adminDemo($('#ad-pw').value, action === 'on' ? { action, key: $('#ad-key').value, code: $('#ad-code').value, hours: Number($('#ad-hours').value) } : { action });
    out.textContent = j.demo ? `시연 모드 켜짐. ${new Date(j.until * 1000).toLocaleString('ko-KR')}에 자동으로 꺼짐.` + (j.source === 'workflow' ? ' (GitHub 워크플로로 켠 상태라 끄기도 워크플로에서)' : '') : '시연 모드 꺼짐.' + (j.stored ? ' (저장소의 키가 Worker에 들어 있어 키 칸을 비우고 켤 수 있음)' : ' (Worker에 넣어 둔 키 없음: 켤 때 키를 직접 넣기)');
    if (action === 'on') $('#ad-key').value = '';
    await checkWorker(); renderStatus();
  } catch (e) { out.textContent = '실패: ' + e.message; }
};

async function busy(form, fn) {
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
  try { await fn(); } finally { btn.disabled = false; renderStatus(); }
}
const needReady = () => { if (!D.ready) throw new Error('데이터를 아직 읽는 중입니다. 잠시 뒤에 다시 눌러 주세요.'); };

// ---------- 연구용 질의응답 ----------
const EX = ['영채가 죽기로 마음먹고 남긴 편지에는 무슨 말이 적혀 있나?', '말을 가장 많이 하는 인물은 누구인가?', '형식과 같은 문단에 가장 자주 함께 나오는 인물은?', '“저도 음악입니다”라고 말한 사람은 누구인가?', '영채는 몇 장에 나오나?', '삼랑진에서 수해를 만난 뒤 인물들은 무엇을 하기로 하는가?'];
$('#ex-research').innerHTML = EX.map(q => `<button type="button">${esc(q)}</button>`).join('');
$$('#ex-research button').forEach(b => b.onclick = () => { $('#q-research').value = b.textContent; });

function researchHTML(q, o) {
  const chk = Object.entries(o.검사 || {}).map(([k, v]) => `<li class="${v.length && k !== '문장 판정' ? 'bad' : ''}">${esc(k)}: ${v.length ? (k === '문장 판정' ? '<ul>' + v.map(x => `<li class="${/근거 없음/.test(x) ? 'bad' : ''}">${esc(x)}</li>`).join('') + '</ul>' : esc(v.join(' / '))) : '없음'}</li>`).join('');
  return `<div class="q">${esc(q)}</div><div class="path">경로: ${esc(o.길)}</div>
    ${o.알림 ? `<div class="note">${esc(o.알림)}</div>` : ''}
    <div class="answer">${esc(o.답)}</div>
    ${chk ? `<details open class="check"><summary>검사</summary><ul>${chk}</ul></details>` : ''}
    ${o.표 ? `<details open><summary>그래프에서 센 표</summary>${tableHTML(o.표)}${o.cypher ? `<pre>${esc(o.cypher)}</pre>` : ''}</details>` : ''}
    ${o.근거 ? `<details><summary>모델에 제공한 근거 (문단 ${o.hits.length}개)</summary><pre>${esc(o.근거)}</pre></details>` : ''}`;
}
$('#f-research').onsubmit = e => {
  e.preventDefault(); const q = $('#q-research').value.trim(); if (!q) return;
  const box = document.createElement('div'); box.className = 'result'; $('#out-research').prepend(box);
  busy(e.target, async () => {
    try { needReady(); box.innerHTML = researchHTML(q, await researchBot(q, { judge: $('#judge').checked, onStep: s => { box.textContent = s + '…'; } })); }
    catch (err) { box.innerHTML = `<div class="q">${esc(q)}</div><div class="err">${esc(err.message)}</div>`; }
  });
};

// ---------- 캐릭터와 대화 ----------
let history = [];
const chapter = () => { const v = +$('#ch-range').value; return v >= D.maxChapter ? null : v; };
function renderCard() {
  if (!D.ready) return;
  const ch = chapter(), c = card($('#sel-char').value, ch == null ? null : Math.max(...D.P.filter(p => p.chapter <= ch).map(p => p.order)));
  $('#ch-label').textContent = ch == null ? `작품 끝(${D.maxChapter}장)까지` : `${ch}장까지`;
  $('#card').innerHTML = `<b>${esc(c.이름)}</b> · 별칭: ${esc(c.별칭 || '없음')} · 성별: ${esc(c.성별 || '-')}<br>이 시점까지 말 ${c.말} · 속마음 ${c.속마음} · 등장 문단 ${c['등장 문단']} · 아는 사람: ${esc(c['아는 사람'] || '없음')}`;
}
function resetChat() { history = []; $('#chat').innerHTML = ''; }
$('#sel-char').onchange = () => { resetChat(); renderCard(); };
$('#ch-range').oninput = renderCard; $('#ch-range').onchange = resetChat; $('#btn-reset').onclick = resetChat;
function addMsg(cls, who, text, meta = '') {
  const d = document.createElement('div'); d.className = 'msg ' + cls;
  d.innerHTML = `<div class="who">${esc(who)}</div><div class="answer">${esc(text)}</div>${meta}`; $('#chat').append(d); d.scrollIntoView({ block: 'nearest' }); return d;
}
$('#f-char').onsubmit = e => {
  e.preventDefault(); const q = $('#q-char').value.trim(); if (!q) return;
  const cid = $('#sel-char').value, name = D.NAME?.get(cid) || ''; addMsg('user', '나', q); $('#q-char').value = '';
  const d = addMsg('bot', name, '…');
  busy(e.target, async () => {
    try {
      needReady(); const o = await characterBot(cid, q, { history, chapter: chapter(), recent: $('#recent').checked });
      history.push({ role: 'user', content: q }, { role: 'assistant', content: o.답 });
      d.innerHTML = `<div class="who">${esc(name)} · ${esc($('#ch-label').textContent)}</div><div class="answer">${esc(o.답)}</div><div class="meta">${esc(o['넘긴 자료'])}</div>
        <details><summary>경계 판정 · 제공한 자료 보기</summary><pre>${esc(o['경계 판정'].join('\n') || '(질문에 작품 속 다른 인물의 이름이 없음)')}</pre><pre>${esc(o.system)}</pre></details>`;
    } catch (err) { d.innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  });
};

// ---------- 견주기 ----------
$$('input[name=cmp]').forEach(r => r.onchange = () => { const t = $('input[name=cmp]:checked').value === 'time'; $('#cmp-time').hidden = !t; $('#cmp-cast').hidden = t; });
$('#f-compare').onsubmit = e => {
  e.preventDefault(); const q = $('#q-compare').value.trim(); if (!q) return;
  const out = $('#out-compare'); out.innerHTML = '<div class="result">묻는 중…</div>';
  busy(e.target, async () => {
    try {
      needReady(); let jobs;
      if ($('input[name=cmp]:checked').value === 'time') {
        const cid = $('#sel-time').value, chs = $('#in-chapters').value.split(/[,\s]+/).map(Number).filter(n => n >= 1 && n <= D.maxChapter).slice(0, 4);
        if (!chs.length) throw new Error(`시점을 1–${D.maxChapter} 사이의 장 번호로 적어 주세요.`);
        jobs = chs.map(ch => [`${D.NAME.get(cid)} · ${ch}장까지`, () => characterBot(cid, q, { chapter: ch >= D.maxChapter ? null : ch })]);
      } else {
        const ids = $$('#cast-box input:checked').map(x => x.value).slice(0, 4);
        if (!ids.length) throw new Error('인물을 하나 이상 골라 주세요.');
        jobs = ids.map(id => [D.NAME.get(id), () => characterBot(id, q)]);
      }
      const rows = await Promise.all(jobs.map(async ([who, fn]) => { try { return [who, (await fn()).답, false]; } catch (err) { return [who, err.message, true]; } }));
      out.innerHTML = `<div class="result"><div class="q">${esc(q)}</div><table>${rows.map(([w, a, bad]) => `<tr><th>${esc(w)}</th><td class="${bad ? 'err' : 'answer'}">${esc(a)}</td></tr>`).join('')}</table></div>`;
    } catch (err) { out.innerHTML = `<div class="result err">${esc(err.message)}</div>`; }
  });
};

// ---------- 시작 ----------
async function start() {
  $('#ver').textContent = `· 그래프 ${CONFIG.VERSION}`;
  renderStatus();
  checkWorker().then(renderStatus);
  try {
    await loadData(s => { dataNote = s; renderStatus(); });
    buildSparse();
  } catch (e) { dataNote = '데이터를 읽지 못함: ' + e.message; renderStatus(); return; }
  const cast = castList();
  $('#sel-char').innerHTML = $('#sel-time').innerHTML = cast.map(c => `<option value="${esc(c.id)}">${esc(c.name)} (발화 ${c.n})</option>`).join('');
  $('#cast-box').innerHTML = cast.slice(0, 12).map((c, i) => `<label class="inline"><input type="checkbox" value="${esc(c.id)}" ${i < 3 ? 'checked' : ''}> ${esc(c.name)}</label>`).join('');
  $('#ch-range').max = $('#ch-range').value = D.maxChapter;
  const m = D.MANIFEST || {};
  $('#about-graph').textContent = `그래프 ${CONFIG.VERSION}: 문단 ${D.P.length.toLocaleString()} · 발화 ${D.U.length.toLocaleString()} · 인물 ${D.PERSON.length}` + (m['만든 날'] ? ` · 만든 날 ${m['만든 날']}` : '');
  renderCard(); renderStatus();
  loadEmbedder(renderStatus);
}
start();
