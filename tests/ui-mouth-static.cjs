/**
 * v0.3.1 口型克制回归：未唤醒(sleep)/待命(idle)/听用户说话(listening)/思考(thinking)时角色与嘴完全静止；
 * 只有大肥鱼自己的 TTS 真实播放后才按 --bf-talk 原地开合，主体不上下移动。
 * 运行：DSH_COOKIE=... PLAYWRIGHT_PATH=... CHROME_PATH=... node tests/ui-mouth-static.cjs
 */
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (v, n = 3) => +Number(v).toFixed(n);
(async () => {
  let cookie = null;
  for (const line of fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#') && !line.startsWith('#HttpOnly_')) continue;
    const f = line.replace(/^#HttpOnly_/, '').split('\t');
    if (f.length >= 7) { cookie = { name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }; break; }
  }
  const profile = path.join(os.tmpdir(), 'bigfish-mouth-static-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + process.env.FAKE_AUDIO, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  await ctx.grantPermissions(['microphone'], { origin: 'http://127.0.0.1:3080' });
  if (cookie) await ctx.addCookies([cookie]);
  const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 });
  await page.waitForTimeout(1800);
  await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
  await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
  await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500);

  const measure = () => page.evaluate(() => {
    const r = document.getElementById('bigfish-voice-root'); if (!r || !r.shadowRoot) return null; const s = r.shadowRoot;
    const stage = s.querySelector('#stage svg.bf-svg'); const wrap = s.querySelector('.wrap'); const cs = getComputedStyle;
    const bob = stage.querySelector('.bf-bob'); const br = bob.getBoundingClientRect();
    const visibleMouths = [...stage.querySelectorAll('.bf-mouth')].filter((m) => parseFloat(cs(m).opacity) > 0.05).map((m) => { const q = m.getBoundingClientRect(); return { cls: m.getAttribute('class'), opacity: cs(m).opacity, animation: cs(m).animationName, transform: cs(m).transform, rect: [q.x, q.y, q.width, q.height].map((v) => +v.toFixed(3)) }; });
    const talkShape = stage.querySelector('.bf-talk-shape'); const tr = talkShape ? talkShape.getBoundingClientRect() : null;
    const active = stage.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').map((a) => (a.animationName || ('transition:' + a.transitionProperty) || 'anim') + '@' + ((a.effect && a.effect.target && a.effect.target.getAttribute && a.effect.target.getAttribute('class')) || '?'));
    const d = window.__bigfishVoiceDebug ? window.__bigfishVoiceDebug() : null;
    return { version: d && d.version, mood: stage.dataset.mood, talkVar: wrap.style.getPropertyValue('--bf-talk'), talkShapeRect: tr ? [tr.x, tr.y, tr.width, tr.height].map((v) => +v.toFixed(3)) : null, bobAnim: cs(bob).animationName, bobTransform: cs(bob).transform, bobRect: [br.x, br.y, br.width, br.height].map((v) => +v.toFixed(3)), mouths: visibleMouths, active: [...new Set(active)].sort(), debug: d };
  });
  const sample = async (n, gap) => { const out = []; for (let i = 0; i < n; i++) { out.push(await measure()); await sleep(gap); } return out; };
  const same = (arr) => arr.every((r) => JSON.stringify(r) === JSON.stringify(arr[0]));
  const badAnim = (a) => a.some((x) => !x.startsWith('transition:') && /^bf-(breathe|sleep$|listen$|think-float|talk-bob|sad|listen-mouth|think-mouth)/.test(x));
  const nonSpeechClean = (arr, mood) => arr.every((x) => x.mood === mood && x.bobAnim === 'none' && (x.bobTransform === 'none' || x.bobTransform === 'matrix(1, 0, 0, 1, 0, 0)') && x.mouths.length === 1 && x.mouths[0].animation === 'none' && x.mouths[0].transform === 'none' && !badAnim(x.active) && parseFloat(x.talkVar || '0') === 0);
  const allStatic = (arr) => same(arr.map((x) => x.bobRect)) && same(arr.map((x) => JSON.stringify(x.mouths)));
  const report = {};
  // 1) 未唤醒：sleep
  let a = await sample(8, 90); report.sleep = { mood: [...new Set(a.map((x) => x.mood))], staticBody: same(a.map((x) => x.bobRect)), staticMouth: same(a.map((x) => JSON.stringify(x.mouths))), activeOnly: [...new Set(a.flatMap((x) => x.active))], mouth: a[0].mouths }; report.sleep.ok = nonSpeechClean(a, 'sleep') && allStatic(a);
  await page.screenshot({ path: path.join(__dirname, 'shots', 'v031-01-sleep.png') });
  // 2) 开启后还未说话：idle。假麦克风前 4 秒是静音，足够采样。
  await page.locator('#toggleBtn').click(); await sleep(550);
  let b = []; for (let i = 0; i < 12; i++) { const m = await measure(); if (m.mood !== 'idle') break; b.push(m); await sleep(110); }
  report.idle = { count: b.length, mood: [...new Set(b.map((x) => x.mood))], staticBody: same(b.map((x) => x.bobRect)), staticMouth: same(b.map((x) => JSON.stringify(x.mouths))), activeOnly: [...new Set(b.flatMap((x) => x.active))], mouth: b[0] && b[0].mouths }; report.idle.ok = b.length >= 6 && nonSpeechClean(b, 'idle') && allStatic(b);
  await page.screenshot({ path: path.join(__dirname, 'shots', 'v031-02-idle.png') });
  // 3) 用户说话：麦克风 VAD 触发 listening；只允许声波弧动，嘴保持闭合并静止。
  let lis = []; let seenListening = false; const t0 = Date.now(); while (Date.now() - t0 < 9000 && lis.length < 18) { const m = await measure(); if (m.mood === 'listening') { if (!seenListening) { seenListening = true; await page.screenshot({ path: path.join(__dirname, 'shots', 'v031-03-listening.png') }); await sleep(380); continue; } lis.push(m); } await sleep(35); }
  report.listening = { samples: lis.length, staticBody: same(lis.map((x) => x.bobRect)), staticMouth: same(lis.map((x) => JSON.stringify(x.mouths))), activeOnly: [...new Set(lis.flatMap((x) => x.active))], mouth: lis[0] && lis[0].mouths, heard: lis[0] && lis[lis.length - 1].debug && undefined }; report.listening.ok = lis.length >= 2 && nonSpeechClean(lis, 'listening') && allStatic(lis);
  // 4) 大肥鱼自己的 TTS 真正开始播放：仅嘴形原地缩放；主体矩形纹丝不动且没有整体位移动画。
  let sp = []; let seenSpeaking = false; const t1 = Date.now(); while (Date.now() - t1 < 12000 && sp.length < 22) { const m = await measure(); if (m.mood === 'speaking' && m.debug && m.debug.lipPlaying) { if (!seenSpeaking) { seenSpeaking = true; await sleep(180); continue; } if (parseFloat(m.talkVar) > 0.03) sp.push(m); } await sleep(32); }
  const heights = sp.map((x) => x.talkShapeRect && x.talkShapeRect[3]); const tops = sp.map((x) => x.talkShapeRect && x.talkShapeRect[1]);
  report.speaking = { samples: sp.length, talkRange: sp.length ? [Math.min(...sp.map((x) => +x.talkVar)), Math.max(...sp.map((x) => +x.talkVar))] : [], mouthHeightRange: heights.length ? [Math.min(...heights), Math.max(...heights)] : [], mouthTopRange: tops.length ? [Math.min(...tops), Math.max(...tops)] : [], staticBody: same(sp.map((x) => x.bobRect)), bobAnim: [...new Set(sp.map((x) => x.bobAnim))], activeOnly: [...new Set(sp.flatMap((x) => x.active))], badBodyAnim: badAnim(sp.flatMap((x) => x.active)) };
  if (sp.length) await page.screenshot({ path: path.join(__dirname, 'shots', 'v031-04-speaking.png') });
  report.speaking.ok = sp.length >= 6 && same(sp.map((x) => x.bobRect)) && !report.speaking.badBodyAnim && sp.every((x) => x.mouths.length === 1 && x.mouths[0].cls.includes('speaking') && x.mouths[0].animation === 'none') && Math.max(...heights) - Math.min(...heights) > 2 && Math.max(...tops) - Math.min(...tops) < 1.0;
  // 5) 播报结束后回到待机：嘴闭合，--bf-talk 归零，不再运动
  let end = []; let last = null; const t2 = Date.now(); while (Date.now() - t2 < 15000) { const m = await measure(); last = m; if (m.mood === 'idle' && !(m.debug && m.debug.speaking) && parseFloat(m.talkVar || '0') === 0) { await sleep(250); end = await sample(8, 90); break; } await sleep(80); }
  report.after = { samples: end.length, mood: [...new Set(end.map((x) => x.mood))], staticBody: same(end.map((x) => x.bobRect)), staticMouth: same(end.map((x) => JSON.stringify(x.mouths))), activeOnly: [...new Set(end.flatMap((x) => x.active))] }; report.after.ok = end.length > 0 && nonSpeechClean(end, 'idle') && allStatic(end);
  report.lastForAfter = last ? { mood: last.mood, talkVar: last.talkVar, debug: last.debug } : null; report.errors = errs.slice(0, 5); report.ok = !!(report.sleep.ok && report.idle.ok && report.listening.ok && report.speaking.ok && report.after.ok) && errs.length === 0;
  console.log('MOUTH_STATIC_REPORT ' + JSON.stringify(report));
  if (!report.ok) process.exitCode = 2;
  await ctx.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
