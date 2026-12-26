// 从 noname/ai/llm.js 生成单文件无名杀扩展 extension/llm_ai/extension.js
// 用法（在项目根目录执行）:
//   node tools/build-llm-extension.mjs
// 生成后会：
//   - 把相对 import 改为无名杀扩展标准 import { ... } from "noname"
//   - 把扩展版 DEFAULT.useProxy 改为 false（首次安装默认直连，不依赖 llm-server）
//   - 追加扩展入口（type "extension" + default 返回扩展对象 + content 调 LLM.install）
//   - 写入 extension/llm_ai/info.json
// 说明：该扩展会读取同目录的 README.md；源码目录中的 README 不会被覆盖。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const srcPath = path.join(root, "noname", "ai", "llm.js");
const outDir = path.join(root, "extension", "llm_ai");
const outPath = path.join(outDir, "extension.js");

let src = fs.readFileSync(srcPath, "utf8");
const oldImports = `import { lib } from "../library/index.js";
import { game } from "../game/index.js";
import { get } from "../get/index.js";
import { ui } from "../ui/index.js";
import { _status } from "../status/index.js";`;
if (!src.includes(oldImports)) throw new Error("找不到预期的 import 块，llm.js 结构可能已变化");
src = src.replace(oldImports, `import { lib, game, get, ui, _status } from "noname";`);

const proxyDefault = `\tuseProxy: true,\n\ttemperature: 0.7,`;
if (!src.includes(proxyDefault)) throw new Error("找不到 DEFAULT.useProxy 块，llm.js 结构可能已变化");
src = src.replace(
	proxyDefault,
	`\t// 扩展版首次安装默认直连；需要代理时在设置中勾选并运行 llm-server.mjs。\n\tuseProxy: false,\n\ttemperature: 0.7,`
);

const wrapper = `

/* ============================================================================
 * 无名杀扩展入口
 * 让没有安装内核补丁的其他客户端也能通过扩展方式使用 LLM 对战 AI。
 * ========================================================================== */

export const type = "extension";

export default function () {
	return {
		name: "llm_ai",
		editable: false,
		config: {
			llm_ai_open_settings: {
				name: "打开 LLM 对战设置",
				clear: true,
				intro: "配置 OpenAI 兼容 API 地址、API Key、模型（可点“获取模型”从 /models 获取）与接管的座位。",
				onclick() {
					openSettingsDialog();
					return false;
				},
			},
		},
		content() {
			try {
				// install() 内置了 window.__nonameLLMInstalled 检查：
				// 如果客户端已经有内核版 LLM 模块，这里不会重复包装事件。
				LLM.install();
			} catch (err) {
				console.warn("[LLM-AI] 扩展安装失败：", err);
			}
		},
		package: {
			translation: "LLM对战 AI",
			intro: "用 OpenAI 兼容接口让大模型接管 AI 玩家的出牌、选牌、目标、响应、选项与是非判断。启用后在 选项 → LLM对战 中配置 API。",
			author: "YG",
			version: "1.2.0",
			nopack: true,
		},
	};
}
`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outPath, src + wrapper, "utf8");
const info = {
	name: "llm_ai",
	intro: "用 OpenAI 兼容接口让大模型接管 AI 玩家决策：出牌、选牌、目标、响应、按钮与是非判断。启用后在 选项 → LLM对战（或 扩展 → LLM对战 AI）配置 API。",
	author: "YG",
	diskURL: "",
	forumURL: "",
	version: "1.2.0",
	translation: "LLM对战 AI",
};
fs.writeFileSync(path.join(outDir, "info.json"), JSON.stringify(info, null, "\t") + "\n", "utf8");
console.log("generated", outPath, fs.statSync(outPath).size, "bytes; info.json version", info.version);
