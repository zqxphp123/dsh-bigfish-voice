# 大肥鱼语音助手 · 技术细节

## 1. 两半架构

| 半 | 文件 | 职责 |
| --- | --- | --- |
| Host | `src/index.js` → `index.js` | 在 DSH 宿主进程内注册 `/bigfish-voice/*` 同源受认证路由；用 `sessionController` 管理一个专属会话及任务状态机 |
| Client | `src/client.js` + `assets/mascot.svg` + `assets/orb.svg` → `client.js` | 在网页挂载 Shadow DOM 可拖动悬浮头像/面板；麦克风采集、VAD、唤醒、调桌宠识别/合成/气泡、语音会话与本地控宠；鲸鱼女仆角色渲染、口型与面板跟随 |
| 构建 | `scripts/build.mjs` | 注入版本号、角色素材与悬浮头像 SVG，校验 client 注册 id 与 `package.json#name` 一致，输出根目录两个产物 |

`window.__ModuleLoader__.load({ id: 'dsh-bigfish-voice', ... })` 的 id 必须等于包名，重命名包时由构建脚本兜底检查。

## 2. Host Web 路由（均需 DSH 同源认证）

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/bigfish-voice/ping` | `{ok:true,name,version,busy,sessionTitle}` 健康检查 |
| GET | `/bigfish-voice/status` | `{ok,name,version,busy,sessionId,job}` |
| POST | `/bigfish-voice/command` | body `{text}`；空闲返回 `{ok:true,jobId,job}`；已有任务运行返回 409 `{ok:false,code:'busy',message,job}`；空文本/超 4000 字返回 400 |
| GET | `/bigfish-voice/job?id=<jobId>` | 任务快照；缺省取当前任务；不存在 404 |
| POST | `/bigfish-voice/cancel` | body `{jobId?}`：标记 `cancelled`、abort 等待并调用 `sessionController.cancel({sessionId})` |

任务快照字段：`id,text,status('working'|'needs-input'|'done'|'error'|'cancelled'),reply,error,pendingInput,sessionId,createdAt,updatedAt,startedAt,finishedAt,turns`。内存保留最近 40 个任务快照。

### 执行流程

1. 从 `stateDir/session.json` 读会话 ID；没有就 `sessionController.create({cwd})`，并尝试 `rename` 为 `sessionTitle`。`session.json` 持久化保存，重启后继续用同一专属会话。
2. `sessionController.state({sessionId})` 记录当前事件游标 `baseline`。
3. `sessionController.prompt({requestId, sessionId, mode:'queue', content:[{type:'text',text}]}, signal)` 提交指令。旧会话失效（prompt 抛错或长期空闲无事件）最多重建一次并重试。
4. 循环 `sessionController.wait({sessionId, timeoutMs: waitSliceMs, afterSeq: after, maxMessages: 50}, signal)`：
   - `timeout`：任务仍在执行，继续等；更新 `afterSeq`；超过 `maxTaskMs` 自动取消并报错。
   - `input-required`：`pendingInput` 可取 approval/question/other；置 `needs-input`，保留已收到文本并继续等用户确认。
   - `idle`：从 `output.records` 的 `assistant/message` 事件提取 `message.content` 中 `type==='text'` 的块，按 `seq` 去重升序拼接为最终回复（宿主记录为新到旧）。无文本则给出“已执行但没有文字回复”的提示。`cursor<=baseline` 且无新事件时短暂重试，避免误判刚提交尚未开始。
5. 插件卸载 `ctx.effect` 清理时注销路由并中止所有等待；日志在 `stateDir/host.log`，超过 2MB 轮转清空。

### 默认配置

```js
cwd: process.env.BIGFISH_VOICE_CWD || os.homedir()
stateDir: process.env.BIGFISH_VOICE_STATE_DIR || path.join(os.homedir(), '.dsh', 'bigfish-voice')
sessionTitle: '大肥鱼语音助手'
maxTaskMs: 600000        // 10 min
waitSliceMs: 20000
```

`apply(ctx, config)` 以 config 覆盖默认值；`cwd/stateDir` 支持 `~` 展开与路径解析。plugin id 为 `bigfish-voice`，可在 profile 的 `cordis.patch.yml` 覆盖 config。

## 3. Client 状态机与语音管线

阶段：`off → starting → standby ⇄ awake / recognizing → thinking → speaking / needs-input / error / pet`。

- **采集**：`getUserMedia({audio:{echoCancellation,noiseSuppression,autoGainControl}})` → `AudioContext({sampleRate:16000})` → `ScriptProcessorNode(2048)`，每帧约 128ms。若浏览器实际采样率非 16k 则线性重采样。
- **VAD**：帧 RMS；静音帧 EMA 更新底噪（初始 0.006），阈值 `max(0.01, noise*3.2+0.004)/灵敏度`；连续 2 帧超阈值开始（带 3 帧预录），静音 5 帧（约 0.6s）或最长 94 帧结束；有效发声帧 ≥3 才识别。灵敏度 0.6–2.0，存 `bigfishVoice.sens.v1`。
- **识别**：PCM 合成为规范 44 字节 WAV → base64 → `POST /dsh-pet-7340/voice/hear {audio, provider:'dsh'}`。播放语音/识别时丢弃麦克风帧，避免自己唤醒自己。
- **归一与唤醒**：去空白标点、转小写；唤醒词 `大肥鱼/大肥魚/大飞鱼/大肥渔/大肥漁/肥鱼/肥魚` 取最早匹配。唤醒词后的余句若只是语气词或问候则仅应答；否则余句作为指令。待机未命中全部忽略。唤醒窗口 30 秒，任务/播报完成后续期，超时回到待机。
- **本地控宠优先**：命中并处于唤醒状态时 `matchPetIntent(rest)` 先匹配；明确含“桌宠/小女仆/蓝毛小女仆/桌面宠物/宠物/dsh-pet”才处理，不消耗模型。自己的休眠词（睡觉/退下/再见等）和取消词（停/取消/别做了等）先于一般指令判定，不会误送 DSH。
- **普通指令**：`POST /bigfish-voice/command {text}` → 先念确认语（不弹桌宠气泡）→ 每 650ms 轮询 `/bigfish-voice/job?id=`：
  - `needs-input`：首次进入时语音+气泡提醒用户去 DSH 会话确认/回答；用户操作后任务继续。
  - `working`：阶段 `thinking`（已唤醒状态下 `busy`）。
  - `done`：`speak(reply)` 面板记录、桌宠气泡、朗读。`error/cancelled` 有语音提示与系统日志；客户端兜底约 11 分钟。
- **打断与停止**：`stopSpeaking()` 递增 `speakSeq`、置 `speaking=false`、调 `stopAudio` 暂停当前 Audio；即使旧 TTS 请求后到也因序号不符被丢弃。`#stopBtn` 只在说话时可见，`Esc` 同样打断；关闭语音时 `stopMic` 同时取消当前播报且不改变后台任务，任务结果仍保留。
- **音量与音色**：`bigfishVoice.volume.v1`（0–1）、`bigfishVoice.voice.v1`（默认 `edge/zh-CN-XiaoyiNeural`）；`bigfishVoice.enabled.v1` 记住上次开启状态，刷新后延迟 0.7s 尝试自动恢复，若无用户手势被浏览器拦截会提示手动点击。

