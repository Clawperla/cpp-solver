param(
    [switch]$NoStart,
    [switch]$Yes,
    [string]$Components = ""
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$ModelName = if ($env:OLLAMA_MODEL) { $env:OLLAMA_MODEL } else { "qwen2.5-coder:3b" }

function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

function Test-Node {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
    $major = [int](& node -p "Number(process.versions.node.split('.')[0])")
    return ($major -ge 20)
}

function Test-Ollama {
    return [bool](Get-Command ollama -ErrorAction SilentlyContinue)
}

function Test-Model {
    if (-not (Test-Ollama)) { return $false }
    $list = & ollama list 2>$null
    return [bool]($list | Select-String -SimpleMatch $ModelName)
}

function Install-WithWinget {
    param([string]$Id, [string]$Name)
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Write-Host "winget не найден. Установите $Name вручную." -ForegroundColor Red
        exit 1
    }
    Write-Host "Устанавливаю $Name…"
    & winget install --id $Id -e --accept-source-agreements --accept-package-agreements
    Refresh-Path
}

function Show-Status {
    Write-Host "Текущее состояние:"
    if (Test-Node) {
        Write-Host "  Node.js:       $(& node -v)"
    } else {
        Write-Host "  Node.js:       нет или версия ниже 20"
    }
    if (Test-Ollama) {
        Write-Host "  Ollama:        установлена"
    } else {
        Write-Host "  Ollama:        нет"
    }
    if (Test-Model) {
        Write-Host "  Модель:        $ModelName установлена"
    } else {
        Write-Host "  Модель:        $ModelName нет"
    }
    Write-Host "  Проверка C++:  Judge0 (внешний, нужен интернет)"
    Write-Host
}

function Install-Node {
    if (Test-Node) {
        Write-Host "Node.js уже установлен: $(& node -v)"
        return $true
    }
    Install-WithWinget -Id "OpenJS.NodeJS.LTS" -Name "Node.js 20 LTS"
    if (-not (Test-Node)) {
        Write-Host "Node.js установлен, но текущая консоль его не видит." -ForegroundColor Yellow
        Write-Host "Закройте окно, откройте PowerShell заново и запустите install.cmd ещё раз."
        return $false
    }
    Write-Host "Node.js: $(& node -v)"
    return $true
}

function Install-Ollama {
    if (Test-Ollama) {
        Write-Host "Ollama уже установлена."
        return $true
    }
    Install-WithWinget -Id "Ollama.Ollama" -Name "Ollama"
    if (-not (Test-Ollama)) {
        Write-Host "Ollama установлена, но текущая консоль её не видит." -ForegroundColor Yellow
        Write-Host "Закройте окно, откройте PowerShell заново и запустите install.cmd ещё раз."
        return $false
    }
    return $true
}

function Install-Model {
    if (-not (Test-Ollama)) {
        Write-Host "Для модели нужна Ollama." -ForegroundColor Red
        return $false
    }
    Write-Host "Проверяю модель $ModelName…"
    & "$PSScriptRoot\setup-model.ps1"
    if (-not $?) { return $false }
    return $true
}

$DoNode = $true
$DoOllama = $true
$DoModel = $true
$DoStart = $true

function Use-All {
    $script:DoNode = $true
    $script:DoOllama = $true
    $script:DoModel = $true
    $script:DoStart = $true
}

function Use-None {
    $script:DoNode = $false
    $script:DoOllama = $false
    $script:DoModel = $false
    $script:DoStart = $false
}

if ($Yes) {
    Use-All
} elseif ($Components) {
    if ($Components -eq "all") {
        Use-All
    } else {
        Use-None
        foreach ($part in ($Components -split ',')) {
            switch ($part.Trim()) {
                "node" { $DoNode = $true }
                "ollama" { $DoOllama = $true }
                "model" { $DoModel = $true }
                "start" { $DoStart = $true }
                "" { }
                default {
                    Write-Host "Неизвестный компонент: $part" -ForegroundColor Red
                    exit 1
                }
            }
        }
    }
} else {
    Show-Status
    Write-Host "Что установить? Введите номера через пробел, Enter — всё:"
    Write-Host "  1) Node.js 20+                  $(if (Test-Node) { '[уже есть]' } else { '[нужно]' })"
    Write-Host "  2) Ollama                       $(if (Test-Ollama) { '[уже есть]' } else { '[нужно]' })"
    Write-Host "  3) Модель $ModelName (2,1 ГБ)  $(if (Test-Model) { '[уже есть]' } else { '[нужно]' })"
    Write-Host "  4) Запустить сервер после установки [да]"
    Write-Host "  q) Выйти"
    Write-Host

    while ($true) {
        $answer = Read-Host "Номера"
        if ([string]::IsNullOrWhiteSpace($answer)) {
            Use-All
            break
        }
        if ($answer -match '^[qQй]$') {
            Write-Host "Отменено."
            exit 0
        }
        Use-None
        $ok = $true
        foreach ($token in ($answer -split '\s+')) {
            switch ($token) {
                "1" { $DoNode = $true }
                "2" { $DoOllama = $true }
                "3" { $DoModel = $true }
                "4" { $DoStart = $true }
                "" { }
                default {
                    Write-Host "Нет такого пункта: $token"
                    $ok = $false
                }
            }
        }
        if ($ok) { break }
    }
}

if ($NoStart) { $DoStart = $false }

if ($DoModel -and -not (Test-Ollama) -and -not $DoOllama) {
    Write-Host "Модель требует Ollama — добавляю Ollama в установку."
    $DoOllama = $true
}

Write-Host
Write-Host "C++ Solver — установка для Windows"
Write-Host "──────────────────────────────────"

if ($DoNode) {
    Install-Node | Out-Null
}
if ($DoOllama) {
    Install-Ollama | Out-Null
}
if ($DoModel) {
    if (Test-Ollama) {
        Install-Model | Out-Null
    } else {
        Write-Host "Ollama не установлена — модель пропущена." -ForegroundColor Yellow
    }
}

if (-not (Test-Node)) {
    Write-Host "Node.js не установлен — сервер запустить нельзя." -ForegroundColor Red
}
if ($DoOllama -and -not (Test-Ollama)) {
    Write-Host "Ollama не установлена. Встроенный доступ будет недоступен." -ForegroundColor Yellow
}
if ($DoModel -and -not (Test-Model)) {
    Write-Host "Модель не установлена. Встроенный доступ будет недоступен." -ForegroundColor Yellow
}
if (-not $DoModel) {
    Write-Host "Локальная модель не выбрана. Для облачного режима добавьте API-ключ в настройках или .env." -ForegroundColor Yellow
}

if ($DoStart) {
    if (-not (Test-Node)) {
        exit 1
    }
    Write-Host "Запускаю сервер: http://localhost:8787"
    & "$PSScriptRoot\start.ps1"
} else {
    Write-Host "Запуск: .\start.cmd"
}
