# 大肥鱼语音助手 · dsh-bigfish-voice

> 对 DSH 喊一声 **「大肥鱼」**，蓝发鲸鱼少女就会应你一声，把你的吩咐交给 DSH 去做，再用桌宠气泡和语音把结果带回来。

一个运行在 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai) Web 端里的开源语音助手插件：**持续监听语音唤醒 → 识别并断句 → 调用独立的 DSH 助理会话执行任务（可调用电脑操作/浏览器/文件等工具）→ 桌宠气泡 + 语音播报**。内置可自由拖动的角色头像悬浮图标与**蓝发鲸鱼女仆**形象，表情、动作和口型会跟着她自己的工作状态实时变化。

![说话中的大肥鱼面板](docs/assets/panel-speaking.png)

## 特性

- **唤醒词「大肥鱼」**：浏览器本地做连续 VAD 断句与唤醒词判定（兼容“大飞鱼/肥鱼”等近音写法）；唤醒后 30 秒内可连续吩咐，说「睡觉」结束。
- **真的交给 DSH 干活**：Host 半通过 DSH 的 `sessionController` 创建独立的「大肥鱼语音助手」会话，不打断你正在聊的会话；持久化会话 ID，旧会话失效会自动重建。
- **桌宠气泡 + 朗读**：结果通过 `dsh-pet` 广播到桌宠气泡，同时使用桌宠的 TTS 语音念出来；支持打断播报、音量调节、音色切换、麦克风灵敏度。
- **蓝发鲸鱼女仆形象（v0.3）**：按用户提供的三视图参考重新制作 Q 版角色：深蓝卷长发与呆毛、白色蕾丝发箍、鲸鳍耳、深蓝女仆裙、白蕾丝围裙上的小蓝鲸与蓝钻蝴蝶结。面板立绘与悬浮头像统一成她的角色头像（v0.6 起头像写死为角色，不再提供鲸鱼图标切换）。六种状态各有表情与氛围特效：
  - `待机 idle`（已唤醒待命）/ `小憩 sleep`（未开启语音，困得打盹）
  - `聆听 listening`（麦克风正在收音，头侧声波弧提示；小嘴闭合不动）
  - `思考 thinking`（DSH 执行任务中，眼神上飘、冒出思考气泡）
  - `说话 speaking`（TTS 播报中，张嘴并冒出音符）
  - `等你确认 needs`（任务需要授权/回答，头顶问号提醒你去点确认）
  - `出错 error`（TTS 或任务出错，委屈掉眼泪）
