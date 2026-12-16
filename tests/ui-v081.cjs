// v0.8.1 验收：生活闲聊扩展 + 任务意图分流：真实启用麦克风会话状态机（合成音频帧走真实 VAD/识别入口；hear/speak/quick 使用确定性 mock）。
// 验证：喊“大肥鱼”后进入交流中并保持满 30 秒；交流（含不带唤醒词的快捷指令）会续期；30 秒无交流才待机；再次唤醒恢复交流。
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); if (!ok) { failed++; process.exitCode = 1; } };
const json = (route, status, obj) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });
function beepWav(seconds = 0.22, rate = 24000) {
  const n = Math.floor(seconds * rate), buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 2400), 44 + i * 2);
  return buf;
}
(async () => {
  const outDir = process.env.SHOT_DIR || path.join(__dirname, 'shots'); fs.mkdirSync(outDir, { recursive: true });
  const profile = path.join(os.tmpdir(), 'bigfish-v081-ui-profile'); fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, executablePath: process.env.CHROME_PATH, viewport: { width: 1280, height: 860 }, locale: 'zh-CN', args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio'] });
  try {
    const cookieLine = fs.readFileSync(process.env.DSH_COOKIE, 'utf8').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('# ') && l.includes('127.0.0.1'));
    const f = cookieLine.split('\t'); await ctx.addCookies([{ name: f[5], value: f[6], domain: '127.0.0.1', path: '/', httpOnly: true }]);
    const page = ctx.pages()[0] || await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 500)));
    await page.addInitScript(() => {
      const AC = window.AudioContext;
      if (!AC) return;
      const orig = AC.prototype.createScriptProcessor;
      AC.prototype.createScriptProcessor = function (bufferSize, inCh, outCh) { const n = orig.call(this, bufferSize || 2048, inCh, outCh); window.__bfMicProc = n; return n; };
      const md = navigator.mediaDevices;
      if (md) Object.defineProperty(md, 'getUserMedia', { configurable: true, value: async () => {
        const ac = new AC(); const dest = ac.createMediaStreamDestination(); const osc = ac.createOscillator(); const gain = ac.createGain(); gain.gain.value = 0; osc.connect(gain); gain.connect(dest); osc.start();
        window.__bfMicAc = ac; return dest.stream;
      } });
      // 向真实 ScriptProcessor 推入 16k PCM 帧：约 1 秒元音（正弦近似）+ 尾静音，让真实 VAD 切出一句话。
      window.__bfFeedUtterance = async (ms = 1000, amp = 0.13) => {
        const p = window.__bfMicProc; if (!p || typeof p.onaudioprocess !== 'function') throw new Error('mic processor not ready');
        const sr = 16000, n = 2048, count = Math.ceil(ms / 1000 * sr / n);
        for (let i = 0; i < count; i++) {
          const a = new Float32Array(n); for (let j = 0; j < n; j++) a[j] = amp * Math.sin(2 * Math.PI * 210 * (i * n + j) / sr) * (0.7 + 0.3 * Math.sin(j / 900));
          p.onaudioprocess({ inputBuffer: { getChannelData: () => a } }); await new Promise((r) => setTimeout(r, 5));
        }
        const z = new Float32Array(n); for (let i = 0; i < 9; i++) { p.onaudioprocess({ inputBuffer: { getChannelData: () => z } }); await new Promise((r) => setTimeout(r, 5)); }
      };
    });
    const quickCalls = [], hearCalls = [], speakCalls = [], commandCalls = []; const wav = beepWav(); let nextUtterance = ''; let jobSeq = 0, activeId = '', activeStatus = '', activeText = '';
    await page.route('**/bigfish-voice/desktop/info', (route) => json(route, 200, { ok: false, active: false })); // 旧用例固定验证页内悬浮模式；真实独立桌面模式由 v090-live 验证
    await page.route('**/bigfish-voice/quick/open-app', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}'); quickCalls.push(body);
      const labels = { qq: 'QQ', wechat: '微信' };
      return json(route, 200, { ok: true, id: body.app, label: labels[body.app] || body.app, launched: true });
    });
    await page.route('**/dsh-pet-7340/**', async (route) => {
      const u = new URL(route.request().url()); const p = u.pathname.slice('/dsh-pet-7340'.length);
      if (p === '/voice/hear') { const b = JSON.parse(route.request().postData() || '{}'); hearCalls.push({ audioBytes: Math.round(String(b.audio || '').length * 0.75), provider: b.provider }); return json(route, 200, { ok: true, text: nextUtterance, provider: 'mock', duration: 1 }); }
      if (p === '/voice/speak') { speechCallsFix(); return route.fulfill({ status: 200, contentType: 'audio/wav', body: wav }); }
      if (p === '/broadcast') return json(route, 200, { ok: true });
      if (p === '/state') return json(route, 200, { ok: true, pets: { main: { position: { data: { x: 0.66, y: 0.3 } }, lock: { data: null } } } });
      return json(route, 200, { ok: true });
    });
    function speechCallsFix() { speakCalls.push(1); }
    await page.route('**/bigfish-voice/command', async (route) => {
      const body = JSON.parse(route.request().postData() || '{}'); commandCalls.push(body); activeId = 'mock-v081-' + (++jobSeq); activeStatus = 'working'; activeText = body.text;
      return json(route, 200, { ok: true, jobId: activeId, job: { id: activeId, status: 'working' } });
    });
    await page.route('**/bigfish-voice/job?id=*', async (route) => {
      const id = new URL(route.request().url()).searchParams.get('id'); if (id !== activeId) return json(route, 404, { ok: false, message: '任务不存在' });
      if (activeStatus === 'working') { activeStatus = 'done'; activeText = '大模型已经查好啦，今天适合出门散步。'; }
      return json(route, 200, { ok: true, job: { id, status: activeStatus, text: activeText, reply: activeStatus === 'done' ? '大模型已经查好啦，今天适合出门散步。' : '' } });
    });
    await page.route('**/bigfish-voice/cancel', async (route) => { const b = JSON.parse(route.request().postData() || '{}'); if (b.jobId === activeId) activeStatus = 'cancelled'; return json(route, 200, { ok: true, job: { id: b.jobId, status: activeStatus } }); });
    await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#bigfish-voice-root', { state: 'attached', timeout: 25000 });
    await page.waitForTimeout(1800);
    await page.evaluate(() => { const b = document.querySelector('.dsvs-boot'); if (b) b.click(); }); await page.waitForTimeout(500);
    await page.evaluate(async () => { const m = document.querySelector('.dshpp-welcome-mask'); if (m) { const cb = m.querySelector('input'); const btn = m.querySelector('button.primary') || m.querySelector('button'); if (cb && !cb.checked) cb.click(); await new Promise((r) => setTimeout(r, 220)); if (btn && !btn.disabled) btn.click(); } });
    await page.waitForTimeout(1300); await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500);
    await page.evaluate(() => document.getElementById('bigfish-voice-root').shadowRoot.getElementById('orb').click()); await page.waitForTimeout(350);
    const snap = () => page.evaluate(() => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const d = window.__bigfishVoiceDebug(); return { ...d, statusText: sh.getElementById('statusText')?.textContent || '', heroText: sh.getElementById('moodText')?.textContent || '', heroClass: sh.getElementById('heroTag')?.className || '', awakeClass: sh.getElementById('awakeTag')?.className || '', awakeText: sh.getElementById('awakeTag')?.textContent || '', heard: sh.getElementById('heard')?.textContent || '', convo: sh.getElementById('convo')?.innerText || '', orbClass: sh.getElementById('orb')?.className || '', now: Date.now() }; });
    const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout ' + label + ' snap=' + JSON.stringify(await snap()).slice(0, 1200)); await sleep(80); } };
    const settle = (pred, ms, label) => waitFor(async () => { const x = await snap(); if (!pred(x) || x.speaking || x.recognizing || x.capturing) return null; await sleep(450); const y = await snap(); return (!y.speaking && !y.recognizing && !y.capturing && pred(y)) ? y : null; }, ms, label);
    const quiescent = () => settle((x) => !x.busy, 12000, 'quiescent');
    const say = async (text) => { nextUtterance = text; const before = hearCalls.length; const t = Date.now(); await page.evaluate(() => window.__bfFeedUtterance(1000, 0.13)); await waitFor(async () => { const d = await snap(); const h = hearCalls.length > before && d.speaking; return h ? d : null; }, 4000, 'recognized+speaking ' + text); return t; };

    const clickId = (id) => page.evaluate((id) => { const s = document.getElementById('bigfish-voice-root').shadowRoot; const e = s.getElementById(id); if (!e) throw new Error('missing '+id); e.click(); }, id);
    const dom = () => page.evaluate(() => { const s = document.getElementById('bigfish-voice-root').shadowRoot; const b = s.getElementById('orbBubble'); const o = s.getElementById('orb'); const rr=(e)=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),right:Math.round(r.right),bottom:Math.round(r.bottom)}}; return { title: s.getElementById('panelTitle').textContent, moodText: s.getElementById('moodText').textContent, heard: s.getElementById('heard').textContent, versionLine: s.getElementById('versionLine').textContent, typePlaceholder:s.getElementById('typeInput').placeholder, note:s.getElementById('identityNote').textContent, titleText:s.getElementById('orb').getAttribute('title'), bubbleShow:b.classList.contains('show'), bubbleText:s.getElementById('orbBubbleText').textContent, bubbleSide:b.dataset.side, bubbleRect:rr(b), orbRect:rr(o), panelRect:rr(s.getElementById('panel')), panelOpen:s.getElementById('panel').classList.contains('open'), name:s.getElementById('assistantName').value, wake:s.getElementById('wakeInput').value, linked:s.getElementById('wakeInput').dataset.linked, vw:innerWidth, vh:innerHeight, version:s.getElementById('versionLine').textContent }; });
    const sendText = async (text) => { await page.evaluate((text) => { const sh = document.getElementById('bigfish-voice-root').shadowRoot; const inp = sh.getElementById('typeInput'); inp.value = text; inp.dispatchEvent(new Event('input', { bubbles: true })); sh.getElementById('typeForm').requestSubmit(); }, text); };
    const waitIdle = (pred, ms, label) => waitFor(async () => { const x = await snap(); if (!pred(x) || x.speaking || x.busy) return null; await sleep(360); const y = await snap(); return (!y.speaking && !y.busy && pred(y)) ? y : null; }, ms, label);
    const dragOrb = (dx, dy) => page.evaluate(({ dx, dy }) => { const s = document.getElementById('bigfish-voice-root').shadowRoot; const orb=s.getElementById('orb'); const r=orb.getBoundingClientRect(); const x=r.x+r.width/2,y=r.y+r.height/2; const ev=(type,cx,cy)=>orb.dispatchEvent(new PointerEvent(type,{pointerId:88,pointerType:'mouse',button:0,buttons:type==='pointerup'?0:1,clientX:cx,clientY:cy,bubbles:true,composed:true,cancelable:true})); ev('pointerdown',x,y); ev('pointermove',x+dx,y+dy); ev('pointerup',x+dx,y+dy); return {dx,dy}; }, {dx,dy});
    const inViewport=(r,vw,vh)=>r.x>=0&&r.y>=0&&r.right<=vw&&r.bottom<=vh;
    async function bootAfterReload(){ await page.waitForSelector('#bigfish-voice-root',{state:'attached',timeout:25000}); await page.waitForTimeout(1300); await page.evaluate(() => { const b=document.querySelector('.dsvs-boot'); if(b&&b.offsetParent!==null) b.click(); }); await page.waitForTimeout(700); }

    const s0 = await snap();
    check('v081.version', s0.version === '0.9.2', s0.version);
    let u=await dom(); check('v080.defaults',u.name==='大肥鱼' && u.wake==='大肥鱼' && u.linked==='1' && u.title==='大肥鱼语音助手' && u.note.includes('大肥鱼') && u.bubbleShow===false,{name:u.name,wake:u.wake,title:u.title});
    // 开麦并等就绪
    await clickId('toggleBtn');
    const ready=await waitFor(async()=>{const d=await snap();return d.enabled&&d.lipAnalyser&&d.phase==='standby'?d:null;},12000,'enabled ready');
    await page.waitForTimeout(500); const st=await snap(); check('v080.enabled.idle-label',!st.awake && st.mood==='idle' && st.heroText==='大肥鱼 · 待机中' && st.statusText==='待机 · 喊一声「大肥鱼」',{mood:st.mood,hero:st.heroText,status:st.statusText});

    // ① 面板内打字：本地问候/感谢/称赞等，逐条直答、不 ACK、不走 DSH。
    await sendText('大肥鱼，您好'); let d=await waitIdle(x=>x.convo.includes('有什么想和我说的吗') && x.loggingMessages.some(m=>m.role==='assistant'),12000,'greet reply');
    check('chat.greet.noACK', d.loggingMessages.filter(m=>m.role==='assistant').length===1 && d.loggingMessages.at(-1).text==='在的呢，主人～有什么想和我说的吗？' && !d.convo.includes('我这就去办') && !d.convo.includes('收到主人') && commandCalls.length===0 && d.busy===false,{last:d.loggingMessages.at(-1),calls:commandCalls.length});
    check('chat.greet.awake',d.awake && d.mood==='live' && d.orbBubble===d.loggingMessages.at(-1).text && d.orbBubbleShown===false,{awake:d.awake,mood:d.mood,bubble:d.orbBubble,shown:d.orbBubbleShown});
    const phraselist=[['你好呀','在的呢，主人～有什么想和我说的吗？'],['谢谢你','不客气呀，能陪着主人我就很开心啦～'],['你真棒','嘿嘿，谢谢主人夸奖，我会继续努力的～'],['你是谁','我是大肥鱼，主人的贴心语音小助手呀～'],['你会做什么','我可以陪主人聊聊天，也可以直接打开常用应用、指挥桌宠往左往右走；遇到复杂的事情，还能交给 DSH 帮主人办妥～'],['我回来了','欢迎回来，主人～我在呢。'],['好的','嗯嗯，主人～我在听呢。'],['不客气','不客气呀，能陪着主人我就很开心啦～'],['你叫什么名字','我是大肥鱼，主人的贴心语音小助手呀～']];
    for(const [txt,exp] of phraselist){await sendText(txt); d=await waitIdle(x=>x.loggingMessages.at(-1)?.text===exp,12000,'chat '+txt); check('chat.'+txt,d.loggingMessages.at(-1).text===exp && !d.convo.includes('我这就去办') && commandCalls.length===0 && d.orbBubble===exp,{reply:d.loggingMessages.at(-1).text});}
    await page.screenshot({path:path.join(outDir,'v081-01-smalltalk-panel-open.png')});
    // 解析失败（含糊口误）不走 DSH、不 ACK
    await sendText('嗯…那个…好'); d=await waitIdle(x=>x.loggingMessages.at(-1)?.text==='嗯嗯，主人～我在听呢。',10000,'ambiguous'); check('chat.ambiguous.noDSH.noACK',d.loggingMessages.filter(m=>m.role==='assistant').at(-1).text==='嗯嗯，主人～我在听呢。'&&!d.convo.includes('我这就去办')&&commandCalls.length===0,{last:d.loggingMessages.at(-1),calls:commandCalls.length});

    // ② 关闭面板：真实 VAD 说话，气泡出现在悬浮图标旁；长文本自动换行仍在视口内。
    await clickId('minBtn'); await page.waitForTimeout(250);
    await say('大肥鱼'); d=await settle(x=>x.orbBubbleShown && x.orbBubble.length>0 && !x.speaking,8000,'voice bubble wake');
    check('voice.realVAD.localReply', d.loggingMessages.at(-1).role==='assistant' && /^(来啦来啦|哎，我在呢|嗯？叫我呀|在的在的)/.test(d.loggingMessages.at(-1).text) && d.loggingMessages.at(-1).text.length>8 && commandCalls.length===0,{reply:d.loggingMessages.at(-1).text});
    const afterSpeech=await page.waitForTimeout(500).then(dom);
    check('bubble.visibleClosedPanel', afterSpeech.bubbleShow && afterSpeech.panelOpen===false && afterSpeech.panelRect.w===0 && afterSpeech.bubbleText===d.loggingMessages.at(-1).text && afterSpeech.bubbleSide==='above', {side:afterSpeech.bubbleSide,rect:afterSpeech.bubbleRect,orb:afterSpeech.orbRect,text:afterSpeech.bubbleText});
    check('bubble.visible.contentWithinViewport', inViewport(afterSpeech.bubbleRect,afterSpeech.vw,afterSpeech.vh) && afterSpeech.bubbleRect.w<=264 && afterSpeech.bubbleRect.h>=30 && afterSpeech.bubbleRect.bottom < afterSpeech.orbRect.y, {b:afterSpeech.bubbleRect,o:afterSpeech.orbRect});
    await page.screenshot({path:path.join(outDir,'v081-02-closed-orb-bubble-above.png')});
    // 拖动到右上角：图标坐标照常保存，气泡自动改到下方，不遮图标。
    await dragOrb(-390,-660); await page.waitForTimeout(380); d=await snap(); const topRight=await dom();
    check('bubble.follow.drag-top-right', d.orbPos.y<=60 && d.orbPos.x>700 && topRight.bubbleShow && topRight.bubbleSide==='below' && topRight.bubbleRect.y>topRight.orbRect.bottom && topRight.bubbleRect.bottom<=topRight.vh, {orb:d.orbPos,side:topRight.bubbleSide,b:topRight.bubbleRect,o:topRight.orbRect});
    await page.screenshot({path:path.join(outDir,'v081-03-orb-bubble-below.png')});
    // 气泡在显示时点开面板 → 隐藏；收起后因为还在交流显示窗口内会恢复。
    await clickId('orb'); await page.waitForTimeout(320); let open=await dom(); check('bubble.hiddenPanelOpen',open.panelOpen && !open.bubbleShow && inViewport(open.panelRect,open.vw,open.vh),{show:open.bubbleShow,panel:open.panelRect});
    await clickId('minBtn'); await page.waitForTimeout(180); let rec=await dom(); check('bubble.restoredPanelClose',!rec.panelOpen && rec.bubbleShow && rec.bubbleSide==='below',{show:rec.bubbleShow,side:rec.bubbleSide,text:rec.bubbleText});

    // ③ 自定义名称/唤醒词：只改名称时唤醒词自动跟随；可独立改唤醒词；保存到本地，刷新后仍生效。
    await clickId('orb'); await page.waitForTimeout(250);
    const setInput=(id,val)=>page.evaluate(({id,val})=>{const s=document.getElementById('bigfish-voice-root').shadowRoot;const e=s.getElementById(id);e.value=val;e.dispatchEvent(new Event('input',{bubbles:true}));},{id,val});
    await setInput('assistantName','小蓝'); let mid=await dom(); check('identity.name.autoFollowWake',mid.name==='小蓝' && mid.wake==='小蓝' && mid.linked==='1',{name:mid.name,wake:mid.wake,linked:mid.linked});
    await clickId('saveIdentityBtn'); await page.waitForTimeout(300); let renamed=await dom(); let sren=await snap(); check('identity.saved.nameOnly',renamed.title==='小蓝语音助手' && renamed.typePlaceholder.includes('小蓝') && renamed.moodText==='小蓝 · 交流中' && renamed.versionLine.includes('小蓝') && renamed.note.includes('小蓝') && sren.loggingMessages.at(-1).text.includes('已保存称呼'),{title:renamed.title,ph:renamed.typePlaceholder,mood:renamed.moodText,ver:renamed.versionLine,last:sren.loggingMessages.at(-1).text,open:renamed.panelOpen});
    await setInput('wakeInput','小鱼'); await clickId('saveIdentityBtn'); await page.waitForTimeout(260); let named=await dom(); check('identity.saved.independentWake',named.name==='小蓝' && named.wake==='小鱼' && named.linked==='0' && named.note.includes('「小鱼」') && named.title==='小蓝语音助手',{name:named.name,wake:named.wake,note:named.note});
    const stored=await page.evaluate(() => ({name:localStorage.getItem('bigfishVoice.name.v1'),wake:localStorage.getItem('bigfishVoice.wake.v1')})); check('identity.localStorage',stored.name==='小蓝'&&stored.wake==='小鱼',stored);
    // 保存后刷新页面
    await page.reload({waitUntil:'domcontentloaded',timeout:30000}); await bootAfterReload();
    let reloaded=await snap(); await clickId('orb'); await page.waitForTimeout(280); let relDom=await dom();
    check('identity.persistedAfterReload',reloaded.assistantName==='小蓝' && reloaded.wakeWord==='小鱼' && relDom.title==='小蓝语音助手' && relDom.name==='小蓝' && relDom.wake==='小鱼' && relDom.moodText.includes('小蓝') && relDom.versionLine.includes('小蓝'),{name:reloaded.assistantName,wake:reloaded.wakeWord,title:relDom.title,mood:relDom.moodText});
    check('identity.afterReload.enabledRemembered', reloaded.enabled && reloaded.phase==='standby' && reloaded.statusText==='待机 · 喊一声「小鱼」', {enabled:reloaded.enabled,phase:reloaded.phase,status:reloaded.statusText});
    await page.waitForTimeout(600);
    // 刷新后仍开麦，旧唤醒词无效；新唤醒词唤醒并直接回答“您好”，不 ACK。
    await sendText('大肥鱼，您好'); await page.waitForTimeout(650); let oldWake=await snap(); check('identity.oldWake.ignored',!oldWake.awake && oldWake.loggingMessages.length===0 && commandCalls.length===0,{awake:oldWake.awake,logs:oldWake.logs});
    await sendText('小蓝，您好'); let wrongName=await snap(); check('identity.nameIsNotWakeWhenDifferent',!wrongName.awake,{awake:wrongName.awake,wake:wrongName.wakeWord});
    await sendText('小鱼，您好'); d=await waitIdle(x=>x.loggingMessages.some(m=>m.role==='assistant')&&x.loggingMessages.at(-1).text.includes('有什么想和我说'),12000,'new wake greet'); let c=await snap(); check('identity.newWake.greetingDirect',d.awake && d.convo.includes('小蓝') && !d.convo.includes('大肥鱼 ·') && !d.loggingMessages.at(-1).text.includes('我这就去办') && commandCalls.length===0 && d.orbBubble===d.loggingMessages.at(-1).text,{reply:d.loggingMessages.at(-1).text,convo:d.convo.slice(-100),bubble:d.orbBubble});
    // 自定义唤醒词 + 快速直连
    await sendText('小鱼，打开QQ'); d=await waitIdle(x=>x.convo.includes('已经帮你打开QQ'),8000,'new wake quick'); check('identity.newWake.quickOpen',d.loggingMessages.at(-1).text.includes('打开QQ') && quickCalls.length===1 && quickCalls[0].app==='qq' && commandCalls.length===0,{quickCalls,last:d.loggingMessages.at(-1).text});

    // ④ 自然告别：带唤醒词或已唤醒状态均可，回待机并道别；之后普通话不再执行。
    await sendText('小鱼，晚安'); d=await waitIdle(x=>!x.awake && x.loggingMessages.at(-1)?.role==='assistant' && x.loggingMessages.at(-1).text.includes('晚安'),12000,'sleep goodnight'); check('sleep.goodnight',!d.awake && d.phase==='standby' && d.mood==='idle' && d.loggingMessages.at(-1).text.includes('晚安，主人') && d.loggingMessages.at(-1).text.includes('小鱼') && d.heroText==='小蓝 · 待机中' && d.statusText==='待机 · 喊一声「小鱼」',{awake:d.awake,mood:d.mood,reply:d.loggingMessages.at(-1).text,status:d.statusText});
    await sendText('打开QQ'); await page.waitForTimeout(500); let afterSleep=await snap(); check('sleep.ignoresCommand',afterSleep.loggingMessages.length===d.logs && quickCalls.length===1,{logs:afterSleep.logs});
    // Wake again via bare wake, then 待机吧
    await sendText('小鱼'); await settle(x=>x.awake && x.mood==='live',8000,'wake bare');
    const logsBefore=((await snap()).logs); await sendText('待机吧'); d=await waitIdle(x=>!x.awake && x.loggingMessages.at(-1)?.role==='assistant' && x.loggingMessages.at(-1).text.includes('进入待机'),12000,'sleep standby'); check('sleep.standbyword',!d.awake && d.loggingMessages.at(-1).text==='好的，小蓝先进入待机啦～下次喊「小鱼」我就会醒来。' && d.mood==='idle',{reply:d.loggingMessages.at(-1).text});
    await sendText('小鱼'); await settle(x=>x.awake && x.mood==='live',8000,'wake again');
    await sendText('结束对话'); d=await waitIdle(x=>!x.awake && x.loggingMessages.at(-1)?.role==='assistant' && x.loggingMessages.at(-1).text.includes('交流结束'),12000,'sleep endchat'); check('sleep.end-conversation',!d.awake && d.loggingMessages.at(-1).text.includes('本次交流结束') && d.loggingMessages.at(-1).text.includes('小鱼'),{reply:d.loggingMessages.at(-1).text});
    await sendText('小鱼'); await settle(x=>x.awake && x.mood==='live',8000,'wake third');
    await sendText('小鱼，去休息吧'); d=await waitIdle(x=>!x.awake && x.loggingMessages.at(-1)?.role==='assistant',12000,'sleep prefixed rest'); check('sleep.prefixed.wakeword',!d.awake && d.loggingMessages.at(-1).text.includes('小蓝') && d.loggingMessages.at(-1).text!=='好嘞，我这就去办。' && !d.loggingMessages.at(-1).text.startsWith('收到主人'),{reply:d.loggingMessages.at(-1).text});

    // ⑤ 复杂请求仍交给 DSH；最终结果同时进入外置气泡并在关闭面板时可见。
    await sendText('小鱼'); await settle(x=>x.awake && x.mood==='live',8000,'wake fourth');
    await clickId('minBtn'); await page.waitForTimeout(250);
    await say('帮我查一下今天天气'); d=await waitFor(async()=>{const x=await snap();return !x.busy && !x.speaking && x.loggingMessages.at(-1)?.role==='assistant' && x.loggingMessages.at(-1).text.includes('今天适合出门散步')?x:null;},20000,'DSH final via bubble');
    await page.waitForTimeout(350); let bd=await dom(); check('dsh.invoked.forComplex',commandCalls.length===1 && commandCalls[0].text.includes('天气'),commandCalls); check('dsh.finalReply.inOrbBubble',d.orbBubbleShown && d.orbBubble.includes('今天适合出门散步') && bd.bubbleShow && bd.bubbleText===d.orbBubble && inViewport(bd.bubbleRect,bd.vw,bd.vh),{bubble:d.orbBubble,side:bd.bubbleSide,rect:bd.bubbleRect});
    await page.screenshot({path:path.join(outDir,'v081-04-DSH-reply-orb-bubble.png')});
    // ⑥ 极限小视口：上方/下方都放不下时自动改到左/右侧，仍紧邻图标、在视口内且不遮图标。
    await page.setViewportSize({ width: 1280, height: 210 }); await page.waitForTimeout(450);
    const moveOrb=(tx,ty)=>page.evaluate(async({tx,ty})=>{for(let i=0;i<7;i++){const p=window.__bigfishVoiceDebug().orbPos;const dx=tx-p.x,dy=ty-p.y;if(Math.abs(dx)<=1&&Math.abs(dy)<=1)return p;const s=document.getElementById('bigfish-voice-root').shadowRoot;const orb=s.getElementById('orb');const r=orb.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const ev=(type,cx,cy)=>orb.dispatchEvent(new PointerEvent(type,{pointerId:89,pointerType:'mouse',button:0,buttons:type==='pointerup'?0:1,clientX:cx,clientY:cy,bubbles:true,composed:true,cancelable:true}));ev('pointerdown',x,y);ev('pointermove',x+dx,y+dy);ev('pointerup',x+dx,y+dy);await new Promise(r=>setTimeout(r,90));}return window.__bigfishVoiceDebug().orbPos;},{tx,ty});
    let pos=await moveOrb(780,78); await page.waitForTimeout(260); let narrowL=await dom(); let narSnapL=await snap();
    check('bubble.side.left-when-vertical-no-space', narSnapL.orbBubbleShown && narrowL.bubbleSide==='left' && narrowL.bubbleRect.right < narrowL.orbRect.x && inViewport(narrowL.bubbleRect,1280,210) && narrowL.bubbleRect.x>=8 && narrowL.bubbleRect.y>=8,{pos,side:narrowL.bubbleSide,b:narrowL.bubbleRect,o:narrowL.orbRect});
    await page.screenshot({path:path.join(outDir,'v081-05-orb-bubble-left.png')});
    await page.setViewportSize({ width: 1280, height: 230 }); await page.waitForTimeout(180); // 留出足够左右空间，同时让上/下都放不下
    pos=await moveOrb(16,78); await page.waitForTimeout(260); let narrowR=await dom(); let narSnapR=await snap();
    check('bubble.side.right-when-vertical-no-space', narSnapR.orbBubbleShown && narrowR.bubbleSide==='right' && narrowR.bubbleRect.x > narrowR.orbRect.right && narrowR.bubbleRect.right<=1280-8 && narrowR.bubbleRect.y>=8,{pos,side:narrowR.bubbleSide,b:narrowR.bubbleRect,o:narrowR.orbRect,shown:narSnapR.orbBubbleShown});
    await page.screenshot({path:path.join(outDir,'v081-06-orb-bubble-right.png')});

    // ①-b v0.8.1：大量日常短语本地直答（同一真实 typed/语音分发入口），绝不建任务或调 DSH。
    const baseLocalCalls=commandCalls.length, baseQuickCalls=quickCalls.length, baseLogCount=(await snap()).loggingMessages.length;
    const dailyCases=[
      ['随便聊聊','chat',/想聊点什么|喜欢陪主人聊天|想聊什么都可以/],
      ['聊聊天吧','chat',/想聊点什么|喜欢陪主人聊天|想聊什么都可以/],
      ['你在干嘛','doing',/在陪主人呀|没忙什么呀|我在待命呀/],
      ['你现在在干嘛呀','doing',/在陪主人呀|没忙什么呀|我在待命呀/],
      ['你在忙吗','doing',/在陪主人呀|没忙什么呀|我在待命呀/],
      ['你在做什么呢','doing',/在陪主人呀|没忙什么呀|我在待命呀/],
      ['你吃饭了吗','food',/不用吃饭|不挑食/],
      ['你晚饭吃了吗','food',/不用吃饭|不挑食/],
      ['你饿不饿呀','food',/不用吃饭|不挑食/],
      ['你住在哪里','where',/住在主人的电脑屏幕里/],
      ['你来自哪里','where',/住在主人的电脑屏幕里/],
      ['你是真人吗','identity',/住在电脑里的贴心小助手/],
      ['你是不是机器人呀','identity',/住在电脑里的贴心小助手/],
      ['你多大了','age',/十八岁/],
      ['你是女孩子吗','gender',/蓝发鲸鱼小女仆/],
      ['你喜欢什么颜色','prefer',/蓝色|大海/],
      ['你有什么爱好','prefer',/蓝色|大海/],
      ['给我唱首歌','sing',/唱歌有点跑调/],
      ['讲个笑话','joke',/数学书|番茄酱|鱼鳞大衣|闹钟问手机/],
      ['讲个冷笑话吧','joke',/数学书|番茄酱|鱼鳞大衣|闹钟问手机/],
      ['抱抱我','comfort',/抱抱主人|摸摸头|大大的拥抱/],
      ['安慰安慰我','comfort',/抱抱主人|摸摸头|大大的拥抱/],
      ['今天上班好累','tired',/辛苦啦主人|快坐下来休息/],
      ['我有点累呀','tired',/辛苦啦主人|快坐下来休息/],
      ['累死了','tired',/辛苦啦主人|快坐下来休息/],
      ['我困了','sleepy',/睡一会儿|歇一会儿|打个盹/],
      ['我有点困了','sleepy',/睡一会儿|打个盹|歇一会儿/],
      ['我饿了','hungry',/快去吃点好吃的/],
      ['好无聊呀','bored',/随便聊聊|陪主人说说话/],
      ['我不开心','sad',/抱抱主人|别一个人憋着|我在呢主人/],
      ['我今天好开心','happy',/替主人开心|乐开花/],
      ['我通过了','happy',/替主人开心|乐开花/],
      ['今天真走运','yay',/被好运眷顾|值得这些小美好/],
      ['好幸福','yay',/被好运眷顾|值得这些小美好/],
      ['没关系','reassure',/不用放在心上/],
      ['真的吗','really',/真的呀|当然是真的/],
      ['我是不是很笨','selfdoubt',/才不是呢/],
      ['你开心吗','myfeel',/有主人惦记着/],
      ['现在几点','time',/^现在是\d+点\d{2}分呀～$/],
      ['今天几号','date',/^今天是\d+月\d+日呀～$/],
      ['今天星期几','weekday',/^今天是星期[日一二三四五六]呀～$/],
      ['然后呢','followup',/然后呢|后来怎么了|接着说/],
      ['我今天有点不舒服','unwell',/好好歇着|多喝点温水/],
      ['我睡不着','insomnia',/别着急|慢慢地?放松/],
      ['我失眠了','insomnia',/别着急|慢慢地?放松/],
      ['不客气','thanks',/能陪着主人我就很开心啦/],
      ['不用谢','thanks',/能陪着主人我就很开心啦/],
      ['我喜欢你','love',/我也最喜欢主人啦/],
      ['我买了一个新手机','listen',/我在认真听呢|原来是这样呀|我听着呢/],
      ['今天天气真好呀','listen',/我在认真听呢|原来是这样呀|我听着呢/],
      ['同事今天请我喝了奶茶','listen',/我在认真听呢|原来是这样呀|我听着呢/],
      ['刚才路上的小猫好可爱','listen',/我在认真听呢|原来是这样呀|我听着呢/]
    ];
    let dailyPass=0, dailyFail=[];
    for(const [txt,kind,re] of dailyCases){
      const before=(await snap()).loggingMessages.length;
      await sendText(txt);
      let r; try{ r=await waitIdle(x=>x.lastChatKind===kind && x.lastChatText===txt && x.loggingMessages.at(-1)?.role==='assistant',12000,'daily '+txt+' '+kind); }catch(e){ dailyFail.push([txt,kind,String(e.message||e).slice(0,160)]); await page.evaluate(()=>{try{window.__bigfishVoiceDebug&&null}catch(_){}}); continue; }
      const reply=r.loggingMessages.at(-1).text;
      const localSys=r.loggingMessages.slice(-3).some(m=>m.role==='system'&&m.text.includes('本地闲聊直连'));
      const noTask=commandCalls.length===baseLocalCalls && quickCalls.length===baseQuickCalls && !r.busy;
      if(kind===r.lastChatKind && re.test(reply) && localSys && noTask && r.orbBubble===reply) dailyPass++; else dailyFail.push([txt,kind,{gotKind:r.lastChatKind,reply,orb:r.orbBubble,re:re.test(reply),localSys,noTask,calls:commandCalls.length,quick:quickCalls.length,panel:r.panelOpen,managed:await page.evaluate(()=>document.getElementById('bigfish-voice-root').shadowRoot.querySelector('.wrap').className)}]);
    }
    check('v081.daily.local-replies',dailyFail.length===0,{passed:dailyPass,total:dailyCases.length,failed:dailyFail.slice(0,8)});
    check('v081.daily.no-DSH-no-quick',commandCalls.length===baseLocalCalls && quickCalls.length===baseQuickCalls,{commands:commandCalls.length,quick:quickCalls.length});
    // 明确应用动作仍走快速直连，不被闲聊吞掉。
    await sendText('帮我打开微信'); let qd=await waitIdle(x=>x.loggingMessages.at(-1)?.text==='好，已经帮你打开微信啦。',12000,'quick after daily');
    check('v081.route.quick-app-still-direct',quickCalls.length===baseQuickCalls+1 && quickCalls.at(-1).app==='wechat' && commandCalls.length===baseLocalCalls && qd.lastChatKind==='',{quickCalls:quickCalls.length,app:quickCalls.at(-1),commands:commandCalls.length});
    // 有明确做事动词：必须离开闲聊拦截，送进 DSH。
    await sendText('帮我查一下明天北京的天气'); let td=await waitIdle(x=>commandCalls.length===baseLocalCalls+1 && x.loggingMessages.at(-1)?.text==='大模型已经查好啦，今天适合出门散步。',18000,'task routed to DSH');
    const ttail=td.loggingMessages.slice(-5);
    check('v081.route.task-to-DSH',commandCalls.at(-1).text.includes('查一下明天北京的天气') && td.lastChatKind==='' && !ttail.some(m=>m.role==='system'&&m.text.includes('本地闲聊直连')),{sent:commandCalls.at(-1).text,kind:td.lastChatKind,tail:ttail.map(m=>m.role+':'+m.text.slice(0,35))});
    // 知识/实时问题没有“帮我”也属于任务，不乱用随口分享接话。
    await sendText('明天股市怎么样'); let kd=await waitIdle(x=>commandCalls.length===baseLocalCalls+2 && x.loggingMessages.at(-1)?.role==='assistant'&&x.loggingMessages.at(-1)?.text.includes('大模型已经查好啦'),18000,'knowledge question to DSH');
    check('v081.route.question-to-DSH',commandCalls.at(-1).text==='明天股市怎么样' && kd.lastChatKind==='',{sent:commandCalls.at(-1).text,kind:kd.lastChatKind});
    // 恢复原测试前提（一次真实任务后的 commandCalls 数量与初态一致）。
    check('v081.route.counts',commandCalls.length===baseLocalCalls+2 && quickCalls.length===baseQuickCalls+1,{commands:commandCalls.length,quick:quickCalls.length});

    check('no.pageErrors',errs.length===0,errs);
    console.log('SUMMARY',JSON.stringify({quickCalls:quickCalls.length,commandCalls:commandCalls.length,hearCalls:hearCalls.length,speakCalls:speakCalls.length,bubbleSide:bd.bubbleSide}));
  } finally { await ctx.close().catch(()=>{}); if(failed) process.exitCode=1; }
})().catch((e)=>{console.error('FAIL',e);process.exit(1);});
