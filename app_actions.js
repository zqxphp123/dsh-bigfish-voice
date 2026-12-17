import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';

export const NETEASE_API = 'https://music.163.com/api/search/get/web';

function tidyQuery(q) {
  let s = String(q || '').replace(/^[\s：:，,]+|[\s。！？!?，,；;～~]+$/g, '').trim();
  s = s.replace(/^(?:一首|首|歌曲|曲子|音乐|歌|一下|那首|那个)\s*/u, '').trim();
  s = s.replace(/(?:这首歌|这首|歌曲|的歌|吧|好吗|好不好|可以吗)$/u, '').trim();
  s = s.replace(/^[《“"「『]+|[》”"」』]+$/g, '').trim();
  return s.slice(0, 80);
}

/** Parse deterministic NetEase actions without an LLM. */
export function parseNetEaseIntent(raw) {
  let text = String(raw || '').replace(/[，。！？!?,.;；~～\s]+/g, ' ').trim();
  if (!text) return null;
  const p = '(?:请|麻烦你?|请帮我|帮我|帮忙|给我|你帮我|快点儿?|赶紧|马上|现在)?\\s*';
  const tail = '(?:吧|好吗|好不好|可以吗|谢谢|一下)?';
  if (/^(?:把)?(?:音乐|歌|歌曲|网易云(?:音乐)?)?\s*(?:暂停|暂停播放|停一下|别放了|停止播放)\s*(?:一下|音乐|歌曲|吧)?$/u.test(text)
      || /(?:网易云(?:音乐)?).{0,6}(?:暂停|暂停播放|停一下|别放了)/u.test(text)) return { kind: 'music_pause' };
  if (/^(?:继续播放|继续放(?:音乐|歌)?|恢复播放|接着播放|接着放|把音乐放起来|继续听歌?)\s*(?:吧|一下)?$/u.test(text)
      || /(?:网易云(?:音乐)?).{0,6}(?:继续播放|恢复播放|继续放|接着播放)/u.test(text)) return { kind: 'music_resume' };
  if (/^(?:下一首|下一曲|下一首歌?|切歌|换一首歌?|换首|跳过这?首|下首歌?)\s*(?:吧)?$/u.test(text)) return { kind: 'music_next' };
  if (/^(?:上一首|上一曲|上一首歌?|前一首|前首歌?|返回上一首)\s*(?:吧)?$/u.test(text)) return { kind: 'music_previous' };
  // Explicit NetEase scope: 用网易云音乐搜索晴天 / 网易云搜晴天并播放 / 在网易云放首晴天
  let m = text.match(/^(?:请|麻烦|帮我|麻烦帮我|请你|帮忙)?\s*(?:用|在|打开)?\s*(?:网易云音乐|网易云)\s*(?:里|上面|上|里面)?\s*(.*)$/u);
  if (m) {
    let rest = m[1].trim().replace(/^(?:帮我|给我|请|想听|我要听|我要|我想听)\s*/u, '').trim();
    if (!rest) return null; // just "打开网易云音乐" belongs to app launch
    if (/^(?:暂停|继续播放|恢复播放|下一首|切歌|上一首)/u.test(rest)) return null;
    rest = rest.replace(/^(?:搜索|搜一下|搜一搜|搜搜|搜|查找|找一下|找|点播)(?:一下)?\s*(?:歌曲|音乐|歌)?\s*/u, '')
               .replace(/^(?:播放|播|放一下|放一首|放首|放|听一下|听听|听|来一首|来首)(?:一下)?\s*(?:歌曲|音乐|歌)?\s*/u, '');
    rest = rest.replace(/(?:然后|再|并)?\s*(?:帮我)?\s*(?:播放|放一下|放出来|听起来|听一下)?\s*(?:吧|好吗|可以吗)?$/u, '').trim();
    const q = tidyQuery(rest);
    if (q && !/^(?:音乐|歌曲|歌|点什么|一些歌|首歌)$/.test(q)) return { kind: 'music_play', query: q };
    return null;
  }
  // Unscoped but unambiguous playback phrasing: 播放歌曲《晴天》 / 来一首周杰伦的晴天 / 我想听晴天
  if (/(?:网易|网易云)/.test(text)) return null;
  m = text.match(/^(?:我想听|我要听|想听|请播放|播放歌曲|播放|放一首|放首|来一首|来首歌?|点播|听一下|听听)\s*[《“"]?\s*(.+)$/u);
  if (m) {
    let q = m[1].trim();
    if (/^(?:音乐|歌曲|歌|一首歌|首歌|点什么|一些歌)$/.test(q)) return null;
    // reject obvious non-music playback (video/PPT etc.) unless song word is present
    if (!/^(?:我想听|我要听|想听|请播放|播放歌曲|播放|放一首|放首|来一首|来首歌?|点播|听一下|听听)/u.test(text) || /(?:视频|电影|电视|ppt|幻灯片|录音|语音|动画)/i.test(q)) return null;
    q = tidyQuery(q.replace(/(?:这首歌|这首|歌曲|的歌)$/u, ''));
    if (q) return { kind: 'music_play', query: q };
  }
  return null;
}

export function createAppActions({ stateDir, pythonPath, playAppId = 'neteasmusic', log = () => {}, fetchImpl = (...a) => fetch(...a), openSong = null, isRunning = null, sendMedia = null, now = () => Date.now() }) {
  const memDir = path.join(stateDir, 'app-memory');
  const cachePath = path.join(memDir, 'netease-songs.json');
  let cache = { version: 1, songs: {} };
  try { const p = JSON.parse(fs.readFileSync(cachePath, 'utf8')); if (p && p.songs && typeof p.songs === 'object') cache = p; } catch {}
  function persist() { try { fs.mkdirSync(memDir, { recursive: true }); const tmp = cachePath + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(cache, null, 2)); fs.renameSync(tmp, cachePath); } catch (e) { log('song memory save failed', String(e.message || e)); } }
  const keyOf = (q) => String(q || '').toLowerCase().replace(/[\s《》“”"'「」『』《》]+/g, '').trim();
  function spawnOpen(url) {
    return new Promise((resolve) => {
      try {
        const child = spawn('/usr/bin/open', [url], { stdio: 'ignore' });
        child.once('error', (e) => resolve({ ok: false, error: e.message }));
        child.once('exit', (code) => resolve({ ok: code === 0, code }));
      } catch (e) { resolve({ ok: false, error: e.message }); }
    });
  }
  function defaultRunning() {
    return new Promise((resolve) => {
      try { execFile('/usr/bin/pgrep', ['-x', 'NeteaseMusic'], { timeout: 1500 }, (err, out) => resolve(!err && String(out).trim().length > 0)); } catch { resolve(false); }
    });
  }
  function defaultSend(cmd) {
    return new Promise((resolve) => {
      try {
        execFile(pythonPath, [path.join(path.dirname(new URL(import.meta.url).pathname), 'media_control.py'), cmd], { timeout: 4000 }, (err, out) => {
          if (err) return resolve({ ok: false, error: err.message });
          try { resolve(JSON.parse(String(out).trim().split('\n').pop())); } catch { resolve({ ok: false, error: 'bad media response' }); }
        });
      } catch (e) { resolve({ ok: false, error: e.message }); }
    });
  }
  async function search(query) {
    const params = new URLSearchParams({ s: query, type: '1', limit: '20', offset: '0' });
    const res = await fetchImpl(NETEASE_API + '?' + params.toString(), { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124 Safari/537.36', Referer: 'https://music.163.com/' }, signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const songs = Array.isArray(j && j.result && j.result.songs) ? j.result.songs : [];
    const valid = songs.filter((s) => s && s.id && s.name);
    // 免费搜索会混入翻唱/伴奏/加速版：优先纯歌名和点名歌手，避开明显改编版。
    const key = (v) => String(v || '').toLowerCase().replace(/[\s·・,，.。!！?？'"“”‘’《》<>()（）\[\]【】]/g, '');
    const qk = key(query);
    const rank = (s) => {
      const name = String(s.name), artist = (Array.isArray(s.artists) ? s.artists.map((a) => a && a.name || '').join('/') : '');
      const base = key(name.replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, ''));
      let score = 0;
      if (base && base === qk) score += 120; else if (base && qk.includes(base)) score += 60;
      if (key(artist).length >= 2 && qk.includes(key(artist))) score += 100;
      if (/(?:伴奏|钢琴|纯音乐|轻音乐|吉他|古筝|翻奏|翻唱|铃声|片段|串烧|DJ|加速|降速|慢摇|0\.\d+x|1\.\d+x|热播|BGM)/i.test(name) && !/(?:伴奏|钢琴|纯音乐|轻音乐|吉他|古筝|翻奏|翻唱|铃声|片段|串烧|DJ|加速|降速|慢摇|BGM)/i.test(query)) score -= 90;
      if (/[（(\[【](?:女声|男声|童声|烟嗓|氧气|治愈|氛围|现场|live|mv|remix|原唱)/i.test(name) && !/(?:女声|男声|童声|烟嗓|现场|live|mv|remix)/i.test(query)) score -= 45;
      return score;
    };
    const ranked = valid.map((s, i) => ({ s, i })).sort((a, b) => rank(b.s) - rank(a.s) || a.i - b.i).slice(0, 3).map((x) => x.s);
    return ranked.map((s) => ({ id: String(s.id), name: String(s.name), artist: (Array.isArray(s.artists) ? s.artists.map((a) => a && a.name).filter(Boolean).join(' / ') : '') || '未知歌手', album: s.album && s.album.name || '', duration: Number(s.duration) || 0, alias: Array.isArray(s.alias) ? s.alias.filter(Boolean).slice(0, 3) : [] }));
  }
  function findCached(query) {
    const k = keyOf(query); if (!k) return null;
    const direct = cache.songs[k]; if (direct && direct.id) return direct;
    for (const v of Object.values(cache.songs)) {
      if (!v || !v.id) continue;
      const names = [v.query, v.name, v.artist, ...(v.alias || [])].map(keyOf);
      if (names.includes(k)) return v;
    }
    return null;
  }
  async function playMusic(query) {
    const k = keyOf(query); const t0 = now();
    let song = findCached(query); let memoryHit = !!song;
    const timings = {};
    if (!song) {
      const tSearch = now(); let found;
      try { found = await search(query); } catch (e) { log('netease search failed', String(e.message || e)); return { matched: true, ok: false, engine: 'netease-direct', message: `网易云搜索暂时没有连上，稍后再试一次吧。（${String(e.message || e).slice(0, 80)}）` }; }
      timings.searchMs = now() - tSearch;
      if (!found || !found.length) return { matched: true, ok: false, engine: 'netease-direct', message: `网易云上没有搜到「${query}」，换个歌名或加上歌手再试试吧。` };
      const top = found[0];
      song = { query, id: top.id, name: top.name, artist: top.artist, album: top.album, duration: top.duration, alias: top.alias, createdAt: now(), lastUsedAt: now(), useCount: 0 };
    }
    const url = `orpheus://song/${encodeURIComponent(song.id)}/?autoplay=1`;
    const tOpen = now();
    const opened = openSong ? await openSong(url) : await spawnOpen(url);
    timings.openMs = now() - tOpen;
    if (!opened || opened.ok === false) { log('netease open failed', JSON.stringify(opened || null)); return { matched: true, ok: false, engine: 'netease-direct', message: '网易云音乐没有成功拉起来，请检查应用是否安装。' }; }
    cache.songs[k] = { ...(cache.songs[k] || {}), ...song, query, cached: true, lastUsedAt: now(), useCount: ((cache.songs[k] && cache.songs[k].useCount) || 0) + 1 };
    persist();
    const wallMs = now() - t0;
    log('app action', 'music-play', query, 'song=' + song.name, 'remembered=' + memoryHit, 'wallMs=' + wallMs);
    return { matched: true, ok: true, engine: 'netease-direct', memoryHit, song: { id: song.id, name: song.name, artist: song.artist }, timings: { ...timings, wallMs }, message: `好，马上帮你播放${song.name}${song.artist && song.artist !== '未知歌手' ? ' - ' + song.artist : ''}～` };
  }
  async function controlMusic(kind) {
    const cmd = kind === 'music_pause' ? 'pause' : kind === 'music_resume' ? 'play' : kind === 'music_next' ? 'next' : 'previous';
    const t0 = now();
    const running = isRunning ? await isRunning() : await defaultRunning();
    if (!running) return { matched: true, ok: false, engine: 'media-remote', message: '网易云音乐现在还没打开，先喊一声「大肥鱼，打开网易云音乐」吧。' };
    const rr = sendMedia ? await sendMedia(cmd) : await defaultSend(cmd);
    const wallMs = now() - t0; log('app action', kind, JSON.stringify(rr), 'wallMs=' + wallMs);
    if (!rr || rr.ok === false) return { matched: true, ok: false, engine: 'media-remote', wallMs, message: rr && rr.error ? '播放控制没成功：' + String(rr.error).slice(0, 80) : '音乐控制没有生效，可能网易云还没在播放哦。' };
    const reply = cmd === 'pause' ? '好，已经帮你暂停音乐啦。' : cmd === 'play' ? '好，音乐继续播放啦。' : cmd === 'next' ? '好，下一首。' : '好，切回上一首。';
    return { matched: true, ok: true, engine: 'media-remote', command: cmd, wallMs, message: reply };
  }
  async function handle(text) {
    const intent = parseNetEaseIntent(text);
    if (!intent) return { matched: false };
    if (intent.kind === 'music_play') return playMusic(intent.query);
    return controlMusic(intent.kind);
  }
  return { handle, parse: parseNetEaseIntent, memory: () => ({ file: cachePath, songs: Object.keys(cache.songs).length }), _cachePath: cachePath };
}
