// v0.9.2：真实 DSH 页面 + 隔离的独立 Electron 桌面助手，验证悬浮图标可切换、持久化、互斥显示及透明留白窗口。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { spawn } = require('child_process');
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0; const check = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ' ' + JSON.stringify(d).slice(0, 520) : '')); if (!ok) failed++; };

async function startIsolatedHelper() {
  const electron = process.env.BIGFISH_VOICE_ELECTRON || '/Users/zuoqixiang/.dsh/electron/Electron.app/Contents/MacOS/Electron';
  const env = { ...process.env, BIGFISH_DESKTOP_DATA_DIR: path.join(os.tmpdir(), 'bigfish-v092-mode-helper-' + Date.now()) };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [path.join(__dirname, '..', 'desktop', 'main.cjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('helper ready timeout: ' + err.slice(-400))), 14000);
    child.stdout.on('data', (chunk) => {
      const m = String(chunk).match(/BIGFISH_DESKTOP_READY (\{.*\})/);
      if (m) { clearTimeout(timer); resolve(JSON.parse(m[1])); }
    });
    child.stderr.on('data', (chunk) => { err += String(chunk); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error('helper exited ' + code + ' ' + err.slice(-400))); });
  });
  return { child, ...ready, url: `http://127.0.0.1:${ready.port}/` };
}

