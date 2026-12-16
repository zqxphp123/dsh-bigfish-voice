// v0.10.0 固定工作流（程序记忆）单元测试：Markdown 持久化、按名精准复跑、热更新、失败统计、自动学习本机应用。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createWorkflowEngine, cleanWorkflowName, workflowKey, parseWorkflowMarkdown,
  resolveInstalledApp, listInstalledApps, defaultAppDirs, defaultLaunchApp,
} from '../workflows.js';

let passed = 0;
const ok = (name, value, detail = '') => { assert.ok(value, name + ' ' + detail); passed++; console.log('PASS ' + name + (detail ? ' ' + detail : '')); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bigfish-workflows-'));
const stateDir = path.join(root, 'state');
let tick = 1797380000000;
const clock = { now: () => (tick += 100), wait: async (ms) => { tick += ms; } };
let launches = [], urls = [], shells = [], speaks = [];
const calls = { launches, urls, shells, speaks };
const launchApp = async (app) => { launches.push(app); return { ok: true, launched: true, label: app, path: app }; };
const openUrl = async (url) => { urls.push(url); return { ok: true, opened: true, url }; };
const runShell = async (command) => { shells.push(command); return { ok: true, exitCode: 0, stdout: 'OK:' + command, stderr: '' }; };
function makeEngine(extra = {}) {
  return createWorkflowEngine({ stateDir, now: clock.now, sleepFn: clock.wait, launchApp, openUrl, runShell, ...extra });
}

// ── 名称规范化 ──
assert.equal(cleanWorkflowName(' 「每日 备份」 '), '每日 备份'); assert.equal(workflowKey(' Daily  Backup '), 'dailybackup');
ok('names.normalized', cleanWorkflowName(' 「每日 备份」 ') === '每日 备份' && workflowKey(' Daily  Backup ') === 'dailybackup');

// ── 1. 保存为可读 Markdown，机器块与人类步骤齐全 ──
const eng = makeEngine();
const saved = eng.save({
  name: '每日晨间准备', aliases: ['开始一天', 'morning'], description: '打开资料、执行脚本并提醒',
  steps: [
    { type: 'speak', text: '早上好，开始晨间流程' },
    { type: 'delay', ms: 20 },
    { type: 'open_app', app: 'DemoApp', label: '示例应用' },
    { type: 'open_url', url: 'https://example.com/a?b=1' },
    { type: 'shell', command: 'printf hello', timeoutMs: 5000 },
  ],
});
const files = fs.readdirSync(path.join(stateDir, 'workflows')).filter((f) => f.endsWith('.md'));
ok('markdown.one_file_per_workflow', files.length === 1 && /^wf-[0-9a-f]{16}\.md$/.test(files[0]), files[0]);
const md = fs.readFileSync(path.join(stateDir, 'workflows', files[0]), 'utf8');
ok('markdown.human_readable', md.includes('# 每日晨间准备') && md.includes('1. 口播：「早上好，开始晨间流程」') && md.includes('3. 打开应用：示例应用（DemoApp）') && md.includes('5. 运行本机命令'));
ok('markdown.machine_block', md.includes('```bigfish-workflow') && md.includes('"type": "open_app"') && md.includes('"app": "DemoApp"') && md.includes('runs: 0'));
const parsed = parseWorkflowMarkdown(md);
ok('markdown.roundtrip', parsed.name === '每日晨间准备' && parsed.aliases.length === 2 && parsed.steps.length === 5);

// ── 2. 按名 / 别名 / 大小写空格 精准复跑，步骤顺序固定 ──
let r = await eng.run('每日晨间准备');
ok('run.exact_name', r.ok && r.llmCalls === 0 && r.engine === 'direct-local' && r.steps.length === 5 && r.steps.every((s) => s.ok), `${r.durationMs}ms`);
ok('run.steps_deterministic', JSON.stringify(launches) === JSON.stringify(['DemoApp']) && urls[0] === 'https://example.com/a?b=1' && shells[0] === 'printf hello' && r.spoken[0] === '早上好，开始晨间流程');
ok('run.shell_stdout_recorded', r.steps[4].stdout === 'OK:printf hello' && r.steps[3].opened === true);
ok('run.stats_persisted', eng.list()[0].runs === 1 && eng.list()[0].successes === 1 && eng.get('每日晨间准备').runs === 1);
r = await eng.run('开始一天');
ok('run.by_alias', r.ok && launches.length === 2 && r.steps.length === 5);
r = await eng.run('  MORNING ');
ok('run.alias_case_space', r.ok && launches.length === 3);
r = await eng.run('不存在');
ok('run.missing', !r.ok && r.code === 'workflow-not-found' && r.llmCalls === 0);

// ── 3. 重新加载新引擎进程，统计和定义都还在 ──
const eng2 = makeEngine();
let wf = eng2.get('每日晨间准备');
ok('reload.stats_and_steps', wf && wf.runs === 3 && wf.successes === 3 && wf.steps.length === 5 && wf.lastStatus === 'ok');
ok('reload.avg_stats', eng2.list()[0].avgMs > 0 && eng2.list()[0].totalMs > 0);

// ── 4. 修改 Markdown 后自动热重载（下次复跑直接采用新步骤） ──
let edited = md.replace('runs: 0', 'runs: 3').replaceAll('hello', 'changed');
fs.writeFileSync(path.join(stateDir, 'workflows', files[0]), edited, 'utf8');
await new Promise((res) => setTimeout(res, 30));
r = await eng2.run('每日晨间准备');
ok('hot_reload.edited_markdown', r.ok && shells.at(-1) === 'printf changed' && r.steps[4].stdout === 'OK:printf changed', shells.at(-1));
ok('hot_reload.stats_continues', eng2.get('每日晨间准备').runs === 4);

// ── 5. 参数校验、重名保护、别名冲突 ──
let threw = null; try { eng2.save({ name: '空流程', steps: [] }); } catch (e) { threw = e; }
ok('validate.empty_steps', threw && threw.code === 'bad-workflow');
for (const bad of [
  { type: 'open_url', url: 'javascript:alert(1)' },
  { type: 'delay', ms: -1 }, { type: 'delay', ms: 999999 },
  { type: 'shell', command: '' }, { type: 'shell', command: 'x', timeoutMs: 10 },
  { type: 'speak', text: '' }, { type: 'hack', x: 1 }, { type: 'open_app', app: '' },
]) { let e = null; try { eng2.save({ name: '非法步骤', steps: [bad] }); } catch (err) { e = err; } assert.ok(e && e.code === 'bad-step', JSON.stringify(bad)); passed++; }
console.log('PASS validate.all_bad_steps');
threw = null; try { eng2.save({ name: '每日晨间准备', steps: [{ type: 'speak', text: 'x' }], overwrite: false }); } catch (e) { threw = e; }
ok('validate.no_overwrite', threw && threw.code === 'exists');
threw = null; try { eng2.save({ name: '别的名字', aliases: ['morning'], steps: [{ type: 'speak', text: 'x' }] }); } catch (e) { threw = e; }
ok('validate.alias_collision', threw && threw.code === 'duplicate-alias');
threw = null; try { eng2.save({ name: 'bad/name', steps: [{ type: 'speak', text: 'x' }] }); } catch (e) { threw = e; }
ok('validate.path_separator_rejected', threw && threw.code === 'bad-name');

// ── 6. 某步失败会停下并计入 failures；之后仍能正常复跑 ──
const engFail = makeEngine({ stateDir: path.join(root, 'state-fail'), runShell: async (cmd) => cmd === 'exit 3' ? { ok: false, exitCode: 3, message: 'exit code 3' } : { ok: true, exitCode: 0, stdout: 'ok' } });
engFail.save({ name: '失败测试', steps: [{ type: 'speak', text: '先说话' }, { type: 'shell', command: 'exit 3' }, { type: 'speak', text: '不该执行' }] });
r = await engFail.run('失败测试');
ok('failure.stops_at_failed_step', !r.ok && r.code === 'step-failed' && r.failedStep === 2 && r.steps.length === 2 && r.spoken.length === 1 && r.spoken[0] === '先说话', r.message);
wf = engFail.get('失败测试'); ok('failure.stats', wf.failures === 1 && wf.successes === 0 && wf.lastStatus === 'failed' && wf.lastError.includes('exit code 3'));

// ── 7. 同一工作流并发运行保护（不重叠执行） ──
let release; const gate = new Promise((res) => { release = res; });
const engSlow = makeEngine({ stateDir: path.join(root, 'state-slow'), runShell: async (cmd) => { await gate; return { ok: true, exitCode: 0, stdout: cmd }; } });
engSlow.save({ name: '慢流程', steps: [{ type: 'shell', command: 'sleep' }] });
const first = engSlow.run('慢流程'); const second = await engSlow.run('慢流程');
ok('busy.rejects_overlap', !second.ok && second.code === 'workflow-busy');
release(); r = await first; ok('busy.first_finishes', r.ok && engSlow.get('慢流程').runs === 1);

// ── 8. 固定指令可自动学习本机应用：首次发现 + 写 Markdown + 立即打开；以后只复跑不扫描 ──
const appDir = path.join(root, 'state-apps'); let resolveCalls = 0; launches = [];
const installed = [
  { label: '剪映专业版', path: '/Applications/剪映专业版.app' },
  { label: '剪映测试版', path: '/Applications/剪映测试版.app' },
  { label: 'Zotero', path: '/Applications/Zotero.app' },
];
const engApp = makeEngine({ stateDir: appDir, launchApp: async (app) => { launches.push(app); return { ok: true, launched: true, path: app }; }, resolveApp: (q) => { resolveCalls++; return resolveInstalledApp(q, { apps: installed }); } });
let a = await engApp.learnAndOpenApp('Zotero');
ok('learn.first_discovery_and_open', a.ok && a.learned === true && a.learnedNow === true && a.cached === false && a.llmCalls === 0 && a.label === 'Zotero' && a.workflowName === '打开Zotero' && launches.length === 1 && launches[0] === '/Applications/Zotero.app', JSON.stringify({ wallMs: a.wallMs }));
let appFiles = fs.readdirSync(path.join(appDir, 'workflows')).filter((f) => f.endsWith('.md'));
ok('learn.markdown_saved', appFiles.length === 1 && fs.readFileSync(path.join(appDir, 'workflows', appFiles[0]), 'utf8').includes('origin: "app-autolearn"'));
const learnedList = engApp.list(); ok('learn.list_metadata', learnedList.length === 1 && learnedList[0].source === 'learned' && learnedList[0].origin === 'app-autolearn' && learnedList[0].runs === 1 && learnedList[0].appLabel === 'Zotero', JSON.stringify(learnedList[0]));
const beforeResolve = resolveCalls;
a = await engApp.learnAndOpenApp('Zotero');
ok('learn.second_direct_cached', a.ok && a.learned === true && a.cached === true && a.learnedNow === false && a.llmCalls === 0 && launches.length === 2 && resolveCalls === beforeResolve, `resolver calls kept ${resolveCalls}`);
wf = engApp.get('打开Zotero'); ok('learn.cached_stats_faster_tracking', wf.runs === 2 && wf.successes === 2 && engApp.list()[0].checksum === undefined && engApp.get('打开Zotero').origin === 'app-autolearn');
// 按名直接复跑已经保存的应用流程：不需要“学习”入口，也不重新解析应用名。
r = await engApp.run('打开Zotero'); ok('learn.run_by_name_after_reload', r.ok && r.workflowName === '打开Zotero' && launches.length === 3 && resolveCalls === beforeResolve);
// 「启动Zotero」是自动生成的别名，客户端可精准命中同一个流程。
ok('learn.generated_alias', engApp.resolve('启动Zotero')?.name === '打开Zotero');
// 重名歧义：不乱开，也不写入。
a = await engApp.learnAndOpenApp('剪映');
ok('learn.ambiguous_returns_error', !a.ok && a.code === 'app-ambiguous' && a.candidates.length === 2 && launches.length === 3 && fs.readdirSync(path.join(appDir, 'workflows')).filter((f) => f.endsWith('.md')).length === 1, JSON.stringify(a.candidates));
a = await engApp.learnAndOpenApp('不存在的软件XYZ'); ok('learn.not_found', !a.ok && a.code === 'app-not-found' && launches.length === 3);

// ── 9. 本机应用目录真实扫描（只读）与安装匹配 ──
const realApps = listInstalledApps();
ok('installed.real_scan_nonempty', Array.isArray(realApps) && realApps.length > 0 && realApps.every((x) => x.path.endsWith('.app')), `${realApps.length} apps from ${defaultAppDirs().length} dirs`);
const sorted = [...realApps].sort(); const unique = new Set(sorted.map((x) => x.path)); ok('installed.no_duplicates', unique.size === realApps.length);
const fakeApps = [{ label: 'visual studio code', path: '/Applications/Visual Studio Code.app' }, { label: 'QQMusic', path: '/Applications/QQMusic.app' }, { label: 'QQ', path: '/Applications/QQ.app' }];
ok('resolve.exact_beats_prefix', resolveInstalledApp('QQ', { apps: fakeApps }).label === 'QQ');
ok('resolve.compact_punctuation_space', resolveInstalledApp('VisualStudio-Code', { apps: fakeApps }).label === 'visual studio code');

// ── 10. 删除 ──
const engDel = makeEngine({ stateDir: path.join(root, 'state-del') }); engDel.save({ name: '待删除', steps: [{ type: 'speak', text: 'bye' }] });
ok('remove.existing', engDel.remove('待删除') === true && engDel.list().length === 0 && engDel.remove('待删除') === false);

// ── 11. 非工作流 markdown 被忽略，不会弄挂列表 ──
const dirBad = path.join(root, 'state-bad', 'workflows'); fs.mkdirSync(dirBad, { recursive: true }); fs.writeFileSync(path.join(dirBad, 'notes.md'), '# 普通笔记\n不是工作流');
const engBad = makeEngine({ stateDir: path.join(root, 'state-bad') }); ok('malformed.ignored_safely', engBad.list().length === 0); engBad.save({ name: '正常流程', steps: [{ type: 'speak', text: 'ok' }] }); ok('malformed.then_valid_still_works', engBad.list().length === 1 && (await engBad.run('正常流程')).ok);

eng.dispose(); eng2.dispose(); engFail.dispose(); engSlow.dispose(); engApp.dispose(); engDel.dispose(); engBad.dispose();
fs.rmSync(root, { recursive: true, force: true });
console.log(`ALL_PASS ${passed} assertions`);
