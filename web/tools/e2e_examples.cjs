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
  const gold = await p.evaluate(async () => (await import('./js/search.js')).GOLD_MJ), rows = [];
  const run = (q, opt) => p.evaluate(async ([q, opt]) => {
    const { researchBot } = await import('./js/bots.js'), { label } = await import('./js/data.js'), { S } = await import('./js/llm.js');
    const t0 = performance.now(), c0 = S.usage.calls, i0 = S.usage.miss + S.usage.hit, h0 = S.usage.hit;
    try { const r = await researchBot(q, opt); return { 길: r.길, 알림: r.알림 || '', 답: r.답, 검사: r.검사, 근거: (r.hits || []).map(h => label(h.pid)).join(' '), cypher: r.cypher || '', 직접호출: S.direct,
      초: +((performance.now() - t0) / 1000).toFixed(1), 호출: S.usage.calls - c0, 입력토큰: S.usage.miss + S.usage.hit - i0, 캐시토큰: S.usage.hit - h0 }; }
    catch (e) { return { 오류: e.message }; }
  }, [q, opt]);
  const brief = (q, o) => {                                                  // 정답 장(느슨한 범위)의 문단이 근거에 몇 개 들어갔는지, 문장 판정
    const g = gold.find(x => x[0] === q), n = g ? (o.근거 || '').split(' ').filter(l => { const c = +l.split('장')[0]; return g[1] <= c && c <= g[2]; }).length : null;
    const v = (o.검사 || {})['문장 판정'] || [];
    return { 정답장문단: n, 초: o.초, 호출: o.호출, 입력토큰: o.입력토큰, 캐시토큰: o.캐시토큰, 못찾음: /찾지 못했습니다/.test(o.답 || '') && (o.답 || '').length < 60, 뒷받침: `${v.filter(x => / 뒷받침$/.test(x)).length}/${v.length}`, 길: o.길 };
  };
  for (const q of (process.env.E2E_RESEARCH === 'false' && !qs.length ? [] : list)) {
    const o = await run(q, {});
    console.log(`\n■ ${q}`); for (const [k, v] of Object.entries(o)) if (v !== '' && v != null) console.log(`  ${k}: ${typeof v === 'string' ? v.replace(/\n/g, '\n      ') : JSON.stringify(v)}`);
    if (o.길 && o.길.startsWith('search') && process.env.E2E_COMPARE !== '0') {      // 같은 질문을 장 색인 없이(이전 방식) 한 번 더
      const old = await run(q, { pick: false });
      console.log(`  (이전 방식) 길: ${old.길 || old.오류}\n  (이전 방식) 답: ${(old.답 || '').replace(/\n/g, ' ')}`);
      rows.push([q, brief(q, old), brief(q, o)]);
    }
  }
  if (rows.length) {
    console.log('\n===== 장 색인 전후 (원문 검색으로 답한 질문) =====');
    for (const [q, a, b] of rows) console.log(`- ${q}\n    이전: ${JSON.stringify(a)}\n    이후: ${JSON.stringify(b)}`);
    const sum = (i, k) => rows.reduce((s, r) => s + (r[i][k] || 0), 0), n = rows.length, gq = rows.filter(r => r[1].정답장문단 != null);
    for (const [name, i] of [['이전', 1], ['이후', 2]]) console.log(`${name}: 질문 ${n}개 · 평균 ${(sum(i, '초') / n).toFixed(1)}초 · 평균 호출 ${(sum(i, '호출') / n).toFixed(1)} · 평균 입력 ${Math.round(sum(i, '입력토큰') / n)}토큰(캐시 ${Math.round(sum(i, '캐시토큰') / n)}) · 못 찾음 ${rows.filter(r => r[i].못찾음).length} · 정답 장이 근거에 든 질문 ${gq.filter(r => r[i].정답장문단 > 0).length}/${gq.length} · 정답 장 문단 합 ${gq.reduce((s, r) => s + r[i].정답장문단, 0)}`);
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
