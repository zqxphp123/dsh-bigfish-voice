// v0.11.0 验收：真实 Chromium AudioContext → 内联 GTCRN AudioWorklet/WASM → 真实 VAD。
// 测试用合成麦克风流：纯白噪、低频风扇/电流嗡声、语音+白噪。断言环境噪声被压低且不误触发；混在噪声里的语音仍能唤醒；Worklet 不可用时自动回退。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os'); const http = require('http');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); if (!ok) { failed++; process.exitCode = 1; } };
const json = (route, status, obj) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });
function beepWav(seconds = 0.16, rate = 24000) {
  const n = Math.floor(seconds * rate), buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 1200), 44 + i * 2);
  return buf;
}
(async () => {
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v011-noise-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  try {
    const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
    const f = cookieLine.split('\t'); await ctx.addCookies([{ name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 500)));
    await page.addInitScript(() => {
      const AC = window.AudioContext;
      if (!AC) return;
      const origSP = AC.prototype.createScriptProcessor;
      AC.prototype.createScriptProcessor = function (bufferSize, inCh, outCh) { const n = origSP.call(this, bufferSize || 2048, inCh, outCh); window.__bfMicProc = n; return n; };
      // 真实 MediaStream 注入（不经过浏览器自带 NS/AGC，专门检验插件自己的 GTCRN 和 VAD）。
      const md = navigator.mediaDevices;
      if (md) Object.defineProperty(md, 'getUserMedia', { configurable: true, value: async (constraints) => {
        window.__bfGumConstraints = constraints;
        try { if (window.__bfFeedAc) await window.__bfFeedAc.close(); } catch { /* ignore */ }
        const ac = new AC(); window.__bfFeedAc = ac; await ac.resume();
        const dest = ac.createMediaStreamDestination(); try { dest.channelCount = 1; } catch { /* ignore */ }
        window.__bfFeedDest = dest; return dest.stream;
      } });
      window.__bfRand = (() => { let s = 0x1234567; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; }; })();
      // kind: white | fan | speech | speech_white；在麦克风真实采样率生成；syntheticSpeech 为共振峰谐波嗓音。
      window.__bfMakeSignal = (kind, seconds) => {
        const sr = window.__bfFeedAc.sampleRate, len = Math.floor(sr * seconds), x = new Float32Array(len); const rnd = window.__bfRand;
        if (kind === 'white') for (let i = 0; i < len; i++) x[i] = rnd() * 0.12;
        else if (kind === 'fan') for (let i = 0; i < len; i++) { const t = i / sr; x[i] = 0.12 * Math.sin(2 * Math.PI * 60 * t) + 0.06 * Math.sin(2 * Math.PI * 120 * t) + 0.04 * Math.sin(2 * Math.PI * 180 * t) + rnd() * 0.025; }
        else {
          const raw = new Float32Array(len); let phase = 0, sq = 0;
          for (let i = 0; i < len; i++) {
            const t = i / sr; const f0 = 138 + 18 * Math.sin(2 * Math.PI * 2.7 * t) + 7 * Math.sin(2 * Math.PI * 5.3 * t); phase += 2 * Math.PI * f0 / sr;
            let v = 0; const top = Math.min(36, Math.floor(5200 / f0));
            for (let h = 1; h <= top; h++) { const f = h * f0; const g = 0.025 + 1.0 * Math.exp(-Math.pow((f - 680) / 150, 2)) + 0.55 * Math.exp(-Math.pow((f - 1250) / 190, 2)) + 0.33 * Math.exp(-Math.pow((f - 2550) / 260, 2)); v += g * Math.sin(h * phase + 0.11 * h * h) / Math.sqrt(h); }
            v *= 0.72 + 0.28 * Math.pow(Math.abs(Math.sin(2 * Math.PI * 3.1 * t)), 0.7); raw[i] = v; sq += v * v;
          }
          const gain = 0.075 / Math.sqrt(sq / len);
          for (let i = 0; i < len; i++) x[i] = raw[i] * gain + (((kind === 'speech_white' || kind === 'speech_tail') && i > len * 0.62 ? rnd() * 0.12 : 0)); // 尾段只留白噪，用于验证在噪声里仍能断句
          if (kind === 'speech') for (let i = 0; i < len; i++) x[i] = raw[i] * gain;
        }
        let s = 0, peak = 0; for (let i = 0; i < len; i++) { s += x[i] * x[i]; peak = Math.max(peak, Math.abs(x[i])); }
        return { x, rms: Math.sqrt(s / len), peak, sr };
      };
      window.__bfPlay = async (kind, seconds) => {
        try { if (window.__bfFeedSrc) { window.__bfFeedSrc.stop(); window.__bfFeedSrc.disconnect(); } } catch { /* ignore */ }
        const ac = window.__bfFeedAc; if (ac.state === 'suspended') await ac.resume();
        const sig = window.__bfMakeSignal(kind, seconds); const buf = ac.createBuffer(1, sig.x.length, sig.sr); buf.copyToChannel(sig.x, 0);
        const src = ac.createBufferSource(); src.buffer = buf; src.connect(window.__bfFeedDest); src.start(); window.__bfFeedSrc = src; return { inputRms: sig.rms, inputPeak: sig.peak, sampleRate: sig.sr, seconds };
      };
      window.__bfStopFeed = () => { try { window.__bfFeedSrc.stop(); window.__bfFeedSrc.disconnect(); } catch { /* ignore */ } window.__bfFeedSrc = null; };
      // 只在测试侧旁路读取真的送到 VAD 的 PCM（也就是 GTCRN 的输出），不修改它。
      window.__bfStatsReset = () => { window.__bfStats = { capturing: false, sq: 0, n: 0, peak: 0, frames: 0, windows: [] }; const p = window.__bfMicProc; if (!p || p.__bfHooked) return; const orig = p.onaudioprocess; p.__bfHooked = true; p.onaudioprocess = function (ev) { const st = window.__bfStats; if (st && st.capturing) { const a = ev.inputBuffer.getChannelData(0); let q = 0, pk = 0; for (let i = 0; i < a.length; i++) { q += a[i] * a[i]; pk = Math.max(pk, Math.abs(a[i])); } st.sq += q; st.n += a.length; st.peak = Math.max(st.peak, pk); st.frames++; st.windows.push(Math.sqrt(q / a.length)); } return orig.call(p, ev); }; };
    });
    const hearCalls = []; let nextUtterance = ''; const wav = beepWav();
    await page.route('**/dsh-pet-7340/**', async (route) => {
      const u = new URL(route.request().url()); const p = u.pathname.slice('/dsh-pet-7340'.length);
      if (p === '/voice/hear') { const b = JSON.parse(route.request().postData() || '{}'); hearCalls.push({ bytes: Math.round(String(b.audio || '').length * 0.75), provider: b.provider, at: Date.now() }); return json(route, 200, { ok: true, text: nextUtterance, provider: 'mock', duration: 1 }); }
      if (p === '/voice/speak') { return route.fulfill({ status: 200, contentType: 'audio/wav', body: wav }); }
      if (p === '/state') return json(route, 200, { ok: true, pets: { main: { position: { data: { x: 0.66, y: 0.3 } }, lock: { data: null } } } });
      return json(route, 200, { ok: true });
    });
    await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 }); await page.waitForTimeout(1800);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500);
    const shClick = (id) => page.evaluate((id) => document.getElementById('bigfish-voice-root').shadowRoot.getElementById(id).click(), id);
    const snap = () => page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; return { ...window.__bigfishVoiceDebug(), noiseState: sh.getElementById('noiseState')?.textContent || '', noiseNote: sh.getElementById('noiseNote')?.textContent || '', constraints: window.__bfGumConstraints || null }; });
    const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout ' + label + ' snap=' + JSON.stringify(await snap()).slice(0, 1500)); await sleep(80); } };
    await shClick('orb'); await page.waitForTimeout(350); await shClick('toggleBtn');
    const ready = await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' && d.denoise === 'active' ? d : null; }, 9000, 'GTCRN active');
    check('v011.version', ready.version === '0.11.0', ready.version);
    check('denoise.active.engine', ready.denoise === 'active' && ready.denoiseEngine === 'gtcrn-wasm' && ready.sampleRate === 16000, { state: ready.denoise, engine: ready.denoiseEngine, sr: ready.sampleRate, loadMs: ready.denoiseMs });
    check('denoise.ui.badge', ready.noiseState.includes('GTCRN') && ready.noiseState.includes('运行中') && ready.noiseNote.includes('人声增强'), { badge: ready.noiseState });
    check('mic.constraints', ready.constraints.audio.echoCancellation === true && ready.constraints.audio.noiseSuppression === true && ready.constraints.audio.autoGainControl === true && ready.constraints.audio.voiceIsolation === true, ready.constraints.audio);
    await page.evaluate(() => window.__bfStatsReset()); await sleep(280); // 给 WASM 解码/管线预热，再开始测噪

    // ① 纯白噪声：应当被压低 20dB 以上，0.9s 不产生识别请求、不进入捕获。
    nextUtterance = ''; let before = hearCalls.length;
    let raw = await page.evaluate(() => window.__bfPlay('white', 0.95));
    await page.evaluate(() => { window.__bfStats.capturing = true; });
    await sleep(1000); await page.evaluate(() => { window.__bfStats.capturing = false; window.__bfStopFeed(); });
    let st = await page.evaluate(() => window.__bfStats); let outRms = Math.sqrt(st.sq / st.n); let db = 20 * Math.log10(raw.inputRms / outRms); let d = await snap();
    check('white.noise.suppressed', st.n > 10000 && db >= 20 && outRms < 0.006, { inRms: +raw.inputRms.toFixed(4), outRms: +outRms.toFixed(5), reductionDb: +db.toFixed(1), frames: st.frames });
    check('white.noise.no-false-trigger', hearCalls.length === before && !d.capturing && !d.awake && d.phase === 'standby', { heard: hearCalls.length - before, capturing: d.capturing, phase: d.phase });

    // ② 低频风扇/电流/路噪：同样不误唤醒，输出被明显压制。
    before = hearCalls.length; raw = await page.evaluate(() => window.__bfPlay('fan', 0.95));
    await page.evaluate(() => { window.__bfStatsReset(); window.__bfStats.capturing = true; });
    await sleep(1000); await page.evaluate(() => { window.__bfStats.capturing = false; window.__bfStopFeed(); });
    st = await page.evaluate(() => window.__bfStats); outRms = Math.sqrt(st.sq / st.n); db = 20 * Math.log10(raw.inputRms / outRms); d = await snap();
    check('fan.noise.suppressed', st.n > 10000 && db >= 15 && outRms < 0.02, { inRms: +raw.inputRms.toFixed(4), outRms: +outRms.toFixed(5), reductionDb: +db.toFixed(1), frames: st.frames, noiseFloor: d.noiseFloor, windows: st.windows.map((v) => +v.toFixed(4)) });
    check('fan.noise.no-false-trigger', hearCalls.length === before && !d.capturing && !d.awake, { heard: hearCalls.length - before, capturing: d.capturing, phase: d.phase, noiseFloor: d.noiseFloor });
    await page.evaluate(() => { const sh=document.getElementById('bigfish-voice-root').shadowRoot; const det=sh.querySelector('details.settings'); det.open=true; det.scrollIntoView({block:'start'}); sh.getElementById('noiseState').scrollIntoView({block:'center'}); }); await page.waitForTimeout(300); await page.screenshot({ path: path.join(outDir, 'v011-01-denoise-active.png') });
    await page.evaluate(() => { const sh=document.getElementById('bigfish-voice-root').shadowRoot; sh.getElementById('panel').scrollTop = 0; }); await page.waitForTimeout(150); await page.screenshot({ path: path.join(outDir, 'v011-02-noise-stayed-standby.png') });

    // ③ 嘈杂人声：前 0.62 为「人声+白噪」，之后只剩白噪；真实 GTCRN 输出应保留人声并自动识别唤醒，不把尾噪误当第二句话。
    nextUtterance = '大肥鱼'; before = hearCalls.length; raw = await page.evaluate(() => window.__bfPlay('speech_tail', 1.55));
    await page.evaluate(() => { window.__bfStatsReset(); window.__bfStats.capturing = true; });
    const heard = await waitFor(() => hearCalls.length > before ? snap() : null, 4500, 'noisy speech recognized');
    await sleep(120); await page.evaluate(() => { window.__bfStats.capturing = false; window.__bfStopFeed(); });
    st = await page.evaluate(() => window.__bfStats); outRms = Math.sqrt(st.sq / st.n); d = await snap();
    check('noisy.speech.reaches-recognizer', hearCalls.length === before + 1 && hearCalls.at(-1).bytes > 15000, { inputRms: +raw.inputRms.toFixed(4), processedRms: +outRms.toFixed(4), wavBytes: hearCalls.at(-1).bytes });
    check('noisy.speech.voice-preserved', outRms >= 0.012 && st.peak > 0.04, { outRms: +outRms.toFixed(4), peak: +st.peak.toFixed(3), frames: st.frames });
    const awake = await waitFor(async () => { const x = await snap(); return x.awake && x.mood === 'live' ? x : null; }, 5000, 'awake after noisy wake'); check('noisy.speech.wakes-assistant', awake.awake && awake.mood === 'live', { awake: awake.awake, mood: awake.mood, badge: awake.noiseState });
    await page.screenshot({ path: path.join(outDir, 'v011-03-noisy-speech-wake.png') });
    await sleep(900); const quietAgain = await snap(); check('tail.noise.no-extra-hear', hearCalls.length === before + 1, { hearCalls: hearCalls.length, capturing: quietAgain.capturing });

    // ④ Worklet 不可用：必须自动回退到浏览器降噪，VAD/识别继续工作，界面明确显示回退。
    await sleep(500); await shClick('toggleBtn'); await waitFor(async () => { const x = await snap(); return !x.enabled && x.denoise === 'off' ? x : null; }, 3000, 'disabled');
    await page.evaluate(() => { try { Object.defineProperty(window, 'AudioWorkletNode', { value: undefined, configurable: true }); } catch { window.AudioWorkletNode = undefined; } nextUtterance = '大肥鱼'; });
    await shClick('toggleBtn'); const fb = await waitFor(async () => { const x = await snap(); return x.enabled && x.phase === 'standby' && x.denoise === 'fallback' ? x : null; }, 9000, 'fallback enabled');
    check('fallback.ui-and-state', fb.denoise === 'fallback' && fb.noiseState.includes('回退') && fb.noiseNote.includes('回退'), { state: fb.denoise, badge: fb.noiseState, reason: fb.denoiseReason });
    before = hearCalls.length; await page.evaluate(() => window.__bfStatsReset()); raw = await page.evaluate(() => window.__bfPlay('speech', 0.8));
    const heardFb = await waitFor(() => hearCalls.length > before ? true : null, 4500, 'fallback VAD hears speech'); await page.evaluate(() => window.__bfStopFeed());
    check('fallback.hears-speech', heardFb && hearCalls.length === before + 1, { inputRms: +raw.inputRms.toFixed(4), calls: hearCalls.length - before });
    d = await snap(); check('no.pageErrors', errs.length === 0, errs);
    console.log('SUMMARY', JSON.stringify({ denoise: ready.denoise, engine: ready.denoiseEngine, loadMs: ready.denoiseMs, hearCalls: hearCalls.length }));
  } finally { await ctx.close().catch(() => {}); if (failed) process.exitCode = 1; }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
