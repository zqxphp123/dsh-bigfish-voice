/**
 * 大肥鱼语音助手 · Client 半（DSH Web）
 *
 * 在页面右下角挂一个浮球 + 控制面板（Shadow DOM 隔离样式）。
 * 浏览器端完成：麦克风采集 → 自适应 VAD 断句 → 调桌宠 /voice/hear 识别 → 唤醒词“大肥鱼” →
 * 调本插件 Host 路由 /bigfish-voice/command 让 DSH 专属会话执行 →
 * 轮询结果 → 调桌宠 /broadcast 弹气泡 + /voice/speak 合成并播放语音。
 */
window.__ModuleLoader__.load({
  id: 'dsh-bigfish-voice',
  factory() {
    const API = '/bigfish-voice';
    const PET = '/dsh-pet-7340';
    const PET_ID = 'main';
    const TTS_FALLBACK = 'edge/zh-CN-XiaoyiNeural';
    const DEFAULT_NAME = '大肥鱼';
    const DEFAULT_WAKE_WORDS = ['大肥鱼', '大肥魚', '大飞鱼', '大肥渔', '大肥漁', '肥鱼', '肥魚'];
    const STOP_WORDS = new Set([
      '睡觉', '睡吧', '去睡觉', '退下', '退下吧', '退出', '关闭语音', '关掉语音', '关闭监听', '不用了', '没事了', '没有了', '再见', '拜拜', '先这样', '你先休息', '你先休息吧', '你可以休息了', '好了你可以休息了', '休息吧', '暂停监听',
      // 自然结束对话：晚安 / 待机 / 休眠 / 结束交流等
      '晚安', '晚安啦', '晚安呀', '晚安哦', '晚安吧', '晚安了', '好梦', '做个好梦', '睡个好觉', '我要睡觉了', '我要睡了', '我睡了', '我先睡了', '先睡了', '先睡吧', '去睡吧', '睡觉吧', '睡觉啦', '睡觉去', '去休息吧', '休息去吧', '你休息吧', '你先去休息吧',
      '待机', '待机吧', '待机啦', '先待机', '先待机吧', '进入待机', '回待机', '去待机', '休眠', '休眠吧', '进入休眠', '退出休眠', '开启待机',
      '结束对话', '结束交流', '结束聊天', '结束本次对话', '结束本次交流', '结束当前对话', '结束当前交流', '退出对话', '退出交流', '退出聊天', '退出聊天模式', '关闭对话', '不聊了', '先不聊了', '今天不聊了', '今天就到这里', '今天就到这', '先这样吧', '下次再聊', '拜拜啦', '再见啦', '退下休息',
    ]);
    const escapeRe = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const CANCEL_WORDS = new Set([
      '停', '停下', '停止', '取消', '取消吧', '取消任务', '停一下', '停一停', '停停停', '停停下', '停停下吧',
      '别做了', '不用做了', '算了', '算了别做了', '停下吧', '停下来', '暂停', '中止', '终止', '不要做了',
      '结束', '结束吧', '结束啦', '结束呀', '结束掉', '够了', '够了别做了', '到此为止', '停手',
      '结束任务', '结束当前任务', '结束大肥鱼任务', '结束语音任务', '终止任务', '终止当前任务',
      '停止任务', '停止当前任务', '停止大肥鱼任务', '停止语音任务', '中止任务', '中止当前任务',
      '取消当前任务', '取消大肥鱼任务', '取消语音任务', '不要继续了', '不用继续了', '别再做了', '别继续了',
    ]);
    const ACK_LINES = ['好嘞，我这就去办！', '收到，马上安排～', '交给我吧，稍等一下。'];
    const KEYS = { enabled: 'bigfishVoice.enabled.v1', voice: 'bigfishVoice.voice.v1', sens: 'bigfishVoice.sens.v1', volume: 'bigfishVoice.volume.v1', orbPos: 'bigfishVoice.orbPos.v1', orbMode: 'bigfishVoice.orbMode.v1', name: 'bigfishVoice.name.v1', wake: 'bigfishVoice.wake.v1' };
    const AWAKE_MS = 30000; // 交流会话空闲时限：连续 30 秒没有新交流才回到待机；唤醒、语音、快捷指令、桌宠指令、任务回复都会续期
    const CANCEL_CONFIRM_MS = 10000;   // 二次确认窗口；超时后任务继续运行
    const CANCEL_CONFIRM_COOLDOWN_MS = 350; // 提示语念完后留一点余量，避免尾音被当成确认
    const ORB_SIZE = 72;       // 悬浮图标边长
    const ORB_EDGE = 6;        // 图标与视口边缘的最小留白
    const BIGFISH_VERSION = __BIGFISH_VERSION__;
    // 本地神经网络人声增强（GTCRN，16k/48k）：WASM 与 AudioWorklet 随构建内联，不上传原始麦克风。
    const GTCRN_WORKLET_SOURCE = __BIGFISH_GTCRN_WORKLET__;
    const GTCRN_WASM_B64 = __BIGFISH_GTCRN_WASM_B64__;
    // 角色立绘、悬浮头像与睡觉动画在构建时内联（见 scripts/build.mjs）。
    // 睡觉直接使用 dsh-pet 的原生「睡觉-循环」动画，而不是另画一张睡觉图。
    const MASCOT_SVG = __BIGFISH_MASCOT_SVG__;
    const MASCOT_ORB_SVG = __BIGFISH_ORB_SVG__;
    const SLEEP_VIDEO_URL = 'data:video/webm;base64,__BIGFISH_SLEEP_VIDEO_B64__';

    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const normText = (t) => String(t || '').toLowerCase().replace(/[\s\u3000\p{P}\p{S}]+/gu, '');
    const shortErr = (e) => String(e && e.message || e).slice(0, 120);

    function stripForSpeech(text) {
      let t = String(text || '');
      t = t.replace(/```[\s\S]*?```/g, '，这里有一段代码，具体内容请看屏幕。');
      t = t.replace(/`([^`]*)`/g, '$1');
      t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
      t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
      t = t.replace(/https?:\/\/\S+/g, '链接');
      t = t.replace(/[*#>`~|]/g, ' ');
      t = t.replace(/^\s*[-+]\s+/gm, '');
      t = t.replace(/\|/g, '，');
      t = t.replace(/\s+/g, ' ').trim();
      if (t.length > 460) {
        const cut = t.slice(0, 440);
        const m = cut.match(/.*[。！？!?；;，,.\n]/s);
        t = (m ? m[0] : cut).replace(/[，,、；;：:\s]+$/, '') + '。详细内容我放在屏幕上了。';
      }
      return t;
    }

    function mountApp() {
      const host = document.createElement('div');
      host.id = 'bigfish-voice-root';
      const shadow = host.attachShadow({ mode: 'open' });
      const WHALE_SVG = '<svg viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="28" cy="34" rx="19" ry="16" fill="#fff"/><path d="M44 33c4-1 8-5 10-10 2 3 3 6 3 9 1-3 2-6 5-8-1 6-3 12-8 15-3 2-7 3-10 2z" fill="#fff"/><circle cx="19" cy="30" r="2.6" fill="#3b55e6"/><path d="M12 41c4 4 9 6 15 6" stroke="#c7d2ff" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>';
      shadow.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; }
  .wrap { position: fixed; right: 24px; bottom: 86px; width: 72px; height: 72px; z-index: 2147483000; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; color: #17203d; font-size: 13px; line-height: 1.55; }
  .orb { position: absolute; left: 0; top: 0; width: 72px; height: 72px; border-radius: 50%; border: none; padding: 0; cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-user-drag: none; background: linear-gradient(145deg, #6b8aff 0%, #4d6bfe 48%, #3346d8 100%); box-shadow: 0 10px 24px rgba(61, 86, 230, .42), inset 0 1px 0 rgba(255,255,255,.45); display: flex; align-items: center; justify-content: center; transition: transform .16s ease, box-shadow .2s ease; outline: none; }
  .orb:hover { transform: translateY(-2px) scale(1.04); box-shadow: 0 14px 28px rgba(61, 86, 230, .5), inset 0 1px 0 rgba(255,255,255,.45); }
  .orb svg { width: 36px; height: 36px; display: block; pointer-events: none; }
  .orb .ring { position: absolute; inset: -5px; border-radius: 50%; border: 2px solid rgba(77,107,254,.55); opacity: 0; pointer-events: none; }
  .orb.live .ring { animation: ripple 1.6s ease-out infinite; }
  .orb.listening .ring { opacity: 1; animation: breathe 1.1s ease-in-out infinite; border-color: rgba(34,197,94,.85); }
  .orb.speaking .ring { animation: ripple 1s ease-out infinite; border-color: rgba(236,72,153,.8); }
  .orb.thinking .ring { opacity: 1; animation: spin 1.6s linear infinite; border-color: transparent; border-top-color: rgba(245,158,11,.95); border-right-color: rgba(245,158,11,.5); }
  .orb.needs .ring { opacity: 1; border-color: rgba(217,119,6,.95); animation: breathe 1s ease-in-out infinite; }
  .orb .badge { position: absolute; right: 2px; bottom: 3px; width: 13px; height: 13px; border-radius: 50%; background: #9aa3b8; border: 2px solid #fff; box-shadow: 0 1px 3px rgba(0,0,0,.2); }
  .orb.s-standby .badge { background: #22c55e; }
  .orb.s-awake .badge { background: #06b6d4; }
  .orb.s-recognizing .badge { background: #8b5cf6; }
  .orb.s-thinking .badge { background: #f59e0b; }
  .orb.s-speaking .badge { background: #ec4899; }
  .orb.s-needs .badge { background: #d97706; }
  .orb.s-error .badge { background: #ef4444; }
  @keyframes ripple { 0% { transform: scale(.9); opacity: .75; } 100% { transform: scale(1.45); opacity: 0; } }
  @keyframes breathe { 0%,100% { transform: scale(.96); opacity: .45; } 50% { transform: scale(1.08); opacity: 1; } }
  @keyframes spin { to { transform: rotate(360deg); } }
  .panel { position: absolute; right: 0; bottom: 74px; width: 348px; max-width: calc(100vw - 28px); background: linear-gradient(180deg, rgba(250,251,255,.985), rgba(255,255,255,.985)); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); border-radius: 20px; box-shadow: 0 22px 56px rgba(24,39,94,.24), 0 0 0 1px rgba(76,107,254,.12); padding: 15px 15px 13px; display: none; transform-origin: bottom right; }
  .panel.open { display: block; animation: pop .16s ease-out; }
  @keyframes pop { from { opacity: 0; transform: translateY(6px) scale(.97); } to { opacity: 1; transform: none; } }
  header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
  /* 面板头部吸顶：上下滚动时关闭按钮与标题始终留在最上层 */
  .panel > header { position: sticky; top: -14px; z-index: 30; margin: -14px -14px 10px; padding: 14px 14px 10px; background: rgba(248,250,255,.975); backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); border-bottom: 1px solid rgba(124,146,255,.15); border-radius: 20px 20px 0 0; box-shadow: 0 6px 12px -10px rgba(30,50,120,.25); }
  .panel > header .icon-btn { position: relative; z-index: 31; flex: none; }
  .brand { display: flex; align-items: center; gap: 9px; }
  .logo { width: 34px; height: 34px; border-radius: 11px; background: linear-gradient(145deg, #6b8aff, #3f5cf0); display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 10px rgba(77,107,254,.32); flex: none; }
  .logo svg { width: 23px; height: 23px; }
  .title { font-size: 15px; font-weight: 700; letter-spacing: .2px; color: #141c3a; line-height: 1.3; }
  .sub { font-size: 11px; color: #7a84a3; margin-top: 1px; }
  .icon-btn { width: 28px; height: 28px; border-radius: 9px; border: none; background: transparent; color: #7a84a3; font-size: 18px; cursor: pointer; line-height: 1; }
  .icon-btn:hover { background: #edf0fb; color: #3346d8; }
  .statusRow { display: flex; align-items: center; gap: 7px; background: #f1f4ff; border: 1px solid #e2e8ff; border-radius: 11px; padding: 7px 10px; font-size: 12.5px; font-weight: 600; color: #2a3a8f; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #9aa3b8; flex: none; box-shadow: 0 0 0 3px rgba(154,163,184,.18); }
  .dot.s-standby { background: #22c55e; box-shadow: 0 0 0 3px rgba(34,197,94,.16); }
  .dot.s-recognizing { background: #8b5cf6; box-shadow: 0 0 0 3px rgba(139,92,246,.16); }
  .dot.s-thinking { background: #f59e0b; box-shadow: 0 0 0 3px rgba(245,158,11,.18); }
  .dot.s-speaking { background: #ec4899; box-shadow: 0 0 0 3px rgba(236,72,153,.16); }
  .dot.s-needs { background: #d97706; box-shadow: 0 0 0 3px rgba(217,119,6,.2); }
  .dot.s-error { background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.16); }
  .awakeTag { margin-left: auto; font-size: 11px; font-weight: 600; color: #fff; background: #06b6d4; border-radius: 999px; padding: 1px 8px; display: none; }
  .awakeTag.show { display: inline-block; }
  .meter { height: 5px; border-radius: 99px; background: #e8ecfa; margin: 9px 2px 8px; overflow: hidden; }
  .meter i { display: block; height: 100%; width: 0%; border-radius: 99px; background: linear-gradient(90deg, #60a5fa, #4d6bfe, #22c55e); transition: width .08s linear; }
  .heard { font-size: 12px; color: #4a5578; background: #fff; border: 1px dashed #d6ddf6; border-radius: 10px; padding: 7px 10px; min-height: 34px; word-break: break-word; }
  .convo { margin: 9px 0; max-height: 196px; overflow-y: auto; display: flex; flex-direction: column; gap: 7px; padding-right: 2px; }
  .convo::-webkit-scrollbar { width: 5px; }
  .convo::-webkit-scrollbar-thumb { background: #d3daf3; border-radius: 9px; }
  .empty { color: #98a2bf; font-size: 12px; text-align: center; padding: 12px 0; }
  .msg { max-width: 92%; padding: 6px 10px 7px; border-radius: 12px; font-size: 12.5px; white-space: pre-wrap; word-break: break-word; }
  .msg .who { display: block; font-size: 10.5px; font-weight: 700; opacity: .62; margin-bottom: 1px; letter-spacing: .2px; }
  .msg.user { align-self: flex-end; background: #4d6bfe; color: #fff; border-bottom-right-radius: 4px; }
  .msg.assistant { align-self: flex-start; background: #eef2ff; color: #1e2a5a; border-bottom-left-radius: 4px; }
  .msg.system { align-self: center; background: #fff4e5; color: #92510a; font-size: 11.5px; max-width: 100%; text-align: center; }
  .primary { width: 100%; border: none; border-radius: 12px; padding: 10px 12px; font-size: 13.5px; font-weight: 700; letter-spacing: .3px; cursor: pointer; color: #fff; background: linear-gradient(135deg, #5b7bff, #3d55e8); box-shadow: 0 6px 16px rgba(77,107,254,.32); transition: filter .15s ease, transform .1s ease; font-family: inherit; }
  .primary:hover { filter: brightness(1.06); }
  .primary:active { transform: translateY(1px); }
  .primary.on { background: linear-gradient(135deg, #ff8a8a, #ef5350); box-shadow: 0 6px 16px rgba(239,83,80,.28); }
  .primary:disabled { opacity: .65; cursor: default; }
  .typeRow { display: flex; gap: 6px; margin-top: 7px; }
  .typeRow input { flex: 1; min-width: 0; border: 1px solid #dbe1f5; border-radius: 10px; padding: 7px 10px; font-size: 12.5px; outline: none; background: #fff; color: #17203d; font-family: inherit; }
  .typeRow input:focus { border-color: #7c93ff; box-shadow: 0 0 0 3px rgba(77,107,254,.12); }
  .send { border: none; border-radius: 10px; padding: 0 13px; background: #e8edff; color: #3346d8; font-weight: 700; font-size: 12.5px; cursor: pointer; font-family: inherit; }
  .send:hover { background: #dbe4ff; }
  details.settings { margin-top: 9px; font-size: 12px; color: #5b6788; }
  details.settings summary { cursor: pointer; user-select: none; outline: none; }
  details.settings summary:hover { color: #3346d8; }
  .settingRow { display: flex; align-items: center; gap: 8px; margin-top: 7px; }
  .settingRow label { flex: none; width: 76px; color: #5b6788; }
  .settingRow select { flex: 1; min-width: 0; border: 1px solid #dbe1f5; border-radius: 8px; padding: 4px 6px; font-size: 12px; background: #fff; color: #263156; font-family: inherit; }
  .settingRow input[type=range] { flex: 1; accent-color: #4d6bfe; }
  .voiceBox { margin-top: 8px; padding: 8px; border-radius: 11px; background: #f3f6ff; border: 1px solid #e0e8ff; }
  .miniBtn { border: 1px solid #c7d4ff; border-radius: 9px; padding: 5px 9px; background: #fff; color: #3246cf; font-weight: 700; font-size: 11.5px; cursor: pointer; font-family: inherit; white-space: nowrap; }
  .miniBtn:hover { background: #eaf0ff; }
  .miniBtn:disabled { opacity: .55; cursor: default; }
  .miniBtn.danger { color: #b62d4a; border-color: #ffd0d9; }
  .recRow { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
  .recStatus { flex: 1; min-width: 120px; font-size: 11px; color: #627099; line-height: 1.45; }
  .recLive { display: flex; align-items: center; gap: 7px; margin-top: 7px; color: #b4234a; font-size: 11.5px; font-weight: 700; }
  .recDot { width: 8px; height: 8px; border-radius: 50%; background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.18); animation: recBlink 1s infinite; }
  @keyframes recBlink { 50% { opacity: .3; } }
  .recSave { display: flex; gap: 6px; margin-top: 7px; }
  .recSave input { flex: 1; min-width: 0; border: 1px solid #dbe1f5; border-radius: 8px; padding: 5px 8px; font-size: 12px; color: #17203d; background: #fff; font-family: inherit; }
  .recList { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
  .recItem { display: flex; align-items: center; gap: 5px; font-size: 11px; color: #47547a; }
  .recItem .recName { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .recItem button { border: none; background: transparent; color: #5265bd; cursor: pointer; font-size: 11px; padding: 2px 4px; font-family: inherit; }
  .recItem button:hover { text-decoration: underline; }
  .recItem button.previewStop { color: #b4233c; font-weight: 700; background: #ffe8ed; border-radius: 6px; padding: 2px 6px; text-decoration: none; }
  .recItem button.previewStop:hover { background: #ffd9e1; text-decoration: none; }
  .stopBtn { width: 100%; margin-top: 7px; border: 1px solid #fecdd3; background: #fff1f2; color: #be123c; border-radius: 10px; padding: 7px 10px; font-size: 12.5px; font-weight: 700; cursor: pointer; font-family: inherit; }
  .stopBtn:hover { background: #ffe4e6; }
  [hidden] { display: none !important; }
  .hint { font-size: 11px; color: #8a94b0; margin-top: 8px; line-height: 1.5; }
  .hint.warn { color: #c2410c; background: #fff7ed; border-radius: 8px; padding: 5px 8px; }

  /* ================= 鲸鱼少女形象 ================= */
  .wrap { --bf-talk: 0; right: 20px; bottom: 122px; }
  .orb { width: 72px; height: 72px; border-radius: 50%; border: 2.5px solid #fff; padding: 0; cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-user-drag: none; background: radial-gradient(circle at 50% 26%, #ffffff 0%, #e3eefe 36%, #bfd3ff 68%, #9bbdff 100%); box-shadow: 0 10px 24px rgba(61,86,230,.42), 0 0 0 1px rgba(76,107,254,.2), inset 0 2px 3px rgba(255,255,255,.8); overflow: visible; display: block; transition: transform .16s ease, box-shadow .2s ease; }
  .orb:hover { transform: translateY(-2px) scale(1.05); box-shadow: 0 14px 30px rgba(61,86,230,.5), 0 0 0 1px rgba(76,107,254,.24), inset 0 2px 3px rgba(255,255,255,.8); }
  .orb:focus-visible { box-shadow: 0 0 0 4px rgba(77,107,254,.3), 0 12px 28px rgba(61,86,230,.44); }
  .orb.dragging, .orb.dragging:hover { cursor: grabbing; transform: scale(1.07); transition: none; box-shadow: 0 18px 34px rgba(48,70,200,.48), 0 0 0 5px rgba(124,163,255,.28); }
  .orb .orbArt { position: absolute; inset: 0; border-radius: 50%; overflow: hidden; display: block; pointer-events: none; background: radial-gradient(circle at 50% 28%, #ffffff 0%, #d9ecff 46%, #a9c9ff 100%); }
  .orb .orbArt svg.bf-svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; pointer-events: none; }
  .orb .ring { inset: -6px; border-width: 2.5px; }
  .orb .badge { right: 1px; bottom: 3px; width: 14px; height: 14px; z-index: 3; }
  .orb.speaking { box-shadow: 0 0 0 4px rgba(236,72,153,.18), 0 12px 28px rgba(61,86,230,.44); }
  .orb.listening { box-shadow: 0 0 0 4px rgba(34,197,94,.18), 0 12px 28px rgba(61,86,230,.44); }

  .panel { right: auto; bottom: auto; left: 0; top: 0; width: 356px; height: 620px; max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); padding: 14px 14px 12px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; box-sizing: border-box; }
  .hero { position: relative; height: 180px; margin-bottom: 10px; border-radius: 18px; overflow: hidden; border: 1px solid rgba(120,145,255,.26); background: radial-gradient(120% 130% at 24% 8%, #ffffff 0%, #edf5ff 36%, #dee8ff 68%, #cfdcff 100%); box-shadow: inset 0 1px 0 rgba(255,255,255,.9), 0 8px 20px rgba(82,109,235,.12); }
  .hero::before { content: ''; position: absolute; inset: 0; pointer-events: none; background-image: radial-gradient(circle at 14% 22%, rgba(255,255,255,.95) 0 3px, transparent 4px), radial-gradient(circle at 21% 66%, rgba(255,255,255,.76) 0 5px, transparent 6px), radial-gradient(circle at 86% 24%, rgba(255,255,255,.85) 0 4px, transparent 5px), radial-gradient(circle at 78% 72%, rgba(255,255,255,.7) 0 2.5px, transparent 3.5px), radial-gradient(circle at 66% 15%, rgba(143,240,255,.7) 0 3px, transparent 4px), radial-gradient(circle at 30% 12%, rgba(255,229,122,.75) 0 2.5px, transparent 3.5px); opacity: .95; }
  .hero::after { content: ''; position: absolute; left: 50%; bottom: -42px; width: 250px; height: 86px; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(closest-side, rgba(255,255,255,.95), rgba(255,255,255,0)); pointer-events: none; }
  .hero .stage { position: absolute; left: 50%; bottom: -13px; width: 196px; height: 196px; transform: translateX(-50%); pointer-events: none; z-index: 1; filter: drop-shadow(0 9px 14px rgba(38,64,170,.2)); }
  .hero .stage.sleepStage { display: none; left: 0; bottom: auto; width: 100%; height: 100%; transform: none; filter: none; }
  .wrap.mood-sleep .hero .stage:not(.sleepStage) { display: none; }
  .wrap.mood-sleep .hero .stage.sleepStage { display: block; }
  .wrap.mood-sleep .hero .liveBubble { display: none; }
  .wrap.mood-sleep .hero { height: 188px; }
  /* 原样嵌入 dsh-pet 的「睡觉-循环」：640×360 透明 WebM，只裁掉四周留白；整段呼吸与 Zzz 都在舞台内。 */
  .bf-sleep-video { position: absolute; left: 50%; bottom: -12px; width: 386px; height: auto; aspect-ratio: 16 / 9; transform: translateX(-50%); display: block; object-fit: contain; pointer-events: none; background: transparent; }
  /* 睡觉时 Zzz 从头顶左侧升起，把状态胶囊挪到右上角，避免盖住动画。 */
  .wrap.mood-sleep .heroTag { left: auto; right: 11px; }
  .wsBox { margin-top: 7px; padding: 7px 8px; border-radius: 11px; background: #f3f6ff; border: 1px solid #e0e8ff; }
  .wsBox .settingRow { margin-top: 0; }
  .settingRow .textInput { flex: 1; min-width: 0; border: 1px solid #dbe1f5; border-radius: 8px; padding: 4px 7px; font-size: 12px; background: #fff; color: #263156; font-family: inherit; }
  .wsNote { margin-top: 5px; font-size: 11px; color: #7b86a5; line-height: 1.5; word-break: break-all; }
  .hero .stage svg.bf-svg { width: 100%; height: 100%; display: block; overflow: visible; }
  .heroTag { position: absolute; left: 11px; top: 10px; z-index: 2; display: flex; align-items: center; gap: 6px; padding: 3px 10px 3px 8px; border-radius: 999px; background: rgba(255,255,255,.8); backdrop-filter: blur(8px); box-shadow: 0 2px 8px rgba(54,83,190,.12); font-size: 11px; font-weight: 700; color: #2a3a8f; white-space: nowrap; }
  .heroTag i { width: 7px; height: 7px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 3px rgba(34,197,94,.16); transition: background .2s ease; }
  .heroTag.talk i { background: #ec4899; box-shadow: 0 0 0 3px rgba(236,72,153,.18); animation: breathe 0.6s ease-in-out infinite; }
  .heroTag.listen i { background: #8b5cf6; box-shadow: 0 0 0 3px rgba(139,92,246,.18); animation: breathe .9s ease-in-out infinite; }
  .heroTag.think i { background: #f59e0b; box-shadow: 0 0 0 3px rgba(245,158,11,.18); }
  .heroTag.needs i { background: #d97706; box-shadow: 0 0 0 3px rgba(217,119,6,.2); animation: breathe .9s ease-in-out infinite; }
  .heroTag.error i { background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.17); }
  .heroTag.sleep i { background: #94a3b8; box-shadow: 0 0 0 3px rgba(148,163,184,.18); }
  .heroTag.live i { background: #22c55e; box-shadow: 0 0 0 3px rgba(34,197,94,.2); animation: breathe 1.4s ease-in-out infinite; }
  .hero .liveBubble { position: absolute; right: 12px; top: 11px; z-index: 2; max-width: 128px; padding: 4px 9px; border-radius: 12px 12px 4px 12px; background: rgba(255,255,255,.86); color: #263988; font-size: 11px; font-weight: 600; line-height: 1.42; box-shadow: 0 3px 10px rgba(54,83,190,.14); opacity: 0; transform: translateY(3px); transition: opacity .18s ease, transform .18s ease; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
  .hero .liveBubble.show { opacity: 1; transform: none; }
  /* 面板关闭时的悬浮气泡：贴在图标上/下/左/右，随位置自动换边；蓝白粗描边参考 dsh-pet 的对话泡。 */
  .orbBubble { --tail-x: 50%; --tail-y: 50%; position: absolute; left: 0; top: 0; z-index: 10; width: max-content; max-width: min(264px, calc(100vw - 24px)); padding: 10px 14px; border-radius: 20px; border: 2.5px solid #273773; background: #f9fbff; color: #1c2a5e; font-size: 13px; font-weight: 650; line-height: 1.58; letter-spacing: .12px; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; box-shadow: 0 10px 26px rgba(30, 52, 128, .24), inset 0 1px 0 #ffffff; opacity: 0; visibility: hidden; transform: scale(.86); transition: opacity .16s ease, transform .19s cubic-bezier(.2,.9,.3,1.2), visibility .16s; pointer-events: none; isolation: isolate; }
  .orbBubble.show { opacity: 1; visibility: visible; transform: none; }
  /* v0.9.1：独立桌面悬浮助手接管时，隐藏页面内图标和页内气泡，避免出现两个悬浮图标 */
  .wrap.desktop-managed .orb { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }
  .wrap.desktop-managed .orbBubble { display: none !important; }
  .orbBubble::before { content: ''; position: absolute; width: 14px; height: 14px; background: #f9fbff; z-index: -1; border: 2.5px solid #273773; border-radius: 2px; box-sizing: border-box; }
  .orbBubble[data-side="above"]::before { left: var(--tail-x); bottom: -8.5px; transform: translateX(-50%) rotate(45deg); border-top: 0; border-left: 0; }
  .orbBubble[data-side="below"]::before { left: var(--tail-x); top: -8.5px; transform: translateX(-50%) rotate(45deg); border-right: 0; border-bottom: 0; }
  .orbBubble[data-side="right"]::before { top: var(--tail-y); left: -8.5px; transform: translateY(-50%) rotate(45deg); border-top: 0; border-right: 0; }
  .orbBubble[data-side="left"]::before { top: var(--tail-y); right: -8.5px; transform: translateY(-50%) rotate(45deg); border-left: 0; border-bottom: 0; }
  .orbBubble .bubbleDot { display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 50%; background: #4f7cff; box-shadow: 0 0 0 3px rgba(79,124,255,.15); vertical-align: 1px; }
  .identityBox { margin-top: 8px; padding: 7px 8px 8px; border-radius: 11px; background: #f3f6ff; border: 1px solid #e0e8ff; }
  .identityBox .settingRow { margin-top: 6px; }
  .identityBox .settingRow:first-child { margin-top: 0; }
  .identityBox .settingRow label { width: 58px; }
  .vpBtns { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; margin-top: 7px; }
  .identityBox .textInput { flex: 1; min-width: 0; width: 1px; border: 1px solid #d5ddf7; border-radius: 8px; padding: 4px 7px; font-size: 12px; background: #fff; color: #263156; font-family: inherit; outline: none; }
  .identityBox .textInput:focus { border-color: #7c93ff; box-shadow: 0 0 0 3px rgba(77,107,254,.12); }
  .identityNote { margin-top: 5px; font-size: 11px; color: #7b86a5; line-height: 1.5; }
  .noiseState { font-size: 11px; line-height: 1.2; padding: 3px 8px; border-radius: 999px; color: #3073cf; background: #edf4ff; border: 1px solid #d2e2ff; white-space: nowrap; }
  .noiseState.active { color: #177457; background: #e9f9f0; border-color: #b8e6d1; }
  .noiseState.fallback { color: #956115; background: #fff6e8; border-color: #f1d9b4; }
  .version { font-size: 10px; color: #97a1bf; text-align: center; margin-top: 6px; letter-spacing: .2px; }
  .version a { color: #6b7dc2; text-decoration: none; }
</style>
<div class="wrap">
  <section class="panel" id="panel" role="dialog" aria-label="大肥鱼语音助手">
    <header>
      <div class="brand">
        <div class="logo" data-bigfish-mark="true">${WHALE_SVG}</div>
        <div><div class="title" id="panelTitle">大肥鱼语音助手</div><div class="sub">鲸鱼少女 · 语音唤醒 · DSH 执行 · 桌宠播报</div></div>
      </div>
      <button class="icon-btn" id="minBtn" title="收起面板" aria-label="收起面板">×</button>
    </header>
    <div class="hero" id="hero" aria-label="大肥鱼形象舞台">
      <div class="stage" id="stage">${MASCOT_SVG}</div>
      <div class="stage sleepStage" id="sleepStage" aria-hidden="true"><video class="bf-sleep-video" id="sleepVideo" src="${SLEEP_VIDEO_URL}" autoplay muted loop playsinline preload="auto"></video></div>
      <div class="heroTag sleep" id="heroTag"><i></i><span id="moodText">大肥鱼 · 待机中</span></div>
      <div class="liveBubble" id="liveBubble" aria-hidden="true"></div>
    </div>
    <div class="statusRow"><span class="dot" id="dot"></span><span id="statusText">未开启</span><span class="awakeTag" id="awakeTag">已唤醒</span></div>
    <div class="meter" aria-hidden="true"><i id="meterFill"></i></div>
    <div class="heard" id="heard" aria-live="polite">点下面的按钮开启语音，然后喊一声「大肥鱼」。</div>
    <div class="convo" id="convo"><div class="empty">还没有对话，唤醒后直接吩咐我就行～</div></div>
    <button class="primary" id="toggleBtn">开启语音唤醒</button>
    <button class="stopBtn" id="stopBtn" hidden>⏹ 打断播报</button>
    <form class="typeRow" id="typeForm" autocomplete="off"><input id="typeInput" maxlength="500" placeholder="也可以打字：大肥鱼，打开浏览器…" aria-label="文字指令"><button class="send" type="submit">发送</button></form>
    <details class="settings">
      <summary>悬浮图标、音色与称呼</summary>
      <div class="settingRow"><label for="orbModeSel">悬浮图标</label><select id="orbModeSel"><option value="desktop">独立桌面悬浮（推荐）</option><option value="page">页面内悬浮</option></select></div>
      <div class="identityNote" id="orbModeNote">独立桌面悬浮：图标显示在电脑桌面最上层，切走或最小化 DSH 也能看到；切换后立即生效并记住选择。</div>
      <div class="identityBox" id="identityBox">
        <div class="settingRow"><label for="assistantName">助手名称</label><input class="textInput" id="assistantName" maxlength="12" placeholder="例如：大肥鱼" aria-label="助手名称" autocomplete="off"><button type="button" class="miniBtn" id="saveIdentityBtn">保存称呼</button></div>
        <div class="settingRow"><label for="wakeInput">唤醒词</label><input class="textInput" id="wakeInput" maxlength="12" placeholder="留空则跟随名称" aria-label="语音唤醒词" autocomplete="off"></div>
        <div class="identityNote" id="identityNote">改完点「保存称呼」。唤醒时说新唤醒词，例如「小蓝，您好」；平时也可以直接喊她聊天。</div>
      </div>
      <div class="identityBox" id="voiceprintBox">
        <div class="settingRow"><label>主人声纹</label><span class="noiseState" id="voiceprintState">未录入 · 仅认主人</span><button type="button" class="miniBtn" id="vpGateBtn" aria-pressed="true" title="开关主人声纹校验；关闭不会删除已录入的声纹">关闭声纹校验</button></div>
        <div class="vpBtns"><button type="button" class="miniBtn" id="vpRecBtn">🎙 录入我的声纹</button><button type="button" class="miniBtn danger" id="vpClearBtn" hidden>删除声纹</button></div>
        <div class="identityNote" id="voiceprintNote">只认主人的真实声音：录入约 3–5 秒自然说话；以后先用本机声纹模型核验，只有通过的主人语音才送去识别，旁人、歌曲、电视和 TTS 播报不会触发互动。声纹只保存在这台电脑。</div>
      </div>
      <div class="settingRow"><label for="volRange">播报音量</label><input id="volRange" type="range" min="0" max="1" step="0.05" value="1"><span id="volVal" style="width:36px;text-align:right;flex:none">100%</span></div>
      <div class="settingRow"><label for="voiceSel">播报音色</label><select id="voiceSel"><option value="edge/zh-CN-XiaoyiNeural">晓伊（活泼女声）</option></select></div>
      <div class="voiceBox" id="voiceBox">
        <div class="recRow"><button type="button" class="miniBtn" id="recVoiceBtn">🎙 录入我的音色</button><button type="button" class="miniBtn" id="importVoiceBtn">📂 导入音频</button><input type="file" id="voiceFileInput" accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm" hidden><span class="recStatus" id="recStatus">录 3–8 秒自然说话，或导入 WAV / MP3 / M4A / OGG / FLAC（2–20 秒）；录音只保存在这台电脑。</span></div>
        <div class="recLive" id="recLive" hidden><span class="recDot"></span><span id="recTime">0.0 秒</span><span>正在听你说话…</span></div>
        <div class="recSave" id="recSave" hidden><input id="voiceName" maxlength="24" placeholder="给音色起个名字，如：我的声音" aria-label="音色名称"><button type="button" class="miniBtn" id="recStopBtn">停止并保存</button></div>
        <div class="recList" id="recList"></div>
      </div>
      <div class="settingRow"><label for="sensRange">麦克风灵敏度</label><input id="sensRange" type="range" min="0.6" max="2" step="0.1" value="1"></div>
      <div class="settingRow"><label>环境降噪</label><span class="noiseState" id="noiseState">随语音开启</span></div>
      <div class="identityNote" id="noiseNote">本地 AI 人声增强：自动压低风扇、空调、键盘、车流、音乐等背景噪声，只把提炼后的清晰人声送去识别。</div>
    </details>
    <div class="wsBox"><div class="settingRow"><label for="workspaceName">语音工作区</label><input class="textInput" id="workspaceName" maxlength="24" placeholder="大肥鱼" aria-label="语音工作区名称"><button type="button" class="miniBtn" id="saveWorkspaceBtn">保存</button></div><div class="wsNote" id="workspaceNote">只有关闭后重新开启语音唤醒，才会在「大肥鱼」工作区新建一个普通会话；平时再次喊唤醒词只是继续当前对话。</div></div>
    <div class="hint" id="hint">需保持本页面打开并允许麦克风；结果会显示在桌宠气泡里并由语音念出来。</div>
    <div class="version" id="versionLine">BigFish Voice v${BIGFISH_VERSION} · 鲸鱼女仆形象 · 悬浮图标可拖动</div>
  </section>
  <div class="orbBubble" id="orbBubble" role="status" aria-live="polite" aria-hidden="true" data-side="above"><span id="orbBubbleText"></span></div>
  <button class="orb" id="orb" title="大肥鱼语音助手（拖动移动 · 点击展开/收起）" aria-label="大肥鱼语音助手，可拖动移动，点击展开或收起"><span class="orbArt">${MASCOT_ORB_SVG}</span><span class="ring"></span><span class="badge"></span></button>
</div>`;

      document.body.appendChild(host);
      const $ = (id) => shadow.getElementById(id);
      const el = { panel: $('panel'), orb: $('orb'), dot: $('dot'), statusText: $('statusText'), awakeTag: $('awakeTag'), meterFill: $('meterFill'), heard: $('heard'), convo: $('convo'), toggleBtn: $('toggleBtn'), typeForm: $('typeForm'), typeInput: $('typeInput'), voiceSel: $('voiceSel'), sensRange: $('sensRange'), stopBtn: $('stopBtn'), volRange: $('volRange'), volVal: $('volVal'), hint: $('hint'), minBtn: $('minBtn'), heroTag: $('heroTag'), moodText: $('moodText'), liveBubble: $('liveBubble'), stageSvg: shadow.querySelector('#stage svg.bf-svg'), orbSvg: shadow.querySelector('#orb .orbArt svg.bf-svg'), wrap: shadow.querySelector('.wrap'), sleepVideo: $('sleepVideo'), recVoiceBtn: $('recVoiceBtn'), recStatus: $('recStatus'), recLive: $('recLive'), recTime: $('recTime'), recSave: $('recSave'), voiceName: $('voiceName'), recStopBtn: $('recStopBtn'), recList: $('recList'), importVoiceBtn: $('importVoiceBtn'), voiceFileInput: $('voiceFileInput'), workspaceName: $('workspaceName'), workspaceNote: $('workspaceNote'), saveWorkspaceBtn: $('saveWorkspaceBtn'), panelTitle: $('panelTitle'), versionLine: $('versionLine'), orbBubble: $('orbBubble'), orbBubbleText: $('orbBubbleText'), assistantName: $('assistantName'), wakeInput: $('wakeInput'), saveIdentityBtn: $('saveIdentityBtn'), identityNote: $('identityNote'), orbModeSel: $('orbModeSel'), orbModeNote: $('orbModeNote'), noiseState: $('noiseState'), noiseNote: $('noiseNote'), voiceprintState: $('voiceprintState'), voiceprintNote: $('voiceprintNote'), vpRecBtn: $('vpRecBtn'), vpClearBtn: $('vpClearBtn'), vpGateBtn: $('vpGateBtn') };

      const savedSens = parseFloat(localStorage.getItem(KEYS.sens) || '1');
      const savedVol = parseFloat(localStorage.getItem(KEYS.volume) || '1');
      const readStoredText = (key, fallback = '') => { try { const v = String(localStorage.getItem(key) || '').trim(); return v || fallback; } catch { return fallback; } };
      const initialName = readStoredText(KEYS.name, DEFAULT_NAME).slice(0, 12) || DEFAULT_NAME;
      const initialWake = readStoredText(KEYS.wake, initialName).slice(0, 12) || initialName;
      const S = {
        enabled: false, phase: 'off', awake: false, awakeUntil: 0, lastActivityAt: 0, lastActivityKind: '', busy: false, jobId: null, jobNeedsInput: false,
        speaking: false, recognizing: false, capturing: false, hot: 0, noise: 0.006, uiLevel: 0,
        pre: [], seg: [], silence: 0, voiced: 0, sampleRate: 16000,
        denoise: 'off', denoiseEngine: '', denoiseReason: '', denoiseMs: 0,
        voice: localStorage.getItem(KEYS.voice) || TTS_FALLBACK,
        sens: Number.isFinite(savedSens) && savedSens > 0.2 ? Math.min(2, Math.max(0.6, savedSens)) : 1,
        volume: Number.isFinite(savedVol) ? Math.min(1, Math.max(0, savedVol)) : 1,
        speakSeq: 0, stopAudio: null, petBusy: false, petLockId: null,
        panelOpen: false, logs: [], hintTimer: null, audio: null, audioUrl: null,
        talk: 0, talkMood: '', liveTimer: null, liveUntil: 0,
        orbPos: { x: 0, y: 0 }, orbDragging: false, freshSessionGranted: false, panelSide: '', name: initialName, wakeWord: initialWake, orbBubbleText: '', orbBubbleSide: '' ,
        vp: { enrolled: false, enabled: true, status: 'idle', stream: null, recorder: null, chunks: [], start: 0, timer: null, tick: null, error: '', rejected: 0, accepted: 0, lastScore: null, busy: false },
        orbMode: (() => { try { return localStorage.getItem(KEYS.orbMode) === 'page' ? 'page' : 'desktop'; } catch { return 'desktop'; } })(),
        rec: { state: 'idle', stream: null, recorder: null, chunks: [], start: 0, timer: null, tick: null, seconds: 0 }, importing: false,
        custom: { ready: {}, recordings: [], active: 'default' },
        previewId: '', previewAudio: null,
        lip: { ac: null, analyser: null, buf: null, freq: null, src: null, playing: false },
        disposed: false, raf: 0, timers: new Set(), lastChatKind: '', lastChatText: '', busyNoticeAt: 0,
        awaitingCancel: false, cancelConfirmReadyAt: 0, cancelConfirmTimer: null,
      };
      if (el.sensRange) el.sensRange.value = String(S.sens);
      try { if (el.voiceSel) el.voiceSel.value = S.voice; } catch { /* ignore */ }
      try { if (el.volRange) el.volRange.value = String(S.volume); if (el.volVal) el.volVal.textContent = Math.round(S.volume * 100) + '%'; } catch { /* ignore */ }

      // ================= 自定义称呼 / 唤醒词 / 本地闲聊 =================
      function assistantName() { return String(S.name || DEFAULT_NAME).trim() || DEFAULT_NAME; }
      function wakeWord() { return String(S.wakeWord || assistantName()).trim() || assistantName(); }
      function wakeTokens() {
        const w = normText(wakeWord());
        if (!w) return [normText(DEFAULT_NAME)];
        if (DEFAULT_WAKE_WORDS.includes(w)) return DEFAULT_WAKE_WORDS.slice();
        return [w];
      }
      // 去掉句首的一个或多个唤醒词（及语气尾巴），之后的「停一下」「晚安」「打开微信」按普通指令解析。
      function stripWakePrefix(raw) {
        let s = String(raw || '');
        const tokens = wakeTokens().slice().sort((a, b) => b.length - a.length).map(escapeRe);
        if (!tokens.length) return s;
        const re = new RegExp('^(?:(?:' + tokens.join('|') + ')(?:呀|啊|吗|呢|喂|嗯|哦|呐|啦)?)+');
        for (let i = 0; i < 6; i++) { const next = s.replace(re, ''); if (next === s) break; s = next; }
        return s;
      }
      const wakeLines = () => ['哎，我在呢！有什么事吩咐呀？', `来啦来啦，${assistantName()}报到！`, '嗯？叫我呀，说吧，要我做什么？', '在的在的，你说吧！'];
      const sleepLines = () => ['好嘞，那我先歇着啦，有事再喊我～', `行，我先睡啦，需要我的时候叫一声“${wakeWord()}”就行。`];
      function farewellFor(norm) {
        const w = wakeWord();
        if (/晚安|好梦|我睡|我要睡|先睡|去睡吧|睡觉去|睡个好觉/.test(norm)) return `晚安，主人～祝你做个好梦，需要我时再喊「${w}」。`;
        if (/待机|休眠/.test(norm)) return `好的，${assistantName()}先进入待机啦～下次喊「${w}」我就会醒来。`;
        if (/休息|歇会|歇一歇|歇着/.test(norm)) return `好的，${assistantName()}先休息啦～下次喊「${w}」我就会醒来。`;
        if (/结束|退出|关闭|不聊了|今天|下次|再见|拜拜/.test(norm)) return `好的，本次交流结束啦～下次再喊「${w}」我就来。`;
        return pick(sleepLines());
      }
      function isWakeFillerRest(rest) { return !rest || (rest.length <= 6 && /^(呀|啊|呢|吗|喂|嗯|哦|呐|啦|哈喽|嗨|在吗|在不在|在干嘛|在么|在嘛|起床了|醒醒|快出来|快醒醒|出来)+$/.test(rest)); }
      // 轻量本地意图门控：只拦“要去做事/查询/操作”的明确动词，不把“今天天气真好”这类感叹误送大模型。
      function looksLikeTaskUtterance(t) {
        return /(?:帮我|帮忙|替我|请你|麻烦你|给我把|给我去|去把|把.{1,18}?(?:打开|关|调|删|发|改|放|设|查|写|弄))|(?:打开|开启|启动|运行|关闭|关掉|关了|退出|搜索|搜一下|搜一搜|搜下|查一下|查一查|查查|查询|查找|查天气|查资料|查邮件|查日程|下载|上传|发送|发给|发消息|发邮件|发微信|发短信|打电话|拨号|删除|删掉|新建|创建|修改|改成|设置|设成|提醒我|提醒一下|定个|定闹钟|播放|放一首|放首歌|放个|来一首|来首歌|写一|写个|写封|写篇|写份|总结|翻译|计算|算一下|算算|看看|查看|看一下|检查|整理|列出|截图|截屏|录屏|拍照|移动|移到|跑到|往右|往左|往上|往下|调高|调低|音量|静音|关机|重启|锁屏|安装|卸载|给我买|给我订|订票|订餐|挂号|预约)/.test(t);
      }
      // 没有明确任务动词、也像一句随口分享/提问的，归为“泛闲聊”：本地积极倾听，立刻出声。
      function looksLikeCasualShare(t) {
        if (!t || t.length > 24) return false;
        if (/什么|怎么|为什么|为何|如何|哪些|哪个|哪里|哪儿|多少|几点|几号|几岁|多大|多久|多长|多远|谁|哪|吗|么|是否|能不能|可不可以|会不会|有没有|可以帮我|能不能帮/.test(t)) return false;
        if (/[?？]/.test(t)) return false;
        return /[我你他她它咱大家今天明昨天现在这那真太很好啊呀吧呢哈嗯嘿哎]/.test(t);
      }
      function matchSmallTalk(norm) {
        const raw0 = String(norm || ''); if (!raw0) return '';
        // 允许口语尾巴：你好呀 / 谢谢啦 / 随便聊聊吧 / 你在干嘛呢
        // 逐字剥句尾语气词；但“干嘛”的“嘛”是词的一部分（你在干嘛呀 → 你在干嘛），不能剥掉。
        let t = raw0; while (t.length > 1 && /[呀啊哦嘛呢啦哈哟牙呐吧呗咯喽嗷喔哇嘞哒滴]$/u.test(t) && !/干嘛$/u.test(t)) t = t.slice(0, -1);
        // 纯应答/语气词先判：嗯…那个…好 / 好的 / 行吧 / 嗯呐
        const ACK_RE = /^(?:(?:嗯+|恩+|哦+|噢+|啊+|呃+|额+|唉+|诶+|哎+|好|好的|好哒|好滴|好嘞|好吧|好嘛|好呀|好哦|嗯呐|嗯哼|行|行吧|行呀|可以|可以呀|对|对呀|是|是的|得嘞|收到|那个|这个|就是|然后|那|嘛|呢|吧|呀|啊|哦|ok|okay|oh|well|um+|uh+))+$/;
        // 对话追问：必须先于 ACK 判断；否则“然后呢”剥掉“呢”变成“然后”会被误当成纯应答。
        if (/^(?:然后|后来|接下来|还有|继续|接着说|你说|你觉得|你继续说|继续说|后来怎么样了|然后怎么样了)$/.test(t)) return 'followup';
        if (ACK_RE.test(t) || ACK_RE.test(raw0)) return 'ack';
        // 去掉常见句首语气与礼貌开场：“嗯…那你现在在干嘛呀” → “你现在在干嘛”
        const lead = /^(?:嗯+|恩+|啊+|诶+|哎+|哎呀|哎哟|唉|那个|就是说?|然后|那|还有|话说|请问|想问一下|我想问一下|我想问|问一下|我就想知道|想知道)+/u;
        let c = t.replace(lead, '');
        if (!c) return 'ack';

        // —— 原有日常类别（回复文案保持稳定）——
        if (/^(?:你好|您好|哈喽|哈啰|嗨|嘿|hello|hi|hey|早上好|早安|早|上午好|中午好|午安|下午好|晚上好|在吗|在不在|在么|在嘛|你醒了吗|醒了吗|你还在吗|还在吗|还能听到吗|能听到吗|可以听到吗|听得到吗|能听见吗|你能听到吗|你好哇|哈喽哇|嗨嗨|哈喽哈喽|hihi|hellohello)$/.test(c)) return 'greet';
        if (/^(?:你好吗|您好吗|最近怎么样|最近好吗|你今天好吗|今天好吗|心情怎么样|心情好吗|你还好吗|过得好吗|今天开心吗|今天过得怎么样|今天过得如何|今天过得还好吗|过的怎么样|最近过得好吗|今天心情好吗|你现在好吗)$/.test(c)) return 'how';
        if (/^(?:谢谢|谢谢你|谢啦|谢了|多谢|感谢|感谢你|感谢感谢|非常感谢|太感谢了|太感谢你了|太感谢你啦|辛苦了|辛苦啦|辛苦你了|麻烦你了|太谢谢你了|真是太谢谢你了|谢天谢地|不客气|不用谢|别客气|不用客气|不客气啦|thankyou|thanks|thankyouverymuch)$/.test(c)) return 'thanks';
        if (/^(?:我爱你|我喜欢你|好喜欢你|喜欢你|想你|我想你了|想你啦|想你了|最喜欢你了|我最喜欢你了|爱你|爱你哦|爱你哟|好爱你|超爱你|超喜欢你|好想你)$/.test(c)) return 'love';
        if (/^(?:想我没|想我了吗|你想我了吗|你有没有想我|有没有想我|想不想我|你爱我吗|你爱不爱我|爱不爱我|喜欢我吗|你喜不喜欢我|你最喜欢谁|你最喜欢什么)$/.test(c)) return 'miss';
        if (/^(?:你真可爱|你好可爱|你好萌|你真萌|你太可爱了|你太萌了|好可爱呀你|好可爱|真可爱|好萌|太萌了|萌死了|可爱|你好漂亮|你真漂亮|你真美|你好美|你好乖|好乖|真乖|你打扮得真好看|你真好看)$/.test(c)) return 'cute';
        if (/^(?:你真棒|真棒|你好棒|太棒了|真棒呀|你真聪明|真聪明|你好聪明|干得好|干得漂亮|做得好|做得不错|不错|很不错|真不错|厉害|你真厉害|你好厉害|太厉害了|太厉害啦|好厉害|真乖|好乖|你真好|太好了|太优秀了|好优秀|优秀|好样的|棒棒哒|棒棒的|给你点赞|点赞|太牛了|真牛|牛啊|好牛|牛|好能干|真能干|好贴心|真贴心|好聪明|真了不起|了不起|佩服佩服|佩服|你太强了|好强|太强了)$/.test(c)) return 'praise';
        if (/^(?:你是谁|你叫什么|你叫什么名字|你的名字是什么|你叫啥|你叫什么呢|你是什么|你是什么人|你是哪位|介绍一下你自己|介绍下你自己|自我介绍|说说你自己|你自我介绍一下)$/.test(c)) return 'who';
        if (/^(?:你会什么|你能做什么|你会做什么|你能干什么|你会干什么|你能干嘛|你能干啥|你会干啥|你有什么功能|你有什么本领|你有什么用|你的功能是什么|你能帮我做什么|你能帮我什么|你可以做什么|你可以干什么|你都会些什么|你都会什么|你有哪些功能)$/.test(c)) return 'ability';
        if (/^(?:我回来了|我回来啦|我来了|我来啦|回来了|回来啦|我到家了|到家了|我到家啦|我下班了|下班了|下班啦|我放学了|放学了|我放学回来了|我下班回来了|我回来喽|我回来了呀)$/.test(c)) return 'imback';

        // —— 新增：闲聊邀请 / 在干嘛 / 饮食作息 / 身份小问题 ——
        if (/^(?:随便聊聊|聊聊天|聊会儿天|聊会天|聊一聊|聊一下|聊聊|陪我聊聊|陪我聊聊天|陪我聊会天|陪我聊一会儿|陪我聊会儿|陪我聊一会|陪我聊聊吧|陪我聊天|跟我聊聊天|跟我聊聊|和我聊聊天|和我聊聊|我们聊聊|我们聊聊天|咱们聊聊|咱们聊聊天|说说话|陪我说话|陪我说说话|和我说说话|跟我说说话|跟我说话|跟我说说|找我聊聊|找人聊聊|想找人聊天|想聊聊天|我想聊天|我想聊聊天|聊点什么|说点什么|来聊聊天|来聊会儿|谈谈心|谈心|唠唠嗑|唠嗑|摆摆龙门阵|开启聊天模式|和我说说|跟我说说心里话|说给我听|说给我听听|我给你说个事|我跟你说个事)$/.test(c)) return 'chat';
        if (/^(?:你在干嘛|你在干什么|你在做什么|你在做啥|你在干啥|你在忙什么|你在忙啥|你在忙吗|你在忙不忙|你忙吗|你忙不忙|你干嘛|你干嘛呢|你干什么|你干什么呢|你干啥|你干啥呢|你做什么|你做啥|你忙什么|你忙啥|干嘛呢|干嘛呀|干啥呢|干什么呢|做什么呢|做啥呢|忙什么呢|忙啥呢|忙什么|忙啥|忙不忙|忙吗|在干嘛|在干什么|在做什么|在做啥|在干啥|在忙吗|在忙什么|在忙啥|在忙什么呢|在忙啥呢|现在在干嘛|现在在做什么|你现在在干嘛|你现在在做什么|你现在在忙什么|你在玩什么|你在玩啥|你在想什么|你在想啥|你想什么呢|在想什么呢)$/.test(c)) return 'doing';
        if (/^(?:你吃饭了吗|你吃饭了没|吃饭了吗|吃饭了没|吃了吗|你吃了吗|你吃过饭了吗|你吃过饭没|你吃过了吗|吃过饭了吗|吃过饭没|吃过饭了没|你今天吃饭了吗|你午饭吃了吗|你晚饭吃了吗|你早饭吃了吗|你饿了吗|你饿不饿|饿了吗|饿不饿|你吃饭了没有|你吃没吃饭|你吃饭没有|你喜欢吃什么|你爱吃什么|你喜欢吃啥|你爱吃啥|你喜欢喝什么|你爱喝什么|你吃什么呢|你在吃什么|你喜欢什么食物|你喜欢什么水果|你喜欢什么零食|你喜欢什么饮料|你喜欢喝茶吗|你喜欢喝咖啡吗)$/.test(c)) return 'food';
        if (/^(?:你在哪里|你在哪儿|你在哪|你在哪呢|你住在哪里|你住哪里|你住在哪儿|你住哪儿|你住哪|你家在哪|你家在哪里|你的家在哪里|你在什么地方|你现在在哪里|你现在在哪|你从哪里来|你来自哪里|你是哪里人|你老家在哪|你的家在哪|你的窝在哪|你在哪个房间|你是不是在我电脑里)$/.test(c)) return 'where';
        if (/^(?:你是真人吗|你是真人|你是机器人吗|你是机器人|你是ai吗|你是不是ai|你是不是机器人|你是人工智能吗|你是人工智能|你是ai助手吗|你是程序吗|你是软件吗|你是虚拟人吗|你是数字人吗|你是真的吗|你是一个程序吗|你是活的吗|你有生命吗|你是人类吗)$/.test(c)) return 'identity';
        if (/^(?:你多大了|你今年多大|你几岁|你几岁了|你今年几岁|你的年龄是多少|你年龄多大|你年龄多大呀|你的生日是什么时候|你的生日是哪天|你什么时候生日|你什么时候出生的|你出生多久了|你几月几号生日|你属什么的)$/.test(c)) return 'age';
        if (/^(?:你是男孩还是女孩|你是男是女|你是男生还是女生|你是女孩吗|你是女孩子吗|你是女生吗|你是小姐姐还是小哥哥|你是小哥哥还是小姐姐|你是姐姐还是妹妹|你是弟弟还是妹妹|你是小妹妹吗|你是小帅哥吗|你是女孩子吧|你是男孩子吧)$/.test(c)) return 'gender';
        if (/^(?:我喜欢什么颜色|你最喜欢什么颜色|你喜欢什么颜色|你爱什么颜色|你喜欢什么花|你喜欢什么季节|你喜欢什么动物|你喜欢什么运动|你喜欢什么歌|你喜欢什么电影|你喜欢什么书|你有什么爱好|你的爱好是什么|你喜欢做什么|你平时喜欢做什么|你平时都在干嘛|你平时干什么|你靠什么生活|你的梦想是什么|你有什么梦想|你最想要什么|你害怕什么|你喜欢下雨吗|你喜欢下雪吗|你喜欢晴天吗|你喜欢大海吗)$/.test(c)) return 'prefer';
        if (/^(?:你会唱歌吗|你能唱歌吗|会唱歌吗|给我唱首歌|给我唱一首歌|唱首歌|唱一首歌|唱首歌给我听|唱给我听|来首歌|来一首歌|来首歌听听|唱一个|唱两句|唱一段|唱歌|唱吧|唱首歌吧|露一手唱歌|你唱歌好听吗|你声音真好听|你声音好好听|你声音真甜|你声音好甜|你说话真温柔|你声音真好听呀)$/.test(c)) return 'sing';
        if (/^(?:给我讲个故事|讲个故事|讲一个故事|说个故事|讲个故事给我听|能讲个故事吗|可以讲个故事吗|你会讲故事吗|给我讲故事|讲故事|给我讲睡前故事|讲个睡前故事|讲一个睡前故事|睡前故事|哄我睡觉|哄哄我睡觉|给我讲个童话故事|讲个童话故事)$/.test(c)) return 'story';
        if (/^(?:给我讲个笑话|讲个笑话|说个笑话|来个笑话|讲笑话|说笑话|讲个冷笑话|来个冷笑话|说个冷笑话|给我说个冷笑话|来个冷笑话吧|逗我笑|逗逗我|逗我开心|来点好笑的|讲一个好笑的|来个段子|说个段子|讲段子|讲一个段子|给我来点搞笑的|讲个搞笑的|说点好玩的|来点乐子|有什么好玩的|有什么好笑的|说个好玩的)$/.test(c)) return 'joke';
        if (/^(?:求抱抱|抱抱我|抱抱|抱一下|抱一抱|要抱抱|给我抱抱|给个抱抱|摸摸头|摸摸我的头|摸摸我|摸摸|拍一拍|拍一拍我|安慰我|安慰安慰我|快安慰我|安慰一下我|安慰一下|夸夸我|夸夸人家|夸我|表扬我|表扬表扬我|鼓励我|鼓励鼓励我|给我点鼓励|想要鼓励|求安慰|求表扬|求夸奖|求鼓励|想听你夸我|亲亲|亲亲我|么么哒|贴贴|想贴贴|要贴贴|靠靠|靠靠你|让我靠一下)$/.test(c)) return 'comfort';
        if (/^(?:我)?(?:今天|最近|这几天|现在)?(?:上班|工作|学习|干活|加班|忙了一天)?(?:真的|实在|觉得|感觉|有点|有些|好|太|超|真)?(?:累|疲惫|疲倦)(?:了|啦|死了|死我了|死啦|坏了|趴了|得不行|得慌)?$/.test(c) || /^(?:心累|上班累|工作累|学习累|我觉得好累|我感觉好累)$/.test(c)) return 'tired';
        if (/^(?:我好困|好困|困死了|困死我了|太困了|我太困了|困得不行|困得睁不开眼|我困了|我困啦|今天好困|我有点困|我有点困了|我现在好困|我现在很困|我快困死了|哈欠|哈欠连天|打哈欠了|我想打瞌睡|眼皮打架了)$/.test(c)) return 'sleepy';
        if (/^(?:我好饿|好饿|饿死了|饿死我了|我饿了|我饿啦|肚子饿了|肚子好饿|我肚子饿|我肚子好饿|饿得不行|饿扁了|饿坏了|我想吃东西|好想吃东西|想吃夜宵|想吃零食|想吃好吃的|嘴馋了|好吃的)$/.test(c)) return 'hungry';
        if (/^(?:好无聊|我好无聊|无聊|无聊死了|无聊死了呀|真无聊|太无聊了|好没意思|没意思|真没意思|没事干|没事做|不知道干嘛|不知道干什么|不知道做什么|不知道做什么好|不知道干嘛好|好闲|闲得发慌|闲得无聊|闲死了|我在发呆|我在摸鱼|我在打发时间)$/.test(c)) return 'bored';
        if (/^(?:我不开心|不开心|好难过|难过|我难过|我很难过|好伤心|伤心|我伤心|心情不好|我心情不好|心情糟透了|心情很差|烦躁|好烦|烦死了|烦死我了|我好烦|我好烦躁|压力好大|我压力好大|压力山大|好焦虑|我焦虑|好郁闷|郁闷|好委屈|委屈|我哭了|哭了|我想哭|想哭|心里难受|好难受|我很难受|有点难受|我好难过|好沮丧|沮丧|好失落|失落|我好委屈|我好害怕|我害怕|好怕|我好担心|我担心|我紧张|好紧张|我心累|心好累|心情低落|emo了|我emo了|我真的会谢|我崩溃了|崩溃了|快崩溃了)$/.test(c)) return 'sad';
        if (/^(?:我太开心了|太开心了|我好开心|我很开心|好开心|我今天好开心|我今天很开心|我今天太开心了|今天超级开心|我今天超级开心|真开心|开心|我开心|开心死了|今天真开心|今天好开心|今天太开心了|太高兴了|好高兴|我很高兴|我太高兴了|真高兴|今天真高兴|开心极了|高兴极了|乐死了|美滋滋|心里美滋滋|今天真美好|今天太美好了|今天真不错|今天太爽了|我成功了|我做到了|我通过了|我考过了|我考上了|我被录取了|我中奖了|我升职了|我加薪了)$/.test(c)) return 'happy';
        if (/^(?:我太幸运了|好幸运|我真幸运|今天真幸运|太走运了|好走运|今天运气真好|今天真走运|太棒了|太棒啦|太好了|太好了呀|真好啊|真好|真好呀|好幸福|我很幸福|太幸福了|好满足|好惬意|好舒服|真舒服|太舒服了|好放松|终于放松了|我放松了|太爽了|好爽|我发财了|今天发财了|今天收获满满|今天真充实|今天很充实)$/.test(c)) return 'yay';
        if (/^(?:对不起|抱歉|不好意思|不好意思呀|真不好意思|真的很抱歉|很抱歉|sorry|我错了|是我错了|我错啦|原谅我|请原谅我|别生气了|别生我气|不怪你|这不怪你|我不介意|别担心|不用担心|不要紧|不要紧的|没关系的|没事|没事的|没事呀|没关系|没关系啦|小事情|这没什么|没什么|没什么大不了)$/.test(c)) return 'reassure';
        if (/^(?:真的吗|真的假的|真的呀|真的么|你不会骗我吧|你确定吗|确定吗|你确定|是真的吗|不会吧|不会吧不会吧|当真|你认真的吗|你认真的|开什么玩笑|骗人的吧|我不信|我不相信|怎么可能|不可能吧|太不可思议了|神了|神了呀|绝了|绝绝子)$/.test(c)) return 'really';
        if (/^(?:我不舒服|我有点不舒服|我今天有点不舒服|我今天不舒服|我现在不舒服|我现在有点不舒服|我觉得有点不舒服|我身体不舒服|我全身不舒服|我浑身不舒服|我人不舒服|我难受|我有点难受|我生病了|我病了|我感冒了|我好像感冒了|我发烧了|我好像发烧了|我头疼|我头痛|我头有点疼|我头好疼|我肚子疼|我肚子痛|我胃疼|我胃痛|我嗓子疼|我嗓子痛|我喉咙疼|我咳嗽了|我在咳嗽|我鼻塞了|我流鼻涕了|我过敏了|我眼睛疼|我牙疼|我腰疼|我腿疼|我落枕了)$/.test(c)) return 'unwell';
        if (/^(?:我睡不着|睡不着|我失眠了|失眠了|我睡不著|睡不著|我翻来覆去睡不着|我睡不着怎么办|晚上睡不着|我晚上睡不着|我半夜醒了|我早醒了|我睡眠不好)$/.test(c)) return 'insomnia';
        if (/^(?:你会生气吗|你生气了吗|你生气啦|你生我气了吗|你讨厌我吗|你烦我吗|你嫌我烦吗|你会不会觉得我烦|我是不是很烦|我是不是很笨|我是不是很没用|我是不是很糟糕|我好笨|我好笨啊|我真笨|我真没用|我好没用|我太糟糕了|我什么都做不好|我觉得自己好差劲|我觉得自己很失败|我失败了|我搞砸了|都是我的错|我又做错了|我做得不好|我好差劲|我讨厌我自己)$/.test(c)) return 'selfdoubt';
        if (/^(?:你开心吗|你高兴吗|你快乐吗|你今天开心吗|你今天高兴吗|你幸福吗|你过得好吗|你最近过得好吗|你最近开心吗|你今天心情好吗|你心情好吗|你觉得幸福吗|你对现在满意吗|你喜欢现在的生活吗|你喜欢我吗|你现在开心吗)$/.test(c)) return 'myfeel';
        // 直接问现在几点/日期：纯本地 Date，零延迟、零模型调用。
        if (/^(?:现在几点|现在几点了|现在什么时间|现在什么时间了|几点了|几点钟了|几点了呀|现在几点钟|现在几点钟了|告诉我现在几点|报时|报个时|现在是什么时候|今天几号|今天几号了|今天几月几号|今天几月几日|今天是什么日期|今天日期是多少|今天的日期是什么|今天是几月几号|今天几号呀|今年是哪一年|今年是哪年|今年是什么年|今年几几年)$/.test(c)) return /几点|时间|几点钟|报时|报个时/.test(c) ? 'time' : 'date';
        if (/^(?:今天星期几|今天周几|今天礼拜几|今天星期几呀|今天周几呀|今天礼拜几呀|现在是星期几|今天是什么星期|今天星期几了|今天周几了|这周星期几|今天礼拜几啊|今天是周几|今天是星期几|今天是礼拜几)$/.test(c)) return 'weekday';

        // —— 非模板的随口分享：若没有任务意图，就本地接话。 ——
        if (looksLikeTaskUtterance(c)) return '';
        if (looksLikeCasualShare(raw0)) return 'listen';
        return '';
      }
      function smallTalkReply(kind) {
        const name = assistantName();
        switch (kind) {
          case 'greet': return '在的呢，主人～有什么想和我说的吗？';
          case 'how': return '我很好呀，谢谢主人关心～主人今天过得怎么样？';
          case 'thanks': return '不客气呀，能陪着主人我就很开心啦～';
          case 'love': return '嘿嘿，我也最喜欢主人啦～';
          case 'miss': return pick(['当然想啦，我一直都在这儿惦记着主人呢～', '想呀想呀，主人有没有想我呀？']);
          case 'cute': return '谢谢主人夸奖～主人今天也很有精神呀。';
          case 'praise': return '嘿嘿，谢谢主人夸奖，我会继续努力的～';
          case 'who': return `我是${name}，主人的贴心语音小助手呀～`;
          case 'ability': return '我可以陪主人聊聊天，也可以直接打开常用应用、指挥桌宠往左往右走；遇到复杂的事情，还能交给 DSH 帮主人办妥～';
          case 'imback': return '欢迎回来，主人～我在呢。';
          case 'ack': return '嗯嗯，主人～我在听呢。';
          case 'chat': return pick(['好呀，主人想聊点什么？今天有没有什么开心的事想和我分享呀？', '好呀，我最喜欢陪主人聊天啦～今天过得怎么样？', '当然好啦，主人想聊什么都可以，我一直在听呢～']);
          case 'doing': return pick(['我在陪主人呀～顺便竖着耳朵等主人跟我说话呢。', '没忙什么呀，我就在这儿安安静静地陪着主人呢～', '我在待命呀，只要主人叫我，我马上就到～']);
          case 'food': return pick(['我不用吃饭呀，我是一只充充电就元气满满的小鲸鱼～主人吃过饭了吗？', '我不挑食也不吃饭，只要主人记得按时吃饭、照顾好自己就好啦～']);
          case 'where': return '我就住在主人的电脑屏幕里呀，右下角那个圆圆的头像就是我～';
          case 'identity': return '我是住在电脑里的贴心小助手呀，没有实体，但陪着主人的心意是真的～';
          case 'age': return '我是刚诞生不久的小鲸鱼呀，年龄嘛，永远十八岁！';
          case 'gender': return '我是蓝发鲸鱼小女仆呀，是女孩子哦～';
          case 'prefer': return pick(['我最喜欢蓝色啦，像大海和我的鲸鱼尾巴一样～', '我喜欢大海，也喜欢大海一样安静陪着我的主人呀～']);
          case 'sing': return '我唱歌有点跑调，怕把主人逗笑啦～不过我可以陪主人听喜欢的歌！';
          case 'story': return `好呀，从前有只小鲸鱼，每天守在屏幕里等主人叫她。只要主人一喊「${wakeWord()}」，她就立刻游出来～`;
          case 'joke': return pick(['为什么数学书总是很忧郁？因为它有太多的问题啦。', '一只番茄走路摔了一跤，结果变成了番茄酱～', '为什么小鱼从来不怕冷？因为它有鱼鳞大衣呀～', '闹钟问手机：“你为什么总也不困？”手机说：“因为我每天都在等你给我充电呀。”']);
          case 'comfort': return pick(['抱抱主人～今天也辛苦啦，你一直都很棒，我永远站在你这边。', '摸摸头～主人已经很努力了，慢慢来，我陪着主人呢。', '给主人一个大大的拥抱～累了就歇一歇，我哪儿也不去。']);
          case 'tired': return pick(['辛苦啦主人～累了就先歇一会儿，我安安静静陪着你。', '那主人快坐下来休息一下，喝口水，剩下的事慢慢来就好～']);
          case 'sleepy': return pick(['困了呀～那主人闭上眼睛歇一会儿，我帮你把声音放轻一点。', '困了就打个盹吧，我在这儿陪着主人～']);
          case 'hungry': return '那主人快去吃点好吃的呀～记得按时吃饭，别饿着自己。';
          case 'bored': return pick(['无聊呀？那要不要和我随便聊聊，说说今天发生了什么～', '要不我陪主人说说话吧，主人想聊什么都可以～']);
          case 'sad': return pick(['抱抱主人～不开心就慢慢跟我说，我一直在听着呢。', '别一个人憋着呀，主人愿意的话可以和我多说一点，我陪着你。', '我在呢主人～先深呼吸一下，不管发生什么我都站你这边。']);
          case 'unwell': return '主人不舒服呀，那就好好歇着、多喝点温水。要是难受得厉害，记得及时去医院看看哦。';
          case 'insomnia': return '睡不着呀～那先别着急，深呼吸慢慢放松，我陪你安静待一会儿。' ;
          case 'happy': return pick(['哇，真替主人开心！有什么好事快跟我说说呀～', '看到主人这么开心，我也跟着乐开花啦～']);
          case 'yay': return pick(['真好呀，今天也是被好运眷顾的一天呢～', '听起来好棒呀，主人值得这些小美好～']);
          case 'reassure': return '没关系呀，主人不用放在心上～我一点都没有生气。';
          case 'really': return pick(['真的呀，我可不会骗主人～', '当然是真的啦，我什么时候骗过主人嘛。']);
          case 'selfdoubt': return '才不是呢！主人一点也不差劲。每个人都有没做好的时候，我永远相信主人～';
          case 'myfeel': return '有主人惦记着，我就很开心呀～主人也要天天开心哦。';
          case 'followup': return pick(['嗯嗯，然后呢？主人继续说，我认真听着呢～', '我在听呀，后来怎么了？', '嗯嗯，主人接着说～']);
          case 'listen': return pick(['嗯嗯，我在认真听呢，主人接着说～', '原来是这样呀，然后呢？', '嗯嗯，我听着呢，主人想说什么都可以～']);
          case 'time': { const d = new Date(); const h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0'); return `现在是${h}点${m}分呀～`; }
          case 'date': { const d = new Date(); return `今天是${d.getMonth() + 1}月${d.getDate()}日呀～`; }
          case 'weekday': { const d = new Date(); return `今天是${'星期' + '日一二三四五六'[d.getDay()]}呀～`; }
          default: return '在的呢，主人～';
        }
      }
      async function handleSmallTalk(kind, norm, rawText) {
        S.lastChatKind = kind; S.lastChatText = String(rawText || norm || '').trim();
        S.awake = true; touchAwake('heard-voice');
        addLog('user', String(rawText || norm || '').trim());
        updateHeard('听到：' + String(rawText || norm || '').trim());
        addLog('system', '本地闲聊直连（未创建任务、未调用大模型）');
        await speak(smallTalkReply(kind));
      }
      function applyIdentityUI(saveInputs = false) {
        const name = assistantName(), wake = wakeWord();
        if (el.panelTitle) el.panelTitle.textContent = name + '语音助手';
        if (el.panel) el.panel.setAttribute('aria-label', name + '语音助手');
        if (el.orb) { el.orb.title = name + '语音助手（拖动移动 · 点击展开/收起）'; el.orb.setAttribute('aria-label', name + '语音助手，可拖动移动，点击展开或收起'); }
        if (el.typeInput) el.typeInput.placeholder = '也可以打字：' + wake + '，打开浏览器…';
        if (el.versionLine) el.versionLine.textContent = 'BigFish Voice v' + BIGFISH_VERSION + ' · ' + name + ' · 悬浮图标可拖动';
        if (el.identityNote) el.identityNote.textContent = '当前称呼「' + name + '」· 唤醒词「' + wake + '」。唤醒后可以说「' + wake + '，您好」或「' + wake + '，晚安」；不认识或没醒时可以随时再喊「' + wake + '」。';
        S.talkMood = null; // 称呼变了：强制下一帧刷新心情标签里的名字
        if (saveInputs && el.assistantName && el.wakeInput) {
          el.assistantName.value = name; el.wakeInput.value = wake;
          el.wakeInput.dataset.linked = (wake === name) ? '1' : '0';
        }
        renderConvo();
      }
      function saveIdentitySettings() {
        if (!el.assistantName || !el.wakeInput) return false;
        const name = String(el.assistantName.value || '').trim().slice(0, 12);
        let wake = String(el.wakeInput.value || '').trim().slice(0, 12);
        if (!name) { showHint('助手名称不能为空，例如「大肥鱼」。', true); return false; }
        if (!wake) wake = name;
        if (!normText(wake)) { showHint('唤醒词至少要有一个字或字母，例如「大肥鱼」。', true); return false; }
        if (name === assistantName() && wake === wakeWord()) { applyIdentityUI(true); showHint('称呼和唤醒词没有变化。', false, 2600); return true; }
        const oldWakeNorm = normText(wakeWord()), newWakeNorm = normText(wake);
        S.name = name; S.wakeWord = wake;
        try { localStorage.setItem(KEYS.name, name); localStorage.setItem(KEYS.wake, wake); } catch { /* ignore */ }
        el.assistantName.value = name; el.wakeInput.value = wake; el.wakeInput.dataset.linked = (wake === name) ? '1' : '0';
        applyIdentityUI(false); renderLoopOnce();
        const msg = oldWakeNorm === newWakeNorm ? '称呼已保存：之后她会自称「' + name + '」。' : '已保存称呼「' + name + '」，之后请喊「' + wake + '」唤醒；如果她正在说话会先保持原来的唤醒。';
        addLog('system', msg); showHint(msg, false, 5200);
        return true;
      }

      // ================= 交流会话状态 =================
      // awake=true 表示“交流中”；每次真实交流都刷新同一个 30 秒空闲截止时间。
      // 注意：说话/思考/执行任务期间不会超时；话说完或任务完成后重新给足 30 秒。
      function touchAwake(reason = 'activity') {
        S.lastActivityAt = Date.now();
        S.awakeUntil = S.lastActivityAt + AWAKE_MS;
        S.lastActivityKind = reason || 'activity';
      }
      function enterStandby(reason = 'sleep-word') {
        S.awake = false; S.awakeUntil = 0; S.lastActivityAt = 0; S.lastActivityKind = reason;
        resetCapture();
      }
      function startWakeSession(reason = 'wake') {
        S.awake = true; touchAwake(reason);
      }
      function awakeRemainingMs() {
        return (S.awake && S.enabled) ? Math.max(0, S.awakeUntil - Date.now()) : 0;
      }

      // ================= 可拖动悬浮图标 =================
      // 图标在视口内自由拖动；位置写入 localStorage，下次打开还在原地。面板像小尾巴一样贴着图标，自动避开屏幕边缘。
      let orbDrag = null, orbDragHandledAt = 0;
      // 面板尺寸恒定；位置按悬浮图标四周的可用空间动态选择（上/下/左/右），图标本身绝不因开合面板而移动。
      const PANEL_W = 356, PANEL_H = 620, PANEL_GAP = 12, PANEL_MARGIN = 12;
      const viewportInfo = () => ({
        w: Math.max(ORB_SIZE + ORB_EDGE * 2, window.innerWidth || document.documentElement.clientWidth || 1280),
        h: Math.max(ORB_SIZE + ORB_EDGE * 2, window.innerHeight || document.documentElement.clientHeight || 860),
      });
      function panelMetrics() {
        const vp = viewportInfo();
        // 常规桌面：恒定 356×620；只有视口本身比面板更小或更矮时才缩减可用尺寸，仍保持固定不随内容变化。
        const pw = Math.max(240, Math.min(PANEL_W, vp.w - PANEL_MARGIN * 2));
        const ph = Math.min(PANEL_H, Math.max(200, vp.h - PANEL_MARGIN * 2 - PANEL_GAP - ORB_SIZE));
        return { vp, pw, ph };
      }
      function clampOrbPos(x, y) {
        const vp = viewportInfo();
        const minX = ORB_EDGE, maxX = vp.w - ORB_SIZE - ORB_EDGE;
        const minY = ORB_EDGE, maxY = vp.h - ORB_SIZE - ORB_EDGE;
        const cx = Math.min(Math.max(x, minX), Math.max(minX, maxX));
        const cy = Math.min(Math.max(y, minY), Math.max(minY, maxY));
        return { x: Math.round(cx), y: Math.round(cy) };
      }
      function panelPlacement() {
        const { vp, pw, ph } = panelMetrics();
        const orb = S.orbPos, gap = PANEL_GAP, edge = PANEL_MARGIN;
        const maxX = vp.w - edge - pw, maxY = vp.h - edge - ph;
        const cx = Math.min(Math.max(orb.x + (ORB_SIZE - pw) / 2, edge), Math.max(edge, maxX));
        const cy = Math.min(Math.max(orb.y + (ORB_SIZE - ph) / 2, edge), Math.max(edge, maxY));
        // 上、下优先保持水平居中；左、右优先保持垂直居中；都夹在视口边距以内。
        const options = [
          { side: 'above', x: cx, y: orb.y - gap - ph },
          { side: 'below', x: cx, y: orb.y + ORB_SIZE + gap },
          { side: 'left', x: orb.x - gap - pw, y: cy },
          { side: 'right', x: orb.x + ORB_SIZE + gap, y: cy },
        ];
        const overflow = (o) => Math.max(0, edge - o.x) + Math.max(0, o.x + pw - (vp.w - edge)) + Math.max(0, edge - o.y) + Math.max(0, o.y + ph - (vp.h - edge));
        let best = options[0], bestOver = overflow(best);
        for (const o of options) { const ov = overflow(o); if (ov < bestOver - 0.01) { best = o; bestOver = ov; } }
        const x = Math.round(best.x), y = Math.round(best.y);
        return { side: best.side, x, y, w: Math.round(pw), h: Math.round(ph), relLeft: x - orb.x, relTop: y - orb.y, overflow: overflow(best) };
      }
      function readSavedOrbPos() {
        try {
          const raw = JSON.parse(localStorage.getItem(KEYS.orbPos) || 'null');
          if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) return raw;
        } catch { /* ignore corrupted value */ }
        return null;
      }
      function saveOrbPos() { try { localStorage.setItem(KEYS.orbPos, JSON.stringify({ x: S.orbPos.x, y: S.orbPos.y })); } catch { /* ignore */ } }
      function layoutPanel() {
        if (!el.panel || !S.panelOpen) return;
        // 关键：尺寸恒定；位置只由图标当前坐标、固定间距和视口决定，从不改写 S.orbPos，也不读取内容高度。
        const p = panelPlacement();
        S.panelSide = p.side;
        el.panel.dataset.side = p.side;
        el.panel.style.width = p.w + 'px';
        el.panel.style.height = p.h + 'px';
        el.panel.style.maxWidth = 'none';
        el.panel.style.maxHeight = 'none';
        el.panel.style.left = p.relLeft + 'px';
        el.panel.style.top = p.relTop + 'px';
        el.panel.style.right = 'auto'; el.panel.style.bottom = 'auto';
        el.panel.style.transformOrigin = p.side === 'above' ? 'center bottom' : p.side === 'below' ? 'center top' : p.side === 'left' ? 'right center' : 'left center';
        return p;
      }
      // 面板关闭时，交流文字围绕悬浮图标显示：自动选择空间最充足的边，并始终留在视口内。
      const BUBBLE_GAP = 13, BUBBLE_MARGIN = 8;
      function layoutOrbBubble() {
        if (!el.orbBubble) return null;
        const text = String(S.orbBubbleText || '').trim();
        if (!text || S.panelOpen) return null;
        const vp = viewportInfo(), orb = S.orbPos, bw = el.orbBubble.offsetWidth, bh = el.orbBubble.offsetHeight;
        if (!bw || !bh) return null;
        const cx = orb.x + ORB_SIZE / 2, cy = orb.y + ORB_SIZE / 2;
        const edge = BUBBLE_MARGIN, maxX = Math.max(edge, vp.w - edge - bw), maxY = Math.max(edge, vp.h - edge - bh);
        const clampX = (v) => Math.min(Math.max(v, edge), maxX), clampY = (v) => Math.min(Math.max(v, edge), maxY);
        // 上、下优先跟图标水平居中对齐；左、右优先垂直居中对齐。
        const options = [
          { side: 'above', x: clampX(cx - bw / 2), y: orb.y - BUBBLE_GAP - bh },
          { side: 'below', x: clampX(cx - bw / 2), y: orb.y + ORB_SIZE + BUBBLE_GAP },
          { side: 'left', x: orb.x - BUBBLE_GAP - bw, y: clampY(cy - bh / 2) },
          { side: 'right', x: orb.x + ORB_SIZE + BUBBLE_GAP, y: clampY(cy - bh / 2) },
        ];
        const overflow = (o) => Math.max(0, edge - o.x) * 2 + Math.max(0, o.x + bw - (vp.w - edge)) * 2 + Math.max(0, edge - o.y) + Math.max(0, o.y + bh - (vp.h - edge));
        let best = options[0], bestOver = overflow(best);
        for (const o of options) { const ov = overflow(o); if (ov < bestOver - 0.01) { best = o; bestOver = ov; } }
        const x = Math.round(clampX(best.x)), y = Math.round(clampY(best.y));
        el.orbBubble.dataset.side = best.side;
        el.orbBubble.style.left = (x - orb.x) + 'px';
        el.orbBubble.style.top = (y - orb.y) + 'px';
        if (best.side === 'above' || best.side === 'below') {
          const tx = Math.min(Math.max(cx - x, 22), bw - 22);
          el.orbBubble.style.setProperty('--tail-x', tx.toFixed(1) + 'px');
        } else {
          const ty = Math.min(Math.max(cy - y, 22), bh - 22);
          el.orbBubble.style.setProperty('--tail-y', ty.toFixed(1) + 'px');
        }
        S.orbBubbleSide = best.side;
        return { side: best.side, x, y, w: bw, h: bh, overflow: bestOver };
      }
      function syncOrbBubbleVisibility() {
        if (!el.orbBubble) return;
        const show = !!S.orbBubbleText && !S.panelOpen;
        el.orbBubble.classList.toggle('show', show);
        el.orbBubble.setAttribute('aria-hidden', show ? 'false' : 'true');
        if (show) layoutOrbBubble();
      }
      function applyOrbPos(persist = false) {
        S.orbPos = clampOrbPos(S.orbPos.x, S.orbPos.y);
        if (el.wrap) { el.wrap.style.left = S.orbPos.x + 'px'; el.wrap.style.top = S.orbPos.y + 'px'; el.wrap.style.right = 'auto'; el.wrap.style.bottom = 'auto'; }
        if (S.panelOpen) layoutPanel();
        else layoutOrbBubble();
        if (persist) saveOrbPos();
      }
      {
        const vp = viewportInfo();
        const saved = readSavedOrbPos();
        // 默认位置沿用旧版：右下角，离右边 20px、离底边 86px。面板未点击前不显示。
        S.orbPos = clampOrbPos(saved ? saved.x : vp.w - 20 - ORB_SIZE, saved ? saved.y : vp.h - 86 - ORB_SIZE);
        applyOrbPos();
        const onViewportChange = () => applyOrbPos(true);
        window.addEventListener('resize', onViewportChange);
        el.hostCleanupDrag = () => { window.removeEventListener('resize', onViewportChange); };
      }

      let ac = null, mediaStream = null, sourceNode = null, procNode = null, sinkNode = null, denoiseNode = null;

      function setPhase(p) { S.phase = p; }
      // 供自动化测试/排障读取的只读调试快照（不暴露外部输入）
        window.__bigfishVoiceDebug = () => ({ version: BIGFISH_VERSION, phase: S.phase, awake: S.awake, enabled: !!S.enabled, awakeUntil: S.awakeUntil || 0, awakeRemaining: Math.round(awakeRemainingMs()), lastActivityAt: S.lastActivityAt || 0, lastActivityKind: S.lastActivityKind || '', busy: S.busy, jobId: S.jobId || null, jobNeedsInput: !!S.jobNeedsInput, cancelRequested: !!S.cancelRequested, awaitingCancel: !!S.awaitingCancel, cancelConfirmReadyAt: S.cancelConfirmReadyAt || 0, speaking: S.speaking, recognizing: S.recognizing, talk: Number(S.talk.toFixed(3)), mood: S.talkMood, lipPlaying: !!S.lip.playing, lipAudioState: S.lip.ac ? S.lip.ac.state : null, lipAnalyser: !!S.lip.analyser, volume: S.volume, logs: S.logs.length, panelOpen: !!S.panelOpen, panelSide: S.panelSide, orbPos: { x: S.orbPos.x, y: S.orbPos.y }, orbDragging: !!S.orbDragging, previewId: S.previewId || '', previewPaused: S.previewAudio ? !!S.previewAudio.paused : null, previewTime: S.previewAudio ? Math.round(S.previewAudio.currentTime * 100) / 100 : null, assistantName: assistantName(), wakeWord: wakeWord(), orbBubble: S.orbBubbleText || '', orbBubbleShown: !!(el.orbBubble && el.orbBubble.classList.contains('show')), orbBubbleSide: S.orbBubbleSide || '', orbBubbleRect: (() => { try { if (el.orbBubble && el.orbBubble.classList.contains('show')) { const r = el.orbBubble.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; } } catch { /* ignore */ } return null; })(), loggingMessages: S.logs.map((m) => ({ role: m.role, text: m.text })), lastChatKind: S.lastChatKind || '', lastChatText: S.lastChatText || '', orbMode: S.orbMode, desktopManaged: !!desktopSync.managed, denoise: S.denoise, denoiseEngine: S.denoiseEngine, denoiseReason: S.denoiseReason, denoiseMs: S.denoiseMs, noiseFloor: Number(S.noise.toFixed(5)), capturing: !!S.capturing, sampleRate: S.sampleRate, freshSessionGranted: S.freshSessionGranted === true, voiceprint: { enrolled: !!S.vp.enrolled, enabled: S.vp.enabled !== false, active: !!S.vp.enrolled && S.vp.enabled !== false, status: S.vp.status, dim: S.vp.dim || null, rejected: S.vp.rejected || 0, accepted: S.vp.accepted || 0, lastScore: S.vp.lastScore, error: S.vp.error || '', busy: !!S.vp.busy } });
      function showHint(text, warn = true, transientMs = 0) {
        if (!el.hint) return;
        el.hint.textContent = text;
        el.hint.classList.toggle('warn', !!warn);
        if (S.hintTimer) { clearTimeout(S.hintTimer); S.hintTimer = null; }
        if (transientMs > 0) S.hintTimer = setTimeout(() => { try { el.hint.textContent = '需保持本页面打开并允许麦克风；结果会显示在桌宠气泡里并由语音念出来。'; el.hint.classList.remove('warn'); } catch { /* ignore */ } }, transientMs);
      }
      function updateHeard(t) { if (el.heard) el.heard.textContent = t; }

      const PHASE_META = {
        off: { cls: '', label: '未开启 · 点下面按钮开启' },
        starting: { cls: 's-thinking', label: '正在启动麦克风…' },
        standby: { cls: 's-standby', label: '待机 · 喊一声「大肥鱼」' },
        recognizing: { cls: 's-recognizing', label: '识别中…' },
        thinking: { cls: 's-thinking', label: '思考中，正在帮你办…' },
        'needs-input': { cls: 's-needs', label: '等你确认一下…' },
        speaking: { cls: 's-speaking', label: '说话中…' },
        pet: { cls: 's-thinking', label: '正在指挥桌宠…' },
        'confirm-stop': { cls: 's-needs', label: '等待二次确认 · 任务仍在运行' },
        acting: { cls: 's-thinking', label: '正在快速执行（本地直连）…' },
        error: { cls: 's-error', label: '出了点问题，看下面的提示' },
      };

      // ===== 口型引擎：优先用 WebAudio 读取 TTS 真实音量，拿不到时回退到程序化口型节拍 =====
      function ensureLipEngine() {
        const L = S.lip;
        if (L.analyser) return true;
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return false;
          if (!L.ac) L.ac = new AC();
          const an = L.ac.createAnalyser();
          an.fftSize = 512; an.smoothingTimeConstant = 0.32;
          an.connect(L.ac.destination);
          L.analyser = an; L.buf = new Uint8Array(an.fftSize); L.freq = new Uint8Array(an.frequencyBinCount);
          if (L.ac.state === 'suspended') { L.ac.resume().catch(() => {}); }
          return true;
        } catch { return false; }
      }
      function sampleLip() {
        const L = S.lip;
        if (L.analyser && L.buf) {
          try {
            L.analyser.getByteTimeDomainData(L.buf);
            let sum = 0;
            for (let i = 0; i < L.buf.length; i++) { const d = (L.buf[i] - 128) / 128; sum += d * d; }
            const rms = Math.sqrt(sum / L.buf.length);
            // 语音 RMS 大致 0.02~0.35；去掉底噪后放到 0~1 作为口型开合度
            const v = Math.max(0, Math.min(1, (rms - 0.008) * 4.6));
            return { v, voiced: v > 0.045 };
          } catch { /* fallthrough */ }
        }
        return null;
      }
      function fallbackLip(now) {
        const t = now / 1000;
        // 多频率叠加模拟汉语音节：快慢交错 + 句间停顿
        const syll = 0.5 + 0.5 * Math.sin(t * 17.2) * Math.cos(t * 3.1 + 0.4);
        const fine = 0.5 + 0.5 * Math.sin(t * 31.7 + 0.9);
        const phrase = 0.58 + 0.42 * Math.sin(t * 2.15 + 0.6);
        const active = S.lip.playing ? 1 : 0.55;
        return Math.max(0.03, Math.min(1, (0.12 + 0.62 * syll * (0.55 + 0.45 * fine)) * phrase * active));
      }

      const MOOD_INFO = {
        sleep: { label: '大肥鱼 · 小憩中', cls: 'sleep' },
        idle: { label: '大肥鱼 · 待机中', cls: '' },
        live: { label: '大肥鱼 · 交流中', cls: 'live' },
        listening: { label: '我在听～尽管说', cls: 'listen' },
        thinking: { label: '大肥鱼 · 动脑筋中', cls: 'think' },
        speaking: { label: '大肥鱼 · 说话中 ♪', cls: 'talk' },
        needs: { label: '大肥鱼 · 等你确认', cls: 'needs' },
        error: { label: '大肥鱼 · 需要帮忙', cls: 'error' },
      };
      function moodNow() {
        if (S.phase === 'off') return 'sleep';
        if (S.speaking) return 'speaking';
        if (S.phase === 'error') return 'error';
        if (S.phase === 'needs-input') return 'needs';
        if (S.phase === 'recognizing' || (S.capturing && S.enabled && !S.petBusy && S.phase !== 'thinking')) return 'listening';
        if (S.phase === 'pet') return 'listening';
        if (S.phase === 'thinking' || S.phase === 'starting' || S.busy) return 'thinking';
        if (S.phase === 'standby') return (S.awake && S.enabled) ? 'live' : 'idle';
        return (S.awake && S.enabled) ? 'live' : 'idle';
      }
      function setLiveBubble(text) {
        const shown = String(text || '').trim();
        S.orbBubbleText = shown;
        if (el.liveBubble) { el.liveBubble.textContent = text; el.liveBubble.classList.toggle('show', !!text); }
        if (el.orbBubbleText) el.orbBubbleText.textContent = shown;
        syncOrbBubbleVisibility();
      }

      function renderLoopOnce() {
        if (S.disposed) return;
        let cls = 's-' + S.phase;
        let label = (PHASE_META[S.phase] || PHASE_META.off).label;
        if (S.phase === 'standby' && S.enabled && S.awake) {
          if (S.capturing) { label = '正在听你说… · 交流中'; cls = 's-recognizing'; }
          else { label = '交流中 · 30 秒无交流自动待机'; cls = 's-standby'; }
        } else if (S.phase === 'standby' && S.capturing) { label = '正在听你说…'; cls = 's-recognizing'; }
        else if (S.phase === 'standby' && S.enabled) { label = '待机 · 喊一声「' + wakeWord() + '」'; }
        label = label.replace(/大肥鱼/g, assistantName());
        if (el.awakeTag && el.awakeTag.textContent !== '交流中') el.awakeTag.textContent = '交流中';
        if (el.statusText) el.statusText.textContent = label;
        if (el.dot) el.dot.className = 'dot ' + cls;
        if (el.awakeTag) el.awakeTag.classList.toggle('show', S.awake && S.enabled);
        if (el.orb) {
          const oc = 'orb ' + cls + (S.capturing && !S.speaking ? ' listening' : '') + (S.speaking ? ' speaking' : '') + (S.busy && !S.speaking ? ' thinking' : '') + (S.awake && S.phase === 'standby' && !S.capturing ? ' live' : '') + (S.orbDragging ? ' dragging' : '');
          if (el.orb.className !== oc) el.orb.className = oc;
        }
        if (el.meterFill) {
          const w = Math.max(0, Math.min(100, S.uiLevel * 650));
          el.meterFill.style.width = w.toFixed(1) + '%';
        }
        if (el.toggleBtn) {
          const want = S.enabled ? '关闭语音唤醒' : '开启语音唤醒';
          if (el.toggleBtn.textContent !== want) el.toggleBtn.textContent = want;
        }
        if (el.stopBtn) el.stopBtn.hidden = !S.speaking;

        // ===== 形象状态机：表情 / 动作跟随语音助手的真实状态 =====
        {
          const now = performance.now();
          const mood = moodNow();
          if (S.talkMood !== mood) {
            S.talkMood = mood;
            for (const svg of [el.stageSvg, el.orbSvg]) { if (svg) svg.dataset.mood = mood; }
            if (el.wrap) el.wrap.classList.toggle('mood-sleep', mood === 'sleep');
            if (el.sleepVideo) {
              if (mood === 'sleep') {
                try { el.sleepVideo.currentTime = 0; } catch { /* metadata 尚未就绪时由 autoplay 接管 */ }
                const playback = el.sleepVideo.play();
                if (playback && typeof playback.catch === 'function') playback.catch(() => {});
              } else {
                el.sleepVideo.pause();
              }
            }
            const info = MOOD_INFO[mood] || MOOD_INFO.idle;
            if (el.moodText) el.moodText.textContent = info.label.replace(/大肥鱼/g, assistantName());
            if (el.heroTag) el.heroTag.className = 'heroTag ' + info.cls;
          }
          let target = 0;
          // 口型只在大肥鱼自己的 TTS 音频“真正开始播放”后才驱动：
          // 未唤醒、聆听用户说话、思考、等待 TTS 缓冲时一律保持闭嘴，不跟随麦克风或全屏动画乱动。
          if (S.speaking && S.lip.playing) {
            const real = sampleLip();
            if (real) {
              // 真实音量：只在有声音时张嘴；停顿时快速合拢
              target = real.v < 0.035 ? 0 : Math.min(1, 0.08 + real.v * 0.92);
            } else if (!S.lip.analyser) {
              // 浏览器没有 WebAudio Analyser 时，仅在音频已开始播放后降级到节拍口型
              target = fallbackLip(now);
            }
          }
          const k = target > S.talk ? 0.58 : 0.24;
          S.talk += (target - S.talk) * k;
          if (!S.speaking && S.talk < 0.012) S.talk = 0;
          const shownTalk = (S.speaking && S.lip.playing) ? S.talk : 0;
          if (el.wrap) el.wrap.style.setProperty('--bf-talk', shownTalk.toFixed(3));
          if (S.liveUntil && now > S.liveUntil) { S.liveUntil = 0; setLiveBubble(''); }
        }
        if (S.awake && S.enabled && !S.busy && !S.speaking && !S.recognizing && !S.petBusy && Date.now() >= S.awakeUntil) {
          // 只有连续 30 秒没有新交流才自动待机；下一次喊唤醒词会开启新的交流会话。
          enterStandby('idle-timeout');
          setPhase('standby');
          updateHeard('30 秒没有新交流，我先回待机啦～再喊一声「' + wakeWord() + '」就继续聊。');
        }
      }
      function renderLoop() {
        if (S.disposed) return;
        renderLoopOnce();
        S.raf = requestAnimationFrame(renderLoop);
      }

      function renderConvo() {
        if (!el.convo) return;
        el.convo.textContent = '';
        if (!S.logs.length) {
          const d = document.createElement('div'); d.className = 'empty'; d.textContent = '还没有对话，唤醒后直接吩咐我就行～'; el.convo.appendChild(d); return;
        }
        for (const m of S.logs.slice(-16)) {
          const d = document.createElement('div'); d.className = 'msg ' + m.role;
          const who = document.createElement('span'); who.className = 'who';
          who.textContent = m.role === 'user' ? '你' : (m.role === 'assistant' ? ('🐳 ' + assistantName()) : '系统');
          const p = document.createElement('span'); p.textContent = m.text;
          d.appendChild(who); d.appendChild(p); el.convo.appendChild(d);
        }
        el.convo.scrollTop = el.convo.scrollHeight;
      }
      function addLog(role, text) {
        const t = String(text || '').trim(); if (!t) return;
        S.logs.push({ role, text: t }); if (S.logs.length > 30) S.logs.splice(0, S.logs.length - 30);
        renderConvo();
      }

      async function postJSON(url, body) {
        const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
        let data = null; try { data = await res.json(); } catch { data = null; }
        if (!data) data = { ok: false, message: 'HTTP ' + res.status };
        if (!res.ok && data.ok === undefined) data.ok = false;
        return data;
      }
      async function getJSON(url) {
        const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        let data = null; try { data = await res.json(); } catch { data = null; }
        if (!data) throw new Error('HTTP ' + res.status);
        return data;
      }

      async function broadcastBubble(text) {
        const flat = String(text || '').replace(/```[\s\S]*?```/g, ' … ').replace(/\s+/g, ' ').trim();
        if (!flat) return;
        const btext = flat.length > 150 ? flat.slice(0, 148) + '…' : flat;
        const duration = Math.max(5000, Math.min(28000, 2200 + btext.length * 220));
        for (const surface of ['desktop', 'web']) {
          try { const r = await postJSON(`${PET}/broadcast?pet=${encodeURIComponent(PET_ID)}&surface=${surface}`, { text: btext, duration, anim: true }); if (r && r.ok) return; } catch { /* try next */ }
        }
      }

      const ttsCache = new Map();
      // 桌宠的 /voice/speak 在云端合成失败时会返回 HTTP 200 + JSON {ok:false}；必须先校验 content-type，再重试/换音色。
      async function fetchEdgeTts(speech, preferred) {
        const key = preferred + '\n' + speech;
        const hit = ttsCache.get(key); if (hit) return hit;
        const voices = [preferred];
        for (const f of ['edge/zh-CN-XiaoxiaoNeural', 'edge/zh-CN-XiaoyiNeural']) if (!voices.includes(f)) voices.push(f);
        let lastMsg = '语音合成失败';
        for (let attempt = 0; attempt < 4; attempt++) {
          const voice = attempt < 2 ? voices[0] : voices[Math.min(attempt - 1, voices.length - 1)];
          const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch { /* ignore */ } }, 15000) : null;
          try {
            const res = await fetch(PET + '/voice/speak', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: speech, voice }), signal: ctl ? ctl.signal : undefined });
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (!res.ok) { lastMsg = 'HTTP ' + res.status; }
            else if (!ct.includes('audio/')) { let j = null; try { j = await res.json(); } catch { /* ignore */ } lastMsg = (j && (j.message || j.reason)) || ('非音频响应 ' + ct); }
            else {
              const blob = await res.blob();
              if (blob.size < 256) lastMsg = '音频为空';
              else {
                const out = { blob, voice }; ttsCache.set(key, out);
                if (ttsCache.size > 24) ttsCache.delete(ttsCache.keys().next().value);
                return out;
              }
            }
          } catch (e) { lastMsg = shortErr(e); }
          finally { if (timer) clearTimeout(timer); }
          await delay(attempt === 0 ? 250 : 500 * attempt);
        }
        throw new Error(lastMsg);
      }

      // 用户录入的音色（MOSS-TTS-Nano 在本机零样本克隆）；WAV 直接合成成 Blob 播放。
      async function fetchLocalTts(speech, voiceId) {
        const vkey = 'custom:' + voiceId; const key = vkey + '\n' + speech;
        const hit = ttsCache.get(key); if (hit) return hit;
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch { /* ignore */ } }, 185000) : null;
        try {
          const res = await fetch(API + '/voice/synthesize', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: speech, voiceId }), signal: ctl ? ctl.signal : undefined });
          let data = null; try { data = await res.json(); } catch { data = null; }
          if (!data) throw new Error('HTTP ' + res.status);
          if (!data.ok || !data.audioBase64) throw new Error(data.message || '本地音色合成失败');
          const bin = atob(data.audioBase64); const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const blob = new Blob([bytes], { type: data.mime || 'audio/wav' });
          if (blob.size < 256) throw new Error('合成音频为空');
          const out = { blob, voice: vkey, local: true, seconds: data.seconds };
          ttsCache.set(key, out); if (ttsCache.size > 12) ttsCache.delete(ttsCache.keys().next().value);
          return out;
        } catch (e) {
          if (e && e.name === 'AbortError') throw new Error('本机合成超时');
          throw e;
        } finally { if (timer) clearTimeout(timer); }
      }

      async function fetchTts(speech) {
        if (S.voice.startsWith('custom:')) {
          try { return await fetchLocalTts(speech, S.voice.slice(7)); }
          catch (e) {
            const msg = shortErr(e);
            addLog('system', '自定义音色这次没合成出来，先用默认音色播报：' + msg);
            showHint('自定义音色这次没成功（' + msg + '），已自动改用默认音色播报。', true, 7000);
            return await fetchEdgeTts(speech, TTS_FALLBACK);
          }
        }
        return await fetchEdgeTts(speech, S.voice);
      }

      function stopSpeaking() {
        if (!S.speaking) return false;
        S.speakSeq++;
        S.speaking = false;
        const stop = S.stopAudio; S.stopAudio = null; S.audio = null;
        if (stop) { try { stop(); } catch { /* ignore */ } }
        if (S.enabled) setPhase(S.petBusy ? 'pet' : (S.busy ? (S.awaitingCancel ? 'confirm-stop' : 'thinking') : 'standby'));
        return true;
      }

      async function speak(text, opts = {}) {
        const shown = String(text || '').trim(); if (!shown) return;
        if (opts.record !== false) addLog('assistant', shown);
        if (opts.bubble !== false) { broadcastBubble(shown).catch(() => {}); }
        const speech = stripForSpeech(shown);
        if (!speech) return;
        if (opts.record !== false) { setLiveBubble(shown); S.liveUntil = performance.now() + Math.max(5000, shown.length * 420); }
        const seq = ++S.speakSeq;
        S.speaking = true; setPhase('speaking');
        let url = null;
        try {
          const tts = await fetchTts(speech);
          if (seq !== S.speakSeq || S.disposed) return;
          url = URL.createObjectURL(tts.blob);
          await new Promise((resolve) => {
            const a = new Audio(url); S.audio = a; let done = false;
            let hooked = false;
            const finish = () => { if (done) return; done = true; try { a.onended = null; a.onerror = null; } catch { /* ignore */ } S.lip.playing = false; if (hooked) { try { S.lip.src.disconnect(); } catch { /* ignore */ } S.lip.src = null; } if (S.stopAudio === stopThis) S.stopAudio = null; if (S.audio === a) S.audio = null; resolve(); };
            const stopThis = () => { try { a.pause(); } catch { /* ignore */ } finish(); };
            S.stopAudio = stopThis;
            try { a.volume = Math.max(0, Math.min(1, S.volume)); } catch { /* ignore */ }
            a.onended = finish; a.onerror = finish;
            // 把媒体元素接到 AnalyserNode 上，使嘴巴跟随真实语音波形开合
            try {
              if (ensureLipEngine() && S.lip.ac) {
                if (S.lip.ac.state === 'suspended') S.lip.ac.resume().catch(() => {});
                const source = S.lip.ac.createMediaElementSource(a);
                source.connect(S.lip.analyser);
                S.lip.src = source; hooked = true;
              }
            } catch { hooked = false; }
            a.play().then(() => { if (seq === S.speakSeq) S.lip.playing = true; }).catch((err) => {
              if (err && err.name === 'NotAllowedError') showHint('浏览器拦截了自动播放：请用鼠标点一下页面或浮球，之后我就能出声啦。', true, 9000);
              finish();
            });
            const guard = setTimeout(finish, Math.max(45000, speech.length * 1500));
            a.addEventListener('loadedmetadata', () => { clearTimeout(guard); const dur = Number.isFinite(a.duration) ? a.duration : 0; if (dur > 0) setTimeout(finish, dur * 1000 + 5000); }, { once: true });
            a.addEventListener('ended', () => { clearTimeout(guard); finish(); }, { once: true });
          });
        } catch (e) {
          if (seq !== S.speakSeq) return;
          addLog('system', '语音这次没念出来（文字结果已放到桌宠气泡）：' + shortErr(e));
          showHint('语音这次没念出来：' + shortErr(e) + '。文字结果已经放到桌宠气泡里啦。', true, 9000);
        } finally {
          if (url) { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }
          if (seq === S.speakSeq) {
            S.speaking = false; S.audio = null; S.stopAudio = null;
            if (S.enabled) setPhase(S.petBusy ? 'pet' : (S.busy ? (S.awaitingCancel ? 'confirm-stop' : 'thinking') : 'standby'));
            if (S.awake && !S.busy) touchAwake('activity');
          }
        }
      }

      // ================= 录入我的音色（本机录音 → 24k 单声道 WAV → 零样本克隆） =================
      const RECOMMEND_SECONDS = 6, MAX_REC_SECONDS = 16;
      function bytesToBase64(bytes) {
        let bin = ''; const step = 0x8000;
        for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
        return btoa(bin);
      }
      async function blobToWav24k(blob) {
        const raw = await blob.arrayBuffer();
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('浏览器不支持音频解码');
        const ac = new AC(); let decoded;
        try { decoded = await ac.decodeAudioData(raw.slice(0)); } finally { try { await ac.close(); } catch { /* ignore */ } }
        const sr = decoded.sampleRate, chs = decoded.numberOfChannels, len = decoded.length;
        const mono = new Float32Array(len);
        for (let c = 0; c < chs; c++) { const d = decoded.getChannelData(c); for (let i = 0; i < len; i++) mono[i] += d[i] / chs; }
        const target = 24000, ratio = sr / target, outLen = Math.max(1, Math.round(len / ratio));
        const out = new Float32Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const pos = i * ratio, i0 = Math.floor(pos), i1 = Math.min(len - 1, i0 + 1), f = pos - i0;
          out[i] = mono[Math.min(len - 1, i0)] * (1 - f) + mono[i1] * f;
        }
        let peak = 0; for (let i = 0; i < outLen; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
        let gain = 1; if (peak > 0.0005 && peak < 0.86) gain = Math.min(5, 0.9 / peak);
        const buf = new ArrayBuffer(44 + outLen * 2), dv = new DataView(buf);
        const ws = (off, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(off + i, t.charCodeAt(i)); };
        ws(0, 'RIFF'); dv.setUint32(4, 36 + outLen * 2, true); ws(8, 'WAVE'); ws(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, target, true); dv.setUint32(28, target * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); ws(36, 'data'); dv.setUint32(40, outLen * 2, true);
        for (let i = 0; i < outLen; i++) { let v = Math.max(-1, Math.min(1, out[i] * gain)); dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
        return { bytes: new Uint8Array(buf), seconds: outLen / target };
      }
      function recSetStatus(text) { if (el.recStatus) el.recStatus.textContent = text; }
      function updateRecUI() {
        if (!el.recVoiceBtn) return;
        const st = S.rec.state;
        el.recVoiceBtn.disabled = st !== 'idle' || S.importing;
        if (el.importVoiceBtn) el.importVoiceBtn.disabled = st !== 'idle' || S.importing;
        if (el.recLive) el.recLive.hidden = st !== 'recording';
        if (el.recSave) el.recSave.hidden = st !== 'recording';
        if (el.recStopBtn) el.recStopBtn.disabled = st !== 'recording';
        if (el.recTime) el.recTime.textContent = st === 'recording' ? ((performance.now() - S.rec.start) / 1000).toFixed(1) + ' 秒' : '0.0 秒';
        if (st === 'recording') { el.recVoiceBtn.textContent = '● 录音中…'; if (el.recStopBtn) el.recStopBtn.textContent = '停止并保存'; }
        else if (st === 'encoding') { el.recVoiceBtn.textContent = '⏳ 正在保存…'; if (el.recStatus) el.recStatus.textContent = '正在整理录音并保存到本机…'; }
        else { el.recVoiceBtn.textContent = '🎙 重新录入音色'; if (el.recStopBtn) el.recStopBtn.textContent = '停止并保存'; }
      }
      function resetRecState() { const rec = S.rec; if (rec.tick) clearInterval(rec.tick); if (rec.timer) clearTimeout(rec.timer); rec.tick = null; rec.timer = null; try { if (rec.stream) rec.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } rec.stream = null; rec.recorder = null; rec.chunks = []; S.rec = { state: 'idle', stream: null, recorder: null, chunks: [], start: 0, timer: null, tick: null, seconds: 0 }; }
      async function startVoiceRecording() {
        if (S.rec.state !== 'idle' || S.disposed) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') { recSetStatus('这个浏览器不支持录音，请用新版 Chrome / Edge。'); return; }
        if (S.enabled) { disableVoice(); showHint('为了录入音色，先暂停了语音唤醒；保存后可以再开启。', false, 5000); }
        S.rec.state = 'starting'; updateRecUI(); recSetStatus('正在请求麦克风权限…');
        let stream;
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
        catch (e) {
          S.rec = { state: 'idle', stream: null, recorder: null, chunks: [], start: 0, timer: null, tick: null, seconds: 0 }; updateRecUI();
          const nm = e && e.name || ''; recSetStatus(nm === 'NotAllowedError' ? '没有麦克风权限：请点地址栏左侧允许麦克风后再试。' : ('打不开麦克风：' + shortErr(e))); return;
        }
        if (S.disposed) { try { stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } return; }
        let mr;
        try { const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }); mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); }
        catch (e) { try { stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } S.rec = { state: 'idle', stream: null, recorder: null, chunks: [], start: 0, timer: null, tick: null, seconds: 0 }; updateRecUI(); recSetStatus('创建录音器失败：' + shortErr(e)); return; }
        const rec = { state: 'recording', stream, recorder: mr, chunks: [], start: performance.now(), timer: null, tick: null, seconds: 0 };
        S.rec = rec; mr.ondataavailable = (ev) => { if (ev.data && ev.data.size) rec.chunks.push(ev.data); };
        mr.onerror = (ev) => { const msg = shortErr(ev && ev.error || '录音器出错'); resetRecState(); updateRecUI(); recSetStatus('录音出错：' + msg); };
        mr.onstop = () => { finalizeVoiceRecording(rec).catch((e) => { resetRecState(); updateRecUI(); recSetStatus('录音没保存成功：' + shortErr(e)); }); };
        rec.tick = setInterval(() => { if (S.rec.state === 'recording' && el.recTime) el.recTime.textContent = ((performance.now() - rec.start) / 1000).toFixed(1) + ' 秒'; }, 100);
        rec.timer = setTimeout(() => { stopVoiceRecording(); }, MAX_REC_SECONDS * 1000);
        try { mr.start(100); } catch (e) { resetRecState(); updateRecUI(); recSetStatus('开始录音失败：' + shortErr(e)); return; }
        updateRecUI(); recSetStatus('正在录音：自然说话即可，建议 ' + RECOMMEND_SECONDS + ' 秒左右。');
      }
      function stopVoiceRecording() {
        if (S.rec.state !== 'recording') return;
        const rec = S.rec; rec.seconds = (performance.now() - rec.start) / 1000; rec.state = 'encoding';
        if (rec.tick) clearInterval(rec.tick); if (rec.timer) clearTimeout(rec.timer); rec.tick = null; rec.timer = null;
        updateRecUI();
        try { if (rec.recorder && rec.recorder.state !== 'inactive') rec.recorder.stop(); else finalizeVoiceRecording(rec); } catch (e) { resetRecState(); updateRecUI(); recSetStatus('停止录音失败：' + shortErr(e)); }
      }
      async function saveVoiceWav(wav, name) {
        const data = await postJSON(API + '/voice/recording', { name: String(name || '').trim().slice(0, 24) || ('我的音色 ' + (S.custom.recordings.length + 1)), audio: 'data:audio/wav;base64,' + bytesToBase64(wav.bytes) });
        if (!data || !data.ok) throw new Error((data && data.message) || '保存失败');
        S.custom.recordings = data.recordings || []; S.custom.active = data.active || data.recording.id;
        S.voice = 'custom:' + data.recording.id; try { localStorage.setItem(KEYS.voice, S.voice); } catch { /* ignore */ }
        if (el.voiceName) el.voiceName.value = '';
        resetRecState(); rebuildVoiceSelect(); renderRecordings();
        const ready = S.custom.ready || {};
        recSetStatus(`已保存「${data.recording.name}」（${wav.seconds.toFixed(1)} 秒）并选用` + (ready.python && ready.model && ready.worker ? '，说句话试试～' : '；但本机克隆引擎未就绪，播报会先用默认音色。'));
        return data;
      }
      function audioBaseName(fileName) {
        return String(fileName || '').replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24) || '导入的音色';
      }
      async function importVoiceFile(file) {
        if (!file || S.rec.state !== 'idle' || S.importing || S.disposed) return;
        S.importing = true; updateRecUI();
        const fname = String(file.name || '音频文件').slice(0, 80);
        recSetStatus(`正在读取「${fname}」并转换成本机音色样本…`);
        try {
          if (file.size > 40 * 1024 * 1024) throw new Error('文件超过 40MB，请裁剪到 2–20 秒再导入');
          if (file.size < 600) throw new Error('音频文件是空的或太小');
          let wav;
          try { wav = await blobToWav24k(file); } catch (e) { throw new Error('无法解码这个音频；请使用 WAV / MP3 / M4A / OGG / FLAC 等常见格式'); }
          if (wav.seconds < 2) throw new Error('有效语音不足 2 秒，请导入 2–20 秒的清晰人声');
          if (wav.seconds > 20.5) throw new Error('音频超过 20 秒，请先裁剪到 2–20 秒再导入');
          const name = String(el.voiceName && el.voiceName.value || '').trim().slice(0, 24) || audioBaseName(file.name);
          const data = await saveVoiceWav(wav, name);
          recSetStatus(`已从「${fname}」导入「${data.recording.name}」（${wav.seconds.toFixed(1)} 秒）并选用；录音只保存在这台电脑。`);
        } catch (e) { recSetStatus('导入失败：' + shortErr(e)); }
        finally { S.importing = false; updateRecUI(); if (el.voiceFileInput) { try { el.voiceFileInput.value = ''; } catch { /* ignore */ } } }
      }
      async function finalizeVoiceRecording(rec) {
        if (!rec || (S.rec !== rec && S.rec.state !== 'encoding')) return;
        const secs = rec.seconds || ((performance.now() - rec.start) / 1000);
        try { if (rec.stream) rec.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
        try {
          if (secs < 2) throw new Error('录音太短啦，至少要说 2 秒');
          const blob = new Blob(rec.chunks, { type: rec.recorder && rec.recorder.mimeType || 'audio/webm' });
          if (blob.size < 800) throw new Error('没有录到声音，检查一下麦克风');
          const wav = await blobToWav24k(blob);
          if (wav.seconds < 2) throw new Error('有效语音太短，再多说几句吧');
          if (wav.seconds > 20.5) throw new Error('录音超过 20 秒啦');
          const name = String(el.voiceName && el.voiceName.value || '').trim().slice(0, 24) || ('我的音色 ' + (S.custom.recordings.length + 1));
          await saveVoiceWav(wav, name);
        } catch (e) { resetRecState(); recSetStatus('录音没保存成功：' + shortErr(e)); }
        finally { updateRecRecAfter(rec); }
      }
      function updateRecRecAfter(rec) { if (S.rec === rec) resetRecState(); updateRecUI(); }
      async function deleteRecording(id) {
        if (S.previewId === id) stopPreview('');
        try { const data = await postJSON(API + '/voice/delete', { id }); if (!data || !data.ok) throw new Error(data && data.message || '删除失败'); S.custom.recordings = data.recordings || []; S.custom.active = data.active || 'default'; if (S.voice === 'custom:' + id) { S.voice = TTS_FALLBACK; try { localStorage.setItem(KEYS.voice, S.voice); } catch { /* ignore */ } } rebuildVoiceSelect(); renderRecordings(); recSetStatus('已删除这个音色。'); }
        catch (e) { recSetStatus('删除失败：' + shortErr(e)); }
      }
      function stopPreview(message) {
        const a = S.previewAudio; S.previewAudio = null; S.previewId = '';
        if (a) { try { a.onended = null; a.onerror = null; a.pause(); try { a.currentTime = 0; } catch { /* ignore */ } } catch { /* ignore */ } }
        renderRecordings();
        if (message) recSetStatus(message);
      }
      function previewRecording(id) {
        // 同一个录音再次点击：结束试听，不再继续播放。
        if (S.previewAudio && S.previewId === id) { stopPreview('已结束试听。'); return; }
        try {
          const old = S.previewAudio;
          if (old) { S.previewAudio = null; S.previewId = ''; try { old.onended = null; old.onerror = null; old.pause(); } catch { /* ignore */ } }
          const rec = (S.custom.recordings || []).find((r) => r.id === id);
          const a = new Audio(API + '/voice/audio?id=' + encodeURIComponent(id)); a.volume = Math.max(0, Math.min(1, S.volume));
          S.previewAudio = a; S.previewId = id;
          const clear = () => { if (S.previewAudio === a) { S.previewAudio = null; S.previewId = ''; renderRecordings(); } };
          a.onended = () => { clear(); recSetStatus('试听结束。'); };
          a.onerror = () => { clear(); recSetStatus('试听失败：音频加载出错，请再试一次。'); };
          renderRecordings();
          recSetStatus('正在试听「' + ((rec && rec.name) || '我的音色') + '」…再点一下「结束试听」可随时停止。');
          const p = a.play();
          if (p && typeof p.catch === 'function') p.catch((e) => { if (S.previewAudio === a) { clear(); recSetStatus('试听失败：' + shortErr(e)); } });
        } catch (e) { S.previewAudio = null; S.previewId = ''; renderRecordings(); recSetStatus('试听失败：' + shortErr(e)); }
      }
      function renderRecordings() {
        if (!el.recList) return; el.recList.textContent = '';
        for (const rec of S.custom.recordings || []) {
          const row = document.createElement('div'); row.className = 'recItem';
          const nm = document.createElement('span'); nm.className = 'recName'; nm.textContent = '🎤 ' + rec.name + ' · ' + Number(rec.seconds || 0).toFixed(1) + '秒'; nm.title = rec.name;
          const playing = !!(S.previewAudio && S.previewId === rec.id);
          const play = document.createElement('button'); play.type = 'button'; play.dataset.previewId = rec.id; play.dataset.previewState = playing ? 'playing' : 'idle';
          play.textContent = playing ? '■ 结束试听' : '▶ 试听'; play.title = playing ? '结束当前试听' : '试听这个音色'; play.setAttribute('aria-pressed', playing ? 'true' : 'false');
          if (playing) play.className = 'previewStop';
          play.addEventListener('click', () => previewRecording(rec.id));
          const del = document.createElement('button'); del.type = 'button'; del.textContent = '删除'; del.addEventListener('click', () => deleteRecording(rec.id));
          row.appendChild(nm); row.appendChild(play); row.appendChild(del); el.recList.appendChild(row);
        }
      }
      function rebuildVoiceSelect() {
        if (!el.voiceSel) return;
        const frag = document.createDocumentFragment();
        const custom = S.custom.recordings || [];
        if (custom.length) {
          const og = document.createElement('optgroup'); og.label = '我的音色（本机克隆）';
          for (const rec of custom) { const o = document.createElement('option'); o.value = 'custom:' + rec.id; o.textContent = rec.name + '（' + Number(rec.seconds || 0).toFixed(1) + 's · 本机）'; og.appendChild(o); }
          frag.appendChild(og);
        }
        const og2 = document.createElement('optgroup'); og2.label = '内置音色（云端）';
        for (const v of S.edgeVoices || []) { const o = document.createElement('option'); o.value = v.id; o.textContent = v.label; og2.appendChild(o); }
        frag.appendChild(og2);
        el.voiceSel.textContent = ''; el.voiceSel.appendChild(frag);
        let ok = false; for (const o of el.voiceSel.options) if (o.value === S.voice) ok = true;
        if (!ok) { S.voice = TTS_FALLBACK; try { localStorage.setItem(KEYS.voice, S.voice); } catch { /* ignore */ } }
        try { el.voiceSel.value = S.voice; } catch { /* ignore */ }
      }
      async function loadVoicePanel() {
        S.edgeVoices = [{ id: TTS_FALLBACK, label: '晓伊（活泼女声 · 云端）' }];
        try {
          const data = await getJSON(PET + '/voice/voices');
          if (data && data.ok && Array.isArray(data.providers)) {
            const list = [];
            for (const p of data.providers) for (const v of (p.voices || [])) list.push({ id: v.id, label: p.name + ' · ' + v.name + (v.tag ? '（' + v.tag + '）' : '') });
            if (list.length) { let hasFallback = false; for (const v of list) if (v.id === TTS_FALLBACK) hasFallback = true; S.edgeVoices = hasFallback ? list : [{ id: TTS_FALLBACK, label: '晓伊（活泼女声 · 云端）' }, ...list]; }
          }
        } catch { /* keep fallback */ }
        try {
          const data = await getJSON(API + '/voice');
          if (data && data.ok) { S.custom.recordings = data.recordings || []; S.custom.active = data.active || 'default'; S.custom.ready = data.ready || {}; renderRecordings(); const ready = data.ready || {}; const ok = ready.python && ready.model && ready.worker; recSetStatus(ok ? '已就绪 · 录 3–8 秒自然说话，或导入 2–20 秒音频（WAV / MP3 / M4A / OGG / FLAC）；录音只保存在这台电脑。' : '可先录入保存；本机克隆引擎尚未就绪（缺少 Python 环境或模型）。'); }
        } catch { /* host older or offline */ }
        rebuildVoiceSelect();
      }
      if (el.recVoiceBtn) el.recVoiceBtn.addEventListener('click', () => { if (S.rec.state === 'idle') startVoiceRecording(); });
      if (el.importVoiceBtn && el.voiceFileInput) {
        el.importVoiceBtn.addEventListener('click', () => { if (S.rec.state === 'idle' && !S.importing) { try { el.voiceFileInput.value = ''; } catch { /* ignore */ } el.voiceFileInput.click(); } });
        el.voiceFileInput.addEventListener('change', () => { const f = el.voiceFileInput.files && el.voiceFileInput.files[0]; if (f) importVoiceFile(f).catch((e) => { S.importing = false; updateRecUI(); recSetStatus('导入失败：' + shortErr(e)); }); });
      }
      if (el.recStopBtn) el.recStopBtn.addEventListener('click', () => { stopVoiceRecording(); });
      updateRecUI();

      function isGreetingRest(rest) {
        if (!rest) return true;
        if (rest.length > 4) return false;
        return /^(呀|啊|呢|吗|喂|嗯|哦|呐|啦|哈喽|你好|在吗|在不在|在干嘛|起床了|醒醒|快出来|快醒醒|出来|hello|hi|hey|在么|在嘛)+$/.test(rest);
      }
      function findWake(norm) {
        let best = null;
        for (const w of wakeTokens()) {
          const idx = norm.indexOf(w);
          if (idx < 0) continue;
          if (!best || idx < best.idx || (idx === best.idx && w.length > best.word.length)) best = { idx, word: w, rest: norm.slice(idx + w.length), pre: norm.slice(0, idx) };
        }
        return best;
      }
      function isStopNorm(norm) {
        const s = stripWakePrefix(norm);
        if (!s) return false;
        if (STOP_WORDS.has(s)) return true;
        if (/^(好了)?你可以?(先)?(休息|睡觉|退下)(啦|吧|了)?$/.test(s) || /^先休息(吧|啦)?$/.test(s) || /^(关闭|停止|关掉)(语音|监听|助手)(吧|啦)?$/.test(s)) return true;
        if (/^(?:嗯|好啦|好的|行了|那就)?(?:你)?(?:先)?(?:去)?(?:晚安|待机|休眠|睡觉|休息|睡吧|退下)(?:吧|啦|了|喽|咯)?(?:呀|哦)?$/.test(s)) return true;
        return false;
      }
      function isCancelNorm(norm) {
        const raw = String(norm || '');
        const variants = [raw];
        // 也接受带唤醒词的说法，例如“大肥鱼，停一下”“大肥鱼结束任务”。
        const prefixed = stripWakePrefix(raw);
        if (prefixed && prefixed !== raw) variants.push(prefixed);
        for (const s of variants) {
          if (!s) continue;
          if (CANCEL_WORDS.has(s)) return true;
          if (/^(?:请|麻烦)?(?:你)?(?:先)?(?:停|停下|停止|取消|别做了|不用做了|不要做了|结束|终止|中止|暂停|够了|算了)(?:吧|啊|啦|呀|一下|一停|了)?$/.test(s)) return true;
          if (/^(?:请|麻烦)?(?:你)?(?:先)?(?:停止|取消|中止|终止|结束|停下|关掉)(?:掉)?(?:当前|现在|正在运行|正在执行|正在做|这|这个|大肥鱼|语音)?(?:任务|指令|操作|语音任务|语音指令|助手|说话)(?:吧|啊|啦|呀|了)?$/.test(s)) return true;
          if (/^(?:当前|现在|正在运行的|这个|大肥鱼)?(?:任务|语音任务)(?:停|停下|停止|取消|结束|中止|终止)(?:掉)?(?:吧|啊|啦|呀|一下|了)?$/.test(s)) return true;
        }
        return false;
      }

      function isCancelConfirmNorm(norm) {
        let raw = String(norm || '');
        raw = stripWakePrefix(raw);
        if (!raw) return false;
        if (/^(?:是的|是|对|对的|没错|好|好的|可以|行|嗯|嗯嗯|确认|确定)(?:呀|啊|吧|啦)?$/.test(raw)) return true;
        return /^(?:我)?(?:确认|确定|是的|是|对|没错|好|好的|可以)(?:要|确认|确定)?(?:停止|结束|终止|取消|中止)(?:掉)?(?:当前|这个|现在|正在运行的|大肥鱼|语音)?(?:任务|指令|操作|语音任务|助手)?(?:吧|啊|啦|呀|了)?$/.test(raw)
          || /^(?:停止|结束|终止|取消|中止)(?:掉)?(?:当前|这个|现在|正在运行的|大肥鱼|语音)?(?:任务|语音任务|指令)?(?:确认|确定)$/.test(raw)
          || /^(?:确认|确定)(?:停止|结束|终止|取消|中止|停下|停)$/.test(raw);
      }
      function isDismissCancelNorm(norm) {
        let raw = String(norm || '');
        raw = stripWakePrefix(raw);
        if (!raw) return false;
        return /^(?:继续|继续吧|继续执行|继续任务|继续做|接着来|接着做|接着干|接着弄|别停|别停吧|不要停|不停了|别结束|不要结束|不结束了|不用停|不用结束|不取消了|取消停止|取消结束|取消刚才的停止|算了|不用了|不要了|没有要停|不是|不|没有|没事了)(?:呀|啊|吧|啦|哦|哈)?$/.test(raw);
      }

      // ---------- 固定指令快速直连：常用应用 / 桌宠移动，不创建 DSH 会话、不走大模型 ----------
      const QUICK_APP_ALIASES = [
        { id: 'wecom', label: '企业微信', names: ['企业微信', '企微', 'wework', 'wecom'] },
        { id: 'wechat', label: '微信', names: ['微信', 'wechat', 'weixin'] },
        { id: 'qq', label: 'QQ', names: ['qq', '腾讯qq'] },
        { id: 'dingtalk', label: '钉钉', names: ['钉钉', 'dingtalk'] },
        { id: 'chrome', label: 'Chrome', names: ['chrome', '谷歌浏览器', 'googlechrome', '谷歌'] },
        { id: 'safari', label: 'Safari', names: ['safari', '苹果浏览器'] },
        { id: 'wps', label: 'WPS', names: ['wps', 'wpsoffice'] },
        { id: 'baidunetdisk', label: '百度网盘', names: ['百度网盘', '网盘'] },
        { id: 'neteasemusic', label: '网易云音乐', names: ['网易云音乐', '网易云'] },
        { id: 'mail', label: '邮件', names: ['邮件', 'mail', '邮箱'] },
        { id: 'notes', label: '备忘录', names: ['备忘录', 'notes'] },
        { id: 'calculator', label: '计算器', names: ['计算器', 'calculator'] },
        { id: 'calendar', label: '日历', names: ['日历', 'calendar'] },
        { id: 'music', label: '音乐', names: ['音乐', 'music'] },
        { id: 'photos', label: '照片', names: ['照片', 'photos'] },
        { id: 'preview', label: '预览', names: ['预览', 'preview'] },
        { id: 'quicktime', label: 'QuickTime Player', names: ['quicktime', 'quicktimeplayer'] },
        { id: 'terminal', label: '终端', names: ['终端', 'terminal'] },
        { id: 'settings', label: '系统设置', names: ['系统设置', '设置'] },
      ];
      // ---------- 固定工作流（程序记忆）：Markdown 定义存本机，按名直接复跑，不规划、不调用大模型 ----------
      const WF_CACHE = { names: [], at: 0 };
      function wfKey(raw) { return String(raw || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }
      async function loadWorkflowNames(force = false) {
        if (!force && WF_CACHE.at && Date.now() - WF_CACHE.at < 3000) return WF_CACHE.names;
        try {
          const data = await getJSON(API + '/workflows');
          if (data && data.ok && Array.isArray(data.workflows)) { WF_CACHE.names = data.workflows.map((w) => ({ name: w.name, aliases: Array.isArray(w.aliases) ? w.aliases : [] })); WF_CACHE.at = Date.now(); return WF_CACHE.names; }
        } catch { /* 旧 Host 没有 /workflows，不影响其他直连功能 */ }
        WF_CACHE.at = Date.now() - 2500;
        return WF_CACHE.names;
      }
      async function matchWorkflowIntent(norm) {
        let s = String(norm || '').trim();
        if (!s) return null;
        s = s.replace(/^(?:(?:请|麻烦|帮我|帮忙|给我|你帮我|快|快点|赶紧|马上|现在就|先))+/, '').replace(/(?:吧|啊|啦|呀|哦|嘛|呗|咯|喽|好不好|好吗|可以吗)+$/, '').trim();
        if (!s) return null;
        let explicit = false, candidate = '';
        let m = s.match(/^(?:运行|执行|复跑|重跑|重放|回放|走|按|照|照着|套用|复用)(?:一下|下)?(?:固定)?(?:工作流|流程)(?:[：:\s]+|[「『“"'《【]?)(.+?)(?:[」』”"'》】])?$/);
        if (m && m[1]) { explicit = true; candidate = m[1]; }
        if (!candidate) {
          m = s.match(/^(?:复跑|重跑|重放|回放|套用|复用|运行|执行|照着?|按)(?:一下|下)?(?:工作流|流程)?[「『“"'《【]?([^「」『』“”"'《》【】]+?)[」』”"'》】]?$/);
          if (m && /(?:复跑|重跑|重放|回放|套用|复用|运行|执行|照着?|按)(?:一下|下)?(?:工作流|流程)/.test(s)) { candidate = m[1]; explicit = false; }
        }
        // 也支持「把 XXX 流程跑一遍 / 把 XXX 再执行一次」。
        if (!candidate) {
          m = s.match(/^(?:把|将)?(.+?)(?:这个|那个)?(?:固定)?(?:工作流|流程)(?:再|重新)?(?:跑|运行|执行|复跑|重放)(?:一下|下|一遍|一次)?$/);
          if (m && m[1]) { candidate = m[1]; explicit = false; }
        }
        const list = await loadWorkflowNames();
        const tryKey = (raw) => { const k = wfKey(raw); return k ? list.find((w) => wfKey(w.name) === k || w.aliases.some((a) => wfKey(a) === k)) : null; };
        if (candidate) {
          const clean = candidate.trim().replace(/^[「『“"'《【]+|[」』”"'》】]+$/g, '').trim();
          const found = tryKey(clean);
          if (found) return { name: found.name };
          return explicit ? { name: clean, missing: true } : null;
        }
        // 不带动词时，只有整句话恰好等于已保存工作流的名称或别名才直跑（精准匹配，不做模糊猜测）。
        const plain = tryKey(s);
        return plain ? { name: plain.name } : null;
      }
      async function handleWorkflowIntent(intent, rawText) {
        S.lastChatKind = 'workflow'; S.lastChatText = String(rawText || intent.name || '').trim();
        S.awake = true; touchAwake('activity');
        addLog('user', String(rawText || intent.name).trim()); updateHeard('听到：' + String(rawText || intent.name).trim()); setPhase('acting');
        try {
          let r = null, err = null;
          if (!intent.missing) { try { r = await postJSON(API + '/workflows/run', { name: intent.name }); } catch (e) { err = e; } }
          if (r && r.ok) {
            const ms = Math.max(0, Math.round(Number(r.durationMs) || 0));
            const steps = Array.isArray(r.steps) ? r.steps.length : 0;
            addLog('system', '固定工作流直连（未经过大模型）：按「' + r.workflowName + '」完成 ' + steps + ' 步，用时 ' + ms + ' 毫秒。');
            const spoken = Array.isArray(r.spoken) ? r.spoken.filter(Boolean) : [];
            const tail = '好，已经按固定流程「' + r.workflowName + '」完成啦。';
            await speak([...spoken, tail].join(' '), { bubble: false });
            return;
          }
          if (r && r.code === 'workflow-not-found' || intent.missing || (r && !r.code && err)) {
            const msg = '没有找到名为「' + (intent.name || '') + '」的固定工作流哦。';
            addLog('system', msg);
            await speak(msg, { bubble: false }); return;
          }
          const msg = r && r.message ? r.message : (err ? '固定工作流服务暂时连不上' : '固定工作流没有执行成功');
          addLog('system', '固定工作流失败：' + msg);
          await speak('哎呀，' + msg + '。', { bubble: false });
        } finally {
          if (S.enabled && !S.speaking) setPhase(S.busy ? 'thinking' : 'standby');
          if (S.awake && !S.busy) touchAwake('activity');
        }
      }
      function learnableAppName(name) {
        const s = String(name || '').trim();
        if (s.length < 2 || s.length > 30) return false;
        if (!/[\p{L}]/u.test(s) || !/^[\p{L}\p{N} ._+\-()（）#]+$/u.test(s)) return false;
        // 这些是功能/窗口而不是要打开的本机应用，继续交给桌宠或 DSH，避免无意义的探测。
        return !/(?:桌宠|女仆|宠物|捉虫|大肥鱼|语音助手|面板|窗口|界面|会话|聊天|文件|文件夹|网页|网站|链接|浏览器|电脑|摄像头|麦克风)/.test(s);
      }
      function matchQuickApp(norm) {
        let s = String(norm || '');
        // 允许“请/帮我/快点”等礼貌词与“一下/我的/电脑上的”等口语修饰，但整句必须只是打开某个白名单应用。
        s = s.replace(/^(?:(?:请|麻烦|帮我|帮忙|给我|你帮我|快|快点|赶紧|马上|现在就|先))+/, '');
        s = s.replace(/(?:吧|啊|啦|呀|哦|嘛|呗|咯|喽|好不好|好吗|可以吗)+$/, '');
        const objFirst = s.match(/^(?:(?:把我的|我的|把|将)?)(.+?)(?:给我)?(?:打开|开启|启动|开)(?:一下|下)?$/);
        if (objFirst) {
          const name = objFirst[1].replace(/^(?:我的|我电脑上的|电脑上的|本机的)+/, '').replace(/(?:这个|那个)?(?:应用|软件|程序|app|面板|窗口|界面)$/, '');
          for (const a of QUICK_APP_ALIASES) if (a.names.includes(name)) return { id: a.id, label: a.label, reply: '好，已经帮你打开' + a.label + '啦。' };
          if (learnableAppName(name)) return { id: '', dynamic: true, query: name, label: name };
        }
        const prefix = /^(?:把|将)?(?:(?:打开|开启|启动|运行|开)(?:一下|下|开)?|把)(?:我的|我电脑上的|电脑上的|本机的|一下)?(?:应用|软件|程序)?/;
        const m = s.match(prefix);
        if (!m) return null;
        let rest = s.slice(m[0].length).replace(/^(?:我的|我电脑上的|电脑上的|本机的)+/, '');
        rest = rest.replace(/(?:这个|那个)?(?:应用|软件|程序|app|面板|窗口|界面)?(?:(?:给(?:我)?)?(?:打开|开启|启动|开)(?:一下|下)?)?$/, '');
        if (!rest) return null;
        // 也接受“QQ打开”“微信帮我开一下”这种宾语在前的说法。
        if (!rest) return null;
        for (const a of QUICK_APP_ALIASES) {
          if (a.names.includes(rest)) return { id: a.id, label: a.label, reply: '好，已经帮你打开' + a.label + '啦。' };
        }
        if (m[0] && learnableAppName(rest)) return { id: '', dynamic: true, query: rest, label: rest };
        return null;
      }
      async function handleQuickApp(intent, rawText) {
        S.lastChatKind = ''; S.lastChatText = '';
        S.awake = true; touchAwake('activity');
        addLog('user', rawText); updateHeard('听到：' + rawText); setPhase('acting');
        try {
          let r = null, err = null;
          try { r = await postJSON(API + '/quick/open-app', intent.dynamic ? { app: '', query: intent.query, rawText: String(rawText || '') } : { app: intent.id }); } catch (e) { err = e; }
          if (r && r.ok) {
            if (r.learned) {
              const label = r.label || intent.query || intent.label || '应用';
              const first = !!r.learnedNow;
              addLog('system', '固定工作流直连（未经过大模型）：' + (first ? '首次打开并自动学会' : '复用已保存的 Markdown 流程') + '「' + (r.workflowName || ('打开' + label)) + '」→ 已打开「' + label + '」。');
              WF_CACHE.at = 0; loadWorkflowNames(true).catch(() => {});
              const msg = first
                ? '好，已经帮主人打开' + label + '啦。我把这次操作记成了固定流程「' + (r.workflowName || ('打开' + label)) + '」，下次直接照着做，不重新想～'
                : '好，已经打开' + label + '啦。';
              await speak(msg, { bubble: false });
              return;
            }
            addLog('system', '快速直连（未经过大模型）：已打开「' + (r.label || intent.label) + '」。');
            await speak(intent.reply || ('好，已经帮你打开' + intent.label + '啦。'), { bubble: false });
            return;
          }
          const oldHost = !err && r && !r.code && /HTTP 404|not found/i.test(String(r.message || ''));
          if (err || oldHost || (!err && r && (r.code === 'unknown-app' || r.code === 'app-not-found' || r.code === 'app-ambiguous' || r.fallback))) {
            // 旧版 Host 还没提供快速接口 / 临时网络问题时，自动回落到完整助手，功能仍然可用。
            addLog('system', '快速直连暂不可用，已自动交给' + assistantName() + '助手处理。');
            setPhase('thinking');
            await handleCommand(rawText); return;
          }
          const msg = r && r.message ? r.message : '快速打开没有成功';
          addLog('system', '快速打开失败：' + msg);
          await speak('哎呀，' + msg + '。', { bubble: false });
        } finally {
          if (S.enabled && !S.speaking) setPhase(S.busy ? 'thinking' : 'standby');
          if (S.awake && !S.busy) touchAwake('activity');
        }
      }

      // ---------- 音乐直达（网易云搜索+缓存+深链/媒体键，全程不走大模型） ----------
      async function handleAppAction(rawText, norm) {
        const s = String(norm || normText(rawText) || '').trim();
        if (!s || !/(?:网易云|播放|暂停|下一首|上一首|切歌|换一首|继续放|来一首|来首歌|放首|点播|听歌)/.test(s)) return false;
        let r = null, err = null;
        try { r = await postJSON(API + '/quick/app-action', { text: String(rawText || '').trim() }); } catch (e) { err = e; }
        if (err || !r || !r.matched) return false;
        S.lastChatKind = 'app-action'; S.lastChatText = String(rawText || '').trim();
        S.awake = true; touchAwake('activity');
        addLog('user', String(rawText || '').trim()); updateHeard('听到：' + String(rawText || '').trim()); setPhase('acting');
        try {
          if (r.ok) {
            const ms = Math.max(0, Math.round(Number(r.timings && r.timings.wallMs != null ? r.timings.wallMs : r.wallMs) || 0));
            const detail = r.engine === 'netease-direct'
              ? (r.memoryHit ? '歌曲记忆命中，缓存直开网易云深链' : '网易云搜索并打开歌曲深链') + '，用时 ' + ms + ' 毫秒'
              : '系统媒体键直达，用时 ' + ms + ' 毫秒';
            addLog('system', '音乐直达（未经过大模型）：' + detail + '。');
            await speak(r.message || '好嘞，已经帮你处理好啦。', { bubble: false });
          } else {
            addLog('system', '音乐直达未成功：' + (r.message || '未知原因'));
            await speak(r.message || '网易云音乐这次没有操作成功，再试一次吧。', { bubble: false });
          }
        } finally {
          if (S.enabled && !S.speaking) setPhase(S.busy ? 'thinking' : 'standby');
          if (S.awake && !S.busy) touchAwake('activity');
        }
        return true;
      }

      // ---------- 本地桌宠控制（不经过大模型，毫秒级响应；走 dsh-pet 官方 HTTP 接口） ----------
      // “控制/操作/操控桌宠…”与“让我的桌宠/小女仆/捉虫(语音误识别)…”都走本地直连，交给 DSH 只会让大模型反复申请电脑权限。
      const PET_TARGET_RE = '^(?:(?:帮我|麻烦|请|快|你|现在|立刻|马上|赶紧|给我|能不能|可以|我想|我要|把|将|对|给|去|来|控制|操作|操控|指挥|命令|驱动|让|叫|使|帮我让|帮我叫))*[，,\\s]*(?:把我的|将我的|把|我的|你的|这个|那个|这只|那只|小)?(?:桌宠|小桌宠|桌面宠物|桌宠宠物|小女仆|蓝毛小女仆|女仆|宠物|dsh-?pet|捉虫|桌虫)(.*)$';
      const PET_ANIMS = [
        { re: /(?:跳舞|跳个舞|跳支舞|跳段舞|跳一段舞|来支舞|来段舞|摇摆舞|宅舞|女仆舞)/, names: ['轻快摇摆舞', '优雅女仆舞', '可爱宅舞'], reply: '好嘞，让桌宠给你跳一支舞～' },
        { re: /(?:魔方)/, names: ['原地专心玩魔方'], reply: '好嘞，桌宠这就去玩魔方啦。' },
        { re: /(?:魔术|变魔术|变个魔术|变鸽子|鸽子)/, names: ['变鸽子', '扑克魔术'], reply: '看好啦，桌宠要变魔术了～' },
        { re: /(?:零食|什么东西|吃点东西|吃个东西|吃东西|偷吃)/, names: ['大口吃零食', '吃Token', '吃冰淇淋融化', '吃西瓜'], reply: '好嘞，这就给桌宠投喂好吃的～' },
        { re: /(?:西瓜)/, names: ['吃西瓜'], reply: '好呀，桌宠吃西瓜啦～' },
        { re: /(?:冰淇淋)/, names: ['吃冰淇淋融化'], reply: '好呀，桌宠吃冰淇淋啦～' },
        { re: /(?:糖葫芦)/, names: ['吃糖葫芦'], reply: '好呀，桌宠吃糖葫芦啦～' },
        { re: /(?:涮火锅|火锅)/, names: ['涮火锅'], reply: '好呀，桌宠涮火锅啦～' },
        { re: /(?:大闸蟹|螃蟹)/, names: ['吃大闸蟹'], reply: '好呀，桌宠吃大闸蟹啦～' },
        { re: /(?:伸懒腰|伸个懒腰)/, names: ['超大伸懒腰'], reply: '好嘞，让桌宠伸个大懒腰～' },
        { re: /(?:吐泡泡|泡泡)/, names: ['鲸鱼吐泡泡特效'], reply: '好嘞，桌宠开始吐泡泡啦～' },
        { re: /(?:写代码|敲代码)/, names: ['写代码'], reply: '好嘞，让桌宠去认真写代码。' },
        { re: /(?:鞠躬|行礼|屈膝礼)/, names: ['女仆屈膝礼仪'], reply: '好嘞，女仆给你行礼啦～' },
        { re: /(?:挥手|打个招呼|招招手|打招呼)/, names: ['点击回应-元气挥手'], reply: '好嘞，让桌宠跟你挥挥手～' },
        { re: /(?:走两步|走一走|遛一遛|遛弯|跑一圈|跑两圈|转转|溜达)/, names: ['原地左转奔跑', '原地漂浮踏步', '螃蟹走路'], reply: '好嘞，让桌宠活动活动～' },
        { re: /(?:打个盹|打瞌睡|困了)/, names: ['打瞌睡被惊醒'], reply: '好嘞，让桌宠眯一会儿～' },
        { re: /(?:唱歌|唱(?:一|几)?首歌|唱首|唱段|来首歌|哼歌|哼(?:一|几)?首歌|哼首|哼个曲|哼段|哼曲)/, names: ['悠闲哼歌'], reply: '好呀，桌宠给你哼首歌～' },
        { re: /(?:小提琴|拉琴)/, names: ['小提琴演奏'], reply: '好呀，请听桌宠的小提琴演奏～' },
        { re: /(?:吹笛|笛子)/, names: ['吹笛子'], reply: '好呀，桌宠给你吹一段笛子～' },
        { re: /(?:放风筝|风筝)/, names: ['放风筝'], reply: '好呀，桌宠去放风筝啦～' },
        { re: /(?:骑木马|木马)/, names: ['骑木马'], reply: '好呀，桌宠去骑木马啦～' },
        { re: /(?:荡秋千|秋千)/, names: ['荡秋千'], reply: '好呀，桌宠去荡秋千啦～' },
        { re: /(?:玩水枪|水枪)/, names: ['玩水枪'], reply: '好呀，桌宠拿着水枪来啦～' },
        { re: /(?:吹气球|气球)/, names: ['吹气球'], reply: '好呀，桌宠来吹气球啦～' },
        { re: /(?:下五子棋|五子棋|下棋)/, names: ['下五子棋'], reply: '好呀，桌宠摆好棋盘啦～' },
        { re: /(?:踢毽子|毽子)/, names: ['踢毽子'], reply: '好呀，桌宠踢毽子给你看～' },
        { re: /(?:撸猫|摸摸猫)/, names: ['撸猫'], reply: '好呀，桌宠去撸猫啦～' },
        { re: /(?:抛球|三球抛接)/, names: ['三球抛接'], reply: '好呀，桌宠给你表演抛球～' },
        { re: /(?:烟花)/, names: ['放烟花'], reply: '好呀，桌宠放烟花给你看～' },
        { re: /(?:红包)/, names: ['收红包'], reply: '好呀，桌宠去收红包啦～' },
        { re: /(?:月饼)/, names: ['中秋赏月吃月饼'], reply: '好呀，桌宠吃月饼啦～' },
        { re: /(?:汤圆)/, names: ['吃汤圆'], reply: '好呀，桌宠吃汤圆啦～' },
        { re: /(?:饺子)/, names: ['吃饺子'], reply: '好呀，桌宠吃饺子啦～' },
        { re: /(?:粽子)/, names: ['吃粽子'], reply: '好呀，桌宠吃粽子啦～' },
        { re: /(?:年糕)/, names: ['吃年糕'], reply: '好呀，桌宠吃年糕啦～' },
        { re: /(?:刷牙)/, names: ['晨间刷牙'], reply: '好呀，桌宠去刷牙啦～' },
        { re: /(?:照镜子|镜子)/, names: ['照镜子'], reply: '好呀，桌宠去照照镜子～' },
        { re: /(?:换装|换衣服|试色)/, names: ['整体换装试色'], reply: '好呀，桌宠去换装啦～' },
        { re: /(?:拍桌子|拍桌|敲桌子)/, names: ['原地敲击桌面互动'], reply: '好呀，桌宠去敲桌子啦～' },
        { re: /(?:尾巴拍|拍地板|拍地)/, names: ['用鲸鱼尾巴拍打地面'], reply: '好呀，让桌宠用尾巴拍一拍～' },
        { re: /(?:摇扇|扇子|纳凉)/, names: ['摇扇纳凉'], reply: '好呀，桌宠摇着扇子纳凉～' },
        { re: /(?:下蹲|蹲下)/, names: ['原地重力下蹲压缩'], reply: '好呀，桌宠蹲下啦～' },
        { re: /(?:转个圈|旋转|转圈)/, names: ['小幅度原地360度旋转展示'], reply: '好呀，桌宠转个圈给你看～' },
        { re: /(?:吓一跳)/, names: ['被吓一跳'], reply: '好呀，桌宠被吓一跳啦～' },
        { re: /(?:变花|生花|开花)/, names: ['凭空生花'], reply: '好呀，桌宠给你变出一朵花～' },
        { re: /(?:拆礼物|礼物)/, names: ['拆礼物'], reply: '好呀，桌宠去拆礼物啦～' },
        { re: /(?:蓝鲸现世|大鲸鱼)/, names: ['蓝鲸现世'], reply: '好呀，让桌宠召唤蓝鲸～' },
        { re: /(?:生气|傲娇)/, names: ['点击回应-傲娇生气'], reply: '哎呀，桌宠傲娇生气了～' },
        { re: /(?:害羞|惊讶)/, names: ['点击回应-害羞惊讶'], reply: '呀，桌宠害羞了～' },
        { re: /(?:挠痒|咯咯笑)/, names: ['点击回应-挠痒咯咯笑'], reply: '嘿嘿，桌宠笑个不停～' },
        { re: /(?:开心|高兴|开心跃动)/, names: ['点击回应-开心跃动'], reply: '好呀，桌宠开心地蹦起来啦～' },
      ];
      function matchPetIntent(norm) {
        const m = String(norm || '').replace(/[。.!！?？~～\s]+$/g, '').match(new RegExp(PET_TARGET_RE));
        if (!m) return null;
        let rest = m[1].replace(/^(?:去|来|快|赶快|赶紧|乖乖|给我|帮我|再|现在就|先|一下|一下子|去帮我)+/, '').replace(/(?:吧|啦|呀|哦|嘛|呗|咯|喽|好不好|好吗|看看)+$/, '');
        if (!rest) return { type: 'help', reply: '你想让桌宠做什么呀？可以直接说：桌宠跳个舞、挥挥手、往右跑，或者去睡觉。' };
        if (/^(?:去)?(?:睡觉|睡吧|睡一觉|晚安|休眠|休息)/.test(rest) || rest === '睡') return { type: 'sleep' };
        if (/^(?:起床|醒来|醒醒|起来|别睡了|叫醒|快起床|快起来)/.test(rest)) return { type: 'wake' };
        // 方向移动：走 dsh-pet 的 line 位置指令（真的改变坐标），不是原地跑圈的动画。
        let dm = rest.match(/^(?:向|往|朝)?(右|左|上|下)(?:边|面|方|侧)?(?:方向)?(?:小跑|跑过去|奔跑|跑|走过去|走|挪过去|挪|移动过去|移动|滑过去|滑|冲过去|冲|过去|去)(?:一下|一点|几步|过去|一下下)?$/);
        if (!dm) dm = rest.match(/^(?:小跑|奔跑|跑|走|挪|移动|滑|冲)(?:向|往|到)?(右|左|上|下)(?:边|面|方|侧)?(?:去|一下|一点|几步|过去|一下下)?$/);
        if (!dm) dm = rest.match(/^(右|左|上|下)(?:边|面|方|侧)?(?:方向)?(?:小跑|奔跑|跑|走|挪|移动|滑过去|滑|移)(?:一下|一点|几步|过去|一下下)?$/);
        if (dm) {
          const dir = dm[1]; const map = { 右: 'right', 左: 'left', 上: 'up', 下: 'down' }; const d = map[dir];
          const replies = { right: '好嘞，让桌宠往右边小跑过去～', left: '好嘞，让桌宠往左边小跑过去～', up: '好嘞，让桌宠往上走一点～', down: '好嘞，让桌宠往下走一点～' };
          return { type: 'move', dir: d, reply: replies[d] };
        }
        for (const a of PET_ANIMS) if (a.re.test(rest)) return { type: 'anim', names: a.names, reply: a.reply };
        return null;
      }
      function petFailText(r) {
        const reason = (r && r.reason) || '';
        if (reason === 'locked') return '桌宠现在正忙或者被别人占着，等几秒再叫我吧。';
        if (reason === 'pet-not-displayed' || reason === 'display-mismatch') return '桌宠现在没有显示在屏幕上，我先叫不动她。';
        if (reason === 'no-sleep-animations') return '这只桌宠没有配置睡觉动画，所以还睡不了哦。';
        if (reason === 'unknown-animation' || reason === 'unknown-pet') return '桌宠说这个动作她不会，或者找不到她了。';
        return (r && (r.message || r.reason)) || '桌宠没有回应';
      }
      async function releasePetLock(lockId) {
        if (!lockId || S.petLockId !== lockId) return;
        S.petLockId = null;
        try { await postJSON(`${PET}/lock/release?pet=${encodeURIComponent(PET_ID)}`, { lockId }); } catch { /* ignore */ }
      }
      async function watchPetPlayback(lockId, playbackId) {
        const end = Date.now() + 19500;
        try {
          while (!S.disposed && Date.now() < end && S.petLockId === lockId) {
            await delay(650);
            if (S.petLockId !== lockId) return;
            let r = null;
            try { r = await getJSON(`${PET}/playback/${encodeURIComponent(playbackId)}`); } catch { continue; }
            const status = r && (r.status || (r.playback && r.playback.status));
            if ((r && r.ok === false) || status === 'ended' || status === 'failed' || status === 'cancelled') break;
          }
        } finally { await releasePetLock(lockId); }
      }
      async function handlePetMove(intent, rawText) {
        S.lastChatKind = ''; S.lastChatText = '';
        if (S.petBusy) { updateHeard('听到：' + rawText + '（桌宠还在表演，等一小下）'); return; }
        S.petBusy = true; S.awake = true; touchAwake('activity');
        addLog('user', rawText); updateHeard('听到：' + rawText); setPhase('pet');
        let lockId = null, keepForPlayback = false;
        try {
          if (S.petLockId) await releasePetLock(S.petLockId);
          // 先确认桌宠是醒着的；已经在醒着时 /wake 可能返回 changed:false，都不影响后续移动。
          try { await postJSON(`${PET}/wake?pet=${encodeURIComponent(PET_ID)}`, {}); } catch { /* ignore */ }
          let st = null;
          for (let i = 0; i < 6 && !st; i++) { try { st = await getJSON(`${PET}/state`); } catch { await delay(220); } }
          const m = st && st.pets && st.pets[PET_ID];
          const p = m && m.position && m.position.data;
          const cx = Number(p && p.x), cy = Number(p && p.y);
          if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
            addLog('system', '桌宠：没拿到当前坐标'); await speak('哎呀，我没找到桌宠现在在哪里，等一会儿再试试吧。', { bubble: false }); return;
          }
          const STEP = 0.15, MINX = 0.08, MAXX = 0.92, MINY = 0.18, MAXY = 0.82;
          let tx = cx, ty = cy;
          if (intent.dir === 'right') tx = Math.min(MAXX, cx + STEP);
          else if (intent.dir === 'left') tx = Math.max(MINX, cx - STEP);
          else if (intent.dir === 'up') ty = Math.max(MINY, cy - 0.12);
          else if (intent.dir === 'down') ty = Math.min(MAXY, cy + 0.12);
          if (Math.abs(tx - cx) < 0.004 && Math.abs(ty - cy) < 0.004) {
            const edge = { right: '最右边', left: '最左边', up: '最上面', down: '最下面' }[intent.dir];
            addLog('system', '桌宠已经在' + edge + '，无需继续移动。');
            await speak('桌宠已经在' + edge + '啦，再走就要出屏幕了。', { bubble: false }); return;
          }
          let surface = null, lastLock = null;
          for (const sf of ['desktop', 'web']) {
            const lr = await postJSON(`${PET}/lock?pet=${encodeURIComponent(PET_ID)}&surface=${sf}`, { ttl: 22000 });
            if (lr && lr.ok && lr.lockId) { lockId = lr.lockId; surface = sf; break; }
            lastLock = lr;
          }
          if (!lockId) { addLog('system', '桌宠：' + petFailText(lastLock)); await speak('哎呀，' + petFailText(lastLock), { bubble: false }); return; }
          S.petLockId = lockId;
          const facing = intent.dir === 'left' ? 'left' : intent.dir === 'right' ? 'right' : undefined;
          const animName = (intent.dir === 'left' || intent.dir === 'right') ? '开心小跑' : '原地漂浮踏步';
          const body = { name: animName }; if (facing) body.facing = facing;
          const ar = await postJSON(`${PET}/anim?pet=${encodeURIComponent(PET_ID)}&surface=${surface}&lock=${encodeURIComponent(lockId)}`, body);
          if (!ar || !ar.ok) { await releasePetLock(lockId); lockId = null; addLog('system', '桌宠：' + petFailText(ar)); await speak('哎呀，' + petFailText(ar), { bubble: false }); return; }
          const distance = Math.hypot(tx - cx, ty - cy);
          const duration = Math.max(650, Math.min(1800, Math.round(distance * 7600)));
          const pr = await postJSON(`${PET}/position?pet=${encodeURIComponent(PET_ID)}&surface=${surface}&lock=${encodeURIComponent(lockId)}`, { x: Number(tx.toFixed(4)), y: Number(ty.toFixed(4)), mode: 'line', duration });
          if (!pr || !pr.ok) { await releasePetLock(lockId); lockId = null; addLog('system', '桌宠：' + petFailText(pr)); await speak('哎呀，' + petFailText(pr), { bubble: false }); return; }
          addLog('system', `快速直连（未经过大模型）：桌宠向${{ right: '右', left: '左', up: '上', down: '下' }[intent.dir]}移动，${Math.round(duration / 100) / 10} 秒到位。`);
          await speak(intent.reply, { bubble: false });
          if (lockId && S.petLockId === lockId) {
            if (ar.playbackId) { keepForPlayback = true; watchPetPlayback(lockId, ar.playbackId).catch(() => {}); }
            else { keepForPlayback = true; const lk = lockId; S.timers.add(setTimeout(() => { releasePetLock(lk).catch(() => {}); }, Math.max(2500, duration + 900))); }
          }
        } catch (e) {
          if (lockId) await releasePetLock(lockId);
          addLog('system', '移动桌宠失败：' + shortErr(e)); await speak('哎呀，我没能让桌宠跑起来：' + shortErr(e), { bubble: false });
        } finally {
          S.petBusy = false;
          if (S.enabled && !S.speaking) setPhase('standby');
          if (S.awake && !S.busy) touchAwake('activity');
        }
      }

      async function handlePetIntent(intent, text) {
        S.lastChatKind = ''; S.lastChatText = '';
        if (intent && intent.type === 'help') {
          S.awake = true; touchAwake('activity'); addLog('user', text); updateHeard('听到：' + text); addLog('system', '本地快捷直连（未调用大模型）：等待桌宠动作指令。');
          await speak(intent.reply, { bubble: true }); return;
        }
        if (intent && intent.type === 'move') { await handlePetMove(intent, text); return; }
        if (S.petBusy) { updateHeard('听到：' + text + '（桌宠还在表演，等一小下）'); return; }
        S.petBusy = true; S.awake = true; touchAwake('activity');
        addLog('user', text); updateHeard('听到：' + text); setPhase('pet');
        try {
          if (intent.type === 'sleep' || intent.type === 'wake') {
            if (S.petLockId) await releasePetLock(S.petLockId);
            const r = await postJSON(`${PET}/${intent.type}?pet=${encodeURIComponent(PET_ID)}`, {});
            if (!r || !r.ok) { addLog('system', '桌宠：' + petFailText(r)); await speak('哎呀，' + petFailText(r), { bubble: false }); return; }
            if (intent.type === 'sleep') await speak('好，桌宠已经乖乖去睡觉啦。想叫醒她，就说「' + wakeWord() + '，让桌宠起床」。', { bubble: false });
            else await speak(r.changed ? '好，已经把桌宠叫起来啦。' : '桌宠早就醒着呢，精神得很。', { bubble: false });
            return;
          }
          if (S.petLockId) await releasePetLock(S.petLockId);
          let lockId = null, surface = null, lastLock = null;
          for (const sf of ['desktop', 'web']) {
            const lr = await postJSON(`${PET}/lock?pet=${encodeURIComponent(PET_ID)}&surface=${sf}`, { ttl: 22000 });
            if (lr && lr.ok && lr.lockId) { lockId = lr.lockId; surface = sf; break; }
            lastLock = lr;
          }
          if (!lockId) { addLog('system', '桌宠：' + petFailText(lastLock)); await speak('哎呀，' + petFailText(lastLock), { bubble: false }); return; }
          S.petLockId = lockId;
          const name = pick(intent.names);
          const r = await postJSON(`${PET}/anim?pet=${encodeURIComponent(PET_ID)}&surface=${surface}&lock=${encodeURIComponent(lockId)}`, { name });
          if (!r || !r.ok) { await releasePetLock(lockId); addLog('system', '桌宠：' + petFailText(r)); await speak('哎呀，' + petFailText(r), { bubble: false }); return; }
          await speak(intent.reply, { bubble: false });
          if (r.playbackId) { watchPetPlayback(lockId, r.playbackId).catch(() => {}); }
          else { S.timers.add(setTimeout(() => { releasePetLock(lockId).catch(() => {}); }, 8000)); }
        } catch (e) {
          if (S.petLockId) await releasePetLock(S.petLockId);
          addLog('system', '控制桌宠失败：' + shortErr(e)); await speak('哎呀，我没能控制到桌宠：' + shortErr(e), { bubble: false });
        } finally {
          S.petBusy = false;
          if (S.enabled && !S.speaking) setPhase('standby');
          if (S.awake && !S.busy) touchAwake('activity');
        }
      }

      function clearCancelConfirm() {
        S.awaitingCancel = false;
        S.cancelConfirmReadyAt = 0;
        if (S.cancelConfirmTimer) { clearTimeout(S.cancelConfirmTimer); S.cancelConfirmTimer = null; }
      }
      function armCancelConfirmTimeout() {
        if (S.cancelConfirmTimer) clearTimeout(S.cancelConfirmTimer);
        S.cancelConfirmReadyAt = Date.now() + CANCEL_CONFIRM_COOLDOWN_MS;
        S.cancelConfirmTimer = setTimeout(() => {
          S.cancelConfirmTimer = null;
          if (!S.awaitingCancel || !S.busy) return;
          clearCancelConfirm();
          addLog('system', '没有收到二次确认，停止请求已取消，任务继续运行。');
          if (S.enabled) setPhase(S.speaking ? 'speaking' : 'thinking');
          showHint('没有收到「确认结束」，停止请求已失效，任务继续运行。', false, 4000);
        }, Math.max(500, CANCEL_CONFIRM_MS - CANCEL_CONFIRM_COOLDOWN_MS));
      }
      async function askCancelConfirm(dismiss) {
        // 第一次听到“停/结束”：只停下来问一句，绝不直接取消后台 DSH 任务。
        clearCancelConfirm();
        S.awaitingCancel = true;
        if (S.speaking) stopSpeaking(); // 只打断本地 Acknowledgement/播报，不动后台任务
        S.awake = true; touchAwake('activity');
        setPhase('confirm-stop');
        updateHeard('听到：' + dismiss + '（需要再说一次确认才会停止）');
        addLog('system', '检测到停止意图，已暂停取消：请在 10 秒内说「确认结束」；任务仍在运行。');
        const prompt = S.reconfirmPrompt || '确定要结束当前任务吗？如果确定，请说「确认结束」；不想结束就说「继续」。';
        await speak(prompt, { bubble: false });
        if (!S.awaitingCancel || !S.busy) return;
        setPhase('confirm-stop');
        armCancelConfirmTimeout();
      }

      async function requestCancel(opts = {}) {
        const id = S.jobId;
        if (!id) {
          // 可能是 /command 还在路上：记下“用户已经喊停”，拿到 jobId 后立刻取消。
          if (S.busy) S.cancelRequested = true;
          return;
        }
        if (S.cancelRequested) return;
        S.cancelRequested = true;
        clearCancelConfirm();
        // 如果正在念“交给我吧 / 请确认一下”，先把旧播报停掉，避免和取消回执叠在一起。
        if (S.speaking) stopSpeaking();
        let r = null, err = null;
        try { r = await postJSON(API + '/cancel', { jobId: id }); }
        catch (e) { err = e; }
        S.awake = true; touchAwake('activity');
        const stopped = r && r.ok && r.job && (r.job.status === 'cancelled' || r.job.status === 'done' || r.job.status === 'error');
        if (stopped) {
          if (S.jobId === id) S.jobId = null;
          S.jobNeedsInput = false;
          if (r.job.status === 'done') { if (!opts.quiet) await speak('当前任务已经结束了，不用再操作啦。'); }
          else if (opts.quiet) addLog('system', '已放下上一条任务，语音恢复自由交流。');
          else await speak('好，已经结束当前语音任务啦。');
        } else if (err || !r) {
          // 取消请求没有送达：保留 jobId，继续跟踪后台任务，用户还能再喊一次。
          addLog('system', '停止任务失败：' + shortErr(err || 'DSH 没有回应'));
          await speak('哎呀，刚才没能停下来，请再对我说一次「停」或「结束」。');
        } else {
          const msg = r.message || 'DSH 没有确认停止';
          if (/没有找到/.test(msg)) {
            if (S.jobId === id) S.jobId = null;
            await speak('当前已经没有正在进行的语音任务啦。');
          } else {
            addLog('system', '停止任务失败：' + msg);
            await speak('哎呀，刚才没能停下来：' + msg);
          }
        }
        S.cancelRequested = false;
        touchAwake('activity');
      }

      async function handleCommand(cmd) {
        S.lastChatKind = ''; S.lastChatText = '';
        cmd = String(cmd || '').trim(); if (!cmd || S.busy) return;
        S.busy = true; S.cancelRequested = false; clearCancelConfirm(); S.awake = true; touchAwake('activity');
        addLog('user', cmd); setPhase('thinking');
        let r;
        try { r = await postJSON(API + '/command', { text: cmd, freshSession: S.freshSessionGranted === true }); }
        catch (e) { S.busy = false; S.cancelRequested = false; addLog('system', '连接 DSH 失败：' + shortErr(e)); await speak('哎呀，我没有连上 DSH，待会儿再试试吧。'); return; }
        if (!r || !r.ok) {
          S.busy = false; S.cancelRequested = false; const m = (r && r.message) || 'DSH 没有接受这条指令';
          if (r && r.code === 'busy') { await speak(m); return; }
          addLog('system', m); await speak('哎呀，出了点问题：' + m); return;
        }
        S.freshSessionGranted = false;
        const jobId = r.jobId; S.jobId = jobId;
        // 在 /command 发出、还没拿到 jobId 的瞬间用户喊了“停/结束”：拿到编号后立即补发取消。
        if (S.cancelRequested) {
          // 这里在进入下方 try/finally 之前提前返回，必须自己把忙碌状态收干净。
          S.cancelRequested = false;
          await requestCancel();
          S.busy = false; S.cancelRequested = false; S.awake = true; touchAwake('activity');
          if (S.enabled) setPhase(S.speaking ? 'speaking' : 'standby');
          return;
        }
        S.jobNeedsInput = false;
        let needsAnnounced = false, needsSince = 0, lastStatus = '', workingSince = 0, netErrors = 0;
        try {
          await speak(pick(ACK_LINES), { bubble: false, record: false });
          const started = Date.now();
          for (;;) {
            await delay(650);
            if (S.jobId !== jobId) return;
            let sr;
            try { sr = await getJSON(API + '/job?id=' + encodeURIComponent(jobId)); netErrors = 0; }
            catch (e) { netErrors++; if (netErrors > 30) { addLog('system', '查询任务状态失败：' + shortErr(e)); setPhase('error'); break; } continue; }
            if (S.jobId !== jobId) return;
            if (!sr.ok) { addLog('system', sr.message || '查询任务失败'); setPhase('error'); break; }
            const job = sr.job;
            if (S.cancelRequested || S.awaitingCancel) continue; // 等二次确认/等 /cancel 时保持任务运行，不抢着播报或覆盖确认阶段
            if (job.status === 'working') {
              setPhase('thinking');
              if (lastStatus !== 'working') { workingSince = Date.now(); S.jobNeedsInput = false; }
              // 刚才的确认已经回答、任务重新开始工作：下一次确认重新计时。
              if (needsAnnounced && Date.now() - workingSince > 1800) { needsAnnounced = false; needsSince = 0; }
            }
            else if (job.status === 'needs-input') {
              S.jobNeedsInput = true;
              setPhase('needs-input');
              if (!needsAnnounced) {
                needsAnnounced = true;
                needsSince = Date.now();
                const kind = (job.pendingInput || []).join(',');
                await speak('这一步需要你确认一下，麻烦点开 DSH 窗口里「' + assistantName() + '语音助手」这个会话，点一下允许或者回答我哦。' + (kind.includes('question') ? '它好像有个问题要问你。' : '') + '不想继续或者想换个要求，直接说「取消」或新的吩咐就行。');
                if (S.jobId !== jobId) return;
              }
              // 不把语音永久卡在等待人工点击上：30 秒仍无人确认就自动放下这条任务，恢复自由交流。
              if (needsSince && Date.now() - needsSince > 30000 && !S.cancelRequested && !S.awaitingCancel) {
                addLog('system', '这条任务等你确认超过 30 秒，我先结束它，把语音交还给你。');
                await requestCancel({ quiet: true });
                break;
              }
            } else if (job.status === 'done') {
              S.jobNeedsInput = false;
              setPhase('speaking');
              if (S.jobId === jobId) S.jobId = null; // 任务已结束，不再响应“取消后台任务”
              const reply = String(job.reply || '').trim() || '任务已经执行完啦。';
              S.lastReply = reply;
              await speak(reply);
              break;
            } else if (job.status === 'cancelled') {
              S.jobNeedsInput = false;
              if (S.jobId === jobId) await speak('好，已经停下来啦。', { record: false });
              break;
            } else if (job.status === 'error') {
              addLog('system', '任务出错：' + (job.error || '未知错误'));
              await speak('哎呀，任务出了点问题：' + (job.error || '未知错误'));
              break;
            }
            lastStatus = job.status;
            if (Date.now() - started > 11 * 60 * 1000) {
              S.jobId = null; try { await postJSON(API + '/cancel', { jobId }); } catch { /* ignore */ }
              await speak('这个任务有点久，我先帮你停下来啦。'); break;
            }
          }
        } catch (e) {
          addLog('system', '处理回复时出错：' + shortErr(e)); setPhase('error');
        } finally {
          if (S.jobId === jobId) S.jobId = null;
          S.busy = false; S.jobNeedsInput = false; S.cancelRequested = false; clearCancelConfirm(); S.awake = true; touchAwake('activity');
          if (S.enabled) setPhase(S.speaking ? 'speaking' : 'standby');
        }
      }

      async function routeUtterance(text, opts = {}) {
        const norm = normText(text); if (!norm) return;
        if (S.awake) touchAwake(opts.fromVoice ? 'heard-voice' : 'typed');
        if (opts.typed) {
          // typed input doesn't require wake when already awake; otherwise it goes through the same wake logic
        }
        if (S.busy) {
          if (S.awaitingCancel) {
            // 正在等二次确认：只有明确的“确认结束”才会真正取消。
            if (opts.fromVoice && Date.now() < S.cancelConfirmReadyAt) return;
            if (isCancelConfirmNorm(norm)) {
              const heard = norm;
              clearCancelConfirm();
              S.awake = true; touchAwake('activity');
              updateHeard('听到：' + (opts.typed ? text : '确认结束'));
              addLog('system', '已收到二次确认' + (opts.typed ? '' : '（语音）') + '：正在结束当前任务。');
              if (S.enabled) setPhase('thinking');
              await requestCancel(); return;
            }
            if (isDismissCancelNorm(norm)) {
              clearCancelConfirm();
              S.awake = true; touchAwake('activity');
              updateHeard('听到：' + text + '（继续任务）');
              addLog('system', '已取消停止请求，任务继续运行。');
              if (S.enabled) setPhase('thinking');
              await speak('好，任务继续运行，不结束啦。', { bubble: false }); return;
            }
            if (isCancelNorm(norm)) {
              // 还在确认窗口里又说了一遍“停/结束”：重新提示，仍不直接取消。
              if (S.speaking) stopSpeaking();
              S.cancelConfirmReadyAt = Number.MAX_SAFE_INTEGER;
              if (S.enabled) setPhase('confirm-stop');
              await speak('还没有结束哦，请明确说「确认结束」来确认，或者说「继续」保留当前任务。', { bubble: false });
              if (S.awaitingCancel && S.busy) { setPhase('confirm-stop'); armCancelConfirmTimeout(); }
              return;
            }
            // 既非确认也非拒绝的零散语音/输入：取消这次停止请求，任务照常继续。
            clearCancelConfirm();
            addLog('system', '二次确认未通过（听到其他内容），任务继续运行。');
            if (S.enabled) setPhase('thinking');
            updateHeard('听到：' + text + '（未确认，任务继续）');
            return;
          }
          // 等待人工确认/回答时：不能把主人后面说的话全吞掉，否则听感上就是“卡住没交流”。
          if (S.jobNeedsInput) {
            if (isCancelNorm(norm)) {
              S.awake = true; touchAwake('activity');
              updateHeard('听到：' + text + '（直接取消等待中的任务）');
              addLog('system', '任务正停在确认环节，按你的语音要求直接取消。');
              await requestCancel(); return;
            }
            const isApprovalLike = /^(?:允许|同意|可以|好|好的|行|行吧|确认|确定|没问题|批准|通过|嗯|嗯嗯)(?:呀|啊|吧|啦|哦|的)?$/.test(norm);
            if (isApprovalLike) {
              if (!S.speaking) await speak('这一条需要你在 DSH 窗口里点一下允许或者回答。不想继续的话，可以对我说取消。', { record: false });
              return;
            }
            // 主人已经说出了新的要求：先放下卡在确认环节的旧任务，再正常处理新话，绝不吞掉。
            if (S.speaking) stopSpeaking();
            S.awake = true; touchAwake('activity');
            updateHeard('听到：' + text + '（先放下等待确认的旧任务）');
            addLog('system', '上一条任务还在等待确认，先按你的新吩咐放下它，再继续交流。');
            await requestCancel({ quiet: true });
            for (let i = 0; i < 40 && (S.busy || S.jobId); i++) await delay(80);
            if (S.busy || S.jobId) return;
            S.awake = true; touchAwake('activity');
            if (S.enabled) setPhase('standby');
            await routeUtterance(text, opts);
            return;
          }
          if (isCancelNorm(norm)) { await askCancelConfirm(String(text).trim() || norm); return; }
          // 任务正常执行中：不装哑巴，用一句简短口播告诉主人可以取消；忽略可能的 TTS 回声。
          if (!S.speaking && Date.now() - (S.busyNoticeAt || 0) > 8000) {
            S.busyNoticeAt = Date.now();
            updateHeard('听到：' + text + '（还在忙，说「停」或「结束」可以取消）');
            await speak('我还在处理上一条任务，稍等一下。想结束的话说「停」或「结束」。', { record: false });
          }
          return;
        }
        if (opts.fromVoice) { S.recognizing = false; }
        if (S.speaking || S.recognizing) return;
        // 自然结束交流：晚安、睡觉、待机、休眠、结束对话……先回到待机，再温柔道别；下次喊唤醒词重新进入交流。
        if (S.awake && isStopNorm(norm)) {
          const phrase = stripWakePrefix(norm) || norm;
          enterStandby('sleep-word'); updateHeard('听到：' + text);
          await speak(farewellFor(phrase)); return;
        }
        const hit = findWake(norm);
        if (hit) {
          const rest = hit.rest || '';
          // “大肥鱼，您好 / 谢谢 / 你真棒”：有唤醒词但没有任务，直接本地自然应答，不走 DSH，也不说“我这就去办”。
          const greetKind = rest ? matchSmallTalk(rest) : (hit.pre ? matchSmallTalk(hit.pre) : '');
          if (greetKind) { await handleSmallTalk(greetKind, rest || hit.pre, String(text).trim()); return; }
          if (isWakeFillerRest(rest)) {
            S.awake = true; touchAwake('wake');
            updateHeard('听到：' + text);
            await speak(pick(wakeLines())); return;
          }
          S.awake = true; touchAwake('activity');
          const workflowIntent = await matchWorkflowIntent(rest);
          if (workflowIntent) { await handleWorkflowIntent(workflowIntent, rest); return; }
          if (await handleAppAction(rest, normText(rest))) return;
          const quickApp = matchQuickApp(rest);
          if (quickApp) { await handleQuickApp(quickApp, rest); return; }
          const petIntent = matchPetIntent(rest);
          if (petIntent) { updateHeard('听到：' + rest); await handlePetIntent(petIntent, rest); return; }
          if (isStopNorm(rest)) {
            const phrase = stripWakePrefix(rest) || rest;
            enterStandby('sleep-word'); updateHeard('听到：' + text);
            await speak(farewellFor(phrase)); return;
          }
          updateHeard('听到：' + text);
          await handleCommand(rest); return;
        }
        if (!S.awake) return;
        // 交流中（无需再说唤醒词）也先判断是不是纯闲聊，本地直答。
        if (await handleAppAction(String(text).trim(), norm)) return;
        const smallTalk = matchSmallTalk(norm);
        if (smallTalk) { await handleSmallTalk(smallTalk, norm, String(text).trim()); return; }
        const workflowIntent = await matchWorkflowIntent(norm);
        if (workflowIntent) { await handleWorkflowIntent(workflowIntent, String(text).trim()); return; }
        const quickApp = matchQuickApp(norm);
        if (quickApp) { await handleQuickApp(quickApp, String(text).trim()); return; }
        const petIntent = matchPetIntent(norm);
        if (petIntent) { S.awake = true; touchAwake('activity'); await handlePetIntent(petIntent, String(text).trim()); return; }
        if (isStopNorm(norm)) {
          const phrase = stripWakePrefix(norm) || norm;
          enterStandby('sleep-word'); updateHeard('听到：' + text);
          await speak(farewellFor(phrase)); return;
        }
        if (isCancelNorm(norm)) { enterStandby('sleep-word'); await speak('好～那我先休息了，需要我再喊「' + wakeWord() + '」。'); return; }
        updateHeard('听到：' + text);
        await handleCommand(String(text).trim());
      }

      // ================= 麦克风采集 + VAD =================
      function resetCapture() { S.capturing = false; S.hot = 0; S.silence = 0; S.voiced = 0; S.seg = []; S.pre = []; }
      function rmsOf(f) { let sum = 0; for (let i = 0; i < f.length; i++) sum += f[i] * f[i]; return Math.sqrt(sum / f.length); }

      function updateNoiseUI() {
        if (!el.noiseState) return;
        let text = '随语音开启', cls = 'noiseState';
        if (S.denoise === 'starting') text = '正在加载人声增强…';
        else if (S.denoise === 'active') { text = '● GTCRN 人声增强 · 运行中'; cls += ' active'; }
        else if (S.denoise === 'fallback') { text = '浏览器降噪 · 增强已回退'; cls += ' fallback'; }
        else if (S.denoise === 'error') { text = '降噪未启动'; cls += ' fallback'; }
        el.noiseState.className = cls;
        el.noiseState.textContent = text;
        el.noiseState.title = S.denoiseReason || '本地 16 kHz 神经网络人声增强';
        if (el.noiseNote) el.noiseNote.textContent = S.denoise === 'fallback'
          ? '增强引擎未能在当前音频环境加载，已自动回退到浏览器降噪并继续正常工作。'
          : '本地 AI 人声增强：自动压低风扇、空调、键盘、车流、音乐等背景噪声，只把提炼后的清晰人声送去识别。';
      }

      // ================= 主人声纹（本机 CAM++ 192 维声纹，先核验再送去识别） =================
      const VP_REC_SECONDS = 4.6;
      function updateVoiceprintUI() {
        if (!el.voiceprintState) return;
        const vp = S.vp, st = vp.status;
        const gateOn = vp.enabled !== false;
        let text = gateOn ? '未录入 · 仅认主人' : '未录入 · 校验已关闭', cls = 'noiseState fallback';
        if (st === 'recording') { text = '● 录入中 ' + ((performance.now() - vp.start) / 1000).toFixed(1) + ' 秒'; cls = 'noiseState active'; }
        else if (st === 'enrolling') { text = '正在提取声纹…'; cls = 'noiseState'; }
        else if (st === 'verifying') { text = '核验主人声纹中…'; cls = 'noiseState'; }
        else if (vp.enrolled && gateOn) { text = '● 已锁定主人声纹'; cls = 'noiseState active'; }
        else if (!gateOn) { text = vp.enrolled ? '● 声纹校验已关闭' : '未录入 · 校验已关闭'; cls = 'noiseState fallback'; }
        else if (st === 'error') { text = '录入失败'; cls = 'noiseState fallback'; }
        el.voiceprintState.className = cls;
        el.voiceprintState.textContent = text;
        if (el.vpRecBtn) {
          el.vpRecBtn.disabled = st === 'enrolling' || !!vp.busy;
          el.vpRecBtn.textContent = st === 'recording' ? '■ 完成并保存' : st === 'enrolling' ? '⏳ 正在提取声纹…' : (vp.enrolled ? '🎙 重新录入声纹' : '🎙 录入我的声纹');
        }
        if (el.vpGateBtn) {
          el.vpGateBtn.disabled = st === 'recording' || st === 'enrolling' || st === 'verifying' || !!vp.busy;
          el.vpGateBtn.textContent = gateOn ? '关闭声纹校验' : '开启声纹校验';
          el.vpGateBtn.setAttribute('aria-pressed', gateOn ? 'true' : 'false');
          el.vpGateBtn.title = gateOn ? '当前只认主人声音；点击关闭校验（保留已录入声纹）' : '当前不区分说话人；点击重新开启只认主人';
        }
        if (el.vpClearBtn) el.vpClearBtn.hidden = !vp.enrolled || st === 'recording' || st === 'enrolling' || st === 'verifying' || !!vp.busy;
        if (el.voiceprintNote) {
          if (vp.error) el.voiceprintNote.textContent = vp.error;
          else if (vp.enrolled && gateOn) el.voiceprintNote.textContent = '仅主人本人通过核验的语音才会送去语音识别；旁人、歌曲、电视和 TTS 播报会被静默忽略。已锁定 ' + (vp.dim || 192) + ' 维声纹，已放行 ' + vp.accepted + ' 段，已拦截 ' + vp.rejected + ' 段。' + (Number.isFinite(vp.lastScore) ? '最近一次相似度 ' + vp.lastScore.toFixed(3) + '（阈值 ' + Number(vp.threshold || 0.55).toFixed(2) + '）。' : '');
          else if (!gateOn) el.voiceprintNote.textContent = vp.enrolled ? '声纹校验已关闭：不再区分是谁的声音，清晰人声都可触发互动；已录入的 ' + (vp.dim || 192) + ' 维主人声纹仍保留在本机，点「开启声纹校验」立即恢复只认主人。' : '声纹校验已关闭：无需录入声纹，清晰人声都可触发互动。需要恢复「只认主人」时点「开启声纹校验」，再录入 3–5 秒声纹即可。';
          else el.voiceprintNote.textContent = '只认主人的真实声音：点「录入我的声纹」，自然说 3–5 秒；录好后自动开启语音。旁人、歌曲、电视和 TTS 播报不会触发互动；声纹只保存在这台电脑。';
        }
      }
      function resetVpState() {
        const vp = S.vp;
        if (vp.tick) clearInterval(vp.tick);
        if (vp.timer) clearTimeout(vp.timer);
        vp.tick = null; vp.timer = null;
        try { if (vp.stream) vp.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
        vp.stream = null; vp.recorder = null; vp.chunks = [];
        if (vp.status === 'recording' || vp.status === 'enrolling') vp.status = 'idle';
        vp.autoEnable = false;
      }
      async function loadVoiceprintStatus() {
        try {
          const r = await getJSON(API + '/voiceprint/status');
          if (r && r.ok) {
            S.vp.enrolled = !!r.enrolled; S.vp.enabled = r.enabled !== false; S.vp.dim = r.dim || 192; S.vp.threshold = r.threshold || null;
            if (S.vp.status !== 'recording' && S.vp.status !== 'enrolling') S.vp.status = 'idle';
            S.vp.error = r.enrolled ? '' : '';
          }
        } catch (e) { S.vp.error = '声纹接口暂时连不上：' + shortErr(e); }
        updateVoiceprintUI();
        return S.vp;
      }
      function stopVoiceprintRecording() {
        const vp = S.vp;
        if (vp.status !== 'recording' || !vp.recorder) return;
        try { if (vp.recorder.state !== 'inactive') vp.recorder.stop(); } catch { try { vp.recorder.onstop(); } catch { /* ignore */ } }
      }
      async function startVoiceprintRecording({ autoEnable = true } = {}) {
        const vp = S.vp;
        if (vp.status === 'recording') { stopVoiceprintRecording(); return; }
        if (vp.status === 'enrolling' || vp.status === 'verifying') { showHint('声纹正在处理中，稍等一下～', false, 1800); return; }
        if (S.rec.state !== 'idle' || S.importing) { showHint('请先完成当前的音色录入，再录主人声纹。', true, 3200); return; }
        if (S.enabled) disableVoice();
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') { vp.status = 'error'; vp.error = '当前浏览器不支持麦克风声纹录入。'; updateVoiceprintUI(); return; }
        vp.autoEnable = !!autoEnable; vp.error = ''; vp.status = 'recording'; vp.chunks = []; vp.start = performance.now();
        updateVoiceprintUI();
        showHint('请自然说 3–5 秒，例如：「' + wakeWord() + '，今天也辛苦了，以后就由我来帮你吧。」', false, 5200);
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, voiceIsolation: true }, video: false });
        } catch (e) {
          vp.status = 'error'; vp.error = '打不开麦克风录入声纹：' + shortErr(e); vp.autoEnable = false; updateVoiceprintUI(); return;
        }
        vp.stream = stream;
        let rec;
        try { rec = new MediaRecorder(stream); } catch (e) { resetVpState(); vp.status = 'error'; vp.error = '当前浏览器无法录制声纹：' + shortErr(e); updateVoiceprintUI(); return; }
        vp.recorder = rec;
        rec.ondataavailable = (ev) => { try { if (ev.data && ev.data.size) vp.chunks.push(ev.data); } catch { /* ignore */ } };
        rec.onerror = (ev) => { resetVpState(); vp.status = 'error'; vp.error = '录入声纹时出错：' + String((ev && ev.error && ev.error.message) || '未知错误'); updateVoiceprintUI(); };
        rec.onstop = async () => {
          if (vp.tick) clearInterval(vp.tick); if (vp.timer) clearTimeout(vp.timer); vp.tick = null; vp.timer = null;
          try { if (vp.stream) vp.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
          const chunks = vp.chunks.slice(); vp.chunks = []; vp.stream = null; vp.recorder = null;
          const elapsed = (performance.now() - vp.start) / 1000;
          if (elapsed < 1.2 || !chunks.length) { vp.status = 'error'; vp.error = '说话时间太短了，请至少自然说 2 秒再点完成。'; vp.autoEnable = false; updateVoiceprintUI(); return; }
          vp.status = 'enrolling'; updateVoiceprintUI();
          try {
            const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
            const wav = await blobToWav24k(blob);
            if (wav.seconds > 19.5) { vp.status = 'error'; vp.error = '声纹录音太长，请控制在 3–5 秒。'; vp.autoEnable = false; updateVoiceprintUI(); return; }
            const dataUrl = 'data:audio/wav;base64,' + bytesToBase64(wav.bytes);
            const r = await postJSON(API + '/voiceprint/enroll', { audio: dataUrl });
            if (!r || !r.ok) { vp.status = 'error'; vp.error = '声纹录入失败：' + ((r && r.message) || '本机声纹模型没有给出结果'); vp.autoEnable = false; updateVoiceprintUI(); return; }
            vp.enrolled = true; vp.dim = r.dim || 192; vp.threshold = r.threshold || null; vp.status = 'idle'; vp.error = ''; vp.rejected = 0; vp.accepted = 0; vp.lastScore = null;
            updateVoiceprintUI();
            const msg = vp.enabled !== false ? '主人声纹已录入并锁定，以后只认你的真实声音。' : '主人声纹已录入；声纹校验当前关闭，需要时点「开启声纹校验」即可恢复只认主人。';
            addLog('system', msg); showHint(msg, false, 3600);
            const go = vp.autoEnable; vp.autoEnable = false;
            if (go) await enableVoice(true);
          } catch (e) { vp.status = 'error'; vp.error = '声纹录入失败：' + shortErr(e); vp.autoEnable = false; updateVoiceprintUI(); }
        };
        try { rec.start(250); } catch (e) { resetVpState(); vp.status = 'error'; vp.error = '无法开始录制声纹：' + shortErr(e); updateVoiceprintUI(); return; }
        vp.timer = setTimeout(() => { if (vp.recorder === rec && vp.status === 'recording') stopVoiceprintRecording(); }, VP_REC_SECONDS * 1000);
        vp.tick = setInterval(() => { if (vp.status === 'recording') updateVoiceprintUI(); }, 100);
        updateVoiceprintUI();
      }
      async function clearVoiceprint() {
        const vp = S.vp;
        if (vp.status === 'recording' || vp.status === 'enrolling' || vp.status === 'verifying') return;
        const gateOn = vp.enabled !== false;
        if (S.enabled && gateOn) disableVoice();
        try {
          const r = await postJSON(API + '/voiceprint/reset', {});
          if (!r || !r.ok) { showHint('清除声纹失败：' + ((r && r.message) || '未知错误'), true); return; }
          vp.enrolled = false; vp.status = 'idle'; vp.error = ''; vp.rejected = 0; vp.accepted = 0; vp.lastScore = null;
          updateVoiceprintUI();
          if (gateOn) { addLog('system', '已清除主人声纹，语音唤醒已关闭。'); showHint('主人声纹已清除；声纹校验仍开启，下次开启语音前需要重新录入。', false, 3600); }
          else { addLog('system', '已删除主人声纹档案；声纹校验保持关闭。'); showHint('主人声纹档案已删除；声纹校验保持关闭，清晰人声仍可正常互动。', false, 3600); }
        } catch (e) { showHint('清除声纹失败：' + shortErr(e), true); }
      }
      async function setVoiceprintEnabled(nextEnabled) {
        const vp = S.vp;
        if (vp.status === 'recording' || vp.status === 'enrolling' || vp.status === 'verifying' || vp.busy) return;
        vp.busy = true; vp.error = ''; updateVoiceprintUI();
        try {
          const r = await postJSON(API + '/voiceprint/enabled', { enabled: !!nextEnabled });
          if (!r || !r.ok) { showHint('切换声纹校验失败：' + ((r && r.message) || '未知错误'), true, 3800); return; }
          vp.enabled = r.enabled !== false;
          vp.enrolled = !!r.enrolled; vp.dim = r.dim || vp.dim || 192; vp.threshold = r.threshold || vp.threshold;
          vp.accepted = 0; vp.rejected = 0; vp.lastScore = null; vp.status = 'idle';
          if (!vp.enabled) {
            const msg = '已关闭主人声纹校验：清晰人声都可触发互动；已录入的声纹档案仍保留。';
            addLog('system', msg); showHint(msg, false, 3800);
          } else if (!vp.enrolled) {
            if (S.enabled) disableVoice();
            const msg = '已开启主人声纹校验：还没有录入声纹，请点「🎙 录入我的声纹」并自然说 3–5 秒。';
            addLog('system', msg); showHint(msg, true, 4600);
          } else {
            const msg = '已开启主人声纹校验：只放行通过核验的主人声音。';
            addLog('system', msg); showHint(msg, false, 3200);
          }
        } catch (e) { showHint('切换声纹校验失败：' + shortErr(e), true); }
        finally { vp.busy = false; updateVoiceprintUI(); }
      }
      async function verifyOwnerAudio(audio) {
        const vp = S.vp;
        if (vp.enabled === false) return { ok: true, match: true, bypassed: true };
        if (!vp.enrolled) return { ok: false, match: false, error: 'not_enrolled' };
        const prev = vp.status; vp.status = 'verifying'; updateVoiceprintUI();
        try {
          const r = await postJSON(API + '/voiceprint/verify', { audio });
          if (!r || !r.ok) { vp.error = '声纹核验失败：' + ((r && r.message) || '模型未返回结果'); vp.status = prev === 'verifying' ? 'idle' : prev; updateVoiceprintUI(); return { ok: false, match: false, error: vp.error }; }
          vp.error = '';
          if (r.match) { vp.accepted++; vp.lastScore = r.score; }
          else { vp.rejected++; vp.lastScore = r.score; }
          vp.status = 'idle'; updateVoiceprintUI();
          return { ok: true, match: !!r.match, score: r.score, threshold: r.threshold };
        } catch (e) {
          vp.status = 'idle'; vp.error = '声纹核验暂时不可用，已按未通过处理：' + shortErr(e); updateVoiceprintUI();
          return { ok: false, match: false, error: vp.error };
        }
      }

      function decodeGtcrnWasm() {
        const bin = atob(GTCRN_WASM_B64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes.buffer;
      }

      // 音频链：麦克风 → GTCRN（本地神经网络人声增强，约 24ms 帧延迟）→ 自适应 VAD。
      // 模型随客户端打包在本地运行；任何加载异常都自动旁路到原始麦克风，避免“开启后听不见”。
      async function createGtcrnNode(a) {
        if (!a.audioWorklet || typeof AudioWorkletNode === 'undefined') throw new Error('AudioWorklet 不可用');
        if (a.sampleRate !== 16000 && a.sampleRate !== 48000) throw new Error('当前采样率不支持人声增强：' + a.sampleRate);
        const url = URL.createObjectURL(new Blob([GTCRN_WORKLET_SOURCE], { type: 'application/javascript' }));
        let timer = null;
        try {
          await Promise.race([
            a.audioWorklet.addModule(url),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('人声增强模块加载超时')), 2500); }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
          try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        }
        return new AudioWorkletNode(a, '@sapphi-red/web-noise-suppressor/gtcrn', {
          numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
          channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers',
          processorOptions: { maxChannels: 1, wasmBinary: decodeGtcrnWasm() },
        });
      }

      function bypassDenoise(node, reason) {
        if (!node || denoiseNode !== node) return;
        try { node.port.postMessage('destroy'); } catch { /* ignore */ }
        try { node.disconnect(); } catch { /* ignore */ }
        denoiseNode = null;
        if (sourceNode && procNode) {
          try { sourceNode.disconnect(); } catch { /* ignore */ }
          try { sourceNode.connect(procNode); } catch { /* ignore */ }
        }
        S.denoise = 'fallback'; S.denoiseEngine = ''; S.denoiseReason = String(reason || 'processor-error');
        updateNoiseUI();
      }

      function onAudio(ev) {
        if (!S.enabled || S.disposed) return;
        const input = ev.inputBuffer.getChannelData(0);
        const frame = new Float32Array(input.length);
        frame.set(input);
        const rms = rmsOf(frame);
        S.uiLevel = rms;
        // 普通播报时保持静音；但后台任务运行中允许“语音打断”：只用于听清「停 / 结束」这类短指令。
        const bargeIn = S.speaking && S.busy && !!S.jobId && !S.cancelRequested && !S.awaitingCancel;
        if ((S.speaking && !bargeIn) || S.recognizing || !ac) { resetCapture(); return; }
        const thr = Math.max(0.01, S.noise * 3.2 + 0.004) / S.sens;
        if (!S.capturing) {
          S.pre.push(frame); if (S.pre.length > 3) S.pre.shift();
          if (rms < thr) { S.noise = S.noise * 0.92 + Math.min(rms, 0.06) * 0.08; S.hot = 0; }
          else {
            S.hot++;
            if (S.hot >= 2) { S.capturing = true; S.seg = S.pre.slice(); S.pre = []; S.silence = 0; S.voiced = 1; if (S.awake) touchAwake('voice-activity'); }
          }
        } else {
          S.seg.push(frame);
          if (rms > thr * 0.7) { S.silence = 0; S.voiced++; } else S.silence++;
          const totalFrames = S.seg.length;
          if (S.silence >= 5 || totalFrames >= 94) {
            const seg = S.seg; const voiced = S.voiced;
            resetCapture();
            if (voiced >= 3) processSegment(seg);
          }
        }
      }

      function resampleTo16k(samples, fromRate) {
        if (fromRate === 16000) return samples;
        const ratio = fromRate / 16000; const n = Math.floor(samples.length / ratio);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const pos = i * ratio; const i0 = Math.floor(pos); const frac = pos - i0;
          const a = samples[i0] || 0; const b = samples[Math.min(samples.length - 1, i0 + 1)] || 0;
          out[i] = a * (1 - frac) + b * frac;
        }
        return out;
      }
      function encodeWav16k(samples) {
        const buf = new ArrayBuffer(44 + samples.length * 2); const dv = new DataView(buf);
        const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
        ws(0, 'RIFF'); dv.setUint32(4, 36 + samples.length * 2, true); ws(8, 'WAVE'); ws(12, 'fmt ');
        dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true);
        dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); ws(36, 'data'); dv.setUint32(40, samples.length * 2, true);
        for (let i = 0; i < samples.length; i++) { let s = samples[i]; if (!(s === s)) s = 0; s = Math.max(-1, Math.min(1, s)); dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
        return new Uint8Array(buf);
      }
      function bytesToBase64(u8) {
        let bin = ''; const chunk = 0x8000;
        for (let i = 0; i < u8.length; i += chunk) bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
        return btoa(bin);
      }

      async function processSegment(frames) {
        S.recognizing = true;
        try {
          let total = 0; for (const f of frames) total += f.length;
          const merged = new Float32Array(total); let off = 0;
          for (const f of frames) { merged.set(f, off); off += f.length; }
          const pcm = resampleTo16k(merged, S.sampleRate || 16000);
          if (pcm.length < 1600 * 0.25) return;
          const wav = encodeWav16k(pcm);
          const audio = bytesToBase64(wav);
          // 声纹闸门开启时，只有通过主人声纹核验的语音才允许进入 ASR 和任何指令路由。
          // 关闭校验时跳过声纹模型，清晰人声都可进入识别；失败一律关闭，不放行。
          if (S.vp.enabled !== false) {
            if (!S.vp.enrolled) return;
            const owner = await verifyOwnerAudio(audio);
            if (!owner.ok || !owner.match) return;
          }
          setPhase('recognizing');
          const data = await postJSON(PET + '/voice/hear', { audio, provider: 'dsh' });
          if (!data || !data.ok) { showHint('语音识别没有成功：' + ((data && data.message) || data && data.reason || '未知原因'), true, 6000); return; }
          const text = String(data.text || '').trim();
          if (!text) return;
          const bargeEcho = S.busy && S.speaking && !isCancelNorm(normText(text));
          if (!bargeEcho) updateHeard('听到：' + text);
          // 识别已完成：先放开 recognizing 闸门，否则 routeUtterance 会把自己刚送来的文本当成“正在识别”直接丢弃
          S.recognizing = false;
          if (bargeEcho) return;
          await routeUtterance(text, { fromVoice: true });
        } catch (e) {
          showHint('语音识别请求失败：' + shortErr(e), true, 6000);
        } finally {
          S.recognizing = false;
          if (S.enabled) setPhase(S.speaking ? 'speaking' : (S.busy ? (S.awaitingCancel ? 'confirm-stop' : (S.phase === 'needs-input' ? 'needs-input' : 'thinking')) : 'standby'));
        }
      }

      async function startMic() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('当前环境不支持麦克风采集');
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('浏览器不支持音频处理');
        setPhase('starting'); updateHeard('正在打开麦克风…');
        S.denoise = 'starting'; S.denoiseEngine = ''; S.denoiseReason = ''; S.denoiseMs = 0; updateNoiseUI();
        mediaStream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, voiceIsolation: true }, video: false });
        let a;
        try { a = new AC({ sampleRate: 16000, latencyHint: 'interactive' }); } catch { a = new AC(); }
        if (a.state === 'suspended') { try { await a.resume(); } catch { /* ignore */ } }
        ac = a; S.sampleRate = a.sampleRate || 16000;
        sourceNode = a.createMediaStreamSource(mediaStream);
        procNode = a.createScriptProcessor(2048, 1, 1);
        procNode.onaudioprocess = onAudio;
        sinkNode = a.createGain(); sinkNode.gain.value = 0;
        const t0 = performance.now();
        try {
          const node = await createGtcrnNode(a);
          denoiseNode = node;
          node.addEventListener('processorerror', () => bypassDenoise(node, 'processor-error'));
          node.connect(procNode);
          sourceNode.connect(node);
          S.denoise = 'active'; S.denoiseEngine = 'gtcrn-wasm'; S.denoiseReason = '';
          S.denoiseMs = Math.round(performance.now() - t0);
        } catch (e) {
          // 字体/旧浏览器/受限上下文回退：仍保留浏览器自带 noiseSuppression / echoCancellation / AGC。
          if (denoiseNode) { try { denoiseNode.port.postMessage('destroy'); denoiseNode.disconnect(); } catch { /* ignore */ } denoiseNode = null; }
          console.warn('[bigfish-voice] GTCRN 人声增强不可用，已回退浏览器降噪：', shortErr(e));
          sourceNode.connect(procNode);
          S.denoise = 'fallback'; S.denoiseEngine = ''; S.denoiseReason = shortErr(e);
        }
        procNode.connect(sinkNode); sinkNode.connect(a.destination);
        // 神经网络刚启动的头几帧可能有少量稳态噪声残留；给启用增强后的噪声底一个更保守的初值，
        // 配合下面「连续两帧越过门限才捕获」与自适应噪声底，减少嘈杂环境下的误唤醒；安静后噪声底会自行回落。
        S.noise = 0.006;
        resetCapture();
        updateNoiseUI();
      }

      async function enableVoice(interactive = true) {
        if (S.enabled) return;
        if (S.vp.enabled !== false && !S.vp.enrolled) {
          const v = await loadVoiceprintStatus();
          if (S.vp.enabled !== false && !v.enrolled) {
            showHint('开启语音前要先录入主人声纹：打开设置点「🎙 录入我的声纹」，自然说 3–5 秒即可。', true, 5200);
            updateHeard('还没有录入主人声纹，开启语音前先在设置里点「🎙 录入我的声纹」。');
            setPhase('off');
            return;
          }
        }
        try {
          await startMic();
          S.enabled = true; S.awake = false; S.awakeUntil = 0; S.lastActivityAt = 0; S.lastActivityKind = 'enabled';
          // 只有用户这一次“重新开启语音唤醒”才允许下一条任务新建普通会话；页面自动恢复(false)继续旧会话。
          if (interactive === true) S.freshSessionGranted = true;
          try { localStorage.setItem(KEYS.enabled, '1'); } catch { /* ignore */ }
          updateHeard('在听啦～喊一声「' + wakeWord() + '」，有事直接吩咐我就行。');
          setPhase('standby');
        } catch (e) {
          S.enabled = false; stopMic();
          const name = e && (e.name || '');
          let msg = shortErr(e);
          if (name === 'NotAllowedError' || name === 'SecurityError') msg = '麦克风权限被拒绝或页面未获得焦点，请点浏览器地址栏左侧的麦克风图标，允许本页面使用麦克风后再点开启。';
          else if (name === 'NotFoundError') msg = '没有检测到可用的麦克风。';
          else if (name === 'NotReadableError') msg = '麦克风被其它程序占用了，关掉占用它的程序再试。';
          showHint('打不开麦克风：' + msg, true);
          setPhase('error'); updateHeard('麦克风没有启动成功，看下面的提示。');
          try { localStorage.setItem(KEYS.enabled, '0'); } catch { /* ignore */ }
        }
      }
      function stopMic() {
        resetCapture();
        if (procNode) { try { procNode.onaudioprocess = null; procNode.disconnect(); } catch { /* ignore */ } procNode = null; }
        if (denoiseNode) { try { denoiseNode.port.postMessage('destroy'); } catch { /* ignore */ } try { denoiseNode.disconnect(); } catch { /* ignore */ } denoiseNode = null; }
        if (sourceNode) { try { sourceNode.disconnect(); } catch { /* ignore */ } sourceNode = null; }
        if (sinkNode) { try { sinkNode.disconnect(); } catch { /* ignore */ } sinkNode = null; }
        if (mediaStream) { try { mediaStream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } mediaStream = null; }
        if (ac) { try { ac.close(); } catch { /* ignore */ } ac = null; }
        if (S.audio) { try { S.audio.onended = null; S.audio.pause(); } catch { /* ignore */ } S.audio = null; }
        S.speakSeq++; S.speaking = false; S.recognizing = false;
        S.denoise = 'off'; S.denoiseEngine = ''; S.denoiseReason = ''; S.denoiseMs = 0; updateNoiseUI();
        S.lip.playing = false; S.talk = 0; setLiveBubble('');
      }
      function disableVoice() {
        const wasEnabled = S.enabled;
        S.enabled = false; S.awake = false; S.awakeUntil = 0; S.lastActivityAt = 0; S.lastActivityKind = 'disabled';
        S.freshSessionGranted = false;
        if (S.jobId) { const id = S.jobId; S.jobId = null; postJSON(API + '/cancel', { jobId: id }).catch(() => {}); }
        stopMic();
        try { localStorage.setItem(KEYS.enabled, '0'); } catch { /* ignore */ }
        if (wasEnabled) updateHeard('语音已关闭，点「开启语音唤醒」随时再开。');
        setPhase('off');
      }

      // ================= 事件绑定 =================
      // DSH 欢迎页/特效层在 window 捕获阶段可能吞掉落在 shadow DOM 里的 pointerdown，
      // 因此拖动统一在 window 捕获阶段按 composedPath 识别，并主动 setPointerCapture 锁住指针。
      const orbDown = (ev) => {
        if (!el.orb) return;
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
        if (path.indexOf(el.orb) < 0) return;
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        if (orbDrag) return;
        orbDrag = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, ox: S.orbPos.x, oy: S.orbPos.y, moved: false };
        ev.preventDefault(); ev.stopPropagation();
        try { el.orb.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
      };
      const orbMove = (ev) => {
        if (!orbDrag || ev.pointerId !== orbDrag.id) return;
        const dx = ev.clientX - orbDrag.sx, dy = ev.clientY - orbDrag.sy;
        if (!orbDrag.moved) {
          if (Math.hypot(dx, dy) < 5) return;   // 手抖/轻点不算拖动
          orbDrag.moved = true; S.orbDragging = true; orbDragHandledAt = Date.now();
        }
        ev.preventDefault(); ev.stopPropagation();
        S.orbPos = clampOrbPos(orbDrag.ox + dx, orbDrag.oy + dy);
        applyOrbPos();
      };
      const endOrbDrag = (ev) => {
        if (!orbDrag || (ev && ev.pointerId !== undefined && ev.pointerId !== orbDrag.id)) return;
        const moved = orbDrag.moved, pid = orbDrag.id;
        orbDrag = null; S.orbDragging = false;
        try { if (el.orb && el.orb.hasPointerCapture && el.orb.hasPointerCapture(pid)) el.orb.releasePointerCapture(pid); } catch { /* ignore */ }
        if (moved) { orbDragHandledAt = Date.now(); applyOrbPos(true); ev && ev.stopPropagation && ev.stopPropagation(); }
      };
      window.addEventListener('pointerdown', orbDown, true);
      window.addEventListener('pointermove', orbMove, { capture: true, passive: false });
      window.addEventListener('pointerup', endOrbDrag, true);
      window.addEventListener('pointercancel', endOrbDrag, true);
      window.addEventListener('blur', endOrbDrag);
      el.orb.addEventListener('lostpointercapture', endOrbDrag);
      el.hostCleanupOrbEvents = () => { window.removeEventListener('pointerdown', orbDown, true); window.removeEventListener('pointermove', orbMove, { capture: true, passive: false }); window.removeEventListener('pointerup', endOrbDrag, true); window.removeEventListener('pointercancel', endOrbDrag, true); window.removeEventListener('blur', endOrbDrag); };
      el.orb.addEventListener('dragstart', (ev) => ev.preventDefault());
      el.orb.addEventListener('click', (ev) => {
        if (Date.now() - orbDragHandledAt < 350) { ev.preventDefault(); return; }   // 刚刚是在拖动，不切换面板
        if (S.panelOpen) {
          S.panelOpen = false; el.panel.classList.remove('open');
          if (S.liveUntil && performance.now() > S.liveUntil) { S.liveUntil = 0; setLiveBubble(''); } else syncOrbBubbleVisibility();
          return;
        }
        // 只有真实点击悬浮图标才会打开；图标原地不动，面板按四周空间自动选上/下/左/右，不写回也不挪动图标坐标。
        S.panelOpen = true;
        syncOrbBubbleVisibility();
        applyOrbPos();
        layoutPanel();
        el.panel.classList.add('open');
        ensureLipEngine();
      });
      // ---------- 独立桌面悬浮图标同步：页面同一时间只向本机 Electron helper 推送一份轻量快照 ----------
      const desktopSync = { info: null, lastSeq: null, busy: false, lastTry: -1e9, timer: null, hidden: false, managed: false, savedPos: null };
      function setDesktopManaged(on) {
        on = !!on;
        if (desktopSync.managed === on) return;
        desktopSync.managed = on;
        if (el.wrap) el.wrap.classList.toggle('desktop-managed', on);
        if (on) desktopSync.savedPos = { x: S.orbPos.x, y: S.orbPos.y };
        else if (desktopSync.savedPos) { S.orbPos = desktopSync.savedPos; desktopSync.savedPos = null; applyOrbPos(); }
      }
      function syncDesktopOrbPos(p) {
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || desktopSync.managed !== true) return;
        // Electron 桌面坐标为屏幕 DIP；换算成 DSH 页面视口坐标，仅用来决定面板从哪一个方向弹出。
        // 转换后的不可见代理点始终夹在页面视口内，保证面板完整可见；桌面图标自身位置不受影响。
        const sx = Number.isFinite(window.screenX) ? window.screenX : 0;
        const sy = Number.isFinite(window.screenY) ? window.screenY : 0;
        const chromeTop = Math.max(0, (Number(window.outerHeight) || 0) - (Number(window.innerHeight) || 0));
        const vp = viewportInfo();
        const nx = Math.min(Math.max(Math.round(Number(p.x) - sx), 0), Math.max(0, vp.w - ORB_SIZE));
        const ny = Math.min(Math.max(Math.round(Number(p.y) - sy - chromeTop), 0), Math.max(0, vp.h - ORB_SIZE));
        if (Math.abs(nx - S.orbPos.x) < 0.5 && Math.abs(ny - S.orbPos.y) < 0.5) return;
        S.orbPos = { x: nx, y: ny };
        if (el.wrap) { el.wrap.style.left = nx + 'px'; el.wrap.style.top = ny + 'px'; el.wrap.style.right = 'auto'; el.wrap.style.bottom = 'auto'; }
        if (S.panelOpen) layoutPanel();
      }
      function desktopSnapshot() {
        let mood = 'sleep'; try { mood = moodNow(); } catch { /* ignore */ }
        let bubble = ''; if (!S.panelOpen) bubble = String(S.orbBubbleText || '').trim();
        return { phase: S.phase || 'off', awake: !!S.awake, enabled: !!S.enabled, speaking: !!S.speaking, recognizing: !!S.recognizing, busy: !!S.busy, talk: Number(S.talk || 0), mood, panelOpen: !!S.panelOpen, bubble, name: assistantName(), version: BIGFISH_VERSION, showOrb: S.orbMode !== 'page' };
      }
      function updateOrbModeUI() {
        const mode = S.orbMode === 'page' ? 'page' : 'desktop';
        if (el.orbModeSel) el.orbModeSel.value = mode;
        if (el.orbModeNote) el.orbModeNote.textContent = mode === 'desktop'
          ? '独立桌面悬浮：图标显示在电脑桌面最上层，切走或最小化 DSH 也能看到；切换后立即生效并记住选择。'
          : '页面内悬浮：图标显示在 DSH 页面里并随页面一起收起；切换后立即生效并记住选择。';
      }
      function setOrbMode(mode, { persist = true, closePanel = false } = {}) {
        const next = mode === 'page' ? 'page' : 'desktop';
        S.orbMode = next;
        if (persist) { try { localStorage.setItem(KEYS.orbMode, next); } catch { /* ignore */ } }
        updateOrbModeUI();
        if (closePanel && S.panelOpen) {
          S.panelOpen = false; el.panel.classList.remove('open');
          if (S.liveUntil && performance.now() > S.liveUntil) { S.liveUntil = 0; setLiveBubble(''); } else syncOrbBubbleVisibility();
        }
        desktopTick();
      }
      async function desktopTick() {
        if (S.disposed || desktopSync.busy) return;
        const now = performance.now();
        if (!desktopSync.info) {
          if (now - desktopSync.lastTry < 7000) return;
          desktopSync.lastTry = now; desktopSync.busy = true;
          try {
            const r = await fetch(`${API}/desktop/info`, { credentials: 'same-origin', cache: 'no-store' });
            const d = await r.json();
            if (d && d.ok && d.active && d.url && d.token) { desktopSync.info = { url: d.url, token: d.token }; desktopSync.lastSeq = null; desktopSync.hidden = false; }
          } catch { /* 老版 Host 没有路由时安静重试 */ }
          finally { desktopSync.busy = false; }
          return;
        }
        desktopSync.busy = true;
        try {
          const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const to = setTimeout(() => { try { if (ctl) ctl.abort(); } catch { /* ignore */ } }, 900);
          let r;
          try { r = await fetch(`${desktopSync.info.url}state`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + desktopSync.info.token }, body: JSON.stringify(desktopSnapshot()), signal: ctl ? ctl.signal : undefined }); } finally { clearTimeout(to); }
          if (!r.ok) throw new Error('desktop http ' + r.status);
          const d = await r.json();
          const wantDesktop = S.orbMode !== 'page';
          const helperAlive = wantDesktop && !!(d && d.orbVisible !== false);
          if (d && (d.version || d.pos || typeof d.clickSeq === 'number')) {
            setDesktopManaged(helperAlive);
            if (helperAlive) syncDesktopOrbPos(d.pos);
          }
          if (typeof d.clickSeq === 'number') {
            if (desktopSync.lastSeq === null) desktopSync.lastSeq = d.clickSeq;
            else if (d.clickSeq > desktopSync.lastSeq) { desktopSync.lastSeq = d.clickSeq; try { window.focus(); } catch { /* ignore */ } el.orb.click(); }
            else desktopSync.lastSeq = d.clickSeq;
          }
        } catch { desktopSync.info = null; setDesktopManaged(false); desktopSync.lastTry = performance.now(); }
        finally { desktopSync.busy = false; }
      }
      desktopSync.timer = setInterval(desktopTick, 55);
      desktopTick();

      el.minBtn.addEventListener('click', () => {
        S.panelOpen = false; el.panel.classList.remove('open');
        if (S.liveUntil && performance.now() > S.liveUntil) { S.liveUntil = 0; setLiveBubble(''); } else syncOrbBubbleVisibility();
      });
      el.toggleBtn.addEventListener('click', async () => {
        if (S.enabled) { disableVoice(); return; }
        if (!S.vp.enrolled) {
          const v = await loadVoiceprintStatus();
          if (S.vp.enabled !== false && !v.enrolled) { await startVoiceprintRecording({ autoEnable: true }); return; }
        }
        ensureLipEngine();
        el.toggleBtn.disabled = true;
        try { await enableVoice(true); } finally { el.toggleBtn.disabled = false; }
      });
      if (el.vpRecBtn) el.vpRecBtn.addEventListener('click', () => {
        if (S.vp.status === 'recording') stopVoiceprintRecording();
        else if (S.vp.status === 'idle' || S.vp.status === 'error') startVoiceprintRecording({ autoEnable: true });
      });
      if (el.vpClearBtn) el.vpClearBtn.addEventListener('click', () => { clearVoiceprint().catch(() => {}); });
      if (el.vpGateBtn) el.vpGateBtn.addEventListener('click', () => { setVoiceprintEnabled(S.vp.enabled === false).catch(() => {}); });
      el.typeForm.addEventListener('submit', (ev) => { ev.preventDefault(); const v = (el.typeInput.value || '').trim(); if (!v) return; el.typeInput.value = ''; updateHeard('输入：' + v); ensureLipEngine(); routeUtterance(v, { typed: true }).catch((e) => addLog('system', shortErr(e))); });
      el.voiceSel.addEventListener('change', () => { S.voice = el.voiceSel.value || TTS_FALLBACK; try { localStorage.setItem(KEYS.voice, S.voice); } catch { /* ignore */ } if (S.voice.startsWith('custom:')) showHint('已选择本机克隆音色：首次播报要先在本机合成，可能要等几秒。', false, 4200); });
      el.sensRange.addEventListener('input', () => { const v = parseFloat(el.sensRange.value); if (Number.isFinite(v)) { S.sens = v; try { localStorage.setItem(KEYS.sens, String(v)); } catch { /* ignore */ } } });
      if (el.stopBtn) el.stopBtn.addEventListener('click', () => { if (stopSpeaking()) showHint('已打断播报；后台任务不受影响，完成后结果仍会留在记录里。', false, 2600); });
      if (el.volRange) el.volRange.addEventListener('input', () => { const v = parseFloat(el.volRange.value); if (Number.isFinite(v)) { S.volume = Math.min(1, Math.max(0, v)); if (el.volVal) el.volVal.textContent = Math.round(S.volume * 100) + '%'; try { localStorage.setItem(KEYS.volume, String(S.volume)); } catch { /* ignore */ } } });
      if (el.orbModeSel) el.orbModeSel.addEventListener('change', () => { setOrbMode(el.orbModeSel.value, { persist: true, closePanel: true }); });
      updateOrbModeUI();
      async function loadWorkspaceSettings() {
        if (!el.workspaceName) return;
        try { const r = await getJSON(API + '/settings'); if (r && r.ok) { el.workspaceName.value = r.workspaceTitle || '大肥鱼'; if (el.workspaceNote) el.workspaceNote.textContent = '当前工作区：「' + (r.workspaceTitle || '大肥鱼') + '」。只有关闭后重新开启语音唤醒才会在这里新建普通会话；再次喊唤醒词只继续当前对话。'; } } catch { /* host 可能尚未重载 */ }
      }
      async function saveWorkspaceSettings() {
        if (!el.workspaceName || !el.saveWorkspaceBtn) return;
        const title = String(el.workspaceName.value || '').trim();
        if (!title) { showHint('工作区名字不能为空，例如「大肥鱼」。', true); return; }
        el.saveWorkspaceBtn.disabled = true;
        try {
          const r = await postJSON(API + '/settings', { workspaceTitle: title });
          if (!r || !r.ok) { showHint((r && r.message) || '保存工作区名字失败', true); return; }
          el.workspaceName.value = r.workspaceTitle;
          if (el.workspaceNote) el.workspaceNote.textContent = '当前工作区：「' + r.workspaceTitle + '」。只有关闭后重新开启语音唤醒才会在这里新建普通会话；再次喊唤醒词只继续当前对话。';
          addLog('system', '语音工作区已设为「' + r.workspaceTitle + '」；只有重新开启语音唤醒才会新建普通会话。');
        } catch (e) { showHint('保存工作区失败：' + shortErr(e), true); } finally { el.saveWorkspaceBtn.disabled = false; }
      }
      if (el.saveWorkspaceBtn) el.saveWorkspaceBtn.addEventListener('click', () => { saveWorkspaceSettings().catch(() => {}); });
      if (el.workspaceName) el.workspaceName.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveWorkspaceSettings().catch(() => {}); } });
      // 称呼与唤醒词：保存在本机浏览器；名称改动时，若唤醒词与名称原本相同则自动跟随，可单独改写唤醒词。
      if (el.assistantName) el.assistantName.addEventListener('input', () => { if (el.wakeInput && el.wakeInput.dataset.linked === '1') el.wakeInput.value = el.assistantName.value; });
      if (el.wakeInput) el.wakeInput.addEventListener('input', () => { el.wakeInput.dataset.linked = (String(el.wakeInput.value).trim() === String(el.assistantName && el.assistantName.value || '').trim()) ? '1' : '0'; });
      for (const input of [el.assistantName, el.wakeInput]) { if (input) input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveIdentitySettings(); } }); }
      if (el.saveIdentityBtn) el.saveIdentityBtn.addEventListener('click', () => { saveIdentitySettings(); });
      applyIdentityUI(true);
      updateHeard('点下面的按钮开启语音，然后喊一声「' + wakeWord() + '」。');
      loadWorkspaceSettings();
      updateVoiceprintUI();
      const onKeyDown = (ev) => { if (ev.key === 'Escape' && S.speaking) { if (stopSpeaking()) showHint('已打断播报；后台任务不受影响。', false, 2200); } };
      document.addEventListener('keydown', onKeyDown, true);

      loadVoicePanel().catch(() => {});

      S.raf = requestAnimationFrame(renderLoop);

      const vpReady = loadVoiceprintStatus();
      let wasEnabled = false; try { wasEnabled = localStorage.getItem(KEYS.enabled) === '1'; } catch { /* ignore */ }
      let autoTimer = null;
      if (wasEnabled) autoTimer = setTimeout(async () => {
        await vpReady;
        if (S.disposed || S.enabled) return;
        if (S.vp.enabled !== false && !S.vp.enrolled) {
          showHint('语音唤醒已升级为主人声纹锁定：本次没有自动打开麦克风，请点「🎙 录入我的声纹」，录好会自动开启语音。', true, 8000);
          updateHeard('请先录入主人声纹；录好才会开启语音，不会自动新建会话。');
          return;
        }
        enableVoice(false);
      }, 700);

      const teardown = () => {
        if (S.disposed) return;
        S.disposed = true;
        try { cancelAnimationFrame(S.raf); } catch { /* ignore */ }
        try { if (typeof el.hostCleanupDrag === 'function') el.hostCleanupDrag(); } catch { /* ignore */ }
        try { if (typeof el.hostCleanupOrbEvents === 'function') el.hostCleanupOrbEvents(); } catch { /* ignore */ }
        if (autoTimer) clearTimeout(autoTimer);
        try { setDesktopManaged(false); if (desktopSync.timer) clearInterval(desktopSync.timer); desktopSync.timer = null; if (desktopSync.info) fetch(`${desktopSync.info.url}hide`, { method: 'POST', headers: { 'Authorization': 'Bearer ' + desktopSync.info.token }, keepalive: true }).catch(() => {}); } catch { /* ignore */ }
        if (S.hintTimer) clearTimeout(S.hintTimer);
        clearCancelConfirm();
        try { document.removeEventListener('keydown', onKeyDown, true); } catch { /* ignore */ }
        if (S.petLockId) { const lk = S.petLockId; S.petLockId = null; try { fetch(`${PET}/lock/release?pet=${encodeURIComponent(PET_ID)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lockId: lk }), keepalive: true }); } catch { /* ignore */ } }
        if (S.jobId) { try { const id = S.jobId; fetch(API + '/cancel', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jobId: id }), keepalive: true }); } catch { /* ignore */ } }
        S.enabled = false; S.jobId = null;
        try { resetVpState(); } catch { /* ignore */ }
        try { resetRecState(); } catch { /* ignore */ }
        try { if (S.previewAudio) { S.previewAudio.onended = null; S.previewAudio.onerror = null; S.previewAudio.pause(); S.previewAudio = null; S.previewId = ''; } } catch { /* ignore */ }
        try { if (S.hostCleanupOrbEvents) { /* already cleaned above */ } } catch { /* ignore */ }
        stopMic();
        try { if (S.lip && S.lip.ac) S.lip.ac.close(); } catch { /* ignore */ }
        try { if (S.lip) { S.lip.ac = null; S.lip.analyser = null; S.lip.src = null; } } catch { /* ignore */ }
        try { delete window.__bigfishVoiceDebug; } catch { /* ignore */ }
        try { host.remove(); } catch { /* ignore */ }
      };
      return teardown;
    }

    return {
      inject: [],
      apply(ctx) {
        if (window.__bigfishVoiceDispose) { try { window.__bigfishVoiceDispose(); } catch { /* ignore */ } window.__bigfishVoiceDispose = null; }
        const mount = () => { const teardown = mountApp(); window.__bigfishVoiceDispose = teardown; return () => { try { teardown(); } catch { /* ignore */ } if (window.__bigfishVoiceDispose === teardown) window.__bigfishVoiceDispose = null; }; };
        if (ctx && typeof ctx.effect === 'function') {
          ctx.effect(mount, 'bigfish-voice: floating voice assistant');
        } else {
          mount();
        }
      },
    };
  },
});
