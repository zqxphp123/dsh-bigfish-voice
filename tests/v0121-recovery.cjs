// v0.12.1 验收：真实麦克风帧/GTCRN/VAD/声纹接口(mock) 走完整前端；验证忙碌不装哑巴、等待确认可语音取消/改口、30秒自动释放。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); if (!ok) { failed++; process.exitCode = 1; } };
const json = (route, status, obj) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });
function beepWav(seconds = 0.22, rate = 24000) {
  const n = Math.floor(seconds * rate), buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 2400), 44 + i * 2);
  return buf;
}
(async () => {
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v012-owner-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  try {
    const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
    const f = cookieLine.split('\t'); await ctx.addCookies([{ name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 500)));
    await page.addInitScript(() => {
      const AC = window.AudioContext;
      if (!AC) return;
      const orig = AC.prototype.createScriptProcessor;
      AC.prototype.createScriptProcessor = function (bufferSize, inCh, outCh) { const n = orig.call(this, bufferSize || 2048, inCh, outCh); window.__bfMicProc = n; return n; };
      const md = navigator.mediaDevices;
      if (md) Object.defineProperty(md, 'getUserMedia', { configurable: true, value: async () => {
        const ac = new AC(); const dest = ac.createMediaStreamDestination(); const osc = ac.createOscillator(); const gain = ac.createGain(); gain.gain.value = 0; osc.connect(gain); gain.connect(dest); osc.start();
        window.__bfMicAc = ac; return dest.stream;
      } });
      // 向真实 ScriptProcessor 推入 16k PCM 帧：约 1 秒元音（正弦近似）+ 尾静音，让真实 VAD 切出一句话。
      window.__bfFeedUtterance = async (ms = 1000, amp = 0.13) => {
        const p = window.__bfMicProc; if (!p || typeof p.onaudioprocess !== 'function') throw new Error('mic processor not ready');
        const sr = 16000, n = 2048, count = Math.ceil(ms / 1000 * sr / n);
        for (let i = 0; i < count; i++) {
          const a = new Float32Array(n); for (let j = 0; j < n; j++) a[j] = amp * Math.sin(2 * Math.PI * 210 * (i * n + j) / sr) * (0.7 + 0.3 * Math.sin(j / 900));
          p.onaudioprocess({ inputBuffer: { getChannelData: () => a } }); await new Promise((r) => setTimeout(r, 5));
        }
        const z = new Float32Array(n); for (let i = 0; i < 9; i++) { p.onaudioprocess({ inputBuffer: { getChannelData: () => z } }); await new Promise((r) => setTimeout(r, 5)); }
      };
    });
    const quickCalls = [], hearCalls = [], speakCalls = []; const wav = beepWav(); let nextUtterance = '';
    await page.route('**/bigfish-voice/quick/open-app', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}'); quickCalls.push(body);
      const labels = { qq: 'QQ', wechat: '微信' };
      return json(route, 200, { ok: true, id: body.app, label: labels[body.app] || body.app, launched: true });
    });
    await page.route('**/dsh-pet-7340/**', async (route) => {
      const u = new URL(route.request().url()); const p = u.pathname.slice('/dsh-pet-7340'.length);
      if (p === '/voice/hear') { const b = JSON.parse(route.request().postData() || '{}'); hearCalls.push({ audioBytes: Math.round(String(b.audio || '').length * 0.75), provider: b.provider }); return json(route, 200, { ok: true, text: nextUtterance, provider: 'mock', duration: 1 }); }
      if (p === '/voice/speak') { speechCallsFix(); return route.fulfill({ status: 200, contentType: 'audio/wav', body: wav }); }
      if (p === '/broadcast') return json(route, 200, { ok: true });
      if (p === '/state') return json(route, 200, { ok: true, pets: { main: { position: { data: { x: 0.66, y: 0.3 } }, lock: { data: null } } } });
      return json(route, 200, { ok: true });
    });
    function speechCallsFix() { speakCalls.push(1); }

    // ---- v0.12.0 mocks ----
    let vpEnrolled = true; let vpResponse = { ok: true, match: true, score: 0.88, threshold: 0.62 }; const vpCalls = [], enrollCalls = [], appCalls = [], commandCalls = []; let activeId = '', activeStatus = '', activeText = '', jobSeq = 0;
    await page.route('**/bigfish-voice/voiceprint/**', async (route) => {
      const u = new URL(route.request().url()); const p = u.pathname.split('/').pop();
      if (p === 'status') return json(route, 200, { ok: true, enrolled: vpEnrolled, dim: 192, threshold: 0.62, modelReady: true, createdAt: Date.now(), updatedAt: Date.now() });
      if (p === 'verify') { const b = JSON.parse(route.request().postData() || '{}'); vpCalls.push({ bytes: Math.round(String(b.audio || '').length * 0.75), at: Date.now() }); return json(route, 200, vpResponse); }
      if (p === 'enroll') { enrollCalls.push(1); vpEnrolled = true; return json(route, 200, { ok: true, enrolled: true, dim: 192, seconds: 4.2, threshold: 0.62 }); }
      if (p === 'clear') { vpEnrolled = false; return json(route, 200, { ok: true }); }
      return json(route, 404, { ok: false });
    });
    await page.route('**/bigfish-voice/quick/app-action', async (route) => { const b = JSON.parse(route.request().postData() || '{}'); appCalls.push(b); return json(route, 200, { matched: true, ok: true, engine: 'netease-direct', memoryHit: true, song: { id: '186016', name: '晴天', artist: '周杰伦' }, timings: { openMs: 12, wallMs: 24 }, message: '好，马上帮你播放晴天 - 周杰伦～' }); });

    // ---- v0.12.1 stateful DSH job mock ----
    let jobMode = 'needs', jobSeq2 = 0; const jobs = new Map(), cancelCallsX = [];
    await page.route('**/bigfish-voice/voiceprint/**', async (route) => {
      const p = new URL(route.request().url()).pathname.split('/').pop();
      if (p === 'status') return json(route, 200, { ok: true, enrolled: true, dim: 192, threshold: 0.55, modelReady: true, createdAt: Date.now(), updatedAt: Date.now() });
      if (p === 'verify') return json(route, 200, { ok: true, match: true, score: 0.86, threshold: 0.55 });
      return json(route, 200, { ok: true });
    });
    await page.route('**/bigfish-voice/quick/app-action', async (route) => json(route, 200, { matched: true, ok: true, engine: 'netease-direct', memoryHit: true, song: { id: '186016', name: '晴天', artist: '周杰伦' }, timings: { openMs: 12, wallMs: 24 }, message: '好，马上帮你播放晴天 - 周杰伦～' }));
    await page.route('**/bigfish-voice/command', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}'); commandCalls.push(body);
      const id = 'mock-v0121-' + (++jobSeq2); activeId = id; activeStatus = 'working'; activeText = body.text;
      jobs.set(id, { id, text: body.text, status: 'working', mode: jobMode, reply: '新任务已经完成：' + body.text, started: Date.now() });
      return json(route, 200, { ok: true, jobId: id, job: { id, status: 'working' } });
    });
    await page.route('**/bigfish-voice/job?id=*', async (route) => {
      const id = new URL(route.request().url()).searchParams.get('id'); const job = jobs.get(id); if (!job) return json(route, 404, { ok: false });
      if (job.status === 'working' && job.mode === 'needs' && Date.now() - job.started > 950) { job.status = 'needs-input'; job.pendingInput = ['question']; }
      if (job.status === 'working' && job.mode === 'done') { job.status = 'done'; }
      return json(route, 200, { ok: true, job: { id, status: job.status, text: job.text, reply: job.reply, pendingInput: job.pendingInput || [] } });
    });
    await page.route('**/bigfish-voice/cancel', async (route) => {
      const b = JSON.parse(route.request().postData() || '{}'); const job = jobs.get(b.jobId); cancelCallsX.push({ id: b.jobId, statusBefore: job && job.status });
      if (job && job.status !== 'done') job.status = 'cancelled';
      return json(route, 200, { ok: !!job, job: { id: b.jobId, status: job ? job.status : 'cancelled' } });
    });
    await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 });
    await page.waitForTimeout(1800);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500);
    await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('orb').click()); await page.waitForTimeout(350);
    const snap = () => page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const d = window.__bigfishVoiceDebug(); return { ...d, statusText: sh.getElementById('statusText')?.textContent || '', heroText: sh.getElementById('moodText')?.textContent || '', heroClass: sh.getElementById('heroTag')?.className || '', awakeClass: sh.getElementById('awakeTag')?.className || '', awakeText: sh.getElementById('awakeTag')?.textContent || '', heard: sh.getElementById('heard')?.textContent || '', convo: sh.getElementById('convo')?.innerText || '', orbClass: sh.getElementById('orb')?.className || '', now: Date.now() }; });
    const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout ' + label + ' snap=' + JSON.stringify(await snap()).slice(0, 1200)); await sleep(80); } };
    const settle = (pred, ms, label) => waitFor(async () => { const x = await snap(); if (!pred(x) || x.speaking || x.recognizing || x.capturing) return null; await sleep(450); const y = await snap(); return (!y.speaking && !y.recognizing && !y.capturing && pred(y)) ? y : null; }, ms, label);
    const quiescent = () => settle((x) => !x.busy, 12000, 'quiescent');
    const say = async (text) => { nextUtterance = text; const before = hearCalls.length; const t = Date.now(); await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13)); await waitFor(async () => { const d = await snap(); const h = hearCalls.length > before && d.speaking; return h ? d : null; }, 4000, 'recognized+speaking ' + text); return t; };


    const clickId = (id) => page.evaluate((id) => document.getElementById('bigfish-voice-root').shadowRoot.getElementById(id).click(), id);
    const s0 = await snap();
    const initial = await waitFor(async () => { const d = await snap(); return d.voiceprint && d.voiceprint.enrolled ? d : null; }, 5000, 'voiceprint status loaded');
    check('v0121.version', s0.version === '0.12.1', s0.version);
    check('initial.off', initial.phase === 'off' && !initial.enabled, initial.phase);
    await clickId('toggleBtn');
    const ready = await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' && d.lipAnalyser ? d : null; }, 14000, 'enabled mic');
    check('enable.ready', ready.enabled && ready.freshSessionGranted === true);
    await sleep(500);
    const lastAssistant = (x) => [...x.loggingMessages].reverse().find((m) => m.role === 'assistant')?.text || '';
    const assistantCount = (x, re) => x.loggingMessages.filter((m) => m.role === 'assistant' && re.test(m.text)).length;
    await say('大肥鱼');
    const awake0 = await settle((x) => x.awake && x.phase === 'standby' && !x.busy, 9000, 'wake before test');
    check('wake.ready', awake0.awake && awake0.enabled, { phase: awake0.phase, awake: awake0.awake });

    // ① 正常执行中来一句新话：不能静默吞掉，应口播“还在处理上一条”，但绝不能误取消或重复派发任务。
    jobMode = 'working';
    await say('帮我整理一下今天的安排');
    await waitFor(async () => { const d = await snap(); return commandCalls.length === 1 && d.busy && d.jobId && d.phase === 'thinking' && !d.speaking ? d : null; }, 9000, 'first job working');
    const job1 = activeId;
    const beforeNoticeSpeak = speakCalls.length;
    await say('今天天气怎么样');
    await waitFor(async () => { const d = await snap(); return speakCalls.length > beforeNoticeSpeak && d.heard.includes('还在忙'); }, 7000, 'busy notice spoken');
    const busyDone = await settle((x) => x.busy && !x.speaking && x.phase === 'thinking', 8000, 'busy notice finished');
    check('busy-voice.acknowledged-not-swallowed', busyDone.heard.includes('还在忙') && busyDone.jobId === job1, { heard: busyDone.heard });
    check('busy-voice.no-extra-task-or-cancel', commandCalls.length === 1 && cancelCallsX.length === 0 && jobs.get(job1).status !== 'cancelled', { commands: commandCalls.map((c) => c.text), cancels: cancelCallsX });

    // ② 任务停在“需要确认一个问题”：语音说「取消」一步放下，不走“确认结束”的二次确认。
    jobMode = 'needs';
    // job1 是 working 模式不会离开 working；另起新任务不行（busy），让 job1 的模式切为 needs 即可在下一轮轮询进入等待。
    jobs.get(job1).started = Date.now(); jobs.get(job1).mode = 'needs';
    await waitFor(async () => { const d = await snap(); return d.phase === 'needs-input' && !d.speaking && assistantCount(d, /不想继续或者想换个要求/) >= 1 ? d : null; }, 10000, 'needs-input prompt');
    const promptSnap = await snap();
    check('needs-input.prompt-offers-cancel-or-new', /直接说「取消」或新的吩咐/.test(lastAssistant(promptSnap)) && promptSnap.phase === 'needs-input' && promptSnap.jobNeedsInput === true, { last: lastAssistant(promptSnap), phase: promptSnap.phase, flag: promptSnap.jobNeedsInput });
    const beforeCancelSpoken = speakCalls.length;
    await say('取消');
    const afterCancel = await settle((x) => x.phase === 'standby' && x.awake && !x.busy && !x.jobId, 12000, 'cancel from needs-input');
    check('needs-input.voice-cancel-one-step', cancelCallsX.length === 1 && cancelCallsX[0].id === job1 && jobs.get(job1).status === 'cancelled', { cancels: cancelCallsX, status: jobs.get(job1).status });
    check('needs-input.voice-cancel-feedback-and-free', afterCancel.loggingMessages.some((m) => m.role === 'assistant' && m.text.includes('已经结束当前语音任务')) && afterCancel.loggingMessages.some((m) => m.role === 'system' && m.text.includes('任务正停在确认环节')) && speakCalls.length > beforeCancelSpoken, { last: lastAssistant(afterCancel), phase: afterCancel.phase, awake: afterCancel.awake, ttsCalls: speakCalls.length - beforeCancelSpoken });

    // ③ 等待确认时直接说一个新的任务：先静默放下旧任务，再把新话真正交给 DSH；新任务完成后正常播报。
    jobMode = 'needs'; activeStatus = 'working';
    await say('帮我查一下后天天气');
    const job2 = activeId;
    await waitFor(async () => { const d = await snap(); const j = jobs.get(job2); return j && j.status === 'needs-input' && d.phase === 'needs-input' && !d.speaking && d.jobId === job2 && assistantCount(d, /不想继续或者想换个要求/) >= 2 ? d : null; }, 11000, 'second job needs input');
    jobMode = 'done';
    await say('帮我记一下明天要买牛奶');
    const job3done = await settle((x) => commandCalls.length === 3 && x.loggingMessages.some((m) => m.role === 'assistant' && m.text.includes('新任务已经完成：帮我记一下明天要买牛奶')) && !x.busy, 16000, 'new utterance executed after old pending');
    const oldJob2 = jobs.get(job2), job3 = jobs.get(activeId);
    check('needs-input.new-request-cancels-old-quietly', cancelCallsX.length === 2 && cancelCallsX[1].id === oldJob2.id && oldJob2.status === 'cancelled', { cancels: cancelCallsX, old: oldJob2.status });
    check('needs-input.new-request-reaches-new-task', commandCalls.length === 3 && commandCalls[2].text === '帮我记一下明天要买牛奶' && commandCalls[2].freshSession === false && job3.status === 'done', { lastCommand: commandCalls[2], newJob: job3.status });
    check('needs-input.new-request-replies-normally', /新任务已经完成：帮我记一下明天要买牛奶/.test(lastAssistant(job3done)) && job3done.phase === 'standby' && job3done.awake, { last: lastAssistant(job3done), phase: job3done.phase });

    // ④ 30 秒仍无人确认：自动放下任务，不再永久卡住；静默取消不播“好，已经结束…”。
    jobMode = 'needs'; activeStatus = 'working';
    await say('帮我查一下下周天气');
    const job4 = activeId;
    await waitFor(async () => { const d = await snap(); const j = jobs.get(job4); return j && j.status === 'needs-input' && d.jobId === job4 && d.phase === 'needs-input' && !d.speaking ? d : null; }, 11000, 'fourth job waiting');
    const beforeAuto = Date.now(), cancelsBeforeAuto = cancelCallsX.length;
    const autoFreed = await settle((x) => !x.busy && !x.jobId && x.phase === 'standby' && x.awake && jobs.get(job4).status === 'cancelled', 39000, 'auto release after 30s');
    const elapsedAuto = Date.now() - beforeAuto - 650; // allow one polling frame
    check('needs-input.auto-release-30s', cancelCallsX.length === cancelsBeforeAuto + 1 && cancelCallsX.at(-1).id === job4 && elapsedAuto >= 28500 && elapsedAuto < 38000, { elapsedMs: elapsedAuto, cancels: cancelCallsX.at(-1) });
    check('needs-input.auto-release-quiet-free', autoFreed.loggingMessages.some((m) => m.role === 'system' && m.text.includes('超过 30 秒')) && autoFreed.loggingMessages.some((m) => m.role === 'system' && m.text.includes('已放下上一条任务')) && !/已经结束当前语音任务/.test(lastAssistant(autoFreed)), { last: lastAssistant(autoFreed), phase: autoFreed.phase });
    // 释放后仍可再次唤醒/交互（同一轮不重开语音、不新建普通会话）。
    await say('大肥鱼');
    const wakeAgain = await settle((x) => x.awake && x.loggingMessages.some((m) => m.role === 'assistant' && /我在|叫我|来啦|说吧|吩咐/.test(m.text)) && !x.busy, 9000, 'awake again after auto release');
    check('auto-release.voice-usable-again', wakeAgain.freshSessionGranted === false && commandCalls.length === 4 && cancelCallsX.length === 3, { fresh: wakeAgain.freshSessionGranted, commands: commandCalls.length });

    check('no.pageErrors', errs.length === 0, errs);
    console.log('SUMMARY', JSON.stringify({ jobs: [...jobs.values()].map((j) => [j.text, j.status]), cancelCalls: cancelCallsX.map((c) => c.id), elapsedAuto }));
  } finally { await ctx.close().catch(() => {}); if (failed) process.exitCode = 1; }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
