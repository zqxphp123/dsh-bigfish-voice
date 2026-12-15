// v0.6.1 UI 验收：356×620 紧凑固定面板；默认收起/点击才弹；面板与头像刚性同步拖动；头像写死；音频导入音色（保留已有音色，只清理本次测试创建的音色）。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const AUDIO_FILE = process.env.AUDIO_FILE || '/Users/zuoqixiang/AiWorld/.bigfish-voice/test/audio/cmd.mp3';
(async () => {
  const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
  const f = cookieLine.replace(/^#HttpOnly_/, '').split('\t'); const cookie = { name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true };
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v061-test-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  await ctx.addCookies([cookie]); const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  const skipIntro = async () => {
    await page.waitForTimeout(1800);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(700);
  };
  const snap = () => page.evaluate(() => {
    const s = document.getElementById('bigfish-voice-root').shadowRoot;
    const p = s.getElementById('panel'), orb = s.getElementById('orb');
    const rect = (e) => { const b = e.getBoundingClientRect(); return { x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2), right: +b.right.toFixed(2), bottom: +b.bottom.toFixed(2) }; };
    const dbg = window.__bigfishVoiceDebug ? window.__bigfishVoiceDebug() : {};
    const art = orb.querySelector('.orbArt svg'); const cs = getComputedStyle(art);
    const pr = getComputedStyle(p);
    return { version: dbg.version, panelOpen: dbg.panelOpen, orbPos: dbg.orbPos, panelDisplay: pr.display, panelOverflow: pr.overflowY, panel: rect(p), orb: rect(orb), orbClass: orb.className, orbSvgDisplay: cs.display, orbArtSvgCount: orb.querySelectorAll('.orbArt svg').length, hasIconSpan: !!orb.querySelector('.orbIcon'), hasAvatarSelect: !!s.getElementById('avatarStyleSel'), hasImportBtn: !!s.getElementById('importVoiceBtn'), mockSel: !!s.getElementById('avatarStyleSel'), recStatus: s.getElementById('recStatus') ? s.getElementById('recStatus').textContent : '', recItems: s.querySelectorAll('.recItem').length, voiceVal: s.getElementById('voiceSel') ? s.getElementById('voiceSel').value : '', scrollTop: p.scrollTop, scrollHeight: p.scrollHeight, clientHeight: p.clientHeight };
  });
  const clickId = (id) => page.evaluate((id) => document.getElementById('bigfish-voice-root').shadowRoot.getElementById(id).click(), id);
  const dragOrb = (dx, dy) => page.evaluate(({ dx, dy }) => {
    const s = document.getElementById('bigfish-voice-root').shadowRoot; const orb = s.getElementById('orb'); const r = orb.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const ev = (type, cx, cy) => orb.dispatchEvent(new PointerEvent(type, { pointerId: 77, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: cx, clientY: cy, bubbles: true, composed: true, cancelable: true }));
    ev('pointerdown', x, y); ev('pointermove', x + dx, y + dy); ev('pointerup', x + dx, y + dy); return { dx, dy };
  }, { dx, dy });

  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 });
  await skipIntro();
  let st = await snap(); const initial = st;
  await page.screenshot({ path: path.join(outDir, 'v061-01-hidden.png') });
  const autoClosedPass = initial.version === '0.6.1' && initial.panelOpen === false && initial.panelDisplay === 'none' && initial.hasAvatarSelect === false && initial.hasIconSpan === false && initial.orbSvgDisplay !== 'none' && initial.orbArtSvgCount === 1 && initial.hasImportBtn;
  await page.waitForTimeout(1800); st = await snap(); const staysClosedPass = st.panelDisplay === 'none' && st.panelOpen === false;
  // 自动语音开启/关闭并不会弹面板。
  await clickId('toggleBtn'); await page.waitForTimeout(1400); st = await snap(); const noPopupOnEnable = st.panelDisplay === 'none' && st.panelOpen === false;
  await clickId('toggleBtn'); await page.waitForTimeout(500); st = await snap();
  // 旧版 avatarStyle=icon 遗留值不得生效；刷新后依旧默认收起 + 角色头像。
  await page.evaluate(() => { try { localStorage.setItem('bigfishVoice.avatarStyle.v1', 'icon'); localStorage.setItem('bigfishVoice.enabled.v1', '0'); } catch (e) {} });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }); await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 }); await skipIntro();
  st = await snap(); const legacyIgnoredPass = st.panelDisplay === 'none' && st.panelOpen === false && !st.orbClass.includes('style-icon') && st.orbSvgDisplay !== 'none';

  // 只有点击悬浮图标才展开。
  await clickId('orb'); await page.waitForTimeout(650); let open = await snap();
  const fixedSizePass = open.panelDisplay === 'block' && open.panel.w === 356 && open.panel.h === 620 && open.panelOverflow === 'auto' && open.panel.y === 70 && open.panel.bottom === 690;
  await page.screenshot({ path: path.join(outDir, 'v061-02-open-fixed.png') });
  // 滚到底、展开设置，外框尺寸不应变。
  const beforeScroll = { panel: open.panel, orb: open.orb };
  await page.evaluate(() => { const s = document.getElementById('bigfish-voice-root').shadowRoot; s.querySelector('details.settings').open = true; const p = s.getElementById('panel'); p.scrollTop = p.scrollHeight; });
  await page.waitForTimeout(350); st = await snap(); const scrollFixedPass = st.panel.w === beforeScroll.panel.w && st.panel.h === beforeScroll.panel.h && st.panel.x === beforeScroll.panel.x && st.panel.y === beforeScroll.panel.y && st.scrollTop > 100;
  await page.screenshot({ path: path.join(outDir, 'v061-03-settings-import.png') });
  await page.evaluate(() => { const s = document.getElementById('bigfish-voice-root').shadowRoot; s.getElementById('panel').scrollTop = 0; });
  await page.waitForTimeout(200); open = await snap();
  const relPass0 = Math.abs((open.panel.x - open.orb.x) - (72 - 356)) < 0.02 && Math.abs((open.panel.y - open.orb.y) - (-12 - 620)) < 0.02;
  // 鼠标拖动悬浮图标；面板跟随完全相同的位移。
  await dragOrb(-250, 40); await page.waitForTimeout(250); const d1 = await snap();
  const drag1Pass = d1.panel.w === 356 && d1.panel.h === 620 && d1.panel.y === 110 && d1.orb.x === open.orb.x - 250 && d1.orb.y === open.orb.y + 40 && d1.panel.x === open.panel.x - 250 && d1.panel.y === open.panel.y + 40 && Math.abs((d1.panel.x - d1.orb.x) + 284) < 0.02 && Math.abs((d1.panel.y - d1.orb.y) + 632) < 0.02;
  await page.screenshot({ path: path.join(outDir, 'v061-04-dragged-sync.png') });
  // 向右下拖到边界：两者同步被夹紧，相对位置与大小不变，仍在视口内。
  await dragOrb(900, 400); await page.waitForTimeout(250); const d2 = await snap();
  const drag2Pass = d2.orb.x === 1196 && d2.orb.y === 776 && Math.abs((d2.panel.x - d2.orb.x) + 284) < 0.02 && Math.abs((d2.panel.y - d2.orb.y) + 632) < 0.02 && d2.panel.right <= 1280 && d2.orb.right <= 1280 && d2.panel.bottom <= 860 && d2.orb.bottom <= 860 && d2.panel.w === 356 && d2.panel.h === 620;
  // 向左上远拖：到左上边界；面板 x=12 y=12，图标仍贴在面板右下。
  await dragOrb(-3000, -3000); await page.waitForTimeout(250); const d3 = await snap();
  const drag3Pass = d3.panel.x === 12 && d3.panel.y === 12 && d3.orb.x === 296 && d3.orb.y === 644 && d3.panel.w === 356 && d3.panel.h === 620;
  await page.screenshot({ path: path.join(outDir, 'v061-05-drag-top-left.png') });
  // 点击 × 收起；收起后可自由拖；再次点击图标才重新弹出并保持固定大小。
  await clickId('minBtn'); await page.waitForTimeout(300); let closed = await snap(); const closePass = closed.panelDisplay === 'none' && closed.panelOpen === false;
  await dragOrb(500, -480); await page.waitForTimeout(520); const free = await snap(); const freeDragPass = free.panelDisplay === 'none' && free.orb.x === d3.orb.x + 500 && free.orb.y === d3.orb.y - 480;
  await clickId('orb'); await page.waitForTimeout(650); const reopened = await snap(); const reopenPass = reopened.panelDisplay === 'block' && reopened.panel.w === 356 && reopened.panel.h === 620 && reopened.orb.x === 796 && reopened.orb.y === 644 && reopened.panel.x === 12 + (reopened.orb.x - 296) && reopened.panel.y === 12;
  await page.screenshot({ path: path.join(outDir, 'v061-06-reopened.png') });

  // ===== 音频文件导入音色 =====
  const sroot = '#bigfish-voice-root';
  await page.evaluate(() => { const s = document.getElementById('bigfish-voice-root').shadowRoot; s.querySelector('details.settings').open = true; s.getElementById('panel').scrollTop = 300; });
  const beforeVoiceState = await page.evaluate(async () => (await fetch('/bigfish-voice/voice', { credentials: 'include' })).json());
  const beforeIds = new Set((beforeVoiceState.recordings || []).map((r) => r.id));
  const input = page.locator(`${sroot} #voiceFileInput`);
  await input.setInputFiles(AUDIO_FILE);
  let imported = null;
  for (let i = 0; i < 40; i++) { await page.waitForTimeout(250); st = await snap(); if (st.recStatus.includes('已从') || st.recStatus.includes('导入失败')) break; }
  const voiceState = await page.evaluate(async () => (await fetch('/bigfish-voice/voice', { credentials: 'include' })).json());
  imported = (voiceState.recordings || []).find((r) => !beforeIds.has(r.id) && r.name === 'cmd');
  let wavMeta = null;
  if (imported) {
    wavMeta = await page.evaluate(async (id) => {
      const buf = await (await fetch('/bigfish-voice/voice/audio?id=' + encodeURIComponent(id), { credentials: 'include' })).arrayBuffer(); const dv = new DataView(buf);
      const tag = (o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
      const rate = dv.getUint32(24, true), channels = dv.getUint16(22, true), bits = dv.getUint16(34, true); let off = 12, dataBytes = 0; while (off + 8 <= buf.byteLength) { const id = tag(off), size = dv.getUint32(off + 4, true); if (id === 'data') { dataBytes = size; break; } off += 8 + size + (size % 2); }
      return { bytes: buf.byteLength, riff: tag(0) === 'RIFF' && tag(8) === 'WAVE', rate, channels, bits, seconds: +(dataBytes / (rate * channels * bits / 8)).toFixed(2) };
    }, imported.id);
  }
  await page.waitForTimeout(300); st = await snap();
  await page.screenshot({ path: path.join(outDir, 'v061-07-imported-voice.png') });
  const importPass = !!imported && imported.name === 'cmd' && Math.abs(imported.seconds - 4.34) < 0.25 && wavMeta && wavMeta.riff && wavMeta.rate === 24000 && wavMeta.channels === 1 && wavMeta.bits === 16 && Math.abs(wavMeta.seconds - imported.seconds) < 0.08 && st.voiceVal === 'custom:' + imported.id && st.recItems === beforeIds.size + 1 && st.recStatus.includes('已从') && st.recStatus.includes('导入');
  // 清理测试音色，恢复默认音色与注册表。
  if (imported) await page.evaluate(async (id) => { await fetch('/bigfish-voice/voice/delete', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }); }, imported.id);
  // 恢复测试前的活动音色（通常是 default，也可能是用户自己的选择），并确认原有音色一个不少。
  if (beforeVoiceState.active) await page.evaluate(async (id) => { await fetch('/bigfish-voice/voice/select', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }); }, beforeVoiceState.active);
  const afterCleanup = await page.evaluate(async () => (await fetch('/bigfish-voice/voice', { credentials: 'include' })).json());
  const afterIds = new Set((afterCleanup.recordings || []).map((r) => r.id));
  const existingVoicesPreserved = [...beforeIds].every((id) => afterIds.has(id)) && afterIds.size === beforeIds.size;

  const report = { reopened: { panel: reopened.panel, orb: reopened.orb }, version: initial.version, autoClosedPass, staysClosedPass, noPopupOnEnable, legacyIgnoredPass, fixedSizePass, scrollFixedPass, rigidOpen: { panel: open.panel, orb: open.orb }, drag1Pass, drag1: { panel: d1.panel, orb: d1.orb }, drag2Pass, drag2: { panel: d2.panel, orb: d2.orb }, drag3Pass, drag3: { panel: d3.panel, orb: d3.orb }, closePass, freeDragPass, reopenPass, importPass, imported, wavMeta, recStatus: st.recStatus, cleanupPass: existingVoicesPreserved && afterCleanup.active === beforeVoiceState.active, beforeVoiceCount: beforeIds.size, afterVoiceCount: afterIds.size, errors: errs.slice(0, 5) };
  console.log('V061', JSON.stringify(report, null, 2));
  await ctx.close();
  if (!(autoClosedPass && staysClosedPass && noPopupOnEnable && legacyIgnoredPass && fixedSizePass && scrollFixedPass && relPass0 && drag1Pass && drag2Pass && drag3Pass && closePass && freeDragPass && reopenPass && importPass && report.cleanupPass && errs.length === 0)) process.exit(1);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
