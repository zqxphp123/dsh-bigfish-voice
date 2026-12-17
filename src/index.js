/**
 * 大肥鱼语音助手 · Host 半
 *
 * 暴露同源受认证的 /bigfish-voice HTTP 路由，作为网页端与 DSH 会话之间的桥：
 *   POST /bigfish-voice/command {text}   → 把一句话交给专属语音助理会话执行
 *   GET  /bigfish-voice/job?id=...       → 轮询任务状态（working / done / needs-input / error / cancelled）
 *   POST /bigfish-voice/cancel {jobId?}  → 取消正在执行的任务
 *   GET  /bigfish-voice/status           → 当前是否有任务
 *   GET  /bigfish-voice/ping             → 健康检查
 *
 * 只依赖宿主既有的 webServer 与 sessionController 服务。
 * 构建产物：node scripts/build.mjs 会把 src/index.js 输出为根目录 index.js。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWorkflowEngine, defaultLaunchApp, cleanWorkflowName } from './workflows.js';
import { createSpeakerVerifier } from './speaker.js';
import { createAppActions } from './app_actions.js';

export const name = 'bigfish-voice';
export const inject = ['webServer', 'sessionController', 'workspaceRegistry'];

const ROUTE_PREFIX = '/bigfish-voice';
const PKG = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
export const version = PKG.version || '0.0.0';
export const voiceSessionRevision = 'live-30s-v1';

// 固定指令快速直连：只打开白名单里的本机应用，不拼 shell、不经过大模型。
// 路径为 macOS 常见安装位置；也可把应用放在 ~/Applications 下（resolveQuickApp 会一并检查）。
export const QUICK_APPS = Object.freeze({
  qq: { label: 'QQ', paths: ['/Applications/QQ.app', '~/Applications/QQ.app'] },
  wechat: { label: '微信', paths: ['/Applications/WeChat.app', '~/Applications/WeChat.app'] },
  wecom: { label: '企业微信', paths: ['/Applications/企业微信.app', '~/Applications/WeCom.app'] },
  dingtalk: { label: '钉钉', paths: ['/Applications/DingTalk.app', '~/Applications/DingTalk.app'] },
  chrome: { label: 'Chrome', paths: ['/Applications/Google Chrome.app'] },
  safari: { label: 'Safari', paths: ['/Applications/Safari.app', '/System/Applications/Safari.app'] },
  wps: { label: 'WPS', paths: ['/Applications/wpsoffice.app', '/Applications/WPS Office.app'] },
  baidunetdisk: { label: '百度网盘', paths: ['/Applications/BaiduNetdisk_mac.app'] },
  neteasemusic: { label: '网易云音乐', paths: ['/Applications/NeteaseMusic.app'] },
  mail: { label: '邮件', paths: ['/System/Applications/Mail.app', '/Applications/Mail.app'] },
  notes: { label: '备忘录', paths: ['/System/Applications/Notes.app'] },
  calculator: { label: '计算器', paths: ['/System/Applications/Calculator.app'] },
  calendar: { label: '日历', paths: ['/System/Applications/Calendar.app'] },
  music: { label: '音乐', paths: ['/System/Applications/Music.app'] },
  photos: { label: '照片', paths: ['/System/Applications/Photos.app'] },
  preview: { label: '预览', paths: ['/System/Applications/Preview.app'] },
  quicktime: { label: 'QuickTime Player', paths: ['/System/Applications/QuickTime Player.app'] },
  terminal: { label: '终端', paths: ['/System/Applications/Utilities/Terminal.app'] },
  settings: { label: '系统设置', paths: ['/System/Applications/System Settings.app'] },
});

export function quickAppList(existsSync = fs.existsSync) {
  return Object.entries(QUICK_APPS).map(([id, a]) => {
    const paths = Array.isArray(a.paths) ? a.paths : [a.paths];
    const found = paths.map((p) => p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p).find((p) => { try { return existsSync(p); } catch { return false; } });
    return { id, label: a.label, installed: !!found };
  });
}

export function resolveQuickApp(id, options = {}) {
  const key = String(id || '').trim().toLowerCase();
  const def = Object.prototype.hasOwnProperty.call(QUICK_APPS, key) ? QUICK_APPS[key] : null;
  if (!def) return { ok: false, code: 'unknown-app', message: '这个应用不在快速打开列表里' };
  if ((options.platform || process.platform) !== 'darwin') return { ok: false, code: 'unsupported', message: '快速打开目前只支持 macOS' };
  const existsSync = options.existsSync || fs.existsSync;
  const paths = (Array.isArray(def.paths) ? def.paths : [def.paths]).map((p) => p.startsWith('~/') ? path.join(options.home || os.homedir(), p.slice(2)) : p);
  const found = paths.find((p) => { try { return existsSync(p); } catch { return false; } });
  if (!found) return { ok: false, code: 'not-installed', message: `这台电脑上没有找到 ${def.label}` };
  return { ok: true, id: key, label: def.label, path: found };
}

export function launchQuickApp(id, options = {}) {
  const resolved = resolveQuickApp(id, options);
  if (!resolved.ok) return Promise.resolve(resolved);
  const spawnFn = options.spawnFn || spawn;
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (done) return; done = true; resolve(r); };
    let child;
    try {
      // 参数数组直传 open，不经过 shell；id 只能命中白名单键。
      child = spawnFn('/usr/bin/open', ['-a', resolved.path], { detached: true, stdio: 'ignore' });
    } catch (e) {
      return finish({ ok: false, code: 'launch-failed', message: `启动 ${resolved.label} 失败：${String(e && e.message || e)}` });
    }
    if (!child || typeof child.once !== 'function') return finish({ ok: true, id: resolved.id, label: resolved.label, launched: true });
    child.once('error', (e) => finish({ ok: false, code: 'launch-failed', message: `启动 ${resolved.label} 失败：${String(e && e.message || e)}` }));
    child.once('exit', (code, signal) => {
      if (code === 0) finish({ ok: true, id: resolved.id, label: resolved.label, launched: true });
      else finish({ ok: false, code: 'launch-failed', message: `启动 ${resolved.label} 失败（${signal || ('exit ' + code)}）` });
    });
    try { child.unref(); } catch { /* ignore */ }
  });
}
const DEFAULTS = {
  // 语音指令默认在用户主目录执行；可用插件配置 cwd 或环境变量 BIGFISH_VOICE_CWD 指定到某个项目目录
  cwd: process.env.BIGFISH_VOICE_CWD || os.homedir(),
  // 会话 ID 与运行日志保存在用户目录下，不写进插件包或项目目录
  stateDir: process.env.BIGFISH_VOICE_STATE_DIR || path.join(os.homedir(), '.dsh', 'bigfish-voice'),
  sessionTitle: '大肥鱼语音助手',
  maxTaskMs: 600000,
  waitSliceMs: 20000,
  maxReplyWait: 20000,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...(config || {}) };
  if (cfg.cwd) cfg.cwd = path.resolve(String(cfg.cwd).replace(/^~(?=$|[\\/])/, os.homedir()));
  if (cfg.stateDir) cfg.stateDir = path.resolve(String(cfg.stateDir).replace(/^~(?=$|[\\/])/, os.homedir()));
  let disposed = false;

  const logFile = path.join(cfg.stateDir, 'host.log');
  const sessionFile = path.join(cfg.stateDir, 'session.json');
  const HERE = path.dirname(fileURLToPath(import.meta.url));
  const voiceWorker = fs.existsSync(path.join(HERE, 'src', 'voice_worker.py'))
    ? path.join(HERE, 'src', 'voice_worker.py') : path.join(HERE, 'voice_worker.py');
  const voiceDir = path.join(cfg.stateDir, 'voices');
  const voiceIndexFile = path.join(voiceDir, 'voices.json');
  const prefsFile = path.join(cfg.stateDir, 'preferences.json');
  const workspaceDir = path.join(cfg.stateDir, 'workspace');
  // 本机推理环境可放在 stateDir 下的 venv / models，也可用环境变量或配置覆盖。
  const pythonPath = path.resolve(String(config.pythonPath || process.env.BIGFISH_VOICE_PYTHON || path.join(cfg.stateDir, 'venv', 'bin', 'python')).replace(/^~(?=$|[\\/])/, os.homedir()));
  const voiceModel = path.resolve(String(config.modelPath || process.env.BIGFISH_VOICE_MODEL || path.join(cfg.stateDir, 'models', 'MOSS-TTS-Nano-100M')).replace(/^~(?=$|[\\/])/, os.homedir()));
  let synthBusy = false;
  try { fs.mkdirSync(cfg.stateDir, { recursive: true }); } catch { /* ignore */ }

  function log(...parts) {
    const line = `[${new Date().toISOString()}] ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2 * 1024 * 1024) fs.truncateSync(logFile, 0);
      fs.appendFileSync(logFile, line);
    } catch { /* ignore */ }
  }

  // 固定工作流（程序记忆）：步骤保存在 stateDir/workflows/*.md；固定指令直接执行，不创建 DSH 任务、不调用大模型。
  const workflowEngine = createWorkflowEngine({
    stateDir: cfg.stateDir,
    cwd: cfg.cwd,
    logger: (...parts) => log('workflow', ...parts),
    launchApp: (app, ctx) => {
      const key = String(app || '').trim().toLowerCase();
      if (Object.prototype.hasOwnProperty.call(QUICK_APPS, key)) return launchQuickApp(key);
      return defaultLaunchApp(app, { ...ctx, platform: process.platform });
    },
  });
  // 声纹只保存在本机 stateDir/voiceprint；识别/唤起前都必须先通过主人声纹校验。
  const speakerVerifier = createSpeakerVerifier({ stateDir: cfg.stateDir, pythonPath, log: (...parts) => log('speaker', ...parts) });
  // 应用级程序记忆：网易云搜索缓存 + 本机直连播放/传输控制（不创建 DSH 任务、不调用大模型）。
  const appActions = createAppActions({ stateDir: cfg.stateDir, pythonPath, log: (...parts) => log('app', ...parts) });

  const sc = ctx.sessionController;
  const jobs = new Map();
  const state = { sessionId: null, currentJobId: null, workspaceTitle: String(config.workspaceTitle || '大肥鱼').trim().slice(0, 24) || '大肥鱼', workspace: null };
  try { const saved = JSON.parse(fs.readFileSync(prefsFile, 'utf8')); if (saved && typeof saved.workspaceTitle === 'string' && saved.workspaceTitle.trim()) state.workspaceTitle = saved.workspaceTitle.trim().slice(0, 24); } catch { /* 首次使用，默认大肥鱼 */ }

  function loadSessionId() {
    if (state.sessionId) return state.sessionId;
    try {
      const raw = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      if (raw && typeof raw.sessionId === 'string' && raw.sessionId) state.sessionId = raw.sessionId;
    } catch { /* none */ }
    return state.sessionId;
  }
  function saveSessionId(sessionId) {
    state.sessionId = sessionId;
    try { fs.writeFileSync(sessionFile, JSON.stringify({ sessionId, updatedAt: new Date().toISOString() }, null, 2)); } catch (e) { log('save session failed', String(e)); }
  }
  function forgetSessionId() {
    state.sessionId = null;
    try { fs.rmSync(sessionFile, { force: true }); } catch { /* ignore */ }
  }

  function savePrefs() {
    try { fs.mkdirSync(cfg.stateDir, { recursive: true }); fs.writeFileSync(prefsFile, JSON.stringify({ workspaceTitle: state.workspaceTitle, updatedAt: new Date().toISOString() }, null, 2)); } catch (e) { log('save prefs failed', String(e && e.message || e)); }
  }
  async function ensureWorkspace() {
    const registry = ctx.workspaceRegistry;
    if (!registry || typeof registry.create !== 'function') throw new Error('DSH 工作区服务不可用');
    state.workspace = null;
    fs.mkdirSync(workspaceDir, { recursive: true });
    let ws = typeof registry.resolveByPath === 'function' ? await registry.resolveByPath(workspaceDir) : registry.list().find((w) => w.path === workspaceDir);
    if (!ws) ws = await registry.create(workspaceDir, state.workspaceTitle); else if (ws.title !== state.workspaceTitle && registry.list().every((w) => w.id === ws.id || w.title !== state.workspaceTitle)) { try { await ws.setTitle(state.workspaceTitle); } catch (e) { log('workspace rename skipped', String(e && e.message || e)); } }
    state.workspace = ws;
    log('workspace ready', ws.id || '', ws.title || state.workspaceTitle, workspaceDir);
    return ws;
  }
  async function createSession(signal) {
    let created;
    try {
      const ws = await ensureWorkspace();
      created = await sc.create({ workspaceId: ws.id });
    } catch (e) {
      log('workspace session fallback -> cwd', String(e && e.message || e));
      created = await sc.create({ cwd: cfg.cwd });
    }
    const sid = created && created.sessionId;
    if (!sid) throw new Error('DSH 创建会话没有返回 sessionId');
    saveSessionId(sid);
    log('created session', sid, 'workspace=', state.workspace && state.workspace.id || '', 'preset=', created.agentPreset || '');
    try { await sc.rename({ sessionId: sid, title: (state.workspace && state.workspace.title || state.workspaceTitle) + ' · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) }); } catch (e) { log('rename skipped', String(e && e.message || e)); }
    return sid;
  }

  async function updateWorkspaceTitle(raw) {
    const title = String(raw == null ? '' : raw).replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!title) { const e = new Error('工作区名字不能为空'); e.status = 400; throw e; }
    const old = state.workspaceTitle; state.workspaceTitle = title;
    try {
      let ws = state.workspace;
      if (!ws) { fs.mkdirSync(workspaceDir, { recursive: true }); const reg = ctx.workspaceRegistry; ws = typeof reg.resolveByPath === 'function' ? await reg.resolveByPath(workspaceDir) : reg.list().find((w) => w.path === workspaceDir); if (!ws) ws = await reg.create(workspaceDir, title); else if (ws.title !== title) await ws.setTitle(title); state.workspace = ws; }
      else if (ws.title !== title) await ws.setTitle(title);
      savePrefs();
      return { ok: true, workspaceTitle: state.workspaceTitle, workspaceId: ws && ws.id || null, workspacePath: workspaceDir };
    } catch (e) { state.workspaceTitle = old; throw Object.assign(new Error('保存工作区名字失败：' + String(e && e.message || e)), { status: 409 }); }
  }

  function snapshot(job) {
    return {
      id: job.id, text: job.text, status: job.status, reply: job.reply || '', error: job.error || '',
      pendingInput: job.pendingInput || [], sessionId: job.sessionId || state.sessionId || null,
      createdAt: job.createdAt, updatedAt: job.updatedAt, startedAt: job.startedAt || null, finishedAt: job.finishedAt || null,
      turns: job.turns || 0,
    };
  }

  function extractAssistantTexts(records) {
    const out = [];
    for (const rec of records || []) {
      if (!rec || rec.type !== 'event' || !rec.event) continue;
      const ev = rec.event;
      if (ev.type !== 'assistant/message') continue;
      const content = ev.data && ev.data.message && ev.data.message.content;
      if (!Array.isArray(content)) continue;
      let text = '';
      for (const block of content) {
        if (block && block.type === 'text' && typeof block.text === 'string') text += block.text;
      }
      text = text.trim();
      if (text) out.push({ seq: ev.seq, text });
    }
    // records are newest-first; return in chronological order
    return out.reverse();
  }

  async function runJob(job) {
    const sig = job.abort.signal;
    let baseline = -1;
    let sid = job.freshSession ? null : loadSessionId();
    try {
      let createdFresh = false;
      if (!sid) { sid = await createSession(sig); createdFresh = true; }
      job.sessionId = sid;
      try {
        const st = await sc.state({ sessionId: sid }, sig);
        baseline = typeof st.cursor === 'number' ? st.cursor : -1;
      } catch (e) {
        if (!createdFresh) {
          log('saved session unusable, recreating', String(e && e.message || e));
          forgetSessionId();
          sid = await createSession(sig); job.sessionId = sid; baseline = -1;
        } else throw e;
      }
      log('job', job.id, 'prompt ->', sid, 'baseline=', baseline, 'text=', JSON.stringify(job.text));
      let prompted = false;
      for (let attempt = 0; attempt < 2 && !prompted; attempt++) {
        try {
          await sc.prompt({ requestId: job.id + ':' + attempt, sessionId: sid, mode: 'queue', content: [{ type: 'text', text: job.text }] }, sig);
          prompted = true;
        } catch (e) {
          if (attempt === 0) {
            log('prompt failed, recreating session', String(e && e.message || e));
            forgetSessionId();
            sid = await createSession(sig); job.sessionId = sid; baseline = -1;
          } else throw e;
        }
      }
      job.startedAt = Date.now();
      job.updatedAt = job.startedAt;
      let after = baseline;
      let idleNoChange = 0;
      let collected = [];
      while (!sig.aborted && !disposed) {
        const elapsed = Date.now() - job.startedAt;
        if (elapsed > cfg.maxTaskMs) {
          job.status = 'error'; job.error = '任务执行超时，已取消'; job.finishedAt = Date.now(); job.updatedAt = job.finishedAt;
          try { sc.cancel({ sessionId: sid }); } catch { /* ignore */ }
          log('job timeout', job.id);
          return;
        }
        let r;
        try {
          r = await sc.wait({ sessionId: sid, timeoutMs: cfg.waitSliceMs, afterSeq: after, maxMessages: 50 }, sig);
        } catch (e) {
          if (sig.aborted) return;
          const msg = String(e && e.message || e);
          if (/wait-timeout|No Session state/i.test(msg) && idleNoChange < 15) { idleNoChange++; await sleep(400); continue; }
          throw e;
        }
        const st = r.state || {};
        job.updatedAt = Date.now();
        if (r.reason === 'input-required') {
          const pend = Array.isArray(st.pendingInput) ? st.pendingInput.slice() : ['other'];
          job.status = 'needs-input'; job.pendingInput = pend;
          log('job', job.id, 'needs-input', pend.join(','));
          const letters = collected.map((x) => x.text).join('\n');
          if (letters) job.partialReply = letters;
          await sleep(1200);
          continue;
        }
        const cursor = typeof st.cursor === 'number' ? st.cursor : after;
        if (r.reason === 'idle') {
          const fresh = r.output && Array.isArray(r.output.records) ? r.output.records : [];
          if (cursor <= baseline && fresh.length === 0) {
            idleNoChange++;
            if (idleNoChange < 25) { await sleep(300); continue; }
            if (!createdFresh && idleNoChange >= 25) {
              // session may have been deleted while saved: recreate once
              if (!job.retriedFresh) {
                log('session looks dead (idle, no events), recreating');
                job.retriedFresh = true; forgetSessionId(); sid = await createSession(sig); job.sessionId = sid; baseline = -1; after = -1; idleNoChange = 0;
                try { await sc.prompt({ requestId: job.id + ':retry', sessionId: sid, mode: 'queue', content: [{ type: 'text', text: job.text }] }, sig); } catch (e) { throw e; }
                job.startedAt = Date.now();
                continue;
              }
            }
            job.status = 'error'; job.error = 'DSH 没有响应这条指令'; job.finishedAt = Date.now(); log('job no response', job.id); return;
          }
          const texts = extractAssistantTexts(fresh);
          for (const t of texts) if (!collected.some((c) => c.seq === t.seq)) collected.push(t);
          collected.sort((a, b) => a.seq - b.seq);
          job.turns = collected.length;
          if (collected.length === 0) {
            job.status = 'done'; job.reply = '任务已经执行完了，不过这次没有文字回复，具体可以看一下 DSH 里的会话记录。';
          } else {
            job.status = 'done'; job.reply = collected.map((x) => x.text).join('\n\n');
          }
          job.pendingInput = [];
          job.finishedAt = Date.now(); job.updatedAt = job.finishedAt;
          log('job done', job.id, 'msgs=', collected.length, 'chars=', job.reply.length, 'elapsedMs=', job.finishedAt - job.startedAt);
          return;
        }
        if (r.reason === 'timeout') {
          // still running: capture progress text quietly for partial logging only
          const fresh = r.output && Array.isArray(r.output.records) ? r.output.records : [];
          const texts = extractAssistantTexts(fresh);
          for (const t of texts) if (!collected.some((c) => c.seq === t.seq)) collected.push(t);
          if (cursor > after) after = cursor;
          if (job.status === 'needs-input') job.status = 'working';
        }
      }
    } catch (e) {
      if (sig.aborted || job.status === 'cancelled' || disposed) return;
      job.status = 'error'; job.error = String(e && e.message || e); job.finishedAt = Date.now(); job.updatedAt = job.finishedAt;
      log('job error', job.id, job.error);
    }
  }

  function startJob(text, options = {}) {
    if (state.currentJobId) {
      const cur = jobs.get(state.currentJobId);
      if (cur && (cur.status === 'working' || cur.status === 'needs-input')) return { busy: true, job: cur };
    }
    const job = { id: randomUUID(), text, freshSession: options.freshSession === true, status: 'working', reply: '', error: '', pendingInput: [], createdAt: Date.now(), updatedAt: Date.now(), abort: new AbortController() };
    jobs.set(job.id, job);
    while (jobs.size > 40) { const first = jobs.keys().next().value; if (first === state.currentJobId) break; jobs.delete(first); }
    state.currentJobId = job.id;
    log('new job', job.id, job.freshSession ? 'fresh-session' : 'continue-session', JSON.stringify(text));
    runJob(job).catch((e) => log('unhandled runJob', String(e && e.stack || e)));
    return { busy: false, job };
  }

  function cancelJob(jobId) {
    const id = jobId || state.currentJobId;
    const job = id ? jobs.get(id) : null;
    if (!job) return { ok: false, message: '没有找到正在进行的任务' };
    if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') return { ok: true, job: snapshot(job) };
    job.status = 'cancelled'; job.finishedAt = Date.now(); job.updatedAt = job.finishedAt;
    try { job.abort.abort(); } catch { /* ignore */ }
    try {
      if (job.sessionId) {
        const p = sc.cancel({ sessionId: job.sessionId });
        if (p && typeof p.catch === 'function') p.catch((e) => log('cancel error', String(e && e.message || e)));
      }
    } catch (e) { log('cancel error', String(e && e.message || e)); }
    log('job cancelled', job.id);
    return { ok: true, job: snapshot(job) };
  }

  function sendJson(res, status, obj) {
    try {
      const body = JSON.stringify(obj);
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(body);
    } catch { /* ignore */ }
  }
  function readJson(req, maxBytes = 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) { reject(new Error('请求体过大')); try { req.destroy(); } catch { /* ignore */ } return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('请求体不是合法 JSON')); }
      });
      req.on('error', reject);
    });
  }

  // ── 本机自定义音色（录音只保存在本机 stateDir，不离开这台电脑）──────────────
  function readVoiceIndex() {
    try {
      const raw = JSON.parse(fs.readFileSync(voiceIndexFile, 'utf8'));
      return { active: typeof raw.active === 'string' ? raw.active : 'default', recordings: Array.isArray(raw.recordings) ? raw.recordings : [] };
    } catch { return { active: 'default', recordings: [] }; }
  }
  function writeVoiceIndex(idx) {
    fs.mkdirSync(voiceDir, { recursive: true });
    const tmp = voiceIndexFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(idx, null, 2));
    fs.renameSync(tmp, voiceIndexFile);
  }
  function voiceInfo() {
    const idx = readVoiceIndex();
    idx.recordings = idx.recordings.filter((r) => r && typeof r.id === 'string' && fs.existsSync(path.join(voiceDir, r.id + '.wav')));
    if (idx.active !== 'default' && !idx.recordings.some((r) => r.id === idx.active)) idx.active = 'default';
    return {
      ok: true, active: idx.active, recordings: idx.recordings,
      ready: { python: fs.existsSync(pythonPath), model: fs.existsSync(path.join(voiceModel, 'model.safetensors')), worker: fs.existsSync(voiceWorker) },
      limits: { minSeconds: 2, maxSeconds: 20, recommendSeconds: [4, 10], maxRecordingBytes: 8 * 1024 * 1024 },
    };
  }
  function wavInfo(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
    let off = 12, rate = 0, channels = 0, bits = 0, dataBytes = 0;
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4); const size = buf.readUInt32LE(off + 4);
      if (id === 'fmt ') { channels = buf.readUInt16LE(off + 10); rate = buf.readUInt32LE(off + 12); bits = buf.readUInt16LE(off + 22); }
      if (id === 'data') { dataBytes = Math.min(size, buf.length - off - 8); break; }
      off += 8 + size + (size % 2);
    }
    if (!rate || !channels || !bits) return null;
    const seconds = dataBytes / (rate * channels * (bits / 8));
    return { rate, channels, bits, seconds };
  }
  function runSynth(text, voiceId) {
    return new Promise((resolve, reject) => {
      const idx = readVoiceIndex();
      const id = voiceId || idx.active || 'default';
      if (id === 'default') return reject(Object.assign(new Error('未选择自定义音色'), { code: 'default-voice' }));
      const rec = idx.recordings.find((r) => r.id === id);
      const ref = rec ? path.join(voiceDir, rec.id + '.wav') : '';
      if (!rec || !fs.existsSync(ref)) return reject(Object.assign(new Error('自定义音色不存在，请重新录入'), { code: 'not-found' }));
      const info = voiceInfo();
      if (!info.ready.python || !info.ready.model || !info.ready.worker) {
        return reject(Object.assign(new Error('本机克隆引擎还没装好（需要 Python 运行环境与 MOSS-TTS-Nano 模型）'), { code: 'not-ready' }));
      }
      const tmpDir = path.join(cfg.stateDir, 'voice-clips');
      fs.mkdirSync(tmpDir, { recursive: true });
      const out = path.join(tmpDir, randomUUID() + '.wav');
      const child = spawn(pythonPath, [voiceWorker], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', PYTHONIOENCODING: 'utf-8' } });
      let stdout = '', stderr = '', settled = false, timer = null;
      const finish = (fn, val) => { if (settled) return; settled = true; if (timer) clearTimeout(timer); fn(val); };
      timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } finish(reject, Object.assign(new Error('本地音色合成超时'), { code: 'timeout' })); }, 180000);
      child.stdout.on('data', (c) => { if (stdout.length < 65536) stdout += c.toString('utf8'); });
      child.stderr.on('data', (c) => { if (stderr.length < 131072) stderr += c.toString('utf8'); });
      child.on('error', (e) => finish(reject, Object.assign(new Error('无法启动本机克隆引擎：' + e.message), { code: 'spawn' })));
      child.on('close', (code) => {
        if (settled) return;
        try {
          if (code !== 0 || !fs.existsSync(out)) {
            const detail = (stderr.trim().split('\n').slice(-1)[0] || stdout.trim().slice(-200) || ('exit ' + code)).slice(0, 300);
            log('voice synth failed', detail);
            return finish(reject, Object.assign(new Error('本地音色合成失败：' + detail), { code: 'synth' }));
          }
          const wav = fs.readFileSync(out); try { fs.rmSync(out, { force: true }); } catch { /* ignore */ }
          const wi = wavInfo(wav);
          if (!wi || wav.length < 2000) return finish(reject, Object.assign(new Error('合成结果为空'), { code: 'empty' }));
          let metrics = {}; try { metrics = JSON.parse(stdout.trim().split('\n').slice(-1)[0]); } catch { /* ignore */ }
          log('voice synth ok', id, Math.round(wi.seconds * 100) / 100 + 's', JSON.stringify(metrics));
          finish(resolve, { ok: true, audioBase64: wav.toString('base64'), mime: 'audio/wav', seconds: Math.round(wi.seconds * 100) / 100, voiceId: id, engine: 'MOSS-TTS-Nano-100M · MLX 本机' });
        } catch (e) { finish(reject, e); }
      });
      child.stdin.end(JSON.stringify({ model: voiceModel, ref, text, out, maxTokens: 1024 }));
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    let sub = url.pathname;
    if (sub.startsWith(ROUTE_PREFIX)) sub = sub.slice(ROUTE_PREFIX.length) || '/';
    const method = req.method || 'GET';
    try {
      if (method === 'GET' && sub === '/workflows') {
        return sendJson(res, 200, { ok: true, dir: workflowEngine.dir, workflows: workflowEngine.list() });
      }
      if (method === 'GET' && sub === '/workflows/get') {
        const wf = workflowEngine.get(url.searchParams.get('name') || '');
        return wf ? sendJson(res, 200, { ok: true, workflow: wf }) : sendJson(res, 404, { ok: false, code: 'workflow-not-found', message: '固定工作流不存在' });
      }
      if (method === 'POST' && sub === '/workflows/save') {
        const body = await readJson(req, 128 * 1024);
        try {
          const saved = workflowEngine.save(body || {});
          log('workflow saved', saved.name, saved.source, 'steps=' + saved.steps.length);
          return sendJson(res, 200, { ok: true, workflow: saved });
        } catch (e) {
          return sendJson(res, 400, { ok: false, code: e.code || 'bad-workflow', message: String(e && e.message || e) });
        }
      }
      if (method === 'POST' && sub === '/workflows/run') {
        const body = await readJson(req, 64 * 1024).catch(() => ({}));
        const name = cleanWorkflowName(body && body.name);
        if (!name) return sendJson(res, 400, { ok: false, code: 'bad-name', message: '请告诉我要复跑哪个固定工作流' });
        const t0 = Date.now();
        const r = await workflowEngine.run(name, { cwd: cfg.cwd, env: {} });
        log('workflow run', name, r.ok ? 'ok' : (r.code || 'failed'), Math.round(Date.now() - t0) + 'ms');
        const status = r.code === 'workflow-not-found' ? 404 : r.code === 'workflow-busy' ? 409 : 200;
        return sendJson(res, status, { ...r, wallMs: Math.max(0, Date.now() - t0) });
      }
      if (method === 'POST' && sub === '/workflows/delete') {
        const body = await readJson(req, 16 * 1024).catch(() => ({}));
        const name = cleanWorkflowName(body && body.name);
        if (!name) return sendJson(res, 400, { ok: false, message: '缺少工作流名称' });
        const removed = workflowEngine.remove(name);
        return sendJson(res, removed ? 200 : 404, { ok: removed, removed, message: removed ? `已删除固定工作流「${name}」` : '固定工作流不存在' });
      }
      if (method === 'GET' && sub === '/quick/apps') {
        return sendJson(res, 200, { ok: true, apps: quickAppList() });
      }
      if (method === 'POST' && sub === '/quick/open-app') {
        const body = await readJson(req, 64 * 1024).catch(() => ({}));
        // 不在白名单里的“打开某个已安装应用”：首次发现 → 自动写成 Markdown 固定流程 → 立即执行；以后直接复跑，不再扫描。
        if (body && body.query && !Object.prototype.hasOwnProperty.call(QUICK_APPS, String(body.app || '').trim().toLowerCase())) {
          const learned = await workflowEngine.learnAndOpenApp(body.query, { cwd: cfg.cwd, rawText: String(body.rawText || '') });
          if (learned.ok) {
            log('quick learned app', learned.workflowName, learned.learnedNow ? 'first-learn' : 'cached', (learned.wallMs || 0) + 'ms');
            return sendJson(res, 200, learned);
          }
          if (learned.code === 'app-not-found' || learned.code === 'app-ambiguous' || learned.code === 'bad-query') {
            // 本机没找到或重名不敢猜：交回完整助手处理，免得卡死或开错软件。
            return sendJson(res, 404, { ...learned, code: 'unknown-app', detailCode: learned.code, fallback: true });
          }
          return sendJson(res, learned.code === 'workflow-busy' ? 409 : 502, learned);
        }
        const r = await launchQuickApp(body && body.app);
        if (r.ok) { log('quick open app', r.id); return sendJson(res, 200, r); }
        const status = r.code === 'unknown-app' || r.code === 'not-installed' ? 404 : r.code === 'unsupported' ? 400 : 502;
        return sendJson(res, status, r);
      }
      if (method === 'GET' && sub === '/desktop/info') return sendJson(res, 200, await desktopInfoForClient());
      if (method === 'POST' && sub === '/desktop/stop') { stopDesktopHelper(); return sendJson(res, 200, { ok: true, stopped: true }); }
      if (method === 'GET' && sub === '/ping') {
        const cur = state.currentJobId ? jobs.get(state.currentJobId) : null;
        return sendJson(res, 200, { ok: true, name, version, busy: !!(cur && (cur.status === 'working' || cur.status === 'needs-input')), sessionTitle: cfg.sessionTitle });
      }
      if (method === 'GET' && sub === '/status') {
        const job = state.currentJobId ? jobs.get(state.currentJobId) : null;
        return sendJson(res, 200, { ok: true, name, version, busy: !!(job && (job.status === 'working' || job.status === 'needs-input')), sessionId: state.sessionId, job: job ? snapshot(job) : null });
      }
      if (method === 'GET' && sub === '/job') {
        const id = url.searchParams.get('id');
        const job = id ? jobs.get(id) : (state.currentJobId ? jobs.get(state.currentJobId) : null);
        if (!job) return sendJson(res, 404, { ok: false, message: '任务不存在（可能插件已重载）' });
        return sendJson(res, 200, { ok: true, job: snapshot(job) });
      }
      if (method === 'POST' && sub === '/command') {
        const body = await readJson(req);
        const text = String(body && body.text || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, message: '指令为空' });
        if (text.length > 4000) return sendJson(res, 400, { ok: false, message: '指令太长了' });
        // 普通 DSH 会话只在客户端显式声明 freshSession=true（重新开启语音唤醒后的首个任务）时新建；其余指令续用当前会话。
        const r = startJob(text, { freshSession: !!(body && body.freshSession === true) });
        if (r.busy) return sendJson(res, 409, { ok: false, code: 'busy', message: '我还在处理上一条指令，稍等一下哦', job: snapshot(r.job) });
        return sendJson(res, 200, { ok: true, jobId: r.job.id, job: snapshot(r.job) });
      }
      if (method === 'POST' && sub === '/cancel') {
        const body = await readJson(req).catch(() => ({}));
        return sendJson(res, 200, cancelJob(body && body.jobId));
      }
      if (method === 'GET' && sub === '/voiceprint/status') return sendJson(res, 200, speakerVerifier.status());
      if (method === 'POST' && sub === '/voiceprint/enabled') {
        const body = await readJson(req).catch(() => ({}));
        if (!body || typeof body.enabled !== 'boolean') return sendJson(res, 400, { ok: false, message: 'enabled 必须是布尔值' });
        return sendJson(res, 200, speakerVerifier.setEnabled(body.enabled));
      }
      if (method === 'POST' && sub === '/voiceprint/enroll') {
        const body = await readJson(req, 12 * 1024 * 1024).catch(() => ({}));
        const r = await speakerVerifier.enroll(String(body && body.audio || ''));
        return sendJson(res, r.ok ? 200 : 400, r);
      }
      if (method === 'POST' && sub === '/voiceprint/verify') {
        const body = await readJson(req, 12 * 1024 * 1024).catch(() => ({}));
        const r = await speakerVerifier.verify(String(body && body.audio || ''));
        return sendJson(res, r.ok ? 200 : 400, r);
      }
      if (method === 'POST' && sub === '/voiceprint/reset') {
        speakerVerifier.reset();
        return sendJson(res, 200, { ok: true, enrolled: false });
      }
      if (method === 'POST' && sub === '/quick/app-action') {
        const body = await readJson(req, 16 * 1024).catch(() => ({}));
        const r = await appActions.handle(String(body && body.text || ''));
        return sendJson(res, 200, r);
      }
      if (method === 'GET' && sub === '/settings') {
        let workspaceId = state.workspace && state.workspace.id || null;
        try { if (ctx.workspaceRegistry && typeof ctx.workspaceRegistry.list === 'function' && fs.existsSync(workspaceDir)) { const found = typeof ctx.workspaceRegistry.resolveByPath === 'function' ? await ctx.workspaceRegistry.resolveByPath(workspaceDir) : ctx.workspaceRegistry.list().find((w) => w.path === workspaceDir); workspaceId = found && found.id || null; if (found && typeof found.title === 'string') state.workspaceTitle = found.title; } } catch { /* ignore */ }
        return sendJson(res, 200, { ok: true, workspaceTitle: state.workspaceTitle, workspaceId, workspacePath: workspaceDir });
      }
      if (method === 'POST' && sub === '/settings') {
        const body = await readJson(req);
        try { return sendJson(res, 200, await updateWorkspaceTitle(body && body.workspaceTitle)); }
        catch (e) { return sendJson(res, e.status || 500, { ok: false, message: String(e && e.message || e) }); }
      }
      if (method === 'GET' && sub === '/workspaces') {
        try { const list = ctx.workspaceRegistry && typeof ctx.workspaceRegistry.list === 'function' ? ctx.workspaceRegistry.list().map((w) => ({ id: w.id, title: w.title, path: w.path, sessionIds: [...(w.sessionIds || [])] })) : []; return sendJson(res, 200, { ok: true, current: state.workspaceTitle, workspaces: list }); } catch (e) { return sendJson(res, 500, { ok: false, message: String(e && e.message || e) }); }
      }
      if (method === 'GET' && sub === '/voice') return sendJson(res, 200, voiceInfo());
      if (method === 'GET' && sub === '/voice/audio') {
        const id = String(url.searchParams.get('id') || '');
        if (!/^[a-zA-Z0-9-]{4,64}$/.test(id)) return sendJson(res, 400, { ok: false, message: 'bad id' });
        const file = path.join(voiceDir, id + '.wav');
        if (!fs.existsSync(file)) return sendJson(res, 404, { ok: false, message: '音色不存在' });
        const buf = fs.readFileSync(file); res.statusCode = 200; res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Content-Length', String(buf.length)); res.setHeader('Cache-Control', 'no-store'); res.end(buf); return;
      }
      if (method === 'POST' && sub === '/voice/recording') {
        const body = await readJson(req, 12 * 1024 * 1024);
        const idx = readVoiceIndex();
        if (idx.recordings.length >= 12) return sendJson(res, 400, { ok: false, message: '最多保存 12 个自定义音色，先删掉不用的吧' });
        const name = String(body && body.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24) || '我的音色';
        const raw = String(body && body.audio || ''); const m = raw.match(/^data:audio\/wav;base64,([A-Za-z0-9+/=]+)$/);
        if (!m) return sendJson(res, 400, { ok: false, message: '录音格式不正确，需要 WAV' });
        let wav; try { wav = Buffer.from(m[1], 'base64'); } catch { wav = null; }
        const wi = wavInfo(wav);
        if (!wi || wav.length > 8 * 1024 * 1024) return sendJson(res, 400, { ok: false, message: '录音不是合法的 WAV 或文件太大' });
        if (wi.seconds < 2 || wi.seconds > 20.5) return sendJson(res, 400, { ok: false, message: '录音时长需要在 2–20 秒之间' });
        const id = 'v' + randomUUID().replace(/-/g, '').slice(0, 12);
        fs.mkdirSync(voiceDir, { recursive: true });
        fs.writeFileSync(path.join(voiceDir, id + '.wav'), wav);
        const rec = { id, name, seconds: Math.round(wi.seconds * 100) / 100, createdAt: new Date().toISOString() };
        idx.recordings.push(rec); idx.active = id; writeVoiceIndex(idx);
        log('voice saved', id, JSON.stringify({ name, seconds: rec.seconds }));
        return sendJson(res, 200, { ok: true, recording: rec, active: id, recordings: idx.recordings });
      }
      if (method === 'POST' && sub === '/voice/select') {
        const body = await readJson(req); const idx = readVoiceIndex(); const id = String(body && body.id || 'default');
        if (id !== 'default' && !idx.recordings.some((r) => r.id === id)) return sendJson(res, 404, { ok: false, message: '音色不存在' });
        idx.active = id; writeVoiceIndex(idx); return sendJson(res, 200, { ok: true, active: id, recordings: idx.recordings });
      }
      if (method === 'POST' && sub === '/voice/delete') {
        const body = await readJson(req); const idx = readVoiceIndex(); const id = String(body && body.id || '');
        const keep = idx.recordings.filter((r) => r.id !== id);
        if (keep.length === idx.recordings.length) return sendJson(res, 404, { ok: false, message: '音色不存在' });
        idx.recordings = keep; if (idx.active === id) idx.active = 'default'; writeVoiceIndex(idx);
        try { fs.rmSync(path.join(voiceDir, id + '.wav'), { force: true }); } catch { /* ignore */ }
        return sendJson(res, 200, { ok: true, active: idx.active, recordings: idx.recordings });
      }
      if (method === 'POST' && sub === '/voice/synthesize') {
        const body = await readJson(req); const text = String(body && body.text || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, code: 'empty', message: '没有要朗读的文字' });
        if (text.length > 1500) return sendJson(res, 400, { ok: false, code: 'too-long', message: '这段文字太长了' });
        if (synthBusy) return sendJson(res, 409, { ok: false, code: 'busy', message: '还在合成上一段语音' });
        synthBusy = true;
        try { return sendJson(res, 200, await runSynth(text, body && body.voiceId)); }
        catch (e) { return sendJson(res, 503, { ok: false, code: e.code || 'synth', message: e.message || '本地音色合成失败' }); }
        finally { synthBusy = false; }
      }
      return sendJson(res, 404, { ok: false, message: 'not found' });
    } catch (e) {
      log('http error', sub, String(e && e.message || e));
      return sendJson(res, 500, { ok: false, message: String(e && e.message || e) });
    }
  }

  // ---------- 独立桌面悬浮图标：复用 dsh-pet 同款 Electron 二进制，在本插件自己的数据目录运行 ----------
  const desktopDisabled = process.env.BIGFISH_VOICE_DESKTOP === '0' || config.desktopOrb === false;
  const desktopDataDir = path.join(cfg.stateDir, 'desktop');
  let desktopChild = null, desktopInfo = null, desktopStarting = null;
  function findElectronBinary() {
    const exe = process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron' : 'electron';
    const candidates = [
      process.env.BIGFISH_VOICE_ELECTRON, process.env.DSH_PET_ELECTRON_PATH,
      process.platform === 'darwin' ? path.join(os.homedir(), '.dsh', 'electron', 'Electron.app', 'Contents', 'MacOS', 'Electron') : '',
      process.platform === 'darwin' ? '/Applications/Electron.app/Contents/MacOS/Electron' : '',
      process.platform === 'win32' ? path.join(os.homedir(), '.dsh', 'electron', 'electron.exe') : '',
      process.platform === 'linux' ? path.join(os.homedir(), '.dsh', 'electron', 'electron') : '',
      path.join(os.homedir(), '.dsh', 'electron', exe),
    ].filter(Boolean);
    for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch { /* next */ } }
    return null;
  }
  function desktopLog(line) { try { fs.mkdirSync(desktopDataDir, { recursive: true }); fs.appendFileSync(path.join(desktopDataDir, 'desktop.log'), `[${new Date().toISOString()}] ${line}\n`); } catch { /* ignore */ } }
  function stopDesktopHelper() {
    const child = desktopChild;
    desktopChild = null; desktopInfo = null;
    if (child && child.exitCode === null) { try { child.kill('SIGTERM'); } catch { /* ignore */ } const t = setTimeout(() => { try { if (child.exitCode === null) child.kill('SIGKILL'); } catch { /* ignore */ } }, 1800); try { t.unref(); } catch { /* ignore */ } }
  }
  async function ensureDesktopHelper() {
    if (desktopDisabled) return null;
    if (desktopChild && desktopChild.exitCode === null && desktopInfo) return desktopInfo;
    if (desktopStarting) return desktopStarting;
    desktopStarting = (async () => {
      const electron = findElectronBinary();
      const mainScript = path.join(HERE, 'desktop', 'main.cjs');
      if (!electron || !fs.existsSync(mainScript)) { desktopLog('desktop helper unavailable: electron=' + String(electron) + ' main=' + fs.existsSync(mainScript)); return null; }
      try { fs.mkdirSync(desktopDataDir, { recursive: true }); } catch { /* ignore */ }
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS;
      env.BIGFISH_DESKTOP_DATA_DIR = desktopDataDir; env.BIGFISH_DESKTOP_VERSION = version; env.BIGFISH_HOST_PID = String(process.pid);
      let child;
      try { child = spawn(electron, [mainScript], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false }); }
      catch (e) { desktopLog('spawn failed: ' + String(e && e.message || e)); return null; }
      desktopChild = child; desktopInfo = null;
      let settled = false;
      const ready = await new Promise((resolve) => {
        const finish = (v) => { if (!settled) { settled = true; clearTimeout(to); resolve(v); } };
        const to = setTimeout(() => { desktopLog('desktop helper start timeout'); finish(null); }, 15000); try { to.unref(); } catch { /* ignore */ }
        let outBuf = '';
        child.stdout.on('data', (chunk) => {
          outBuf += chunk.toString('utf8'); let idx;
          while ((idx = outBuf.indexOf('\n')) >= 0) { const line = outBuf.slice(0, idx).trim(); outBuf = outBuf.slice(idx + 1); if (!line) continue;
            if (line.startsWith('BIGFISH_DESKTOP_READY ')) { try { const info = JSON.parse(line.slice('BIGFISH_DESKTOP_READY '.length)); if (info && info.port && info.token) finish({ ...info, url: 'http://127.0.0.1:' + info.port + '/', token: info.token }); } catch (e) { desktopLog('bad ready line: ' + String(e && e.message || e)); } }
            else desktopLog('out: ' + line.slice(0, 400));
          }
        });
        child.stderr.on('data', (chunk) => { const text = chunk.toString('utf8').trim(); if (text) desktopLog('err: ' + text.slice(-1200)); });
        child.once('error', (e) => { desktopLog('child error: ' + String(e && e.message || e)); finish(null); });
        child.once('exit', (code, signal) => { desktopLog('child exit code=' + code + ' signal=' + signal); if (desktopChild === child) { desktopChild = null; desktopInfo = null; } finish(null); });
      });
      desktopStarting = null;
      if (ready) { desktopInfo = ready; desktopLog('desktop helper ready pid=' + ready.pid + ' port=' + ready.port + ' version=' + ready.version); return ready; }
      try { if (child.exitCode === null) child.kill('SIGTERM'); } catch { /* ignore */ }
      if (desktopChild === child) { desktopChild = null; desktopInfo = null; }
      return null;
    })().catch((e) => { desktopStarting = null; desktopLog('ensureDesktop failed: ' + String(e && e.message || e)); return null; });
    return desktopStarting;
  }
  async function desktopInfoForClient() {
    if (desktopDisabled) return { ok: true, active: false, reason: 'disabled' };
    const info = await ensureDesktopHelper();
    if (!info) return { ok: true, active: false, reason: 'unavailable' };
    return { ok: true, active: true, url: info.url, token: info.token, pid: info.pid, version: info.version, standalone: true };
  }

  ctx.effect(() => {
    const unregister = ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: handle });
    log('host plugin started; route registered', ROUTE_PREFIX);
    return () => {
      disposed = true;
      try { workflowEngine.dispose(); } catch { /* ignore */ }
      try { stopDesktopHelper(); } catch { /* ignore */ }
      try { unregister(); } catch { /* ignore */ }
      for (const job of jobs.values()) {
        if (job.status === 'working' || job.status === 'needs-input') {
          job.abort.abort();
        }
      }
      log('host plugin disposed');
    };
  }, 'bigfish-voice: http routes');
}