- **悬浮图标不因点击挪位 · 面板四周自适应停靠（v0.6.2）**：面板保持紧凑的 **356×620**（小视口才整体缩小），内容超出只在面板内部滚动，标题栏与关闭按钮吸顶。默认收起，**点击悬浮图标只开关面板，图标本身停在原位不动**。面板打开后按屏幕空间自动选择放在图标的**上方 / 下方 / 左侧 / 右侧**（优先上方、下方，再左、右；保持 12px 间距与 12px 视口安全边距，不越界）。只有用户按住图标主动拖动时图标才移动，面板实时重新选边并随行；收起后可把角色头像拖到任意位置，再点开时按新位置重新停靠，图标不跳回旧锚点。
- **真实音量驱动的口型（v0.3.1 更克制）**：只有大肥鱼自己的 TTS **真正开始播放**后，才把 `Audio` 通过 WebAudio `AnalyserNode` 取时域 RMS，实时驱动 `--bf-talk` 让嘴巴原地开合；未唤醒、待命、听你说话、思考或等待 TTS 缓冲时角色和嘴都保持静止，不会跟着你的麦克风动。只有浏览器没有 Analyser 且音频已开始播放时，才降级到程序化口型节拍。
- **本地语音控宠（不消耗模型）**：明确说“桌宠/小女仆/宠物”才会走本地直通，秒控 dsh-pet 跳舞、伸懒腰、睡觉、起床等，详见下文。
- **停任务二次确认，防误听误停（v0.7.0）**：任务忙碌时说「停/停下/停止/结束/结束任务/取消任务」不再立刻取消，而是先语音+文字确认（角色切到「等待二次确认」）；**10 秒内明确说「确认结束」（或「确认停止」「是的，确认结束」等）才真正调用取消**。期间说「继续/不要停/算了」保留任务；重复说普通「停」只会再次提醒，不会取消；超时未确认或说了无关内容则停止请求自动作废、后台任务继续，避免把其他话误当成确认。
- **常用指令本地快速直连（v0.7.0）**：整句匹配的固定指令在插件里几毫秒内直接调用对应本机接口，不创建 DSH 会话、不调用大模型：打开白名单应用（QQ、微信、企业微信、钉钉、Chrome、Safari、WPS、百度网盘、网易云音乐、邮件、备忘录、计算器、日历、音乐、照片、预览、QuickTime、终端、系统设置），以及让桌宠向左/右/上/下跑。只有应用在本机已安装才启动；未知指令自动回落到完整 DSH 助手；旧 Host 没有快速接口时也自动回落，不影响使用。
- **自定义音色·本机零样本克隆（v0.4）**：面板「音色与灵敏度 → 🎙 录入我的音色」可录 2–16 秒（建议 3–8 秒自然说话），也可点「📂 导入音频」选择本机 WAV / MP3 / M4A / AAC / OGG / FLAC（推荐清晰单一说话人、2–20 秒）；导入后在浏览器本地重采样成 24kHz 单声道 16-bit WAV。支持命名、试听、删除，最多 12 个；**试听时按钮会变成「■ 结束试听」，再点一下立即停止当前试听**（切换试听别的音色或删除该音色也会自动停掉前一个），不需要等参考样本播完；录音只保存在本机 `~/.dsh/bigfish-voice/voices/` 不上传。播报时用 Apple Silicon MLX 在本机运行 `MOSS-TTS-Nano-100M` 克隆你的音色，**单次推理直接出声**（v0.6.3 起移除耗时的多候选声纹校准，恢复快速播报）；失败自动回退内置语音。需另装 `.venv-audio`（命令见下文），未安装时其他功能正常。
- **面板仅点击弹出（v0.6）**：默认 `panelOpen=false`，初始不渲染打开状态；启用/关闭语音、唤醒、状态变化、HMR 重载都不会自动弹出，仅点击悬浮角色头像切换显示。
- **未唤醒采用 dsh-pet 原生睡觉循环（v0.5.1）**：未开启/休眠时舞台直接播放 `dsh-pet` 的「睡觉-循环」透明动画：蓝发鲸鱼女仆蜷坐闭眼、轻轻呼吸，头顶飘起三枚 Zzz；一旦开启或唤醒立刻暂停视频并切回对应表情与真实口型。动画在构建时内联进插件，离线也能显示。
- **悬浮头像固定为角色头像（v0.6）**：移除了「悬浮头像」切换项和相关旧逻辑，即使浏览器里残留旧版 `avatarStyle=icon` 设置也始终显示蓝发鲸鱼女仆角色头像。
- **关闭按钮吸顶（v0.5）**：面板内部上下滑动时，标题栏和右上角 × 固定在面板顶部最上层不滚走；桌面窗口里也能稳定关闭。
- **语音工作区 + 每次唤醒新会话（v0.5）**：面板里可设定「语音工作区」名字（默认 `大肥鱼`，也可随时改名）；工作区会出现在 DSH 左侧栏。每次重新唤醒后的第一条指令会在该工作区下新建一个普通 DSH 会话，同一唤醒期内继续吩咐沿用同一会话；历史完整保留，可点开回看、继续追问，与普通会话拥有同样的工具与操作记忆。工作区名字/配置保存在 `~/.dsh/bigfish-voice/preferences.json`。
- **零额外 API Key**：识别、合成、气泡复用本机已经配置好的 DSH / dsh-pet 能力；语音指令执行沿用 DSH 当前权限策略。

| 未开启 · 小憩 | 已唤醒 · 待机 |
| --- | --- |
| ![idle](docs/assets/panel-idle.png) | ![awake](docs/assets/panel-awake.png) |

![说话中：真实 TTS 音量驱动的口型](docs/assets/panel-speaking.png)

![六种表情状态](docs/assets/mascot-states.png)

### 点击与四周自适应停靠（v0.6.2）

**单击**悬浮头像只打开/关闭面板，头像坐标完全不变，不再“点一下图标先被挪到某个锚点”。打开后计算四个方向剩余空间，自动停靠在上、下、左或右（保持 12px 间隔与视口边距）；**只有拖动图标时**图标才跟随指针移动，面板按新位置重新选边并保持固定大小。收起后也可自由拖动图标，再点开时仍不移动图标，只在新位置旁选择最合适的一侧。下图分别是拖到左上角后面板自动放到下方、以及拖到屏幕中部后自动放到左侧的实机验收截图。

