#!/usr/bin/env node
/**
 * 无名杀 LLM 对战 · 本地静态服务器 + OpenAI 兼容协议转发代理
 *
 * 用法：
 *   node llm-server.mjs
 *   PORT=8787 node llm-server.mjs        （端口可改）
 *   HOST=127.0.0.1 node llm-server.mjs   （默认只监听本机）
 *
 * 功能：
 *   1. 托管本目录下的无名杀网页文件（默认 http://127.0.0.1:8787/）
 *   2. 提供无名杀浏览器版所需的文件系统后端接口
 *      （/checkFile、/readFile、/writeFile、/getFileList、/createDir、/removeFile、/removeDir）
 *   3. POST /llm-proxy/chat/completions —— 把游戏里的模型请求转发到
 *      请求头 X-LLM-Base 指定的上游（如 https://api.openai.com/v1 ），
 *      并原样带回上游响应，从而绕开浏览器的跨域（CORS）限制。
 *      未带 X-LLM-Base 时使用环境变量 LLM_UPSTREAM_BASE（再缺省为 OpenAI）。
 *
 * 本文件零依赖，只使用 Node.js 内置模块；Node.js >= 18 即可（推荐 20+）。
 * 本文件属于对 GPL-3.0 项目《无名杀》的修改的一部分，同样遵循 GPL-3.0。
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const DEFAULT_UPSTREAM = (process.env.LLM_UPSTREAM_BASE || "https://api.openai.com/v1").replace(/\/+$/, "");
const PROXY_PREFIX = "/llm-proxy";
const MAX_BODY = 8 * 1024 * 1024;
const FS_WRITE_MAX = 64 * 1024 * 1024;
const FS_ROUTES = new Set([
	"/checkFile",
	"/readFile",
	"/writeFile",
	"/getFileList",
	"/createDir",
	"/removeFile",
	"/removeDir",
]);
const UPSTREAM_TIMEOUT_MS = Number(process.env.LLM_PROXY_TIMEOUT_MS || 600000);

const MIME = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".cjs": "text/javascript; charset=utf-8",
	".ts": "text/typescript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".txt": "text/plain; charset=utf-8",
	".md": "text/markdown; charset=utf-8",
	".xml": "application/xml; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".bmp": "image/bmp",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".eot": "application/vnd.ms-fontobject",
	".mp3": "audio/mpeg",
	".ogg": "audio/ogg",
	".wav": "audio/wav",
	".m4a": "audio/mp4",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".wasm": "application/wasm",
	".zip": "application/zip",
};
const NO_CACHE_EXT = new Set([".html", ".htm", ".js", ".mjs", ".json", ".css", ".ts"]);

function log(...args) {
	const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
	console.log(`[${time}]`, ...args);
}

function sendJson(res, status, obj) {
	if (res.headersSent) {
		try {
			res.end();
		} catch {}
		return;
	}
	const body = JSON.stringify(obj);
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Content-Length": Buffer.byteLength(body),
		"Cache-Control": "no-store",
	});
	res.end(body);
}

function setCors(res) {
	res.setHeader("Access-Control-Allow-Origin", "*");
	res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
	res.setHeader(
		"Access-Control-Allow-Headers",
		"authorization, content-type, accept, x-llm-base, openai-organization, openai-project, http-referer, x-title, x-api-key"
	);
	res.setHeader("Access-Control-Max-Age", "600");
}

function readBody(req, maxBytes = MAX_BODY) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > maxBytes) {
				reject(Object.assign(new Error("请求体过大"), { code: "BODY_TOO_LARGE" }));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => resolve(Buffer.concat(chunks)));
		req.on("error", reject);
	});
}

/* ============================================================================
 * 无名杀浏览器版文件系统接口（与 src/noname/init/browser.js 中的 BrowserAdapter 对应）
 * 所有路径都限制在本目录（ROOT）内；不设置 CORS，仅允许同源页面调用。
 * ========================================================================== */

function fsOk(res, data = null) {
	sendJson(res, 200, { success: true, data });
}

