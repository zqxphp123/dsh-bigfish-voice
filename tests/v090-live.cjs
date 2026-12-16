// v0.9.0 实机验收：真实 DSH 页面 + 真实 dsh-pet HTTP；仅把 TTS 音频替换为短提示音避免出声。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0; const check = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ' ' + JSON.stringify(d).slice(0, 420) : '')); if (!ok) failed++; };
(async () => {
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v090-live-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  try {
    const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
    const f = cookieLine.split('\t'); await ctx.addCookies([{ name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; const commandCalls = []; const petCalls = [];
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
    page.on('request', (req) => { const u = req.url(); if (u.includes('/bigfish-voice/command')) commandCalls.push(req.postData()); if (u.includes('/dsh-pet-7340/')) petCalls.push(req.method() + ' ' + new URL(u).pathname); });
    const n = Math.floor(0.22 * 24000), buf = Buffer.alloc(44 + n * 2); buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(24000, 24); buf.writeUInt32LE(48000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
    await page.route('**/dsh-pet-7340/voice/speak', (route) => route.fulfill({ status: 200, contentType: 'audio/wav', body: buf }));
    await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 }); await page.waitForTimeout(1800);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500);
    const snap = () => page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const d = window.__bigfishVoiceDebug(); return { ...d, bubbleLocal: sh.getElementById('orbBubble')?.textContent || '', bubbleShown: sh.getElementById('orbBubble')?.classList.contains('show') || false }; });
    const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout ' + label); await sleep(120); } };
    const s0 = await snap(); check('v090.client.version', s0.version === '0.9.1', s0.version);
    const info = await page.evaluate(() => fetch('/bigfish-voice/desktop/info', { cache: 'no-store' }).then((r) => r.json())); check('v090.desktop.info', info.ok && info.active && info.standalone && info.url && info.token, { active: info.active, pid: info.pid, version: info.version });
    const helperState = async () => { const r = await fetch(info.url + 'state', { headers: { Authorization: 'Bearer ' + info.token } }); return r.json(); };
    const hs0 = await waitFor(async () => { try { const h = await helperState(); return h.state && h.orbVisible && ['0.9.0', '0.9.1'].includes(h.state.version) && h.state.enabled === false && ['sleep', 'idle', 'off'].includes(h.state.mood) ? h : null; } catch { return null; } }, 9000, 'desktop sync'); check('v090.desktop.synced', ['0.9.0', '0.9.1'].includes(hs0.state.version) && hs0.bubbleVisible === false && ['sleep', 'idle', 'off'].includes(hs0.state.mood), { state: hs0.state, pos: hs0.pos, bubbleVisible: hs0.bubbleVisible });
    const dup = await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const wr = sh.querySelector('.wrap'); const orbEl = sh.getElementById('orb'); const cs = getComputedStyle(orbEl); return { managed: wr.classList.contains('desktop-managed'), visibility: cs.visibility, opacity: cs.opacity, pointerEvents: cs.pointerEvents }; });
    check('v091.only-one-floating-icon', dup.managed && dup.visibility === 'hidden' && dup.opacity === '0' && dup.pointerEvents === 'none', dup);
    await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('orb').click()); await page.waitForTimeout(250);
    await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('typeForm').requestSubmit()); // 空提交无效果
    await page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const inp = sh.getElementById('typeInput'); inp.value = '大肥鱼，控制桌宠跳个舞'; inp.dispatchEvent(new Event('input', { bubbles: true })); sh.getElementById('orb').click(); }); await page.waitForTimeout(450); await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('typeForm').requestSubmit());
    let ds = null;
    try { ds = await waitFor(async () => { const s = await snap(); return !s.panelOpen && s.loggingMessages?.some((m) => m.role === 'assistant' && /跳一支舞/.test(m.text)) ? s : null; }, 18000, 'pet quick'); } catch (e) { ds = await snap(); console.log('DEBUG_SNAP', JSON.stringify({ logs: ds.loggingMessages, phase: ds.phase, busy: ds.busy })); }
    const logs = ds ? ds.loggingMessages || [] : [];
    check('v090.pet.control-recognized-local', !ds.panelOpen && logs.some((m) => m.role === 'assistant' && m.text.includes('跳一支舞')), { logs: logs.slice(-4) });
    check('v090.pet.no-llm-command', commandCalls.length === 0, { commandCalls: commandCalls.length, petCalls: petCalls.slice(-12) });
    check('v090.pet.real-api-called', petCalls.some((x) => x.includes('/anim')) || petCalls.some((x) => x.includes('/lock')) || petCalls.some((x) => x.includes('/wake')), petCalls.slice(-12));
    let hs1 = null; try { hs1 = await waitFor(async () => { const h = await helperState(); return h.state && h.state.bubble && h.bubbleVisible ? h : null; }, 5000, 'desktop mirrored bubble'); } catch { hs1 = await helperState(); }
    check('v090.desktop.mirrors-response', !!(hs1.state.bubble && hs1.bubbleVisible), { state: hs1.state, bubbleVisible: hs1.bubbleVisible });
    check('v090.no-pageerrors', errs.length === 0, errs);
    await page.screenshot({ path: path.join(outDir, 'v090-live-page.png') });
  } finally { await ctx.close(); }
  console.log(failed ? `FAILED ${failed}` : 'ALL_PASS'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
