# 无名杀 · LLM 对战 AI（OpenAI 兼容协议）

把无名杀里“按预设脚本出牌”的 AI 玩家，改成可以调用任意 **OpenAI 兼容 Chat Completions API** 的大模型来做决策：模型根据当前可见战况和游戏给出的合法选项，决定出牌、发动技能、选目标、弃牌、响应、选择按钮以及“是/否”。

> 本项目基于 GPL-3.0 的《无名杀》(https://github.com/libnoname/noname)。本次修改与新增文件同样以 GPL-3.0 发布，二次分发请保留出处。

## 1. 功能一览

- 接管 AI 玩家的这些决策事件：
  - `chooseToUse` / `chooseToRespond`：出牌、发动技能、响应（闪/无懈/桃等）
  - `chooseCard` / `chooseToDiscard` / `chooseToGive`：选牌、弃牌、交牌
  - `chooseTarget`：选目标
  - `chooseCardTarget` / `chooseButtonTarget`：先选牌/按钮再选目标
  - `chooseButton` / `choosePlayerCard` / `discardPlayerCard` / `gainPlayerCard`：按钮/卡牌选择
  - `chooseControl`：技能选项
  - `chooseBool`：是/否问题
- 每一步只发送**当前玩家可见的信息**：自己的手牌/装备/技能、场上角色的体力/手牌数/装备/判定区/已公开身份、最近公开日志，以及本步的合法选项。
- 任何 API 报错、超时、返回非法 JSON、选项越界，都会自动回退到无名杀内置 AI。网络/HTTP 错误不重试；模型输出格式或选择数量不合法时自动重试一次；连续失败 4 次后暂停 LLM 60 秒，之后自动恢复。
- **AI 思考内容显示**：设置里新增“显示 AI 思考内容”开关（默认关闭）。开启后，窗口顶部浮层会显示最近 2 次 AI 请求的思考内容：模型的 `reasoning_content` / `reasoning` 字段、`<think>...</think>` 标签里的思考，以及决策理由；模型不返回思考内容时显示提示或只显示决策理由。完整思考还会保存到 `window.nonameLLM.history[i].reasoning`。
- **更完整的决策提示词**：系统提示词新增“决策前的思考清单”，要求模型结合当前阶段（准备/判定/摸牌/出牌/弃牌/结束）、自身身份/手牌/技能时机、场上其他角色技能、最近公开记录（出牌/技能发动等）与可能的队友/敌人关系做判断，并对【五谷丰登】等群体牌/全场技能计算己方与敌方的综合收益。局面文本同步新增当前阶段、中文化事件链/待结算队列和场上角色技能说明。
- 支持任意 OpenAI 兼容服务：OpenAI、DeepSeek、Moonshot/Kimi、通义、OpenRouter、硅基流动、Ollama、LM Studio、vLLM 等（只要实现 `POST {baseURL}/chat/completions`）。
- **也可作为无名杀扩展安装到其他电脑的客户端**：单文件扩展包 `LLM_AI_extension.zip`，无需修改目标客户端的 `entry.js`；安装见第 9 节。
- 自带 `llm-server.mjs`：零依赖本地服务器，提供网页静态文件、无名杀 Web 版所需的文件读写接口（`/checkFile`、`/readFile`、`/writeFile`、`/getFileList`、`/createDir`、`/removeFile`、`/removeDir`）以及 `/llm-proxy/*` 转发代理，一次解决运行、文件系统读取和浏览器 CORS 三个问题。
- 在游戏内 `选项 → LLM对战 → 打开 LLM 对战设置` 中配置，配置保存在本机，不需要手工改文件。

## 2. 文件清单

> 下表以无名杀目录视角列出本项目的文件。若你是直接拿到“开源资料包”，包内新增源码在 `src/`、扩展在 `extension/`，对应关系见 [SOURCES.md](./SOURCES.md) 或包内 `README.md`；`apply.ps1` 会自动按此表路径复制。`_virtual/`、`character/`、`card/` 属于无名杀运行时，不在资料包内，请从上游获取。

| 文件 | 说明 |
| --- | --- |
| `llm-server.mjs` | 新增：本地服务器（默认 `http://127.0.0.1:8787/`）：静态页面 + 无名杀 Web 文件接口（`/checkFile` 等）+ `/llm-proxy/*` 转发代理 |
| `noname/ai/llm.js` | 新增：LLM 决策、提示词、OpenAI 协议调用、设置面板、事件包装（运行时实际加载） |
| `src/noname/ai/llm.js` | 新增：同上源码副本（供以后重新构建使用） |
| `extension/llm_ai/extension.js` | 新增：**单文件无名杀扩展**（内含完整 LLM 模块），供其他客户端安装 |
| `extension/llm_ai/info.json`、`extension/llm_ai/README.md` | 新增：扩展元数据与安装说明 |
| `LLM_AI_extension.zip` | 新增：可直接通过游戏“扩展 → 获取扩展 → 导入扩展”安装的分发包（zip 根目录为 `extension.js`、`info.json`、`README.md`） |
| `tools/build-llm-extension.mjs` | 新增：从 `noname/ai/llm.js` 重新生成单文件扩展的脚本（自动把 import 改为 `"noname"`、把扩展版默认 `useProxy` 设为 `false`） |
| `noname/entry.js` | 修改：入口里 `import { LLM } from "./ai/llm.js"`，启动时调用 `LLM.install()`；原文件备份为 `noname/entry.js.llm-bak` |
| `src/noname/entry.ts` | 修改：源码入口同样加入导入与 `LLM.install()`；备份为 `src/noname/entry.ts.llm-bak` |
| `_virtual/`、`character/`、`card/` | 补齐：上游同版本缺失的网页运行时文件（见第 0 节） |
| `LLM_AI_README.md` | 本说明 |

> 运行时加载的是 `noname/entry.js` 和 `noname/ai/llm.js`。如果你之后用上游构建流程重新打包，请保留 `src` 下的改动，或把对应的 `LLM.install()` 重新接进入口。

## 3. 快速开始（推荐方式）

环境：Node.js ≥ 18（推荐 20+），Chrome / Edge 内核浏览器。

```powershell
cd /d D:\noname
node llm-server.mjs
```

看到 `http://127.0.0.1:8787/` 后，用浏览器打开它。

> 请用 `node llm-server.mjs` 启动。这份 1.11.7 的浏览器客户端不是纯静态站点，它需要通过 `/checkFile`、`/readFile` 等后端接口读取游戏文件；用 `python -m http.server` 或只托管静态文件的服务器启动会出现 `game.checkFile is not a function`，无法开始游戏。

1. 进入主菜单；如有 GPL 提示点“确定”。
2. 打开 `选项 → LLM对战 → 打开 LLM 对战设置`（也可以先在主菜单点“选项”再找左侧的“LLM对战”）。
3. 填写：
   - **API 地址（Base URL）**：例如
     - OpenAI：`https://api.openai.com/v1`
     - DeepSeek：`https://api.deepseek.com/v1`
     - Moonshot / Kimi：`https://api.moonshot.cn/v1`
     - OpenRouter：`https://openrouter.ai/api/v1`
     - 本机 Ollama：`http://127.0.0.1:11434/v1`
     - 本机 LM Studio / vLLM：按其 OpenAI 兼容地址填写
   - **API Key**：对应服务的 Key。本地无鉴权服务（如 Ollama/LM Studio）可留空。
   - **模型**：服务商支持的模型名，例如 `gpt-4o-mini`、`deepseek-chat`、`moonshot-v1-8k`、`qwen-plus`、`llama3.1:8b`。填好 Base URL、Key 后可以点模型栏右侧的 **“获取模型”**，会请求 `GET {BaseURL}/models` 并在 **“可选模型”** 下拉框里列出服务商返回的模型，选一个即可自动填入；也可以继续手动输入。
4. 保持勾选 **“通过本机 llm-server.mjs 代理转发”**（配合 `node llm-server.mjs` 使用；代理地址默认 `http://127.0.0.1:8787/llm-proxy`）。
5. 点 **测试连接**。显示“✅ 连接成功”后，点 **保存**，并确认勾选了 **“启用 LLM AI”**。
6. 开始普通单机对局。非玩家座位（AI）的每一步选择都会请求大模型；轮到你自己的回合仍由你操作。开启“托管”时，你的座位也会交给 LLM 决策。

### 使用其他服务器运行游戏（例如原来的 noname 服务器/桌面客户端）时

- 最稳妥是直接使用 `llm-server.mjs` 托管的页面 `http://127.0.0.1:8787/`（自带文件接口）。
- 如果你已经有能正常启动这份 1.11.7 Web 客户端的服务端（能响应 `/checkFile`、`/readFile`、`/writeFile`、`/getFileList` 等接口），可以继续用它；再运行 `node llm-server.mjs` 只为提供 `/llm-proxy` 转发。
- 游戏设置里的代理地址保持默认 `http://127.0.0.1:8787/llm-proxy` 即可；我们的代理带了 CORS 头，跨源也能用。
- 如果不想启动本地代理：取消勾选“通过本机 llm-server.mjs 代理转发”，让浏览器直连上游。此时上游必须允许浏览器跨域（CORS）；不少服务会拒绝，表现为“网络请求失败（Failed to fetch）”。直连模式的 API Key 由浏览器直接发给上游，请注意这一点。

## 4. 设置项说明

| 设置 | 说明 |
| --- | --- |
| 启用 LLM AI | 总开关，保存后立即生效 |
| API 地址 | 服务根路径，自动补 `/chat/completions`；末尾带 `/chat/completions` 也可以，会自动去掉。点“获取模型”时用它请求 `GET {BaseURL}/models` |
| API Key | 通过 `Authorization: Bearer ...` 发送；为空时不带该请求头 |
| 模型 / 获取模型 / 可选模型 | 模型可以手动填写；点“获取模型”会请求 `GET {BaseURL}/models`（代理模式下由 `llm-server.mjs` 的 `/llm-proxy/models` 转发），把服务商返回的模型放入“可选模型”下拉框，选择后自动填入模型栏。当前模型不在返回列表中时，下拉框会提示你重新选择。部分服务商不支持 `/models`（404/405 或空列表），此时手动填写模型名即可 |
| 代理模式 / 代理地址 | 客户端 POST 到 `{代理地址}/chat/completions`，请求头 `X-LLM-Base: {API 地址}` 告诉代理去向；`llm-server.mjs` 把 `Authorization` 原样带给上游 |
| 温度 | `temperature`；填负数（如 -1）则请求里省略该字段（部分推理模型不接受它） |
| 最大输出 tokens | `max_tokens`；填 0 则省略。若供应商要求 `max_completion_tokens`，把它填到“附加请求参数 JSON”里。使用思考模型（会返回 `reasoning_content` 的）建议调到 **2048 以上**：思考 tokens 也计入此额度，过小会只返回思考、最终内容为空。遇到 `finish_reason=length` 且最终内容为空时，会自动加倍一次该值重试（至少 2048，最多 8192） |
| 超时（毫秒） | 单次请求超时，默认 30000；慢速推理模型可加到 120000 以上 |
| 附带最近日志条数 | 从游戏公开日志里截取最近 N 条（0 关闭），默认 20，最大 60。日志包含出牌、技能发动、判定、弃牌、受伤等记录，是模型推断身份/队友关系的重要依据 |
| 接管的座位 | `all`：所有 AI 座位（托管时也包括玩家座位）；`opponents`：除玩家外的 AI；或 1 起始座位号，如 `2,3` |
| 显示思考中 | 请求期间在页面顶部显示 `🤖 x号位 思考中…（n s）` |
| 显示 AI 思考内容 | 默认关闭。开启后在窗口顶部浮层显示最近 2 条 AI 思考：`reasoning_content` / `reasoning`、`<think>` 标签内容、决策理由。面板不拦截鼠标操作；单条思考最多显示 420 字、理由 140 字，超出会截断并加省略号；完整思考保存在 `window.nonameLLM.history` 的 `reasoning` 字段（最多 4000 字） |
| 附加策略提示 | 追加到系统提示词末尾，例如“优先集火主公；保留桃；不要对队友使用【杀】” |
| 附加请求参数 JSON | 合并进请求体，例如 `{"top_p":0.9,"presence_penalty":0}` 或 `{"max_completion_tokens":1024}` |

### 提示词与“看不到的信息”

- 系统提示词固定包含三国杀基本规则、六阶段说明、决策思考清单与输出 JSON 规范；每步附上当前局面、最近公开日志、游戏原生的提示语（如“请打出1张【闪】响应【杀】”）以及合法选项列表。
  - “决策前的思考清单”要求模型依次考虑：当前阶段与当前回合行动者；自身身份/手牌/装备/技能时机；场上其他角色技能及其在当前阶段/接下来能否发动；你使用牌或技能会影响哪些队友/敌人；最近公开记录中的出牌、技能发动、判定、弃牌与受伤；对【五谷丰登】、南蛮入侵、万箭齐发、桃园结义、全场/群体技能计算己方与敌方的综合净收益。身份未公开时只能按概率推测，不能当作确定事实。
  - 局面文本新增：`当前阶段`、中文化的 `当前事件链/待结算队列`、`场上其他角色技能说明`（技能名 + 游戏内公开描述）、`你的技能`（带描述）、`最近公开记录（出牌/技能发动/判定等）`。其他玩家技能使用 `getSkills()`（不包含隐藏技能来源）；自己的技能才用 `getSkills("invisible")` 以取得完整技能列表。
  - 模型可能仍会判断错队友或次优选择；提示词是增强因素，不是规则保证，最终仍受所选模型能力影响。
- 其他角色的暗置手牌只给出数量；`choosePlayerCard` 中的暗牌按钮标成“暗置的牌（内容未知）”，模型只能按编号选择，不会看到牌名。
- 身份模式下，只有自己的身份、主公身份、已阵亡角色以及游戏标记为公开的身份会被写进提示词。

## 5. 验证与排错

- 已用无头 Edge（Chromium）在本机实测：`node llm-server.mjs` 启动后可进入 8 人身份局并开启托管；用 mock 的 OpenAI 兼容上游累计跑过 40+ 次连续决策，覆盖出牌、响应、选目标、选牌/弃牌、按钮/暗牌、是非判断、无懈可击与濒死求桃，0 次异常/错误（偏好选技能的模拟模型下有 2 次正常回退到内置 AI）；设置面板的打开、测试连接、保存也已验证。
- 打开浏览器开发者工具（F12）→ Console：
  - 正常情况下会看到：`[LLM-AI] 已安装，接管 14 个事件：...`
  - `window.nonameLLM.getInfo()`：查看是否启用、当前配置、已接管事件列表、请求/错误/回退统计、是否处于失败冷却。
  - `window.nonameLLM.stats`、`window.nonameLLM.history`：请求统计与最近 80 次成功决策记录（座位、标题、选项编号、理由、思考 `reasoning`）。
  - `window.nonameLLM.debug = true`：打开本模块的调试日志（包含每次决策结果）。
  - `window.nonameLLM.testConnection({ baseURL: "...", apiKey: "...", model: "...", useProxy: true, proxyURL: "http://127.0.0.1:8787/llm-proxy" })`：不经过界面直接测试（返回 Promise）。
  - `window.nonameLLM.listModels({ baseURL: "...", apiKey: "...", useProxy: true, proxyURL: "http://127.0.0.1:8787/llm-proxy" })`：直接获取模型列表（返回模型 ID 字符串数组的 Promise）。
  - `window.nonameLLM.resetFailureState()`：手动清除失败冷却。
- 常见问题：
  - **设置页没有“LLM对战”**：确认游戏是通过本项目的 `noname/entry.js` 加载的，Console 里应出现 `[LLM-AI] 已安装`。
  - **`game.checkFile is not a function` / 大量 `404 /_virtual/...`**：没有用 `llm-server.mjs`（或同样实现了文件接口的服务端）启动，或者缺少 `_virtual` / `character` / `card` 目录。见第 0 节。
  - **一直回退到内置 AI**：先点设置面板的“测试连接”，按报错定位：
    - `网络请求失败 / HTTP 404`：代理没启动、端口不一致，或 `llm-server.mjs` 不是当前项目的版本。
    - `HTTP 401/403`：API Key 错误或无权限。
    - `HTTP 404 model not found`：模型名不对。
    - `HTTP 429`：限流或余额不足。
    - `请求超时`：模型太慢，调大超时或换更快模型。
    - `读取 API 响应失败：Failed to fetch`：如果你运行的是旧版 `llm-server.mjs`，它会把上游的 `Content-Encoding: gzip` 原样转发，而 Node 已经解压了响应体，浏览器二次解压失败。更新到当前版本的 `llm-server.mjs` 并重启即可（已修复，不再转发 `content-encoding`，同时补齐了流式转发的错误处理）。
    - `输出不是合法的 JSON`：模型没按 JSON 输出；可以在“附加策略提示”强调“只输出 JSON”，或换指令遵循能力更好的模型。
    - **`API 返回内容为空`**：表示接口的 `message.content` 为空。最常见于思考模型（DeepSeek-R1、QwQ、带 thinking 的 Qwen 等）把 `max_tokens` 额度都花在思考上，或把最终 JSON 只放在 `reasoning_content` / `<think>` 中。新版会自动处理：① 当 `finish_reason=length` 且设置了 `max_tokens` 时，自动加倍一次重试（至少 2048、最多 8192）；② 最终 `content` 为空时，自动尝试从 `reasoning_content` / `<think>` 中提取决策 JSON；③ 依旧失败时，浮层会保留已返回的思考并显示包含 `finish_reason` 的错误。仍失败时，请把设置里的“最大输出 tokens”调到 2048~4096，或换用非思考模型；如果接口不支持 `chat/completions` 或根本不返回 JSON，也会无法使用。
    - **思考内容显示为空或只有理由**：只有模型/服务商返回 `reasoning_content`、`reasoning` 或 `<think>...</think>` 时才能显示真正的思考；普通模型通常只返回 JSON 里的 `reason`，面板就只显示“决策理由”。想看到完整思考可以换支持 reasoning 的模型，或到 `window.nonameLLM.history[i].reasoning` 查看已保存的内容（最多 4000 字）。
    - `获取模型失败：HTTP 404/405` 或 `返回了空的模型列表`：该服务商没有提供 `/models` 接口（或该 Base URL 下没有），这不影响对话；手动填写模型名即可。`获取模型失败：HTTP 401/403` 则是 Key 或地址不对。
  - **想完全停用**：取消勾选“启用 LLM AI”保存，或删除 `noname/entry.js`、`noname/entry.ts` 对应的两行改动（恢复 `.llm-bak` 备份）。
- 性能提示：无状态调用下，每次“选牌/选目标/是非”都可能是一次请求；一回合可能产生数次调用。建议：
  - 使用响应快的模型（gpt-4o-mini、deepseek-chat、qwen-turbo 等）；
  - 8 人局可把座位设为 `2,3` 这类仅部分对手由 LLM 操作；
  - 关闭“附带最近日志”或减少条数可略微缩短提示词。
- 已知边界：
  - 在线联机（`game.online` / `_status.connectMode`）不会启用 LLM 接管，以免影响同步。
  - 直接带有自定义 `processAI()` 的事件，以及 `chooseToMove`、`chooseToCompare`、`chooseNumbers`、`chooseToGuanxing` 等没有标准“选牌/目标/按钮”结构的事件仍走内置 AI。
  - 武将技能脚本内部直接指定卡牌或目标（不经过上述选择事件）的部分不会改由 LLM 决定；这些仍按技能脚本逻辑执行。
  - 本目录暂缺 `audio/` 素材，音效/背景音乐请求会 404，但不影响启动与对局。

## 6. 手动改配置（不通过界面时）

配置通过游戏自己的 `game.saveConfig` 保存（IndexedDB 的 `config` store）。在 Console 里等价于：

```js
const api = window.nonameLLM._internals; // { lib, game, get, ui, _status }
api.game.saveConfig("llm_ai_enabled", true);
api.game.saveConfig("llm_ai_base_url", "https://api.deepseek.com/v1");
api.game.saveConfig("llm_ai_api_key", "sk-...");
api.game.saveConfig("llm_ai_model", "deepseek-chat");
api.game.saveConfig("llm_ai_use_proxy", true);
api.game.saveConfig("llm_ai_proxy_url", "http://127.0.0.1:8787/llm-proxy");
```

`llm-server.mjs` 也可以用环境变量：

```powershell
$env:PORT = 8787
$env:HOST = "127.0.0.1"        # 默认仅本机；要局域网访问可设 0.0.0.0（注意 API Key 暴露面）
$env:LLM_PROXY_TIMEOUT_MS = 600000
$env:LLM_PROXY_LOG_UPSTREAM = "1"   # 可选：打印转发的上游地址（不含 Key 和正文）
node llm-server.mjs
```

---

## 7. 协议与实现说明（给二次开发者）

- 请求：`POST {baseURL}/chat/completions`，`Content-Type: application/json`，`Authorization: Bearer {apiKey}`；请求体最小的 `{ model, messages: [system, user], stream: false }`，按设置附带 `temperature`、`max_tokens`，再浅合并 `附加请求参数 JSON`。
- 代理模式请求：`POST {proxyURL}/chat/completions`，附加 `X-LLM-Base: {baseURL}`；`llm-server.mjs` 读取该头并转发，不需要也不保存 API Key。代理会跟随上游重定向；Node 的 `fetch` 自动解压上游的 gzip/br 响应，转发给浏览器前会移除 `Content-Encoding` 头，避免浏览器二次解压失败（否则报 `读取 API 响应失败：Failed to fetch`）。
- 响应解析：读取 `choices[0].message.content`（兼容 `choices[0].text` 和 content 数组）；先尝试整体 `JSON.parse`，失败则截取最外层 `{...}`；仍失败按“非法输出”重试一次。网络/HTTP/超时错误不重试，直接计入失败冷却并回退内置 AI。
- 模型列表：`GET {baseURL}/models`，带同样的 `Authorization: Bearer ...`；代理模式为 `GET {proxyURL}/models` 加 `X-LLM-Base`，`llm-server.mjs` 会转发到 `{baseURL}/models`。兼容 `{data:[{id}]}`、`{models:[...]}`、字符串数组等返回形态，提取 `id`/`name`/`model` 去重排序后返回。
- Web 文件后端：`llm-server.mjs` 实现了与 `noname/init/browser.js` 的 `BrowserAdapter` 对应的接口：`GET /checkFile?fileName=`、`GET /readFile?fileName=`（base64）、`POST /writeFile`（JSON `{path, data:[bytes]}`）、`GET /getFileList?dir=`、`GET /createDir?dir=`、`GET /removeFile?fileName=`、`GET /removeDir?dir=`。路径被限制在项目目录内，且这些接口不开放 CORS。
- 输出统一为 JSON：`{"choices":[1,2],"reason":"..."}`；`bool` 题用 `{"bool":true}`；取消用 `{"cancel":true}`（是否允许由事件与 `forced` 决定）。
- 号码规则：提示词里的 `[n]` 是 1 起始编号，代码以 `n-1` 映射到选项数组；越界、重复去重后数量不足、把 0 与其他编号混用都会判为无效并重试。
- 选项列表在请求前用 `game.check()` 刷新 UI 的 `.selectable` 状态后收集；模型选择后直接给对应 DOM 元素加 `selected` 并写入 `ui.selected.cards/targets/buttons`，再 `game.check()` 校验，最后模拟点击 `ui.click.ok()`/`ui.click.cancel()`。因此之后仍由游戏原有结算流程处理，不绕过规则。
- 事件钩子位于 `lib.element.content` 的各个内容数组/函数：通过运行时识别包含 `ai.basic.choose*` / `event.ai(...)` 的 AI 步骤并包装，不改 `ai/basic.js`。选定技能时 `ui.click.skill(name)` 复用引擎的 `event.backup(skill)` 语义；取消技能选择时按内置 AI 的 `_aiexclude` + `event.redo()` 流程处理。
- 失败回退：处理器返回 `fallback` 时先回滚本次模块造成的选择（`game.uncheck()`；若技能是本模块选的则 `ui.click.cancel()` 恢复 `event.backup`），再把原 AI 步骤完整交给内置逻辑。

---

## 8. 回退/卸载

```powershell
cd /d D:\noname
# 恢复入口备份
Copy-Item .\noname\entry.js.llm-bak .\noname\entry.js -Force
Copy-Item .\src\noname\entry.ts.llm-bak .\src\noname\entry.ts -Force
# 可选：删除新增文件
Remove-Item .\noname\ai\llm.js, .\src\noname\ai\llm.js, .\llm-server.mjs -ErrorAction SilentlyContinue
```

或直接在设置里取消“启用 LLM AI”，无需改文件。

如果使用的是扩展版（别的电脑）：在游戏 **扩展** 侧关闭或删除 **LLM对战 AI** 扩展即可（扩展目录 `extension/llm_ai/`）；不会影响原版游戏文件。

---

## 9. 作为扩展安装到其他无名杀客户端

已生成单文件扩展与分发压缩包：

- 扩展目录：[extension/llm_ai/](extension/llm_ai/)（`extension.js`、`info.json`、`README.md`）
- 分发 zip：[LLM_AI_extension.zip](LLM_AI_extension.zip)
- 开源资料包：`llm-ai-open-source/`（说明文档 `README.md`、源码清单 `SOURCES.md`、源码 `src/`、扩展 `extension/`、一键安装脚本 `apply.ps1`、`LICENSE`），压缩包 `llm-ai-open-source.zip`，包内 `README.md` 有完整的使用说明

它**不需要**目标客户端修改 `entry.js`：`extension.js` 内含完整的 LLM 决策/设置/事件包装模块，进入游戏时由扩展的 `content()` 调用 `LLM.install()`。

### 安装步骤

1. 把 `LLM_AI_extension.zip` 复制到目标电脑。
2. 打开无名杀 → 主菜单 **扩展** → **获取扩展** → 展开 **导入扩展** → 选择该 zip → 点 **确定**。导入成功后游戏会自动重启（约 3 秒）。
3. 重启后在 **扩展** 页确认 **LLM对战 AI** 已开启；未开启就打开开关并重启一次。
4. 打开 **选项 → LLM对战**，或 **扩展 → LLM对战 AI → 打开 LLM 对战设置**：
   - 填 API 地址 / API Key，获取或手动填写模型；
   - **扩展首次安装默认使用直连**（不勾选代理），不需要 Node；如果直连被 CORS 拦截，再勾选“通过本机 llm-server.mjs 代理转发”，把 `llm-server.mjs` 复制过去并运行（需要 Node.js）；
   - **测试连接** 成功后 **保存**，并勾选 **启用 LLM AI**。
5. 开始单机对局；非玩家座位的 AI 会由大模型决策。

手动安装（不通过 zip）：把 `extension.js`、`info.json` 放进 `<无名杀目录>/extension/llm_ai/`，在扩展列表启用并重启。网页版也可用 `?importExtensionName=llm_ai` 自动导入（需关闭“自动导入扩展”选项）。

修改 `noname/ai/llm.js` 后，在项目根目录运行 `node tools/build-llm-extension.mjs` 可重新生成 `extension/llm_ai/extension.js` 与 `info.json`（再把 `extension.js`、`info.json`、`README.md` 打成 zip）。

说明：

- 已在本机临时移除 `entry.js` 内核补丁、仅用扩展方式实测：`?importExtensionName=llm_ai` 自动启用扩展，扩展菜单出现 `enable/author/intro/llm_ai_open_settings/delete`，选项页注册成功，完成 4 次连续 LLM 决策、0 错误 0 异常。
- 兼容性基于 1.11.7（构建提交 `2d4c19c`）。扩展通过识别 `lib.element.content` 的 AI 步骤来接管；若某个旧版客户端事件结构不同，会在控制台告警并跳过该事件，其余事件继续工作。
- 如果目标客户端已经打过本项目前期的内核补丁（例如本机 `D:\noname`），再启用扩展也不会重复接管：`install()` 会检查 `window.__nonameLLMInstalled` 并跳过第二次安装。
- 扩展版首次安装默认 `useProxy=false`（直连，不依赖 Node）；需要代理时在设置里勾选，并把 `llm-server.mjs` 复制过去运行。内核版（本机网页版）仍默认使用 `http://127.0.0.1:8787/llm-proxy`。