function fsFail(res, message, status = 200) {
	sendJson(res, status, { success: false, errorMsg: String(message || "未知错误") });
}

function isSameOrigin(req) {
	const origin = req.headers.origin;
	if (!origin) return true; // 同源 GET / 非浏览器客户端
	try {
		const o = new URL(origin);
		return o.host === req.headers.host;
	} catch {
		return false;
	}
}

/** 将接口里的相对路径解析为 ROOT 内的绝对路径；越界、空字节等抛错。 */
function resolveSafePath(relPath) {
	const raw = String(relPath ?? "").replace(/\\/g, "/");
	if (raw.includes("\0")) throw new Error("非法路径：包含空字节");
	const cleaned = raw.replace(/^\.?\/+/, "").replace(/^\/+/, "");
	const abs = path.resolve(ROOT, cleaned || ".");
	if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) throw new Error("非法路径：禁止访问项目目录之外");
	return abs;
}

function toPagePath(absPath) {
	const rel = path.relative(ROOT, absPath);
	return rel ? rel.split(path.sep).join("/") : ".";
}

async function handleFsApi(req, res, url) {
	if (!isSameOrigin(req)) {
		return fsFail(res, "禁止跨源访问文件接口", 403);
	}
	const route = url.pathname;
	const q = url.searchParams;
	const method = (req.method || "GET").toUpperCase();
	try {
		if (method === "OPTIONS") {
			res.writeHead(204);
			res.end();
			return;
		}
		if (route === "/checkFile") {
			const filePath = resolveSafePath(q.get("fileName") ?? q.get("path") ?? "");
			let type = null;
			try {
				const st = fs.statSync(filePath);
				type = st.isDirectory() ? "directory" : st.isFile() ? "file" : null;
			} catch {}
			return fsOk(res, type);
		}
		if (route === "/readFile") {
			if (method !== "GET" && method !== "POST") return fsFail(res, "方法不允许", 405);
			const filePath = resolveSafePath(q.get("fileName") ?? q.get("path") ?? "");
			let buf;
			try {
				const st = fs.statSync(filePath);
				if (!st.isFile()) return fsFail(res, `EISDIR: 不是文件：${toPagePath(filePath)}`, 404);
				buf = fs.readFileSync(filePath);
			} catch (err) {
				if (err?.code === "ENOENT") return fsFail(res, `ENOENT: 文件不存在：${toPagePath(filePath)}`, 404);
				throw err;
			}
			return fsOk(res, buf.toString("base64"));
		}
		if (route === "/getFileList") {
			const dirPath = resolveSafePath(q.get("dir") ?? q.get("path") ?? "");
			let entries;
			try {
				entries = fs.readdirSync(dirPath, { withFileTypes: true });
			} catch (err) {
				if (err?.code === "ENOENT") return fsFail(res, `ENOENT: 目录不存在：${toPagePath(dirPath)}`, 404);
				throw err;
			}
			const folders = [];
			const files = [];
			for (const ent of entries) {
				if (ent.isDirectory()) folders.push(ent.name);
				else if (ent.isFile()) files.push(ent.name);
			}
			folders.sort();
			files.sort();
			return fsOk(res, { folders, files });
		}
		if (route === "/writeFile") {
			if (method !== "POST") return fsFail(res, "方法不允许", 405);
			if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) {
				return fsFail(res, "Content-Type 必须为 application/json", 415);
			}
			const raw = await readBody(req, FS_WRITE_MAX);
			let body;
			try {
				body = JSON.parse(raw.toString("utf8"));
			} catch {
				return fsFail(res, "请求体不是合法 JSON", 400);
			}
			if (!body || typeof body.path !== "string" || !Array.isArray(body.data)) {
				return fsFail(res, "请求体必须为 { path, data: [字节数组] }", 400);
			}
			const filePath = resolveSafePath(body.path);
			const bytes = Buffer.from(body.data);
			await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
			await fs.promises.writeFile(filePath, bytes);
			return fsOk(res, null);
		}
		if (route === "/createDir") {
			if (method !== "GET" && method !== "POST") return fsFail(res, "方法不允许", 405);
			const dirPath = resolveSafePath(q.get("dir") ?? q.get("path") ?? "");
			await fs.promises.mkdir(dirPath, { recursive: true });
			return fsOk(res, null);
		}
		if (route === "/removeFile") {
			if (method !== "GET" && method !== "POST") return fsFail(res, "方法不允许", 405);
			const filePath = resolveSafePath(q.get("fileName") ?? q.get("path") ?? "");
			try {
				const st = fs.statSync(filePath);
				if (st.isDirectory()) return fsFail(res, `EISDIR: 不能按文件删除目录：${toPagePath(filePath)}`, 400);
				await fs.promises.unlink(filePath);
			} catch (err) {
				if (err?.code === "ENOENT") return fsFail(res, `ENOENT: 文件不存在：${toPagePath(filePath)}`, 404);
				throw err;
			}
			return fsOk(res, null);
		}
		if (route === "/removeDir") {
			if (method !== "GET" && method !== "POST") return fsFail(res, "方法不允许", 405);
			const dirPath = resolveSafePath(q.get("dir") ?? q.get("path") ?? "");
			if (dirPath === ROOT) return fsFail(res, "不能删除游戏根目录", 400);
			try {
				await fs.promises.rm(dirPath, { recursive: true, force: false });
			} catch (err) {
				if (err?.code === "ENOENT") return fsFail(res, `ENOENT: 目录不存在：${toPagePath(dirPath)}`, 404);
				throw err;
			}
			return fsOk(res, null);
		}
		return fsFail(res, "未知的文件接口", 404);
	} catch (err) {
		fsFail(res, err?.message || String(err), 500);
	}
}

