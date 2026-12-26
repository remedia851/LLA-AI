// ============================================================================
// 无名杀 · LLM 对战 AI（OpenAI 兼容协议）
// 让 AI 玩家通过 /chat/completions 调用大模型来决定每一步行动；
// 调用失败、输出非法或不支持的事件类型会自动回退到游戏内置 AI。
//
// 本文件是对 GPL-3.0 项目《无名杀》(https://github.com/libnoname/noname)
// 的修改的一部分，同样以 GPL-3.0 协议发布。
// ============================================================================
import { lib, game, get, ui, _status } from "noname";

const CFG = {
	enabled: "llm_ai_enabled",
	baseURL: "llm_ai_base_url",
	apiKey: "llm_ai_api_key",
	model: "llm_ai_model",
	proxyURL: "llm_ai_proxy_url",
	useProxy: "llm_ai_use_proxy",
	temperature: "llm_ai_temperature",
	maxTokens: "llm_ai_max_tokens",
	timeoutMs: "llm_ai_timeout_ms",
	seats: "llm_ai_seats",
	recentLog: "llm_ai_recent_log",
	showThinking: "llm_ai_show_thinking",
	showReasoning: "llm_ai_show_reasoning",
	extraPrompt: "llm_ai_extra_prompt",
	extraBody: "llm_ai_extra_body",
};

const DEFAULTS = {
	enabled: false,
	baseURL: "https://api.openai.com/v1",
	apiKey: "",
	model: "gpt-4o-mini",
	proxyURL: "http://127.0.0.1:8787/llm-proxy",
	// 扩展版首次安装默认直连；需要代理时在设置中勾选并运行 llm-server.mjs。
	useProxy: false,
	temperature: 0.7,
	maxTokens: 512,
	timeoutMs: 30000,
	seats: "all",
	recentLog: 20,
	showThinking: true,
	showReasoning: false,
	extraPrompt: "",
	extraBody: "",
};

/** 连续失败多少次后短暂停用 LLM（避免网络/Key 错误时每一步都等超时）。 */
const FAIL_LIMIT = 4;
const FAIL_COOLDOWN = 60000;

const SYSTEM_PROMPT = `你正在游玩开源卡牌游戏《无名杀》（三国杀规则）。你是一名高水平玩家，必须仅根据题目给出的公开信息和你自己的手牌做出最优决策；推理在内部完成，最终只输出规定的 JSON。

规则要点：
- 身份模式中，主公/忠臣/反贼/内奸的胜利目标不同；其他模式按阵营或模式目标行动。主公与已亮明或已阵亡角色的身份是公开信息。
- 六个阶段的区别与常见用途（按回合顺序；每一步能做什么以“可选选项”为准）：
  - 准备阶段：主要处理“准备阶段开始时/结束时”的技能，通常不能使用手牌。
  - 判定阶段：结算判定区的延时锦囊，关注判定牌结果和改判/判定相关技能，通常不能使用手牌。
  - 摸牌阶段：摸牌以及摸牌阶段相关的技能，通常不能使用手牌。
  - 出牌阶段：使用手牌、发动主动技能、选择目标的核心阶段，适合规划输出、控制、辅助和牌序。
  - 弃牌阶段：手牌超过上限（通常为体力值）时弃牌，注意保留防御牌和关键牌；通常是弃牌阶段技能结算，不能出牌。
  - 结束阶段：处理结束阶段技能与回合收尾，之后轮到下一名角色；通常不能使用手牌。
  - 回合外响应/濒死结算由当前事件链决定（例如打出【闪】、【无懈可击】或【桃】），不属于上述六阶段，但仍要按合法选项选择。
- 出牌阶段可使用手牌和主动技能；受到【杀】时通常需要打出【闪】；角色濒死时需要【桃】；【无懈可击】可抵消锦囊效果。
- 体力、手牌数、装备、判定区、距离、技能与队友/敌人的关系都会影响最优选择。优先保证自己的生存，集火威胁最大的敌人，并与队友配合。
- 你只能从题目“可选选项”列出的内容中选择。不得编造不存在的牌、技能、目标或选项编号。
- 不得假设自己看到了未公开的信息（例如其他角色暗置的手牌或未亮明的身份）。

决策前的思考清单（在内部完成，最终只输出 JSON）：
1. 判断当前阶段：结合【当前阶段】【当前回合行动者】【当前事件链/待结算队列】确认现在处于准备、判定、摸牌、出牌、弃牌、结束阶段，还是回合外响应/濒死结算；只做当前阶段合法且有价值的事。
2. 明确自身：看【你的身份/阵营】【你的手牌】【你的装备】【你的技能】。判断哪些手牌当前可用、哪些要留作防御/响应/组合；自己的技能在当前阶段/时机是否适合发动，限定技、翻面、卖血、控制、过牌等不要浪费或错过时机。
3. 评估其他角色：结合【场上其他角色技能说明】和当前事件，判断其他玩家的技能现在或接下来能否发动、会不会响应你的牌/技能、你使用某张牌或发动某技能会影响哪些队友或敌人。如果会伤害、拆牌、翻面、限制或破坏队友的配合，要重新权衡是否值得。
4. 读取游戏记录：把【最近公开记录】（游戏中的出牌、技能发动、判定、弃牌、受伤等公开历史记录）当作重要证据之一；用它判断谁在帮谁、谁在打谁、哪些技能已经发动过/进入冷却，并据此推测各座位可能是队友还是敌人。身份未公开时只能按概率推测，不要把推测当作确定事实。
5. 评估群体效果：对【五谷丰登】、南蛮入侵、万箭齐发、桃园结义、全场/群体技能等，逐一列出会受影响的角色，分别估算对己方（你和可能的队友）与敌方的收益/损失（牌、体力、手牌数、技能触发、后续回合影响），比较综合净收益。不要只因为“对自己没坏处”或“能过牌”就选会帮助敌人的全体效果。
6. 再对照【可选选项】，排除当前阶段不能用、会误伤队友、浪费关键牌或收益为负的选项，选择对生存和获胜概率最有利的合法选项。
7. 只用题目提供的公开信息；不要虚构未公开信息、未列出的牌/技能/目标/选项。

输出规则（必须严格遵守）：
- 只输出一个 JSON 对象，不要输出 Markdown 代码块，不要输出 JSON 之外的任何文字。
- 需要从选项中选择时，统一使用：{"choices":[选项编号,...],"reason":"简短中文理由"}
- 选项编号是“可选选项”列表中方括号里的数字，从 1 开始。它不是座位号、卡牌数量或牌名。
- 题目若说可以放弃/可以不选：输出 {"choices":[],"reason":"..."}。
- 题目若要求单个选项：choices 中只放一个编号。
- 题目若是“是/否”问题：输出 {"bool":true,"reason":"..."} 或 {"bool":false,"reason":"..."}。
- 题目若允许“取消本次选择/不发动”，可以用 {"cancel":true,"reason":"..."} 表示。
- 不要输出未在“可选选项”中出现的编号。
- reason 用简短中文写明你的关键判断依据（当前阶段、身份/队友影响、技能时机、公开记录或己方/敌方收益比较等）。`;

const stats = {
	requests: 0,
	errors: 0,
	success: 0,
	fallbacks: 0,
	lastError: "",
};
const history = [];
let failureStreak = 0;
let disabledUntil = 0;
let installed = false;
let wrappedEvents = [];

/* ============================================================================
 * 基础工具
 * ========================================================================== */

function debugLog(...args) {
	try {
		if (LLM.debug || lib?.config?.dev) console.log("[LLM-AI]", ...args);
	} catch {}
}

function cleanText(value) {
	return String(value ?? "")
		.replace(/<br\s*\/?>/gi, "；")
		.replace(/<\/div>\s*<div[^>]*>/gi, "；")
		.replace(/<[^>]+>/g, "")
		.replace(/&nbsp;/gi, " ")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&amp;/gi, "&")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'")
		.replace(/\s+/g, " ")
		.trim();
}

function truncateText(value, length) {
	const s = cleanText(value);
	if (s.length <= length) return s;
	return s.slice(0, Math.max(1, length - 1)) + "…";
}

function asBool(value, fallback = false) {
	if (value === undefined || value === null || value === "") return fallback;
	if (typeof value === "boolean") return value;
	const s = String(value).trim().toLowerCase();
	if (["true", "1", "on", "yes", "是", "启用"].includes(s)) return true;
	if (["false", "0", "off", "no", "否", "禁用"].includes(s)) return false;
	return fallback;
}

function asNumber(value, fallback) {
	if (value === undefined || value === null || value === "") return fallback;
	const n = Number(value);
	return Number.isFinite(n) ? n : fallback;
}

function normalizeBaseURL(value) {
	let s = String(value ?? "").trim();
	if (!s) return "";
	if (!/^https?:\/\//i.test(s)) {
		const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(s);
		s = (local ? "http://" : "https://") + s;
	}
	try {
		const u = new URL(s);
		let p = u.pathname.replace(/\/+$/, "");
		p = p.replace(/\/chat\/completions$/i, "");
		return u.origin + p;
	} catch {
		return s.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
	}
}