(async () => {
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const helper = await startIsolatedHelper();
  const profile = path.join(os.tmpdir(), 'bigfish-v092-mode-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN',
    args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'],
  });
  try {
    const cookieLine = fs.readFileSync(process.env.DSH_COOKIE || '/tmp/dshcookie.txt', 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
    const f = cookieLine.split('\t'); await ctx.addCookies([{ name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = [];
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
    // 仅替换桌面助手发现接口：客户端只会与我们隔离启动的真实 Electron helper 通信，不干扰用户当前运行实例。
    await page.route('**/bigfish-voice/desktop/info', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, active: true, standalone: true, url: helper.url, token: helper.token, pid: helper.pid, version: helper.version }) }));

    const boot = async () => {
      await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 }); await page.waitForTimeout(1500);
      await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(450);
      await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 200)); if (btn && !btn.disabled) btn.click(); } });
      await page.waitForTimeout(1100); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(450);
    };
    const snap = () => page.evaluate(() => {
      const sh = document.getElementById('bigfish-voice-root').shadowRoot; const d = window.__bigfishVoiceDebug();
      const orb = sh.getElementById('orb'); const cs = getComputedStyle(orb); const sel = sh.getElementById('orbModeSel');
      const details = sh.querySelector('details.settings');
      return { ...d, orbStyle: { visibility: cs.visibility, opacity: cs.opacity, pointerEvents: cs.pointerEvents, display: cs.display }, storedMode: localStorage.getItem('bigfishVoice.orbMode.v1'), selectValue: sel?.value || '', selectOptions: sel ? [...sel.options].map((o) => ({ value: o.value, text: o.textContent })) : [], settingsSummary: sh.querySelector('details.settings > summary')?.textContent || '', modeNote: sh.getElementById('orbModeNote')?.textContent || '', detailsOpen: !!details?.open };
    });
    const helperState = async () => { const r = await fetch(helper.url + 'state', { headers: { Authorization: 'Bearer ' + helper.token } }); return r.json(); };
    const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout ' + label); await sleep(100); } };
    const hidden = (s) => s.orbStyle.visibility === 'hidden' && s.orbStyle.opacity === '0' && s.orbStyle.pointerEvents === 'none';
    const visible = (s) => s.orbStyle.visibility === 'visible' && s.orbStyle.opacity === '1' && s.orbStyle.pointerEvents !== 'none';

    await boot();
    let h0; try { h0 = await waitFor(async () => { try { const h = await helperState(); return h.state && h.state.version === '0.9.2' && h.state.showOrb === true && h.orbVisible === true && h.state.enabled === false ? h : null; } catch { return null; } }, 9000, 'initial desktop sync'); } catch (e) { console.log('DEBUG_INITIAL', JSON.stringify(await snap()), JSON.stringify(await helperState())); check('v092.no-pageerrors', errs.length === 0, errs); throw e; }
    const s0 = await snap();
    check('v092.client.version', s0.version === '0.9.2', s0.version);
    check('v092.default-desktop', s0.orbMode === 'desktop' && s0.desktopManaged === true && s0.selectValue === 'desktop' && (s0.storedMode === null || s0.storedMode === 'desktop') && hidden(s0), { mode: s0.orbMode, managed: s0.desktopManaged, style: s0.orbStyle, select: s0.selectValue, stored: s0.storedMode });
    check('v092.settings-selector-present', s0.selectOptions.length === 2 && s0.selectOptions[0].value === 'desktop' && s0.selectOptions[1].value === 'page' && /悬浮图标/.test(s0.settingsSummary), { summary: s0.settingsSummary, options: s0.selectOptions });
    check('v092.desktop-visible-page-hidden', h0.orbVisible === true && h0.bubbleVisible === false && /电脑桌面/.test(s0.modeNote), { visible: h0.orbVisible, note: s0.modeNote });
    check('v092.desktop-padded-window', h0.glowPad === 40 && h0.winSize === 156 && h0.orbBounds && h0.orbBounds.width === 156 && h0.orbBounds.height === 156 && h0.orbBounds.x === h0.pos.x - 40 && h0.orbBounds.y === h0.pos.y - 40, { pos: h0.pos, bounds: h0.orbBounds, glowPad: h0.glowPad });
    const html = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'orb.html'), 'utf8');
    check('v092.renderer-transparent-padding', /html,body\{[^}]*width:156px;height:156px;background:transparent/.test(html) && /#orb\{position:fixed;left:40px;top:40px/.test(html));

    // 打开设置并在真实 select 上选择「页面内悬浮」。
    await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; sh.getElementById('orb').click(); const details = sh.querySelector('details.settings'); details.open = true; const panel = sh.getElementById('panel'); const dr = details.getBoundingClientRect(), pr = panel.getBoundingClientRect(); panel.scrollTop += dr.top - pr.top - 8; });
    await page.waitForTimeout(350);
    await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const panel = sh.getElementById('panel'); panel.scrollTop = Math.max(0, panel.scrollTop - 88); });
    await page.waitForTimeout(150); await page.screenshot({ path: path.join(outDir, 'v092-settings-orb-mode.png') });
    const ui = await snap(); check('v092.settings-visible-expanded', ui.panelOpen === true && ui.detailsOpen === true && ui.orbMode === 'desktop' && ui.orbModeNote !== '', { panelOpen: ui.panelOpen, detailsOpen: ui.detailsOpen });
    await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const sel = sh.getElementById('orbModeSel'); sel.value = 'page'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    const hp = await waitFor(async () => { const h = await helperState(); const s = await snap(); return h.orbVisible === false && h.state.showOrb === false && h.bubbleVisible === false && s.orbMode === 'page' && s.desktopManaged === false && visible(s) ? { h, s } : null; }, 5000, 'switch to page');
    check('v092.switch-to-page-only-page-visible', hp.s.orbMode === 'page' && hp.s.storedMode === 'page' && hp.s.selectValue === 'page' && hp.s.panelOpen === false && visible(hp.s) && hp.h.orbVisible === false && hp.h.bubbleVisible === false, { style: hp.s.orbStyle, managed: hp.s.desktopManaged, helperVisible: hp.h.orbVisible, bubbleVisible: hp.h.bubbleVisible, panelOpen: hp.s.panelOpen, note: hp.s.modeNote });
    await page.screenshot({ path: path.join(outDir, 'v092-page-mode.png') });

    // 刷新后仍保持页面模式，桌面助手窗口保持隐藏。
    await boot();
    const hpr = await waitFor(async () => { const h = await helperState(); const s = await snap(); return h.state && h.state.showOrb === false && h.orbVisible === false && s.version === '0.9.2' && s.orbMode === 'page' && visible(s) ? { h, s } : null; }, 9000, 'page persisted after reload');
    await sleep(900); const hpr2 = await helperState(); const spr = await snap();
    check('v092.page-persists-after-reload', hpr2.orbVisible === false && hpr2.state.showOrb === false && spr.orbMode === 'page' && spr.storedMode === 'page' && spr.selectValue === 'page' && visible(spr) && !spr.desktopManaged, { stored: spr.storedMode, select: spr.selectValue, style: spr.orbStyle, managed: spr.desktopManaged, helperVisible: hpr2.orbVisible });

    // 切回独立桌面：页面图标立即隐藏，桌面助手重新显示。
    await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; sh.getElementById('orb').click(); sh.querySelector('details.settings').open = true; const sel = sh.getElementById('orbModeSel'); sel.value = 'desktop'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    const hd = await waitFor(async () => { const h = await helperState(); const s = await snap(); return h.orbVisible === true && h.state.showOrb === true && s.orbMode === 'desktop' && s.desktopManaged === true && hidden(s) ? { h, s } : null; }, 5000, 'switch back desktop');
    check('v092.switch-back-desktop', hd.s.storedMode === 'desktop' && hd.s.selectValue === 'desktop' && hd.s.panelOpen === false && hidden(hd.s) && hd.h.orbVisible === true && hd.h.orbBounds && hd.h.orbBounds.width === 156, { style: hd.s.orbStyle, managed: hd.s.desktopManaged, helperVisible: hd.h.orbVisible, bounds: hd.h.orbBounds });
    await page.screenshot({ path: path.join(outDir, 'v092-desktop-mode.png') });
    check('v092.no-pageerrors', errs.length === 0, errs);
  } finally {
    await ctx.close();
    try { const r = await fetch(helper.url + 'quit', { method: 'POST', headers: { Authorization: 'Bearer ' + helper.token } }); await r.json().catch(() => null); } catch { /* ignore */ }
    await sleep(350); try { helper.child.kill('SIGTERM'); } catch { /* ignore */ }
  }
  console.log(failed ? `FAILED ${failed}` : 'ALL_PASS'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