function validateBaseURL(raw) {
	if (!raw) return null;
	let s = String(raw).trim();
	if (!/^https?:\/\//i.test(s)) {
		const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(s);
		s = (local ? "http://" : "https://") + s;
	}
	let u;
	try {
		u = new URL(s);
	} catch {
		return null;
	}
	if (u.protocol !== "http:" && u.protocol !== "https:") return null;
	return u.origin + u.pathname.replace(/\/+$/, "");
}

async function handleProxy(req, res, url) {
	setCors(res);
	if (req.method === "OPTIONS") {
		res.writeHead(204);
		res.end();
		return;
	}
	if (req.method !== "POST" && req.method !== "GET") {
		return sendJson(res, 405, { error: { message: "只支持 GET/POST" } });
	}

	const upstreamBaseRaw =
		(req.headers["x-llm-base"] && String(req.headers["x-llm-base"])) || DEFAULT_UPSTREAM;
	const upstreamBase = validateBaseURL(upstreamBaseRaw);
	if (!upstreamBase) {
		return sendJson(res, 400, {
			error: { message: "X-LLM-Base 不是合法的 http(s) 地址，或未配置 LLM_UPSTREAM_BASE" },
		});
	}
	const suffix = url.pathname.slice(PROXY_PREFIX.length).replace(/^\/+/, "");
	const target = `${upstreamBase}/${suffix}${url.search || ""}`;

	// 只转发必要/常见请求头，不把本机信息带给上游。
	const headers = {};
	const forward = [
		"authorization",
		"accept",
		"content-type",
		"openai-organization",
		"openai-project",
		"http-referer",
		"x-title",
		"user-agent",
	];
	for (const name of forward) {
		if (req.headers[name] !== undefined) headers[name] = req.headers[name];
	}
	if (!headers.accept) headers.accept = "application/json";

	let body;
	if (req.method !== "GET" && req.method !== "HEAD") {
		try {
			const raw = await readBody(req);
			body = raw.length ? raw : undefined;
		} catch (err) {
			if (err?.code === "BODY_TOO_LARGE") {
				return sendJson(res, 413, { error: { message: "请求体超过 8MB 限制" } });
			}
			return sendJson(res, 400, { error: { message: `读取请求体失败：${err?.message || err}` } });
		}
	}

	// 调试时可设 LLM_PROXY_LOG_UPSTREAM=1 查看上游地址（不会记录 API Key / 请求正文）。
	if (process.env.LLM_PROXY_LOG_UPSTREAM === "1") {
		log(`proxy ${req.method} ${suffix || "(root)"} -> ${upstreamBase}`);
	}

	const started = Date.now();
	let upstream;
	try {
		upstream = await fetch(target, {
			method: req.method,
			headers,
			body,
			redirect: "follow",
			signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
		});
	} catch (err) {
		const timeout = err?.name === "TimeoutError" || err?.name === "AbortError";
		const msg = timeout
			? `上游请求超时（${Math.round(UPSTREAM_TIMEOUT_MS / 1000)} 秒）：${upstreamBase}`
			: `无法连接上游 ${upstreamBase}：${err?.cause?.message || err?.message || err}`;
		log(`proxy ERROR ${suffix || "(root)"} -> ${upstreamBase}: ${msg}`);
		return sendJson(res, timeout ? 504 : 502, { error: { message: msg, type: "proxy_error" } });
	}

	const outHeaders = {
		"Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
		"Cache-Control": "no-store",
	};
	// 不要转发 content-encoding：Node 的 fetch 已自动解压响应体，
	// 再带 gzip/br 头会让浏览器二次解压失败（表现为 fetch 读到一半报 Failed to fetch）。
	for (const h of ["content-disposition", "x-request-id", "retry-after"]) {
		const v = upstream.headers.get(h);
		if (v) outHeaders[h] = v;
	}
	const nodeBody = upstream.body ? Readable.fromWeb(upstream.body) : null;
	if (nodeBody) {
		nodeBody.on("error", (err) => {
			log(`proxy stream error (${suffix || "(root)"}): ${err?.message || err}`);
			try {
				res.destroy(err);
			} catch {}
		});
		res.on("close", () => {
			if (!res.writableEnded) {
				try {
					nodeBody.destroy();
				} catch {}
			}
		});
	}
	res.writeHead(upstream.status, outHeaders);
	if (nodeBody) {
		nodeBody.pipe(res);
	} else {
		res.end();
	}
	const ms = Date.now() - started;
	if (upstream.status >= 400 || process.env.LLM_PROXY_VERBOSE === "1") {
		log(`proxy ${req.method} ${suffix || "(root)"} -> ${upstream.status} (${ms}ms)`);
	}
}

