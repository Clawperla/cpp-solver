param(
    [switch]$NoStart
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

function Test-Node {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
    $major = [int](& node -p "Number(process.versions.node.split('.')[0])")
    return $major -ge 20
}

function Install-WithWinget {
    param([string]$Id, [string]$Name)
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Write-Host "winget не найден. Установите $Name вручную: https://ollama.com/download / https://nodejs.org/" -ForegroundColor Red
        exit 1
    }
    Write-Host "Устанавливаю $Name…"
    & winget install --id $Id -e --accept-source-agreements --accept-package-agreements
    Refresh-Path
}

Write-Host
Write-Host "C++ Solver — установка для Windows"
Write-Host "──────────────────────────────────"

if (-not (Test-Node)) {
    Install-WithWinget -Id "OpenJS.NodeJS.LTS" -Name "Node.js 20 LTS"
    if (-not (Test-Node)) {
        Write-Host "Node.js установлен, но текущая консоль его ещё не видит." -ForegroundColor Yellow
        Write-Host "Закройте это окно, откройте PowerShell заново и запустите install.cmd ещё раз."
        exit 1
    }
}
Write-Host "Node.js: $(& node -v)"

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    Install-WithWinget -Id "Ollama.Ollama" -Name "Ollama"
    if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
        Write-Host "Ollama установлена, но текущая консоль её ещё не видит." -ForegroundColor Yellow
        Write-Host "Закройте это окно, откройте PowerShell заново и запустите install.cmd ещё раз."
        exit 1
    }
}
Write-Host "Ollama: установлена"

Write-Host
Write-Host "Проверяю и при необходимости скачиваю модель…"
& "$PSScriptRoot\setup-model.ps1"
if (-not $?) {
    Write-Host "Установка модели завершилась с ошибкой." -ForegroundColor Red
    exit 1
}

Write-Host
Write-Host "Установка завершена."
Write-Host "Локальный адрес: http://localhost:8787"

if ($NoStart) {
    Write-Host "Запуск: .\start.cmd"
    exit 0
}

& "$PSScriptRoot\start.ps1"
