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
    const WAKE_WORDS = ['大肥鱼', '大肥魚', '大飞鱼', '大肥渔', '大肥漁', '肥鱼', '肥魚'];
    const STOP_WORDS = new Set(['睡觉', '睡吧', '去睡觉', '退下', '退下吧', '退出', '关闭语音', '关掉语音', '关闭监听', '不用了', '没事了', '没有了', '再见', '拜拜', '先这样', '你先休息', '你先休息吧', '你可以休息了', '好了你可以休息了', '休息吧', '暂停监听']);
    const CANCEL_WORDS = new Set(['停', '停下', '停止', '取消', '取消吧', '取消任务', '停一下', '停停停', '停停下', '别做了', '不用做了', '算了', '算了别做了', '停下吧', '暂停', '中止', '不要做了']);
    const WAKE_LINES = ['哎，我在呢！有什么事吩咐呀？', '来啦来啦，大肥鱼报到！', '嗯？叫我呀，说吧，要我做什么？', '在的在的，你说吧！'];
    const SLEEP_LINES = ['好嘞，那我先歇着啦，有事再喊我～', '行，我先睡啦，需要我的时候叫一声“大肥鱼”就行。'];
    const ACK_LINES = ['好嘞，我这就去办！', '收到，马上安排～', '交给我吧，稍等一下。'];
    const KEYS = { enabled: 'bigfishVoice.enabled.v1', voice: 'bigfishVoice.voice.v1', sens: 'bigfishVoice.sens.v1', volume: 'bigfishVoice.volume.v1' };
    const AWAKE_MS = 30000;
    const BIGFISH_VERSION = "0.2.0";
    // 鲸鱼少女形象在构建时由 assets/mascot.svg 内联进来（见 scripts/build.mjs）
    const MASCOT_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" class=\"bf-svg\" data-mood=\"idle\" viewBox=\"0 0 260 300\" role=\"img\" aria-label=\"大肥鱼的小精灵形象：蓝发蓝眼的鲸鱼少女\">\n  <defs>\n    <linearGradient id=\"bf_hairBack\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">\n      <stop offset=\"0\" stop-color=\"#6f93ff\"/>\n      <stop offset=\"0.55\" stop-color=\"#4867f5\"/>\n      <stop offset=\"1\" stop-color=\"#3349d6\"/>\n    </linearGradient>\n    <linearGradient id=\"bf_hairFront\" x1=\"0\" y1=\"0\" x2=\"0.25\" y2=\"1\">\n      <stop offset=\"0\" stop-color=\"#86a8ff\"/>\n      <stop offset=\"0.55\" stop-color=\"#5c7dff\"/>\n      <stop offset=\"1\" stop-color=\"#4666f2\"/>\n    </linearGradient>\n    <linearGradient id=\"bf_skin\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">\n      <stop offset=\"0\" stop-color=\"#fff1e8\"/>\n      <stop offset=\"1\" stop-color=\"#ffe0d0\"/>\n    </linearGradient>\n    <linearGradient id=\"bf_iris\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">\n      <stop offset=\"0\" stop-color=\"#1d3bc4\"/>\n      <stop offset=\"0.5\" stop-color=\"#2f6bff\"/>\n      <stop offset=\"1\" stop-color=\"#6fd6ff\"/>\n    </linearGradient>\n    <linearGradient id=\"bf_dress\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">\n      <stop offset=\"0\" stop-color=\"#4f73ff\"/>\n      <stop offset=\"1\" stop-color=\"#2a3db5\"/>\n    </linearGradient>\n    <linearGradient id=\"bf_dressLight\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">\n      <stop offset=\"0\" stop-color=\"#8fb0ff\"/>\n      <stop offset=\"1\" stop-color=\"#5b7dff\"/>\n    </linearGradient>\n    <linearGradient id=\"bf_ribbon\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\">\n      <stop offset=\"0\" stop-color=\"#8ff0ff\"/>\n      <stop offset=\"1\" stop-color=\"#35a4ff\"/>\n    </linearGradient>\n    <linearGradient id=\"bf_cloth\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">\n      <stop offset=\"0\" stop-color=\"#ffffff\"/>\n      <stop offset=\"1\" stop-color=\"#dbe7ff\"/>\n    </linearGradient>\n    <radialGradient id=\"bf_blush\" cx=\"0.5\" cy=\"0.5\" r=\"0.5\">\n      <stop offset=\"0\" stop-color=\"#ff8eac\" stop-opacity=\"0.75\"/>\n      <stop offset=\"1\" stop-color=\"#ff8eac\" stop-opacity=\"0\"/>\n    </radialGradient>\n    <filter id=\"bf_soft\" x=\"-30%\" y=\"-30%\" width=\"160%\" height=\"160%\">\n      <feGaussianBlur stdDeviation=\"2.2\"/>\n    </filter>\n  </defs>\n\n  <style>\n    .bf-svg .bf-eye-g, .bf-svg .bf-arm-wave, .bf-svg .bf-arm-rest, .bf-svg .bf-head-g,\n    .bf-svg .bf-hair-tail, .bf-svg .bf-ahoge, .bf-svg .bf-ribbon-g, .bf-svg .bf-bangs-l,\n    .bf-svg .bf-bangs-r, .bf-svg .bf-torso-g { transform-box: view-box; }\n    .bf-svg .bf-head-g { transform-origin: 130px 190px; transition: transform .25s ease; }\n    .bf-svg .bf-arm-wave { transform-origin: 186px 232px; transition: transform .25s ease; }\n    .bf-svg .bf-arm-rest { transform-origin: 74px 232px; transition: transform .25s ease; }\n    .bf-svg .bf-eye-g { transform-origin: 130px 144px; }\n    .bf-svg .bf-eye-l, .bf-svg .bf-eye-r { transform-box: fill-box; transform-origin: center; animation: bf-blink 5.2s infinite; }\n    .bf-svg .bf-eye-r { animation-delay: .06s; }\n    .bf-svg .bf-ahoge { transform-origin: 131px 52px; animation: bf-ahoge 2.8s ease-in-out infinite; }\n    .bf-svg .bf-hair-tail-l { transform-origin: 70px 105px; animation: bf-swayL 3.6s ease-in-out infinite; }\n    .bf-svg .bf-hair-tail-r { transform-origin: 190px 105px; animation: bf-swayR 3.9s ease-in-out infinite; }\n    .bf-svg .bf-whole { transform-box: view-box; transform-origin: 130px 285px; animation: bf-breathe 3.4s ease-in-out infinite; }\n    .bf-svg .bf-ribbon-g { transform-origin: 130px 236px; animation: bf-ribbon 3.2s ease-in-out infinite; }\n    .bf-svg .bf-gaze { transition: transform .22s ease; }\n    .bf-svg .bf-brow-l, .bf-svg .bf-brow-r { transform-box: fill-box; transform-origin: center; transition: transform .2s ease; }\n    .bf-svg .bf-spark, .bf-svg .bf-note, .bf-svg .bf-heart { opacity: 0; }\n    .bf-svg .bf-listen-arc { opacity: 0; }\n    .bf-svg .bf-thought { opacity: 0; }\n    .bf-svg .bf-mouth-idle, .bf-svg .bf-mouth-talk, .bf-svg .bf-mouth-listen, .bf-svg .bf-mouth-think, .bf-svg .bf-mouth-sad { transition: opacity .12s ease; }\n    .bf-svg .bf-mouth-talk, .bf-svg .bf-mouth-listen, .bf-svg .bf-mouth-think, .bf-svg .bf-mouth-sad { opacity: 0; }\n    .bf-svg .bf-talk-shape { transform-box: fill-box; transform-origin: 50% 8%; transform: scaleY(calc(.2 + var(--bf-talk, 0) * 1.35)) scaleX(calc(1 - var(--bf-talk, 0) * .16)); transition: transform .05s linear; }\n\n    /* 待机 / 休眠：轻轻呼吸，偶尔眨眼 */\n    .bf-svg[data-mood=\"sleep\"] .bf-whole { animation: bf-sleep 5s ease-in-out infinite; }\n    .bf-svg[data-mood=\"sleep\"] .bf-eye-l, .bf-svg[data-mood=\"sleep\"] .bf-eye-r { animation: none; transform: scaleY(.22); }\n    .bf-svg[data-mood=\"sleep\"] .bf-mouth-idle { opacity: 0; }\n    .bf-svg[data-mood=\"sleep\"] .bf-mouth-think { opacity: 1; }\n    .bf-svg[data-mood=\"sleep\"] .bf-arm-wave { transform: rotate(22deg); }\n\n    /* 聆听：歪头、眼睛发亮、小嘴微张，两侧声波跳动 */\n    .bf-svg[data-mood=\"listening\"] .bf-head-g { transform: rotate(-4deg) translateY(-1px); animation: bf-listen-head 1.2s ease-in-out infinite; }\n    .bf-svg[data-mood=\"listening\"] .bf-eye-g { transform: scale(1.07); }\n    .bf-svg[data-mood=\"listening\"] .bf-gaze { transform: translate(2px, -1px); }\n    .bf-svg[data-mood=\"listening\"] .bf-mouth-idle { opacity: 0; }\n    .bf-svg[data-mood=\"listening\"] .bf-mouth-listen { opacity: 1; transform-box: fill-box; transform-origin: center; animation: bf-mouth-listen .8s ease-in-out infinite; }\n    .bf-svg[data-mood=\"listening\"] .bf-listen-arc { opacity: 1; animation: bf-arc 1.15s ease-out infinite; }\n    .bf-svg[data-mood=\"listening\"] .bf-arm-wave { transform: rotate(10deg); }\n    .bf-svg[data-mood=\"listening\"] .bf-ear-l { transform-box: view-box; transform-origin: 66px 142px; animation: bf-ear 1.1s ease-in-out infinite; }\n    .bf-svg[data-mood=\"listening\"] .bf-ear-r { transform-box: view-box; transform-origin: 194px 142px; animation: bf-ear 1.1s ease-in-out infinite reverse; }\n    .bf-svg[data-mood=\"listening\"] .bf-brow-l { transform: translateY(-2px) rotate(-3deg); }\n    .bf-svg[data-mood=\"listening\"] .bf-brow-r { transform: translateY(-2px) rotate(3deg); }\n\n    /* 思考 / 干活：眼睛往上瞟，小嘴嘟起，头顶冒泡泡 */\n    .bf-svg[data-mood=\"thinking\"] .bf-head-g { transform: rotate(2.5deg); }\n    .bf-svg[data-mood=\"thinking\"] .bf-gaze { transform: translate(3px, -3.5px); }\n    .bf-svg[data-mood=\"thinking\"] .bf-mouth-idle { opacity: 0; }\n    .bf-svg[data-mood=\"thinking\"] .bf-mouth-think { opacity: 1; transform-box: fill-box; transform-origin: center; animation: bf-think-mouth 1.4s ease-in-out infinite; }\n    .bf-svg[data-mood=\"thinking\"] .bf-brow-l { transform: translateY(-2px) rotate(-6deg); }\n    .bf-svg[data-mood=\"thinking\"] .bf-brow-r { transform: translateY(1px) rotate(-2deg); }\n    .bf-svg[data-mood=\"thinking\"] .bf-thought { opacity: 1; }\n    .bf-svg[data-mood=\"thinking\"] .bf-thought circle { animation: bf-thought 1.35s ease-in-out infinite; }\n    .bf-svg[data-mood=\"thinking\"] .bf-thought circle:nth-child(2) { animation-delay: .18s; }\n    .bf-svg[data-mood=\"thinking\"] .bf-thought circle:nth-child(3) { animation-delay: .36s; }\n    .bf-svg[data-mood=\"thinking\"] .bf-arm-rest { transform: rotate(-16deg) translate(3px, -6px); }\n    .bf-svg[data-mood=\"thinking\"] .bf-arm-wave { transform: rotate(-10deg); animation: bf-think-hand 1.6s ease-in-out infinite; }\n    .bf-svg[data-mood=\"thinking\"] .bf-whole { animation: bf-think-float 2.2s ease-in-out infinite; }\n\n    /* 说话：嘴巴跟着真实音量开合，脑袋点头，手臂挥起来，音符和星星冒出来 */\n    .bf-svg[data-mood=\"speaking\"] .bf-mouth-idle, .bf-svg[data-mood=\"speaking\"] .bf-mouth-listen,\n    .bf-svg[data-mood=\"speaking\"] .bf-mouth-think, .bf-svg[data-mood=\"speaking\"] .bf-mouth-sad { opacity: 0; }\n    .bf-svg[data-mood=\"speaking\"] .bf-mouth-talk { opacity: 1; }\n    .bf-svg[data-mood=\"speaking\"] .bf-head-g { animation: bf-talk-head .42s ease-in-out infinite alternate; }\n    .bf-svg[data-mood=\"speaking\"] .bf-arm-wave { animation: bf-wave .5s ease-in-out infinite alternate; }\n    .bf-svg[data-mood=\"speaking\"] .bf-arm-rest { animation: bf-rest-hand .5s ease-in-out infinite alternate; }\n    .bf-svg[data-mood=\"speaking\"] .bf-whole { animation: bf-talk-bounce .42s ease-in-out infinite alternate; }\n    .bf-svg[data-mood=\"speaking\"] .bf-hair-tail-l { animation: bf-swayL 1s ease-in-out infinite; }\n    .bf-svg[data-mood=\"speaking\"] .bf-hair-tail-r { animation: bf-swayR 1.1s ease-in-out infinite; }\n    .bf-svg[data-mood=\"speaking\"] .bf-ahoge { animation: bf-ahoge .55s ease-in-out infinite; }\n    .bf-svg[data-mood=\"speaking\"] .bf-ribbon-g { animation: bf-ribbon .5s ease-in-out infinite; }\n    .bf-svg[data-mood=\"speaking\"] .bf-brow-l { transform: translateY(-2.5px) rotate(-4deg); }\n    .bf-svg[data-mood=\"speaking\"] .bf-brow-r { transform: translateY(-2.5px) rotate(4deg); }\n    .bf-svg[data-mood=\"speaking\"] .bf-eye-g { transform: scale(1.04); }\n    .bf-svg[data-mood=\"speaking\"] .bf-note, .bf-svg[data-mood=\"speaking\"] .bf-spark, .bf-svg[data-mood=\"speaking\"] .bf-heart { opacity: 1; }\n    .bf-svg[data-mood=\"speaking\"] .bf-note { animation: bf-note 1.5s ease-out infinite; transform-box: fill-box; transform-origin: center; }\n    .bf-svg[data-mood=\"speaking\"] .bf-note.n2 { animation-delay: .5s; }\n    .bf-svg[data-mood=\"speaking\"] .bf-spark.s1 { animation: bf-twinkle .8s ease-in-out infinite alternate; transform-box: fill-box; transform-origin: center; }\n    .bf-svg[data-mood=\"speaking\"] .bf-spark.s2 { animation: bf-twinkle .7s .2s ease-in-out infinite alternate; transform-box: fill-box; transform-origin: center; }\n    .bf-svg[data-mood=\"speaking\"] .bf-spark.s3 { animation: bf-twinkle .9s .35s ease-in-out infinite alternate; transform-box: fill-box; transform-origin: center; }\n    .bf-svg[data-mood=\"speaking\"] .bf-heart { animation: bf-heart .9s ease-in-out infinite alternate; transform-box: fill-box; transform-origin: center; }\n\n    /* 需要主人确认：好奇地歪头、睁大眼睛、举手手 */\n    .bf-svg[data-mood=\"needs\"] .bf-head-g { transform: rotate(-3deg); }\n    .bf-svg[data-mood=\"needs\"] .bf-eye-g { transform: scale(1.08); }\n    .bf-svg[data-mood=\"needs\"] .bf-gaze { transform: translate(-1.5px, -1.5px); }\n    .bf-svg[data-mood=\"needs\"] .bf-mouth-idle { opacity: 0; }\n    .bf-svg[data-mood=\"needs\"] .bf-mouth-listen { opacity: 1; }\n    .bf-svg[data-mood=\"needs\"] .bf-arm-wave { transform: rotate(-20deg); animation: bf-wave 1.2s ease-in-out infinite alternate; }\n    .bf-svg[data-mood=\"needs\"] .bf-brow-l { transform: translateY(-3px) rotate(-7deg); }\n    .bf-svg[data-mood=\"needs\"] .bf-brow-r { transform: translateY(-3px) rotate(7deg); }\n    .bf-svg[data-mood=\"needs\"] .bf-heart { opacity: 1; animation: bf-pulse 1.1s ease-in-out infinite alternate; transform-box: fill-box; transform-origin: center; }\n\n    /* 出错：委屈巴巴 */\n    .bf-svg[data-mood=\"error\"] .bf-head-g { transform: translateY(3px) rotate(1deg); animation: none; }\n    .bf-svg[data-mood=\"error\"] .bf-eye-g { transform: scaleY(.82); }\n    .bf-svg[data-mood=\"error\"] .bf-gaze { transform: translate(0, 2px); }\n    .bf-svg[data-mood=\"error\"] .bf-mouth-idle { opacity: 0; }\n    .bf-svg[data-mood=\"error\"] .bf-mouth-sad { opacity: 1; }\n    .bf-svg[data-mood=\"error\"] .bf-brow-l { transform: rotate(12deg) translateY(-1px); }\n    .bf-svg[data-mood=\"error\"] .bf-brow-r { transform: rotate(-12deg) translateY(-1px); }\n    .bf-svg[data-mood=\"error\"] .bf-arm-wave { transform: rotate(28deg); }\n    .bf-svg[data-mood=\"error\"] .bf-whole { animation: none; transform: translateY(3px); }\n    .bf-svg[data-mood=\"error\"] .bf-tear { opacity: 1; animation: bf-tear 1.8s ease-in infinite; }\n\n    @keyframes bf-blink { 0%, 91%, 100% { transform: scaleY(1); } 94%, 96% { transform: scaleY(.08); } }\n    @keyframes bf-breathe { 0%,100% { transform: translateY(0) scaleY(1); } 50% { transform: translateY(-2.2px) scaleY(1.008); } }\n    @keyframes bf-sleep { 0%,100% { transform: translateY(4px) rotate(-1deg); } 50% { transform: translateY(7px) rotate(1deg); } }\n    @keyframes bf-ahoge { 0%,100% { transform: rotate(-6deg); } 50% { transform: rotate(7deg); } }\n    @keyframes bf-swayL { 0%,100% { transform: rotate(-1.6deg); } 50% { transform: rotate(2.4deg); } }\n    @keyframes bf-swayR { 0%,100% { transform: rotate(1.6deg); } 50% { transform: rotate(-2.4deg); } }\n    @keyframes bf-ribbon { 0%,100% { transform: rotate(-2deg) scale(1); } 50% { transform: rotate(2deg) scale(1.025); } }\n    @keyframes bf-listen-head { 0%,100% { transform: rotate(-4deg) translateY(-1px); } 50% { transform: rotate(-1.5deg) translateY(-2px); } }\n    @keyframes bf-think-hand { 0%,100% { transform: rotate(-10deg); } 50% { transform: rotate(-18deg) translateY(-2px); } }\n    @keyframes bf-think-float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }\n    @keyframes bf-mouth-listen { 0%,100% { transform: scale(1); } 50% { transform: scale(1.15, .92); } }\n    @keyframes bf-think-mouth { 0%,100% { transform: translateX(0); } 50% { transform: translateX(2px); } }\n    @keyframes bf-talk-head { from { transform: rotate(-1.8deg) translateY(0); } to { transform: rotate(2.2deg) translateY(-2.2px); } }\n    @keyframes bf-talk-bounce { from { transform: translateY(0) scaleY(1); } to { transform: translateY(-3px) scaleY(1.012); } }\n    @keyframes bf-wave { from { transform: rotate(-24deg); } to { transform: rotate(-2deg) translateY(-2px); } }\n    @keyframes bf-rest-hand { from { transform: rotate(-5deg); } to { transform: rotate(3deg); } }\n    @keyframes bf-twinkle { from { transform: scale(.55) rotate(-12deg); opacity: .35; } to { transform: scale(1.1) rotate(10deg); opacity: 1; } }\n    @keyframes bf-pulse { from { transform: scale(.8); } to { transform: scale(1.15); } }\n    @keyframes bf-heart { from { transform: translateY(1px) scale(.85) rotate(-8deg); } to { transform: translateY(-5px) scale(1.08) rotate(6deg); } }\n    @keyframes bf-note { 0% { transform: translate(0, 6px) rotate(-8deg) scale(.7); opacity: 0; } 22% { opacity: 1; } 100% { transform: translate(12px, -26px) rotate(14deg) scale(1.05); opacity: 0; } }\n    @keyframes bf-arc { 0% { transform: translateX(0); opacity: .1; } 40% { opacity: .95; } 100% { transform: translateX(-5px); opacity: .15; } }\n    @keyframes bf-ear { 0%,100% { transform: rotate(0deg); } 50% { transform: rotate(-9deg); } }\n    @keyframes bf-thought { 0%,100% { opacity: .35; transform: translateY(1.5px); } 50% { opacity: 1; transform: translateY(-1.5px); } }\n    @keyframes bf-tear { 0% { transform: translateY(0); opacity: 0; } 30% { opacity: .9; } 100% { transform: translateY(12px); opacity: 0; } }\n    @media (prefers-reduced-motion: reduce) {\n      .bf-svg * { animation-duration: .001s !important; animation-iteration-count: 1 !important; }\n      .bf-svg .bf-mouth-talk { opacity: 1; }\n    }\n  </style>\n\n  <g class=\"bf-whole\">\n    <!-- 背后长发（像鲸鱼尾巴一样向两边散开） -->\n    <g class=\"bf-hair-tail bf-hair-tail-l\">\n      <path d=\"M76 116 C 44 146 34 196 38 238 C 30 250 22 256 14 256 C 30 266 46 262 56 248 C 56 258 52 268 46 276 C 66 268 78 248 82 222 Z\" fill=\"url(#bf_hairBack)\" stroke=\"#26317a\" stroke-width=\"5\" stroke-linejoin=\"round\"/>\n      <path d=\"M57 160 C 48 190 48 220 55 241\" fill=\"none\" stroke=\"#9bbcff\" stroke-width=\"4\" stroke-linecap=\"round\" opacity=\".55\"/>\n    </g>\n    <g class=\"bf-hair-tail bf-hair-tail-r\">\n      <path d=\"M184 116 C 216 146 226 196 222 238 C 230 250 238 256 246 256 C 230 266 214 262 204 248 C 204 258 208 268 214 276 C 194 268 182 248 178 222 Z\" fill=\"url(#bf_hairBack)\" stroke=\"#26317a\" stroke-width=\"5\" stroke-linejoin=\"round\"/>\n      <path d=\"M203 160 C 212 190 212 220 205 241\" fill=\"none\" stroke=\"#9bbcff\" stroke-width=\"4\" stroke-linecap=\"round\" opacity=\".55\"/>\n    </g>\n    <!-- 后发主体 -->\n    <path d=\"M130 42 C 72 40 42 86 48 148 C 52 190 74 206 86 198 L 174 198 C 186 206 208 190 212 148 C 218 86 188 40 130 42 Z\" fill=\"url(#bf_hairBack)\" stroke=\"#26317a\" stroke-width=\"5\" stroke-linejoin=\"round\"/>\n\n    <!-- 小裙子与身体 -->\n    <g class=\"bf-torso-g\">\n      <path d=\"M98 186 C 82 194 68 212 64 246 L 52 300 H 208 L 196 246 C 192 212 178 194 162 186 Z\" fill=\"url(#bf_dress)\" stroke=\"#26317a\" stroke-width=\"5\" stroke-linejoin=\"round\"/>\n      <!-- 领子 -->\n      <path d=\"M98 186 C 108 188 119 196 130 208 C 141 196 152 188 162 186 L 182 202 L 151 224 L 130 250 L 109 224 L 78 202 Z\" fill=\"url(#bf_cloth)\" stroke=\"#26317a\" stroke-width=\"4.5\" stroke-linejoin=\"round\"/>\n      <path d=\"M110 208 C 117 212 124 218 130 226 C 136 218 143 212 150 208 L 142 224 L 130 248 L 118 224 Z\" fill=\"#4666f2\" stroke=\"#26317a\" stroke-width=\"3.2\" stroke-linejoin=\"round\"/>\n      <!-- 围裙 / 鲸鱼肚皮 -->\n      <path d=\"M106 238 C 118 246 142 246 154 238 L 168 300 H 92 Z\" fill=\"url(#bf_cloth)\" stroke=\"#26317a\" stroke-width=\"4.5\" stroke-linejoin=\"round\"/>\n      <path d=\"M112 264 H 148 M108 281 H 152\" stroke=\"#bdd2ff\" stroke-width=\"3\" stroke-linecap=\"round\"/>\n      <!-- 小鲸鱼胸针 -->\n      <g transform=\"translate(112 258) scale(.48)\" fill=\"#3d63ff\">\n        <path d=\"M2 18 C 2 6 14 0 27 3 C 38 5 44 14 45 23 C 52 21 57 14 59 8 C 61 12 62 17 60 21 C 64 18 68 14 70 10 C 72 19 67 29 57 33 C 51 42 39 47 25 46 C 11 45 2 34 2 18 Z\"/>\n        <circle cx=\"34\" cy=\"19\" r=\"3.2\" fill=\"#fff\"/>\n      </g>\n      <!-- 领口蝴蝶结 -->\n      <g class=\"bf-ribbon-g\">\n        <path d=\"M126 231 C 112 218 94 214 88 223 C 84 233 96 244 126 237 Z\" fill=\"url(#bf_ribbon)\" stroke=\"#26317a\" stroke-width=\"4\" stroke-linejoin=\"round\"/>\n        <path d=\"M134 231 C 148 218 166 214 172 223 C 176 233 164 244 134 237 Z\" fill=\"url(#bf_ribbon)\" stroke=\"#26317a\" stroke-width=\"4\" stroke-linejoin=\"round\"/>\n        <path d=\"M122 238 C 116 250 114 256 108 264 L 120 262 L 125 271 C 128 258 130 250 131 240 Z\" fill=\"#35a4ff\" stroke=\"#26317a\" stroke-width=\"3.6\" stroke-linejoin=\"round\"/>\n        <path d=\"M138 238 C 144 250 146 256 152 264 L 140 262 L 135 271 C 132 258 130 250 129 240 Z\" fill=\"#35a4ff\" stroke=\"#26317a\" stroke-width=\"3.6\" stroke-linejoin=\"round\"/>\n        <circle cx=\"130\" cy=\"234\" r=\"9\" fill=\"#b5f4ff\" stroke=\"#26317a\" stroke-width=\"4\"/>\n        <circle cx=\"127.5\" cy=\"231.5\" r=\"2.6\" fill=\"#fff\" opacity=\".9\"/>\n      </g>\n      <!-- 泡泡袖与手臂 -->\n      <g class=\"bf-arm-rest\">\n        <path d=\"M78 228 C 64 238 55 252 48 267\" fill=\"none\" stroke=\"#26317a\" stroke-width=\"24\" stroke-linecap=\"round\"/>\n        <path d=\"M78 228 C 64 238 55 252 48 267\" fill=\"none\" stroke=\"url(#bf_dressLight)\" stroke-width=\"16\" stroke-linecap=\"round\"/>\n        <circle cx=\"45\" cy=\"272\" r=\"12\" fill=\"url(#bf_skin)\" stroke=\"#26317a\" stroke-width=\"4.5\"/>\n        <path d=\"M39 271 C 40 274 42 276 45 276\" stroke=\"#e9a99a\" stroke-width=\"2.4\" fill=\"none\" stroke-linecap=\"round\"/>\n      </g>\n      <g class=\"bf-arm-wave\">\n        <path d=\"M184 229 C 197 218 208 203 214 188\" fill=\"none\" stroke=\"#26317a\" stroke-width=\"24\" stroke-linecap=\"round\"/>\n        <path d=\"M184 229 C 197 218 208 203 214 188\" fill=\"none\" stroke=\"url(#bf_dressLight)\" stroke-width=\"16\" stroke-linecap=\"round\"/>\n        <!-- 手里的星星麦克风 / 魔法棒 -->\n        <path d=\"M215 189 L 230 169\" stroke=\"#26317a\" stroke-width=\"7\" stroke-linecap=\"round\"/>\n        <path d=\"M215 189 L 230 169\" stroke=\"#ffd76a\" stroke-width=\"3.5\" stroke-linecap=\"round\"/>\n        <g transform=\"translate(233 160)\">\n          <path d=\"M0 -14 L 4 -4 L 14 0 L 4 4 L 0 14 L -4 4 L -14 0 L -4 -4 Z\" fill=\"#ffe57a\" stroke=\"#26317a\" stroke-width=\"3.2\" stroke-linejoin=\"round\"/>\n          <circle cx=\"-3\" cy=\"-3\" r=\"2\" fill=\"#fff\"/>\n        </g>\n        <circle cx=\"216\" cy=\"188\" r=\"12\" fill=\"url(#bf_skin)\" stroke=\"#26317a\" stroke-width=\"4.5\"/>\n        <path d=\"M213 186 C 215 185 217 185 219 186 M212 190 C 215 189 218 189 221 190\" stroke=\"#e9a99a\" stroke-width=\"2.2\" fill=\"none\" stroke-linecap=\"round\"/>\n      </g>\n      <!-- 袖口蓬蓬边 -->\n      <circle cx=\"74\" cy=\"228\" r=\"21\" fill=\"url(#bf_dressLight)\" stroke=\"#26317a\" stroke-width=\"4.5\"/>\n      <circle cx=\"186\" cy=\"229\" r=\"21\" fill=\"url(#bf_dressLight)\" stroke=\"#26317a\" stroke-width=\"4.5\"/>\n      <path d=\"M63 224 C 68 232 80 234 87 226\" fill=\"none\" stroke=\"#c7dbff\" stroke-width=\"3.2\" stroke-linecap=\"round\" opacity=\".8\"/>\n    </g>\n\n    <!-- 小脖子 -->\n    <path d=\"M117 174 H 143 V 196 C 137 203 123 203 117 196 Z\" fill=\"#ffd8c8\" stroke=\"#26317a\" stroke-width=\"4.5\" stroke-linejoin=\"round\"/>\n\n    <!-- 鲸鱼鳍耳朵 -->\n    <g class=\"bf-ear-l\">\n      <path d=\"M63 132 C 42 129 27 140 20 152 C 38 158 55 154 68 146 Z\" fill=\"#78d8ff\" stroke=\"#26317a\" stroke-width=\"4.5\" stroke-linejoin=\"round\"/>\n      <path d=\"M59 140 C 46 140 37 145 31 150\" fill=\"none\" stroke=\"#d9f6ff\" stroke-width=\"3\" stroke-linecap=\"round\"/>\n    </g>\n    <g class=\"bf-ear-r\">\n      <path d=\"M197 132 C 218 129 233 140 240 152 C 222 158 205 154 192 146 Z\" fill=\"#78d8ff\" stroke=\"#26317a\" stroke-width=\"4.5\" stroke-linejoin=\"round\"/>\n      <path d=\"M201 140 C 214 140 223 145 229 150\" fill=\"none\" stroke=\"#d9f6ff\" stroke-width=\"3\" stroke-linecap=\"round\"/>\n    </g>\n\n    <!-- 头部组 -->\n    <g class=\"bf-head-g\">\n      <!-- 脸 -->\n      <path d=\"M66 124 C 66 82 92 62 130 62 C 168 62 194 82 194 124 C 194 162 170 198 130 200 C 90 198 66 162 66 124 Z\" fill=\"url(#bf_skin)\" stroke=\"#26317a\" stroke-width=\"5\" stroke-linejoin=\"round\"/>\n      <!-- 腮红 -->\n      <ellipse cx=\"86\" cy=\"163\" rx=\"17\" ry=\"10\" fill=\"url(#bf_blush)\"/>\n      <ellipse cx=\"174\" cy=\"163\" rx=\"17\" ry=\"10\" fill=\"url(#bf_blush)\"/>\n      <path d=\"M80 158 l3 3 l3 -3 M84 163 l2.5 2.5 l2.5 -2.5\" stroke=\"#ff7798\" stroke-width=\"1.8\" stroke-linecap=\"round\" fill=\"none\" opacity=\".65\"/>\n      <path d=\"M170 158 l3 3 l3 -3 M174 163 l2.5 2.5 l2.5 -2.5\" stroke=\"#ff7798\" stroke-width=\"1.8\" stroke-linecap=\"round\" fill=\"none\" opacity=\".65\"/>\n\n      <!-- 眼睛 -->\n      <g class=\"bf-eye-g\">\n        <g class=\"bf-eye-l\">\n          <ellipse cx=\"98\" cy=\"142\" rx=\"20\" ry=\"24\" fill=\"#ffffff\" stroke=\"#26317a\" stroke-width=\"4.2\"/>\n          <g class=\"bf-gaze\">\n            <ellipse cx=\"99\" cy=\"144\" rx=\"14.5\" ry=\"19\" fill=\"url(#bf_iris)\"/>\n            <ellipse cx=\"100\" cy=\"146\" rx=\"7.5\" ry=\"11.5\" fill=\"#142263\"/>\n            <ellipse cx=\"99\" cy=\"152\" rx=\"6\" ry=\"6\" fill=\"#7adcff\" opacity=\".7\"/>\n            <circle cx=\"92\" cy=\"135\" r=\"5.6\" fill=\"#ffffff\"/>\n            <circle cx=\"106\" cy=\"151\" r=\"2.7\" fill=\"#ffffff\" opacity=\".92\"/>\n          </g>\n          <path d=\"M78 134 C 85 119 109 116 118 130\" fill=\"none\" stroke=\"#26317a\" stroke-width=\"5.5\" stroke-linecap=\"round\"/>\n          <path d=\"M82 128 L 78 122 M 90 123 L 88 116\" stroke=\"#26317a\" stroke-width=\"3.2\" stroke-linecap=\"round\"/>\n        </g>\n        <g class=\"bf-eye-r\">\n          <ellipse cx=\"162\" cy=\"142\" rx=\"20\" ry=\"24\" fill=\"#ffffff\" stroke=\"#26317a\" stroke-width=\"4.2\"/>\n          <g class=\"bf-gaze\">\n            <ellipse cx=\"163\" cy=\"144\" rx=\"14.5\" ry=\"19\" fill=\"url(#bf_iris)\"/>\n            <ellipse cx=\"164\" cy=\"146\" rx=\"7.5\" ry=\"11.5\" fill=\"#142263\"/>\n            <ellipse cx=\"163\" cy=\"152\" rx=\"6\" ry=\"6\" fill=\"#7adcff\" opacity=\".7\"/>\n            <circle cx=\"156\" cy=\"135\" r=\"5.6\" fill=\"#ffffff\"/>\n            <circle cx=\"170\" cy=\"151\" r=\"2.7\" fill=\"#ffffff\" opacity=\".92\"/>\n          </g>\n          <path d=\"M182 134 C 175 119 151 116 142 130\" fill=\"none\" stroke=\"#26317a\" stroke-width=\"5.5\" stroke-linecap=\"round\"/>\n          <path d=\"M178 128 L 182 122 M 170 123 L 172 116\" stroke=\"#26317a\" stroke-width=\"3.2\" stroke-linecap=\"round\"/>\n        </g>\n      </g>\n      <!-- 眼泪（仅出错时显示） -->\n      <path class=\"bf-tear\" d=\"M156 158 C 152 165 151 169 156 171 C 161 169 160 165 156 158 Z\" fill=\"#78d8ff\" stroke=\"#2a8fd8\" stroke-width=\"2\" opacity=\"0\" style=\"opacity:0\" />\n\n      <!-- 眉毛 -->\n      <path class=\"bf-brow-l\" d=\"M78 108 C 88 101 102 100 114 104\" fill=\"none\" stroke=\"#2d3d97\" stroke-width=\"4\" stroke-linecap=\"round\"/>\n      <path class=\"bf-brow-r\" d=\"M182 108 C 172 101 158 100 146 104\" fill=\"none\" stroke=\"#2d3d97\" stroke-width=\"4\" stroke-linecap=\"round\"/>\n\n      <!-- 四种嘴型 -->\n      <g class=\"bf-mouth-idle\">\n        <path d=\"M118 170 C 122 178 138 178 142 170\" fill=\"none\" stroke=\"#5b2a54\" stroke-width=\"4\" stroke-linecap=\"round\"/>\n        <path d=\"M122 176 C 126 181 134 181 138 176\" fill=\"none\" stroke=\"#ff8fa8\" stroke-width=\"2.6\" stroke-linecap=\"round\" opacity=\".65\"/>\n      </g>\n      <g class=\"bf-mouth-talk\">\n        <g class=\"bf-talk-shape\">\n          <ellipse cx=\"130\" cy=\"174\" rx=\"11\" ry=\"9.5\" fill=\"#742548\" stroke=\"#3d1740\" stroke-width=\"3.6\"/>\n          <ellipse cx=\"130\" cy=\"179.5\" rx=\"7\" ry=\"4.5\" fill=\"#ff8faa\"/>\n          <path d=\"M123 170 H 137\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" opacity=\".85\"/>\n        </g>\n      </g>\n      <g class=\"bf-mouth-listen\">\n        <ellipse cx=\"130\" cy=\"175\" rx=\"4.5\" ry=\"5.2\" fill=\"#7a2a50\" stroke=\"#3d1740\" stroke-width=\"3\"/>\n      </g>\n      <g class=\"bf-mouth-think\">\n        <path d=\"M124 174 C 127 171 131 171 133 174 C 135 177 138 177 140 174\" fill=\"none\" stroke=\"#5b2a54\" stroke-width=\"3.8\" stroke-linecap=\"round\"/>\n      </g>\n      <g class=\"bf-mouth-sad\">\n        <path d=\"M120 179 C 125 171 135 171 140 179\" fill=\"none\" stroke=\"#5b2a54\" stroke-width=\"4\" stroke-linecap=\"round\"/>\n      </g>\n\n      <!-- 刘海 -->\n      <path d=\"M128 48 C 86 44 56 76 58 128 C 65 114 74 101 84 92 C 86 112 98 129 114 135 C 109 118 110 98 116 84 C 122 104 134 117 150 124 C 146 108 146 92 150 78 C 161 100 178 117 196 127 C 192 111 194 98 202 88 C 202 108 194 126 185 142 C 204 128 209 94 198 72 C 186 51 158 44 128 48 Z\" fill=\"url(#bf_hairFront)\" stroke=\"#26317a\" stroke-width=\"5\" stroke-linejoin=\"round\"/>\n      <!-- 发丝高光 -->\n      <path d=\"M89 78 C 102 63 124 58 145 61\" fill=\"none\" stroke=\"#d8e5ff\" stroke-width=\"5\" stroke-linecap=\"round\" opacity=\".72\"/>\n      <path d=\"M80 97 C 84 89 89 84 95 80\" fill=\"none\" stroke=\"#c4d7ff\" stroke-width=\"3.4\" stroke-linecap=\"round\" opacity=\".55\"/>\n      <path d=\"M99 99 C 99 107 104 116 109 121\" fill=\"none\" stroke=\"#bdd3ff\" stroke-width=\"3\" stroke-linecap=\"round\" opacity=\".5\"/>\n      <path d=\"M161 86 C 165 99 174 110 184 117\" fill=\"none\" stroke=\"#bdd3ff\" stroke-width=\"3\" stroke-linecap=\"round\" opacity=\".45\"/>\n\n      <!-- 呆毛 -->\n      <g class=\"bf-ahoge\">\n        <path d=\"M130 51 C 121 38 127 23 145 22 C 137 29 137 39 145 47\" fill=\"url(#bf_hairFront)\" stroke=\"#26317a\" stroke-width=\"4.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n      </g>\n\n      <!-- 星形发卡 -->\n      <g transform=\"translate(180 87) rotate(12)\">\n        <path d=\"M0 -14 L 4 -4 L 14 0 L 4 4 L 0 14 L -4 4 L -14 0 L -4 -4 Z\" fill=\"#ffe57a\" stroke=\"#26317a\" stroke-width=\"3.4\" stroke-linejoin=\"round\"/>\n        <circle cx=\"-3\" cy=\"-3\" r=\"2.1\" fill=\"#fff\"/>\n      </g>\n      <circle cx=\"199\" cy=\"99\" r=\"3.8\" fill=\"#8ff0ff\" stroke=\"#26317a\" stroke-width=\"2.2\"/>\n    </g>\n\n    <!-- 情绪特效：星星 / 音符 / 爱心 / 思考泡泡 -->\n    <g class=\"bf-spark s1\" transform=\"translate(50 86)\"><path d=\"M0 -11 L 3 -3 L 11 0 L 3 3 L 0 11 L -3 3 L -11 0 L -3 -3 Z\" fill=\"#ffe57a\" stroke=\"#26317a\" stroke-width=\"2.8\" stroke-linejoin=\"round\"/></g>\n    <g class=\"bf-spark s2\" transform=\"translate(216 86)\"><path d=\"M0 -8 L 2.3 -2.3 L 8 0 L 2.3 2.3 L 0 8 L -2.3 2.3 L -8 0 L -2.3 -2.3 Z\" fill=\"#8ff0ff\" stroke=\"#26317a\" stroke-width=\"2.6\" stroke-linejoin=\"round\"/></g>\n    <g class=\"bf-spark s3\" transform=\"translate(36 178)\"><circle r=\"4\" fill=\"#ffd76a\" stroke=\"#26317a\" stroke-width=\"2.4\"/></g>\n    <g class=\"bf-note\" transform=\"translate(40 136)\">\n      <path d=\"M0 0 V -18 L 13 -22 V -4\" fill=\"none\" stroke=\"#26317a\" stroke-width=\"3.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>\n      <ellipse cx=\"-4\" cy=\"1\" rx=\"5.5\" ry=\"4.4\" fill=\"#ff8fb3\" stroke=\"#26317a\" stroke-width=\"2.8\"/>\n      <ellipse cx=\"9\" cy=\"-4\" rx=\"5.5\" ry=\"4.4\" fill=\"#ff8fb3\" stroke=\"#26317a\" stroke-width=\"2.8\"/>\n    </g>\n    <g class=\"bf-note n2\" transform=\"translate(222 132)\">\n      <path d=\"M0 0 V -15 L 11 -19 V -4\" fill=\"none\" stroke=\"#26317a\" stroke-width=\"3.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>\n      <ellipse cx=\"-4\" cy=\"1\" rx=\"5\" ry=\"4\" fill=\"#8ff0ff\" stroke=\"#26317a\" stroke-width=\"2.8\"/>\n      <ellipse cx=\"7\" cy=\"-4\" rx=\"5\" ry=\"4\" fill=\"#8ff0ff\" stroke=\"#26317a\" stroke-width=\"2.8\"/>\n    </g>\n    <g class=\"bf-heart\" transform=\"translate(217 110)\">\n      <path d=\"M0 6 C -12 -3 -10 -14 -3 -12 C 0 -11 0 -8 0 -6 C 0 -8 0 -11 3 -12 C 10 -14 12 -3 0 6 Z\" fill=\"#ff8fb3\" stroke=\"#26317a\" stroke-width=\"3\" stroke-linejoin=\"round\"/>\n    </g>\n    <g class=\"bf-thought\" transform=\"translate(201 58)\">\n      <circle cx=\"0\" cy=\"0\" r=\"8\" fill=\"#fff\" stroke=\"#26317a\" stroke-width=\"3\"/>\n      <circle cx=\"17\" cy=\"-10\" r=\"5.5\" fill=\"#cfe3ff\" stroke=\"#26317a\" stroke-width=\"2.8\"/>\n      <circle cx=\"28\" cy=\"-19\" r=\"3.8\" fill=\"#a9ccff\" stroke=\"#26317a\" stroke-width=\"2.4\"/>\n    </g>\n    <g class=\"bf-listen-arc\" fill=\"none\" stroke=\"#34b8ff\" stroke-width=\"4\" stroke-linecap=\"round\">\n      <path d=\"M30 117 C 23 126 23 138 30 147\"/>\n      <path d=\"M18 110 C 7 124 7 140 18 154\"/>\n      <path d=\"M230 117 C 237 126 237 138 230 147\" style=\"animation-delay:.25s\"/>\n      <path d=\"M242 110 C 253 124 253 140 242 154\" style=\"animation-delay:.25s\"/>\n    </g>\n  </g>\n</svg>";
    const MASCOT_ORB_SVG = MASCOT_SVG
      .replace('viewBox="0 0 260 300"', 'viewBox="24 18 212 212"')
      .replace('role="img" aria-label="大肥鱼的精灵形象：蓝发蓝眼的鲸鱼少女"', 'aria-hidden="true"');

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
  .wrap { position: fixed; right: 24px; bottom: 86px; z-index: 2147483000; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; color: #17203d; font-size: 13px; line-height: 1.55; }
  .orb { position: absolute; right: 0; bottom: 0; width: 58px; height: 58px; border-radius: 50%; border: none; padding: 0; cursor: pointer; background: linear-gradient(145deg, #6b8aff 0%, #4d6bfe 48%, #3346d8 100%); box-shadow: 0 10px 24px rgba(61, 86, 230, .42), inset 0 1px 0 rgba(255,255,255,.45); display: flex; align-items: center; justify-content: center; transition: transform .16s ease, box-shadow .2s ease; outline: none; }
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
  .typeRow { display: flex; gap: 6px; margin-top: 8px; }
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
  .stopBtn { width: 100%; margin-top: 7px; border: 1px solid #fecdd3; background: #fff1f2; color: #be123c; border-radius: 10px; padding: 7px 10px; font-size: 12.5px; font-weight: 700; cursor: pointer; font-family: inherit; }
  .stopBtn:hover { background: #ffe4e6; }
  [hidden] { display: none !important; }
  .hint { font-size: 11px; color: #8a94b0; margin-top: 8px; line-height: 1.5; }
  .hint.warn { color: #c2410c; background: #fff7ed; border-radius: 8px; padding: 5px 8px; }

  /* ================= 鲸鱼少女形象 ================= */
  .wrap { --bf-talk: 0; right: 20px; bottom: 122px; }
  .orb { width: 72px; height: 72px; border-radius: 50%; border: 2.5px solid #fff; padding: 0; background: radial-gradient(circle at 50% 28%, #ffffff 0%, #d9ecff 46%, #a9c9ff 100%); box-shadow: 0 10px 24px rgba(61,86,230,.42), 0 0 0 1px rgba(76,107,254,.2), inset 0 2px 3px rgba(255,255,255,.8); overflow: visible; display: block; transition: transform .16s ease, box-shadow .2s ease; }
  .orb:hover { transform: translateY(-2px) scale(1.05); box-shadow: 0 14px 30px rgba(61,86,230,.5), 0 0 0 1px rgba(76,107,254,.24), inset 0 2px 3px rgba(255,255,255,.8); }
  .orb .orbArt { position: absolute; inset: 0; border-radius: 50%; overflow: hidden; display: block; pointer-events: none; background: radial-gradient(circle at 50% 28%, #ffffff 0%, #d9ecff 46%, #a9c9ff 100%); }
  .orb .orbArt svg.bf-svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; pointer-events: none; }
  .orb .ring { inset: -6px; border-width: 2.5px; }
  .orb .badge { right: 1px; bottom: 3px; width: 14px; height: 14px; z-index: 3; }
  .orb.speaking { box-shadow: 0 0 0 4px rgba(236,72,153,.18), 0 12px 28px rgba(61,86,230,.44); }
  .orb.listening { box-shadow: 0 0 0 4px rgba(34,197,94,.18), 0 12px 28px rgba(61,86,230,.44); }

  .panel { bottom: 84px; width: 356px; padding: 14px 14px 12px; max-height: calc(100vh - 112px); overflow-y: auto; scrollbar-width: thin; }
  .hero { position: relative; height: 184px; margin-bottom: 10px; border-radius: 18px; overflow: hidden; border: 1px solid rgba(120,145,255,.26); background: radial-gradient(120% 130% at 24% 8%, #ffffff 0%, #edf5ff 36%, #dee8ff 68%, #cfdcff 100%); box-shadow: inset 0 1px 0 rgba(255,255,255,.9), 0 8px 20px rgba(82,109,235,.12); }
  .hero::before { content: ''; position: absolute; inset: 0; pointer-events: none; background-image: radial-gradient(circle at 14% 22%, rgba(255,255,255,.95) 0 3px, transparent 4px), radial-gradient(circle at 21% 66%, rgba(255,255,255,.76) 0 5px, transparent 6px), radial-gradient(circle at 86% 24%, rgba(255,255,255,.85) 0 4px, transparent 5px), radial-gradient(circle at 78% 72%, rgba(255,255,255,.7) 0 2.5px, transparent 3.5px), radial-gradient(circle at 66% 15%, rgba(143,240,255,.7) 0 3px, transparent 4px), radial-gradient(circle at 30% 12%, rgba(255,229,122,.75) 0 2.5px, transparent 3.5px); opacity: .95; }
  .hero::after { content: ''; position: absolute; left: 50%; bottom: -42px; width: 250px; height: 86px; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(closest-side, rgba(255,255,255,.95), rgba(255,255,255,0)); pointer-events: none; }
  .hero .stage { position: absolute; left: 50%; bottom: -20px; width: 236px; height: 236px; transform: translateX(-50%); pointer-events: none; z-index: 1; filter: drop-shadow(0 9px 14px rgba(38,64,170,.2)); }
  .hero .stage svg.bf-svg { width: 100%; height: 100%; display: block; overflow: visible; }
  .heroTag { position: absolute; left: 11px; top: 10px; z-index: 2; display: flex; align-items: center; gap: 6px; padding: 3px 10px 3px 8px; border-radius: 999px; background: rgba(255,255,255,.8); backdrop-filter: blur(8px); box-shadow: 0 2px 8px rgba(54,83,190,.12); font-size: 11px; font-weight: 700; color: #2a3a8f; white-space: nowrap; }
  .heroTag i { width: 7px; height: 7px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 3px rgba(34,197,94,.16); transition: background .2s ease; }
  .heroTag.talk i { background: #ec4899; box-shadow: 0 0 0 3px rgba(236,72,153,.18); animation: breathe 0.6s ease-in-out infinite; }
  .heroTag.listen i { background: #8b5cf6; box-shadow: 0 0 0 3px rgba(139,92,246,.18); animation: breathe .9s ease-in-out infinite; }
  .heroTag.think i { background: #f59e0b; box-shadow: 0 0 0 3px rgba(245,158,11,.18); }
  .heroTag.needs i { background: #d97706; box-shadow: 0 0 0 3px rgba(217,119,6,.2); animation: breathe .9s ease-in-out infinite; }
  .heroTag.error i { background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.17); }
  .heroTag.sleep i { background: #94a3b8; box-shadow: 0 0 0 3px rgba(148,163,184,.18); }
  .hero .liveBubble { position: absolute; right: 12px; top: 11px; z-index: 2; max-width: 128px; padding: 4px 9px; border-radius: 12px 12px 4px 12px; background: rgba(255,255,255,.86); color: #263988; font-size: 11px; font-weight: 600; line-height: 1.42; box-shadow: 0 3px 10px rgba(54,83,190,.14); opacity: 0; transform: translateY(3px); transition: opacity .18s ease, transform .18s ease; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
  .hero .liveBubble.show { opacity: 1; transform: none; }
  .version { font-size: 10px; color: #97a1bf; text-align: center; margin-top: 6px; letter-spacing: .2px; }
  .version a { color: #6b7dc2; text-decoration: none; }
</style>
<div class="wrap">
  <section class="panel open" id="panel" role="dialog" aria-label="大肥鱼语音助手">
    <header>
      <div class="brand">
        <div class="logo">${WHALE_SVG}</div>
        <div><div class="title">大肥鱼语音助手</div><div class="sub">鲸鱼少女 · 语音唤醒 · DSH 执行 · 桌宠播报</div></div>
      </div>
      <button class="icon-btn" id="minBtn" title="收起面板" aria-label="收起面板">×</button>
    </header>
    <div class="hero" id="hero" aria-label="大肥鱼形象舞台">
      <div class="stage" id="stage">${MASCOT_SVG}</div>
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
      <summary>音色与灵敏度</summary>
      <div class="settingRow"><label for="volRange">播报音量</label><input id="volRange" type="range" min="0" max="1" step="0.05" value="1"><span id="volVal" style="width:36px;text-align:right;flex:none">100%</span></div>
      <div class="settingRow"><label for="voiceSel">播报音色</label><select id="voiceSel"><option value="edge/zh-CN-XiaoyiNeural">晓伊（活泼女声）</option></select></div>
      <div class="settingRow"><label for="sensRange">麦克风灵敏度</label><input id="sensRange" type="range" min="0.6" max="2" step="0.1" value="1"></div>
    </details>
    <div class="hint" id="hint">需保持本页面打开并允许麦克风；结果会显示在桌宠气泡里并由语音念出来。</div>
    <div class="version">BigFish Voice v${BIGFISH_VERSION} · 原创鲸鱼少女形象</div>
  </section>
  <button class="orb" id="orb" title="大肥鱼语音助手（点击展开/收起）" aria-label="大肥鱼语音助手"><span class="orbArt">${MASCOT_ORB_SVG}</span><span class="ring"></span><span class="badge"></span></button>
</div>`;

      document.body.appendChild(host);
      const $ = (id) => shadow.getElementById(id);
      const el = { panel: $('panel'), orb: $('orb'), dot: $('dot'), statusText: $('statusText'), awakeTag: $('awakeTag'), meterFill: $('meterFill'), heard: $('heard'), convo: $('convo'), toggleBtn: $('toggleBtn'), typeForm: $('typeForm'), typeInput: $('typeInput'), voiceSel: $('voiceSel'), sensRange: $('sensRange'), stopBtn: $('stopBtn'), volRange: $('volRange'), volVal: $('volVal'), hint: $('hint'), minBtn: $('minBtn'), heroTag: $('heroTag'), moodText: $('moodText'), liveBubble: $('liveBubble'), stageSvg: shadow.querySelector('#stage svg.bf-svg'), orbSvg: shadow.querySelector('#orb .orbArt svg.bf-svg'), wrap: shadow.querySelector('.wrap') };

      const savedSens = parseFloat(localStorage.getItem(KEYS.sens) || '1');
      const savedVol = parseFloat(localStorage.getItem(KEYS.volume) || '1');
      const S = {
        enabled: false, phase: 'off', awake: false, awakeUntil: 0, busy: false, jobId: null,
        speaking: false, recognizing: false, capturing: false, hot: 0, noise: 0.006, uiLevel: 0,
        pre: [], seg: [], silence: 0, voiced: 0, sampleRate: 16000,
        voice: localStorage.getItem(KEYS.voice) || TTS_FALLBACK,
        sens: Number.isFinite(savedSens) && savedSens > 0.2 ? Math.min(2, Math.max(0.6, savedSens)) : 1,
        volume: Number.isFinite(savedVol) ? Math.min(1, Math.max(0, savedVol)) : 1,
        speakSeq: 0, stopAudio: null, petBusy: false, petLockId: null,
        panelOpen: true, logs: [], hintTimer: null, audio: null, audioUrl: null,
        talk: 0, talkMood: '', liveTimer: null, liveUntil: 0,
        lip: { ac: null, analyser: null, buf: null, freq: null, src: null, playing: false },
        disposed: false, raf: 0, timers: new Set(),
      };
      if (el.sensRange) el.sensRange.value = String(S.sens);
      try { if (el.voiceSel) el.voiceSel.value = S.voice; } catch { /* ignore */ }
      try { if (el.volRange) el.volRange.value = String(S.volume); if (el.volVal) el.volVal.textContent = Math.round(S.volume * 100) + '%'; } catch { /* ignore */ }

      let ac = null, mediaStream = null, sourceNode = null, procNode = null, sinkNode = null;

      function setPhase(p) { S.phase = p; }
      // 供自动化测试/排障读取的只读调试快照（不暴露外部输入）
      window.__bigfishVoiceDebug = () => ({ version: BIGFISH_VERSION, phase: S.phase, awake: S.awake, busy: S.busy, speaking: S.speaking, talk: Number(S.talk.toFixed(3)), mood: S.talkMood, lipPlaying: !!S.lip.playing, lipAudioState: S.lip.ac ? S.lip.ac.state : null, lipAnalyser: !!S.lip.analyser, volume: S.volume, logs: S.logs.length });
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
        if (S.phase === 'standby') return 'idle';
        return 'idle';
      }
      function setLiveBubble(text) {
        if (!el.liveBubble) return;
        el.liveBubble.textContent = text;
        el.liveBubble.classList.toggle('show', !!text);
      }

      function renderLoop() {
        if (S.disposed) return;
        let cls = 's-' + S.phase;
        let label = (PHASE_META[S.phase] || PHASE_META.off).label;
        if (S.phase === 'standby' && S.capturing) { label = '正在听你说…'; cls = 's-recognizing'; }
        if (S.phase === 'standby' && S.awake) { label = '已唤醒 · 尽管吩咐，说「睡觉」结束'; }
        if (el.statusText) el.statusText.textContent = label;
        if (el.dot) el.dot.className = 'dot ' + cls;
        if (el.awakeTag) el.awakeTag.classList.toggle('show', S.awake && S.enabled);
        if (el.orb) {
          const oc = 'orb ' + cls + (S.capturing && !S.speaking ? ' listening' : '') + (S.speaking ? ' speaking' : '') + (S.busy && !S.speaking ? ' thinking' : '') + (S.awake && S.phase === 'standby' && !S.capturing ? ' live' : '');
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
            const info = MOOD_INFO[mood] || MOOD_INFO.idle;
            if (el.moodText) el.moodText.textContent = info.label;
            if (el.heroTag) el.heroTag.className = 'heroTag ' + info.cls;
          }
          let target = 0;
          if (S.speaking) {
            const real = S.lip.playing ? sampleLip() : null;
            if (real && S.lip.playing) {
              // 真实音量：只在有声音时张嘴；停顿时快速合拢
              target = real.v < 0.035 ? 0 : Math.min(1, 0.08 + real.v * 0.92);
            } else {
              target = fallbackLip(now);
            }
          }
          const k = target > S.talk ? 0.58 : 0.24;
          S.talk += (target - S.talk) * k;
          if (!S.speaking && S.talk < 0.012) S.talk = 0;
          if (el.wrap) el.wrap.style.setProperty('--bf-talk', S.talk.toFixed(3));
          if (S.liveUntil && now > S.liveUntil) { S.liveUntil = 0; setLiveBubble(''); }
        }
        if (S.awake && S.enabled && !S.busy && !S.speaking && !S.recognizing && !S.petBusy && Date.now() > S.awakeUntil) {
          S.awake = false;
          updateHeard('我先休息啦～需要我的时候再喊一声「大肥鱼」。');
        }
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
          who.textContent = m.role === 'user' ? '你' : (m.role === 'assistant' ? '🐳 大肥鱼' : '系统');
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
      async function fetchTts(speech) {
        const key = S.voice + '\n' + speech;
        const hit = ttsCache.get(key); if (hit) return hit;
        const voices = [S.voice];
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

      function stopSpeaking() {
        if (!S.speaking) return false;
        S.speakSeq++;
        S.speaking = false;
        const stop = S.stopAudio; S.stopAudio = null; S.audio = null;
        if (stop) { try { stop(); } catch { /* ignore */ } }
        if (S.enabled) setPhase(S.petBusy ? 'pet' : (S.busy ? 'thinking' : 'standby'));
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
            const guard = setTimeout(finish, Math.max(20000, speech.length * 500));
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
            if (S.enabled) setPhase(S.petBusy ? 'pet' : (S.busy ? 'thinking' : 'standby'));
            if (S.awake && !S.busy) S.awakeUntil = Date.now() + AWAKE_MS;
          }
        }
      }

      function isGreetingRest(rest) {
        if (!rest) return true;
        if (rest.length > 4) return false;
        return /^(呀|啊|呢|吗|喂|嗯|哦|呐|啦|哈喽|你好|在吗|在不在|在干嘛|起床了|醒醒|快出来|快醒醒|出来|hello|hi|hey|在么|在嘛)+$/.test(rest);
      }
      function findWake(norm) {
        let best = null;
        for (const w of WAKE_WORDS) {
          const idx = norm.indexOf(w);
          if (idx < 0) continue;
          if (!best || idx < best.idx || (idx === best.idx && w.length > best.word.length)) best = { idx, word: w, rest: norm.slice(idx + w.length) };
        }
        return best;
      }
      function isStopNorm(norm) {
        if (STOP_WORDS.has(norm)) return true;
        return /^(好了)?你可以?(先)?(休息|睡觉|退下)(啦|吧|了)?$/.test(norm) || /^先休息(吧|啦)?$/.test(norm) || /^(关闭|停止|关掉)(语音|监听|助手)(吧|啦)?$/.test(norm);
      }
      function isCancelNorm(norm) {
        if (CANCEL_WORDS.has(norm)) return true;
        return /^(停|停下|停止|取消|别做了|不用做了|不要做了)(吧|啊|啦|呀|一下)?$/.test(norm) || /^取消(任务|指令|操作)(吧|啦)?$/.test(norm);
      }

      // ---------- 本地桌宠控制（不经过大模型，毫秒级响应；走 dsh-pet 官方 HTTP 接口） ----------
      const PET_TARGET_RE = '^(?:帮我|麻烦|请|快)?(?:让|叫|请|帮我叫|帮我让|对)?(?:你的)?(?:桌宠|小女仆|蓝毛小女仆|桌面宠物|宠物|dshpet)(.*)$';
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
        const m = String(norm || '').match(new RegExp(PET_TARGET_RE));
        if (!m) return null;
        let rest = m[1].replace(/^(?:去|来|快|赶快|赶紧|乖乖|给我|帮我|再|现在就|先)+/, '').replace(/(?:吧|啦|呀|哦|嘛|呗|咯|喽|好不好|好吗|看看)+$/, '');
        if (!rest) return null;
        if (/^(?:去)?(?:睡觉|睡吧|睡一觉|晚安|休眠|休息)/.test(rest) || rest === '睡') return { type: 'sleep' };
        if (/^(?:起床|醒来|醒醒|起来|别睡了|叫醒|快起床|快起来)/.test(rest)) return { type: 'wake' };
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
      async function handlePetIntent(intent, text) {
        if (S.petBusy) { updateHeard('听到：' + text + '（桌宠还在表演，等一小下）'); return; }
        S.petBusy = true; S.awake = true; S.awakeUntil = Date.now() + AWAKE_MS;
        addLog('user', text); updateHeard('听到：' + text); setPhase('pet');
        try {
          if (intent.type === 'sleep' || intent.type === 'wake') {
            if (S.petLockId) await releasePetLock(S.petLockId);
            const r = await postJSON(`${PET}/${intent.type}?pet=${encodeURIComponent(PET_ID)}`, {});
            if (!r || !r.ok) { addLog('system', '桌宠：' + petFailText(r)); await speak('哎呀，' + petFailText(r), { bubble: false }); return; }
            if (intent.type === 'sleep') await speak('好，桌宠已经乖乖去睡觉啦。想叫醒她，就说「大肥鱼，让桌宠起床」。', { bubble: false });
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
          if (S.awake && !S.busy) S.awakeUntil = Date.now() + AWAKE_MS;
        }
      }

      async function requestCancel() {
        const id = S.jobId; if (!id) return;
        S.jobId = null;
        try { await postJSON(API + '/cancel', { jobId: id }); } catch { /* ignore */ }
        S.awake = true; S.awakeUntil = Date.now() + AWAKE_MS;
        await speak('好，已经停下啦。');
        S.awakeUntil = Date.now() + AWAKE_MS;
      }

      async function handleCommand(cmd) {
        cmd = String(cmd || '').trim(); if (!cmd || S.busy) return;
        S.busy = true; S.awake = true; S.awakeUntil = Date.now() + AWAKE_MS;
        addLog('user', cmd); setPhase('thinking');
        let r;
        try { r = await postJSON(API + '/command', { text: cmd }); }
        catch (e) { S.busy = false; addLog('system', '连接 DSH 失败：' + shortErr(e)); await speak('哎呀，我没有连上 DSH，待会儿再试试吧。'); return; }
        if (!r || !r.ok) {
          S.busy = false; const m = (r && r.message) || 'DSH 没有接受这条指令';
          if (r && r.code === 'busy') { await speak(m); return; }
          addLog('system', m); await speak('哎呀，出了点问题：' + m); return;
        }
        const jobId = r.jobId; S.jobId = jobId;
        let needsAnnounced = false, netErrors = 0;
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
            if (job.status === 'working') { setPhase('thinking'); }
            else if (job.status === 'needs-input') {
              setPhase('needs-input');
              if (!needsAnnounced) {
                needsAnnounced = true;
                const kind = (job.pendingInput || []).join(',');
                await speak('这一步需要你确认一下，麻烦点开 DSH 窗口里「大肥鱼语音助手」这个会话，点一下允许或者回答我哦。' + (kind.includes('question') ? '它好像有个问题要问你。' : ''));
                if (S.jobId !== jobId) return;
              }
            } else if (job.status === 'done') {
              setPhase('speaking');
              const reply = String(job.reply || '').trim() || '任务已经执行完啦。';
              S.lastReply = reply;
              await speak(reply);
              break;
            } else if (job.status === 'cancelled') {
              if (S.jobId === jobId) await speak('好，已经停下来啦。', { record: false });
              break;
            } else if (job.status === 'error') {
              addLog('system', '任务出错：' + (job.error || '未知错误'));
              await speak('哎呀，任务出了点问题：' + (job.error || '未知错误'));
              break;
            }
            if (Date.now() - started > 11 * 60 * 1000) {
              S.jobId = null; try { await postJSON(API + '/cancel', { jobId }); } catch { /* ignore */ }
              await speak('这个任务有点久，我先帮你停下来啦。'); break;
            }
          }
        } catch (e) {
          addLog('system', '处理回复时出错：' + shortErr(e)); setPhase('error');
        } finally {
          if (S.jobId === jobId) S.jobId = null;
          S.busy = false; S.awake = true; S.awakeUntil = Date.now() + AWAKE_MS;
          if (S.enabled) setPhase(S.speaking ? 'speaking' : 'standby');
        }
      }

      async function routeUtterance(text, opts = {}) {
        const norm = normText(text); if (!norm) return;
        if (opts.typed) {
          // typed input doesn't require wake when already awake; otherwise it goes through the same wake logic
        }
        if (S.busy) {
          if (isCancelNorm(norm)) { await requestCancel(); return; }
          updateHeard('听到：' + text + '（还在忙，说「停」可以取消）');
          return;
        }
        if (opts.fromVoice) { S.recognizing = false; }
        if (S.speaking || S.recognizing) return;
        if (S.awake && isStopNorm(norm)) {
          S.awake = false; updateHeard('听到：' + text);
          await speak(pick(SLEEP_LINES)); return;
        }
        const hit = findWake(norm);
        if (hit) {
          if (isGreetingRest(hit.rest)) {
            S.awake = true; S.awakeUntil = Date.now() + AWAKE_MS;
            updateHeard('听到：' + text);
            await speak(pick(WAKE_LINES)); return;
          }
          const petIntent = matchPetIntent(hit.rest);
          S.awake = true; S.awakeUntil = Date.now() + AWAKE_MS;
          if (petIntent) { updateHeard('听到：' + hit.rest); await handlePetIntent(petIntent, hit.rest); return; }
          if (isStopNorm(hit.rest)) { S.awake = false; updateHeard('听到：' + text); await speak(pick(SLEEP_LINES)); return; }
          updateHeard('听到：' + hit.rest);
          await handleCommand(hit.rest); return;
        }
        if (!S.awake) return;
        const petIntent = matchPetIntent(norm);
        if (petIntent) { S.awake = true; S.awakeUntil = Date.now() + AWAKE_MS; await handlePetIntent(petIntent, String(text).trim()); return; }
        if (isStopNorm(norm)) { S.awake = false; await speak(pick(SLEEP_LINES)); return; }
        if (isCancelNorm(norm)) { S.awake = false; await speak('好～那我先休息了，需要我再喊「大肥鱼」。'); return; }
        updateHeard('听到：' + text);
        await handleCommand(String(text).trim());
      }

      // ================= 麦克风采集 + VAD =================
      function resetCapture() { S.capturing = false; S.hot = 0; S.silence = 0; S.voiced = 0; S.seg = []; S.pre = []; }
      function rmsOf(f) { let sum = 0; for (let i = 0; i < f.length; i++) sum += f[i] * f[i]; return Math.sqrt(sum / f.length); }

      function onAudio(ev) {
        if (!S.enabled || S.disposed) return;
        const input = ev.inputBuffer.getChannelData(0);
        const frame = new Float32Array(input.length);
        frame.set(input);
        const rms = rmsOf(frame);
        S.uiLevel = rms;
        if (S.speaking || S.recognizing || !ac) { resetCapture(); return; }
        const thr = Math.max(0.01, S.noise * 3.2 + 0.004) / S.sens;
        if (!S.capturing) {
          S.pre.push(frame); if (S.pre.length > 3) S.pre.shift();
          if (rms < thr) { S.noise = S.noise * 0.92 + Math.min(rms, 0.06) * 0.08; S.hot = 0; }
          else {
            S.hot++;
            if (S.hot >= 2) { S.capturing = true; S.seg = S.pre.slice(); S.pre = []; S.silence = 0; S.voiced = 1; }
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
        S.recognizing = true; setPhase('recognizing');
        try {
          let total = 0; for (const f of frames) total += f.length;
          const merged = new Float32Array(total); let off = 0;
          for (const f of frames) { merged.set(f, off); off += f.length; }
          const pcm = resampleTo16k(merged, S.sampleRate || 16000);
          if (pcm.length < 1600 * 0.25) return;
          const wav = encodeWav16k(pcm);
          const audio = bytesToBase64(wav);
          const data = await postJSON(PET + '/voice/hear', { audio, provider: 'dsh' });
          if (!data || !data.ok) { showHint('语音识别没有成功：' + ((data && data.message) || data && data.reason || '未知原因'), true, 6000); return; }
          const text = String(data.text || '').trim();
          if (!text) return;
          updateHeard('听到：' + text);
          // 识别已完成：先放开 recognizing 闸门，否则 routeUtterance 会把自己刚送来的文本当成“正在识别”直接丢弃
          S.recognizing = false;
          await routeUtterance(text, { fromVoice: true });
        } catch (e) {
          showHint('语音识别请求失败：' + shortErr(e), true, 6000);
        } finally {
          S.recognizing = false;
          if (S.enabled) setPhase(S.busy ? (S.phase === 'needs-input' ? 'needs-input' : 'thinking') : 'standby');
        }
      }

      async function startMic() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('当前环境不支持麦克风采集');
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('浏览器不支持音频处理');
        setPhase('starting'); updateHeard('正在打开麦克风…');
        mediaStream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
        let a;
        try { a = new AC({ sampleRate: 16000, latencyHint: 'interactive' }); } catch { a = new AC(); }
        if (a.state === 'suspended') { try { await a.resume(); } catch { /* ignore */ } }
        ac = a; S.sampleRate = a.sampleRate || 16000;
        sourceNode = a.createMediaStreamSource(mediaStream);
        procNode = a.createScriptProcessor(2048, 1, 1);
        procNode.onaudioprocess = onAudio;
        sinkNode = a.createGain(); sinkNode.gain.value = 0;
        sourceNode.connect(procNode); procNode.connect(sinkNode); sinkNode.connect(a.destination);
        S.noise = 0.006; S.sampleRate = a.sampleRate || 16000;
        resetCapture();
      }

      async function enableVoice(interactive = true) {
        if (S.enabled) return;
        try {
          await startMic();
          S.enabled = true; S.awake = false;
          try { localStorage.setItem(KEYS.enabled, '1'); } catch { /* ignore */ }
          updateHeard('在听啦～喊一声「大肥鱼」，有事直接吩咐我就行。');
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
        if (sourceNode) { try { sourceNode.disconnect(); } catch { /* ignore */ } sourceNode = null; }
        if (sinkNode) { try { sinkNode.disconnect(); } catch { /* ignore */ } sinkNode = null; }
        if (mediaStream) { try { mediaStream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } mediaStream = null; }
        if (ac) { try { ac.close(); } catch { /* ignore */ } ac = null; }
        if (S.audio) { try { S.audio.onended = null; S.audio.pause(); } catch { /* ignore */ } S.audio = null; }
        S.speakSeq++; S.speaking = false; S.recognizing = false;
        S.lip.playing = false; S.talk = 0; setLiveBubble('');
      }
      function disableVoice() {
        const wasEnabled = S.enabled;
        S.enabled = false; S.awake = false;
        if (S.jobId) { const id = S.jobId; S.jobId = null; postJSON(API + '/cancel', { jobId: id }).catch(() => {}); }
        stopMic();
        try { localStorage.setItem(KEYS.enabled, '0'); } catch { /* ignore */ }
        if (wasEnabled) updateHeard('语音已关闭，点「开启语音唤醒」随时再开。');
        setPhase('off');
      }

      // ================= 事件绑定 =================
      el.orb.addEventListener('click', () => { S.panelOpen = !S.panelOpen; el.panel.classList.toggle('open', S.panelOpen); if (S.panelOpen) { ensureLipEngine(); } });
      el.minBtn.addEventListener('click', () => { S.panelOpen = false; el.panel.classList.remove('open'); });
      el.toggleBtn.addEventListener('click', async () => { if (!S.enabled) { ensureLipEngine(); } if (S.enabled) { disableVoice(); } else { el.toggleBtn.disabled = true; try { await enableVoice(true); } finally { el.toggleBtn.disabled = false; } } });
      el.typeForm.addEventListener('submit', (ev) => { ev.preventDefault(); const v = (el.typeInput.value || '').trim(); if (!v) return; el.typeInput.value = ''; updateHeard('输入：' + v); ensureLipEngine(); routeUtterance(v, { typed: true }).catch((e) => addLog('system', shortErr(e))); });
      el.voiceSel.addEventListener('change', () => { S.voice = el.voiceSel.value || TTS_FALLBACK; try { localStorage.setItem(KEYS.voice, S.voice); } catch { /* ignore */ } });
      el.sensRange.addEventListener('input', () => { const v = parseFloat(el.sensRange.value); if (Number.isFinite(v)) { S.sens = v; try { localStorage.setItem(KEYS.sens, String(v)); } catch { /* ignore */ } } });
      if (el.stopBtn) el.stopBtn.addEventListener('click', () => { if (stopSpeaking()) showHint('已打断播报；后台任务不受影响，完成后结果仍会留在记录里。', false, 2600); });
      if (el.volRange) el.volRange.addEventListener('input', () => { const v = parseFloat(el.volRange.value); if (Number.isFinite(v)) { S.volume = Math.min(1, Math.max(0, v)); if (el.volVal) el.volVal.textContent = Math.round(S.volume * 100) + '%'; try { localStorage.setItem(KEYS.volume, String(S.volume)); } catch { /* ignore */ } } });
      const onKeyDown = (ev) => { if (ev.key === 'Escape' && S.speaking) { if (stopSpeaking()) showHint('已打断播报；后台任务不受影响。', false, 2200); } };
      document.addEventListener('keydown', onKeyDown, true);

      (async () => {
        try {
          const data = await getJSON(PET + '/voice/voices');
          if (data && data.ok && Array.isArray(data.providers)) {
            const frag = document.createDocumentFragment(); let matched = false;
            for (const p of data.providers) for (const v of (p.voices || [])) {
              const o = document.createElement('option'); o.value = v.id; o.textContent = p.name + ' · ' + v.name + (v.tag ? '（' + v.tag + '）' : '');
              if (v.id === S.voice) matched = true; frag.appendChild(o);
            }
            if (frag.childNodes.length) { el.voiceSel.textContent = ''; el.voiceSel.appendChild(frag); }
            if (matched) el.voiceSel.value = S.voice; else { S.voice = el.voiceSel.value || TTS_FALLBACK; }
          }
        } catch { /* keep fallback option */ }
      })();

      S.raf = requestAnimationFrame(renderLoop);

      let wasEnabled = false; try { wasEnabled = localStorage.getItem(KEYS.enabled) === '1'; } catch { /* ignore */ }
      let autoTimer = null;
      if (wasEnabled) autoTimer = setTimeout(() => { if (!S.disposed && !S.enabled) enableVoice(false); }, 700);

      const teardown = () => {
        if (S.disposed) return;
        S.disposed = true;
        try { cancelAnimationFrame(S.raf); } catch { /* ignore */ }
        if (autoTimer) clearTimeout(autoTimer);
        if (S.hintTimer) clearTimeout(S.hintTimer);
        try { document.removeEventListener('keydown', onKeyDown, true); } catch { /* ignore */ }
        if (S.petLockId) { const lk = S.petLockId; S.petLockId = null; try { fetch(`${PET}/lock/release?pet=${encodeURIComponent(PET_ID)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lockId: lk }), keepalive: true }); } catch { /* ignore */ } }
        if (S.jobId) { try { const id = S.jobId; fetch(API + '/cancel', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jobId: id }), keepalive: true }); } catch { /* ignore */ } }
        S.enabled = false; S.jobId = null;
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
