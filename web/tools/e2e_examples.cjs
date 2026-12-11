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
  for (const q of list) {
    const o = await p.evaluate(async q => {
      const { researchBot } = await import('./js/bots.js'), { label } = await import('./js/data.js'), { S } = await import('./js/llm.js');
      try { const r = await researchBot(q, {}); return { 길: r.길, 알림: r.알림 || '', 답: r.답, 검사: r.검사, 근거: (r.hits || []).map(h => label(h.pid)).join(' '), cypher: r.cypher || '', 직접호출: S.direct }; }
      catch (e) { return { 오류: e.message }; }
    }, q);
    console.log(`\n■ ${q}`); for (const [k, v] of Object.entries(o)) if (v !== '' && v != null) console.log(`  ${k}: ${typeof v === 'string' ? v.replace(/\n/g, '\n      ') : JSON.stringify(v)}`);
  }
  console.log('\n쓴 양:', await p.evaluate(async () => JSON.stringify((await import('./js/llm.js')).S.usage)));
  await b.close();
})();