| 左上角：面板自动放到下方 | 屏幕中部：面板自动放到左侧 |
| --- | --- |
| ![拖到左上角](docs/assets/drag-top-left.png) | ![拖到中央](docs/assets/drag-center.png) |

## 环境要求

- 可运行 `dsh web` 的 DSH（含 `webServer`、`sessionController` 服务；Node ≥ 22.12）。
- 已安装并启用的 `dsh-pet`：本插件复用它的 `voice/hear`（ASR）、`voice/speak`（TTS）和 `broadcast`（气泡）。桌宠需处于可显示状态。
- 浏览器需允许麦克风，DSH Web 页面保持打开。语音识别/合成为云端服务，离线时文字面板仍可用但不会出声或识别。

## 安装

从 GitHub 克隆并在本地构建：

```bash
git clone https://github.com/zqxphp123/dsh-bigfish-voice.git
cd dsh-bigfish-voice
node scripts/build.mjs        # 生成根目录 index.js / client.js（已随仓库提供，改源码后需重新构建）
```

在 DSH 的 Web profile 中登记这个 bundle。以默认 profile `~/.dsh/profiles/web` 为例：

```bash
PROFILE="$HOME/.dsh/profiles/web"
ln -sfn "$PWD" "$PROFILE/node_modules/dsh-bigfish-voice"
```

在 `$PROFILE/package.json` 的 `dependencies` 加入：

```json
"dsh-bigfish-voice": "link:/你的绝对路径/dsh-bigfish-voice"
```

并把 `"dsh-bigfish-voice"` 加入 `dsh.profile.bundles` 数组，然后重启 `dsh web`。若使用 DSH 插件管理器/market 安装，选择这个包目录即可（`package.json` 与 `cordis.patch.yml` 已按 bundle 约定配置，无运行时 npm 依赖）。

也可以直接用 DSH 的插件管理能力加载本地 bundle；不同 DSH 版本入口略有差异，认准包名 `dsh-bigfish-voice`。

## 使用

1. 打开 DSH Web，右下角会出现蓝发鲸鱼少女的圆形浮球（位于 dsh-pet 上方）；点它展开/收起面板。
2. 点 **开启语音唤醒**，允许麦克风。未开启时她处于「小憩中」，开启后进入「待机中」。
3. 喊 **「大肥鱼」** → 她会应你一声，状态变成已唤醒。
4. 直接吩咐，例如：
   - 「大肥鱼，帮我看看下载目录里最近的文件」
   - 「大肥鱼，打开浏览器搜索今天的天气」
   - 「大肥鱼，让桌宠跳个舞」
5. 大任务会先说“好嘞，我这就去办”，面板进入「动脑筋中」；完成后弹出桌宠气泡、面板显示回复，她进入「说话中」并张嘴朗读，随后回到待机。
6. **固定短指令更快了**：例如「大肥鱼，打开QQ」「把微信打开」「大肥鱼，桌宠往右跑」「让桌宠往左跑」，会直接在本机快速执行（面板日志会标注“快速直连（未经过大模型）”）。应用打开是直接按白名单启动已安装的本机应用，不走完整规划，所以不需要再等思考。不在这类固定指令里的请求仍然交给大肥鱼完整助手处理。
7. **结束正在执行的任务要二次确认**：任务进行中说「停 / 停下 / 停止 / 结束 / 结束任务 / 取消任务」（可带唤醒词）后，她会先问「确定要结束当前任务吗？如果确定，请说『确认结束』；不想结束就说『继续』」，此时任务仍在运行。请在 **10 秒内**明确说「确认结束」（或「确认停止」「是的，确认结束」等）；说「继续 / 不要停 / 别结束 / 算了」就不结束；重复说普通「停」或「结束」仍只算提醒，不会取消；没确认或超时则停止请求自动失效，任务继续运行。
8. 说「睡觉/退下/再见」结束唤醒。播报中也可点面板 **打断播报** 或按 `Esc`（只停当前声音）；也可以直接在面板底部输入同样的文字测试，不依赖麦克风。

面板「音色与灵敏度」里可调播报音量、播报音色、麦克风灵敏度，也可用麦克风录入或从音频文件导入本机克隆音色；可用录音列表里可试听/删除。音量等偏好保存在浏览器本地。面板下方「语音工作区」修改每次唤醒新会话所在的工作区名（默认「大肥鱼」）。

## 用语音控制桌面上的 dsh-pet

对她说的话里必须带 **「桌宠 / 小女仆 / 蓝毛小女仆 / 宠物」**，且是短指令，本插件会在本地直接调 dsh-pet 接口，不调用大模型：

