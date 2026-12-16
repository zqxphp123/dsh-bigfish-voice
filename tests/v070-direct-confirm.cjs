// v0.7.0 验收：二次确认防误停 + 打开应用/桌宠方向移动的本地快速直连（浏览器端到端，Host/LLM/桌宠使用可观测 mock，不干扰真实任务）。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const API = 'http://127.0.0.1:3080/bigfish-voice';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); if (!ok) { failed++; process.exitCode = 1; } };
const json = (route, status, obj) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });
(async () => {
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v070-direct-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  try {
    const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
    const f = cookieLine.split('\t'); await ctx.addCookies([{ name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 400)));
    const quickCalls = [], commandCalls = [], cancelCalls = [];
    let jobSeq = 0, activeId = '', activeStatus = 'working', activeText = '';
    await page.route('**/bigfish-voice/quick/open-app', async (route) => {
      const req = route.request(); const body = JSON.parse(req.postData() || '{}'); quickCalls.push(body);
      const labels = { qq: 'QQ', wechat: '微信' };
      if (!labels[body.app]) return json(route, 404, { ok: false, code: 'unknown-app', message: 'not allowlisted' });
      return json(route, 200, { ok: true, id: body.app, label: labels[body.app], launched: true });
    });
    await page.route('**/bigfish-voice/command', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}'); commandCalls.push(body); activeId = 'mock-job-' + (++jobSeq); activeStatus = 'working'; activeText = body.text;
      return json(route, 200, { ok: true, jobId: activeId, job: { id: activeId, status: 'working' } });
    });
    await page.route('**/bigfish-voice/job?id=*', async (route) => {
      const id = new URL(route.request().url()).searchParams.get('id'); if (id !== activeId) return json(route, 404, { ok: false, message: '任务不存在' });
      return json(route, 200, { ok: true, job: { id, status: activeStatus, text: activeText, reply: activeStatus === 'done' ? '好的' : '' } });
    });
    await page.route('**/bigfish-voice/cancel', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}'); cancelCalls.push(body);
      if (body.jobId === activeId) activeStatus = 'cancelled';
      return json(route, 200, { ok: true, job: { id: body.jobId, status: body.jobId === activeId ? activeStatus : 'done' } });
    });
    const pet = { x: 0.66, y: 0.3184, lock: null, animCalls: [], positionCalls: [], wakeCalls: [], releaseCalls: [], locks: 0 };
    await page.route('**/dsh-pet-7340/**', async (route) => {
      const u = new URL(route.request().url()); const p = u.pathname.slice('/dsh-pet-7340'.length); const method = route.request().method();
      if (p.startsWith('/voice/')) return route.continue(); // 真实 Edge TTS 播报；其余桌宠状态/动作全部 mock
      if (p === '/state') return json(route, 200, { ok: true, pets: { main: { position: { data: { x: pet.x, y: pet.y } }, lock: { data: pet.lock }, anim: { data: null } } } });
      if (p === '/wake') { pet.wakeCalls.push({ method, body: route.request().postData() }); return json(route, 200, { ok: true, changed: false }); }
      if (p === '/lock') { pet.locks++; pet.lock = 'mock-lock-' + pet.locks; return json(route, 200, { ok: true, lockId: pet.lock, surface: u.searchParams.get('surface') }); }
      if (p === '/lock/release') { const b = JSON.parse(route.request().postData() || '{}'); pet.releaseCalls.push(b); if (pet.lock === b.lockId) pet.lock = null; return json(route, 200, { ok: true }); }
      if (p === '/anim') { const b = JSON.parse(route.request().postData() || '{}'); pet.animCalls.push({ ...b, surface: u.searchParams.get('surface'), lock: u.searchParams.get('lock') }); return json(route, 200, { ok: true, playbackId: 'pb-mock-' + pet.animCalls.length }); }
      if (p === '/position') { const b = JSON.parse(route.request().postData() || '{}'); pet.positionCalls.push({ ...b, surface: u.searchParams.get('surface'), lock: u.searchParams.get('lock') }); pet.x = b.x; pet.y = b.y; return json(route, 200, { ok: true }); }
      if (p.startsWith('/playback/')) return json(route, 200, { ok: true, status: 'ended' });
      return json(route, 404, { ok: false, message: 'unexpected pet route ' + p });
    });
    await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 });
    await page.waitForTimeout(1800);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500);
    await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('orb').click()); await page.waitForTimeout(350);
    const snap = () => page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const d = window.__bigfishVoiceDebug(); return { ...d, statusText: sh.getElementById('statusText')?.textContent || '', convo: sh.getElementById('convo')?.innerText || '', heard: sh.getElementById('heard')?.textContent || '', hint: sh.getElementById('hint')?.textContent || '' }; });
    const sendText = (text) => page.evaluate((text) => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const inp = sh.getElementById('typeInput'); inp.value = text; inp.dispatchEvent(new Event('input', { bubbles: true })); sh.getElementById('typeForm').requestSubmit(); }, text);
    const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout ' + label + ' snap=' + JSON.stringify(await snap()).slice(0, 1000)); await sleep(70); } };
    const idleSpeech = () => waitFor(async () => { const d = await snap(); return (!d.speaking && !d.busy) ? d : null; }, 20000, 'idle');
    const readyForConfirm = () => waitFor(async () => { const d = await snap(); return (d.awaitingCancel && d.cancelConfirmReadyAt > 0 && d.cancelConfirmReadyAt < 9e15 && !d.speaking) ? d : null; }, 20000, 'confirm ready');
    // 播报开始与 addLog 之间有一个极短异步间隙；连续两次采样都空闲才算说完，避免漏听下一句。
    const quiescent = (pred, ms, label) => waitFor(async () => { const x = await snap(); if (!pred(x) || x.speaking) return null; await sleep(320); const y = await snap(); return (!y.speaking && pred(y)) ? y : null; }, ms, label);
    const s0 = await snap(); check('version.loaded.0.7.0', s0.version === '0.7.0', s0.version);

    // ① 固定指令：大肥鱼，打开QQ → 直接 POST /quick/open-app，不创建 LLM 任务
    await sendText('大肥鱼，打开QQ');
    let d = await quiescent((x) => x.convo.includes('已经帮你打开QQ') && quickCalls.length === 1, 15000, 'quick open qq');
    check('quick.qq.calledHost', quickCalls.length === 1 && quickCalls[0].app === 'qq', quickCalls);
    check('quick.qq.noLLM', commandCalls.length === 0 && d.busy === false && /快速直连（未经过大模型）/.test(d.convo));
    await page.screenshot({ path: path.join(outDir, 'v070-01-quick-open-qq.png') });
    // ② 已唤醒时直接说“开我的QQ面板”
    await sendText('开我的QQ面板');
    d = await quiescent((x) => (x.convo.match(/好，已经帮你打开QQ啦/g) || []).length >= 2 && quickCalls.length === 2, 15000, 'quick open qq panel');
    check('quick.qq.objFirst.noLLM', quickCalls[1].app === 'qq' && commandCalls.length === 0);
    // ③ 带唤醒词+宾语前置+语气词：大肥鱼，帮我把微信打开吧
    await sendText('大肥鱼，帮我把微信打开吧');
    d = await quiescent((x) => x.convo.includes('已经帮你打开微信啦') && quickCalls.length === 3, 15000, 'quick open wechat');
    check('quick.wechat.calledHost', quickCalls.length === 3 && quickCalls[2].app === 'wechat', quickCalls);
    check('quick.wechat.noLLM', commandCalls.length === 0 && /快速直连（未经过大模型）：已打开「微信」/.test(d.convo));

    // ④ 不在白名单 → 回落完整助手；然后验证防误停的两步确认
    await sendText('打开电脑');
    let j = await waitFor(async () => { const x = await snap(); return x.busy && x.jobId === 'mock-job-1' ? x : null; }, 8000, 'llm fallback job1');
    check('fallback.unknown.toLLM', commandCalls.length === 1 && commandCalls[0].text === '打开电脑' && quickCalls.length === 3, commandCalls);
    await waitFor(async () => { const x = await snap(); return x.speaking ? x : null; }, 5000, 'ack speaking').catch(() => null);
    await sendText('结束');
    d = await waitFor(async () => { const x = await snap(); return x.awaitingCancel && /确认结束/.test(x.convo) ? x : null; }, 10000, 'first ask confirm');
    check('confirm.firstEnd.notCancelled', cancelCalls.length === 0 && d.busy === true && d.jobId === 'mock-job-1' && activeStatus === 'working', { cancels: cancelCalls.length, busy: d.busy });
    check('confirm.promptHasSecondStep', /确定要结束当前任务吗\？.*确认结束/.test(d.convo) && /说「继续」/.test(d.convo));
    await page.screenshot({ path: path.join(outDir, 'v070-02-confirm-stop-prompt.png') });
    d = await readyForConfirm();
    check('confirm.phase', d.phase === 'confirm-stop' && !d.speaking, d.phase);
    // ⑤ 再重复一次普通“停”：仍然只是再次提醒，不取消
    await sendText('停');
    d = await quiescent((x) => /还没有结束哦/.test(x.convo), 15000, 'repeat stop reminder');
    check('confirm.repeatPlainStop.stillNotCancelled', cancelCalls.length === 0 && activeStatus === 'working');
    d = await readyForConfirm();
    // ⑥ 说“继续”：取消停止请求，任务保留
    await sendText('继续');
    d = await quiescent((x) => x.convo.includes('好，任务继续运行，不结束啦'), 15000, 'dismiss continue');
    check('confirm.dismiss continuesTask', d.busy === true && d.jobId === 'mock-job-1' && d.awaitingCancel === false && cancelCalls.length === 0 && activeStatus === 'working', { busy: d.busy, awaiting: d.awaitingCancel, cancels: cancelCalls.length });
    // ⑦ 再次“结束” → “确认结束”才真正 POST /cancel
    await sendText('结束');
    d = await waitFor(async () => { const x = await snap(); return x.awaitingCancel && !x.speaking ? x : null; }, 10000, 'second ask'); d = await readyForConfirm();
    await sendText('确认结束');
    d = await quiescent((x) => x.convo.includes('已经结束当前语音任务啦') && !x.busy, 15000, 'confirmed cancel receipt');
    check('confirm.confirmEnd.cancelsOnce', cancelCalls.length === 1 && cancelCalls[0].jobId === 'mock-job-1' && activeStatus === 'cancelled', cancelCalls);
    check('confirm.confirmEnd.idle', d.busy === false && d.awaitingCancel === false && d.jobId === null);
    await page.screenshot({ path: path.join(outDir, 'v070-03-confirmed-cancel.png') });

    // ⑧ 二次确认超时：不确认 → 10 秒后自动恢复，任务继续，不调用取消
    await sendText('请从一数到一百');
    j = await waitFor(async () => { const x = await snap(); return x.busy && x.jobId === 'mock-job-2' ? x : null; }, 8000, 'job2 start');
    await sendText('结束任务');
    d = await waitFor(async () => { const x = await snap(); return x.awaitingCancel && x.jobId === 'mock-job-2' ? x : null; }, 10000, 'job2 awaiting');
    d = await readyForConfirm();
    const tExpire = Date.now();
    d = await waitFor(async () => { const x = await snap(); return !x.awaitingCancel ? x : null; }, 14000, 'confirm timeout');
    const waited = Math.round((Date.now() - tExpire) / 100) / 10;
    check('confirm.timeout.keepsTask', d.busy === true && d.jobId === 'mock-job-2' && activeStatus === 'working' && cancelCalls.length === 1, { waitedSec: waited, cancels: cancelCalls.length, busy: d.busy });
    check('confirm.timeout.feedback', /没有收到「确认结束」/.test(d.hint) && /没有收到二次确认/.test(d.convo), { hint: d.hint });
    // 清理 mock job2：重新“结束” + 确认
    await sendText('停'); await waitFor(async () => { const x = await snap(); return x.awaitingCancel && !x.speaking ? x : null; }, 10000, 'cleanup ask'); d = await readyForConfirm();
    await sendText('是的，确认结束');
    await quiescent((x) => (x.convo.match(/已经结束当前语音任务啦/g) || []).length >= 2 && !x.busy, 15000, 'cleanup cancel');
    check('confirm.cleanup', cancelCalls.length === 2 && cancelCalls[1].jobId === 'mock-job-2' && activeStatus === 'cancelled', cancelCalls);

    // ⑨ 桌宠方向奔跑：直接调用 dsh-pet 的 wake/lock/anim/position，不创建 LLM 任务
    const cmdsBeforePet = commandCalls.length, quickBeforePet = quickCalls.length;
    await sendText('大肥鱼，桌宠往右跑');
    d = await quiescent((x) => x.convo.includes('往右边小跑过去') && pet.positionCalls.length === 1 && !x.petBusy, 15000, 'pet right');
    let pos = pet.positionCalls[0], an = pet.animCalls[0];
    check('pet.right.positionLine', Math.abs(pos.x - 0.81) < 0.002 && Math.abs(pos.y - 0.3184) < 0.002 && pos.mode === 'line' && pos.duration >= 650 && pos.duration <= 1800 && pos.surface === 'desktop', pos);
    check('pet.right.animFacingRight', an.name === '开心小跑' && an.facing === 'right' && an.surface === 'desktop', an);
    check('pet.right.noLLM', commandCalls.length === cmdsBeforePet && quickCalls.length === quickBeforePet && /快速直连（未经过大模型）：桌宠向右移动/.test(d.convo));
    await page.screenshot({ path: path.join(outDir, 'v070-04-pet-run-right.png') });
    await sleep(900);
    await sendText('大肥鱼，桌宠往左跑');
    d = await quiescent((x) => x.convo.includes('往左边小跑过去') && pet.positionCalls.length === 2 && !x.petBusy, 15000, 'pet left');
    pos = pet.positionCalls[1]; an = pet.animCalls[1];
    check('pet.left.positionLine', Math.abs(pos.x - 0.66) < 0.002 && pos.mode === 'line' && pos.surface === 'desktop', pos);
    check('pet.left.animFacingLeft', an.name === '开心小跑' && an.facing === 'left', an);
    check('pet.left.noLLM', commandCalls.length === cmdsBeforePet && quickCalls.length === quickBeforePet);
    await waitFor(async () => { const x = await snap(); return pet.lock === null && x.petBusy === false ? x : null; }, 6000, 'pet locks released').catch(() => null);
    check('pet.lockReleased', pet.lock === null && pet.releaseCalls.length >= 2, { lock: pet.lock, releaseCalls: pet.releaseCalls.length });
    check('no.pageErrors', errs.length === 0, errs);
    console.log(failed === 0 ? 'ALL PASS v0.7.0' : `FAILED ${failed}`);
  } finally { await ctx.close().catch(() => {}); }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
