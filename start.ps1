$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "Node.js не найден. Установите Node.js 20 или новее: https://nodejs.org/" -ForegroundColor Red
    exit 1
}

$nodeMajor = [int](& node -p "Number(process.versions.node.split('.')[0])")
if ($nodeMajor -lt 20) {
    Write-Host "Нужен Node.js 20 или новее, сейчас $(& node -v)." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path ".env")) {
    Write-Host "Подсказка: .env не найден — это нормально. Встроенная модель работает без ключа."
    Write-Host "Если нужен серверный ключ: Copy-Item .env.example .env"
    Write-Host
}

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    Write-Host "Подсказка: Ollama не найдена. Встроенный доступ будет недоступен." -ForegroundColor Yellow
    Write-Host "Установите Ollama и выполните .\setup-model.ps1"
    Write-Host
}

& node server/index.mjs
