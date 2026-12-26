# LLM对战 AI —— 无名杀扩展

让其他电脑上的无名杀客户端也具备“用真正的大模型做决策的 AI 玩家”能力。

## 安装（推荐：导入 zip）

1. 把 `LLM_AI_extension.zip` 复制到目标电脑。
2. 打开无名杀 → 主菜单 **扩展** → **获取扩展** → **导入扩展** → 选择该 zip → 点 **确定**。
3. 导入成功后游戏会自动重启；扩展名为 **LLM对战 AI**，导入后默认启用。
4. 打开 **选项 → LLM对战**（或 **扩展 → LLM对战 AI → 打开 LLM 对战设置**）：
   - 填 **API 地址（Base URL）**、**API Key**；
   - 点 **获取模型** 从 `GET {BaseURL}/models` 拉取模型列表（失败也可以手动填写）；
   - 点 **测试连接**，成功后 **保存**，并勾选 **启用 LLM AI**。
5. 开始一局单机游戏。非玩家座位的 AI 会向大模型请求每一步决策；不需要 Node，也不需要改任何游戏文件。

## 手动安装

把 `extension.js`、`info.json` 放到：

```
<你的无名杀目录>/extension/llm_ai/extension.js
<你的无名杀目录>/extension/llm_ai/info.json
```

然后在游戏的扩展列表里启用 **LLM对战 AI** 并重启。浏览器的其它客户端也可以用地址：

```
http://<你的地址>/?importExtensionName=llm_ai
```

打开（需要客户端允许自动导入）。如果不行，请用上面的 zip 导入。

## 说明

- 本扩展是一个单文件 ESM 扩展，使用无名杀扩展接口 `import { lib, game, get, ui, _status } from "noname"` 与 `export const type = "extension"`。适配当前 1.11.x（在 1.11.7 / 构建提交 2d4c19c 上实测通过）；旧版本客户端如果某个决策事件结构不同会跳过该事件并在控制台告警，其余事件仍可使用。
- 不需要服务器（除非你要用代理解决 CORS 或需要给网页版提供文件接口；客户端本体可以自己加载游戏）。如果用浏览器在线版，仍需一个能提供游戏文件的服务；LLM 接口建议把设置里的“通过本机 llm-server.mjs 代理转发”关闭，除非你也运行了 `llm-server.mjs`。
- **首次安装默认使用直连（不勾选代理）**，不需要 Node。如果你需要绕过浏览器 CORS，或目标客户端有网络限制，可勾选 **“通过本机 llm-server.mjs 代理转发”** 并把 `llm-server.mjs` 也复制过去运行（它只负责中转，不包含游戏数据；需要安装 Node.js）。
- 设置里新增 **“显示 AI 思考内容”** 开关（默认关闭）：开启后窗口顶部浮层显示最近 2 条 AI 思考——模型返回的 `reasoning_content` / `reasoning` / `<think>` 内容及决策理由；面板不拦截点击。模型不返回思考内容时只显示决策理由。
- 系统提示词已加入决策清单：判断准备/判定/摸牌/出牌/弃牌/结束阶段、自身身份/手牌/技能时机、场上角色技能与可能的队友/敌人、最近出牌与技能发动记录，以及【五谷丰登】等群体牌的己方/敌方综合收益。默认附带最近 20 条公开日志（可在设置里改，最大 60）。
- 如果浮层显示 **“API 返回内容为空”**：多半是思考模型把 `max_tokens` 用完了（只返回 `reasoning_content`，没有最终 JSON）。请把设置里的“最大输出 tokens”调到 2048~4096，或换非思考模型。新版在 `finish_reason=length` 时会自动加倍一次 `max_tokens`（至少 2048，最多 8192）重试，并会尝试从 `reasoning_content` / `<think>` 中提取决策 JSON。
- 联机模式不会启用 LLM 接管；`chooseToMove` / `chooseToCompare` / `chooseNumbers` / `chooseToGuanxing` 以及带自定义 `processAI` 的事件仍走内置 AI。
- 如果目标客户端已经打过本项目前期的 `entry.js` 内核补丁，本扩展会自动检测并跳过重复安装，不会重复发请求。
- 排错：F12 打开控制台，应出现 `[LLM-AI] 已安装，接管 ... 个事件`；可以查看 `window.nonameLLM.getInfo()`、`window.nonameLLM.stats`、`window.nonameLLM.history`。
- GPL-3.0：本扩展基于 GPL-3.0 的《无名杀》(https://github.com/libnoname/noname) 修改而来，按 GPL-3.0 发布。
