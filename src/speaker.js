import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

// CAM++ (3D-Speaker / sherpa-onnx). Cosine similarity threshold is deliberately
// conservative: unrelated speakers are rejected before wake/small-talk handling.
export const SPEAKER_MODEL_VERSION = 'campplus-zh-cn-16k-v1';
// 0.62 对真实麦克风、近距离小声、带一点环境伴奏的主人语音偏严；实测他人和合成音
// 通常低于 0.40，因此把默认阈值降到 0.55，兼顾只认主人和正常交流的召回率。
// 仍可用 BIGFISH_SPEAKER_THRESHOLD 显式覆盖；旧档案里记录的过严阈值不再锁死新默认。
export const SPEAKER_THRESHOLD = Number(process.env.BIGFISH_SPEAKER_THRESHOLD || 0.55);
export const SPEAKER_DIM = 192;
export const SPEAKER_MIN_SECONDS = 1.2;

export function normalizedVec(v) {
  if (!Array.isArray(v) || !v.length || v.some((x) => !Number.isFinite(Number(x)))) return null;
  const a = v.map(Number);
  const norm = Math.hypot(...a);
  return norm > 1e-9 ? a.map((x) => x / norm) : null;
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return -1;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

export function createSpeakerVerifier({ stateDir, pythonPath, log = () => {} }) {
  const dir = path.join(stateDir, 'voiceprint');
  const profilePath = path.join(dir, 'owner.json');
  const configPath = path.join(dir, 'config.json');
  const modelPath = path.join(stateDir, 'models', 'speaker', 'campplus_zh_cn_16k.onnx');
  // 「声纹校验」开关独立于声纹档案保存：关闭只绕过核验、不删除已录入的主人声纹，
  // 重新开启后立即恢复只认主人；配置文件缺失或损坏时回到安全的默认值（开启）。
  function isEnabled() {
    try {
      const c = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return !(c && c.enabled === false);
    } catch { return true; }
  }
  function readProfile() {
    try {
      const p = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
      const vector = normalizedVec(p.vector);
      if (!vector || vector.length !== SPEAKER_DIM || p.model !== SPEAKER_MODEL_VERSION) return null;
      return { vector, dim: vector.length, model: p.model, createdAt: p.createdAt || 0, updatedAt: p.updatedAt || p.createdAt || 0, threshold: SPEAKER_THRESHOLD };
    } catch { return null; }
  }
  function status() {
    const p = readProfile();
    const enabled = isEnabled();
    return { ok: true, enrolled: !!p, enabled, active: !!p && enabled, dim: p ? p.dim : SPEAKER_DIM, createdAt: p ? p.createdAt : 0, updatedAt: p ? p.updatedAt : 0, threshold: p ? p.threshold : SPEAKER_THRESHOLD, modelReady: fs.existsSync(modelPath), model: SPEAKER_MODEL_VERSION };
  }
  function setEnabled(enabled) {
    const on = enabled === true;
    fs.mkdirSync(dir, { recursive: true });
    const tmp = configPath + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, enabled: on, updatedAt: Date.now() }), { mode: 0o600 });
    fs.renameSync(tmp, configPath);
    log('speaker gate', on ? 'enabled' : 'disabled');
    return status();
  }
  function embed(audioDataUrl) {
    return new Promise((resolve) => {
      if (!fs.existsSync(modelPath)) return resolve({ ok: false, error: '声纹模型文件不存在，请重新安装插件。', code: 'model_missing' });
      if (!fs.existsSync(pythonPath)) return resolve({ ok: false, error: '本地声纹运行环境尚未就绪。', code: 'python_missing' });
      if (typeof audioDataUrl !== 'string' || audioDataUrl.length < 100 || audioDataUrl.length > 12 * 1024 * 1024) return resolve({ ok: false, error: '录音数据无效或过长。', code: 'bad_audio' });
      const worker = path.join(path.dirname(new URL(import.meta.url).pathname), 'speaker_worker.py');
      const child = spawn(pythonPath, [worker], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '', err = '', done = false;
      const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve(r); };
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish({ ok: false, error: '声纹分析超时，请重试。', code: 'timeout' }); }, 20000);
      child.on('error', (e) => finish({ ok: false, error: '声纹引擎启动失败：' + e.message, code: 'spawn_error' }));
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.stderr.on('data', (d) => { if (err.length < 4000) err += d.toString(); });
      child.on('close', (code) => {
        try {
          const lines = out.trim().split(/\r?\n/); const j = JSON.parse(lines[lines.length - 1]);
          if (!j.ok) return finish(j);
          const vector = normalizedVec(j.embedding);
          if (!vector || vector.length !== SPEAKER_DIM) return finish({ ok: false, error: '声纹维度异常，请重试。', code: 'bad_embedding' });
          if (Number(j.seconds) < SPEAKER_MIN_SECONDS) return finish({ ok: false, error: '录音太短，请持续说 2–3 秒。', code: 'audio_too_short' });
          finish({ ok: true, vector, dim: vector.length, seconds: Number(j.seconds) || 0 });
        } catch { log('speaker worker failed', code, String(err || out).slice(0, 600)); finish({ ok: false, error: '声纹分析失败：' + String(err || out || 'no output').trim().split('\n').slice(-1)[0].slice(0, 160), code: 'worker_failed' }); }
      });
      child.stdin.end(JSON.stringify({ audio: audioDataUrl, model: modelPath }));
    });
  }
  async function enroll(audioDataUrl) {
    const r = await embed(audioDataUrl);
    if (!r.ok) return r;
    fs.mkdirSync(dir, { recursive: true });
    const old = readProfile();
    const now = Date.now();
    const profile = { version: 1, model: SPEAKER_MODEL_VERSION, dim: r.dim, vector: r.vector.map((v) => Number(v.toFixed(7))), threshold: SPEAKER_THRESHOLD, createdAt: old ? old.createdAt : now, updatedAt: now };
    const tmp = profilePath + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(profile), { mode: 0o600 });
    fs.renameSync(tmp, profilePath);
    log('voiceprint enrolled', 'dim=' + r.dim, 'seconds=' + r.seconds);
    return { ok: true, enrolled: true, dim: r.dim, createdAt: profile.createdAt, updatedAt: now, threshold: SPEAKER_THRESHOLD, seconds: r.seconds };
  }
  async function verify(audioDataUrl) {
    if (!isEnabled()) return { ok: true, match: true, bypassed: true, disabled: true, score: null, threshold: SPEAKER_THRESHOLD, seconds: 0 };
    const p = readProfile();
    if (!p) return { ok: false, error: '还没有录入主人的声纹。', code: 'not_enrolled' };
    const r = await embed(audioDataUrl);
    if (!r.ok) {
      if (r.code !== 'not_enrolled') log('speaker verify error', r.code || 'failed', r.error || '');
      return r;
    }
    const score = cosine(p.vector, r.vector);
    const threshold = SPEAKER_THRESHOLD;
    const match = score >= threshold;
    // 只记录分数、阈值和时长，不记录原始音频或声纹向量；方便在 host.log 里定位误拒/误放行。
    log('speaker verify', match ? 'pass' : 'reject', 'score=' + score.toFixed(4), 'threshold=' + threshold.toFixed(2), 'seconds=' + r.seconds.toFixed(2));
    return { ok: true, match, score: Number(score.toFixed(4)), threshold, margin: Number((score - threshold).toFixed(4)), seconds: r.seconds };
  }
  return { status, setEnabled, enroll, verify, reset: () => { try { fs.rmSync(profilePath, { force: true }); } catch {} }, readProfile, modelPath };
}
