// v0.6.4 UI 验收：试听开始按钮变为「■ 结束试听」，再次点击立即暂停并复位；切换、删除、自然播完都能正确清理状态。
// 仅使用本测试即时创建的两条合成提示音（不含任何用户声纹），结束后删除并恢复原 active 音色。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const BASE = 'http://127.0.0.1:3080/bigfish-voice';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function wav(seconds, hz) {
  const sr = 24000, n = Math.round(seconds * sr), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const fade = Math.min(1, i / 480, (n - i) / 480); b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / sr) * 0.22 * fade * 32767), 44 + i * 2); }
  return b;
}
(async () => {
  const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
  const f = cookieLine.replace(/^#HttpOnly_/, '').split('\t'); const cookieHeader = f[5] + '=' + f[6];
  const api = async (p, method = 'GET', body) => { const r = await fetch(BASE + p, { method, headers: { cookie: cookieHeader, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
  const before = await api('/voice'); const originalActive = before.active || 'default'; const created = [];
  const cleanup = async () => { for (const r of created) { try { const now = await api('/voice'); if ((now.recordings || []).some((x) => x.id === r.id)) await api('/voice/delete', 'POST', { id: r.id }); } catch { /* ignore */ } } try { const now = await api('/voice'); if (originalActive !== 'default' && (now.recordings || []).some((x) => x.id === originalActive)) await api('/voice/select', 'POST', { id: originalActive }); else if (originalActive === 'default') await api('/voice/select', 'POST', { id: 'default' }); } catch { /* ignore */ } };
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v064-test-profile'); fs.rmSync(profile, { recursive: true, force: true });
  let ctx;
  try {
    const nameA = '验收试听A_' + Date.now().toString().slice(-6), nameB = '验收试听B_' + Date.now().toString().slice(-6);
    const aRes = await api('/voice/recording', 'POST', { name: nameA, audio: 'data:audio/wav;base64,' + wav(4.2, 330).toString('base64') }); if (!aRes.ok) throw new Error('create A failed ' + JSON.stringify(aRes)); const A = aRes.recording.id; created.push({ id: A, name: nameA });
    const bRes = await api('/voice/recording', 'POST', { name: nameB, audio: 'data:audio/wav;base64,' + wav(2.4, 440).toString('base64') }); if (!bRes.ok) throw new Error('create B failed ' + JSON.stringify(bRes)); const B = bRes.recording.id; created.push({ id: B, name: nameB });
    ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
    const cookie = { name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }; await ctx.addCookies([cookie]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
    const skipIntro = async () => {
      await page.waitForTimeout(1800);
      await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
      await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
      await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(700);
    };
    await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 }); await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 }); await skipIntro();
    const snap = () => page.evaluate(({ A, B }) => {
      const s = document.getElementById('bigfish-voice-root').shadowRoot; const d = window.__bigfishVoiceDebug ? window.__bigfishVoiceDebug() : {};
      const row = (id) => { const b = s.querySelector('.recItem button[data-preview-id="' + id + '"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { text: b.textContent, state: b.dataset.previewState, pressed: b.getAttribute('aria-pressed'), cls: b.className, visible: r.width > 0 && r.height > 0, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
      return { version: d.version, previewId: d.previewId, paused: d.previewPaused, time: d.previewTime, status: s.getElementById('recStatus')?.textContent || '', A: row(A), B: row(B), count: s.querySelectorAll('.recItem').length, panelScroll: s.getElementById('panel').scrollTop };
    }, { A, B });
    const wait = async (fn, ms = 5000, label = '') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout ' + label); await sleep(80); } };
    // 打开面板、展开设置并把试听列表滚进视野。
    await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('orb').click()); await page.waitForTimeout(500);
    await page.evaluate(() => { const s = document.getElementById('bigfish-voice-root').shadowRoot; s.querySelector('details.settings').open = true; }); await page.waitForTimeout(250);
    await page.waitForFunction(({ A, B }) => { const s = document.getElementById('bigfish-voice-root').shadowRoot; return !!s.querySelector('button[data-preview-id="' + A + '"]') && !!s.querySelector('button[data-preview-id="' + B + '"]'); }, { A, B }, { timeout: 6000 });
    await page.evaluate(({ A }) => { const s = document.getElementById('bigfish-voice-root').shadowRoot; s.querySelector('button[data-preview-id="' + A + '"]').scrollIntoView({ block: 'center' }); }, { A }); await page.waitForTimeout(350);
    const idle = await snap(); const idlePass = idle.version === '0.6.4' && idle.A && idle.B && idle.A.text === '▶ 试听' && idle.B.text === '▶ 试听' && idle.A.state === 'idle' && idle.B.state === 'idle' && idle.previewId === '' && idle.paused === null;
    await page.screenshot({ path: path.join(outDir, 'v064-01-idle-audition-buttons.png') });
    const clickPreview = (id) => page.evaluate((id) => document.querySelector('#bigfish-voice-root').shadowRoot.querySelector('button[data-preview-id="' + id + '"]').click(), id);
    // 开始 A：真实播放，按钮显示「结束试听」，状态提示如何停止。
    const tA = Date.now(); await clickPreview(A);
    const playingA = await wait(async () => { const s = await snap(); return s.previewId === A && s.paused === false && s.A && s.A.text.includes('结束试听') && s.A.state === 'playing' && s.time > 0.05 ? s : null; }, 3500, 'A playing');
    const startPass = playingA.A.pressed === 'true' && playingA.A.cls.includes('previewStop') && playingA.B.text === '▶ 试听' && playingA.status.includes('正在试听') && playingA.status.includes('结束试听') && playingA.A.visible;
    await page.screenshot({ path: path.join(outDir, 'v064-02-audition-playing.png') });
    // 再点 A：立即结束，不等待完整 4.2 秒声音播完。
    await clickPreview(A); const stoppedA = await wait(async () => { const s = await snap(); return s.previewId === '' && s.paused === null && s.A && s.A.text === '▶ 试听' && s.A.state === 'idle' && s.status === '已结束试听。' ? s : null; }, 1200, 'A stopped'); const stopMs = Date.now() - tA;
    const stopPass = stoppedA.time === null && stoppedA.A.pressed === 'false' && !stoppedA.A.cls.includes('previewStop') && stoppedA.B.text === '▶ 试听';
    await page.screenshot({ path: path.join(outDir, 'v064-03-audition-stopped.png') });
    // 播放 B 后直接点 A：切换音色，B 自动恢复试听按钮，只播放 A。
    await clickPreview(B); await wait(async () => { const s = await snap(); return s.previewId === B && s.paused === false && s.time > 0.03; }, 3500, 'B playing');
    await clickPreview(A); const switched = await wait(async () => { const s = await snap(); return s.previewId === A && s.paused === false && s.A.state === 'playing' && s.B.state === 'idle' && s.B.text === '▶ 试听' && s.A.text.includes('结束试听') ? s : null; }, 3500, 'switched to A');
    const switchPass = switched.status.includes('正在试听「验收试听A_'); await clickPreview(A); await wait(async () => (await snap()).previewId === '', 1200, 'A stopped after switch');
    // B 自然播完（2.4 秒）：按钮自动恢复，不残留「结束试听」。
    await clickPreview(B); await wait(async () => { const s = await snap(); return s.previewId === B && s.B.state === 'playing'; }, 3500, 'B natural start');
    const ended = await wait(async () => { const s = await snap(); return s.previewId === '' && s.paused === null && s.B && s.B.text === '▶ 试听' && s.B.state === 'idle' && s.status === '试听结束。' ? s : null; }, 6000, 'B natural ended'); const endPass = ended.A.text === '▶ 试听';
    // 播放 A 时点删除：音频立即停止，列表移除 A，B 不受影响。
    await clickPreview(A); await wait(async () => { const s = await snap(); return s.previewId === A && s.paused === false; }, 3500, 'A replay before delete');
    await page.evaluate(({ A }) => document.querySelector('#bigfish-voice-root').shadowRoot.querySelector('button[data-preview-id="' + A + '"]').parentElement.querySelector('button:last-child').click(), { A });
    const deleted = await wait(async () => { const s = await snap(); return s.previewId === '' && s.paused === null && s.A === null && s.B && s.B.text === '▶ 试听' ? s : null; }, 4000, 'delete while playing'); created.splice(created.findIndex((x) => x.id === A), 1); const deletePass = deleted.status.includes('已删除这个音色');
    const report = { version: idle.version, idlePass, startPass, stopPass, stopMs, switchPass, endPass, deletePass, errs, states: { idle: { A: idle.A.text, B: idle.B.text }, playing: { previewId: playingA.previewId, time: playingA.time, A: playingA.A.text, status: playingA.status }, stopped: { A: stoppedA.A.text, B: stoppedA.B.text, status: stoppedA.status }, switched: { previewId: switched.previewId, A: switched.A.text, B: switched.B.text }, ended: { B: ended.B.text, status: ended.status }, deleted: { A: deleted.A, B: deleted.B.text, status: deleted.status } } };
    console.log('V064', JSON.stringify(report, null, 2));
    if (!(idlePass && startPass && stopPass && switchPass && endPass && deletePass && stopMs < 3000 && errs.length === 0)) process.exitCode = 1;
  } finally {
    try { if (ctx) await ctx.close(); } catch { /* ignore */ }
    await cleanup();
    const after = await api('/voice'); console.log('CLEANUP', JSON.stringify({ remainingTest: (after.recordings || []).filter((x) => created.some((c) => c.id === x.id)).length, activeRestored: (after.active || 'default') === (originalActive === 'default' || (after.recordings || []).some((x) => x.id === originalActive) ? originalActive : after.active || 'default') }));
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
