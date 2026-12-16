// v0.6.5 验收：口头/文字「停」「结束」「结束任务」必须真正取消当前 DSH 语音任务。
// 使用 headless Chromium + 已认证的本地 DSH；不读取/不写入任何用户音色数据。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path');
const API = 'http://127.0.0.1:3080/bigfish-voice';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); if (!ok) process.exitCode = 1; };
(async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'client.js'), 'utf8');
  check('source.bargeInGate', src.includes('const bargeIn = S.speaking && S.busy && !!S.jobId && !S.cancelRequested;'));
  check('source.cancelBeforeJobId', src.includes('if (S.busy) S.cancelRequested = true;') && src.includes('await requestCancel();') && src.includes('这里在进入下方 try/finally 之前提前返回'));
  check('source.noOverlappingSpeech', src.includes('if (S.speaking) stopSpeaking();'));
  const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
  const f = cookieLine.replace(/^#HttpOnly_/, '').split('\t'); const cookieHeader = f[5] + '=' + f[6];
  const api = async (p) => fetch(API + p, { headers: { cookie: cookieHeader } }).then((r) => r.json());
  const st0 = await api('/status');
  if (st0.busy) { console.log('SKIP: 语音助手正在处理用户任务，不干扰它。'); return; }
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(require('os').tmpdir(), 'bigfish-v065-cancel-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  try {
    await ctx.addCookies([{ name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
    let failCancel = false;
    await page.route('**/bigfish-voice/cancel', async (route) => {
      if (failCancel) await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, message: '模拟取消失败' }) });
      else await route.continue();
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
    const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout ' + label + ' snap=' + JSON.stringify(await snap()).slice(0, 500)); await sleep(60); } };
    const waitIdle = () => waitFor(async () => { const d = await snap(); return (!d.busy && !d.speaking) ? d : null; }, 15000, 'idle');
    await sendText('大肥鱼');
    const idle0 = await waitFor(async () => { const d = await snap(); return d.awake && !d.speaking && !d.busy ? d : null; }, 12000, 'wake by typed greeting');
    check('version.loaded', idle0.version === '0.6.5', idle0.version);
    check('version.package', JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version === '0.6.5');

    // ① 播报“交给我吧”时听到/输入「结束」：立即停旧播报、请求 Host 取消、播报回执、后端状态 cancelled。
    const longTask = '请从1数到500，每个数字单独一行，不要调用任何工具，不要省略。';
    await sendText(longTask);
    const j1 = await waitFor(async () => { const d = await snap(); return d.busy && d.jobId ? d : null; }, 7000, 'job1 start');
    const spokeAck = await waitFor(async () => { const d = await snap(); return d.speaking ? d : null; }, 5000, 'ack speaking').catch(() => null);
    await sendText('结束');
    let sawStopWhileBusy = false; const tCancel = Date.now(); let mid;
    for (;;) { mid = await snap(); if (mid.speaking === false && mid.busy) sawStopWhileBusy = true; if (mid.convo.includes('已经结束当前语音任务')) break; if (Date.now() - tCancel > 10000) throw new Error('no cancel receipt ' + JSON.stringify(mid).slice(0, 600)); await sleep(35); }
    const j1s = await api('/job?id=' + encodeURIComponent(j1.jobId));
    check('cancelDuringAck.backendCancelled', j1s.ok && j1s.job.status === 'cancelled', j1s.job && j1s.job.status);
    check('cancelDuringAck.oldSpeechInterrupted', !!spokeAck && sawStopWhileBusy, { spokeAck: !!spokeAck, sawStopWhileBusy });
    check('cancelDuringAck.clearReceipt', mid.convo.includes('已经结束当前语音任务'));
    await page.screenshot({ path: path.join(outDir, 'v065-01-after-end-receipt.png') });
    const after1 = await waitIdle(); await sleep(1200); const after1b = await snap();
    check('cancelDuringAck.staysIdleNoLateReply', !after1b.busy && after1b.logs === after1.logs, { jobId: after1b.jobId, canceled: after1b.cancelRequested, logsBefore: after1.logs, logsAfter: after1b.logs });

    // ② 带唤醒词 + “停一下”：真正的后台任务也要取消。
    await sendText('请用中文写一篇800字关于春天的短文，不要调用任何工具。');
    const j2 = await waitFor(async () => { const d = await snap(); return d.busy && d.jobId ? d : null; }, 7000, 'job2 start');
    await sendText('大肥鱼，停一下');
    const done2 = await waitFor(async () => { const d = await snap(); return d.convo.includes('已经结束当前语音任务') && !d.speaking && !d.busy ? d : null; }, 12000, 'cancel2 receipt');
    const j2s = await api('/job?id=' + encodeURIComponent(j2.jobId));
    check('cancelWithWakeWord.backendCancelled', j2s.ok && j2s.job.status === 'cancelled', j2s.job && j2s.job.status);
    check('cancelWithWakeWord.receiptCount', (done2.convo.match(/已经结束当前语音任务/g) || []).length >= 2);

    // ③ 极端竞态：/command 请求还在路上就喊“结束任务”，拿到 jobId 的一瞬间立即补发取消。
    await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const inp = sh.getElementById('typeInput'); const form = sh.getElementById('typeForm'); inp.value = '请从1数到900，每个数字单独一行，不要调用任何工具，不要省略。'; form.requestSubmit(); setTimeout(() => { inp.value = '结束任务'; form.requestSubmit(); }, 0); });
    const done3 = await waitFor(async () => { const d = await snap(); return !d.busy && !d.speaking && d.convo.includes('已经结束当前语音任务') ? d : null; }, 15000, 'early race cancel');
    const st3 = await api('/status');
    check('cancelBeforeJobId.backendCancelled', st3.ok && st3.job && st3.job.status === 'cancelled' && /数到900/.test(st3.job.text || ''), { status: st3.job && st3.job.status, text: st3.job && String(st3.job.text).slice(0, 30) });
    check('cancelBeforeJobId.clearReceipt', (done3.convo.match(/已经结束当前语音任务/g) || []).length >= 3);

    // ④ 取消接口失败：必须如实提示、保留 jobId 继续跟踪；接口恢复后再喊“停”可成功。
    failCancel = true;
    await sendText('请从1数到700，每个数字单独一行，不要调用任何工具，不要省略。');
    const j4 = await waitFor(async () => { const d = await snap(); return d.busy && d.jobId ? d : null; }, 7000, 'job4 start');
    await sendText('停');
    const failed4 = await waitFor(async () => { const d = await snap(); return d.convo.includes('停止任务失败：模拟取消失败') && d.cancelRequested === false ? d : null; }, 12000, 'failure notice');
    check('cancelFailure.truthful', failed4.convo.includes('没能停下来：模拟取消失败'));
    check('cancelFailure.keepsTracking', failed4.busy === true && failed4.jobId === j4.jobId && failed4.cancelRequested === false, { busy: failed4.busy, sameJob: failed4.jobId === j4.jobId, cancelRequested: failed4.cancelRequested });
    failCancel = false;
    if (failed4.jobId) { await sendText('停'); }
    const done4 = await waitFor(async () => { const d = await snap(); return !d.busy && !d.speaking && ((d.convo.match(/已经结束当前语音任务/g) || []).length >= 4 || d.convo.includes('当前已经没有正在进行的语音任务啦')) ? d : null; }, 15000, 'recovered cancel');
    const j4s = j4.jobId ? await api('/job?id=' + encodeURIComponent(j4.jobId)) : null;
    check('cancelFailure.recovery', !done4.busy && (!j4s || j4s.job.status === 'cancelled'), { status: j4s && j4s.job.status, jobId: done4.jobId });
    const finalSt = await api('/status'); check('backend.notBusyAtEnd', finalSt.ok && !finalSt.busy, { status: finalSt.job && finalSt.job.status });
    check('no.pageErrors', errs.length === 0, errs);
    await page.screenshot({ path: path.join(outDir, 'v065-02-final-idle.png') });
  } finally { await ctx.close().catch(() => {}); }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
