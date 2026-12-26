# 把 LLM 对战 AI 源码安装到无名杀目录
# 用法（在资料包根目录执行）:
#   powershell -ExecutionPolicy Bypass -File .\apply.ps1 -TargetDir D:\noname
# 注意：目标目录应是基于无名杀 1.11.7（构建提交 2d4c19c）的完整网页版目录；
#       脚本不会安装无名杀本体，也不会复制 node_modules / 美术 / 音效。
# 本文件为 UTF-8（带 BOM），以便 Windows PowerShell 5 正确识别中文。

param(
    [Parameter(Mandatory = $true)]
    [string]$TargetDir,
    [switch]$NoBackup
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Test-Path $TargetDir)) {
    Write-Error "目标目录不存在: $TargetDir"
    exit 1
}
$target = (Resolve-Path $TargetDir).Path
if (-not (Test-Path (Join-Path $target "noname\entry.js"))) {
    Write-Error "目标目录里找不到 noname\entry.js，请确认这是无名杀网页版目录: $target"
    exit 1
}

function Copy-WithBackup([string]$src, [string]$dstRel) {
    $dst = Join-Path $target $dstRel
    if (Test-Path $dst) {
        if (-not $NoBackup) {
            $bak = "$dst.llm-bak"
            if (-not (Test-Path $bak)) {
                Copy-Item -LiteralPath $dst -Destination $bak -Force
                Write-Host "[备份] $dstRel -> $dstRel.llm-bak"
            } else {
                Write-Host "[备份] 已存在 $dstRel.llm-bak（保留原备份，不覆盖）"
            }
        }
    }
    $dir = Split-Path -Parent $dst
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Copy-Item -LiteralPath $src -Destination $dst -Force
    Write-Host "[复制] $dstRel"
}

# 新增文件
Copy-WithBackup (Join-Path $here "src\llm-server.mjs") "llm-server.mjs"
Copy-WithBackup (Join-Path $here "src\llm-server.mjs") "src\llm-server.mjs"

# 核心模块 -> noname/ai/llm.js 与 src/noname/ai/llm.js
Copy-WithBackup (Join-Path $here "src\ai\llm.js") "noname\ai\llm.js"
Copy-WithBackup (Join-Path $here "src\ai\llm.js") "src\noname\ai\llm.js"

# 入口文件（已有内容的入口会先备份为 .llm-bak）
Copy-WithBackup (Join-Path $here "src\entry.js") "noname\entry.js"
Copy-WithBackup (Join-Path $here "src\entry.ts") "src\noname\entry.ts"

# 扩展构建脚本
Copy-WithBackup (Join-Path $here "src\tools\build-llm-extension.mjs") "tools\build-llm-extension.mjs"

# 扩展文件
$extSrc = Join-Path $here "src\llm_ai"
if (Test-Path $extSrc) {
    Copy-WithBackup (Join-Path $extSrc "extension.js") "extension\llm_ai\extension.js"
    Copy-WithBackup (Join-Path $extSrc "info.json") "extension\llm_ai\info.json"
    Copy-WithBackup (Join-Path $extSrc "README.md") "extension\llm_ai\README.md"
}

Write-Host ""
Write-Host "完成。接下来："
Write-Host "  1) 进入 $target"
Write-Host "  2) 运行 node llm-server.mjs            （需要 Node.js >= 18）"
Write-Host "  3) 浏览器打开 http://127.0.0.1:8787/"
Write-Host "  4) 游戏内：选项 → LLM对战 → 打开 LLM 对战设置，填 Base URL / API Key / 模型，测试连接并保存"
Write-Host "如需恢复原入口：把 noname\entry.js.llm-bak / src\noname\entry.ts.llm-bak 复制回原文件名。"
