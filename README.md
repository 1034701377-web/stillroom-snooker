<p align="center"><img src="./public/mark.svg" width="64" alt=""></p>

<h1 align="center">Stillroom · Snooker</h1>
<p align="center">A first-person 3D snooker simulator for the web · <a href="https://stillroom-snooker.llk15091092127.workers.dev/"><strong>Play now</strong></a></p>

一间静谧的深夜私人球房，一张 12 英尺赛级斯诺克球台。采用电影级 ACES 色调映射与定制球房 HDRI 反射、真实第一人称 3D 走台与俯身瞄准操控、克鲁斯堡全英文转播界面，打开网页即可与自适应本地 AI、同机双人/人格分裂、大模型对手或远程好友开局。

## 选一张球桌

| 首页入口 | 玩法 |
| --- | --- |
| **Single Play** | 选择 `Easy`、`Matched` 或 `Challenge` 自适应 AI（支持侧塞走位与多库解球），支持单局至 35 局 18 胜与可选单杆/整局限时赛（含 10 分钟 Shoot-Out）。 |
| **Duo Play** | 同机双人或“人格分裂”模式：可自定义双方席位名、开启重打开关、选择 1～35 局赛制与限时赛。 |
| **Practice** | `Standard Frame`（完整开局、正式规则与一键 `Retry Shot`）或 `Free Table`（右侧三维摆球架自由布球、预设球形与 `Retry Shot`）。 |
| **Private Room** | 复制一次性链接邀请好友远程入座，支持多局赛制、实时瞄准预览与断线重连。详见 [联机说明](docs/multiplayer.md)。 |

## 第一人称 3D 操控

- **站立看台（默认 / `S`）**：鼠标左键拖动 360° 自由环视球台，`A`/`D` 或左右方向键绕母球走位（按住 `Shift` 微调），滚轮缩放，`R` 复位视角，`T` 切换正俯视。
- **俯身瞄准（`W` 俯身，`X` 低位贴杆，`S` 站起）**：
  - 鼠标左键水平拖动或 `A`/`D`/方向键精细瞄准；右键拖动可小幅偏头观察薄厚角度。
  - **滚轮**调力度（台面三维力度条实时显示），按 `Space` 或拉杆松手出杆。
  - **`Alt + 鼠标拖动`** 直接在母球上调高低杆与左右侧塞（实时移动球杆击点并显示击点准星），**`C`** 键清塞回中。
  - **`Alt + 滚轮`** 调整抬杆角度，球杆自动避让后方障碍球与库边。
- **D 区摆球**：白球在手时直接在 D 区点击或拖动落点。
- **触屏设备（iOS / iPadOS / Android）**：自动切换为暗绒转播触控栏，支持 `Stand / Aim / Top` 视角切换、双指环视缩放、击点盘与拉条出杆。

## 架构与特性

- **渲染与材质（[src/render/](src/render/)）**：ACES Filmic 色调映射 + 定制球房 HDRI `PMREMGenerator` 环境反射、Strachan 赛级毛呢法线/粗糙度与自然粉笔线、清漆胡桃木库边、荔枝纹黑皮袋口、支持真实三维四元数自转的酚醛树脂球体（可选母球 Pro-Cup 红点）与柔和接触阴影。静止时按需渲染，零空转开销。
- **物理引擎（[src/physics/](src/physics/)）**：240Hz 连续碰撞时刻（TOI）求解，校准赛级库边恢复系数（0.78–0.86）与加塞碰库耦合、球体三维四元数旋转记录与回放插值。
- **规则与裁判（[src/rules/](src/rules/)）**：完整 WPBSA 2024–25 规则——红彩交替、彩球指定、粉球复位、自由球判定、贴球与推击、跳球、连击、三失判负警告、`No Miss`、单人犯规 `Appeal` 独立 Worker 复核、超分非模态认输与平局争黑。
- **AI 与大模型接口（[src/ai/](src/ai/)、[src/agent/](src/agent/)）**：本地 Worker 自适应选杆（支持加塞走位与多库解球）；设置面板内置离线模拟 LLM 对手与 OpenAI 兼容接口（密钥仅存浏览器内存，支持自定义击球参数与侧边对话抽屉），详见 [模型接入说明](docs/players.md)。
- **双真人联机（[server/](server/)、[src/net/](src/net/)）**：Cloudflare Workers + 可休眠 SQLite Durable Objects，支持多局赛制、实时瞄准同步与断线恢复。

## 本地运行

需要 Node.js 22.12+ 与 npm：

```sh
npm ci
npm run dev       # 本地开发
npm run check     # 全部 75 项单元测试 + TypeScript + 生产构建
npm run room      # 本地 Cloudflare Workers + Durable Objects 联机运行
npm run smoke     # Playwright 端到端冒烟测试
```

## 来源与许可

规则、对手、练习、同机玩法与克鲁斯堡全英文转播 UI 体系延续自我的 [PCOL Snooker Enhancements](https://github.com/1034701377-web/pcol-snooker-enhancements)。使用 Three.js 与自托管 `@fontsource/saira-extra-condensed`，详见 [第三方声明](public/licenses.txt)。
