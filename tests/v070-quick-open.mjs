// v0.7.0 单测：白名单快速启动不经过 shell，不执行任意命令。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { QUICK_APPS, resolveQuickApp, launchQuickApp, quickAppList } from '../index.js';
class FakeChild extends EventEmitter { unref() { this.unrefed = true; } }
const exists = (p) => ['/Applications/QQ.app', '/Applications/WeChat.app', '/System/Applications/Calculator.app'].includes(p);
assert.equal(resolveQuickApp('qq', { platform: 'darwin', existsSync: exists }).path, '/Applications/QQ.app');
assert.equal(resolveQuickApp('WeChat', { platform: 'darwin', existsSync: exists }).label, '微信');
assert.equal(resolveQuickApp('calculator', { platform: 'darwin', existsSync: exists }).path, '/System/Applications/Calculator.app');
assert.equal(resolveQuickApp('qq', { platform: 'darwin', existsSync: () => false }).code, 'not-installed');
assert.equal(resolveQuickApp("qq'; rm -rf /", { platform: 'darwin', existsSync: exists }).code, 'unknown-app');
assert.equal(resolveQuickApp('qq', { platform: 'linux', existsSync: exists }).code, 'unsupported');
let calls = [];
const okSpawn = (cmd, args, opts) => { calls.push({ cmd, args, opts }); const c = new FakeChild(); setImmediate(() => c.emit('exit', 0, null)); return c; };
const r = await launchQuickApp('qq', { existsSync: exists, spawnFn: okSpawn });
assert.equal(r.ok, true); assert.equal(r.label, 'QQ'); assert.deepEqual(calls[0].args, ['-a', '/Applications/QQ.app']); assert.equal(calls[0].cmd, '/usr/bin/open'); assert.equal(calls[0].opts.detached, true); assert.equal(calls[0].opts.stdio, 'ignore');
assert.equal(calls[0].opts.shell, undefined);
const bad = await launchQuickApp('wechat', { existsSync: exists, spawnFn: () => { const c = new FakeChild(); setImmediate(() => c.emit('exit', 1, null)); return c; } });
assert.equal(bad.ok, false); assert.equal(bad.code, 'launch-failed');
const err = await launchQuickApp('wechat', { existsSync: exists, spawnFn: () => { const c = new FakeChild(); setImmediate(() => c.emit('error', new Error('boom'))); return c; } });
assert.equal(err.ok, false); assert.match(err.message, /boom/);
let spawned = false;
const denied = await launchQuickApp('rm', { existsSync: exists, spawnFn: () => { spawned = true; return new FakeChild(); } });
assert.equal(denied.code, 'unknown-app'); assert.equal(spawned, false);
const list = quickAppList(() => true); assert.ok(list.some((x) => x.id === 'qq' && x.installed));
console.log('PASS v070-quick-open', Object.keys(QUICK_APPS).length, 'allowlisted apps');