function normalizeProxyURL(value) {
	let s = String(value ?? "").trim();
	if (!s) return "";
	if (!/^https?:\/\//i.test(s)) s = "http://" + s;
	return s.replace(/\/+$/, "");
}

function seatOf(player) {
	if (!player) return 0;
	try {
		const n = player.getSeatNum?.();
		if (typeof n === "number" && n > 0) return n;
	} catch {}
	try {
		const i = game.players ? game.players.indexOf(player) : -1;
		if (i >= 0) return i + 1;
		const j = game.dead ? game.dead.indexOf(player) : -1;
		if (j >= 0) return j + 1;
	} catch {}
	return 0;
}

function seatLabel(player) {
	const seat = seatOf(player);
	return seat ? `${seat}号位` : "AI";
}

function readConfig() {
	const c = lib.config || {};
	const d = DEFAULTS;
	return {
		enabled: asBool(c[CFG.enabled], d.enabled),
		baseURL: normalizeBaseURL(c[CFG.baseURL] !== undefined ? c[CFG.baseURL] : d.baseURL),
		apiKey: String(c[CFG.apiKey] ?? d.apiKey).trim(),
		model: String(c[CFG.model] ?? d.model).trim(),
		useProxy: asBool(c[CFG.useProxy], d.useProxy),
		proxyURL: normalizeProxyURL(c[CFG.proxyURL] !== undefined ? c[CFG.proxyURL] : d.proxyURL),
		temperature: asNumber(c[CFG.temperature], d.temperature),
		maxTokens: Math.max(0, Math.round(asNumber(c[CFG.maxTokens], d.maxTokens))),
		timeoutMs: Math.min(600000, Math.max(3000, Math.round(asNumber(c[CFG.timeoutMs], d.timeoutMs)))),
		seats: String(c[CFG.seats] ?? d.seats).trim() || "all",
		recentLog: Math.min(60, Math.max(0, Math.round(asNumber(c[CFG.recentLog], d.recentLog)))),
		showThinking: asBool(c[CFG.showThinking], d.showThinking),
		showReasoning: asBool(c[CFG.showReasoning], d.showReasoning),
		extraPrompt: String(c[CFG.extraPrompt] ?? d.extraPrompt),
		extraBody: String(c[CFG.extraBody] ?? d.extraBody),
	};
}

/* ============================================================================
 * 界面上的“思考中”提示
 * ========================================================================== */

let thinkingNode = null;
let thinkingTimer = null;
let thinkingStart = 0;

function showThinking(label, cfg) {
	if (typeof document === "undefined" || !document.body || !cfg?.showThinking) return;
	hideThinking();
	try {
		thinkingNode = document.createElement("div");
		thinkingNode.id = "llm-ai-thinking";
		thinkingNode.style.cssText =
			"position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483000;" +
			"background:rgba(25,27,33,.92);color:#ffe9a8;font:13px/1.4 system-ui,'Microsoft YaHei',sans-serif;" +
			"padding:6px 14px;border-radius:999px;border:1px solid rgba(255,220,140,.4);" +
			"box-shadow:0 4px 16px rgba(0,0,0,.4);pointer-events:none;max-width:92vw;white-space:nowrap;" +
			"overflow:hidden;text-overflow:ellipsis;";
		document.body.appendChild(thinkingNode);
		thinkingStart = Date.now();
		const update = () => {
			if (!thinkingNode) return;
			const sec = Math.floor((Date.now() - thinkingStart) / 1000);
			thinkingNode.textContent = `🤖 ${label}（${sec}s）`;
		};
		update();
		thinkingTimer = setInterval(update, 1000);
	} catch (err) {
		debugLog("showThinking:", err);
	}
}

function hideThinking() {
	if (thinkingTimer) {
		clearInterval(thinkingTimer);
		thinkingTimer = null;
	}
	try {
		thinkingNode?.remove();
	} catch {}
	thinkingNode = null;
}

/* ============================================================================
 * AI 思考内容面板
 * 游戏页面也有全局 div{position:absolute;display:inline-block}，这里用 #id 规则重置。
 * ========================================================================== */

const THOUGHT_MAX_ENTRIES = 2;
const THOUGHT_MAX_REASONING = 420;
const THOUGHT_MAX_REASON = 140;

let thoughtPanelNode = null;
let thoughtSeq = 0;
/** @type {Map<number, HTMLElement>} id -> body 节点 */
const thoughtRecords = new Map();

function clipThoughtText(value, max) {
	let s = String(value ?? "").replace(/\r\n?/g, "\n").trim();
	if (s.length > max) s = s.slice(0, Math.max(1, max - 1)) + "…";
	return s;
}

function ensureThoughtStyle() {
	if (typeof document === "undefined" || document.getElementById("llm-ai-thoughts-style")) return;
	const style = document.createElement("style");
	style.id = "llm-ai-thoughts-style";
	style.textContent = `
#llm-ai-thoughts{position:fixed;top:54px;left:50%;transform:translateX(-50%);z-index:2147482000;width:min(620px,92vw);max-height:46vh;overflow:hidden;box-sizing:border-box;padding:8px 12px 10px;background:rgba(22,24,30,.88);color:#e9e9ee;border:1px solid rgba(255,220,140,.28);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.45);font:12.5px/1.55 system-ui,-apple-system,"Microsoft YaHei","PingFang SC",sans-serif;display:block;transition:none;pointer-events:none;backdrop-filter:blur(4px);}
#llm-ai-thoughts *{box-sizing:border-box;}
#llm-ai-thoughts div{position:static;display:block;transition:none;}
#llm-ai-thoughts .llm-thought-title{font-size:11px;color:#ffde9a;margin-bottom:4px;letter-spacing:.5px;opacity:.9;}
#llm-ai-thoughts .llm-thought-entry{margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.08);}
#llm-ai-thoughts .llm-thought-head{font-size:11.5px;color:#b9c6e6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
#llm-ai-thoughts .llm-thought-body{margin-top:2px;white-space:pre-wrap;color:#cfd3dc;word-break:break-word;font-size:12.5px;}
#llm-ai-thoughts .llm-thought-body.error{color:#ff9b9b;}
`;
	document.head.appendChild(style);
}

function ensureThoughtPanel() {
	if (typeof document === "undefined" || !document.body) return null;
	ensureThoughtStyle();
	if (thoughtPanelNode && thoughtPanelNode.isConnected) return thoughtPanelNode;
	const panel = document.createElement("div");
	panel.id = "llm-ai-thoughts";
	panel.setAttribute("aria-live", "polite");
	const title = document.createElement("div");
	title.className = "llm-thought-title";
	title.textContent = `🧠 AI 思考（最近 ${THOUGHT_MAX_ENTRIES} 条）`;
	const list = document.createElement("div");
	list.className = "llm-thought-list";
	panel.appendChild(title);
	panel.appendChild(list);
	document.body.appendChild(panel);
	thoughtPanelNode = panel;
	thoughtRecords.clear();
	return panel;
}

/** 记录一条“正在思考”的卡片，返回 id。 */
function startThought(seat, title) {
	const panel = ensureThoughtPanel();
	if (!panel) return null;
	const list = panel.querySelector(".llm-thought-list");
	if (!list) return null;
	const id = ++thoughtSeq;
	const entry = document.createElement("div");
	entry.className = "llm-thought-entry";
	entry.dataset.thoughtId = String(id);
	const head = document.createElement("div");
	head.className = "llm-thought-head";
	head.textContent = `🤖 ${seat} · ${clipThoughtText(cleanText(title), 46)}`;
	const body = document.createElement("div");
	body.className = "llm-thought-body";
	body.textContent = "正在思考……";
	entry.appendChild(head);
	entry.appendChild(body);
	list.insertBefore(entry, list.firstChild);
	thoughtRecords.set(id, body);
	while (list.childElementCount > THOUGHT_MAX_ENTRIES) {
		const last = list.lastElementChild;
		if (!last) break;
		const oldId = Number(last.dataset.thoughtId);
		last.remove();
		thoughtRecords.delete(oldId);
	}
	return id;
}

/** 思考完成：显示模型的 reasoning_content / <think> 内容与决策理由；失败时显示错误。 */
function finishThought(id, info = {}) {
	const body = thoughtRecords.get(id);
	if (!body) return;
	if (info.error) {
		const errParts = [];
		if (info.reasoning) errParts.push(clipThoughtText(info.reasoning, 280));
		errParts.push("思考失败，已回退到内置 AI：" + clipThoughtText(info.error, 260));
		body.classList.add("error");
		body.textContent = errParts.join("\n");
		return;
	}
	const parts = [];
	if (info.reasoning) parts.push(clipThoughtText(info.reasoning, THOUGHT_MAX_REASONING));
	if (info.reason) parts.push("决策理由：" + clipThoughtText(info.reason, THOUGHT_MAX_REASON));
	if (!parts.length) parts.push("（模型没有返回思考内容，只返回了决策 JSON）");
	body.classList.remove("error");
	body.textContent = parts.join("\n");
}

function hideThoughtPanel() {
	try {
		thoughtPanelNode?.remove();
	} catch {}
	thoughtPanelNode = null;
	thoughtRecords.clear();
}

/* ============================================================================
 * OpenAI 兼容请求
 * ========================================================================== */

/**
 * 获取服务商支持的模型列表（OpenAI 兼容约定：GET {baseURL}/models）。
 * 支持代理模式（GET {proxyURL}/models + X-LLM-Base）。
 * @param {{baseURL?: string, apiKey?: string, useProxy?: boolean, proxyURL?: string, timeoutMs?: number}} options
 * @returns {Promise<string[]>}
 */
async function listModels(options = {}) {
	const base = normalizeBaseURL(options.baseURL);
	if (!base) throw new Error("尚未配置 API 地址（Base URL）");
	const useProxy = !!options.useProxy;
	const proxy = normalizeProxyURL(options.proxyURL);
	const headers = { Accept: "application/json" };
	let endpoint;
	if (useProxy) {
		if (!proxy) throw new Error("已开启代理模式，但未填写代理地址");
		endpoint = proxy + "/models";
		headers["X-LLM-Base"] = base;
	} else {
		endpoint = base + "/models";
	}
	const apiKey = String(options.apiKey || "").trim();
	if (apiKey) headers.Authorization = "Bearer " + apiKey;

	const timeoutMs = Math.max(1000, Math.min(600000, Number(options.timeoutMs) || 30000));
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let resp;
	try {
		resp = await fetch(endpoint, {
			method: "GET",
			headers,
			signal: controller.signal,
			mode: "cors",
			credentials: "omit",
			cache: "no-store",
		});
	} catch (err) {
		if (err?.name === "AbortError") throw new Error(`获取模型列表超时（${timeoutMs} ms）`);
		throw new Error(
			`获取模型列表的网络请求失败：${err?.message || err}。请检查 API 地址；直连模式若被上游 CORS 拒绝，请开启本机代理`
		);
	} finally {
		clearTimeout(timer);
	}
	let rawText = "";
	try {
		rawText = await resp.text();
	} catch (err) {
		throw new Error(`读取模型列表响应失败：${err?.message || err}`);
	}
	let data = null;
	try {
		data = rawText ? JSON.parse(rawText) : null;
	} catch {}
	if (!resp.ok) {
		let msg = "";
		if (data && data.error) {
			msg = typeof data.error === "string" ? data.error : data.error.message || JSON.stringify(data.error);
		}
		if (!msg) msg = rawText.slice(0, 300);
		throw new Error(`HTTP ${resp.status}${msg ? "：" + msg : ""}`);
	}
	if (!data) {
		throw new Error(
			`模型列表接口返回的不是合法 JSON（请检查 Base URL 是否包含 /v1 等版本路径；若使用代理，请确认 llm-server.mjs 为最新版并已重启）：${rawText.slice(0, 120)}`
		);
	}
	let items = null;
	if (Array.isArray(data)) items = data;
	else if (Array.isArray(data.data)) items = data.data;
	else if (Array.isArray(data.models)) items = data.models;
	else if (data.data && Array.isArray(data.data.models)) items = data.data.models;
	if (!Array.isArray(items)) {
		throw new Error("接口返回中没有模型列表（期望 data[] 或 models[]）；该服务商可能不支持 /models，请手动填写模型名");
	}
	const unique = new Set();
	for (const item of items) {
		let id = "";
		if (typeof item === "string") id = item;
		else if (item && typeof item === "object") id = item.id || item.name || item.model || item.model_name || "";
		id = String(id || "").trim();
		if (id) unique.add(id);
	}
	const models = Array.from(unique).sort((a, b) =>
		a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
	);
	if (!models.length) throw new Error("接口返回了空的模型列表；该服务商可能不支持 /models，请手动填写模型名");
	return models;
}

/**
 * @param {Array<{role: string, content: string}>} messages
 * @param {object} cfg  readConfig() 形状
 * @param {{thinkingLabel?: string, timeoutMs?: number, temperature?: number, maxTokens?: number}} [opts]
 */
async function requestChat(messages, cfg, opts = {}) {
	const base = normalizeBaseURL(cfg.baseURL);
	if (!base) throw new Error("尚未配置 API 地址（Base URL）");
	const model = String(cfg.model || "").trim();
	if (!model) throw new Error("尚未配置模型名称（model）");

	const headers = { "Content-Type": "application/json", Accept: "application/json" };
	let endpoint;
	if (cfg.useProxy) {
		const proxy = normalizeProxyURL(cfg.proxyURL);
		if (!proxy) throw new Error("已开启代理模式，但未填写代理地址");
		endpoint = proxy + "/chat/completions";
		// 代理服务器（llm-server.mjs）据此决定把请求转发到哪个上游。
		headers["X-LLM-Base"] = base;
	} else {
		endpoint = base + "/chat/completions";
	}
	if (cfg.apiKey) headers.Authorization = "Bearer " + cfg.apiKey;

	const body = { model, messages, stream: false };
	const temp = opts.temperature !== undefined ? opts.temperature : cfg.temperature;
	if (temp !== null && temp !== undefined && Number.isFinite(Number(temp)) && Number(temp) >= 0) {
		body.temperature = Number(temp);
	}
	const maxTokens = opts.maxTokens !== undefined ? opts.maxTokens : cfg.maxTokens;
	if (maxTokens !== null && maxTokens !== undefined && Number(maxTokens) > 0) {
		body.max_tokens = Math.round(Number(maxTokens));
	}
	if (cfg.extraBody && String(cfg.extraBody).trim()) {
		try {
			const extra = JSON.parse(cfg.extraBody);
			if (extra && typeof extra === "object" && !Array.isArray(extra)) Object.assign(body, extra);
		} catch (err) {
			debugLog("extraBody JSON 无效:", err);
		}
	}

	const timeoutMs = Math.max(1000, Number(opts.timeoutMs || cfg.timeoutMs || 30000));
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	stats.requests++;
	showThinking(opts.thinkingLabel || "思考中…", cfg);

	let resp;
	try {
		resp = await fetch(endpoint, {
			method: "POST",
			headers,
			body: JSON.stringify(body),
			signal: controller.signal,
			mode: "cors",
			credentials: "omit",
			cache: "no-store",
		});
	} catch (err) {
		if (err?.name === "AbortError") throw new Error(`请求超时（${timeoutMs} ms）`);
		throw new Error(
			`网络请求失败：${err?.message || err}。请检查网络与 API 地址；` +
				`若使用代理模式，请确认已运行 node llm-server.mjs，并检查代理地址/端口。`
		);
	} finally {
		clearTimeout(timer);
		hideThinking();
	}

	let rawText = "";
	try {
		rawText = await resp.text();
	} catch (err) {
		throw new Error(`读取 API 响应失败：${err?.message || err}（若使用本机代理，请确认 llm-server.mjs 是最新版本并已重启）`);
	}
	let data = null;
	try {
		data = rawText ? JSON.parse(rawText) : null;
	} catch {}
	if (!resp.ok) {
		let msg = "";
		if (data && data.error) {
			msg = typeof data.error === "string" ? data.error : data.error.message || JSON.stringify(data.error);
		}
		if (!msg) msg = rawText.slice(0, 300);
		throw new Error(`HTTP ${resp.status}${msg ? "：" + msg : ""}`);
	}
	if (!data) throw new Error("API 返回的不是合法 JSON");
	const choice = Array.isArray(data.choices) ? data.choices[0] : null;
	const message = choice?.message || {};
	const finishReason = String(choice?.finish_reason || "");
	let content = message.content ?? choice?.text ?? "";
	let reasoning = message.reasoning_content ?? message.reasoning ?? choice?.reasoning_content ?? choice?.reasoning ?? "";
	if (Array.isArray(content)) {
		const textParts = [];
		const thinkingParts = [];
		for (const part of content) {
			if (typeof part === "string") {
				textParts.push(part);
				continue;
			}
			if (!part) continue;
			const kind = String(part.type || "").toLowerCase();
			const text = String(part.text ?? part.content ?? "");
			if (["reasoning", "thinking", "reasoning_content", "thought"].includes(kind)) thinkingParts.push(text);
			else textParts.push(text);
		}
		content = textParts.join("");
		if (thinkingParts.length) reasoning = [thinkingParts.join("\n"), reasoning].filter(Boolean).join("\n");
	}
	if (Array.isArray(reasoning)) {
		reasoning = reasoning
			.map((part) => (typeof part === "string" ? part : part?.text || part?.content || ""))
			.join("");
	}
	reasoning = String(reasoning ?? "").trim();
	const rawContent = String(content ?? "");
	// 有些推理模型把思考内容放在 <think>...</think> 标签里，一并提取出来展示。
	const thinkParts = [];
	content = rawContent
		.replace(/<think>([\s\S]*?)<\/think>/gi, (match, inner) => {
			if (inner && inner.trim()) thinkParts.push(inner.trim());
			return "";
		})
		.trim();
	if (thinkParts.length) reasoning = [thinkParts.join("\n"), reasoning].filter(Boolean).join("\n");

	if (!content) {
		// 情况一：思考模型把 max_tokens 都用在思考上（finish_reason=length），最终 content 为空。
		// 自动提高一次 max_tokens 重试，避免每一步都失败回退。
		const baseMax = Number(opts.maxTokens !== undefined ? opts.maxTokens : cfg.maxTokens) || 0;
		if (!opts._tokenRetry && finishReason === "length" && baseMax > 0) {
			const bigger = Math.min(8192, Math.max(2048, Math.round(baseMax * 2)));
			if (bigger > baseMax) {
				debugLog("requestChat: 只返回思考（finish_reason=length），提高 max_tokens 重试：", baseMax, "->", bigger);
				return requestChat(messages, cfg, { ...opts, maxTokens: bigger, _tokenRetry: true });
			}
		}
		// 情况二：有些模型/服务把最终 JSON 放进了思考内容或 <think> 标签里，但 content 为空。
		const fallback = extractDecisionJSONFromText(reasoning) || extractDecisionJSONFromText(rawContent);
		if (fallback) {
			debugLog("requestChat: 最终 content 为空，已从思考内容中提取决策 JSON");
			content = fallback;
		} else {
			const bits = [];
			if (finishReason) bits.push(`finish_reason=${finishReason}`);
			if (reasoning) bits.push("只返回了思考内容，没有最终回答");
			const hint =
				finishReason === "length"
					? "模型可能把输出额度都用在了思考上：请把“最大输出 tokens”调大（如 2048/4096），或换用非思考模型 / 关闭思考模式。"
					: "请检查该模型是否支持 OpenAI 兼容的 chat/completions；若使用思考模型，请调大“最大输出 tokens”或换用非思考模型。";
			const error = new Error(`API 返回内容为空${bits.length ? `（${bits.join("；")}）` : ""}。${hint}`);
			error.llmEmptyContent = true;
			error.finishReason = finishReason;
			error.reasoning = reasoning;
			throw error;
		}
	}
	return { content, raw: data, reasoning, finishReason };
}

/* ============================================================================
 * 模型输出解析
 * ========================================================================== */

function extractDecisionJSONFromText(text) {
	if (!text) return "";
	const s = String(text);
	if (s.length > 24000) {
		// 只看尾部，思考内容通常很长；最终决策在最后。
		return extractDecisionJSONFromText(s.slice(-16000));
	}
	let tries = 0;
	const limit = Math.max(0, s.length - 16000);
	for (let i = s.lastIndexOf("{"); i >= limit; i = s.lastIndexOf("{", i - 1)) {
		if (++tries > 80) break;
		let depth = 0;
		let inString = false;
		let escaped = false;
		for (let j = i; j < s.length; j++) {
			const ch = s[j];
			if (inString) {
				if (escaped) escaped = false;
				else if (ch === "\\") escaped = true;
				else if (ch === '"') inString = false;
				continue;
			}
			if (ch === '"') {
				inString = true;
				continue;
			}
			if (ch === "{") depth++;
			else if (ch === "}") {
				depth--;
				if (depth === 0) {
					const candidate = s.slice(i, j + 1);
					try {
						const obj = JSON.parse(candidate);
						if (
							obj &&
							typeof obj === "object" &&
							!Array.isArray(obj) &&
							("choices" in obj || "bool" in obj || "cancel" in obj)
						) {
							return candidate;
						}
					} catch {}
					break;
				}
			}
		}
	}
	return "";
}

function parseJSONLoose(text) {
	if (!text) return null;
	let t = String(text).trim();
	t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
	try {
		const obj = JSON.parse(t);
		if (obj && typeof obj === "object" && !Array.isArray(obj)) return obj;
	} catch {}
	const start = t.indexOf("{");
	const end = t.lastIndexOf("}");
	if (start >= 0 && end > start) {
		try {
			const obj = JSON.parse(t.slice(start, end + 1));
			if (obj && typeof obj === "object" && !Array.isArray(obj)) return obj;
		} catch {}
	}
	return null;
}

function toIndexArray(raw) {
	if (raw === undefined || raw === null) return [];
	if (typeof raw === "number") return Number.isFinite(raw) ? [raw] : null;
	if (typeof raw === "string") {
		const s = raw.trim();
		if (!s) return [];
		if (s.startsWith("[")) {
			try {
				return toIndexArray(JSON.parse(s));
			} catch {
				return null;
			}
		}
		const parts = s.split(/[,\s，、]+/).filter(Boolean);
		const out = [];
		for (const part of parts) {
			const n = Number(part.replace(/[^\d.-]/g, ""));
			if (!Number.isFinite(n)) return null;
			out.push(n);
		}
		return out;
	}
	if (Array.isArray(raw)) {
		const out = [];
		for (const item of raw) {
			if (typeof item === "number" && Number.isFinite(item)) {
				out.push(item);
			} else if (typeof item === "string") {
				const n = Number(item.replace(/[^\d.-]/g, ""));
				if (!Number.isFinite(n)) return null;
				out.push(n);
			} else if (item && typeof item === "object") {
				const n = Number(item.index ?? item.choice ?? item.id);
				if (!Number.isFinite(n)) return null;
				out.push(n);
			} else {
				return null;
			}
		}
		return out;
	}
	return null;
}

/**
 * 解析选项编号（1 起始 → 0 起始）。无法解析返回 null。
 * 空数组或 [0] 视为“不选/放弃”；0 和其他编号混用视为格式错误。
 */
function normalizeOptionIndices(obj, optionCount) {
	const raw =
		obj.choices !== undefined
			? obj.choices
			: obj.choice !== undefined
				? obj.choice
				: obj.picks !== undefined
					? obj.picks
					: obj.pick !== undefined
						? obj.pick
						: obj.cards !== undefined
							? obj.cards
							: obj.targets !== undefined
								? obj.targets
								: obj.index !== undefined
									? obj.index
									: undefined;
	const arr = toIndexArray(raw);
	if (arr === null) return null;
	if (arr.length === 0) return [];
	if (arr.length === 1 && arr[0] === 0) return [];
	if (arr.some((n) => !Number.isInteger(n))) return null;
	if (arr.includes(0)) return null;
	const out = [];
	for (const n of arr) {
		if (n < 1 || n > optionCount) return null;
		if (!out.includes(n - 1)) out.push(n - 1);
	}
	return out;
}

function parseBoolValue(obj) {
	const b = obj.bool !== undefined ? obj.bool : obj.answer !== undefined ? obj.answer : obj.choice;
	if (typeof b === "boolean") return b;
	if (typeof b === "number") return b !== 0;
	if (typeof b === "string") {
		const s = b.trim().toLowerCase();
		if (["true", "yes", "1", "是", "对", "发动", "使用", "要", "可以"].includes(s)) return true;
		if (["false", "no", "0", "否", "不", "不发动", "取消", "不要"].includes(s)) return false;
	}
	return undefined;
}

/* ============================================================================
 * 局面摘要与提示词构建
 * ========================================================================== */

function identityText(p, viewer) {
	try {
		const mode = lib?.config?.mode;
		if (mode === "identity") {
			const show = p === viewer || p.identity === "zhu" || (p.isDead && p.isDead()) || p.identityShown;
			if (show && p.identity) return get.translation(p.identity) || String(p.identity);
			return "";
		}
		if (p.side) return get.translation(p.side) || String(p.side);
	} catch {}
	return "";
}

function displayTextOf(value) {
	if (value === undefined || value === null) return "";
	if (typeof value === "string" || typeof value === "number") return cleanText(value);
	if (typeof value === "object") {
		try {
			if (typeof value.textContent === "string") return cleanText(value.textContent);
			if (typeof value.innerHTML === "string") return cleanText(value.innerHTML);
		} catch {}
	}
	return "";
}

function playerDisplayName(p) {
	try {
		const name = get.translation(p);
		const text = displayTextOf(name);
		if (text && !/^\[object\b/i.test(text)) return text;
	} catch {}
	const keys = [p?.name1, p?.name2, p?.name];
	for (const value of keys) {
		const text = displayTextOf(value);
		if (text && !/^\[object\b/i.test(text)) return text;
	}
	for (const value of keys) {
		if (typeof value !== "string" || !value) continue;
		try {
			const viaGet = get.translation(value);
			const text = displayTextOf(viaGet);
			if (text) return text;
		} catch {}
		try {
			const viaLib = lib.translate?.[value];
			const text = displayTextOf(viaLib);
			if (text) return text;
		} catch {}
	}
	return "未知角色";
}

function describePlayerBrief(p, viewer, includeIdentity = true) {
	const parts = [];
	try {
		const seat = seatOf(p);
		parts.push(`${seat ? seat + "号位" : "未知座位"}${p === viewer ? "【你】" : ""}${playerDisplayName(p)}`);
		if (p.isDead && p.isDead()) {
			parts.push("已阵亡");
		} else {
			if (p.hp === undefined || p.hp === null || p.maxHp === undefined || p.maxHp === null) {
				parts.push("体力未知");
			} else {
				parts.push(`体力${p.hp}/${p.maxHp}${p.hujia ? `（护甲${p.hujia}）` : ""}`);
			}
			let handCount = "?";
			try {
				handCount = p.countCards("h");
			} catch {}
			parts.push(`手牌${handCount}张`);
			try {
				const eq = p
					.getCards("e")
					.map((c) => cleanText(get.translation(c)))
					.filter(Boolean)
					.join("、");
				if (eq) parts.push(`装备：${eq}`);
			} catch {}
			try {
				const jd = p
					.getCards("j")
					.map((c) => cleanText(get.translation(c)))
					.filter(Boolean)
					.join("、");
				if (jd) parts.push(`判定区：${jd}`);
				const flags = [];
				if (p.isTurnedOver && p.isTurnedOver()) flags.push("翻面");
				if (p.isLinked && p.isLinked()) flags.push("横置");
				if (flags.length) parts.push(flags.join("/"));
			} catch {}
		}
		if (includeIdentity) {
			const id = identityText(p, viewer);
			if (id) parts.push(`身份/阵营：${id}`);
		}
	} catch (err) {
		debugLog("describePlayerBrief:", err);
	}
	return parts.join("，");
}

function collectRecentLog(limit) {
	if (!limit) return [];
	const out = [];
	try {
		const containers = [];
		if (ui.sidebar) containers.push(ui.sidebar);
		if (ui.arenalog) containers.push(ui.arenalog);
		const seen = new Set();
		for (const box of containers) {
			if (!box || !box.childNodes) continue;
			for (const node of Array.from(box.childNodes).slice(0, limit)) {
				let txt = cleanText(node.textContent || "");
				if (!txt) continue;
				txt = truncateText(txt, 110);
				if (seen.has(txt)) continue;
				seen.add(txt);
				out.push(txt);
				if (out.length >= limit) break;
			}
			if (out.length >= limit) break;
		}
	} catch (err) {
		debugLog("collectRecentLog:", err);
	}
	// sidebar 中最新的在最前，翻转为旧→新。
	return out.reverse();
}

const PHASE_TEXT = {
	phaseZhunbei: "准备阶段",
	phaseJudge: "判定阶段",
	phaseDraw: "摸牌阶段",
	phaseUse: "出牌阶段",
	phaseDiscard: "弃牌阶段",
	phaseJieshu: "结束阶段",
};

const EVENT_TEXT = {
	...PHASE_TEXT,
	chooseToUse: "选择使用牌/技能",
	chooseToRespond: "选择响应牌",
	chooseCard: "选择牌",
	chooseToDiscard: "选择弃牌",
	chooseToGive: "选择交出牌",
	chooseTarget: "选择目标",
	chooseCardTarget: "选牌后选目标",
	chooseButton: "选择按钮",
	chooseButtonTarget: "选按钮后选目标",
	choosePlayerCard: "选择角色牌",
	discardPlayerCard: "选择弃置角色牌",
	gainPlayerCard: "选择获得角色牌",
	chooseControl: "选择技能/控制项",
	chooseBool: "是非判断",
	useCard: "使用牌结算",
	respond: "打出响应牌结算",
	dying: "濒死结算",
	useSkill: "发动技能结算",
};

function eventNameText(name) {
	if (!name) return "";
	return EVENT_TEXT[name] ? `${EVENT_TEXT[name]}（${name}）` : String(name);
}

function detectCurrentPhase(event) {
	let e = event;
	let guard = 0;
	while (e && guard++ < 40) {
		const name = e.name;
		if (PHASE_TEXT[name]) return PHASE_TEXT[name];
		e = e.parent;
	}
	return "未检测到（可能是回合外响应/濒死结算）";
}

function collectEventChain(event) {
	const names = [];
	let e = event;
	let guard = 0;
	while (e && guard++ < 20) {
		const n = e.name;
		if (
			typeof n === "string" &&
			n &&
			(/^phase/.test(n) ||
				[
					"chooseToUse",
					"chooseToRespond",
					"chooseCard",
					"chooseTarget",
					"useCard",
					"respond",
					"dying",
					"useSkill",
					"chooseControl",
					"chooseBool",
				].includes(n))
		) {
			if (!names.includes(n)) names.push(n);
		}
		e = e.parent;
	}
	return names;
}

function buildStateText(player, event, cfg) {
	const lines = [];
	try {
		const seat = seatOf(player);
		lines.push(`你是 ${seat || "?"}号位${player === game.me ? "（这是人类玩家的座位，当前处于托管/自动模式）" : ""}。`);
		const modeName = get.translation(lib.config.mode) || lib.config.mode || "未知模式";
		const subMode = _status.mode ? ` · ${get.translation(_status.mode) || _status.mode}` : "";
		lines.push(`游戏模式：${modeName}${subMode}`);
		const ownId = identityText(player, player);
		if (ownId) lines.push(`你的身份/阵营：${ownId}`);
		if (typeof game.roundNumber === "number") lines.push(`当前轮次：第 ${game.roundNumber} 轮`);
		const cur = _status.currentPhase;
		const phaseText = detectCurrentPhase(event);
		if (cur) lines.push(`当前回合行动者：${playerDisplayName(cur)}${cur === player ? "（你）" : ""}`);
		lines.push(`当前阶段：${phaseText}`);
		const chain = collectEventChain(event);
		if (chain.length) {
			lines.push(`当前事件链/待结算队列（由外到内）：${chain.slice().reverse().map(eventNameText).join(" > ")}`);
		}

		lines.push("【场上角色（按座位顺序；只包含公开信息）】");
		const list = [];
		for (const p of game.players || []) if (!list.includes(p)) list.push(p);
		for (const p of game.dead || []) if (!list.includes(p)) list.push(p);
		for (const p of list) lines.push("- " + describePlayerBrief(p, player, true));

		try {
			const otherSkillLines = [];
			for (const p of list) {
				if (p === player) continue;
				if (p.isDead && p.isDead()) continue;
				const skills = Array.from(new Set(p.getSkills() || [])).filter(Boolean);
				if (!skills.length) continue;
				const shown = skills.slice(0, 8).map((s) => skillText(s)).join("；");
				otherSkillLines.push(
					`- ${seatOf(p)}号位 ${playerDisplayName(p)}：${shown}${skills.length > 8 ? "；…" : ""}`
				);
			}
			if (otherSkillLines.length) {
				lines.push("【场上其他角色技能说明（公开信息；用于判断当前阶段能否发动及受影响对象）】");
				lines.push(...otherSkillLines);
			}
		} catch (err) {
			debugLog("otherSkills:", err);
		}

		try {
			const hand = player.getCards("h").map((c) => cleanText(get.translation(c)));
			lines.push(`【你的手牌（${hand.length}张）】${hand.length ? hand.join("、") : "无"}`);
		} catch {}
		try {
			const eq = player.getCards("e").map((c) => cleanText(get.translation(c)));
			if (eq.length) lines.push(`【你的装备】${eq.join("、")}`);
		} catch {}
		try {
			const skills = Array.from(new Set(player.getSkills("invisible") || [])).filter(Boolean);
			if (skills.length) {
				lines.push("【你的技能（说明用于判断当前阶段/时机是否适合发动）】");
				for (const s of skills.slice(0, 20)) lines.push("- " + skillText(s));
				if (skills.length > 20) lines.push(`- …其余 ${skills.length - 20} 个技能省略`);
			}
		} catch {}

		const recent = collectRecentLog(cfg.recentLog);
		if (recent.length) {
			lines.push(`【最近公开记录（出牌/技能发动/判定等，旧→新；最近 ${recent.length} 条）】`);
			for (const item of recent) lines.push("- " + item);
		}
	} catch (err) {
		debugLog("buildStateText:", err);
	}
	return lines.join("\n");
}

function cardText(card) {
	let label = "";
	try {
		label = cleanText(get.translation(card));
	} catch {}
	if (!label) label = cleanText(card?.name || "未知牌");
	let info = "";
	try {
		info = cleanText(get.translation(get.name(card, false) || card?.name || "", "info") || "");
	} catch {}
	return `卡牌 ${label}${info ? " — " + truncateText(info, 70) : ""}`;
}

function skillText(skill) {
	let label = "";
	try {
		label = cleanText(get.translation(skill) || skill);
	} catch {
		label = String(skill);
	}
	let info = "";
	try {
		info = cleanText(get.translation(skill, "info") || "");
	} catch {}
	return `技能 ${label}${info ? " — " + truncateText(info, 110) : ""}`;
}

function buttonText(button) {
	if (!button) return "选项";
	try {
		if (button.classList.contains("blank") || button.classList.contains("infohidden")) {
			return "暗置的牌（内容未知，只能按编号选择）";
		}
		const link = button.link;
		if (link && get.itemtype(link) === "card") return cardText(link);
		const txt = cleanText(button.textContent || "");
		if (txt) return truncateText(txt, 120);
		if (typeof link === "string") {
			const t = cleanText(get.translation(link) || "");
			if (t) return truncateText(t, 120);
		}
		if (link && typeof link === "object") {
			const t = cleanText(get.translation(link) || "");
			if (t) return truncateText(t, 120);
		}
	} catch {}
	return "选项（无文字说明）";
}

function controlText(control) {
	let txt = "";
	try {
		txt = cleanText(get.translation(control) || "");
	} catch {}
	if (!txt) txt = cleanText(control);
	if (!txt) txt = String(control);
	return truncateText(txt, 90);
}

/* ============================================================================
 * 可选集合收集
 * ========================================================================== */

function collectCardOptions() {
	const list = [];
	try {
		safeCheck();
		for (const card of get.selectableCards()) {
			if (!card) continue;
			list.push({ kind: "card", el: card, text: cardText(card) });
		}
	} catch (err) {
		debugLog("collectCardOptions:", err);
	}
	return list;
}

function collectUseOptions(event, player) {
	const list = [];
	try {
		safeCheck();
		const seen = new Set();
		for (const card of get.selectableCards()) {
			if (!card || seen.has(card)) continue;
			seen.add(card);
			list.push({ kind: "card", el: card, text: cardText(card) });
		}
		if (!event.skill && !player._noSkill) {
			const excluded = new Set(event._aiexclude || []);
			const seenSkill = new Set();
			for (const skill of get.skills() || []) {
				if (typeof skill !== "string" || excluded.has(skill) || seenSkill.has(skill)) continue;
				seenSkill.add(skill);
				list.push({ kind: "skill", name: skill, text: skillText(skill) });
			}
		}
	} catch (err) {
		debugLog("collectUseOptions:", err);
	}
	return list;
}

function collectTargetOptions(player) {
	const list = [];
	try {
		safeCheck();
		for (const p of get.selectableTargets()) {
			if (!p) continue;
			list.push({ kind: "target", el: p, text: "目标 " + describePlayerBrief(p, player, true) });
		}
	} catch (err) {
		debugLog("collectTargetOptions:", err);
	}
	return list;
}

function collectButtonOptions(event) {
	const list = [];
	try {
		safeCheck();
		const buttons = event.dialog && Array.isArray(event.dialog.buttons) ? event.dialog.buttons : get.selectableButtons();
		for (const b of buttons || []) {
			if (!b || !b.classList) continue;
			if (!b.classList.contains("selectable") || b.classList.contains("selected")) continue;
			list.push({ kind: "button", el: b, text: buttonText(b) });
		}
	} catch (err) {
		debugLog("collectButtonOptions:", err);
	}
	return list;
}

/* ============================================================================
 * 数量范围
 * ========================================================================== */

function rangeOf(event, key) {
	let r;
	try {
		r = get.select(event[key]);
	} catch {
		r = [1, 1];
	}
	if (typeof r === "number") r = [r, r];
	if (!Array.isArray(r)) r = [1, 1];
	let min = Number(r[0]);
	let max = r[1];
	if (!Number.isFinite(min) || min < 0) min = 0;
	if (max === Infinity) {
		// unlimited
	} else if (typeof max === "number" && max <= -1) {
		max = -1;
	} else {
		max = Number(max);
		if (!Number.isFinite(max) || max < min) max = min;
	}
	return { min, max };
}

function effectiveRange(event, key, requiredKey) {
	const r = rangeOf(event, key);
	const auto = r.max === -1;
	let min = r.min;
	if (requiredKey && event[requiredKey] && min < 1) min = 1;
	return { min, max: r.max, auto };
}

/**
 * 给定当前已选数量与当前可选数量，计算还需要的最少选择数与最多还能选的数量。
 */
function remainingRange(range, selectedCount, availableCount) {
	const need = Math.max(0, range.min - selectedCount);
	let cap = 0;
	if (!range.auto && range.max > -1) {
		cap = range.max === Infinity ? availableCount : Math.max(0, Math.min(availableCount, range.max - selectedCount));
	}
	return { need, cap };
}

function requirementText(d) {
	let s = "";
	if (d.min === d.max) {
		s += `需要恰好选择 ${d.min} 个选项。`;
	} else if (d.max === Infinity) {
		s += `需要至少选择 ${d.min} 个选项，数量没有硬上限（但不要超过可选选项总数）。`;
	} else if (d.min > 0) {
		s += `需要选择至少 ${d.min} 个、最多 ${d.max} 个选项。`;
	} else {
		s += `可以不选；如果要选，最多选择 ${d.max} 个选项。`;
	}
	if (d.allowCancel) {
		s += ` 若不想发动/放弃本次操作，输出 {"cancel":true,"reason":"..."}。`;
	}
	return s;
}

function buildMessages(d, cfg) {
	const sys =
		SYSTEM_PROMPT + (cfg.extraPrompt && cfg.extraPrompt.trim() ? `\n\n【附加要求】\n${cfg.extraPrompt.trim()}` : "");
	const userLines = [];
	userLines.push(buildStateText(d.player, d.event, cfg));
	userLines.push("");
	userLines.push("【当前需要你做的决定】");
	userLines.push(d.title);
	if (d.context) userLines.push(d.context);
	if (d.prompt) userLines.push(`游戏提示：${cleanText(d.prompt)}`);
	if (d.prompt2) userLines.push(`补充说明：${truncateText(d.prompt2, 400)}`);
	if (d.bool) {
		userLines.push(
			'请结合当前阶段、身份/队友、技能时机、公开记录和己方/敌方收益判断；只输出 JSON：{"bool":true,"reason":"简短理由"} 或 {"bool":false,"reason":"简短理由"}。'
		);
	} else {
		userLines.push("");
		userLines.push("【可选选项】");
		d.options.forEach((opt, i) => {
			userLines.push(`[${i + 1}] ${opt.text}`);
		});
		userLines.push("");
		userLines.push("【选择要求】");
		userLines.push(requirementText(d));
		userLines.push(
			'先按系统提示逐一考虑当前阶段、身份/队友、技能时机、公开记录和群体收益，再输出 JSON 对象。示例：{"choices":[1],"reason":"简短理由"}。'
		);
	}
	return [
		{ role: "system", content: sys },
		{ role: "user", content: userLines.join("\n") },
	];
}

/* ============================================================================
 * 请求模型做一次决策
 * ========================================================================== */

/**
 * @param {{
 *  player: any, event: any, title: string, context?: string,
 *  prompt?: any, prompt2?: any, options?: Array<{text: string}>,
 *  min?: number, max?: number, allowEmpty?: boolean, allowCancel?: boolean, bool?: boolean
 * }} d
 * @returns {Promise<null | {indices?: number[], cancel?: boolean, bool?: boolean, reason: string}>}
 */
async function askDecision(d) {
	const cfg = readConfig();
	if (!cfg.showReasoning) hideThoughtPanel();
	const messages = buildMessages({ ...d, options: d.options || [], min: d.min || 0, max: d.max ?? 1 }, cfg);
	const thoughtId = cfg.showReasoning ? startThought(seatLabel(d.player), d.title) : null;
	let lastContent = "";
	let lastReasoning = "";
	let errorReasoning = "";
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			lastReasoning = "";
			let content, reasoning;
			try {
				({ content, reasoning } = await requestChat(messages, cfg, {
					thinkingLabel: `${seatLabel(d.player)} ${d.bool ? "判断中…" : "思考中…"}`,
				}));
			} catch (requestErr) {
				// 网络/HTTP/超时类错误：重试大概率同样失败，直接交给失败冷却与内置 AI 回退。
				requestErr.llmRequest = true;
				throw requestErr;
			}
			lastContent = content;
			lastReasoning = reasoning || "";
			const obj = parseJSONLoose(content);
			if (!obj) throw new Error("输出不是合法的 JSON 对象");
			let result;
			if (d.bool) {
				const b = parseBoolValue(obj);
				if (b === undefined) throw new Error("JSON 中缺少可用的 bool 字段（true/false）");
				result = { bool: b, reason: cleanText(obj.reason || "") };
			} else {
				const indices = normalizeOptionIndices(obj, d.options.length);
				if (indices === null) {
					throw new Error("choices 中的编号无效（必须是 1 起始的选项编号，且不能超出范围）");
				}
				const cancelFlag = obj.cancel === true || obj.cancel === "true" || obj.pass === true || obj.pass === "true";
				if (cancelFlag) {
					if (!d.allowCancel) throw new Error("当前决策不允许 cancel/放弃");
					result = { indices: [], cancel: true, reason: cleanText(obj.reason || "") };
				} else {
					if (indices.length === 0 && !d.allowEmpty) {
						throw new Error("当前决策不允许不选（choices 不能为空）");
					}
					if (indices.length < d.min) {
						throw new Error(`至少要选择 ${d.min} 个选项，而 choices 里只有 ${indices.length} 个`);
					}
					if (d.max !== Infinity && indices.length > d.max) {
						throw new Error(`最多只能选择 ${d.max} 个选项，而 choices 里有 ${indices.length} 个`);
					}
					result = { indices, cancel: false, reason: cleanText(obj.reason || "") };
				}
			}
			stats.success++;
			failureStreak = 0;
			try {
				history.push({
					time: new Date().toISOString(),
					seat: seatOf(d.player),
					title: d.title,
					choices: result.indices ? result.indices.map((i) => i + 1) : undefined,
					bool: result.bool,
					cancel: !!result.cancel,
					reason: result.reason,
					reasoning: lastReasoning ? lastReasoning.slice(0, 4000) : undefined,
				});
				if (history.length > 80) history.splice(0, history.length - 80);
			} catch {}
			if (thoughtId) finishThought(thoughtId, { reasoning: lastReasoning, reason: result.reason });
			debugLog("decision:", d.title, result);
			return result;
		} catch (err) {
			stats.errors++;
			stats.lastError = String(err?.message || err);
			if (err?.reasoning) errorReasoning = String(err.reasoning);
			else if (lastReasoning) errorReasoning = lastReasoning;
			else errorReasoning = "";
			debugLog("decision attempt failed:", stats.lastError);
			if (err?.llmRequest) break;
			if (attempt === 0) {
				messages.push({ role: "assistant", content: lastContent || "（无有效输出）" });
				messages.push({
					role: "user",
					content: `上一次回复无法使用：${stats.lastError}。请只重新输出一个符合要求的 JSON 对象，不要输出其他任何文字。`,
				});
			}
		}
	}
	failureStreak++;
	if (failureStreak >= FAIL_LIMIT) {
		disabledUntil = Date.now() + FAIL_COOLDOWN;
		failureStreak = 0;
		console.warn(`[LLM-AI] 连续调用失败，暂停 LLM 决策 ${FAIL_COOLDOWN / 1000} 秒（期间自动回退到内置 AI）`);
	}
	if (thoughtId) finishThought(thoughtId, { error: stats.lastError, reasoning: errorReasoning });
	return null;
}

/* ============================================================================
 * 模拟 UI 选择
 * ========================================================================== */

function selectCardElement(card) {
	if (!card || !card.classList || !card.classList.contains("selectable") || card.classList.contains("selected")) {
		return false;
	}
	card.classList.add("selected");
	ui.selected.cards.add(card);
	try {
		card.updateTransform?.(true);
	} catch {}
	safeCheck();
	return true;
}

function selectTargetElement(target) {
	if (!target || !target.classList || !target.classList.contains("selectable") || target.classList.contains("selected")) {
		return false;
	}
	target.classList.add("selected");
	ui.selected.targets.add(target);
	safeCheck();
	return true;
}

function selectButtonElement(button) {
	if (!button || !button.classList || !button.classList.contains("selectable") || button.classList.contains("selected")) {
		return false;
	}
	button.classList.add("selected");
	ui.selected.buttons.add(button);
	safeCheck();
	return true;
}

function applyPicks(kind, options, indices) {
	for (const i of indices) {
		const opt = options[i];
		if (!opt) return false;
		let ok = false;
		if (kind === "card") ok = selectCardElement(opt.el);
		else if (kind === "target") ok = selectTargetElement(opt.el);
		else if (kind === "button") ok = selectButtonElement(opt.el);
		if (!ok) return false;
	}
	return true;
}

function safeCheck() {
	try {
		return !!game.check();
	} catch (err) {
		debugLog("game.check error:", err);
		return false;
	}
}

/**
 * 回滚本模块造成的选择。
 * 若 event.skill 是本模块点击技能后才设置的，则先恢复原技能状态；
 * 若技能在进入本模块前就由引擎设置好，则只清空已选牌/目标。
 */
function rollbackSelection(event, introducedSkill) {
	try {
		if (event.skill && (introducedSkill || event._llmIntroducedSkill)) {
			ui.click.cancel();
		} else {
			game.uncheck();
		}
	} catch {
		try {
			game.uncheck();
		} catch {}
	}
	try {
		delete event._llmIntroducedSkill;
	} catch {}
}

/** 放弃/取消本次选择。返回 "handled"（外层继续执行原步骤处理收尾）或 "skip"（已 redo）。 */
function cancelFlow(event) {
	try {
		if (event.skill && !event.norestore) {
			ui.click.cancel();
			event._aiexclude.add(event.skill);
			const info = get.info(event.skill) || {};
			if (info.sourceSkill) event._aiexclude.add(info.sourceSkill);
			event.redo();
			game.resume();
			delete event._llmIntroducedSkill;
			return "skip";
		}
		ui.click.cancel();
		delete event._llmIntroducedSkill;
		return "handled";
	} catch (err) {
		debugLog("cancelFlow:", err);
		return "fallback";
	}
}

function fallback(event, introducedSkill) {
	stats.fallbacks++;
	rollbackSelection(event, introducedSkill);
	return "fallback";
}

function selectedCardsContext() {
	const cards = ui.selected?.cards || [];
	if (!cards.length) return "";
	return `当前已选择的牌：${cards.map((c) => cleanText(get.translation(c))).join("、")}。`;
}

function makeDecision(event, player, title, context) {
	return {
		player,
		event,
		title,
		context: context || "",
		prompt: event.prompt,
		prompt2: event.prompt2,
		mode: "multi",
		options: [],
		min: 0,
		max: 1,
		allowEmpty: false,
		allowCancel: false,
		bool: false,
	};
}

function useTitle(event) {
	if (event.name === "chooseToRespond") return "请决定用哪张牌（或哪个技能）响应，或放弃响应";
	if (event.type === "phase") return "出牌阶段：请决定使用哪张牌/发动哪个技能，或结束出牌阶段";
	if (event.type === "wuxie") return "请决定是否打出【无懈可击】或发动相关技能，或放弃";
	if (event.type === "dying") return "有角色濒死：请决定使用【桃】或发动相关技能，或放弃";
	return "请决定使用哪张牌/发动哪个技能，或放弃";
}

/* ============================================================================
 * 各类事件处理器
 * ========================================================================== */

/**
 * chooseToUse / chooseToRespond：
 * 先选一个可用选项（牌或技能，或放弃），再补齐技能/牌可能需要的牌与目标。
 */
async function handleUse(event, player) {
	if (event.processAI) return "fallback";
	const skillAtStart = !!event.skill;
	// 没有任何已选内容却已经满足条件：交给内置逻辑直接点确定。
	if (!skillAtStart && safeCheck()) return "fallback";

	let introducedSkill = false;
	try {
		let optionalCards = false;
		if (!skillAtStart) {
			const options = collectUseOptions(event, player);
			if (!options.length) return "fallback";
			const allowPass = !event.forced;
			const d = makeDecision(event, player, useTitle(event), selectedCardsContext());
			d.options = options;
			d.min = allowPass ? 0 : 1;
			d.max = 1;
			d.allowEmpty = allowPass;
			d.allowCancel = false;
			const ans = await askDecision(d);
			if (!ans) return fallback(event, false);
			if (ans.cancel || ans.indices.length === 0) return cancelFlow(event);
			const pick = options[ans.indices[0]];
			if (!pick) return fallback(event, false);
			if (pick.kind === "skill") {
				try {
					ui.click.skill(pick.name);
				} catch (err) {
					debugLog("ui.click.skill failed:", err);
					return fallback(event, false);
				}
				introducedSkill = true;
				event._llmIntroducedSkill = true;
				safeCheck();
				optionalCards = true;
			} else {
				if (!selectCardElement(pick.el)) return fallback(event, false);
			}
		} else {
			optionalCards = true;
		}
		if (event.finished) return "skip";
		return await finishUseStages(event, player, introducedSkill, {
			optionalCards,
			optionalTargets: true,
		});
	} catch (err) {
		debugLog("handleUse:", err);
		return fallback(event, introducedSkill);
	}
}

/** 补齐一次“使用/响应”中剩余的牌与目标选择。 */
async function finishUseStages(event, player, introducedSkill, opts) {
	let optionalCards = !!opts.optionalCards;
	let optionalTargets = !!opts.optionalTargets;
	const fail = () => fallback(event, introducedSkill);

	for (let guard = 0; guard < 12; guard++) {
		if (event.finished) return "skip";
		const hasCardFilter = typeof event.filterCard === "function";
		const hasTargetFilter = typeof event.filterTarget === "function";
		const cRange = hasCardFilter
			? effectiveRange(event, "selectCard", "cardRequired")
			: { min: 0, max: 0, auto: true };
		const tRange = hasTargetFilter
			? effectiveRange(event, "selectTarget", "targetRequired")
			: { min: 0, max: 0, auto: true };
		const cSel = ui.selected.cards.length;
		const tSel = ui.selected.targets.length;
		const availC = hasCardFilter && !cRange.auto ? collectCardOptions() : [];
		const availT = hasTargetFilter && !tRange.auto ? collectTargetOptions(player) : [];
		const cRem = remainingRange(cRange, cSel, availC.length);
		const tRem = remainingRange(tRange, tSel, availT.length);

		// 必须先补足的牌
		if (!cRange.auto && cRem.need > 0) {
			if (!availC.length || cRem.cap < cRem.need) return fail();
			const d = makeDecision(
				event,
				player,
				"请选择要使用的牌" + (event.skill ? `（当前技能：${cleanText(get.translation(event.skill))}）` : ""),
				selectedCardsContext()
			);
			d.options = availC;
			d.min = cRem.need;
			d.max = cRem.cap;
			d.allowEmpty = false;
			const ans = await askDecision(d);
			if (!ans || ans.indices.length < cRem.need) return fail();
			if (!applyPicks("card", availC, ans.indices)) return fail();
			optionalCards = false; // 这一次已经把可选上限都开放给模型了
			continue;
		}

		// 可选的额外牌（例如“至多两张”）
		if (optionalCards && !cRange.auto && availC.length && cRem.cap > 0) {
			optionalCards = false;
			const d = makeDecision(
				event,
				player,
				"你还可以额外选择一些牌（也可以不选）" + (event.skill ? `（当前技能：${cleanText(get.translation(event.skill))}）` : ""),
				selectedCardsContext()
			);
			d.options = availC;
			d.min = 0;
			d.max = cRem.cap;
			d.allowEmpty = true;
			const ans = await askDecision(d);
			if (!ans) return fail();
			if (ans.indices.length > 0) {
				if (!applyPicks("card", availC, ans.indices)) return fail();
				continue;
			}
		}

		// 必须先补足的目标
		if (!tRange.auto && tRem.need > 0) {
			if (!availT.length || tRem.cap < tRem.need) return fail();
			const d = makeDecision(event, player, "请选择目标", selectedCardsContext());
			d.options = availT;
			d.min = tRem.need;
			d.max = tRem.cap;
			d.allowEmpty = false;
			const ans = await askDecision(d);
			if (!ans || ans.indices.length < tRem.need) return fail();
			if (!applyPicks("target", availT, ans.indices)) return fail();
			optionalTargets = false;
			continue;
		}

		// 可选目标
		if (optionalTargets && !tRange.auto && availT.length && tRem.cap > 0) {
			optionalTargets = false;
			const d = makeDecision(event, player, "你还可以额外选择一些目标（也可以不选）。请决定是否选择以及选谁", selectedCardsContext());
			d.options = availT;
			d.min = 0;
			d.max = tRem.cap;
			d.allowEmpty = true;
			const ans = await askDecision(d);
			if (!ans) return fail();
			if (ans.indices.length > 0) {
				if (!applyPicks("target", availT, ans.indices)) return fail();
				continue;
			}
		}

		if (safeCheck()) {
			try {
				ui.click.ok();
				delete event._llmIntroducedSkill;
				return "handled";
			} catch (err) {
				debugLog("ui.click.ok (use) failed:", err);
				return fail();
			}
		}
		return fail();
	}
	return fail();
}

/** chooseCard / chooseToDiscard / chooseToGive：多选卡牌后确定。 */
async function handleCard(event, player) {
	if (event.processAI) return "fallback";
	const range = effectiveRange(event, "selectCard", "cardRequired");
	if (range.auto) return "fallback";
	const avail = collectCardOptions();
	const sel = ui.selected.cards.length;
	const rem = remainingRange(range, sel, avail.length);
	if (!avail.length || rem.cap <= 0 || rem.need > rem.cap) return "fallback";

	const title =
		event.name === "chooseToDiscard"
			? "请选择要弃置的牌"
			: event.name === "chooseToGive"
				? `请选择要交给${event.target ? " " + playerDisplayName(event.target) : "其他角色"}的牌`
				: "请选择卡牌";

	const d = makeDecision(event, player, title, selectedCardsContext());
	d.options = avail;
	d.min = rem.need;
	d.max = rem.cap;
	d.allowEmpty = rem.need === 0;
	d.allowCancel = !event.forced;
	const ans = await askDecision(d);
	if (!ans) return fallback(event, false);
	if (ans.cancel) return cancelFlow(event);
	if (ans.indices.length > 0) {
		if (!applyPicks("card", avail, ans.indices)) return fallback(event, false);
	}
	if (safeCheck()) {
		try {
			ui.click.ok();
			return "handled";
		} catch (err) {
			debugLog("ui.click.ok (card) failed:", err);
		}
	}
	return fallback(event, false);
}

/** chooseTarget：选目标后确定。 */
async function handleTarget(event, player) {
	if (event.processAI) return "fallback";
	const range = effectiveRange(event, "selectTarget", "targetRequired");
	if (range.auto) return "fallback";
	const avail = collectTargetOptions(player);
	const sel = ui.selected.targets.length;
	const rem = remainingRange(range, sel, avail.length);
	if (!avail.length || rem.cap <= 0 || rem.need > rem.cap) return "fallback";

	const d = makeDecision(event, player, "请选择目标", selectedCardsContext());
	d.options = avail;
	d.min = rem.need;
	d.max = rem.cap;
	d.allowEmpty = rem.need === 0;
	d.allowCancel = !event.forced;
	const ans = await askDecision(d);
	if (!ans) return fallback(event, false);
	if (ans.cancel) return cancelFlow(event);
	if (ans.indices.length > 0) {
		if (!applyPicks("target", avail, ans.indices)) return fallback(event, false);
	}
	if (safeCheck()) {
		try {
			ui.click.ok();
			return "handled";
		} catch (err) {
			debugLog("ui.click.ok (target) failed:", err);
		}
	}
	return fallback(event, false);
}

/** chooseCardTarget：先选牌，再选目标。 */
async function handleCardTarget(event, player) {
	if (event.processAI) return "fallback";
	safeCheck();
	const hasCardFilter = typeof event.filterCard === "function";
	const hasTargetFilter = typeof event.filterTarget === "function";
	const cRange = hasCardFilter
		? effectiveRange(event, "selectCard", "cardRequired")
		: { min: 0, max: 0, auto: true };
	const tRange = hasTargetFilter
		? effectiveRange(event, "selectTarget", "targetRequired")
		: { min: 0, max: 0, auto: true };
	if (cRange.auto && tRange.auto) return "fallback";

	if (!cRange.auto) {
		const availC = collectCardOptions();
		const selC = ui.selected.cards.length;
		const remC = remainingRange(cRange, selC, availC.length);
		const canAsk = availC.length > 0 && remC.cap > 0 && (remC.need > 0 || cRange.max > selC);
		if (canAsk && remC.need <= remC.cap) {
			const d = makeDecision(event, player, "请选择要使用的牌", selectedCardsContext());
			d.options = availC;
			d.min = remC.need;
			d.max = remC.cap;
			d.allowEmpty = remC.need === 0;
			d.allowCancel = !event.forced;
			const ans = await askDecision(d);
			if (!ans) return fallback(event, false);
			if (ans.cancel) return cancelFlow(event);
			if (ans.indices.length > 0) {
				if (!applyPicks("card", availC, ans.indices)) return fallback(event, false);
			} else if (remC.need > 0) {
				return fallback(event, false);
			}
		} else if (remC.need > 0) {
			return "fallback";
		}
	}

	safeCheck();

	if (!tRange.auto) {
		const availT = collectTargetOptions(player);
		const selT = ui.selected.targets.length;
		const remT = remainingRange(tRange, selT, availT.length);
		const canAsk = availT.length > 0 && remT.cap > 0 && (remT.need > 0 || tRange.max > selT);
		if (canAsk && remT.need <= remT.cap) {
			const d = makeDecision(event, player, "请选择目标", selectedCardsContext());
			d.options = availT;
			d.min = remT.need;
			d.max = remT.cap;
			d.allowEmpty = remT.need === 0;
			d.allowCancel = !event.forced;
			const ans = await askDecision(d);
			if (!ans) return fallback(event, false);
			if (ans.cancel) return cancelFlow(event);
			if (ans.indices.length > 0) {
				if (!applyPicks("target", availT, ans.indices)) return fallback(event, false);
			} else if (remT.need > 0) {
				return fallback(event, false);
			}
		} else if (remT.need > 0) {
			return "fallback";
		}
	}

	if (safeCheck()) {
		try {
			ui.click.ok();
			try {
				event._aiexclude.length = 0;
			} catch {}
			return "handled";
		} catch (err) {
			debugLog("ui.click.ok (cardTarget) failed:", err);
		}
	}
	return fallback(event, false);
}

/** chooseButton / choosePlayerCard / discardPlayerCard / gainPlayerCard：按钮多选。 */
async function handleButton(event, player) {
	if (event.processAI) return "fallback";
	const range = effectiveRange(event, "selectButton", "buttonRequired");
	if (range.auto) return "fallback";
	const avail = collectButtonOptions(event);
	const sel = ui.selected.buttons.length;
	const rem = remainingRange(range, sel, avail.length);
	if (!avail.length || rem.cap <= 0 || rem.need > rem.cap) return "fallback";

	const title =
		event.name === "choosePlayerCard"
			? "请选择要查看/获得的牌（对方暗置的手牌只能按编号选择）"
			: event.name === "discardPlayerCard"
				? "请选择要弃置的牌"
				: event.name === "gainPlayerCard"
					? "请选择要获得的牌"
					: "请从下列按钮/选项中做出选择";

	const d = makeDecision(event, player, title, selectedCardsContext());
	d.options = avail;
	d.min = rem.need;
	d.max = rem.cap;
	d.allowEmpty = rem.need === 0;
	d.allowCancel = !event.forced;
	const ans = await askDecision(d);
	if (!ans) return fallback(event, false);
	if (ans.cancel) return cancelFlow(event);
	if (ans.indices.length > 0) {
		if (!applyPicks("button", avail, ans.indices)) return fallback(event, false);
	}
	if (safeCheck()) {
		try {
			ui.click.ok();
			return "handled";
		} catch (err) {
			debugLog("ui.click.ok (button) failed:", err);
		}
	}
	return fallback(event, false);
}

/** chooseButtonTarget：先选按钮，再选目标。 */
async function handleButtonTarget(event, player) {
	if (event.processAI) return "fallback";
	safeCheck();
	const bRange = effectiveRange(event, "selectButton", "buttonRequired");
	const tRange = effectiveRange(event, "selectTarget", "targetRequired");
	if (bRange.auto && tRange.auto) return "fallback";

	if (!bRange.auto) {
		const availB = collectButtonOptions(event);
		const selB = ui.selected.buttons.length;
		const remB = remainingRange(bRange, selB, availB.length);
		const canAsk = availB.length > 0 && remB.cap > 0 && (remB.need > 0 || bRange.max > selB);
		if (canAsk && remB.need <= remB.cap) {
			const d = makeDecision(event, player, "请从下列按钮/选项中做出选择", selectedCardsContext());
			d.options = availB;
			d.min = remB.need;
			d.max = remB.cap;
			d.allowEmpty = remB.need === 0;
			d.allowCancel = !event.forced;
			const ans = await askDecision(d);
			if (!ans) return fallback(event, false);
			if (ans.cancel) return cancelFlow(event);
			if (ans.indices.length > 0) {
				if (!applyPicks("button", availB, ans.indices)) return fallback(event, false);
			} else if (remB.need > 0) {
				return fallback(event, false);
			}
		} else if (remB.need > 0) {
			return "fallback";
		}
	}

	safeCheck();

	if (!tRange.auto) {
		const availT = collectTargetOptions(player);
		const selT = ui.selected.targets.length;
		const remT = remainingRange(tRange, selT, availT.length);
		const canAsk = availT.length > 0 && remT.cap > 0 && (remT.need > 0 || tRange.max > selT);
		if (canAsk && remT.need <= remT.cap) {
			const d = makeDecision(event, player, "请选择目标", selectedCardsContext());
			d.options = availT;
			d.min = remT.need;
			d.max = remT.cap;
			d.allowEmpty = remT.need === 0;
			d.allowCancel = !event.forced;
			const ans = await askDecision(d);
			if (!ans) return fallback(event, false);
			if (ans.cancel) return cancelFlow(event);
			if (ans.indices.length > 0) {
				if (!applyPicks("target", availT, ans.indices)) return fallback(event, false);
			} else if (remT.need > 0) {
				return fallback(event, false);
			}
		} else if (remT.need > 0) {
			return "fallback";
		}
	}

	if (safeCheck()) {
		try {
			ui.click.ok();
			return "handled";
		} catch (err) {
			debugLog("ui.click.ok (buttonTarget) failed:", err);
		}
	}
	return fallback(event, false);
}

/** chooseControl：把选项交给模型，覆盖 event.ai 让原步骤按我们的选择继续。 */
async function applyControl(event, player) {
	if (event.processAI) return;
	const controls = Array.isArray(event.controls) ? event.controls.slice() : [];
	if (!controls.length) return;
	const options = controls.map((c) => ({ kind: "control", name: c, text: controlText(c) }));
	const d = makeDecision(event, player, "请从下列控制项中选择一项", selectedCardsContext());
	d.options = options;
	d.min = 1;
	d.max = 1;
	d.allowEmpty = false;
	d.allowCancel = false;
	const ans = await askDecision(d);
	if (!ans || ans.cancel || ans.indices.length !== 1) return;
	const chosen = controls[ans.indices[0]];
	if (chosen === undefined) return;
	event.ai = () => chosen;
	if (history.length) history[history.length - 1].pickedControl = String(chosen);
}

/** chooseBool：回答 true / false，覆盖 event.ai 由原函数完成剩下的流程。 */
async function applyBool(event, player) {
	const d = makeDecision(event, player, cleanText(event.prompt || "请回答下面的问题"), selectedCardsContext());
	d.bool = true;
	const ans = await askDecision(d);
	if (!ans || ans.bool === undefined) return;
	event.ai = () => ans.bool;
	if (history.length) history[history.length - 1].pickedBool = ans.bool;
}

/* ============================================================================
 * 接管的事件
 * ========================================================================== */

const EVENT_KINDS = {
	chooseToUse: "use",
	chooseToRespond: "use",
	chooseCard: "card",
	chooseToDiscard: "card",
	chooseToGive: "card",
	chooseTarget: "target",
	chooseCardTarget: "cardTarget",
	chooseButton: "button",
	chooseButtonTarget: "buttonTarget",
	choosePlayerCard: "button",
	discardPlayerCard: "button",
	gainPlayerCard: "button",
	chooseControl: "control",
};

/** 该玩家/事件是否应当由 LLM 接管。 */
function isEligible(player, event) {
	if (!player || !event) return false;
	if (Date.now() < disabledUntil) return false;
	const cfg = readConfig();
	if (!cfg.enabled) return false;
	if (!cfg.baseURL) return false;
	if (game.online || _status.connectMode || _status.video) return false;
	try {
		if (typeof event.isMine === "function" && event.isMine()) return false;
		if (typeof event.isOnline === "function" && event.isOnline()) return false;
	} catch {}
	if (typeof player.isMine === "function" && player.isMine()) return false;
	if (player.isMad && player.isMad()) return false;
	if (player.isDead && player.isDead()) return false;
	try {
		if (!(game.players || []).includes(player)) return false;
	} catch {
		return false;
	}
	const seats = String(cfg.seats || "all").trim().toLowerCase();
	if (seats && seats !== "all" && seats !== "*") {
		const seat = seatOf(player);
		if (seat <= 0) return false;
		if (seats === "opponents" || seats === "others" || seats === "对手") {
			if (player === game.me) return false;
		} else {
			const allow = seats
				.split(/[,\s;，、|]+/)
				.map((x) => parseInt(x, 10))
				.filter((n) => Number.isFinite(n) && n > 0);
			if (!allow.includes(seat)) return false;
		}
	}
	return true;
}

async function dispatchEvent(event, player, kind) {
	if (!isEligible(player, event)) return "fallback";
	if (event.finished) return "fallback";
	switch (kind) {
		case "use":
			return await handleUse(event, player);
		case "card":
			return await handleCard(event, player);
		case "target":
			return await handleTarget(event, player);
		case "cardTarget":
			return await handleCardTarget(event, player);
		case "button":
			return await handleButton(event, player);
		case "buttonTarget":
			return await handleButtonTarget(event, player);
		default:
			return "fallback";
	}
}

function wrapStep(orig, eventName, kind) {
	if (kind === "control") {
		return async function llmControlStep(event, trigger, player) {
			const p = player || event.player;
			if (event.result === "ai" && isEligible(p, event)) {
				try {
					await applyControl(event, p);
				} catch (err) {
					debugLog("applyControl:", err);
				}
			}
			return orig.apply(this, arguments);
		};
	}
	return async function llmWrappedStep(event, trigger, player) {
		const p = player || event.player;
		if (event.result === "ai" && isEligible(p, event)) {
			let outcome = "fallback";
			try {
				outcome = await dispatchEvent(event, p, kind);
			} catch (err) {
				debugLog("dispatchEvent:", err);
				stats.lastError = String(err?.message || err);
				outcome = "fallback";
				try {
					rollbackSelection(event, false);
				} catch {}
			}
			if (outcome === "skip") return;
			// outcome === "fallback"：继续执行原 AI 步骤（内置 AI）。
			// outcome === "handled"：event.result 已不是 "ai"，原步骤中的 AI 分支会跳过，
			// 但继续执行原步骤剩余逻辑（关闭界面、目标高亮、callback、resume 等）。
		}
		return orig.apply(this, arguments);
	};
}

function wrapArrayEvent(name, kind) {
	const content = lib?.element?.content;
	if (!content) return false;
	const steps = content[name];
	if (!Array.isArray(steps)) {
		console.warn(`[LLM-AI] 未找到事件内容数组：${name}`);
		return false;
	}
	let wrapped = 0;
	for (let i = 0; i < steps.length; i++) {
		const orig = steps[i];
		if (typeof orig !== "function") continue;
		let src = "";
		try {
			src = Function.prototype.toString.call(orig);
		} catch {
			continue;
		}
		let match = false;
		if (kind === "control") {
			match = src.includes("event.ai(") && src.includes("event.controls");
		} else {
			match = src.includes("ai.basic.choose");
		}
		if (!match) continue;
		steps[i] = wrapStep(orig, name, kind);
		wrapped++;
	}
	if (!wrapped) console.warn(`[LLM-AI] 事件 ${name} 中未找到 AI 分支步骤（游戏版本可能不兼容）`);
	return wrapped > 0;
}

function wrapBoolEvent() {
	const content = lib?.element?.content;
	if (!content) return false;
	const orig = content.chooseBool;
	if (typeof orig !== "function" || orig.__llmWrapped) return false;
	const wrapped = async function llmChooseBool(event, trigger, player) {
		const p = player || event.player;
		if (isEligible(p, event)) {
			try {
				const hasPrompt = !!(event.prompt || event.prompt2);
				const hasAi = typeof event.ai === "function";
				if (hasPrompt || hasAi) await applyBool(event, p);
			} catch (err) {
				debugLog("applyBool:", err);
			}
		}
		return orig.call(this, event, trigger, player);
	};
	wrapped.__llmWrapped = true;
	content.chooseBool = wrapped;
	return true;
}

/* ============================================================================
 * 设置面板
 * ========================================================================== */

function endpointPreview(values) {
	const base = normalizeBaseURL(values.baseURL);
	if (!base) return "（尚未填写 Base URL）";
	if (values.useProxy) {
		const proxy = normalizeProxyURL(values.proxyURL);
		return `实际请求：${proxy || "（未填写代理地址）"}/chat/completions\n上游地址：${base}\n由本机 llm-server.mjs 转发，避免浏览器跨域（CORS）限制。`;
	}
	return `实际请求：${base}/chat/completions\n浏览器直连上游。若上游不允许跨域（CORS），请改用代理模式。`;
}

function formValues(root) {
	const q = (sel) => root.querySelector(sel);
	return {
		enabled: !!q("#llm-enabled")?.checked,
		baseURL: q("#llm-base")?.value || "",
		apiKey: q("#llm-key")?.value || "",
		model: q("#llm-model")?.value || "",
		useProxy: !!q("#llm-proxy")?.checked,
		proxyURL: q("#llm-proxy-url")?.value || "",
		temperature: Number(q("#llm-temp")?.value),
		maxTokens: Math.round(Number(q("#llm-maxtok")?.value)),
		timeoutMs: Math.round(Number(q("#llm-timeout")?.value)),
		seats: q("#llm-seats")?.value || "all",
		recentLog: Math.round(Number(q("#llm-recent")?.value)),
		showThinking: !!q("#llm-thinking")?.checked,
		showReasoning: !!q("#llm-reasoning")?.checked,
		extraPrompt: q("#llm-extra")?.value || "",
		extraBody: q("#llm-body")?.value || "",
	};
}

function fillForm(root, v) {
	const q = (sel) => root.querySelector(sel);
	q("#llm-enabled").checked = !!v.enabled;
	q("#llm-base").value = v.baseURL || "";
	q("#llm-key").value = v.apiKey || "";
	q("#llm-model").value = v.model || "";
	q("#llm-proxy").checked = !!v.useProxy;
	q("#llm-proxy-url").value = v.proxyURL || "";
	q("#llm-temp").value = v.temperature ?? "";
	q("#llm-maxtok").value = v.maxTokens ?? "";
	q("#llm-timeout").value = v.timeoutMs ?? "";
	q("#llm-seats").value = v.seats || "all";
	q("#llm-recent").value = v.recentLog ?? "";
	q("#llm-thinking").checked = !!v.showThinking;
	q("#llm-reasoning").checked = !!v.showReasoning;
	q("#llm-extra").value = v.extraPrompt || "";
	q("#llm-body").value = v.extraBody || "";
	const modelSelect = q("#llm-model-select");
	if (modelSelect) modelSelect.innerHTML = '<option value="">— 请选择模型 —</option>';
	const modelSelectRow = q("#llm-model-select-row");
	if (modelSelectRow) modelSelectRow.style.display = "none";
}

function openSettingsDialog() {
	if (typeof document === "undefined") return;
	const old = document.getElementById("llm-ai-settings-overlay");
	if (old) old.remove();

	const overlay = document.createElement("div");
	overlay.id = "llm-ai-settings-overlay";
	overlay.innerHTML = `<style>
/* 游戏全局样式里有 div{display:inline-block;position:absolute;transition:all .5s}（layout.css），
   会作用到 append 到 body 的弹窗里的所有 div，导致表单元素叠在一起。这里用更高优先级重置。 */
#llm-ai-settings-overlay div{position:static;display:block;transition:none;box-sizing:border-box;}
#llm-ai-settings-overlay label,#llm-ai-settings-overlay input,#llm-ai-settings-overlay textarea,#llm-ai-settings-overlay button,#llm-ai-settings-overlay select,#llm-ai-settings-overlay code{position:static;transition:none;box-sizing:border-box;}
#llm-ai-settings-overlay{position:fixed;inset:0;z-index:2147483640;background:rgba(0,0,0,.62);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Microsoft YaHei","PingFang SC",sans-serif;transition:none;}
#llm-ai-settings-overlay .llm-panel{width:min(720px,94vw);max-height:92vh;overflow:auto;background:#25272d;color:#e9e9ee;border:1px solid #4c4f59;border-radius:12px;box-shadow:0 18px 60px rgba(0,0,0,.6);padding:18px 20px 16px;box-sizing:border-box;}
#llm-ai-settings-overlay h2{margin:0 0 4px;font-size:19px;color:#ffe9a8;font-weight:600;}
#llm-ai-settings-overlay .llm-sub{font-size:12px;line-height:1.6;color:#aab0bd;margin-bottom:12px;}
#llm-ai-settings-overlay .llm-row{display:flex;align-items:center;gap:10px;margin:8px 0;}
#llm-ai-settings-overlay .llm-row>label{flex:0 0 160px;font-size:13px;color:#d9dce4;}
#llm-ai-settings-overlay input[type=text],#llm-ai-settings-overlay input[type=password],#llm-ai-settings-overlay input[type=number],#llm-ai-settings-overlay textarea{flex:1 1 auto;min-width:0;background:#1a1c21;color:#f2f2f2;border:1px solid #4a4e59;border-radius:6px;padding:7px 9px;font-size:13px;font-family:inherit;outline:none;box-sizing:border-box;}
#llm-ai-settings-overlay input:focus,#llm-ai-settings-overlay textarea:focus,#llm-ai-settings-overlay select:focus{border-color:#e6c26b;}
#llm-ai-settings-overlay select{flex:1 1 auto;min-width:0;background:#1a1c21;color:#f2f2f2;border:1px solid #4a4e59;border-radius:6px;padding:7px 9px;font-size:13px;font-family:inherit;outline:none;box-sizing:border-box;}
#llm-ai-settings-overlay .llm-row>button{flex:0 0 auto;white-space:nowrap;padding:7px 12px;}
#llm-ai-settings-overlay textarea{min-height:58px;resize:vertical;line-height:1.5;}
#llm-ai-settings-overlay .llm-check{display:flex;align-items:flex-start;gap:8px;margin:8px 0;font-size:13px;line-height:1.5;}
#llm-ai-settings-overlay .llm-check input{margin-top:2px;flex:0 0 auto;}
#llm-ai-settings-overlay .llm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px 14px;margin:8px 0;}
#llm-ai-settings-overlay .llm-cell{display:flex;align-items:center;gap:8px;}
#llm-ai-settings-overlay .llm-cell label{flex:0 0 108px;font-size:12px;color:#c9cedb;}
#llm-ai-settings-overlay .llm-hint{font-size:12px;line-height:1.6;color:#aab0bd;margin:6px 0 10px;padding:8px 10px;background:#1b1d22;border:1px dashed #3f4350;border-radius:8px;white-space:pre-wrap;word-break:break-all;}
#llm-ai-settings-overlay .llm-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:14px;}
#llm-ai-settings-overlay .llm-footer{position:sticky;bottom:0;z-index:3;margin:10px -20px 0;padding:8px 20px 2px;background:#25272d;border-top:1px solid #3a3d46;box-shadow:0 -8px 16px rgba(0,0,0,.25);}
#llm-ai-settings-overlay button{cursor:pointer;border-radius:7px;border:1px solid #555a66;background:#343842;color:#f0f0f3;padding:8px 16px;font-size:13px;font-family:inherit;}
#llm-ai-settings-overlay button.llm-primary{background:#c99a3c;border-color:#e1b45d;color:#1d1607;font-weight:600;}
#llm-ai-settings-overlay button:disabled{opacity:.55;cursor:default;}
#llm-ai-settings-overlay .llm-status{font-size:12.5px;line-height:1.6;margin-top:10px;min-height:18px;white-space:pre-wrap;word-break:break-word;}
#llm-ai-settings-overlay .llm-status.ok{color:#96e6a1;}
#llm-ai-settings-overlay .llm-status.err{color:#ff9b9b;}
#llm-ai-settings-overlay .llm-status.info{color:#b9c6e6;}
#llm-ai-settings-overlay .llm-small{font-size:12px;color:#8e94a2;line-height:1.5;}
#llm-ai-settings-overlay code{background:#1b1d22;padding:1px 5px;border-radius:4px;color:#f0d59a;font-size:12px;}
</style>
<div class="llm-panel" role="dialog" aria-modal="true" aria-label="LLM 对战设置">
  <h2>🤖 LLM 对战设置</h2>
  <div class="llm-sub">通过 OpenAI 兼容协议（POST /chat/completions）让大模型接管 AI 玩家的出牌、选牌、选目标、响应、按钮与是非判断。配置只保存在本机游戏存储中。</div>

  <div class="llm-check"><input type="checkbox" id="llm-enabled"><label for="llm-enabled"><b>启用 LLM AI</b>（保存后立即生效；关闭时全部使用游戏内置 AI）</label></div>

  <div class="llm-row"><label for="llm-base">API 地址（Base URL）</label><input type="text" id="llm-base" spellcheck="false" placeholder="https://api.openai.com/v1"></div>
  <div class="llm-small" style="margin-left:170px;margin-top:-3px;">填到 <code>/v1</code> 这一级即可，例如 <code>https://api.deepseek.com/v1</code>、<code>https://api.moonshot.cn/v1</code>、<code>http://127.0.0.1:11434/v1</code>（Ollama）。<code>/chat/completions</code> 会自动补上。填好地址、Key 后可点下面的“获取模型”。</div>
  <div class="llm-row"><label for="llm-key">API Key</label><input type="password" id="llm-key" spellcheck="false" autocomplete="off" placeholder="sk-...（本地无鉴权服务可留空）"></div>
  <div class="llm-row"><label for="llm-model">模型</label><input type="text" id="llm-model" spellcheck="false" placeholder="gpt-4o-mini"><button id="llm-fetch-models" type="button" title="请求 GET {BaseURL}/models 并列出服务商返回的模型">获取模型</button></div>
  <div class="llm-row" id="llm-model-select-row" style="display:none;"><label for="llm-model-select">可选模型</label><select id="llm-model-select"><option value="">— 请选择模型 —</option></select></div>
  <div class="llm-small" style="margin-left:170px;margin-top:-3px;">模型名必须与上面的服务商匹配。例如阿里云百炼 / Token Plan 需要填写套餐内支持的模型 ID（常见如 <code>qwen-plus</code>、<code>qwen3-max</code>，具体以控制台为准），不能填 <code>gpt-4o-mini</code> 这类 OpenAI 模型名。</div>

  <div class="llm-check"><input type="checkbox" id="llm-proxy"><label for="llm-proxy"><b>通过本机 llm-server.mjs 代理转发</b>（推荐，可避免浏览器 CORS 限制；需先在项目目录运行 <code>node llm-server.mjs</code>）</label></div>
  <div class="llm-row"><label for="llm-proxy-url">代理地址</label><input type="text" id="llm-proxy-url" spellcheck="false" placeholder="http://127.0.0.1:8787/llm-proxy"></div>

  <div class="llm-grid">
    <div class="llm-cell"><label for="llm-temp">温度（&lt;0 省略）</label><input type="number" id="llm-temp" step="0.05" min="-1" max="2"></div>
    <div class="llm-cell"><label for="llm-maxtok">最大输出 tokens</label><input type="number" id="llm-maxtok" step="16" min="0"></div>
    <div class="llm-cell"><label for="llm-timeout">超时（毫秒）</label><input type="number" id="llm-timeout" step="1000" min="3000" max="600000"></div>
    <div class="llm-cell"><label for="llm-recent">附带最近日志条数</label><input type="number" id="llm-recent" step="1" min="0" max="60"></div>
  </div>
  <div class="llm-small">若使用会返回 reasoning_content 的思考模型（如 DeepSeek-R1、QwQ、带 thinking 的 Qwen），请把“最大输出 tokens”调到 2048 以上：思考 tokens 也计入该额度，过小会导致最终回答为空。遇到 finish_reason=length 且最终内容为空时，程序会自动提高一次 max_tokens 重试。</div>
  <div class="llm-row"><label for="llm-seats">接管的座位</label><input type="text" id="llm-seats" spellcheck="false" placeholder="all / opponents / 2,3,5"></div>
  <div class="llm-small" style="margin-left:170px;margin-top:-3px;"><code>all</code> = 所有 AI 座位（打开“托管”时也包含玩家座位）；<code>opponents</code> = 除玩家座位外的所有 AI；也可以填 1 起始的座位号，例如 <code>2,3,5</code>。</div>

  <div class="llm-check"><input type="checkbox" id="llm-thinking"><label for="llm-thinking">在界面顶部显示“🤖 x号位 思考中…”</label></div>
  <div class="llm-check"><input type="checkbox" id="llm-reasoning"><label for="llm-reasoning"><b>显示 AI 思考内容</b>（在窗口顶部浮层显示模型返回的 reasoning_content / &lt;think&gt; 内容与决策理由；最多保留最近 2 条，过长会截断。模型不返回思考内容时只显示决策理由）</label></div>

  <div class="llm-row" style="align-items:flex-start;"><label for="llm-extra" style="padding-top:6px;">附加策略提示（可选）</label><textarea id="llm-extra" placeholder="例如：优先集火主公；保留桃；不要攻击队友。会追加到系统提示词后。"></textarea></div>
  <div class="llm-row" style="align-items:flex-start;"><label for="llm-body" style="padding-top:6px;">附加请求参数 JSON（可选）</label><textarea id="llm-body" placeholder='例如：{"top_p":0.9,"presence_penalty":0} 或 {"max_completion_tokens":1024}'></textarea></div>
  <div class="llm-small">某些模型不支持 temperature 或 max_tokens 时，可把对应项留空（或填 -1 / 0）以省略；再在“附加请求参数”里填供应商专属字段（会合并进请求体，可能覆盖默认字段）。</div>

  <div class="llm-hint" id="llm-endpoint"></div>
  <div class="llm-footer">
    <div class="llm-actions">
      <button class="llm-primary" id="llm-save">保存</button>
      <button id="llm-test">测试连接</button>
      <button id="llm-reset">恢复默认值</button>
      <button id="llm-close">关闭</button>
      <span class="llm-small" id="llm-conn"></span>
    </div>
    <div class="llm-status" id="llm-status"></div>
    <div class="llm-small" style="margin-top:8px;">若一直回退到内置 AI，请先点“测试连接”查看报错。常见原因：代理未启动、API Key 无效、模型名错误、余额不足或上游不允许跨域。连续失败 4 次会暂停 LLM 60 秒，然后自动恢复。调试可在浏览器控制台查看 <code>window.nonameLLM.stats</code> 与 <code>window.nonameLLM.history</code>。</div>
  </div>
</div>`;
	document.body.appendChild(overlay);

	const $ = (sel) => overlay.querySelector(sel);
	const endpointNode = $("#llm-endpoint");
	const statusNode = $("#llm-status");
	const connNode = $("#llm-conn");
	const setStatus = (text, type) => {
		statusNode.textContent = text || "";
		statusNode.className = "llm-status" + (type ? " " + type : "");
	};
	const updatePreview = () => {
		endpointNode.textContent = endpointPreview(formValues(overlay));
	};
	const close = () => overlay.remove();

	const current = readConfig();
	fillForm(overlay, current);
	updatePreview();
	connNode.textContent = current.enabled ? "当前：已启用" : "当前：未启用";
	overlay.addEventListener("input", updatePreview);
	overlay.addEventListener("change", updatePreview);
	$("#llm-close").onclick = close;
	overlay.addEventListener("keydown", (e) => {
		if (e.key === "Escape") close();
	});

	// 模型列表下拉框 → 自动填入模型栏
	$("#llm-model-select").onchange = function () {
		if (this.value) $("#llm-model").value = this.value;
		updatePreview();
	};
	$("#llm-model").addEventListener("input", function () {
		const sel = $("#llm-model-select");
		if (!sel || !sel.options.length) return;
		const v = this.value.trim();
		sel.value = Array.from(sel.options).some((o) => o.value === v) ? v : "";
	});
	// 改 Base URL 时隐藏旧的模型列表，避免选到上一个服务商的模型
	$("#llm-base").addEventListener("input", () => {
		const row = $("#llm-model-select-row");
		if (row) row.style.display = "none";
	});

	$("#llm-fetch-models").onclick = async () => {
		const btn = $("#llm-fetch-models");
		const values = formValues(overlay);
		const base = normalizeBaseURL(values.baseURL);
		if (!base) {
			setStatus("请先填写 API 地址（Base URL）。", "err");
			return;
		}
		const proxy = normalizeProxyURL(values.proxyURL);
		if (values.useProxy && !proxy) {
			setStatus("已开启代理模式，请先填写代理地址；或取消勾选代理改用直连。", "err");
			return;
		}
		const sel = $("#llm-model-select");
		const row = $("#llm-model-select-row");
		sel.innerHTML = '<option value="">— 请选择模型 —</option>';
		row.style.display = "none";
		btn.disabled = true;
		setStatus("正在请求 GET /models 获取模型列表……", "info");
		try {
			const models = await listModels({
				baseURL: base,
				apiKey: String(values.apiKey || "").trim(),
				useProxy: !!values.useProxy,
				proxyURL: proxy,
				timeoutMs: Math.max(15000, Math.min(600000, Number(values.timeoutMs) || 30000)),
			});
			sel.innerHTML = '<option value="">— 请选择模型 —</option>';
			for (const model of models) {
				const opt = document.createElement("option");
				opt.value = model;
				opt.textContent = model;
				sel.appendChild(opt);
			}
			row.style.display = "flex";
			const input = $("#llm-model");
			const currentModel = String(input.value || "").trim();
			if (!currentModel) {
				input.value = models[0];
				sel.value = models[0];
				setStatus(`✅ 获取到 ${models.length} 个模型，已自动填入第一个：${models[0]}。可在“可选模型”下拉菜单中更换。`, "ok");
			} else if (models.includes(currentModel)) {
				sel.value = currentModel;
				setStatus(`✅ 获取到 ${models.length} 个模型；当前模型已在列表中，可在“可选模型”下拉菜单中更换。`, "ok");
			} else {
				sel.value = "";
				setStatus(`✅ 获取到 ${models.length} 个模型。当前填写的模型不在列表中，请从“可选模型”下拉菜单选择。`, "ok");
			}
		} catch (err) {
			let msg = String(err?.message || err);
			if (/HTTP (404|405)/.test(msg) || /not found|不支持/i.test(msg)) {
				msg += "（部分服务商不提供 GET /models，可直接手动填写模型名）";
			}
			setStatus("❌ 获取模型失败：" + msg, "err");
		} finally {
			btn.disabled = false;
		}
	};

	$("#llm-reset").onclick = () => {
		fillForm(overlay, { ...DEFAULTS });
		updatePreview();
		setStatus("已填入默认值（尚未保存）。", "info");
	};

	$("#llm-test").onclick = async () => {
		const btn = $("#llm-test");
		const values = formValues(overlay);
		const cfg = {
			...readConfig(),
			...values,
			baseURL: normalizeBaseURL(values.baseURL),
			proxyURL: normalizeProxyURL(values.proxyURL),
			model: String(values.model || "").trim(),
			timeoutMs: Math.max(3000, Math.min(600000, Number(values.timeoutMs) || 30000)),
		};
		if (!cfg.baseURL) {
			setStatus("请先填写 API 地址（Base URL）。", "err");
			return;
		}
		if (!cfg.model) {
			setStatus("请先填写模型名称。", "err");
			return;
		}
		btn.disabled = true;
		setStatus("正在发送测试请求……", "info");
		try {
			const result = await requestChat(
				[
					{ role: "system", content: "You are a connectivity test. Reply with JSON only." },
					{ role: "user", content: '请只输出 {"ok":true,"note":"pong"} 这个 JSON，不要输出其他任何文字。' },
				],
				{ ...cfg, maxTokens: 48, temperature: 0 },
				{ thinkingLabel: "测试连接中…", timeoutMs: cfg.timeoutMs, maxTokens: 48, temperature: 0 }
			);
			setStatus("✅ 连接成功。模型回复：" + truncateText(result.content, 200), "ok");
		} catch (err) {
			setStatus("❌ 连接失败：" + String(err?.message || err), "err");
		} finally {
			btn.disabled = false;
		}
	};

	$("#llm-save").onclick = () => {
		const values = formValues(overlay);
		const base = normalizeBaseURL(values.baseURL);
		const model = String(values.model || "").trim();
		if (values.enabled && !base) {
			setStatus("启用 LLM AI 前必须填写 API 地址（Base URL）。", "err");
			return;
		}
		if (values.enabled && !model) {
			setStatus("启用 LLM AI 前必须填写模型名称。", "err");
			return;
		}
		if (values.enabled && values.useProxy && !normalizeProxyURL(values.proxyURL)) {
			setStatus("已开启代理模式，请填写代理地址；或取消勾选代理改用直连。", "err");
			return;
		}
		let extraBody = values.extraBody;
		if (extraBody && extraBody.trim()) {
			try {
				const parsed = JSON.parse(extraBody);
				if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("必须是 JSON 对象");
			} catch (err) {
				setStatus("附加请求参数不是合法的 JSON 对象：" + (err?.message || err), "err");
				return;
			}
		}
		const save = (key, value) => {
			try {
				game.saveConfig(key, value);
			} catch (err) {
				console.warn("[LLM-AI] saveConfig 失败:", key, err);
			}
		};
		const temperature = Number(values.temperature);
		const maxTokens = Number(values.maxTokens);
		const timeoutMs = Number(values.timeoutMs);
		const recentLog = Number(values.recentLog);
		save(CFG.enabled, !!values.enabled);
		save(CFG.baseURL, base);
		save(CFG.apiKey, String(values.apiKey || "").trim());
		save(CFG.model, model);
		save(CFG.useProxy, !!values.useProxy);
		save(CFG.proxyURL, normalizeProxyURL(values.proxyURL));
		save(CFG.temperature, Number.isFinite(temperature) && values.temperature !== "" ? temperature : DEFAULTS.temperature);
		save(CFG.maxTokens, Number.isFinite(maxTokens) && values.maxTokens !== "" ? Math.max(0, Math.round(maxTokens)) : DEFAULTS.maxTokens);
		save(
			CFG.timeoutMs,
			Number.isFinite(timeoutMs) && values.timeoutMs !== ""
				? Math.max(3000, Math.min(600000, Math.round(timeoutMs)))
				: DEFAULTS.timeoutMs
		);
		save(CFG.seats, String(values.seats || "all").trim() || "all");
		save(
			CFG.recentLog,
			Number.isFinite(recentLog) && values.recentLog !== ""
				? Math.max(0, Math.min(60, Math.round(recentLog)))
				: DEFAULTS.recentLog
		);
		save(CFG.showThinking, !!values.showThinking);
		save(CFG.showReasoning, !!values.showReasoning);
		if (!values.showReasoning) hideThoughtPanel();
		save(CFG.extraPrompt, String(values.extraPrompt || ""));
		save(CFG.extraBody, String(extraBody || ""));
		failureStreak = 0;
		disabledUntil = 0;
		updatePreview();
		connNode.textContent = values.enabled ? "当前：已启用" : "当前：未启用";
		setStatus("✅ 已保存。配置立即生效；对局中下一位 AI 决策就会使用新配置。", "ok");
	};
}

/* ============================================================================
 * 安装
 * ========================================================================== */

function registerConfigMenu() {
	try {
		if (!lib.configMenu) {
			console.warn("[LLM-AI] lib.configMenu 不存在，无法注册设置页");
			return;
		}
		if (lib.configMenu.llm) return;
		lib.configMenu.llm = {
			name: "LLM对战",
			config: {
				llm_ai_settings: {
					name: "打开 LLM 对战设置",
					clear: true,
					intro: "配置 OpenAI 兼容的 API 地址、Key、模型与接管范围，并测试连接。点击打开设置面板。",
					onclick() {
						openSettingsDialog();
						return false;
					},
				},
				llm_ai_enabled: {
					name: "启用 LLM AI",
					init: false,
					intro: "开启后，由大模型接管 AI 玩家的出牌、选牌、目标、响应、选项与是非判断。修改后立即生效。",
				},
			},
		};
	} catch (err) {
		console.warn("[LLM-AI] registerConfigMenu:", err);
	}
}

function install() {
	if (installed) return;
	if (typeof window !== "undefined" && window.__nonameLLMInstalled) {
		// 同一页面里已经安装过另一份 LLM 模块（例如"内核补丁 + 扩展"同时存在），
		// 不能再包装一遍事件，否则会重复请求大模型。
		installed = true;
		return;
	}
	installed = true;
	if (typeof window !== "undefined") window.__nonameLLMInstalled = true;
	try {
		wrappedEvents = [];
		for (const [name, kind] of Object.entries(EVENT_KINDS)) {
			try {
				if (wrapArrayEvent(name, kind)) wrappedEvents.push(name);
			} catch (err) {
				console.warn(`[LLM-AI] 包装事件 ${name} 失败：`, err);
			}
		}
		try {
			if (wrapBoolEvent()) wrappedEvents.push("chooseBool");
		} catch (err) {
			console.warn("[LLM-AI] 包装 chooseBool 失败：", err);
		}
		registerConfigMenu();
		if (typeof window !== "undefined") window.nonameLLM = LLM;
		console.info(`[LLM-AI] 已安装，接管 ${wrappedEvents.length} 个事件：${wrappedEvents.join("、") || "（无）"}`);
	} catch (err) {
		console.warn("[LLM-AI] 安装失败：", err);
	}
}

const LLM = {
	debug: false,
	install,
	readConfig,
	// 调试/自动化测试用：当前模块内的核心对象引用（不要用于联机作弊，单机调试足够）。
	get _internals() {
		return { lib, game, get, ui, _status };
	},
	openSettings: openSettingsDialog,
	requestChat,
	listModels,
	stats,
	history,
	testConnection: async (override = {}) => {
		const merged = { ...readConfig(), ...override };
		try {
			const result = await requestChat(
				[
					{ role: "system", content: "You are a connectivity test. Reply with JSON only." },
					{ role: "user", content: '请只输出 {"ok":true} 这个 JSON，不要输出其他任何文字。' },
				],
				{ ...merged, maxTokens: 24, temperature: 0 },
				{ thinkingLabel: "测试连接中…", maxTokens: 24, temperature: 0, timeoutMs: merged.timeoutMs }
			);
			return { ok: true, content: result.content };
		} catch (err) {
			return { ok: false, error: String(err?.message || err) };
		}
	},
	resetFailureState: () => {
		failureStreak = 0;
		disabledUntil = 0;
	},
	getInfo: () => ({
		installed,
		config: readConfig(),
		stats,
		wrappedEvents: wrappedEvents.slice(),
		disabled: Date.now() < disabledUntil,
		disabledUntil,
		failureStreak,
	}),
};

export { LLM };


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
