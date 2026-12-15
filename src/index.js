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

export const name = 'bigfish-voice';
export const inject = ['webServer', 'sessionController'];

const ROUTE_PREFIX = '/bigfish-voice';
const PKG = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
export const version = PKG.version || '0.0.0';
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
  try { fs.mkdirSync(cfg.stateDir, { recursive: true }); } catch { /* ignore */ }

  function log(...parts) {
    const line = `[${new Date().toISOString()}] ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2 * 1024 * 1024) fs.truncateSync(logFile, 0);
      fs.appendFileSync(logFile, line);
    } catch { /* ignore */ }
  }

  const sc = ctx.sessionController;
  const jobs = new Map();
  const state = { sessionId: null, currentJobId: null };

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

  async function createSession(signal) {
    const created = await sc.create({ cwd: cfg.cwd });
    const sid = created && created.sessionId;
    if (!sid) throw new Error('DSH 创建会话没有返回 sessionId');
    saveSessionId(sid);
    log('created session', sid, 'preset=', created.agentPreset || '');
    try { await sc.rename({ sessionId: sid, title: cfg.sessionTitle }); } catch (e) { log('rename skipped', String(e && e.message || e)); }
    return sid;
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
    let sid = loadSessionId();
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

  function startJob(text) {
    if (state.currentJobId) {
      const cur = jobs.get(state.currentJobId);
      if (cur && (cur.status === 'working' || cur.status === 'needs-input')) return { busy: true, job: cur };
    }
    const job = { id: randomUUID(), text, status: 'working', reply: '', error: '', pendingInput: [], createdAt: Date.now(), updatedAt: Date.now(), abort: new AbortController() };
    jobs.set(job.id, job);
    while (jobs.size > 40) { const first = jobs.keys().next().value; if (first === state.currentJobId) break; jobs.delete(first); }
    state.currentJobId = job.id;
    log('new job', job.id, JSON.stringify(text));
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
    try { if (job.sessionId) sc.cancel({ sessionId: job.sessionId }); } catch (e) { log('cancel error', String(e && e.message || e)); }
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
  function readJson(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 1024 * 1024) { reject(new Error('请求体过大')); try { req.destroy(); } catch { /* ignore */ } return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('请求体不是合法 JSON')); }
      });
      req.on('error', reject);
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    let sub = url.pathname;
    if (sub.startsWith(ROUTE_PREFIX)) sub = sub.slice(ROUTE_PREFIX.length) || '/';
    const method = req.method || 'GET';
    try {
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
        const r = startJob(text);
        if (r.busy) return sendJson(res, 409, { ok: false, code: 'busy', message: '我还在处理上一条指令，稍等一下哦', job: snapshot(r.job) });
        return sendJson(res, 200, { ok: true, jobId: r.job.id, job: snapshot(r.job) });
      }
      if (method === 'POST' && sub === '/cancel') {
        const body = await readJson(req).catch(() => ({}));
        return sendJson(res, 200, cancelJob(body && body.jobId));
      }
      return sendJson(res, 404, { ok: false, message: 'not found' });
    } catch (e) {
      log('http error', sub, String(e && e.message || e));
      return sendJson(res, 500, { ok: false, message: String(e && e.message || e) });
    }
  }

  ctx.effect(() => {
    const unregister = ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: handle });
    log('host plugin started; route registered', ROUTE_PREFIX);
    return () => {
      disposed = true;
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