| 说法示例 | 效果 |
| --- | --- |
| 大肥鱼，让桌宠跳个舞 | 给桌宠加锁并点播舞蹈动作（轻快摇摆舞 / 优雅女仆舞 / 可爱宅舞之一），播放完自动释放锁 |
| 让桌宠伸个懒腰 / 玩魔方 / 变魔术 / 吐泡泡 / 写代码 / 吃零食 | 对应动作：超大伸懒腰、原地专心玩魔方、变鸽子/扑克魔术、吐泡泡、写代码、大口吃零食…… |
| 让桌宠走两步 / 跑一圈 / 转转 | 原地奔跑、漂浮踏步、螃蟹走路 |
| 让桌宠鞠躬 / 挥手 / 打个招呼 | 女仆屈膝礼仪 / 元气挥手 |
| 大肥鱼，桌宠往右跑 / 让桌宠往左跑 / 往右走两步 | **v0.7.0 新增**方向移动：直接调 dsh-pet 加锁 +「开心小跑」+ `position` 水平直线移动（默认步长视口 15%，耗时 0.65–1.8 秒），到边界会提示；也支持上/下（漂浮踏步），到达后自动释放锁 |
| 大肥鱼，让桌宠睡觉 | 调 `/sleep` 并确认 `sleeping:true`，她回“桌宠已经乖乖去睡觉啦”；不会把“大肥鱼”自己休眠 |
| 大肥鱼，让桌宠起床 | 调 `/wake` 并确认 `sleeping:false` |
| 大肥鱼睡觉 | 大肥鱼语音助手自己退出唤醒，不碰桌宠 |

另外内建约 40 组别名：唱歌/哼歌、小提琴、吹笛子、放风筝、骑木马、荡秋千、玩水枪、吹气球、下五子棋、踢毽子、撸猫、抛球、烟花、红包、月饼、汤圆、饺子、粽子、年糕、大闸蟹、刷牙、照镜子、换装、拍桌子、尾巴拍地、摇扇、下蹲、转圈、吓一跳、变花、拆礼物、蓝鲸现世、生气、傲娇、害羞、惊讶、挠痒、开心等；名称对照当前 dsh-pet 的动作清单，未知动作会翻译 dsh-pet 的 `reason` 给出提示。

> 注意：这些动词只在出现“桌宠/小女仆/宠物”时触发。对普通人物“让同事挥手”等会正常交给 DSH 会话理解，不会动桌宠。

### 手动控制桌宠的本机 HTTP 接口（dsh-pet 0.4.14）

本插件内部用的就是这些同源接口，DSH 认证下也可自行调用（端口以实际 `dsh-pet-<pid>` 为准）：

```bash
BASE=http://127.0.0.1:3080/dsh-pet-7340
# 看状态（当前动作、是否睡觉、锁）
curl -s -b cookie.txt "$BASE/state"
# 点播前先加锁，再带 lock 点播，播完释放
LOCK=$(curl -s -b cookie.txt -X POST -H 'Content-Type: application/json' \
  -d '{"ttl":22000}' "$BASE/lock?pet=main&surface=desktop" | jq -r .lockId)
curl -s -b cookie.txt -X POST -H 'Content-Type: application/json' \
  -d '{"name":"轻快摇摆舞"}' "$BASE/anim?pet=main&surface=desktop&lock=$LOCK"
curl -s -b cookie.txt -X POST -H 'Content-Type: application/json' \
  -d "{\"lockId\":\"$LOCK\"}" "$BASE/lock/release?pet=main"
# 睡觉 / 起床
curl -s -b cookie.txt -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/sleep?pet=main"
curl -s -b cookie.txt -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/wake?pet=main"
# 气泡
curl -s -b cookie.txt -X POST -H 'Content-Type: application/json' \
  -d '{"text":"你好呀","duration":5000,"anim":true}' "$BASE/broadcast?pet=main&surface=desktop"
```

也可以直接拖动桌宠、点击它、右键打开 dsh-pet 自带菜单；具体外观/动作配置由 dsh-pet 自己的配置决定。本插件不改写 dsh-pet 的文件，只调用上述接口。动作清单可看 `$BASE/config`。

## 配置

Host 的 `apply(ctx, config)` 支持在 profile 的 `cordis.patch.yml` 里按插件 id `bigfish-voice` 覆盖：

