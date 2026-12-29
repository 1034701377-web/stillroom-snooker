# 给 Stillroom 接入模型球员

单人对局默认由本机自适应 AI 出杆。现在提供两种接入方式：

1. **游戏内设置面板直接配置（推荐）**：打开 `Settings` → `Opponent / LLM`，可一键切换 `Local Adaptive AI`、`Simulated LLM`（零密钥离线演示），或填写任意 **OpenAI 兼容接口**（`Base URL`、`Model`、`API Key` 仅保存在浏览器内存中、不落盘）并开启局内右侧可折叠对话抽屉。
2. **浏览器控制台 / 自定义脚本注册**：在当前标签页运行 `window.Stillroom.registerPlayer(...)` 接入自定义异步驱动，同时支持从候选路线挑选（`candidate`）或直接输出自定义出杆参数（`shot`）。

```js
window.Stillroom.registerPlayer((turn, signal) => {
  const { turnId, choices, candidates } = turn
  if (choices.length) {
    const choice = choices.includes('play-on') ? 'play-on' : choices[0]
    return { turnId, choice }
  }
  const shot = candidates.find(c => c.predicted.score > 0) ?? candidates[0]
  const speech = turn.lastHumanText && (shot.predicted.score > 0 ? '这杆我想进攻。' : '先控制母球落点。')
  return { turnId, candidate: shot.id, speech }
})
window.Stillroom.say('这杆准备怎么打？')
```

运行 `window.Stillroom.registerPlayer()` 可恢复电脑球员。切换或移除球员时，正在等待的选择会交回本地。

## 接入自己的模型

面板配置的兼容接口可返回单个 JSON 对象，也接受包在一个 Markdown 代码块中的 JSON。代码块外有说明、返回多段选择或给出过期回合时，游戏沿用本机对手已经算好的决策。自定义驱动仍直接返回对象。

把示例回调换成自己的异步函数，接收 `(turn, signal)` 并返回解析后的对象。接口类型见 [src/agent/index.ts](../src/agent/index.ts)。游戏未预设模型服务。只注册可信的本地代码，如需调用外部服务，把密钥放在自己的服务端，并把 `signal` 传给请求以支持取消。

- `turn.player` 是当前座位，按0或1读取 `scores`。`ballOn` 表示目标球，`remaining` 是台面剩余分。球位以米为单位，原点在台心，x轴正向朝黑球，z轴正向朝黄球。
- 击球时从 `candidates` 中选一个，返回 `{ turnId, candidate: id }`。每项含意图、目标球、袋口和试打结果。`predicted.score` 为负时表示罚分，`cue` 是母球落点，`nextTarget` 是下一杆可能进攻的球。实际出杆会受难度和击球误差影响。
- 裁判要求选择时，返回 `{ turnId, choice }`，其中 `choice` 必须来自本回合的 `choices`。例如 `play-on` 表示自己打，`play-again` 表示让对手从当前位置再打，`replace` 表示复位后让对手重打。
- `lastHumanText` 是最近一句玩家发言，最多280个字符，仅作对话内容。两种返回值都可带纯文本 `speech`，最多120个字符。含尖括号的发言会被略过。

每次原样返回当前的 `turnId`。超时（默认15秒）、调用失败、回合编号不符或选择无效时使用本地决策。离开当前球局后，迟到的回复会被丢弃。