function serveStatic(req, res, url) {
	if (req.method !== "GET" && req.method !== "HEAD") {
		res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
		res.end("Method Not Allowed");
		return;
	}
	let pathname;
	try {
		pathname = decodeURIComponent(url.pathname);
	} catch {
		res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Bad Request");
		return;
	}
	if (pathname.includes("\0")) {
		res.writeHead(400);
		res.end("Bad Request");
		return;
	}
	if (pathname.endsWith("/")) pathname += "index.html";
	const filePath = path.resolve(ROOT, "." + pathname);
	if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
		res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Forbidden");
		return;
	}
	let stat;
	try {
		stat = fs.statSync(filePath);
	} catch {
		res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Not Found");
		return;
	}
	if (stat.isDirectory()) {
		const indexPath = path.join(filePath, "index.html");
		if (fs.existsSync(indexPath) && fs.statSync(indexPath).isFile()) {
			serveFile(req, res, indexPath);
			return;
		}
		res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("Forbidden");
		return;
	}
	serveFile(req, res, filePath, stat);
}

function serveFile(req, res, filePath, stat) {
	stat = stat || fs.statSync(filePath);
	const ext = path.extname(filePath).toLowerCase();
	const headers = {
		"Content-Type": MIME[ext] || "application/octet-stream",
		"Accept-Ranges": "bytes",
		"Last-Modified": stat.mtime.toUTCString(),
	};
	if (NO_CACHE_EXT.has(ext)) {
		headers["Cache-Control"] = "no-cache";
	} else {
		headers["Cache-Control"] = "public, max-age=3600";
	}

	// 0 字节文件（游戏里有几个空的占位 CSS）直接返回，避免 createReadStream 的 end=-1 抛错。
	if (stat.size === 0) {
		headers["Content-Length"] = 0;
		res.writeHead(200, headers);
		res.end();
		return;
	}

	let start = 0;
	let end = stat.size - 1;
	let status = 200;
	const range = req.headers.range;
	if (range && /^bytes=/.test(range)) {
		const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).replace(/\s/g, ""));
		if (m && (m[1] || m[2])) {
			if (m[1] && m[2]) {
				start = Number(m[1]);
				end = Math.min(Number(m[2]), stat.size - 1);
			} else if (m[1]) {
				start = Number(m[1]);
				end = stat.size - 1;
			} else {
				const suffix = Number(m[2]);
				start = Math.max(0, stat.size - suffix);
				end = stat.size - 1;
			}
			if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
				res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
				res.end();
				return;
			}
			status = 206;
			headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
		}
	}
	headers["Content-Length"] = end - start + 1;

	// 先创建读取流（参数非法在这里同步抛出），再发响应头，避免只发出半截响应后连接挂起。
	let stream = null;
	if (req.method !== "HEAD") {
		stream = fs.createReadStream(filePath, { start, end });
		stream.on("error", () => {
			try {
				res.destroy();
			} catch {}
		});
	}
	res.writeHead(status, headers);
	if (req.method === "HEAD" || !stream) {
		res.end();
		return;
	}
	stream.pipe(res);
}

