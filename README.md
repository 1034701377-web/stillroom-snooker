<p align="center"><img src="./public/mark.svg" width="64" alt=""></p>

<h1 align="center">Stillroom · Snooker</h1>
<p align="center">A private snooker room in your browser · <a href="https://stillroom-snooker.llk15091092127.workers.dev/"><strong>Play online</strong></a></p>

深夜的一间球房，一张 12 英尺斯诺克球台。想先试试手感，可以打开 **Practice → Free Table**，选一个练习球形，俯身瞄准，打完后按 `Backspace` 从同一杆重来。线上站点运行最近一次部署的版本。要体验当前分支，请按下文在本地运行。

## 键鼠操作

| 操作 | 按键 |
| --- | --- |
| 俯身瞄准、站起 | `W` / `S`，也可以用 `↑` / `↓` |
| 绕白球向左、向右走位 | `A` / `D` 或 `←` / `→`。轻点小幅调整，按住逐渐加速，按住 `Shift` 配合 `A` / `D` 或方向键微调 |
| 转头观察 | 站立或俯身时按住鼠标左键或右键拖动。击球方向保持不变，`R` 回正视线 |
| 低位看球 | 站立时按住 `X`，松开回到原高度 |
| 俯视选线 | `T` 切换俯视，点击台面或目标球定方向，再按 `T` 返回。`V` 循环切换视角 |
| 力度 | 一般开杆为 50%。俯身后向上滚动减力，向下滚动加力，范围 0% 到 100%。最低档仍会轻推白球。滚轮按实际增量调整，`Shift` 微调方向时，滚轮仍用原步长 |
| 杆法 | `Alt` 加拖动调整击点，`C` 回中心。`Alt` 加滚轮调抬杆角度，后方的球和库边限制最低角度 |
| 出杆 | 俯身后按 `Space`。画面出现 Skip 后再按一次可快进到停球 |
| 白球在手 | 在 D 区点击落点，或按 `W` 接受当前位置并俯身。`P` 重新摆放，`Esc` 取消预览 |
| 自由摆球 | 编辑时选中球，按方向键沿画面方向移动 1 毫米，按住 `Shift` 每次移动 0.25 毫米，可摆到袋口刚好能停住的位置。按 `W` 直接俯身 |
| 球滚动时 | 按 `A` / `D` 或左右方向键沿台走动。左键拖动转头，右键拖动绕台，滚轮缩放。`X` 临时蹲低，`W` 保持低视角，`S` 站起，`T` 俯视，`R` 复位。观察角度不改变已打出的球或下一杆的瞄准 |
| 重打上一杆 | 练习或允许重打的同机对局按 `Backspace` 或 `Shift` + `R`。自由摆球编辑中 `Backspace` 移除选中的球 |
| 辅助 | `G` 开关瞄准线，`M` 开关声音。远于半台的目标不显示黄色切角和出球方向 |

触摸输入使用独立的手势与触控栏。在主菜单打开键盘图标，或从局内菜单选择 **Controls**，可以查看适合当前设备的说明。熟悉操作后，可以在 **Settings** 里关闭 **Keyboard hints**，收起画面下方的键位提示。

**Adaptive resolution** 默认开启。连续转身时若绘制吃力，游戏会暂时降低渲染分辨率。停手和按住 Shift 微调时恢复清晰。希望转身全程维持相同清晰度，可以关闭这项设置。

## 玩法

- **Single Player** 可选 Easy、Matched 或 Challenge。开启 Record Shots 后，电脑对手按本机记录的表现调整。关闭后暂停学习。
- **Two Players** 适合同机轮流打，或一个人扮演两个不同选手。可自定席位名及重打规则。
- **Practice** 提供单人计分的 Standard Frame 和自由摆球的 Free Table。可以改球形、确认本次摆位并重打上一杆。
- **Private Room** 通过邀请链接远程对局，支持瞄准预览和断线重连。详见[联机说明](docs/multiplayer.md)。

可配置赛制的模式支持单局到 35 局 18 胜。单机比赛可选 15、30、60 秒出杆时钟或 10 分钟限时局。

### 三杆练习

在 **Practice → Free Table → Layouts** 选球形，按 `W` 俯身，`Space` 出杆。`Backspace` 恢复上一杆的球位和瞄准，按 `W` 再打。移动任何一颗球后，预设瞄准和力度即清除。

- **Half-ball cut** 以半球厚度切红球入角袋。保持瞄准不变，对比中杆、高杆和低杆的白球走线。
- **Pocket weight** 在 32% 力度下，红球碰到中袋两侧后落袋。重打时把力度加到 38%，看同一条线怎样弹出。
- **Double to middle** 用长库把红球翻进对侧中袋。试试把力度从 50% 提到 56%，观察反弹角的变化。

## 单文件离线版

在装好依赖的仓库中运行 `npm run offline`，把生成的 `output/offline/Stillroom.html` 复制到电脑上，用浏览器直接打开即可。字体、3D 场景、音效、本地对手、判罚复核都在文件内。同机双人和练习可用。远程双人房请用网站，外部大模型需要另行配置可访问的服务。

运行 `npm run smoke:offline` 会重新生成单文件，再用断网模式的 Chrome 从磁盘打开并测试。

## 开发与测试

使用 Node.js 22.12 或更新版本及 npm。在仓库根目录运行

```sh
npm ci
npm run dev
```

`npm run dev` 启动 Vite，适合调试单机游戏。完整验证和本地双人房用以下命令

```sh
npm run check
npm run room
```

`check` 依次运行单元测试、客户端和服务端 TypeScript 检查以及生产构建。`room` 构建页面并启动本地 Wrangler。保持它运行，在另一个终端执行 `npm run smoke`，用已安装的 Chrome 和隔离的浏览器配置检查 `http://127.0.0.1:8787`。端到端测试会创建并关闭一个本地房间，用本地模拟响应验证模型接口。

## 实现

从滚轮到碰撞、判罚和回放，见[一杆球怎样跑完](docs/architecture.md)。`npm run check:game` 可独立检查物理、规则和比赛代码。

- [3D 球房](src/render/) 以米为单位构建球台、袋口和球具。灯罩、台呢明暗、球面反射与接触阴影共同决定低视角下的球边。静止时按需绘制。连续慢帧时降低运动中的渲染分辨率，停稳和精调时恢复细节。WebGL 2 不可用时切换到平面球台。
- [击球与回放](src/physics/) 按 240 Hz 积分并计算步内碰撞时间。击点、抬杆、侧旋、碰库和球体转动进入模拟。瞄准辅助与实际击球共用首段运动计算。
- [裁判](src/rules/) 处理红彩交替、彩球复位、自由球、贴球、犯规、重摆、连续失误与争黑。争议球可用 Appeal 复核。规则和碰撞均为游戏模拟。
- [本地对手](src/ai/) 在 Worker 中试算进攻、防守、薄碰回开球区、多库解球和击球误差。另有[大模型接口](docs/players.md)，可使用离线示例或配置兼容接口。
- [联机](server/) 使用 Cloudflare Workers 与 Durable Objects 维护房间，浏览器在本地完成三维绘制。[客户端](src/net/) 处理入座、消息和重连。

## 来源与许可

规则、练习工具和对手延续自我的 [PCOL Snooker Enhancements](https://github.com/1034701377-web/pcol-snooker-enhancements)。球房、球具和画面着色由本项目生成。使用 Three.js 和自托管的 Saira Extra Condensed 字体，详见[第三方声明](public/licenses.txt)。
