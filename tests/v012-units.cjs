const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
(async () => {
  const { parseNetEaseIntent, createAppActions } = await import('../src/app_actions.js');
  let pass = 0, fail = 0;
  const ok = (name, cond, detail = '') => { if (cond) { pass++; console.log('PASS', name, detail); } else { fail++; console.log('FAIL', name, detail); } };
  const cases = [
    ['打开网易云音乐，播放七里香', 'music_play', '七里香'], ['网易云搜周杰伦的晴天并播放', 'music_play', '周杰伦的晴天'],
    ['在网易云放首晴天', 'music_play', '晴天'], ['用网易云音乐搜索晴天', 'music_play', '晴天'], ['播放歌曲《晴天》', 'music_play', '晴天'],
    ['来一首周杰伦的晴天', 'music_play', '周杰伦的晴天'], ['我想听晴天', 'music_play', '晴天'], ['用网易云听周杰伦的晴天', 'music_play', '周杰伦的晴天'],
    ['暂停播放', 'music_pause'], ['网易云音乐暂停一下', 'music_pause'], ['继续播放', 'music_resume'], ['下一首', 'music_next'], ['上一首', 'music_previous'],
  ];
  for (const [s, kind, q] of cases) { const r = parseNetEaseIntent(s); ok('parse ' + s, !!r && r.kind === kind && (q === undefined || r.query === q), JSON.stringify(r)); }
  for (const s of ['打开网易云音乐', '播放音乐', '停止播放视频', '今天天气怎么样']) ok('not-match ' + s, parseNetEaseIntent(s) === null, JSON.stringify(parseNetEaseIntent(s)));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-app-actions-'));
  let searches = 0, opened = [], sent = [], running = true, failSearch = false;
  const fetchImpl = async (url) => { searches++; if (failSearch) throw new Error('offline'); const s = new URL(String(url)).searchParams.get('s'); assert(s === '七里香'); return { ok: true, json: async () => ({ result: { songs: [{ id: 186016, name: '七里香', artists: [{ name: '周杰伦' }], album: { name: '七里香' }, duration: 299000, alias: [] }] } }) }; };
  const t = { n: 1000 };
  const app = createAppActions({ stateDir: dir, pythonPath: 'python3', log: () => {}, fetchImpl, now: () => (t.n += 15), openSong: async (url) => { opened.push(url); return { ok: true }; }, isRunning: async () => running, sendMedia: async (cmd) => { sent.push(cmd); return { ok: true, command: cmd }; } });
  let r = await app.handle('打开网易云音乐，播放七里香'); ok('play ok', r.matched && r.ok && r.song.name === '七里香' && r.memoryHit === false, JSON.stringify(r));
  ok('play search once', searches === 1); ok('play deep link', opened.length === 1 && opened[0] === 'orpheus://song/186016/?autoplay=1', opened[0]);
  let r2 = await app.handle('放首七里香'); ok('play cached', r2.ok && r2.memoryHit === true && r2.song.id === '186016', JSON.stringify(r2)); ok('no second search', searches === 1); ok('no second open', opened.length === 2);
  ok('cache persisted', fs.existsSync(app._cachePath) && Object.keys(JSON.parse(fs.readFileSync(app._cachePath, 'utf8')).songs).length === 1);
  let p = await app.handle('暂停播放'); ok('pause', p.ok && p.command === 'pause', JSON.stringify(p));
  let n = await app.handle('下一首'); ok('next', n.ok && n.command === 'next', JSON.stringify(n));
  let prev = await app.handle('上一首'); ok('previous', prev.ok && prev.command === 'previous', JSON.stringify(prev));
  let play = await app.handle('继续播放'); ok('resume', play.ok && play.command === 'play', JSON.stringify(play));
  running = false; let np = await app.handle('暂停播放'); ok('not-running friendly', np.matched && np.ok === false && np.message.includes('还没打开'), JSON.stringify(np)); ok('no media call when closed', sent.length === 4);
  running = true; failSearch = true; let off = await app.handle('播放稻香'); ok('offline friendly', off.matched && off.ok === false && off.message.includes('没有连上'), JSON.stringify(off));

  // v0.12.2 主人声纹校验开关：默认开启、关闭绕过核验但保留档案、设置持久化。
  const { createSpeakerVerifier, SPEAKER_MODEL_VERSION, SPEAKER_DIM } = await import('../src/speaker.js');
  const spDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-speaker-gate-'));
  let sv = createSpeakerVerifier({ stateDir: spDir, pythonPath: '/nonexistent/python', log: () => {} });
  let st = sv.status();
  ok('speaker gate default on', st.enabled === true && st.enrolled === false && st.active === false, JSON.stringify(st));
  let ve = await sv.verify('x'); ok('speaker enabled requires enrollment', ve.ok === false && ve.code === 'not_enrolled', JSON.stringify(ve));
  let sf = sv.setEnabled(false);
  ok('speaker disable persists state', sf.ok && sf.enabled === false && sf.enrolled === false && sf.active === false, JSON.stringify(sf));
  const cfgPath = path.join(spDir, 'voiceprint', 'config.json');
  ok('speaker config private', fs.existsSync(cfgPath) && (fs.statSync(cfgPath).mode & 0o777) === 0o600, fs.existsSync(cfgPath) ? (fs.statSync(cfgPath).mode & 0o777).toString(8) : 'missing');
  let vb = await sv.verify('x'); ok('speaker disabled bypasses without model or profile', vb.ok === true && vb.match === true && vb.bypassed === true && vb.score === null, JSON.stringify(vb));
  const vec = Array.from({ length: SPEAKER_DIM }, (_, i) => (i === 0 ? 1 : 0));
  fs.writeFileSync(path.join(spDir, 'voiceprint', 'owner.json'), JSON.stringify({ version: 1, model: SPEAKER_MODEL_VERSION, dim: SPEAKER_DIM, vector: vec, createdAt: 1, updatedAt: 2 }));
  let sv2 = createSpeakerVerifier({ stateDir: spDir, pythonPath: '/nonexistent/python', log: () => {} });
  let st2 = sv2.status(); ok('speaker disabled survives restart and keeps profile', st2.enabled === false && st2.enrolled === true && st2.active === false, JSON.stringify(st2));
  let vb2 = await sv2.verify('x'); ok('speaker disabled still bypasses with profile', vb2.ok === true && vb2.bypassed === true && sv2.readProfile() !== null, JSON.stringify(vb2));
  let sa = sv2.setEnabled(true); ok('speaker reenable stays enrolled', sa.enabled === true && sa.enrolled === true && sa.active === true, JSON.stringify(sa));
  let vm = await sv2.verify('x'); ok('speaker reenabled invokes model path', vm.ok === false && vm.code === 'model_missing', JSON.stringify(vm));
  sv2.reset(); let sr = sv2.status(); ok('speaker clear keeps gate preference', sr.enrolled === false && sr.enabled === true && sr.active === false, JSON.stringify(sr));
  sv2.setEnabled(false); sv2.reset(); let sv3 = createSpeakerVerifier({ stateDir: spDir, pythonPath: '/nonexistent/python', log: () => {} }); let sr3 = sv3.status(); ok('speaker clear while off stays off', sr3.enrolled === false && sr3.enabled === false && sr3.active === false, JSON.stringify(sr3));
  ok('all done', fail === 0, `${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
