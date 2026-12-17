// v0.7.1 验收：真实启用麦克风会话状态机（合成音频帧走真实 VAD/识别入口；hear/speak/quick 使用确定性 mock）。
// 验证：喊“大肥鱼”后进入交流中并保持满 30 秒；交流（含不带唤醒词的快捷指令）会续期；30 秒无交流才待机；再次唤醒恢复交流。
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
  const profile = path.join(os.tmpdir(), 'bigfish-v071-session-profile'); fs.rmSync(profile, { recursive: true, force: true });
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
    const s0 = await snap();
    check('version.loaded.0.8.0', s0.version === '0.11.0', s0.version);
    check('initial.off.sleep', s0.phase === 'off' && !s0.awake && s0.mood === 'sleep', { phase: s0.phase, mood: s0.mood });
    await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('toggleBtn').click());
    const ready = await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' && d.lipAnalyser ? d : null; }, 8000, 'enabled mic');
    check('enabled.standby.idle-label', ready.awake === false && ready.mood === 'idle' && ready.heroText.includes('待机中') && ready.statusText.includes('待机'), { awake: ready.awake, mood: ready.mood, hero: ready.heroText, status: ready.statusText });
    await page.screenshot({ path: path.join(outDir, 'v071-01-enabled-standby.png') });

    // ① 真实 VAD → /voice/hear("大肥鱼") → 问候播完后进入交流中，应给满 30 秒（不是立刻待机）。
    await say('大肥鱼');
    const wake1 = await settle((x) => x.awake && x.logs >= 1, 8000, 'wake greeting');
    const tW = wake1.now;
    await page.screenshot({ path: path.join(outDir, 'v071-02-chatting-after-wake.png') });
    check('wake1.chatting-not-standby', wake1.awake && wake1.phase === 'standby' && wake1.mood === 'live', { awake: wake1.awake, phase: wake1.phase, mood: wake1.mood, lastActivityKind: wake1.lastActivityKind });
    check('wake1.labels-chatting', wake1.heroText === '大肥鱼 · 交流中' && wake1.statusText.includes('交流中') && wake1.awakeText === '交流中' && wake1.awakeClass.includes('show') && wake1.orbClass.includes('live'), { hero: wake1.heroText, status: wake1.statusText, tag: wake1.awakeText, orb: wake1.orbClass });
    check('wake1.full-30s-window', wake1.awakeUntil - tW >= 29400 && wake1.awakeUntil - tW <= 31000 && wake1.awakeRemaining >= 28500, { fromWakeMs: wake1.awakeUntil - tW, remaining: wake1.awakeRemaining });

    // ② 约 4.5 秒后，不带唤醒词直接说快捷指令：必须识别并执行，而且给交流会话续满 30 秒。
    await sleep(4500);
    const midBefore = await snap();
    check('mid.still-awake-before-followup', midBefore.awake && midBefore.mood === 'live' && midBefore.awakeRemaining < 26000, { remaining: midBefore.awakeRemaining });
    await say('打开QQ');
    const afterQuick = await settle((x) => x.awake && x.convo.includes('已经帮你打开QQ') && quickCalls.length === 1, 8000, 'quick followup');
    const tF = afterQuick.now;
    check('followup.quick-succeeded-without-wake-word', quickCalls.length === 1 && quickCalls[0].app === 'qq', quickCalls);
    check('followup.still-chatting', afterQuick.awake && afterQuick.mood === 'live' && afterQuick.heroText.includes('交流中') && afterQuick.statusText.includes('交流中'), { mood: afterQuick.mood, hero: afterQuick.heroText, status: afterQuick.statusText });
    check('followup.renews-deadline', afterQuick.awakeUntil - wake1.awakeUntil >= 3500 && afterQuick.awakeUntil - tF >= 29400 && afterQuick.awakeRemaining >= 28500, { extendedMs: afterQuick.awakeUntil - wake1.awakeUntil, remaining: afterQuick.awakeRemaining, lastActivityKind: afterQuick.lastActivityKind });
    await page.screenshot({ path: path.join(outDir, 'v071-03-followup-quick-chatting.png') });

    // ③ 越过第一次唤醒的原始截止线 2 秒后仍在交流中（因为刚才的交流续期了）。
    await sleep(Math.max(0, (wake1.awakeUntil + 2000) - Date.now()));
    const beyondOld = await snap();
    check('renewed.beyond-original-deadline-still-awake', beyondOld.awake && beyondOld.mood === 'live' && beyondOld.awakeUntil === afterQuick.awakeUntil, { sinceWakeMs: beyondOld.now - tW, remaining: beyondOld.awakeRemaining });
    await page.screenshot({ path: path.join(outDir, 'v071-04-beyond-original-deadline-still-chatting.png') });

    // ④ 从最后一次交流起持续无交流满 30 秒 → 自动回待机。期间不能打扰。
    const timedOut = await waitFor(async () => { const d = await snap(); return (!d.awake && d.mood === 'idle') ? d : null; }, Math.max(1000, afterQuick.awakeUntil - Date.now() + 6000), 'idle timeout');
    const elapsedSinceReply = timedOut.now - tF;
    check('timeout.waited-full-idle-window', elapsedSinceReply >= 29000 && elapsedSinceReply <= 34000, { elapsedSinceReply, budget: 30000, awakeUntil: timedOut.awakeUntil });
    check('timeout.back-to-idle-labels', timedOut.phase === 'standby' && !timedOut.awake && timedOut.mood === 'idle' && timedOut.heroText === '大肥鱼 · 待机中' && timedOut.statusText.includes('待机') && !timedOut.awakeClass.includes('show') && !timedOut.orbClass.includes('live'), { phase: timedOut.phase, mood: timedOut.mood, hero: timedOut.heroText, status: timedOut.statusText, orb: timedOut.orbClass });
    check('timeout.heard-feedback', timedOut.heard.includes('30 秒没有新交流'), timedOut.heard);
    await page.screenshot({ path: path.join(outDir, 'v071-05-timeout-standby.png') });

    // ⑤ 待机后说普通指令不应执行；再次喊「大肥鱼」恢复交流，随后无需再喊即可继续对话。
    nextUtterance = '打开微信'; const hcBefore = hearCalls.length;
    await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13));
    await waitFor(async () => hearCalls.length > hcBefore ? true : null, 4000, 'ignored standby utterance input');
    await sleep(700); const ignored = await snap();
    check('standby.ignores-command-until-wake', !ignored.awake && quickCalls.length === 1 && !ignored.convo.includes('微信'), { awake: ignored.awake, quickCalls: quickCalls.length });
    await say('大肥鱼'); // 注意：say 的 before 比较，此刻 hearCalls 已增加1，会等待下一次；
    const wake2 = await settle((x) => x.awake && x.mood === 'live', 8000, 'wake2');
    check('wake2.enters-chatting-again', wake2.awake && wake2.mood === 'live' && wake2.heroText === '大肥鱼 · 交流中' && wake2.statusText.includes('交流中') && wake2.awakeRemaining >= 28500, { mood: wake2.mood, remaining: wake2.awakeRemaining });
    await page.screenshot({ path: path.join(outDir, 'v071-06-second-wake-chatting.png') });
    await say('打开微信');
    const afterQuick2 = await settle((x) => x.awake && quickCalls.length === 2 && x.convo.includes('已经帮你打开微信'), 8000, 'second followup');
    check('wake2.followup-without-wake-word', afterQuick2.awake && quickCalls.length === 2 && quickCalls[1].app === 'wechat' && afterQuick2.mood === 'live', { quickCalls, mood: afterQuick2.mood });
    check('no.pageErrors', errs.length === 0, errs);
    console.log('SUMMARY', JSON.stringify({ wakeToFollowupMs: tF - tW, followupToTimeoutMs: elapsedSinceReply, quickCalls, hearCalls: hearCalls.length, speakCalls: speakCalls.length }));
  } finally { await ctx.close().catch(() => {}); if (failed) process.exitCode = 1; }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
