/** 悬浮图标拖动 / 边界吸附 / 面板跟随 / 位置持久化 的真实浏览器回归。
 * 运行：DSH_COOKIE=/tmp/dshcookie.txt PLAYWRIGHT_PATH=... CHROME_PATH=... node tests/ui-drag.cjs
 * 使用独立临时 profile 与假麦克风，不接触用户正在用的页面。
 */
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }
(async () => {
  let cookie = null;
  if (process.env.DSH_COOKIE) for (const line of fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#') && !line.startsWith('#HttpOnly_')) continue;
    const f = line.replace(/^#HttpOnly_/, '').split('\t');
    if (f.length >= 7) { cookie = { name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }; break; }
  }
  const profile = path.join(os.tmpdir(), 'bigfish-drag-test-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  await ctx.grantPermissions(['microphone'], { origin: 'http://127.0.0.1:3080' });
  if (cookie) await ctx.addCookies([cookie]);
  const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  const open = async () => {
    await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(450);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise(r => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1200); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(450);
  };
  const inspect = () => page.evaluate(() => {
    const r = document.getElementById('bigfish-voice-root'); if (!r || !r.shadowRoot) return null; const s = r.shadowRoot;
    const orb = s.getElementById('orb'), p = s.getElementById('panel'), wrap = s.querySelector('.wrap');
    const d = window.__bigfishVoiceDebug ? window.__bigfishVoiceDebug() : null;
    return { orbBox: orb.getBoundingClientRect().toJSON(), panelBox: p.getBoundingClientRect().toJSON(), panelOpen: p.classList.contains('open'), panelClass: p.className, panelStyle: { maxHeight: p.style.maxHeight, left: p.style.left, top: p.style.top }, orbClass: orb.className, dragging: !!(d && d.orbDragging), dbgPos: d && d.orbPos, wrapStyle: { left: wrap.style.left, top: wrap.style.top, right: wrap.style.right, bottom: wrap.style.bottom }, saved: localStorage.getItem('bigfishVoice.orbPos.v1'), version: d && d.version, stage: s.querySelector('#stage svg.bf-svg') && s.querySelector('#stage svg.bf-svg').dataset.mood };
  });
  const inViewport = (b) => b.x >= -0.01 && b.y >= -0.01 && b.x + b.width <= 1280.01 && b.y + b.height <= 860.01;
  const nonOverlap = (a, b) => a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y;
  await open();
  let st = await inspect();
  console.log('INIT', JSON.stringify({ orb: st.orbBox, panel: st.panelBox, dbg: st.dbgPos, version: st.version }));
  assert(st.version === '0.3.1', 'version 0.3.1'); assert(st.panelOpen && st.dbgPos.x === 1188 && st.dbgPos.y === 702, 'default position');
  assert(inViewport(st.panelBox) && nonOverlap(st.orbBox, st.panelBox), 'initial panel in viewport and not covering orb');
  await page.screenshot({ path: path.join(outDir, 'drag-01-default.png') });

  const dragBy = async (dx, dy) => {
    const b = await page.locator('#orb').boundingBox(); const sx = b.x + b.width / 2, sy = b.y + b.height / 2;
    await page.mouse.move(sx, sy); await page.mouse.down();
    await page.mouse.move(sx + dx, sy + dy, { steps: 14 });
    const mid = await inspect(); await page.mouse.up(); await sleep(220); return mid;
  };
  // 1) 拖到左上区域
  let mid = await dragBy(-850, -560); st = await inspect();
  console.log('MOVE_TOP_LEFT', JSON.stringify({ midDragging: mid.dragging, cls: mid.orbClass, orb: st.orbBox, panel: st.panelBox, dbg: st.dbgPos, maxH: st.panelStyle.maxHeight, saved: st.saved, open: st.panelOpen }));
  assert(mid.dragging && /dragging/.test(mid.orbClass), 'dragging visual state while moving');
  assert(st.dbgPos.x === 338 && st.dbgPos.y === 142, 'drag delta should land at 338,142 got ' + JSON.stringify(st.dbgPos));
  assert(st.panelOpen && !st.dragging && !/dragging/.test(st.orbClass), 'drag must not toggle panel / state cleared');
  assert(inViewport(st.panelBox) && nonOverlap(st.orbBox, st.panelBox), 'panel follows and does not obstruct orb at top-left');
  assert(st.saved === JSON.stringify(st.dbgPos), 'saved localStorage matches');
  await page.screenshot({ path: path.join(outDir, 'drag-02-top-left.png') });
  // 2) 拖到屏幕正中央（上下都放不下面板高度时，选更大空间 + 内部滚动）
  mid = await dragBy(301, 250); st = await inspect();
  console.log('MOVE_CENTER', JSON.stringify({ orb: st.orbBox, panel: st.panelBox, maxH: st.panelStyle.maxHeight, dbg: st.dbgPos, open: st.panelOpen }));
  assert(inViewport(st.panelBox) && nonOverlap(st.orbBox, st.panelBox), 'center constrained panel still visible and clear of orb');
  assert(parseInt(st.panelStyle.maxHeight, 10) > 200 && parseInt(st.panelStyle.maxHeight, 10) < 620, 'maxHeight adapts at center');
  await page.screenshot({ path: path.join(outDir, 'drag-03-center.png') });
  // 3) 拖出右下角边界 → 必须被夹紧
  mid = await dragBy(2000, 2000); st = await inspect();
  console.log('CLAMP_BOTTOM_RIGHT', JSON.stringify({ orb: st.orbBox, dbg: st.dbgPos, panel: st.panelBox, maxH: st.panelStyle.maxHeight }));
  assert(st.dbgPos.x === 1202 && st.dbgPos.y === 782, 'clamp at right/bottom edge');
  assert(inViewport(st.panelBox) && nonOverlap(st.orbBox, st.panelBox), 'bottom-right panel above orb');
  // 4) 拖出左上角边界
  mid = await dragBy(-3000, -3000); st = await inspect();
  console.log('CLAMP_TOP_LEFT', JSON.stringify({ orb: st.orbBox, dbg: st.dbgPos, panel: st.panelBox, maxH: st.panelStyle.maxHeight }));
  assert(st.dbgPos.x === 6 && st.dbgPos.y === 6, 'clamp at left/top edge'); assert(inViewport(st.panelBox) && nonOverlap(st.orbBox, st.panelBox), 'top-left panel below orb');
  await page.screenshot({ path: path.join(outDir, 'drag-04-clamped-top-left.png') });
  // 5) 单击（无位移）仍能展开/收起
  await page.locator('#orb').click(); await sleep(180); st = await inspect();
  console.log('CLICK_COLLAPSE', JSON.stringify({ open: st.panelOpen, cls: st.panelClass, dbg: st.dbgPos }));
  assert(!st.panelOpen && !/open/.test(st.panelClass), 'click toggles panel closed');
  await page.locator('#orb').click(); await sleep(250); st = await inspect();
  console.log('CLICK_EXPAND', JSON.stringify({ open: st.panelOpen, panel: st.panelBox, maxH: st.panelStyle.maxHeight }));
  assert(st.panelOpen && inViewport(st.panelBox) && nonOverlap(st.orbBox, st.panelBox), 'click reopens anchored panel');
  // 点面板内 X 收起
  await page.locator('#minBtn').click(); await sleep(160); st = await inspect(); assert(!st.panelOpen, 'close X hides panel');
  // 6) 重载页面：位置要恢复，默认面板仍能正确布局
  await open(); st = await inspect();
  console.log('RELOAD_PERSIST', JSON.stringify({ orb: st.orbBox, dbg: st.dbgPos, open: st.panelOpen, panel: st.panelBox }));
  assert(st.dbgPos.x === 6 && st.dbgPos.y === 6, 'saved position restored after reload'); assert(st.orbBox.x === 6 && st.orbBox.y === 6, 'orb DOM restored');
  // 7) 窗口缩小后不越界（resize 也持久化夹紧后的值）
  await page.setViewportSize({ width: 1000, height: 680 }); await sleep(350); st = await inspect();
  const savedAfterResize = JSON.parse(st.saved);
  console.log('RESIZE_SMALL', JSON.stringify({ orb: st.orbBox, dbg: st.dbgPos, saved: savedAfterResize, panel: st.panelBox, maxH: st.panelStyle.maxHeight, vp: await page.evaluate(() => ({ w: innerWidth, h: innerHeight })) }));
  assert(st.orbBox.x >= 0 && st.orbBox.y >= 0 && st.orbBox.x + 72 <= 1000 && st.orbBox.y + 72 <= 680, 'orb remains inside resized viewport');
  assert(st.dbgPos.x === 6 && st.dbgPos.y === 6, 'position unchanged when still valid');
  await page.screenshot({ path: path.join(outDir, 'drag-05-small-viewport.png') });
  console.log('ERRORS', JSON.stringify(errs.slice(0, 5)));
  assert(errs.length === 0, 'no page errors');
  console.log('DRAG_TEST_PASS');
  await ctx.close();
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
