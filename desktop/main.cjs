/* 大肥鱼语音助手 · 独立桌面悬浮图标（透明、置顶、可拖动、独立气泡）。
 * 由插件 Host 用 dsh-pet 同款 Electron 二进制按需拉起；本机仅监听 127.0.0.1 随机端口，Bearer token 鉴权。
 * 不依赖 DSH 窗口：最小化/切走 DSH 后仍在桌面显示。 */
'use strict';
const { app, BrowserWindow, screen, ipcMain, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');

const VERSION = '0.9.2';
const DATA_DIR = process.env.BIGFISH_DESKTOP_DATA_DIR || path.join(os.homedir(), '.dsh', 'bigfish-voice', 'desktop');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch { /* ignore */ }
app.setPath('userData', DATA_DIR);
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.setName('BigFish Voice Desktop');

const ORB = 76, ORB_CSS = 72, ORB_EDGE = 2;
// 透明窗口四周留出足够空间，让 CSS 的柔和投影与呼吸光环完整衰减，避免被矩形窗口边界裁成“方框”。
const ORB_GLOW = 40, ORB_WIN = ORB + ORB_GLOW * 2;
const BUB_W = 320, BUB_H = 260;
const STATE_FILE = path.join(DATA_DIR, 'window-state.json');
let orbWin = null, bubbleWin = null, server = null, token = '';
let clickSeq = 0, lastState = { mood: 'sleep', bubble: '', phase: 'off', talk: 0, version: VERSION };
let pos = null, running = false;

function workAreaFor(x, y) { return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea; }
function clampPos(x, y) {
  const wa = workAreaFor(x + ORB / 2, y + ORB / 2);
  // 逻辑坐标仍指向 76px 圆图标；额外把整扇带透明光晕留白的窗口一起限制在工作区内，避免系统把窗口往屏内推导致头像错位。
  return { x: Math.round(Math.max(wa.x + ORB_GLOW, Math.min(x, wa.x + wa.width - ORB - ORB_GLOW))), y: Math.round(Math.max(wa.y + ORB_GLOW, Math.min(y, wa.y + wa.height - ORB - ORB_GLOW))) };
}
function loadPos() {
  try { const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); if (Number.isFinite(s.x) && Number.isFinite(s.y)) return clampPos(s.x, s.y); } catch { /* first run */ }
  const wa = screen.getPrimaryDisplay().workArea;
  return clampPos(wa.x + wa.width - ORB - 26, wa.y + wa.height - ORB - 206);
}
function savePos() { try { fs.writeFileSync(STATE_FILE, JSON.stringify({ ...pos, updatedAt: new Date().toISOString() }, null, 2)); } catch { /* ignore */ } }
function baseWebPrefs() {
  return { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false, webSecurity: true };
}
function createOrb() {
  orbWin = new BrowserWindow({ width: ORB_WIN, height: ORB_WIN, x: Math.round(pos.x - ORB_GLOW), y: Math.round(pos.y - ORB_GLOW), transparent: true, backgroundColor: '#00000000', frame: false, resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false, show: false, title: '大肥鱼', webPreferences: baseWebPrefs() });
  orbWin.setAlwaysOnTop(true, 'floating'); orbWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  try { orbWin.setIgnoreMouseEvents(true, { forward: true }); } catch { /* ignore */ }
  orbWin.loadFile(path.join(__dirname, 'orb.html'));
  orbWin.webContents.on('did-finish-load', () => { try { orbWin.webContents.send('desktop:state', { ...lastState, placement: placementFor() }); } catch { /* ignore */ } });
  orbWin.once('ready-to-show', () => { if (lastState.showOrb === false) return; try { orbWin.showInactive(); } catch { orbWin.show(); } });
  orbWin.on('closed', () => { orbWin = null; });
}
function createBubble() {
  bubbleWin = new BrowserWindow({ width: BUB_W, height: BUB_H, transparent: true, backgroundColor: '#00000000', frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false, show: false, title: '大肥鱼气泡', webPreferences: baseWebPrefs() });
  bubbleWin.setAlwaysOnTop(true, 'floating'); bubbleWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  try { bubbleWin.setIgnoreMouseEvents(true, { forward: true }); } catch { /* ignore */ }
  bubbleWin.loadFile(path.join(__dirname, 'bubble.html'));
  bubbleWin.webContents.on('did-finish-load', () => { layoutBubble(); pushState(); bubbleShow(); });
  bubbleWin.on('closed', () => { bubbleWin = null; });
}
function placementFor() {
  const cx = pos.x + ORB / 2, cy = pos.y + ORB / 2, wa = workAreaFor(cx, cy);
  return (cy > wa.y + wa.height * 0.52) ? 'above' : (wa.bottom - pos.y >= BUB_H + 20 ? 'below' : 'above');
}
function layoutBubble() {
  if (!bubbleWin || bubbleWin.isDestroyed()) return;
  const place = placementFor(); const cx = pos.x + ORB / 2, cy = pos.y + ORB / 2; const wa = workAreaFor(cx, cy);
  let wx = Math.round(cx - BUB_W / 2); wx = Math.max(wa.x, Math.min(wx, wa.x + wa.width - BUB_W));
  let wy, tailX = Math.round(cx - wx), tailY = 0;
  if (place === 'above') {
    wy = Math.round(pos.y - 246); wy = Math.max(wa.y, Math.min(wy, wa.y + wa.height - BUB_H));
    tailX = Math.max(34, Math.min(BUB_W - 34, tailX)); tailY = Math.round(pos.y - wy);
  } else {
    wy = Math.round(pos.y + ORB + 10 - 26); wy = Math.min(wy, wa.y + wa.height - BUB_H); wy = Math.max(wa.y, wy);
    tailX = Math.max(34, Math.min(BUB_W - 34, tailX)); tailY = Math.round(pos.y + ORB - wy);
  }
  bubbleWin.setBounds({ x: wx, y: wy, width: BUB_W, height: BUB_H });
  bubbleWin.webContents.send('desktop:layout', { placement: place, tailX, tailY });
  bubbleWin.webContents.send('desktop:state', { ...lastState, placement: place });
}
function pushState() {
  if (!orbWin || orbWin.isDestroyed()) return;
  orbWin.webContents.send('desktop:state', { ...lastState, placement: placementFor() });
  if (bubbleWin && !bubbleWin.isDestroyed()) { bubbleWin.webContents.send('desktop:state', { ...lastState, placement: placementFor() }); bubbleShow(); }
}
function bubbleShow() {
  if (!bubbleWin || bubbleWin.isDestroyed()) return;
  if (lastState.showOrb !== false && lastState.bubble) { layoutBubble(); if (!bubbleWin.isVisible()) { try { bubbleWin.showInactive(); } catch { bubbleWin.show(); } } } else if (bubbleWin.isVisible()) bubbleWin.hide();
}
function sanitizeState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const allowed = new Set(['off', 'sleep', 'standby', 'listening', 'recognizing', 'thinking', 'speaking', 'live', 'needs', 'error', 'idle', 'pet']);
  const mood = allowed.has(s.mood) ? s.mood : 'sleep';
  const phase = allowed.has(s.phase) ? s.phase : mood;
  const bubble = typeof s.bubble === 'string' ? s.bubble.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 220) : '';
  const talk = Number.isFinite(Number(s.talk)) ? Math.max(0, Math.min(1, Number(s.talk))) : 0;
  return { mood, phase, talk, bubble, name: String(s.name || '大肥鱼').slice(0, 24), version: String(s.version || VERSION).slice(0, 24), awake: !!s.awake, enabled: !!s.enabled, speaking: !!s.speaking, showOrb: s.showOrb !== false };
}
function startServer() {
  token = crypto.randomBytes(24).toString('hex');
  server = http.createServer((req, res) => {
    const origin = String(req.headers.origin || '');
    const allowOrigin = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) ? origin : '';
    const json = (code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); if (allowOrigin) { res.setHeader('Access-Control-Allow-Origin', allowOrigin); res.setHeader('Vary', 'Origin'); } res.end(JSON.stringify(obj)); };
    if (req.method === 'OPTIONS') { res.statusCode = 204; if (allowOrigin) { res.setHeader('Access-Control-Allow-Origin', allowOrigin); res.setHeader('Vary', 'Origin'); } res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.setHeader('Access-Control-Max-Age', '600'); res.end(); return; }
    const auth = String(req.headers.authorization || '');
    if (auth !== 'Bearer ' + token) return json(401, { ok: false });
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && u.pathname === '/ping') return json(200, { ok: true, app: 'bigfish-voice-desktop', version: VERSION, pid: process.pid });
    if (req.method === 'GET' && u.pathname === '/state') return json(200, { ok: true, clickSeq, state: lastState, pos, placement: placementFor(), orbVisible: !!(orbWin && orbWin.isVisible()), bubbleVisible: !!(bubbleWin && bubbleWin.isVisible()), orbBounds: orbWin && !orbWin.isDestroyed() ? orbWin.getBounds() : null, glowPad: ORB_GLOW, winSize: ORB_WIN });
    if (req.method === 'POST' && u.pathname === '/state') {
      let body = ''; let tooBig = false;
      req.on('data', (c) => { body += c; if (body.length > 65536) { tooBig = true; req.destroy(); } });
      req.on('end', () => {
        if (tooBig) return;
        try {
          lastState = { ...sanitizeState(JSON.parse(body)), version: VERSION };
          if (lastState.showOrb === false) {
            if (bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()) bubbleWin.hide();
            if (orbWin && !orbWin.isDestroyed() && orbWin.isVisible()) orbWin.hide();
          } else if (orbWin && !orbWin.isDestroyed() && !orbWin.isVisible()) {
            try { orbWin.showInactive(); } catch { orbWin.show(); }
          }
          pushState();
        } catch { /* ignore malformed */ }
        json(200, { ok: true, clickSeq, version: VERSION, pos, placement: placementFor(), orbVisible: !!(orbWin && !orbWin.isDestroyed() && orbWin.isVisible()), bubbleVisible: !!(bubbleWin && !bubbleWin.isDestroyed() && bubbleWin.isVisible()) });
      });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/hide') { lastState = { ...lastState, bubble: '' }; pushState(); return json(200, { ok: true }); }
    if (req.method === 'POST' && u.pathname === '/quit') { json(200, { ok: true }); setTimeout(shutdown, 80); return; }
    return json(404, { ok: false });
  });
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    process.stdout.write('BIGFISH_DESKTOP_READY ' + JSON.stringify({ port, token, pid: process.pid, version: VERSION, dataDir: DATA_DIR }) + '\n');
  });
}
function shutdown() { running = false; try { if (server) server.close(); } catch { /* ignore */ } try { if (bubbleWin && !bubbleWin.isDestroyed()) bubbleWin.destroy(); } catch { /* ignore */ } try { if (orbWin && !orbWin.isDestroyed()) orbWin.destroy(); } catch { /* ignore */ } app.quit(); }

