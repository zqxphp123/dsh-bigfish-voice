// v0.10.0 端到端验收：真实 DSH 页面加载新客户端；固定工作流按名/别名/口语句式直跑、未命中不误调 DSH、首次打开已安装应用后自动学习并保存、随后直接复跑毫秒级响应。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail).slice(0, 650) : '')); if (!ok) { failed++; process.exitCode = 1; } };
const json = (route, status, obj) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });
function beepWav(seconds = 0.12, rate = 24000) {
  const n = Math.floor(seconds * rate), buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 1200), 44 + i * 2);
  return buf;
}
(async () => {
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v010-ui-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  try {
    const cookieLine = fs.readFileSync(process.env.DSH_COOKIE || '/tmp/dshcookie.txt', 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
    const f = cookieLine.split('\t'); await ctx.addCookies([{ name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 500)));
    // 与音频输入相关的 API 桩，沿用既有真实浏览器回归测试：本用例只走面板打字输入。
    await page.addInitScript(() => { const AC = window.AudioContext; if (!AC) return; const md = navigator.mediaDevices; if (md) Object.defineProperty(md, 'getUserMedia', { configurable: true, value: async () => { const ac = new AC(); const dest = ac.createMediaStreamDestination(); const osc = ac.createOscillator(); const gain = ac.createGain(); gain.gain.value = 0; osc.connect(gain); gain.connect(dest); osc.start(); return dest.stream; } }); });
    const quickCalls = [], runCalls = [], listCalls = [], commandCalls = [], wav = beepWav();
    // 模拟 v0.10.0 Host 的固定工作流存储与首次学习行为；路由语义与真实 src/workflows.js 单测保持一致。
    let workflows = [
      { name: '每日晨间准备', aliases: ['晨间流程'], description: '测试用固定流程', source: 'manual', steps: 2, runs: 0, successes: 0, failures: 0 },
      { name: '工作复盘', aliases: [], description: '测试用固定流程', source: 'manual', steps: 1, runs: 0, successes: 0, failures: 0 },
    ];
    let workflowJobs = 0;
    await page.route('**/bigfish-voice/desktop/info', (route) => json(route, 200, { ok: false, active: false }));
    await page.route('**/bigfish-voice/quick/open-app', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}'); quickCalls.push(body);
      if (body.app) { const labels = { qq: 'QQ', wechat: '微信' }; return json(route, 200, { ok: true, id: body.app, label: labels[body.app] || body.app, launched: true }); }
      const q = String(body.query || '');
      if (q === '剪映') {
        const name = '打开剪映'; let wf = workflows.find((w) => w.name === name); const learnedNow = !wf;
        if (!wf) { wf = { name, aliases: ['启动剪映', '开启剪映', '运行剪映', '打开剪映专业版'], description: '自动学习固定流程', source: 'learned', origin: 'app-autolearn', appLabel: '剪映专业版', appPath: '/Applications/剪映专业版.app', steps: 1, runs: 0, successes: 0, failures: 0 }; workflows.push(wf); }
        wf.runs++; wf.successes++; return json(route, 200, { ok: true, engine: 'direct-local', llmCalls: 0, workflowName: name, learned: true, cached: !learnedNow, learnedNow, label: '剪映专业版', durationMs: learnedNow ? 286 : 7, steps: [{ index: 1, type: 'open_app', ok: true, durationMs: learnedNow ? 280 : 3 }], spoken: [], message: '已打开剪映专业版' });
      }
      return json(route, 404, { ok: false, code: 'unknown-app', detailCode: 'app-not-found', fallback: true, message: '没有在本机安装目录找到该应用' });
    });
    await page.route('**/bigfish-voice/workflows', (route) => { listCalls.push(1); return json(route, 200, { ok: true, workflows }); });
    await page.route('**/bigfish-voice/workflows/run', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}'); runCalls.push(body);
      // 5ms 级纯本机响应；真实耗时由单元测试/真实 Host 验证。
      const wf = workflows.find((w) => w.name === body.name || (w.aliases || []).includes(body.name));
      if (!wf) return json(route, 404, { ok: false, code: 'workflow-not-found', llmCalls: 0, message: '没有找到同名固定工作流' });
      wf.runs++; wf.successes++; const id = ++workflowJobs;
      const spoken = wf.name === '每日晨间准备' ? ['晨间提醒：今天也要加油'] : [];
      return json(route, 200, { ok: true, engine: 'direct-local', llmCalls: 0, workflowName: wf.name, durationMs: id === 1 ? 42 : 13, steps: Array.from({ length: wf.steps || 1 }, (_, i) => ({ index: i + 1, type: 'shell', ok: true, durationMs: 10, stdout: 'ok' })), spoken, message: `已按固定流程「${wf.name}」完成` });
    });
    await page.route('**/dsh-pet-7340/**', async (route) => { const p = new URL(route.request().url()).pathname.slice('/dsh-pet-7340'.length); if (p === '/voice/speak') return route.fulfill({ status: 200, contentType: 'audio/wav', body: wav }); if (p === '/broadcast') return json(route, 200, { ok: true }); if (p === '/state') return json(route, 200, { ok: true, pets: { main: { position: { data: { x: 0.66, y: 0.3 } }, lock: { data: null } } } }); return json(route, 200, { ok: true }); });
    let activeId = '', activeStatus = '', activeText = '', jobSeq = 0;
    await page.route('**/bigfish-voice/command', async (route) => { const body = JSON.parse(route.request().postData() || '{}'); commandCalls.push(body); activeId = 'mock-v010-' + (++jobSeq); activeStatus = 'working'; activeText = body.text; return json(route, 200, { ok: true, jobId: activeId, job: { id: activeId, status: 'working' } }); });
    await page.route('**/bigfish-voice/job?id=*', async (route) => { const id = new URL(route.request().url()).searchParams.get('id'); if (id !== activeId) return json(route, 404, { ok: false, message: '任务不存在' }); if (activeStatus === 'working') { activeStatus = 'done'; activeText = '大模型兜底完成啦。'; } return json(route, 200, { ok: true, job: { id, status: activeStatus, text: activeText, reply: activeStatus === 'done' ? activeText : '' } }); });
    await page.route('**/bigfish-voice/cancel', async (route) => { const b = JSON.parse(route.request().postData() || '{}'); if (b.jobId === activeId) activeStatus = 'cancelled'; return json(route, 200, { ok: true, job: { id: b.jobId, status: activeStatus } }); });
    // 屏蔽真实 Host 的 workflows 路由（如果已热更新），上面的 mock 优先。
    await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 });
    await page.waitForTimeout(1800);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500);
    await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('orb').click()); await page.waitForTimeout(350);
    const snap = () => page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const d = window.__bigfishVoiceDebug(); return { ...d, statusText: sh.getElementById('statusText')?.textContent || '', heard: sh.getElementById('heard')?.textContent || '', convo: sh.getElementById('convo')?.innerText || '' }; });
    const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout ' + label + ' snap=' + JSON.stringify(await snap()).slice(0, 1400)); await sleep(70); } };
    const waitIdle = (pred, ms, label) => waitFor(async () => { const x = await snap(); if (!pred(x) || x.speaking || x.busy) return null; await sleep(320); const y = await snap(); return (!y.speaking && !y.busy && pred(y)) ? y : null; }, ms, label);
    const sendText = async (text) => { await page.evaluate((text) => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const inp = sh.getElementById('typeInput'); inp.value = text; inp.dispatchEvent(new Event('input', { bubbles: true })); sh.getElementById('typeForm').requestSubmit(); }, text); };
    const clickId = (id) => page.evaluate((id) => document.getElementById('bigfish-voice-root').shadowRoot.getElementById(id).click(), id);
    const s0 = await snap(); check('v010.version', s0.version === '0.10.0', s0.version);
    await clickId('toggleBtn'); await waitFor(async () => { const d = await snap(); return d.enabled && d.phase === 'standby' ? d : null; }, 12000, 'enabled ready');
    await page.waitForTimeout(350);

    // ① 内置白名单仍极速直连，不被工作流分支截走。
    await sendText('大肥鱼，打开QQ'); let d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('打开QQ'), 10000, 'quick QQ');
    check('v010.builtin.quick-qq', quickCalls.length === 1 && quickCalls[0].app === 'qq' && runCalls.length === 0 && commandCalls.length === 0 && d.loggingMessages.at(-1).text === '好，已经帮你打开QQ啦。', { quick: quickCalls, last: d.loggingMessages.at(-1).text });

    // ② 已保存工作流：整句说名字 / 唤醒词+名字 / 别名 / 把…流程跑一遍，全部本地固定复跑，不创建 DSH 任务。
    await sendText('每日晨间准备'); d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('按固定流程'), 10000, 'workflow exact name');
    check('v010.workflow.plain-name', runCalls.length === 1 && runCalls[0].name === '每日晨间准备' && commandCalls.length === 0 && d.loggingMessages.at(-1).text === '晨间提醒：今天也要加油 好，已经按固定流程「每日晨间准备」完成啦。' && d.loggingMessages.some((m) => m.role === 'system' && m.text.includes('固定工作流直连（未经过大模型）') && m.text.includes('2 步')), { runCalls, last: d.loggingMessages.at(-1).text });
    await page.waitForTimeout(280); await page.screenshot({ path: path.join(outDir, 'v010-01-workflow-direct.png') });
    await sendText('大肥鱼，晨间流程'); d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('按固定流程'), 10000, 'workflow alias wake');
    check('v010.workflow.alias-with-wake', runCalls.length === 2 && runCalls[1].name === '每日晨间准备' && commandCalls.length === 0, { runs: runCalls.map((r) => r.name) });
    await sendText('把工作复盘流程跑一遍'); d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('按固定流程'), 10000, 'workflow sentence');
    check('v010.workflow.natural-sentence', runCalls.length === 3 && runCalls[2].name === '工作复盘' && commandCalls.length === 0 && d.loggingMessages.at(-1).text === '好，已经按固定流程「工作复盘」完成啦。', { runs: runCalls.map((r) => r.name), last: d.loggingMessages.at(-1).text });

    // ③ 明确点名不存在的工作流：如实报未找到，绝不回退让大模型乱做。
    await sendText('运行工作流 不存在的流程'); d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('没有找到'), 10000, 'workflow missing');
    check('v010.workflow.missing-no-dsh', runCalls.length === 3 && commandCalls.length === 0 && d.loggingMessages.at(-1).text.includes('没有找到名为「不存在的流程」的固定工作流'), { last: d.loggingMessages.at(-1).text, calls: commandCalls.length });

    // ④ 首次打开未内置的已安装应用：Host 发现、写 Markdown、立即打开；大肥鱼明确告知已记住流程。
    await sendText('打开剪映'); d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('记成了固定流程'), 10000, 'learn first open');
    check('v010.learn.first-open', quickCalls.length === 2 && quickCalls[1].app === '' && quickCalls[1].query === '剪映' && runCalls.length === 3 && commandCalls.length === 0 && d.loggingMessages.at(-1).text.includes('打开剪映专业版') && d.loggingMessages.at(-1).text.includes('记成了固定流程「打开剪映」') && d.loggingMessages.some((m) => m.role === 'system' && m.text.includes('首次打开并自动学会')), { quick: quickCalls, last: d.loggingMessages.at(-1).text });
    await page.waitForTimeout(350); await page.screenshot({ path: path.join(outDir, 'v010-02-learned-once.png') });
    // 第二次完全相同的指令：客户端从已保存列表精准命中，直接 /workflows/run；quick/open-app 不再被调用。
    await sendText('打开剪映'); d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text === '好，已经按固定流程「打开剪映」完成啦。', 10000, 'learn cached direct');
    check('v010.learn.second-run-bypasses-discovery', quickCalls.length === 2 && runCalls.length === 4 && runCalls[3].name === '打开剪映' && commandCalls.length === 0 && d.loggingMessages.some((m) => m.role === 'system' && m.text.includes('固定工作流直连（未经过大模型）') && m.text.includes('1 步')), { quickCalls: quickCalls.length, runCalls: runCalls.map((r) => r.name) });
    // 别名「启动剪映」也命中同一固定流程，不再扫描应用。
    await sendText('启动剪映'); d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('按固定流程「打开剪映」'), 10000, 'learn alias direct');
    check('v010.learn.alias-direct', quickCalls.length === 2 && runCalls.length === 5 && runCalls[4].name === '打开剪映' && commandCalls.length === 0, { runCalls: runCalls.map((r) => r.name) });

    // ⑤ 本机确实没找到的应用：自动回退完整助手，保留原有兜底能力。
    await sendText('打开不存在的工具XYZ'); d = await waitIdle((x) => x.loggingMessages.at(-1)?.role === 'assistant' && x.loggingMessages.at(-1).text.includes('大模型兜底完成'), 15000, 'unknown fallback');
    check('v010.unknown-app.falls-back-to-dsh', quickCalls.length === 3 && quickCalls[2].query === '不存在的工具xyz' && quickCalls[2].rawText === '打开不存在的工具XYZ' && commandCalls.length === 1 && commandCalls[0].text.includes('不存在的工具XYZ') && d.loggingMessages.some((m) => m.role === 'system' && m.text.includes('自动交给')), { quick: quickCalls.at(-1), commands: commandCalls.map((c) => c.text), last: d.loggingMessages.at(-1).text });

    check('v010.no-pageerrors', errs.length === 0, errs);
  } finally { await ctx.close(); }
  console.log(failed ? `FAILED ${failed}` : 'ALL_PASS'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