### 播报文字清理与 TTS

- 朗读前去除 Markdown 标记、代码块、URL 等；过长文本在句末截断到约 460 字并追加提示“详细内容我放在屏幕上了”。气泡限制 150 字，时长 `clamp(2200 + len*220, 5000, 28000)` ms。
- `POST /dsh-pet-7340/voice/speak {text,voice}`：先要求 `content-type` 为 `audio/*`。dsh-pet 合成失败时可能返回 HTTP 200 + JSON `{ok:false}`，因此必须验头；单次 15s 超时；当前音色重试两次，再回退 `edge/zh-CN-XiaoxiaoNeural`、`edge/zh-CN-XiaoyiNeural`；成功 blob 按“音色+文本”缓存最多 24 条。
- 气泡 `POST /dsh-pet-7340/broadcast?pet=main&surface=desktop {text,duration,anim:true}`，desktop 不匹配时退到 web surface。

## 4. 蓝发鲸鱼女仆与可拖动悬浮头像（v0.3）

- **角色素材**：v0.2 的手绘蓝团子已整体替换。v0.3 按照用户提供的三视图参考，取正面 Q 版鲸鱼女仆做透明抠图（去白底与脚底灰影），保留深蓝卷长发、呆毛、白色蕾丝发箍、鲸鳍耳、深蓝长袖女仆裙、蓝钻领结蝴蝶结、白蕾丝围裙上的小鲸鱼、白裙摆、鲸尾与深蓝鞋。`assets/mascot.svg` 内嵌该透明位图（WebP data URI），在其上叠加原创 SVG 表情/氛围特效；`assets/orb.svg` 是同一角色头像的圆形裁切版（WebP data URI）。两者由 `scripts/build.mjs` 内联进 `client.js`，不依赖任何运行时外链。
- **六种状态**：`assets/mascot.svg` 根元素 `data-mood` 控制叠加层显隐，`#stage svg.bf-svg` 与 `#orb .orbArt svg.bf-svg` 同步更新，CSS 以 `[data-mood="..."]` 驱动微动效。**v0.3.1 起角色主体 `.bf-bob` 始终 `transform:none`，不再做整体呼吸浮动、歪头或说话弹跳；所有非说话嘴形闭合静止，只有说话嘴的 `--bf-talk` 在原地缩放**：
  - `idle` 困困待机（星点轻微闪烁，角色与嘴静止）；`sleep` 未开启语音时闭眼小憩（渐显 Zzz，角色与嘴静止）。
  - `listening` 认真听（只有头侧青色声波弧扩散；小嘴闭合微笑、不张嘴、不上下动）。
  - `thinking` 动脑（只有思考泡泡与星星动；小嘴闭合静止）。
  - `speaking` 开口说话（仅大肥鱼自己的 TTS 播放时嘴巴按真实音量原地开合，音符/小爱心飘出；身体不弹跳，嘴不上下位移）。
  - `needs` 等你确认（举起的问号泡泡+星闪）。
  - `error` 委屈出错（滤镜降饱和、眉头八字、蓝色眼泪滑落）。`moodNow()` 在语音未开启时优先用 `sleep`；面板顶部 `#heroTag/#moodText` 显示状态文案（小憩中/待机中/我在听/动脑筋中/说话中 ♪/等你确认/需要帮忙）。
