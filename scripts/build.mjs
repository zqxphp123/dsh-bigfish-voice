#!/usr/bin/env node
/**
 * 构建：把 src/ 下的源码 + assets/ 下的鲸鱼女仆角色素材，内联为可直接加载的根目录 index.js / client.js。
 * 用法：node scripts/build.mjs [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const pkg = JSON.parse(read('package.json'));
const checkOnly = process.argv.includes('--check');

function renderClient() {
  let src = read('src/client.js');
  const svg = read('assets/mascot.svg').trim();
  const orbSvg = read('assets/orb.svg').trim();
  const sleepVideo = fs.readFileSync(path.join(root, 'assets/sleeping.webm')).toString('base64');
  // 环境降噪：GTCRN 神经网络人声增强（16k/48k），运行时随 client.js 内联，不在安装后联网下载。
  const gtcrnWorklet = read('vendor/gtcrn/workletProcessor.js');
  const gtcrnWasmB64 = fs.readFileSync(path.join(root, 'vendor/gtcrn/gtcrn.wasm')).toString('base64');
  for (const token of ['__BIGFISH_MASCOT_SVG__', '__BIGFISH_ORB_SVG__', '__BIGFISH_SLEEP_VIDEO_B64__', '__BIGFISH_GTCRN_WORKLET__', '__BIGFISH_GTCRN_WASM_B64__']) {
    if (!src.includes(token)) throw new Error('src/client.js 缺少 ' + token + ' 占位符');
  }
  // 用函数替换，避免素材中的 `$&`/`$1` 之类字符被 String.replace 当作替换模式。
  src = src.replace('__BIGFISH_VERSION__', () => JSON.stringify(pkg.version))
    .replace('__BIGFISH_MASCOT_SVG__', () => JSON.stringify(svg))
    .replace('__BIGFISH_ORB_SVG__', () => JSON.stringify(orbSvg))
    .replace('__BIGFISH_SLEEP_VIDEO_B64__', () => sleepVideo)
    .replace('__BIGFISH_GTCRN_WORKLET__', () => JSON.stringify(gtcrnWorklet))
    .replace('__BIGFISH_GTCRN_WASM_B64__', () => JSON.stringify(gtcrnWasmB64));
  if (!src.includes(`id: '${pkg.name}'`)) throw new Error(`client 注册 id 与 package.json name (${pkg.name}) 不一致`);
  for (const token of ['__BIGFISH_MASCOT_SVG__', '__BIGFISH_ORB_SVG__', '__BIGFISH_SLEEP_VIDEO_B64__', '__BIGFISH_GTCRN_WORKLET__', '__BIGFISH_GTCRN_WASM_B64__', '__BIGFISH_VERSION__']) if (src.includes(token)) throw new Error('仍有未替换的占位符: ' + token);
  return src;
}
function renderHost() {
  const src = read('src/index.js');
  if (!src.includes("export const version = PKG.version")) throw new Error('src/index.js 未导出动态版本号');
  return src;
}
const outputs = {
  'client.js': renderClient(), 'index.js': renderHost(), 'workflows.js': read('src/workflows.js'),
  'app_actions.js': read('src/app_actions.js'), 'speaker.js': read('src/speaker.js'),
  'speaker_worker.py': read('src/speaker_worker.py'), 'media_control.py': read('src/media_control.py'),
  'desktop/orb.svg': read('assets/orb.svg'),
};
const stale = [];
for (const [name, content] of Object.entries(outputs)) {
  const target = path.join(root, name);
  const old = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  if (old !== content) {
    if (checkOnly) stale.push(name);
    else { fs.writeFileSync(target, content); console.log(`[build] 已生成 ${name} (${(Buffer.byteLength(content) / 1024).toFixed(1)} KB)`); }
  }
}
if (checkOnly) {
  if (stale.length) { console.error('[build] 产物不是最新：' + stale.join(', ')); process.exit(1); }
  console.log('[build] 产物是最新的');
} else if (!stale.length) console.log('[build] 无变化');
