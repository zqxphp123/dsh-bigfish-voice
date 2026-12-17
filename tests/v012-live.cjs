// v0.12.0 验收：主人声纹闸门、直接音乐动作、首次普通会话创建策略。模拟麦克风帧走真实 VAD/降噪入口，Host 接口为确定性 mock。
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
    let vpEnrolled = true, vpEnabled = true; let vpResponse = { ok: true, match: true, score: 0.88, threshold: 0.62 }; const vpCalls = [], enrollCalls = [], appCalls = [], commandCalls = []; let activeId = '', activeStatus = '', activeText = '', jobSeq = 0;
    const vpStatus = () => ({ ok: true, enrolled: vpEnrolled, enabled: vpEnabled, active: vpEnrolled && vpEnabled, dim: 192, threshold: 0.55, modelReady: true, createdAt: Date.now(), updatedAt: Date.now() });
    await page.route('**/bigfish-voice/voiceprint/**', async (route) => {
      const u = new URL(route.request().url()); const p = u.pathname.split('/').pop();
      if (p === 'status') return json(route, 200, vpStatus());
      if (p === 'enabled') { const b = JSON.parse(route.request().postData() || '{}'); if (typeof b.enabled !== 'boolean') return json(route, 400, { ok: false, message: 'bad enabled' }); vpEnabled = b.enabled; return json(route, 200, vpStatus()); }
      if (p === 'verify') { const b = JSON.parse(route.request().postData() || '{}'); vpCalls.push({ bytes: Math.round(String(b.audio || '').length * 0.75), at: Date.now() }); return json(route, 200, vpResponse); }
      if (p === 'enroll') { enrollCalls.push(1); vpEnrolled = true; return json(route, 200, { ok: true, enrolled: true, dim: 192, seconds: 4.2, threshold: 0.62 }); }
      if (p === 'reset' || p === 'clear') { vpEnrolled = false; return json(route, 200, { ok: true, enrolled: false }); }
      return json(route, 404, { ok: false });
    });
    await page.route('**/bigfish-voice/quick/app-action', async (route) => { const b = JSON.parse(route.request().postData() || '{}'); appCalls.push(b); return json(route, 200, { matched: true, ok: true, engine: 'netease-direct', memoryHit: true, song: { id: '186016', name: '晴天', artist: '周杰伦' }, timings: { openMs: 12, wallMs: 24 }, message: '好，马上帮你播放晴天 - 周杰伦～' }); });
    await page.route('**/bigfish-voice/command', async (route) => { const body = JSON.parse(route.request().postData() || '{}'); commandCalls.push(body); activeId = 'mock-v012-' + (++jobSeq); activeStatus = 'working'; activeText = body.text; return json(route, 200, { ok: true, jobId: activeId, job: { id: activeId, status: 'working' } }); });
    await page.route('**/bigfish-voice/job?id=*', async (route) => { const id = new URL(route.request().url()).searchParams.get('id'); if (id !== activeId) return json(route, 404, { ok: false }); if (activeStatus === 'working') { activeStatus = 'done'; activeText = '大模型已完成。'; } return json(route, 200, { ok: true, job: { id, status: activeStatus, text: activeText, reply: '大模型已完成。' } }); });
    await page.route('**/bigfish-voice/cancel', async (route) => { const b = JSON.parse(route.request().postData() || '{}'); if (b.jobId === activeId) activeStatus = 'cancelled'; return json(route, 200, { ok: true, job: { id: b.jobId, status: activeStatus } }); });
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
    check('v012.version', s0.version === '0.12.2', s0.version);
    const initial = await waitFor(async () => { const d = await snap(); return d.voiceprint && d.voiceprint.enrolled ? d : null; }, 5000, 'voiceprint status loaded');
    check('initial.off', initial.phase === 'off' && !initial.enabled && !initial.freshSessionGranted, { phase: initial.phase, enabled: initial.enabled, fresh: initial.freshSessionGranted, vp: initial.voiceprint });
    // 填用户称呼等实际页面有多个已启用偏好残留时不影响本隔离 profile。
    await clickId('toggleBtn');
    const ready = await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' && d.lipAnalyser ? d : null; }, 12000, 'enabled mic');
    check('enable.grants-one-fresh-session', ready.freshSessionGranted === true && ready.voiceprint.enrolled === true, { fresh: ready.freshSessionGranted, vp: ready.voiceprint });
    await page.waitForTimeout(450);

    // ① 音乐/环境里的旁人声音：声纹核验失败，绝不调用 ASR，更不进入交流。
    vpResponse = { ok: true, match: false, score: 0.31, threshold: 0.62 }; nextUtterance = '大肥鱼，打开QQ';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    const rejected = await waitFor(async () => { const d = await snap(); return vpCalls.length >= 1 && d.voiceprint.rejected >= 1 && d.voiceprint.status !== 'verifying' ? d : null; }, 6000, 'non-owner rejected');
    await sleep(800); const afterReject = await snap();
    check('nonowner.reaches-voiceprint-only', vpCalls.length === 1 && vpCalls[0].bytes > 15000 && hearCalls.length === 0, { vpCalls: vpCalls.length, bytes: vpCalls[0] && vpCalls[0].bytes, hearCalls: hearCalls.length });
    check('nonowner.not-transcribed-not-awake', afterReject.enabled && !afterReject.awake && !afterReject.capturing && afterReject.loggingMessages.length === 0 && afterReject.voiceprint.rejected === 1 && afterReject.voiceprint.accepted === 0, { awake: afterReject.awake, capturing: afterReject.capturing, vp: afterReject.voiceprint, logs: afterReject.loggingMessages.length });
    await page.evaluate(() => { const sh=document.getElementById('bigfish-voice-root').shadowRoot; const det=sh.querySelector('details.settings'); det.open=true; sh.getElementById('voiceprintState').scrollIntoView({block:'center'}); }); await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(outDir, 'v012-01-voiceprint-locked.png') });

    // ② 主人真实通过核验后：才送 ASR 并唤醒。
    vpResponse = { ok: true, match: true, score: 0.89, threshold: 0.62 }; nextUtterance = '大肥鱼';
    await page.evaluate(() => { const sh=document.getElementById('bigfish-voice-root').shadowRoot; sh.getElementById('panel').scrollTop=0; }); await page.waitForTimeout(250);
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    const woke = await waitFor(async () => { const d = await snap(); return d.awake && hearCalls.length === 1 && vpCalls.length === 2 && d.voiceprint.accepted >= 1 ? d : null; }, 8000, 'owner wakes');
    const wakeDone = await settle((x) => x.awake && x.logs >= 1, 6000, 'greeting done');
    check('owner.accepted-and-transcribed', vpCalls.length === 2 && hearCalls.length === 1 && wakeDone.voiceprint.accepted === 1 && wakeDone.voiceprint.rejected === 1, { vp: wakeDone.voiceprint, hear: hearCalls.length, score: wakeDone.voiceprint.lastScore });
    await page.screenshot({ path: path.join(outDir, 'v012-02-owner-wake.png') });

    // ③ 本轮首次走 DSH：必须携带 freshSession:true，只创建一次普通会话。
    vpResponse = { ok: true, match: true, score: 0.87, threshold: 0.62 }; nextUtterance = '帮我整理一下今天的安排';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => { const d = await snap(); return commandCalls.length === 1 ? d : null; }, 8000, 'first command');
    const cmd1 = await settle((x) => commandCalls.length === 1 && x.loggingMessages.some((m) => m.role === 'assistant' && m.text.includes('大模型已完成')), 12000, 'first command done');
    check('first-command.freshSession-true', commandCalls[0].freshSession === true && cmd1.freshSessionGranted === false && cmd1.jobId === null, { sent: commandCalls[0], flag: cmd1.freshSessionGranted });

    // ④ 同一轮继续说 DSH 任务：不再新建；音乐动作直接走 app-action，不进大模型任务。
    vpResponse = { ok: true, match: true, score: 0.86, threshold: 0.62 }; nextUtterance = '播放晴天';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    const appDone = await settle((x) => appCalls.length === 1 && x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('晴天'), 10000, 'direct music');
    check('music.direct-without-LLM', appCalls.length === 1 && appCalls[0].text === '播放晴天' && commandCalls.length === 1 && appDone.loggingMessages.some((m) => m.role === 'system' && m.text.includes('音乐直达') && m.text.includes('未经过大模型')), { appCalls, commands: commandCalls.length, last: appDone.loggingMessages.at(-1) });

    // ⑤ 第二轮任务不再新建普通会话；再次喊唤醒词也不会重置授权。
    vpResponse = { ok: true, match: true, score: 0.85, threshold: 0.62 }; nextUtterance = '再帮我查一下明天的天气';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => { const d = await snap(); return commandCalls.length === 2 ? d : null; }, 8000, 'second command');
    const cmd2 = await settle((x) => commandCalls.length === 2 && x.loggingMessages.filter((m) => m.role === 'assistant' && m.text.includes('大模型已完成')).length >= 2, 12000, 'second command done');
    check('later-command.no-new-session', commandCalls[1].freshSession === false && cmd2.freshSessionGranted === false, { sent: commandCalls[1], flag: cmd2.freshSessionGranted });

    // ⑥ 重开页面自动恢复语音（非用户主动重新开启）不能新建普通会话。
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 }); await page.waitForTimeout(2200);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(1000);
    const auto = await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' && d.denoise === 'active' ? d : null; }, 14000, 'auto restore mic');
    check('reload.auto-restore-no-fresh-grant', auto.freshSessionGranted === false, { enabled: auto.enabled, fresh: auto.freshSessionGranted, phase: auto.phase });
    // 重新加载后主人在场，说唤醒词；自动恢复后的首条任务绝不能新建会话。
    nextUtterance = '大肥鱼'; await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    const woke2 = await settle((x) => x.awake && x.logs >= 1, 9000, 'wake after reload');
    vpResponse = { ok: true, match: true, score: 0.87, threshold: 0.62 }; nextUtterance = '帮我记录一件小事';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => commandCalls.length === 3, 8000, 'post-reload command');
    await settle((x) => commandCalls.length === 3 && x.loggingMessages.filter((m) => m.role === 'assistant' && m.text.includes('大模型已完成')).length >= 1, 12000, 'post-reload command done');
    check('post-reload-command.freshSession-false', commandCalls[2].freshSession === false, commandCalls[2]);

    // ⑦ 只有用户主动关闭再开启，下一次才重新发放 freshSession:true。
    await clickId('toggleBtn'); await waitFor(async () => { const d = await snap(); return !d.enabled && d.phase === 'off' ? d : null; }, 6000, 'disabled');
    await clickId('toggleBtn'); const reenabled = await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' && d.denoise === 'active' ? d : null; }, 12000, 're-enabled');
    check('manual-reenable.new-grant', reenabled.freshSessionGranted === true, { fresh: reenabled.freshSessionGranted });
    await sleep(450); nextUtterance = '大肥鱼'; const hearBeforeReenable = hearCalls.length; const logsBeforeReenable = (await snap()).logs;
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await settle((x) => x.awake && hearCalls.length > hearBeforeReenable && x.logs > logsBeforeReenable, 9000, 'wake after reenable');
    const doneBeforeReenable = (await snap()).loggingMessages.filter((m) => m.role === 'assistant' && m.text.includes('大模型已完成')).length;
    vpResponse = { ok: true, match: true, score: 0.88, threshold: 0.62 }; nextUtterance = '帮我规划一下周末';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => commandCalls.length === 4, 8000, 'command after reenable');
    await settle((x) => commandCalls.length === 4 && x.loggingMessages.filter((m) => m.role === 'assistant' && m.text.includes('大模型已完成')).length > doneBeforeReenable, 12000, 'command after reenable done');
    check('manual-reenable-command.freshSession-true', commandCalls[3].freshSession === true, commandCalls[3]);
    check('vp.calls.counts', vpCalls.length >= 5 && hearCalls.length >= 5, { vpCalls: vpCalls.length, hearCalls: hearCalls.length });

    // ⑧ v0.12.2 声纹校验可开关：关闭后不调用声纹模型也不要求已录入，清晰人声直接进入 ASR；重开恢复只认主人。
    const vpUi = () => page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const b = sh.getElementById('vpGateBtn'); return { state: sh.getElementById('voiceprintState').textContent, btn: b && b.textContent, pressed: b && b.getAttribute('aria-pressed'), note: sh.getElementById('voiceprintNote').textContent }; });
    const shotVp = async (name) => { await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const det = sh.querySelector('details.settings'); det.open = true; const panel = sh.getElementById('panel'); if (!panel.classList.contains('open')) sh.getElementById('orb').click(); }); await page.waitForTimeout(350); await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const box = sh.getElementById('voiceprintBox'); const panel = sh.getElementById('panel'); const br = box.getBoundingClientRect(), pr = panel.getBoundingClientRect(); panel.scrollTop += br.top - pr.top - 72; }); await page.waitForTimeout(350); await page.screenshot({ path: path.join(outDir, name) }); };
    const uiOn = await vpUi();
    check('gate.initial-on-ui', uiOn.state.includes('已锁定主人声纹') && uiOn.btn === '关闭声纹校验' && uiOn.pressed === 'true' && uiOn.note.includes('仅主人本人通过核验'), uiOn);
    await shotVp('v0122-01-voiceprint-gate-on.png');
    const vpCallsBeforeOff = vpCalls.length;
    await clickId('vpGateBtn');
    const gateOff = await waitFor(async () => { const d = await snap(); return d.voiceprint.enabled === false && d.voiceprint.enrolled === true && d.voiceprint.status === 'idle' && !d.voiceprint.busy ? d : null; }, 6000, 'voiceprint gate off');
    const uiOff = await vpUi();
    check('gate.off-ui-and-profile-kept', gateOff.voiceprint.enrolled === true && gateOff.voiceprint.active === false && uiOff.state.includes('声纹校验已关闭') && uiOff.btn === '开启声纹校验' && uiOff.pressed === 'false' && uiOff.note.includes('仍保留') && gateOff.loggingMessages.some((m) => m.role === 'system' && m.text.includes('已关闭主人声纹校验')), { vp: gateOff.voiceprint, ui: uiOff });
    await shotVp('v0122-02-voiceprint-gate-off.png');
    vpResponse = { ok: true, match: false, score: 0.21, threshold: 0.55 }; nextUtterance = '大肥鱼'; const hearBeforeBypass = hearCalls.length;
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => { const d = await snap(); return hearCalls.length > hearBeforeBypass ? d : null; }, 8000, 'bypass reaches ASR');
    const bypassDone = await settle((x) => hearCalls.length > hearBeforeBypass && !x.recognizing && x.voiceprint.status !== 'verifying', 8000, 'bypass reply settled');
    check('gate.off-skips-verifier-and-transcribes', vpCalls.length === vpCallsBeforeOff && hearCalls.length === hearBeforeBypass + 1 && bypassDone.voiceprint.accepted === 0 && bypassDone.voiceprint.rejected === 0 && bypassDone.voiceprint.lastScore === null, { vpCalls: vpCalls.length - vpCallsBeforeOff, hear: hearCalls.length - hearBeforeBypass, vp: bypassDone.voiceprint });

    // 刷新后关闭状态仍生效：自动恢复监听，不需要重新录入，也不会新建会话。
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 }); await page.waitForTimeout(2200);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(1000);
    const autoOff = await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' && d.denoise === 'active' && d.voiceprint.status !== 'verifying' ? d : null; }, 14000, 'auto restore with gate off');
    const uiOffReload = await vpUi();
    check('gate.off-persists-after-reload', autoOff.voiceprint.enabled === false && autoOff.voiceprint.enrolled === true && autoOff.voiceprint.active === false && autoOff.freshSessionGranted === false && uiOffReload.btn === '开启声纹校验' && uiOffReload.note.includes('仍保留'), { vp: autoOff.voiceprint, ui: uiOffReload });
    const vpCallsBeforeOffReload = vpCalls.length; const hearBeforeOffReload = hearCalls.length; nextUtterance = '大肥鱼';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => { const d = await snap(); return hearCalls.length > hearBeforeOffReload ? d : null; }, 8000, 'bypass after reload');
    await settle((x) => hearCalls.length > hearBeforeOffReload && x.voiceprint.status !== 'verifying', 8000, 'bypass after reload settled');
    check('gate.off-after-reload-still-bypasses', vpCalls.length === vpCallsBeforeOffReload && hearCalls.length === hearBeforeOffReload + 1, { vpCalls: vpCalls.length - vpCallsBeforeOffReload, hear: hearCalls.length - hearBeforeOffReload });

    // 重新开启：立即恢复只认主人；模拟的非主人声纹被拒，不进 ASR。
    await clickId('vpGateBtn');
    const gateOn = await waitFor(async () => { const d = await snap(); return d.voiceprint.enabled === true && d.voiceprint.active === true && !d.voiceprint.busy ? d : null; }, 6000, 'voiceprint gate on');
    const uiOnAgain = await vpUi();
    check('gate.reenable-ui-active', gateOn.voiceprint.enrolled === true && uiOnAgain.state.includes('已锁定主人声纹') && uiOnAgain.btn === '关闭声纹校验' && uiOnAgain.pressed === 'true' && gateOn.loggingMessages.some((m) => m.role === 'system' && m.text.includes('已开启主人声纹校验')), { vp: gateOn.voiceprint, ui: uiOnAgain });
    await clickId('toggleBtn'); await waitFor(async () => { const d = await snap(); return !d.enabled && d.phase === 'off' ? d : null; }, 6000, 'mic off for clean reject test');
    await clickId('toggleBtn'); await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' && d.lipAnalyser ? d : null; }, 12000, 'mic on for reject test'); await sleep(500);
    const vpCallsBeforeOn = vpCalls.length; const hearBeforeReject = hearCalls.length; vpResponse = { ok: true, match: false, score: 0.22, threshold: 0.55 }; nextUtterance = '大肥鱼';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => { const d = await snap(); return vpCalls.length > vpCallsBeforeOn && d.voiceprint.rejected >= 1 && d.voiceprint.status !== 'verifying' ? d : null; }, 8000, 'reject when reenabled');
    await sleep(700); const afterOnReject = await snap();
    check('gate.reenabled-blocks-nonowner', vpCalls.length === vpCallsBeforeOn + 1 && hearCalls.length === hearBeforeReject && !afterOnReject.awake && afterOnReject.voiceprint.rejected === 1 && afterOnReject.voiceprint.accepted === 0, { vpCalls: vpCalls.length - vpCallsBeforeOn, hear: hearCalls.length - hearBeforeReject, vp: afterOnReject.voiceprint, awake: afterOnReject.awake });

    // 关闭后删除声纹：保持关闭且不打断已开启的监听；没有档案仍可识别。
    await clickId('vpGateBtn'); await waitFor(async () => { const d = await snap(); return d.voiceprint.enabled === false && !d.voiceprint.busy ? d : null; }, 6000, 'off before clear');
    const beforeClear = await snap();
    await clickId('vpClearBtn');
    const afterClear = await waitFor(async () => { const d = await snap(); return d.voiceprint.enrolled === false && !d.voiceprint.busy && d.voiceprint.status === 'idle' ? d : null; }, 6000, 'clear while gate off');
    const uiAfterClear = await vpUi();
    check('gate.off-clear-keeps-gate-off-and-mic', autoOff.enabled === true && afterClear.enabled === beforeClear.enabled && afterClear.voiceprint.enabled === false && afterClear.voiceprint.active === false && uiAfterClear.btn === '开启声纹校验' && uiAfterClear.state.includes('校验已关闭') && uiAfterClear.note.includes('无需录入'), { enabled: afterClear.enabled, vp: afterClear.voiceprint, ui: uiAfterClear });
    const vpCallsBeforeAnon = vpCalls.length; const hearBeforeAnon = hearCalls.length; nextUtterance = '大肥鱼';
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => { const d = await snap(); return hearCalls.length > hearBeforeAnon ? d : null; }, 8000, 'anonymous allowed when off');
    check('gate.off-no-profile-still-transcribes', vpCalls.length === vpCallsBeforeAnon && hearCalls.length === hearBeforeAnon + 1, { vpCalls: vpCalls.length - vpCallsBeforeAnon, hear: hearCalls.length - hearBeforeAnon });
    check('no.pageErrors', errs.length === 0, errs);
    console.log('SUMMARY', JSON.stringify({ freshFlags: commandCalls.map((c) => c.freshSession), appCalls: appCalls.length, vpCalls: vpCalls.length, hearCalls: hearCalls.length, gateEnd: { enabled: (await snap()).voiceprint.enabled } }));
  } finally { await ctx.close().catch(() => {}); if (failed) process.exitCode = 1; }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