- **口型**：原参考图无嘴，v0.3 在脸部留白处叠加 SVG 小嘴：非说话状态全部是闭合静止的线条嘴（待机猫嘴、小憩/聆听弯弯小嘴、思考波浪嘴、等你确认的认真小弧、出错下撇），没有任何嘴部 keyframe；`speaking` 时外层深色口腔与内层粉色舌头由 `--bf-talk`（0–1）驱动 `scaleY/scaleX`，以 `412px 497px` 为固定锚点原地张嘴。面板 hero 高 180px（睡眠舞台 188px）、角色舞台 196×196px（睡眠视频宽 386px），完整显示角色与状态特效；悬浮头像 72×72px 带白边、状态色环与小圆点徽标，无状态时淡淡呼吸，聆听/说话时扩散光环、思考时旋转光环。`docs/assets/mascot-states.png` 为六状态静态样张（默认口型按 `--bf-talk` 固定值展示）。
- **真实口型**：
  1. 首次播放前 `ensureLipEngine()` 创建 `AudioContext + AnalyserNode(fftSize=512)` 并接到 destination。
  2. 每个 `<audio>` 经 `createMediaElementSource` 接到 analyser；`S.lip.playing` 仅在 `audio.play()` Promise 兑现后才置真，只有 `speaking && lip.playing` 才允许非零 `--bf-talk`。TTS 请求/缓冲期间和用户对着麦克风说话时都不驱动口型。
  3. `getByteTimeDomainData` 计算 RMS → `v=clamp((rms-0.008)*4.6,0,1)`；`v<0.035` 时目标为 0（停顿闭嘴），否则 `0.08+v*0.92`。攻击系数 0.58、释放系数 0.24 平滑；TTS 结束或打断后归零。
  4. 仅当浏览器没有 Analyser 且音频已真正开始播放（`speaking && lip.playing && !lip.analyser`）时，才回退到多正弦音节节拍 `fallbackLip(now)`；有 Analyser 时永远以真实波形为准，停顿即闭嘴。非说话状态 JS 也把 `--bf-talk` 强制为 0。
  5. v0.3 验证：真实 TTS 播放期间采样 48 次，`--bf-talk` 出现 28 个不同量化档位、最高 0.589，`lipAudioState=running`、`lipAnalyser=true`、无页面报错。
