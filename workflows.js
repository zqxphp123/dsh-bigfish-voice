/**
 * 大肥鱼 · 固定工作流（程序记忆）
 *
 * 一个工作流 = 一份可读、可编辑、可备份的 Markdown 文件：
 *   - 顶部 frontmatter：名称、别名、来源、运行次数、成功率、耗时统计；
 *   - 正文：给人看的步骤说明；
 *   - ```bigfish-workflow``` 代码块：给插件直接执行的受限 JSON 步骤。
 *
 * 目前能零 LLM、直接执行的原子步骤只有：open_app / open_url / shell / delay / speak。
 * 执行器只做确定性的本地动作，不重新规划；普通未知任务仍由 DSH 处理。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';

export const WORKFLOW_SCHEMA = 1;
const MAX_NAME = 48;
const MAX_STEPS = 64;
const MAX_OUTPUT = 12000;

function issue(code, message) {
  return Object.assign(new Error(message), { code });
}

export function cleanWorkflowName(raw) {
  let s = String(raw ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  s = s.replace(/^[\s「」『』“”"'`《》【】\[\]()（）]+/, '').replace(/[\s「」『』“”"'`《》【】\[\]()（）。，,；;：:]+$/, '');
  return s.replace(/\s+/g, ' ').trim();
}

export function workflowKey(raw) {
  return cleanWorkflowName(raw).toLowerCase().replace(/\s+/g, '');
}

function filenameFor(name) {
  const digest = createHash('sha256').update(workflowKey(name)).digest('hex').slice(0, 16);
  return `wf-${digest}.md`;
}

function normalizeStep(raw, index = 0) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw issue('bad-step', `第 ${index + 1} 步不是对象`);
  const type = String(raw.type || '').trim().toLowerCase();
  if (type === 'open_app') {
    const app = String(raw.app || '').trim();
    if (!app || app.length > 1024 || app.includes('\0')) throw issue('bad-step', `第 ${index + 1} 步 open_app 缺少合法的 app`);
    const step = { type, app };
    if (raw.label != null) step.label = String(raw.label).trim().slice(0, 80);
    return step;
  }
  if (type === 'open_url') {
    let u;
    try { u = new URL(String(raw.url || '')); } catch { throw issue('bad-step', `第 ${index + 1} 步 open_url 链接不合法`); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw issue('bad-step', `第 ${index + 1} 步 open_url 只支持 http/https`);
    return { type, url: u.toString() };
  }
  if (type === 'delay') {
    const ms = Number(raw.ms);
    if (!Number.isFinite(ms) || ms < 0 || ms > 60000) throw issue('bad-step', `第 ${index + 1} 步 delay.ms 需在 0–60000 之间`);
    return { type, ms: Math.round(ms) };
  }
  if (type === 'shell') {
    const command = String(raw.command || '').trim();
    if (!command) throw issue('bad-step', `第 ${index + 1} 步 shell 缺少 command`);
    if (command.length > 4000) throw issue('bad-step', `第 ${index + 1} 步 shell 命令太长`);
    if (command.includes('\0')) throw issue('bad-step', `第 ${index + 1} 步 shell 命令含非法字符`);
    const timeoutMs = raw.timeoutMs == null ? 30000 : Number(raw.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw issue('bad-step', `第 ${index + 1} 步 shell.timeoutMs 需在 100–120000 之间`);
    return { type, command, timeoutMs: Math.round(timeoutMs) };
  }
  if (type === 'speak') {
    const text = String(raw.text || '').trim();
    if (!text) throw issue('bad-step', `第 ${index + 1} 步 speak 缺少 text`);
    if (text.length > 1000) throw issue('bad-step', `第 ${index + 1} 步 speak 文本太长`);
    return { type, text };
  }
  throw issue('bad-step', `第 ${index + 1} 步使用了不支持的类型「${type || '空'}」`);
}

export function normalizeSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) throw issue('bad-workflow', '固定流程至少需要一个步骤');
  if (steps.length > MAX_STEPS) throw issue('bad-workflow', `固定流程最多 ${MAX_STEPS} 步`);
  return steps.map((s, i) => normalizeStep(s, i));
}

function describeStep(step) {
  if (step.type === 'open_app') return `打开应用：${step.label ? `${step.label}（${step.app}）` : step.app}`;
  if (step.type === 'open_url') return `用默认浏览器打开：${step.url}`;
  if (step.type === 'delay') return `等待 ${step.ms} 毫秒`;
  if (step.type === 'shell') return `运行本机命令（超时 ${step.timeoutMs} 毫秒）：\`${step.command.replace(/`/g, "'").replace(/\s*\n\s*/g, ' ')}\``;
  if (step.type === 'speak') return `口播：「${step.text.replace(/\s+/g, ' ')}」`;
  return step.type;
}

