// 만든 페이지(_site)를 머리 없는 브라우저로 열어 예시 질문을 실제 DeepSeek · Worker · 임베딩 모델로 끝까지 돌려 봄
//   DEEPSEEK_API_KEY=… node web/tools/e2e_examples.cjs _site [질문 …]
// 페이지는 실제 주소(https://byungjunkim.com/Mujeong/)로 여는 것처럼 꾸며 Worker의 출처 검사를 그대로 거침. 키는 출력하지 않음.
const fs = require('fs'), path = require('path'); const { chromium } = require('playwright');
const [dir, ...qs] = process.argv.slice(2), key = (process.env.DEEPSEEK_API_KEY || '').trim(), BASE = 'https://byungjunkim.com/Mujeong/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.npy': 'application/octet-stream' };
(async () => {
  if (!key) { console.log('저장소 비밀 값 DEEPSEEK_API_KEY 가 없어 건너뜀'); return; }
  const b = await chromium.launch(), p = await b.newPage();
  p.on('pageerror', e => console.log('페이지 오류:', e.message));
  await p.route(BASE + '**', r => {
    const u = new URL(r.request().url()), f = path.join(dir, decodeURIComponent(u.pathname.replace('/Mujeong/', '')) || 'index.html');
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream' });
  });
  await p.addInitScript(k => sessionStorage.setItem('mj_key', k), key);
  await p.goto(BASE + 'index.html');
  const list = qs.length ? qs : await p.evaluate(async () => {
    const ex = [...document.querySelectorAll('#ex-research button')].map(x => x.textContent);
    const { GOLD_MJ } = await import('./js/search.js'); return [...new Set(ex.concat(GOLD_MJ.map(g => g[0])))];
  });
  const st = await p.evaluate(async () => {
    const { D } = await import('./js/data.js'), { S } = await import('./js/llm.js'), { EMB, embedderSettled } = await import('./js/search.js');
    for (let i = 0; i < 600 && !D.ready; i++) await new Promise(r => setTimeout(r, 200));
    const ok = await embedderSettled(); for (let i = 0; i < 50 && !S.worker.checked && !S.worker.ok; i++) await new Promise(r => setTimeout(r, 200));
    return { 자료: D.ready, 임베딩: ok ? EMB.state : '못 받음', Worker: JSON.stringify(S.worker).replace(/https:\/\/[^"]+/, '(주소)') };
  });
  console.log('상태:', JSON.stringify(st));
  for (const q of (process.env.E2E_RESEARCH === 'false' && !qs.length ? [] : list)) {
    const o = await p.evaluate(async q => {
      const { researchBot } = await import('./js/bots.js'), { label } = await import('./js/data.js'), { S } = await import('./js/llm.js');
      try { const r = await researchBot(q, {}); return { 길: r.길, 알림: r.알림 || '', 답: r.답, 검사: r.검사, 근거: (r.hits || []).map(h => label(h.pid)).join(' '), cypher: r.cypher || '', 직접호출: S.direct }; }
      catch (e) { return { 오류: e.message }; }
    }, q);
    console.log(`\n■ ${q}`); for (const [k, v] of Object.entries(o)) if (v !== '' && v != null) console.log(`  ${k}: ${typeof v === 'string' ? v.replace(/\n/g, '\n      ') : JSON.stringify(v)}`);
  }
  if (!qs.length && process.env.E2E_CHARACTER !== '0') {                     // 캐릭터와 대화 · 인물 비교 · 시점 비교
    const P = { 형식: '이형식', 영채: '박영채', 선형: '김선형', 병욱: '김병욱', 우선: '신우선' };
    const cases = [['영채', '병욱이라는 분을 아십니까?', 50], ['영채', '병욱이라는 분을 아십니까?', 126], ['영채', '형식 씨를 어떻게 생각하십니까?', 30], ['영채', '형식 씨를 어떻게 생각하십니까?', 60], ['영채', '형식 씨를 어떻게 생각하십니까?', 100], ['영채', '형식 씨를 어떻게 생각하십니까?', 126],
      ['형식', '선형과 영채 가운데 누구와 혼인해야 한다고 생각하십니까?', 60], ['형식', '혼인은 누구의 뜻으로 정해야 한다고 생각하십니까?', null], ['영채', '혼인은 누구의 뜻으로 정해야 한다고 생각하십니까?', null], ['병욱', '혼인은 누구의 뜻으로 정해야 한다고 생각하십니까?', null], ['선형', '혼인은 누구의 뜻으로 정해야 한다고 생각하십니까?', null],
      ['선형', '영채를 만난 적이 있습니까?', 80], ['형식', '스마트폰으로 무엇을 하십니까?', null], ['우선', '형식은 어떤 사람입니까?', 60], ['병욱', '앞으로 무엇을 공부하고 싶습니까?', null]];
    console.log('\n===== 캐릭터와 대화 =====');
    for (const [who, msg, ch] of cases) {
      const o = await p.evaluate(async ([name, msg, ch]) => {
        const { characterBot } = await import('./js/bots.js'), { D } = await import('./js/data.js');
        const cid = [...D.NAME].find(([, n]) => n === name)?.[0];
        try { const r = await characterBot(cid, msg, { chapter: ch }); const sys = r.system, sec = t => (sys.split('[' + t)[1] || '').split('\n[')[0].split('\n').slice(1).join(' / ').slice(0, 700); return { 답: r.답, 경계: r['경계 판정'], 자료: r['넘긴 자료'], 최근: sec('요즘의 나'), 이전: sec('지나온 날'), 장면: (sys.match(/\[\d+장-\d+\]/g) || []).slice(0, 8).join(' ') }; }
        catch (e) { return { 오류: e.message }; }
      }, [P[who], msg, ch]);
      console.log(`\n■ [${P[who]} · ${ch ? ch + '장까지' : '끝까지'}] ${msg}`); for (const [k, v] of Object.entries(o)) console.log(`  ${k}: ${typeof v === 'string' ? v.replace(/\n/g, ' ') : JSON.stringify(v)}`);
    }
  }
  console.log('\n쓴 양:', await p.evaluate(async () => JSON.stringify((await import('./js/llm.js')).S.usage)));
  await b.close();
})();