const server = http.createServer(async (req, res) => {
	let url;
	try {
		url = new URL(req.url || "/", "http://localhost");
	} catch {
		res.writeHead(400);
		res.end("Bad Request");
		return;
	}
	if (url.pathname === PROXY_PREFIX || url.pathname.startsWith(PROXY_PREFIX + "/")) {
		try {
			await handleProxy(req, res, url);
		} catch (err) {
			log("proxy fatal:", err);
			sendJson(res, 500, { error: { message: String(err?.message || err) } });
		}
		return;
	}
	if (FS_ROUTES.has(url.pathname)) {
		try {
			await handleFsApi(req, res, url);
		} catch (err) {
			log("fs api fatal:", err);
			sendJson(res, 500, { success: false, errorMsg: String(err?.message || err) });
		}
		return;
	}
	try {
		serveStatic(req, res, url);
	} catch (err) {
		log("static error:", err);
		try {
			res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
			res.end("Internal Server Error");
		} catch {}
	}
});

server.on("error", (err) => {
	if (err?.code === "EADDRINUSE") {
		console.error(`\n端口 ${PORT} 已被占用。请关闭占用它的程序，或用 PORT=其他端口 启动：`);
		console.error(`  PORT=8788 node llm-server.mjs\n`);
	} else {
		console.error("启动失败：", err);
	}
	process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
	console.log("");
	console.log("  无名杀 · LLM 对战 —— 本地服务器已启动");
	console.log("  ────────────────────────────────────────────────");
	console.log(`  游戏页面：  http://${HOST === "0.0.0.0" ? "127.0.0.1" : HOST}:${PORT}/`);
	console.log(`  LLM 代理：  http://${HOST === "0.0.0.0" ? "127.0.0.1" : HOST}:${PORT}${PROXY_PREFIX}`);
	console.log("  文件接口：  /checkFile /readFile /writeFile /getFileList /createDir /removeFile /removeDir");
	console.log("");
	console.log("  使用步骤：");
	console.log("   1. 用 Chrome/Edge 打开上面的游戏页面");
	console.log("   2. 主菜单「选项 → LLM对战 → 打开 LLM 对战设置」");
	console.log("   3. 填 API 地址（如 https://api.openai.com/v1 ）、API Key、模型名");
	console.log("   4. 保持“通过本机 llm-server.mjs 代理转发”勾选，保存并勾选“启用 LLM AI”");
	console.log("   5. 开始一局游戏，非玩家座位的 AI 就会向大模型询问行动");
	console.log("");
	console.log(`  缺省上游（请求未带 X-LLM-Base 时）：${DEFAULT_UPSTREAM}`);
	console.log("  按 Ctrl+C 停止服务。");
	console.log("");
});