function renderMarkdown(wf) {
  const q = (v) => JSON.stringify(v == null ? '' : String(v));
  const lines = [
    '---',
    'kind: "bigfish-workflow"',
    `schema: ${WORKFLOW_SCHEMA}`,
    `name: ${q(wf.name)}`,
    `description: ${q(wf.description)}`,
    `source: ${q(wf.source)}`,
    `origin: ${q(wf.origin || '')}`,
    `appLabel: ${q(wf.appLabel || '')}`,
    `appPath: ${q(wf.appPath || '')}`,
    `createdAt: ${q(wf.createdAt)}`,
    `updatedAt: ${q(wf.updatedAt)}`,
    `runs: ${wf.runs}`,
    `successes: ${wf.successes}`,
    `failures: ${wf.failures}`,
    `totalMs: ${wf.totalMs}`,
    `lastDurationMs: ${wf.lastDurationMs}`,
    `lastRunAt: ${q(wf.lastRunAt || '')}`,
    `lastStatus: ${q(wf.lastStatus || '')}`,
    `lastError: ${q(wf.lastError || '')}`,
  ];
  if (wf.aliases && wf.aliases.length) {
    lines.push('aliases:');
    for (const a of wf.aliases) lines.push(`  - ${q(a)}`);
  } else lines.push('aliases: []');
  lines.push('---', '', `# ${wf.name}`, '', `> ${wf.description || '（没有填写说明）'}`, '', '## 固定步骤', '');
  wf.steps.forEach((s, i) => lines.push(`${i + 1}. ${describeStep(s)}`));
  lines.push('', '## 机器可执行流程', '', '下面这个 `bigfish-workflow` 代码块由大肥鱼直接复跑，不调用大模型；修改并保存后，下次运行自动生效。', '', '```bigfish-workflow', JSON.stringify({ schema: WORKFLOW_SCHEMA, steps: wf.steps }, null, 2), '```', '');
  return lines.join('\n');
}

function parseScalar(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s === '[]') return [];
  if (s.startsWith('"') || s.startsWith('[') || s.startsWith('{')) { try { return JSON.parse(s); } catch { /* fall through */ } }
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s === 'true') return true;
  if (s === 'false') return false;
  return s;
}

export function parseWorkflowMarkdown(markdown) {
  const text = String(markdown || '').replace(/\r\n?/g, '\n');
  const fm = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!fm) throw issue('bad-markdown', '缺少 frontmatter');
  const raw = {};
  let listKey = null;
  for (const line of fm[1].split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) { raw[listKey].push(parseScalar(item[1])); continue; }
    listKey = null;
    const m = line.match(/^([A-Za-z][A-Za-z0-9]*):\s*(.*)$/);
    if (!m) continue;
    const val = parseScalar(m[2]);
    if (val === '' && (m[1] === 'aliases' || m[1] === 'tags')) { raw[m[1]] = []; listKey = m[1]; }
    else raw[m[1]] = val;
  }
  if (raw.kind !== 'bigfish-workflow') throw issue('bad-markdown', 'kind 不是 bigfish-workflow');
  if (Number(raw.schema) !== WORKFLOW_SCHEMA) throw issue('bad-markdown', `不支持的 schema ${raw.schema}`);
  const name = cleanWorkflowName(raw.name);
  if (!name || name.length > MAX_NAME) throw issue('bad-markdown', '名称缺失或超长');
  const machine = text.match(/```bigfish-workflow[ \t]*\n([\s\S]*?)\n```/);
  if (!machine) throw issue('bad-markdown', '缺少 bigfish-workflow 步骤块');
  let parsed;
  try { parsed = JSON.parse(machine[1]); } catch { throw issue('bad-markdown', 'bigfish-workflow 不是合法 JSON'); }
  if (Number(parsed.schema) !== WORKFLOW_SCHEMA) throw issue('bad-markdown', '步骤块 schema 不匹配');
  const steps = normalizeSteps(parsed.steps);
  const aliases = Array.isArray(raw.aliases) ? raw.aliases.map(cleanWorkflowName).filter(Boolean) : [];
  return {
    name,
    description: String(raw.description || ''),
    aliases: [...new Set(aliases.filter((a) => workflowKey(a) !== workflowKey(name)))],
    source: ['learned', 'manual', 'builtin'].includes(String(raw.source)) ? String(raw.source) : 'manual',
    origin: String(raw.origin || ''),
    appLabel: String(raw.appLabel || ''),
    appPath: String(raw.appPath || ''),
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
    runs: Math.max(0, Number(raw.runs) || 0),
    successes: Math.max(0, Number(raw.successes) || 0),
    failures: Math.max(0, Number(raw.failures) || 0),
    totalMs: Math.max(0, Number(raw.totalMs) || 0),
    lastDurationMs: Math.max(0, Number(raw.lastDurationMs) || 0),
    lastRunAt: String(raw.lastRunAt || ''),
    lastStatus: String(raw.lastStatus || ''),
    lastError: String(raw.lastError || ''),
    steps,
  };
}

