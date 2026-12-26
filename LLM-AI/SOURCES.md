# 源码清单（SOURCES）

本资料包新增/修改的文件都围绕“无名杀 · LLM 对战 AI”，其余《无名杀》文件未在本包中重复分发，请从上游项目获取：
https://github.com/libnoname/noname （GPL-3.0）。

## 文件对照表

| 资料包文件 | 对应无名杀目录 | 类型 | 说明 |
| --- | --- | --- | --- |
| `src/llm-server.mjs` | `<目标>/llm-server.mjs` | 新增 | 本地服务器：静态文件 + Web 文件接口 + `/llm-proxy` 转发代理（零依赖 Node） |
| `src/ai/llm.js` | `<目标>/noname/ai/llm.js` 与 `<目标>/src/noname/ai/llm.js` | 新增 | 核心 LLM 模块（运行时加载）。`src/noname/ai/llm.js` 是同一份文件的源码副本，供构建/二次开发使用 |
| `src/entry.js` | `<目标>/noname/entry.js` | 修改 | 在原入口中加入 `import { LLM } from "./ai/llm.js";` 与 `LLM.install();`；原文件备份为 `entry.js.llm-bak` |
| `src/entry.ts` | `<目标>/src/noname/entry.ts` | 修改 | 同上（TypeScript 源码入口）；备份为 `entry.ts.llm-bak` |
| `src/tools/build-llm-extension.mjs` | `<目标>/tools/build-llm-extension.mjs` | 新增 | 从 `noname/ai/llm.js` 重新生成单文件无名杀扩展的脚本 |
| `src/llm_ai/extension.js`、`info.json`、`README.md` | `<目标>/extension/llm_ai/` | 新增 | 扩展源文件与元数据、说明。`extension.js` 与 `src/ai/llm.js` 内容基本一致，只是 import 改为 `"noname"`、默认 `useProxy=false`，并追加扩展入口 |
| `extension/LLM_AI_extension.zip` | 不分发 | 新增 | 把 `extension/llm_ai/` 三个文件打成的 zip，供游戏“导入扩展”安装 |
| `extension/llm_ai/` | — | 新增 | zip 的展开版，内容与 `src/llm_ai/` 相同（打包时以它为准） |
| `apply.ps1` | 不分发 | 新增 | 把本资料包源码复制到指定无名杀目录的 PowerShell 脚本（先备份入口文件） |

## 修改摘要

无名杀原始文件只改了入口两处：

- `noname/entry.js`：`import { LLM } from "./ai/llm.js";`，并在入口 IIFE 中调用 `LLM.install();`
- `src/noname/entry.ts`：`import { LLM } from "@/ai/llm.js";`，并在入口 IIFE 中调用 `LLM.install();`

其余全部是新增文件。`noname/ai/llm.js` 与 `src/noname/ai/llm.js` 是逐字节相同的副本。

## 核心模块 `src/ai/llm.js` 结构

1. **配置**（顶部）：`CFG` 与 `DEFAULTS`，键名 `llm_ai_*`，用 `game.saveConfig` 存到 IndexedDB。
2. **系统提示词** `SYSTEM_PROMPT`：三国杀规则要点、六阶段说明、决策前思考清单、输出 JSON 规范。
3. **局面构建**：`buildStateText()`（当前阶段、事件链、场上角色、其他角色技能、手牌/装备/技能、最近公开记录）、`buildMessages()`。
4. **协议请求**：`requestChat()`（POST `{baseURL}/chat/completions` 或代理 `{proxyURL}/chat/completions` + `X-LLM-Base`）、`listModels()`（GET `/models`，兼容代理）。
5. **响应解析**：思考内容 `reasoning_content`/`reasoning`/`<think>` 提取；`parseJSONLoose()`、`extractDecisionJSONFromText()`、`normalizeOptionIndices()`；空内容自动重试与从思考中提取决策。
6. **事件接管**：`install()` 扫描并包装 `lib.element.content` 中 14 个含 AI 选择步骤的事件与 `chooseBool`；每个事件对应 `handleUse`/`handleCard`/`handleTarget` 等处理器，收集合法选项、请求模型、模拟点击 `ui.click.ok()/cancel()`；失败回退内置 AI。
7. **设置面板**：`openSettingsDialog()`，含“获取模型”按钮与模型下拉框、“显示 AI 思考内容”开关、测试连接、保存/重置。
8. **思考内容浮层**：`startThought()` / `finishThought()` / `hideThoughtPanel()`，在窗口顶部显示最近 2 条 AI 思考。
9. **调试入口**：`window.nonameLLM`（`stats`、`history`、`getInfo()`、`testConnection()`、`listModels()`、`requestChat()`、`openSettings()` 等）。

## 重新生成扩展

```powershell
cd <无名杀目录>          # 或在项目根目录
node tools/build-llm-extension.mjs
```

脚本会把 `noname/ai/llm.js` 中的相对 import 改为 `import { lib, game, get, ui, _status } from "noname"`，把默认 `useProxy` 改为 `false`，追加扩展入口，输出 `extension/llm_ai/extension.js`，并写 `extension/llm_ai/info.json`。之后把 `extension.js`、`info.json`、`README.md` 打成 zip 即可分发。
