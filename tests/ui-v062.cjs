// v0.6.2 UI 验收：点击图标不挪动图标；面板按剩余空间自动位于上/下/左/右且始终在视口内；音色保真校准控件。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
(async () => {
  const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
  const f = cookieLine.replace(/^#HttpOnly_/, '').split('\t'); const cookie = { name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true };
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v062-test-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  await ctx.addCookies([cookie]); const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  const skipIntro = async () => {
    await page.waitForTimeout(1800);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(700);
  };
  const snap = () => page.evaluate(() => {
    const s = document.getElementById('bigfish-voice-root').shadowRoot; const p = s.getElementById('panel'), orb = s.getElementById('orb');
    const rect = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
    const dbg = window.__bigfishVoiceDebug ? window.__bigfishVoiceDebug() : {}; const pr = getComputedStyle(p);
    const sel = s.getElementById('calibSel');
    return { version: dbg.version, panelOpen: dbg.panelOpen, orbPos: dbg.orbPos, panelDisplay: pr.display, side: p.dataset.side, panel: rect(p), orb: rect(orb), vw: innerWidth, vh: innerHeight, calibVal: sel ? sel.value : null, calibOpts: sel ? [...sel.options].map((o) => o.value) : [], calibText: sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '', hasWs: !!s.getElementById('workspaceName') };
  });
  const clickId = (id) => page.evaluate((id) => document.getElementById('bigfish-voice-root').shadowRoot.getElementById(id).click(), id);
  const dragOrb = (dx, dy) => page.evaluate(({ dx, dy }) => {
    const s = document.getElementById('bigfish-voice-root').shadowRoot; const orb = s.getElementById('orb'); const r = orb.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const ev = (type, cx, cy) => orb.dispatchEvent(new PointerEvent(type, { pointerId: 77, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: cx, clientY: cy, bubbles: true, composed: true, cancelable: true }));
    ev('pointerdown', x, y); ev('pointermove', x + dx, y + dy); ev('pointerup', x + dx, y + dy); return { dx, dy };
  }, { dx, dy });
  const moveTo = async (tx, ty) => { const s = await snap(); await dragOrb(tx - s.orbPos.x, ty - s.orbPos.y); await page.waitForTimeout(380); return snap(); };
  const inside = (s) => s.panel.x >= 12 && s.panel.y >= 12 && s.panel.right <= s.vw - 12 && s.panel.bottom <= s.vh - 12 && s.panel.w === 356 && s.panel.h === 620;
  const gapOk = (s) => s.side === 'above' ? s.orb.y - s.panel.bottom === 12 : s.side === 'below' ? s.panel.y - s.orb.bottom === 12 : s.side === 'left' ? s.orb.x - s.panel.right === 12 : s.panel.x - s.orb.right === 12;
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 }); await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 }); await skipIntro();
  let s = await snap(); const init = s; const closedPass = s.version === '0.6.2' && s.panelDisplay === 'none' && s.hasWs;
  await clickId('orb'); await page.waitForTimeout(480); s = await snap(); const defaultOpen = s;
  const clickNoMovePass = JSON.stringify(s.orbPos) === JSON.stringify(init.orbPos) && s.panelDisplay === 'block' && s.side === 'above' && inside(s) && gapOk(s) && s.orb.x === init.orb.x && s.orb.y === init.orb.y;
  await page.screenshot({ path: path.join(outDir, 'v062-01-default-above.png') });
  // 展开设置，检查校准 UI 与固定尺寸滚动。
  await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; sh.querySelector('details.settings').open = true; sh.getElementById('panel').scrollTop = 120; }); await page.waitForTimeout(250); const ui = await snap();
  const calibPass = ui.calibVal === '6' && ui.calibOpts.join(',') === '6,3,1' && ui.calibText.includes('精校') && ui.panel.w === 356 && ui.panel.h === 620;
  await page.screenshot({ path: path.join(outDir, 'v062-02-calibration-settings.png') });
  await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; sh.getElementById('panel').scrollTop = 0; sh.getElementById('orb').click(); }); await page.waitForTimeout(350);
  // 重新打开后拖动图标（用户主动拖拽时图标与面板才一起移动），面板在四周自适应。
  s = await snap(); if (s.panelDisplay === 'none') { await clickId('orb'); await page.waitForTimeout(380); }
  const cases = []; let t = await moveTo(40, 100); cases.push({ target: [40, 100], ...t }); const topLeftPass = t.side === 'below' && t.orbPos.x === 40 && t.orbPos.y === 100 && inside(t) && gapOk(t);
  await page.screenshot({ path: path.join(outDir, 'v062-03-below-top-left.png') });
  t = await moveTo(24, 380); cases.push({ target: [24, 380], ...t }); const rightPass = t.side === 'right' && t.orbPos.x === 24 && t.orbPos.y === 380 && inside(t) && gapOk(t);
  await page.screenshot({ path: path.join(outDir, 'v062-04-right.png') });
  t = await moveTo(600, 380); cases.push({ target: [600, 380], ...t }); const leftPass = t.side === 'left' && t.orbPos.x === 600 && t.orbPos.y === 380 && inside(t) && gapOk(t);
  await page.screenshot({ path: path.join(outDir, 'v062-05-left-center.png') });
  t = await moveTo(600, 80); cases.push({ target: [600, 80], ...t }); const belowPass = t.side === 'below' && inside(t) && gapOk(t);
  t = await moveTo(600, 776); cases.push({ target: [600, 776], ...t }); const abovePass = t.side === 'above' && inside(t) && gapOk(t);
  // 关闭再点开：图标位置保持不变。
  const beforeClose = await snap(); await clickId('minBtn'); await page.waitForTimeout(280); const closed = await snap(); await clickId('orb'); await page.waitForTimeout(420); const reopened = await snap();
  const reopenNoMovePass = closed.panelDisplay === 'none' && reopened.panelDisplay === 'block' && reopened.orb.x === beforeClose.orb.x && reopened.orb.y === beforeClose.orb.y && JSON.stringify(reopened.orbPos) === JSON.stringify(beforeClose.orbPos) && inside(reopened) && gapOk(reopened);
  const report = { version: s.version, closedPass, clickNoMovePass, calibPass, topLeftPass, rightPass, leftPass, belowPass, abovePass, reopenNoMovePass, init, defaultOpen, cases: cases.map((c) => ({ target: c.target, side: c.side, orb: c.orbPos, panel: c.panel })), errs };
  console.log('V062', JSON.stringify(report, null, 2)); await ctx.close();
  if (!(closedPass && clickNoMovePass && calibPass && topLeftPass && rightPass && leftPass && belowPass && abovePass && reopenNoMovePass && errs.length === 0)) process.exit(1);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