function summaryOf(wf) {
  return {
    name: wf.name, description: wf.description, aliases: [...wf.aliases], source: wf.source, origin: wf.origin || '',
    appLabel: wf.appLabel || '', steps: wf.steps.length, runs: wf.runs, successes: wf.successes, failures: wf.failures, totalMs: wf.totalMs,
    avgMs: wf.runs ? Math.round(wf.totalMs / wf.runs) : 0, lastDurationMs: wf.lastDurationMs,
    lastRunAt: wf.lastRunAt || '', lastStatus: wf.lastStatus || '', createdAt: wf.createdAt, updatedAt: wf.updatedAt,
  };
}

// ───────────────────────── 本机应用发现 ─────────────────────────
export function defaultAppDirs(home = os.homedir()) {
  return ['/Applications', path.join(home, 'Applications'), '/System/Applications', '/System/Applications/Utilities'];
}

export function listInstalledApps(options = {}) {
  const dirs = options.appDirs || defaultAppDirs(options.home || os.homedir());
  const readdirSync = options.readdirSync || fs.readdirSync;
  const seenDirs = new Set();
  const apps = [];
  const seenApps = new Set();
  const walk = (dir, depth) => {
    if (!dir || seenDirs.has(dir)) return;
    seenDirs.add(dir);
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (!ent || !ent.name || ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      const isDir = typeof ent.isDirectory === 'function' ? ent.isDirectory() : false;
      if (!isDir) continue; // 不跟随符号链接，避免扫到网络盘/环路
      if (/\.app$/i.test(ent.name)) {
        const key = full.toLowerCase();
        if (seenApps.has(key)) continue;
        seenApps.add(key);
        apps.push({ label: ent.name.replace(/\.app$/i, ''), path: full });
        continue; // 不进入 .app 包内部
      }
      if (depth < 2) walk(full, depth + 1);
    }
  };
  for (const d of dirs) walk(d, 1);
  return apps;
}

function compactAppName(s) {
  return String(s || '').normalize('NFKC').toLowerCase().replace(/\.app$/i, '').replace(/[\s·•_\-—–—'"“”‘’「」『』《》()（）\[\]【】]+/g, '');
}

/**
 * 只在匹配唯一且明显领先时选中应用；拿不准就返回 app-ambiguous 交给 DSH，宁慢勿开错。
 */
export function resolveInstalledApp(query, options = {}) {
  const q = compactAppName(query);
  if (!q || q.length > 48) return { ok: false, code: 'app-not-found', message: '没有可匹配的应用名' };
  const apps = Array.isArray(options.apps) ? options.apps : listInstalledApps(options);
  const scored = [];
  for (const app of apps) {
    const name = compactAppName(app.label);
    if (!name) continue;
    let score = 0;
    if (name === q) score = 100;
    else if (name.startsWith(q)) score = 90 - Math.min(18, name.length - q.length);
    else if (name.includes(q)) score = 72 - Math.min(15, name.length - q.length);
    if (score > 0 && !/(?:helper|uninstaller|updater|crashpad|reporter)$/i.test(name)) scored.push({ ...app, score, _name: name });
  }
  scored.sort((a, b) => b.score - a.score || a._name.length - b._name.length || a.label.localeCompare(b.label));
  if (!scored.length) return { ok: false, code: 'app-not-found', message: `没有在本机安装目录找到「${cleanWorkflowName(query)}」` };
  const best = scored[0];
  const second = scored[1];
  if (second && second.score === best.score && second._name !== best._name) {
    return { ok: false, code: 'app-ambiguous', message: `找到多个匹配「${cleanWorkflowName(query)}」的应用，无法确定要打开哪一个`, candidates: scored.slice(0, 5).map((a) => a.label) };
  }
  return { ok: true, label: best.label, path: best.path, score: best.score };
}

function openWithSystem(args, options = {}) {
  const spawnFn = options.spawnFn || spawn;
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let child;
    try { child = spawnFn('/usr/bin/open', args, { detached: true, stdio: 'ignore' }); }
    catch (e) { return finish({ ok: false, code: 'launch-failed', message: String(e && e.message || e) }); }
    if (!child || typeof child.once !== 'function') return finish({ ok: true });
    child.once('error', (e) => finish({ ok: false, code: 'launch-failed', message: String(e && e.message || e) }));
    child.once('exit', (code, signal) => {
      if (code === 0) finish({ ok: true });
      else finish({ ok: false, code: 'launch-failed', message: `open 返回 ${signal || ('exit ' + code)}` });
    });
    try { child.unref(); } catch { /* ignore */ }
  });
}

