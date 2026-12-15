/**
 * 鲸鱼少女形象 + 真实音频口型联动测试（不依赖大模型，只测唤醒→问候播报）。
 * 运行：DSH_URL='http://127.0.0.1:3080/?token=...' PLAYWRIGHT_PATH=... CHROME_PATH=... node tests/ui-mascot.cjs
 */
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function makeSilence(file) {
  const sr = 16000, secs = 2, dataLen = sr * secs * 2; const b = Buffer.alloc(44 + dataLen);
  b.write('RIFF', 0); b.writeUInt32LE(36 + dataLen, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(dataLen, 40);
  fs.writeFileSync(file, b);
}
(async () => {
  // 需要一个已登录 DSH 的浏览器 cookie jar（Netscape 格式）或直接的 DSH_URL。测试用独立 profile 与假麦克风，不接触真实用户页面。
  let cookie = null;
  if (process.env.DSH_COOKIE) {
    for (const line of fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/)) {
      if (!line.trim() || line.startsWith('#') && !line.startsWith('#HttpOnly_')) continue;
      const f = line.replace(/^#HttpOnly_/, '').split('\t');
      if (f.length >= 7) { cookie = { name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }; break; }
    }
  }
  const url = process.env.DSH_URL || 'http://127.0.0.1:3080/';
  if (!process.env.DSH_URL && !cookie) throw new Error('请设置 DSH_COOKIE（Netscape cookie jar）或 DSH_URL（带 token 的地址）');
  const profile = path.join(os.tmpdir(), 'bigfish-mascot-test-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  let audio = process.env.FAKE_AUDIO;
  if (!audio) { audio = path.join(os.tmpdir(), 'bigfish-silence.wav'); makeSilence(audio); }
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + audio, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  await ctx.grantPermissions(['microphone'], { origin: 'http://127.0.0.1:3080' });
  if (cookie) await ctx.addCookies([cookie]);
  const page = ctx.pages()[0] || await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 500)));
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 });
  await page.waitForTimeout(1800);
  await page.evaluate(() => { const boot = document.querySelector('.dsvs-boot'); if (boot) boot.click(); });
  await page.waitForTimeout(500);
  await page.evaluate(async () => { const mask = document.querySelector('.dshpp-welcome-mask'); if (mask) { const cb = mask.querySelector('input'); const btn = mask.querySelector('button.primary') || mask.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
  await page.waitForTimeout(1300);
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(500);
  const inspect = () => page.evaluate(() => {
    const r = document.getElementById('bigfish-voice-root'); if (!r || !r.shadowRoot) return null; const s = r.shadowRoot;
    const t = (id) => { const e = s.getElementById(id); return e ? e.textContent.trim() : ''; };
    const wrap = s.querySelector('.wrap'); const stage = s.querySelector('#stage svg.bf-svg'); const orb = s.querySelector('#orb .orbArt svg.bf-svg');
    return { status: t('statusText'), heard: t('heard'), toggle: t('toggleBtn'), stopHidden: s.getElementById('stopBtn').hidden, moodText: t('moodText'), mood: stage && stage.dataset.mood, orbMood: orb && orb.dataset.mood, talkVar: wrap.style.getPropertyValue('--bf-talk'), liveShown: s.getElementById('liveBubble').classList.contains('show'), liveText: t('liveBubble'), hint: t('hint'), debug: window.__bigfishVoiceDebug ? window.__bigfishVoiceDebug() : null, orbRect: s.getElementById('orb').getBoundingClientRect().toJSON(), panelRect: s.getElementById('panel').getBoundingClientRect().toJSON() };
  });
  console.log('INITIAL', JSON.stringify(await inspect()));
  await page.screenshot({ path: path.join(outDir, '01-idle.png') });
  await page.locator('#toggleBtn').click();
  for (let i = 0; i < 60; i++) { const st = await inspect(); if (st.toggle.includes('关闭')) break; await sleep(120); }
  await sleep(600);
  let st = await inspect(); console.log('ENABLED', JSON.stringify({ status: st.status, mood: st.mood, label: st.moodText, orb: st.orbRect, panel: st.panelRect, dbg: st.debug }));
  await page.screenshot({ path: path.join(outDir, '02-standby.png') });
  // 直接打字“大肥鱼”触发本地唤醒问候（走真实 TTS，但不调用大模型）
  await page.locator('#typeInput').fill('大肥鱼'); await page.locator('#typeInput').press('Enter');
  let sawSpeaking = false, shotTalk = false, maxTalk = 0, values = [];
  for (let i = 0; i < 160; i++) {
    st = await inspect();
    if (st && st.mood === 'speaking') {
      sawSpeaking = true;
      const talk = parseFloat(st.talkVar || '0'); values.push(talk); if (talk > maxTalk) maxTalk = talk;
      if (!shotTalk && talk > 0.45) { await page.screenshot({ path: path.join(outDir, '03-speaking.png') }); shotTalk = true; console.log('SPEAK_SNAPSHOT', JSON.stringify({ talk, dbg: st.debug, live: st.liveShown, text: st.liveText })); }
    } else if (sawSpeaking && st && st.mood !== 'speaking') break;
    await sleep(45);
  }
  const uniq = new Set(values.map((v) => v.toFixed(2))).size;
  const realSamples = values.filter((v) => v > 0.05).length;
  console.log('LIP', JSON.stringify({ sawSpeaking, shotTalk, samples: values.length, uniqLevels: uniq, maxTalk: +maxTalk.toFixed(3), realSamples }));
  await sleep(500); st = await inspect(); console.log('AFTER_GREETING', JSON.stringify({ status: st.status, mood: st.mood, label: st.moodText, talkVar: st.talkVar, stopHidden: st.stopHidden, dbg: st.debug }));
  await page.screenshot({ path: path.join(outDir, '04-awake-standby.png') });
  if (process.env.UI_FLOW_REAL === '1') {
    // 可选：真实经过 DSH 会话的一次小任务，验证 thinking → speaking → standby 全链路（会消耗一次模型调用）
    await page.locator('#typeInput').fill('大肥鱼，请只回复五个字：大肥鱼收到。不要调用工具，不要解释。');
    await page.locator('#typeInput').press('Enter');
    let sawThinking = false, sawFinal = false, finalText = '', sawFinalTalk = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) {
      st = await inspect();
      if (st.mood === 'thinking') { sawThinking = true; if (!fs.existsSync(path.join(outDir, '05-thinking.png'))) await page.screenshot({ path: path.join(outDir, '05-thinking.png') }); }
      if (st.debug && st.debug.logs >= 3 && st.mood === 'speaking' && st.liveText.includes('大肥鱼收到')) { sawFinal = true; finalText = st.liveText; if (parseFloat(st.talkVar || '0') > 0.35) { sawFinalTalk = true; await page.screenshot({ path: path.join(outDir, '06-final-answer.png') }); } }
      if (sawFinal && st.debug && !st.debug.speaking && !st.debug.busy) break;
      await sleep(120);
    }
    st = await inspect();
    console.log('REAL_FLOW', JSON.stringify({ sawThinking, sawFinal, finalText, sawFinalTalk, endMood: st.mood, endStatus: st.status, endBusy: st.debug && st.debug.busy, logs: st.debug && st.debug.logs }));
    await page.screenshot({ path: path.join(outDir, '07-awake-after-task.png') });
    if (!sawThinking || !sawFinal) process.exitCode = 3;
  }
  console.log('ERRORS', JSON.stringify(errs.slice(0, 6)));
  if (!sawSpeaking || !shotTalk || uniq < 4) process.exitCode = 2;
  await ctx.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