```yaml
- id: bigfish-voice
  config:
    cwd: /path/to/your/workspace   # 语音会话的工作目录，默认用户主目录
    stateDir: ~/.dsh/bigfish-voice # 会话 ID 与 host.log 保存处，默认如此
    sessionTitle: 大肥鱼语音助手
    maxTaskMs: 600000              # 单任务最长 10 分钟，超时自动取消
```

也支持环境变量 `BIGFISH_VOICE_CWD`、`BIGFISH_VOICE_STATE_DIR`。`stateDir` 只在用户目录下写 `session.json` 和 `host.log`，不写插件包。

## 架构与隐私

- **Host（Node，`index.js`）**：注册同源且需 DSH 认证的 `/bigfish-voice/*` 路由。`POST /command` 开始任务；插件用 `sessionController.create/prompt/wait/state/cancel` 驱动专属会话，处理 `working / needs-input / done / error / cancelled`；`GET /job?id=` 供客户端轮询，`POST /cancel` 中止。`GET /ping`、`/status` 健康与状态。卸载时中止所有等待。
- **Client（浏览器，`client.js`）**：挂载在 Shadow DOM 中，悬浮图标可拖动并在本地持久化位置；面板固定大小、仅点击图标展开，打开时与图标刚性同步移动。麦克风 → `AudioContext(16k)` + `ScriptProcessor(2048)` → 自适应能量 VAD 断句 → base64 WAV 调 `dsh-pet /voice/hear` 识别 → 本地唤醒词判定 → 命令走上表 Host 路由，或本地短指令直控桌宠。
- **播报**：清除 Markdown/代码块/URL，过长则句子级截断并提示详情看面板；内置音色调桌宠 `/voice/speak`，本机克隆走 Host `/voice/synthesize` → `src/voice_worker.py`（MLX MOSS 单次推理）；最终音频经 WebAudio 分析驱动口型，同时广播桌宠气泡（最多 150 字）。
- **隐私**：麦克风音频只发给你本机 DSH 同源的桌宠识别接口；TTS/ASR 为桌宠配置的云端服务。没有第三方遥测、没有内置密钥、没有向作者服务器发送数据。真正干活的 DSH 会话继承你的 DSH 权限：涉及授权时会停在「等你确认」，你确认后继续。

更细的状态机、API、排错与设计说明见 [docs/DETAIL.md](docs/DETAIL.md)。

## 开发

```bash
node scripts/build.mjs          # 把 src/client.js + assets/mascot.svg + package.json version 编译成 client.js；src/index.js → index.js
node scripts/build.mjs --check  # 校验产物最新（也会检查注册 id 与 package name 一致）
node tests/preview-mascot.cjs   # 渲染鲸鱼女仆六状态预览（需本机 Playwright + Chromium）
# tests/ui-drag.cjs             # 真实 DSH 页面内验证拖动/边界夹紧/面板跟随/刷新位置记忆（需本机 DSH 登录 cookie）
# tests/ui-v060.cjs             # v0.6.0 历史验收：356×678 固定尺寸、刚性同步拖动、MP3 导入音色与清理
# tests/ui-v061.cjs             # v0.6.1：356×620 紧凑固定尺寸、睡眠/唤醒舞台缩放、拖动同步、音色导入（仅清理本次测试音色）
# tests/ui-v063.cjs             # v0.6.3：点击不挪图标、上/下/左/右自动停靠、边界间隙、无校准控件
# tests/ui-v064.cjs             # v0.6.4：声音试听开始显示「结束试听」，再点停止、播完复位、切换/删除自动停
# tests/voice-cancel.cjs        # v0.6.5：说「停/结束/结束任务」取消当前语音任务、播报中语音打断、启动竞态、取消失败提示
node tests/v070-quick-open.mjs  # v0.7.0 Host 白名单快速启动单测（不真启动应用）
# tests/v070-direct-confirm.cjs # v0.7.0：浏览器端到端（mock Host/LLM/桌宠动作）验证二次确认/继续/超时与快速打开、桌宠左右移动
```

源码在 `src/`，根目录 `index.js`、`client.js` 是构建产物，请勿直接手改。`assets/mascot.svg`（面板立绘+表情特效）与 `assets/orb.svg`（角色悬浮头像）内嵌透明角色素材；`assets/sleeping.webm` 取自 `dsh-pet` 自带的「睡觉-循环」动画，用来保持两处形象一致。构建脚本会把它们内联到产物。测试脚本在 `tests/`，需要真实 DSH 登录与麦克风权限时通过环境变量传入，不在仓库保存任何 token。

## 许可

[MIT](LICENSE) © 2026 zqxphp123
