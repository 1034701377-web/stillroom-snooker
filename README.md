<p align="center"><img src="./public/mark.svg" width="64" alt=""></p>

<h1 align="center">Stillroom · Snooker</h1>
<p align="center">A 3D snooker room for the web · <a href="https://stillroom-snooker.llk15091092127.workers.dev/"><strong>Play now</strong></a></p>

一间深夜球房，一张12英尺的球台。打开网页就能和电脑打一局、在同一台设备上轮流出杆，或邀请朋友远程入座。想再试一次刚才那杆，练习模式会把球位、瞄准方向、力度和旋转一起还原。

## 选一张球桌

| 首页入口 | 玩法 |
| --- | --- |
| **Single Play** | 选Easy、Matched或Challenge。对手在浏览器里试打多条路线，考虑走位、防守和下一杆。 |
| **Duo Play** | 两人共用一套控制，也可以自己扮演双方。与单人模式一样，开局前可选单局或三局两胜，一直到35局18胜。 |
| **Practice** | Standard Frame按正式球局计分。Free Table可排球、清台、练直线中袋或自己摆球。两种都支持Retry Shot。 |
| **Private Room** | 复制一次性链接邀请一位朋友，使用各自的设备和视角打一局。详见[联机说明](docs/multiplayer.md)。 |

## 第一杆

- 点球或台面瞄准，拖动调整方向。A、D或左右方向键微调，按住Shift再调会更细。白球在手时可将它拖到D区内，也可以按P再点落点。
- 拖动力度条，点 **Strike** 或按空格出杆。3D视角也可以直接按住球杆往后拉，松手出杆。上下方向键调力度，按住Shift可细调0.1个百分点。点白球控件，向上选高杆，向下选低杆，左右选侧塞。Elevation调整抬杆角度，球杆会自动避开后方的球和库边。
- 按 **V** 或点视角图标切换视角。**W** 瞄准，**X** 俯身，**S** 站起，**T** 正俯视。鼠标右键拖动或两指移动可观察球台，滚轮或双指捏合可缩放。**G** 切换辅助线，**M** 切换声音。
- 练习时按 **R** 重打。在自由球台点 **Edit**，拖动已有球，或先选球再点台面。选中目标球后可移除它。**Layouts** 可切换球形。
- 有犯规时，**Play On** 接手当前局面，**Play Again** 让对方从现球位再打，**Replace** 复位后让对方重打。单人模式里可以用 **Appeal** 从出杆前的状态重新演算。

界面采用英文斯诺克术语。支持鼠标、触控和键盘。推荐使用支持WebGL2的现代浏览器，无法创建3D上下文时保留平面俯视玩法。手机横屏能留出更多瞄准空间。

## 游戏如何运行

- [球台与器材](src/render/)用程序生成球房、实木球桌、台呢、球杆和球。球面按观察角度计算灯带、相邻球的映像和遮光。静止时按需绘制，避免重复刷新。撞击和落袋声由[Web Audio](src/audio/foley.ts)合成。
- [物理](src/physics/)用米和秒描述位置与速度。240Hz步进内按接触时刻处理碰撞，模拟滑动、滚动、旋转、库边和袋口。出杆响应参考了自己的练习记录。辅助线显示初始方向，抬杆加塞后的弧线和袋角弹跳仍要靠判断。
- [裁判](src/rules/)负责红彩交替、彩球复位、自由球、贴球、跳球、连击、连续空杆警告、超分与平分争黑。包含原增强脚本的提前结局约定。部分受阻解球、D区自由球和临界跳球需人工判断。
- [选杆](src/ai/)在独立Worker试算，和玩家共用物理与判罚。**Record shots** 开启时，在当前浏览器保存单人对局的汇总统计，供难度调整使用。
- [赛制](src/game/match.ts)管理局分和轮换开球，并预留单杆及整局计时接口。[模型球员](docs/players.md)可接收可选球路、试打结果和一句对话。默认使用本地对手，不需要API密钥。
- [好友房](server/)按座位和操作序号同步。击球端计算终态，适合朋友对局。当前版本未提供服务端完整复算、排位或公开匹配。

## 本地运行

使用Node.js 22.12以上版本和npm。

```sh
npm ci
npm run dev       # 本地单人、同机与练习
npm run check     # 单元测试、类型检查、生产构建
npm run room      # 构建后启动本地Cloudflare运行时，包含双人房间
```

在第二个终端运行 `npm run smoke`，用本机Chrome测试默认的 `http://127.0.0.1:8787`。也可以用 `npm run smoke -- <URL>` 指定自己的部署。浏览器测试会创建一张临时好友桌并在结束时离开。

部署到自己的Cloudflare账号时，先在 [wrangler.jsonc](wrangler.jsonc) 里选择独立的Worker名称，配置Wrangler凭据，再运行 `npm run deploy`。构建只发布静态资源、房间服务和SQLite Durable Object。凭据只供部署工具使用。

## 来源

规则、对手、练习和同机玩法延续自我的 [PCOL Snooker Enhancements](https://github.com/1034701377-web/pcol-snooker-enhancements)。感谢 [heyzxz的PCOL](https://github.com/heyzxz/all-about-pcol) 带来的启发。Stillroom的场景、球具、声音和模拟器独立实现，运行时不加载PCOL。

使用Three.js、Barlow Semi Condensed和Cormorant Garamond。相关许可见 [第三方声明](public/licenses.txt)。