export async function defaultLaunchApp(app, options = {}) {
  if ((options.platform || process.platform) !== 'darwin') return { ok: false, code: 'unsupported', message: '直接打开应用目前只支持 macOS' };
  const target = String(app || '').trim();
  let resolvedPath = target;
  let label = path.basename(target).replace(/\.app$/i, '');
  if (!path.isAbsolute(target)) {
    if (path.basename(target) !== target || target.includes('..')) return { ok: false, code: 'bad-step', message: '应用路径不合法' };
    const found = resolveInstalledApp(target, options);
    if (!found.ok) return found;
    resolvedPath = found.path; label = found.label;
  } else {
    const exists = options.existsSync || fs.existsSync;
    try { if (!exists(resolvedPath)) return { ok: false, code: 'app-not-found', message: `应用不存在：${resolvedPath}` }; } catch { return { ok: false, code: 'app-not-found', message: '无法检查应用路径' }; }
    if (!/\.app$/i.test(resolvedPath)) return { ok: false, code: 'bad-step', message: 'open_app 的绝对路径必须指向 .app 应用包' };
  }
  const opened = await openWithSystem(['-a', resolvedPath], options);
  return opened.ok ? { ok: true, launched: true, label, path: resolvedPath } : opened;
}

function defaultOpenUrl(url, options = {}) {
  return openWithSystem([url], options).then((r) => r.ok ? { ok: true, opened: true, url } : r);
}

