$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$ModelName = if ($env:OLLAMA_MODEL) { $env:OLLAMA_MODEL } else { "qwen2.5-coder:3b" }
$ModelFile = Join-Path $PSScriptRoot ".tools\models\qwen2.5-coder-3b-instruct-q4_k_m.gguf"
$ModelUrl = "https://modelscope.cn/models/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/master/qwen2.5-coder-3b-instruct-q4_k_m.gguf"
$ExpectedSize = 2104932800

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    Write-Host "Ollama не найдена. Установите её: https://ollama.com/download" -ForegroundColor Red
    exit 1
}

function Test-Ollama {
    try {
        Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2 | Out-Null
        return $true
    } catch {
        return $false
    }
}

if (-not (Test-Ollama)) {
    Write-Host "Запускаю Ollama…"
    $ollamaExe = (Get-Command ollama).Source
    Start-Process -FilePath $ollamaExe -ArgumentList "serve" -WindowStyle Hidden
    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-Ollama) { $ready = $true; break }
    }
    if (-not $ready) {
        Write-Host "Ollama не запустилась. Откройте её вручную и повторите." -ForegroundColor Red
        exit 1
    }
}

$installed = & ollama list 2>$null | Select-String -SimpleMatch $ModelName
if ($installed) {
    Write-Host "Модель $ModelName уже установлена."
    & ollama list | Select-String $ModelName
    exit 0
}

New-Item -ItemType Directory -Force -Path (Split-Path $ModelFile) | Out-Null
$size = if (Test-Path $ModelFile) { (Get-Item $ModelFile).Length } else { 0 }

if ($size -ne $ExpectedSize) {
    Write-Host "Скачиваю модель с ModelScope (обход блокировки реестра Ollama):"
    Write-Host "  $ModelUrl"
    Write-Host "Файл: $ModelFile"
    Write-Host "Ожидаемый размер: $ExpectedSize байт."
    Write-Host "Можно прервать и запустить снова — загрузка продолжится."
    Write-Host

    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curl) {
        & $curl.Source -L -C - --retry 5 --retry-delay 5 --max-time 5400 -# -o $ModelFile $ModelUrl
        if ($LASTEXITCODE -ne 0) {
            Write-Host "Загрузка не удалась. Запустите скрипт снова." -ForegroundColor Red
            exit 1
        }
    } else {
        Invoke-WebRequest -Uri $ModelUrl -OutFile $ModelFile -UseBasicParsing
    }
}

$actual = (Get-Item $ModelFile).Length
if ($actual -ne $ExpectedSize) {
    Write-Host "Размер файла не совпал: $actual вместо $ExpectedSize." -ForegroundColor Red
    Write-Host "Удалите $ModelFile и запустите скрипт снова."
    exit 1
}

$modelAbs = (Resolve-Path $ModelFile).Path -replace '\\', '/'
$modelFile = Join-Path $env:TEMP ("cpp-solver-modelfile-" + [guid]::NewGuid().ToString("N") + ".txt")
$template = @'
FROM "__MODEL__"

TEMPLATE """{{- range .Messages }}
<|im_start|>{{ .Role }}
{{ .Content }}<|im_end|>
{{ end }}<|im_start|>assistant
"""

PARAMETER num_ctx 8192
PARAMETER temperature 0.2
PARAMETER stop "<|im_end|>"
'@
$content = $template.Replace("__MODEL__", $modelAbs)
$utf8NoBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
[System.IO.File]::WriteAllText($modelFile, $content, $utf8NoBom)

try {
    Write-Host "Импортирую модель в Ollama…"
    & ollama create $ModelName -f $modelFile
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ollama create завершилась с ошибкой." -ForegroundColor Red
        exit 1
    }
} finally {
    Remove-Item -LiteralPath $modelFile -Force -ErrorAction SilentlyContinue
}

Write-Host
Write-Host "Готово:" -ForegroundColor Green
& ollama list | Select-String $ModelName
Write-Host
Write-Host "Проверка:"
Write-Host "  ollama run $ModelName `"Напиши на C++ сумму двух чисел`""