- **悬浮头像拖动与位置持久化**：
  - 状态 `S.orbPos = {x,y}`（视口坐标，图标左上角）与 `S.orbDragging`；`localStorage["bigfishVoice.orbPos.v1"]` 存 `{x,y}`。首次默认右下角 `{x: vw-20-72, y: vh-86-72}`；`clampOrbPos()` 把左上角限制在 `[6, vw-72-6]×[6, vh-72-6]`（6px 边距），`window.resize` 后重新夹紧并保存。
  - 拖动在 **window 捕获阶段** 监听 `pointerdown/move/up/cancel`，以 `ev.composedPath().includes(el.orb)` 识别落在 Shadow DOM 悬浮按钮上的事件，并调用 `ev.preventDefault()/stopPropagation()` 与 `el.orb.setPointerCapture(pointerId)`。这样可绕过 DSH 欢迎特效层在 window 阶段吞掉 pointerdown 的问题（v0.3 实测中发现并修复）；鼠标、触屏、手写笔共用 Pointer Events，`touch-action:none` 防止移动端手势滚动。
  - 位移小于 5px 视为手抖不进入拖动；进入拖动后加 `dragging` 类（抓握手势、放大 1.07、阴影加深），移动中实时 `clampOrbPos(origin+delta)` 并写 `wrap.style.left/top`。松手时若发生过拖动才持久化并记录 `orbDragHandledAt`，随后浏览器合成的 `click` 在 350ms 内被吞掉，因此拖动不会误触面板开合；未拖动时原有点击展开/收起逻辑照常工作，`X` 仍可隐藏面板。
  - **面板跟随 `layoutPanel()`**：用 `panel.scrollHeight` 取未受限的自然高度（避免上次限高造成测量回缩），`offsetWidth` 取实际宽度；水平方向先右缘对齐图标再夹在 `[12, vw-12-pw]`；竖直方向 gap=12、margin=12：上方放得下→放上方；否则下方放得下→放下方；上下都放不下→取空间较大一侧 `maxH=max(90, space)` 设 `panel.style.maxHeight` 并 `overflow-y:auto` 内部滚动，`top` 再夹在视口内。`ResizeObserver(panel)` 在内容高度变化（如出现 Stop 按钮、回答变长）且不在拖动中时重排。实测 1280×860：默认图标(1188,702)面板(904,74,356×616)；拖到(338,142)面板自动放下方(54,226,356×616)；拖到(639,392)时下方限高372px内部滚动；右下夹到(1202,782)面板回上方(912,154,356×616)；左上夹到(6,6)面板下方(12,90)；刷新后(6,6)仍恢复；窗口缩到1000×680 后 maxHeight 调为578px 仍全在视口内。
  - `window.__bigfishVoiceDebug()` 新增 `orbPos:{x,y}`、`orbDragging:boolean` 供测试断言；teardown 移除 resize 监听、ResizeObserver、window 指针监听。

## 5. 本地控宠（dsh-pet 0.4.14）

- 目标必须提到 桌宠/小女仆/蓝毛小女仆/桌面宠物/宠物/dshpet/宠宠物等。`matchPetIntent` 先去掉“让/叫/请/帮我/给…”等前缀及尾部语气词，再按 `PET_ANIMS` 别名表匹配。别名来自实测的 `/config` 中 `animations.categories/actions`、`moves.actions`、`clicks`。
- 动作用官方锁避免和自然待机动作打架：`POST /lock?pet=main&surface=desktop {ttl:22000}` → `{lockId}`（失败再试 web surface）→ `POST /anim?pet=main&surface=desktop&lock=<lockId> {name}` → `{playbackId}`。若返回 playbackId 则每 650ms 轮询 `GET /playback/<id>` 到 ended/failed/cancelled 后 `POST /lock/release?pet=main {lockId}`；最长约19.5s 兜底释放。页面 teardown 时用 keepalive fetch 释放自己持有的锁。回确认语时 `speak(...,{record:false,bubble:false})` 不覆盖桌宠气泡。
- 睡觉/起床：`POST /sleep?pet=main {}` / `POST /wake?pet=main {}`，返回后检查 `sleeping` 布尔值。dsh-pet 自己会播放睡觉过渡与循环动画，所以不额外加锁。控宠前若自己还持有锁先释放。
- 错误按 `reason` 中文化（locked、pet-not-displayed、no-sleep-animations、unknown-animation、unknown-pet 等），不会静默失败。dsh-pet 播完某个动作后可能自然切到别的待机动作，即使状态里动作名变了也不代表锁仍在。