app.whenReady().then(() => {
  running = true;
  try { if (app.dock) app.dock.hide(); } catch { /* ignore */ }
  pos = loadPos();
  createOrb(); createBubble();
  ipcMain.handle('desktop:orb-svg', () => { try { return fs.readFileSync(path.join(__dirname, 'orb.svg'), 'utf8'); } catch { return ''; } });
  ipcMain.on('desktop:set-interactive', (_e, on) => { if (orbWin && !orbWin.isDestroyed()) { try { orbWin.setIgnoreMouseEvents(!on, { forward: true }); } catch { /* ignore */ } } });
  ipcMain.on('desktop:drag-by', (_e, dx, dy) => { if (!pos || !Number.isFinite(dx) || !Number.isFinite(dy)) return; const nx = clampPos(pos.x + dx, pos.y + dy); pos = nx; if (orbWin && !orbWin.isDestroyed()) orbWin.setPosition(Math.round(pos.x - ORB_GLOW), Math.round(pos.y - ORB_GLOW)); layoutBubble(); });
  ipcMain.on('desktop:drag-end', () => { if (pos) savePos(); layoutBubble(); });
  ipcMain.on('desktop:click', () => { clickSeq += 1; layoutBubble(); });
  ipcMain.on('desktop:ready', () => { try { if (orbWin) orbWin.webContents.send('desktop:state', { ...lastState, placement: placementFor() }); } catch { /* ignore */ } layoutBubble(); });
  startServer();
  // 宿主退出后 watchdog：避免遗留孤儿桌面悬浮窗
  const hostPid = Number(process.env.BIGFISH_HOST_PID || 0);
  if (hostPid > 0) setInterval(() => { try { process.kill(hostPid, 0); } catch { shutdown(); } }, 4000).unref?.();
});
app.on('window-all-closed', (e) => { if (running) { /* keep alive if one window lost; only shutdown explicitly */ } });
app.on('before-quit', () => { running = false; });
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