function clipOutput(value) {
  const s = String(value == null ? '' : value);
  return s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}…[截断]` : s;
}

export function defaultRunShell(command, options = {}) {
  return new Promise((resolve) => {
    execFile('/bin/zsh', ['-lc', command], {
      cwd: options.cwd || os.homedir(),
      env: { ...process.env, ...(options.env || {}) },
      timeout: options.timeoutMs || 30000,
      maxBuffer: 2 * 1024 * 1024,
      killSignal: 'SIGKILL',
    }, (error, stdout, stderr) => {
      const out = clipOutput(String(stdout || '').trimEnd());
      const err = clipOutput(String(stderr || '').trimEnd());
      if (error) {
        const exitCode = typeof error.code === 'number' ? error.code : null;
        resolve({ ok: false, code: error.killed ? 'shell-timeout' : 'shell-failed', exitCode, message: error.killed ? '命令执行超时' : (err || error.message || '命令执行失败').slice(0, 300), stdout: out, stderr: err });
      } else resolve({ ok: true, exitCode: 0, stdout: out, stderr: err });
    });
  });
}

/**
 * @param {object} options
 *  dir/stateDir/cwd/home/platform/now/sleepFn/launchApp/openUrl/runShell/resolveApp/appDirs/logger 可注入，便于隔离单测。
 */
export function createWorkflowEngine(options = {}) {
  const dir = options.dir || path.join(options.stateDir || path.join(options.home || os.homedir(), '.dsh', 'bigfish-voice'), 'workflows');
  const cwd = options.cwd || options.home || os.homedir();
  const home = options.home || os.homedir();
  const platform = options.platform || process.platform;
  const now = options.now || (() => Date.now());
  const sleepFn = options.sleepFn || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = typeof options.logger === 'function' ? options.logger : () => {};
  const launch = options.launchApp || ((app, ctx) => defaultLaunchApp(app, { ...ctx, platform, home, appDirs: options.appDirs }));
  const openUrl = options.openUrl || ((url, ctx) => defaultOpenUrl(url, ctx));
  const runShell = options.runShell || defaultRunShell;
  const resolveApp = options.resolveApp || ((q) => resolveInstalledApp(q, { appDirs: options.appDirs, home }));
  const cache = new Map(); // absolute file path -> { mtimeMs, size, wf?, error? }
  const byKey = new Map();
  const byAlias = new Map();
  let disposed = false;
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* run() 时会给出可读错误 */ }

  function rebuildIndex() {
    byKey.clear(); byAlias.clear();
    const valid = [...cache.entries()].filter(([, v]) => v && v.wf).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [, v] of valid) {
      const key = workflowKey(v.wf.name);
      if (!key) continue;
      if (byKey.has(key)) { log('workflow duplicate name ignored', v.wf.name); continue; }
      byKey.set(key, v.wf);
    }
    for (const [, v] of valid) {
      const wf = v.wf;
      for (const alias of wf.aliases || []) {
        const key = workflowKey(alias);
        if (!key || byKey.has(key) || byAlias.has(key)) continue;
        byAlias.set(key, wf);
      }
    }
  }

  function refresh() {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) {
      if (e && e.code !== 'ENOENT') log('workflow dir read failed', String(e.message || e));
      entries = [];
    }
    const present = new Set();
    let changed = false;
    for (const ent of entries) {
      if (!ent || !ent.name || !ent.name.endsWith('.md')) continue;
      const full = path.join(dir, ent.name);
      present.add(full);
      let st;
      try { st = fs.statSync(full); } catch { changed = true; cache.delete(full); continue; }
      if (!st.isFile()) continue;
      const old = cache.get(full);
      if (old && old.mtimeMs === st.mtimeMs && old.size === st.size) continue;
      changed = true;
      try {
        const wf = parseWorkflowMarkdown(fs.readFileSync(full, 'utf8'));
        cache.set(full, { mtimeMs: st.mtimeMs, size: st.size, wf });
      } catch (e) {
        cache.set(full, { mtimeMs: st.mtimeMs, size: st.size, error: String(e && e.message || e) });
        log('workflow markdown ignored', ent.name, String(e && e.message || e));
      }
    }
    for (const oldPath of [...cache.keys()]) if (!present.has(oldPath)) { cache.delete(oldPath); changed = true; }
    if (changed) rebuildIndex();
    return changed;
  }

  function persist(wf) {
    fs.mkdirSync(dir, { recursive: true });
    const full = path.join(dir, filenameFor(wf.name));
    const tmp = `${full}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    fs.writeFileSync(tmp, renderMarkdown(wf), 'utf8');
    fs.renameSync(tmp, full);
    const st = fs.statSync(full);
    cache.set(full, { mtimeMs: st.mtimeMs, size: st.size, wf });
    rebuildIndex();
    return full;
  }

  function cloneWorkflow(wf) {
    return { ...wf, aliases: [...wf.aliases], steps: wf.steps.map((s) => ({ ...s })) };
  }

  function saveWorkflow(def = {}) {
    refresh();
    const name = cleanWorkflowName(def.name);
    if (!name) throw issue('bad-name', '工作流名称不能为空');
    if (name.length > MAX_NAME) throw issue('bad-name', `工作流名称最多 ${MAX_NAME} 个字符`);
    if (/[\\/]/.test(name)) throw issue('bad-name', '工作流名称不能包含路径分隔符');
    const steps = normalizeSteps(def.steps);
    const key = workflowKey(name);
    const existing = byKey.get(key) || null;
    if (existing && def.overwrite === false) throw issue('exists', `已经有同名工作流「${existing.name}」`);
    if (!existing && byAlias.has(key)) throw issue('duplicate-alias', `名称「${name}」已经是工作流「${byAlias.get(key).name}」的别名`);
    const aliases = [];
    for (const rawAlias of Array.isArray(def.aliases) ? def.aliases : []) {
      const alias = cleanWorkflowName(rawAlias);
      const akey = workflowKey(alias);
      if (!alias || !akey || akey === key || aliases.some((x) => workflowKey(x) === akey)) continue;
      if (alias.length > MAX_NAME) throw issue('bad-alias', `别名「${alias.slice(0, 20)}…」太长`);
      const owner = byKey.get(akey) || byAlias.get(akey);
      if (owner && owner !== existing) throw issue('duplicate-alias', `别名「${alias}」已经被工作流「${owner.name}」占用`);
      aliases.push(alias);
    }
    const stamp = new Date(now()).toISOString();
    const wf = {
      name,
      description: String(def.description || '').replace(/\s+/g, ' ').trim().slice(0, 500),
      aliases,
      source: ['learned', 'manual', 'builtin'].includes(def.source) ? def.source : 'manual',
      origin: String(def.origin || existing?.origin || '').slice(0, 80),
      appLabel: String(def.appLabel || existing?.appLabel || '').slice(0, 120),
      appPath: String(def.appPath || existing?.appPath || '').slice(0, 1024),
      createdAt: existing?.createdAt || stamp,
      updatedAt: stamp,
      runs: existing?.runs || 0,
      successes: existing?.successes || 0,
      failures: existing?.failures || 0,
      totalMs: existing?.totalMs || 0,
      lastDurationMs: existing?.lastDurationMs || 0,
      lastRunAt: existing?.lastRunAt || '',
      lastStatus: existing?.lastStatus || '',
      lastError: existing?.lastError || '',
      steps,
    };
    persist(wf);
    return cloneWorkflow(wf);
  }

  function resolve(rawName) {
    refresh();
    const key = workflowKey(rawName);
    if (!key) return null;
    return byKey.get(key) || byAlias.get(key) || null;
  }

  function listWorkflows() {
    refresh();
    return [...byKey.values()].map(summaryOf).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.name.localeCompare(b.name));
  }

  function getWorkflow(rawName) {
    const wf = resolve(rawName);
    return wf ? cloneWorkflow(wf) : null;
  }

  function removeWorkflow(rawName) {
    const wf = resolve(rawName);
    if (!wf) return false;
    const full = path.join(dir, filenameFor(wf.name));
    try { fs.rmSync(full, { force: true }); } catch { return false; }
    cache.delete(full); refresh(); rebuildIndex(); return true;
  }

  function record(wf, result, durationMs) {
    wf.runs += 1;
    if (result.ok) { wf.successes += 1; wf.lastError = ''; wf.lastStatus = 'ok'; }
    else { wf.failures += 1; wf.lastStatus = 'failed'; wf.lastError = String(result.message || '执行失败').slice(0, 500); }
    wf.totalMs += durationMs;
    wf.lastDurationMs = durationMs;
    wf.lastRunAt = new Date(now()).toISOString();
    try { persist(wf); } catch (e) { log('workflow stats persist failed', wf.name, String(e && e.message || e)); }
  }

  async function runStep(step, index, ctx) {
    const started = now();
    let r;
    try {
      if (step.type === 'speak') r = { ok: true, text: step.text };
      else if (step.type === 'delay') { await sleepFn(step.ms); r = { ok: true, waitedMs: step.ms }; }
      else if (step.type === 'open_app') r = await launch(step.app, { ...ctx, cwd: ctx.cwd || cwd });
      else if (step.type === 'open_url') r = await openUrl(step.url, { ...ctx, cwd: ctx.cwd || cwd });
      else if (step.type === 'shell') r = await runShell(step.command, { cwd: ctx.cwd || cwd, timeoutMs: step.timeoutMs, env: ctx.env });
      else r = { ok: false, code: 'bad-step', message: `不支持的步骤类型 ${step.type}` };
    } catch (e) { r = { ok: false, code: 'exception', message: String(e && e.message || e) }; }
    if (!r || typeof r !== 'object') r = { ok: false, code: 'empty-result', message: '步骤没有返回结果' };
    return { ...r, step: index + 1, type: step.type, durationMs: Math.max(0, Math.round(now() - started)) };
  }

  return {
    dir,
    refresh, resolve, list: listWorkflows, get: getWorkflow, save: saveWorkflow, remove: removeWorkflow,
    async run(rawName, ctx = {}) {
      return executeRegistered(rawName, ctx);
    },
    async learnAndOpenApp(rawQuery, ctx = {}) {
      const started = now();
      const q = cleanWorkflowName(rawQuery).replace(/(?:这个|那个)?(?:应用|软件|程序|app|客户端)$/i, '').trim();
      if (!q || q.length > 32) return { ok: false, engine: 'direct-local', llmCalls: 0, code: 'app-not-found', message: '没有听清要打开哪个应用' };
      const wfName = `打开${q}`;
      const known = resolve(wfName);
      if (known) {
        const r = await executeRegistered(known.name, ctx);
        const auto = known.origin === 'app-autolearn';
        return { ...r, learned: auto, cached: true, learnedNow: false, label: known.appLabel || known.name.replace(/^打开/, ''), workflowName: known.name, wallMs: Math.max(0, Math.round(now() - started)) };
      }
      const found = await resolveApp(q, { home, platform });
      if (!found || !found.ok) return { ok: false, engine: 'direct-local', llmCalls: 0, code: found?.code || 'app-not-found', message: found?.message || `没有找到应用「${q}」`, ...(found?.candidates ? { candidates: found.candidates } : {}) };
      const label = found.label || q;
      let saved = null;
      try {
        saved = saveWorkflow({
          name: wfName,
          description: `自动学习：首次说「打开${q}」时找到本机应用「${label}」并固化为固定流程。下次同名指令直接打开已记录的应用路径，不重新扫描应用目录、不调用大模型。`,
          aliases: [`启动${q}`, `开启${q}`, `运行${q}`, `打开${label}`],
          steps: [{ type: 'open_app', app: found.path, label }],
          source: 'learned', origin: 'app-autolearn', appLabel: label, appPath: found.path,
        });
      } catch (e) {
        if (e && e.code === 'duplicate-alias') {
          saved = saveWorkflow({
            name: wfName, description: `自动学习：本机应用「${label}」的固定打开流程。`, aliases: [`启动${q}`, `开启${q}`],
            steps: [{ type: 'open_app', app: found.path, label }], source: 'learned', origin: 'app-autolearn', appLabel: label, appPath: found.path,
          });
        } else return { ok: false, engine: 'direct-local', llmCalls: 0, code: e.code || 'save-failed', message: `保存学习到的流程失败：${e.message}` };
      }
      const r = await executeRegistered(saved.name, ctx);
      return { ...r, learned: true, cached: false, learnedNow: true, label, workflowName: saved.name, wallMs: Math.max(0, Math.round(now() - started)) };
    },
    dispose() { disposed = true; cache.clear(); byKey.clear(); byAlias.clear(); },
  };

  async function executeRegistered(rawName, ctx = {}) {
    if (disposed) return { ok: false, engine: 'direct-local', llmCalls: 0, code: 'disposed', message: '工作流引擎已停止' };
    const wf = resolve(rawName);
    if (!wf) return { ok: false, engine: 'direct-local', llmCalls: 0, code: 'workflow-not-found', message: `没有找到名为「${cleanWorkflowName(rawName)}」的固定工作流` };
    if (wf._running) return { ok: false, engine: 'direct-local', llmCalls: 0, code: 'workflow-busy', message: `固定工作流「${wf.name}」正在运行，请稍等` };
    wf._running = true;
    const started = now();
    const stepResults = [];
    const spoken = [];
    let failed = null;
    try {
      for (let i = 0; i < wf.steps.length; i++) {
        const r = await runStep(wf.steps[i], i, ctx);
        const result = { index: i + 1, type: r.type, ok: !!r.ok, durationMs: r.durationMs };
        for (const k of ['message', 'code', 'exitCode', 'stdout', 'stderr', 'text', 'waitedMs', 'label', 'launched', 'path', 'opened', 'url']) if (r[k] !== undefined) result[k] = r[k];
        stepResults.push(result);
        if (!r.ok) { failed = { step: i + 1, type: r.type, message: r.message || '执行失败' }; break; }
        if (r.type === 'speak') spoken.push(wf.steps[i].text);
      }
      const durationMs = Math.max(0, Math.round(now() - started));
      const result = {
        ok: !failed, engine: 'direct-local', llmCalls: 0, workflowName: wf.name, durationMs,
        steps: stepResults, spoken,
        ...(failed ? { code: 'step-failed', failedStep: failed.step, message: `工作流「${wf.name}」第 ${failed.step} 步失败：${failed.message}` } : { message: `已按固定流程「${wf.name}」完成 ${wf.steps.length} 步` }),
      };
      record(wf, result, durationMs);
      return result;
    } finally { wf._running = false; }
  }
}