## 6. 权限、安全与已知限制

- 所有 `/bigfish-voice/*` 与 `/dsh-pet-*` 请求都用同源 cookie 认证，不向外暴露端口；Host 只接受 JSON 且限制 1MB 请求体。
- 语音会话沿用 DSH 的权限策略；有授权确认时停在 `needs-input`，用户需在 DSH 会话窗口点允许或回答后自动继续。真实使用中打开 QQ 的指令经过用户确认后成功执行。
- ASR/TTS 是云端服务，依赖 dsh-pet 的语音配置；网络异常或限流时语音可能失败，但面板/气泡仍应给出文字结果。Edge TTS 偶发返回 200+JSON，已按 content-type 处理。
- 需保持 DSH Web 页面打开；浏览器后台标签页可能降频，影响连续监听。首次在全新浏览器打开 DSH 会有引导动画/须知遮罩，按页面提示操作即可。
- 长回答 TTS 会截断朗读，完整文本在面板/桌宠气泡中查看。

## 7. 测试与排错

- `node --check index.js client.js`；`node scripts/build.mjs --check`。
- `tests/ui-mascot.cjs`（可选环境变量 `DSH_COOKIE` 指向 DSH 浏览器 cookie jar，`PLAYWRIGHT_PATH`、`CHROME_PATH`、`FAKE_AUDIO`）验证：初始小憩 → 开启待机 → 打字唤醒说话时口型 JSON 值逐帧变化 → 回到已唤醒待机；`UI_FLOW_REAL=1` 时再发一条真实小任务验证 `thinking → speaking → standby`。输出在 `tests/shots/`。测试使用独立临时浏览器 profile 与静音假麦克风，不影响真实页面。
- `tests/ui-mouth-static.cjs`（需 `DSH_COOKIE`/`PLAYWRIGHT_PATH`/`CHROME_PATH`/`FAKE_AUDIO`，假麦克风 WAV 前几秒静音、随后放一段真实唤醒语）专门防止口型“抢戏”：检查 `getComputedStyle` 与 `stage.getAnimations({subtree:true})` 以及连续帧的 bounding rect——`sleep` 只允许 Zzz 动、`idle` 只允许星点闪、`listening`（用户说话）只允许声波弧动，这三种以及播报结束后的 `idle`：`.bf-bob` 无动画且矩形完全不变、嘴为静态闭合线稿且 `--bf-talk=0`；`speaking` 时只有音符/爱心动画，主体矩形不变，`bf-talk-shape` 高度随机真实音量变化而顶端位置不动。输出 `tests/shots/v031-*.png`。
- `tests/ui-drag.cjs`（同样需要 `DSH_COOKIE`/`PLAYWRIGHT_PATH`/`CHROME_PATH`）在真实 DSH 页面、独立 profile 中用鼠标真实事件验证：默认锚位→拖到左上→拖到中央（面板自动限高）→拖出右下/左上边界被夹紧→单击仍可收起/展开→刷新位置保留→窗口缩小后约束；并断言无页面 error，截图输出 `tests/shots/drag-*.png`。
- `tests/preview-mascot.cjs` 把内嵌透明角色+SVG特效的 `assets/mascot.svg` 六种表情渲染成 `docs/assets/mascot-states.png` 与单张放大图 `mascot-big.png`。
- 排错先看 `~/.dsh/bigfish-voice/host.log`：应有 `host plugin started; route registered /bigfish-voice`、`new job`、`created session`、`job done` 等；`GET /bigfish-voice/ping` 应返回当前 `version`。
- 页面报 `client-modules: could not load ... loaded without registering` 通常表示构建产物的注册 id 与包名不一致，重新执行 `node scripts/build.mjs` 并刷新页面。
- 面板“识别中”没有文字：先确认 dsh-pet `/voice/hear` 可用（正常约 1s 返回）。气泡不弹但语音在播：检查桌宠 display/surface。浏览器拦截自动播放：在页面上随意点击一次或点浮球后重试。
