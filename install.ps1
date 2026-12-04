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

function Get-LocalGpp {
    $candidates = @(
        (Join-Path $PSScriptRoot ".tools\w64devkit\bin\g++.exe"),
        (Join-Path $PSScriptRoot ".tools\w64devkit\w64devkit\bin\g++.exe")
    )
    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) { return $candidate }
    }
    $command = Get-Command g++ -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    $root = Join-Path $PSScriptRoot ".tools\w64devkit"
    if (Test-Path $root) {
        $found = Get-ChildItem -Path $root -Filter "g++.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) { return $found.FullName }
    }
    return $null
}

function Test-Compiler {
    return [bool](Get-LocalGpp)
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
    if (Test-Compiler) {
        Write-Host "  Проверка C++:  локальный g++"
    } else {
        Write-Host "  Проверка C++:  Judge0 (внешний, нужен интернет)"
    }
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

function Install-Compiler {
    if (Test-Compiler) {
        Write-Host "Локальный g++ уже доступен: $(Get-LocalGpp)"
        return $true
    }

    Write-Host "Устанавливаю портативный g++ (w64devkit, около 70 МБ)…"
    try {
        $tools = Join-Path $PSScriptRoot ".tools"
        New-Item -ItemType Directory -Force -Path $tools | Out-Null
        $release = Invoke-RestMethod -Uri "https://api.github.com/repos/skeeto/w64devkit/releases/latest" -Headers @{ "User-Agent" = "cpp-solver-installer" }
        $asset = $release.assets | Where-Object { $_.name -match "^w64devkit-x64-.*\.7z\.exe$" } | Select-Object -First 1
        if (-not $asset) { throw "Не найден файл w64devkit" }

        $setup = Join-Path $tools "w64devkit-setup.exe"
        $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
        if ($curl) {
            & $curl.Source -L --retry 3 -o $setup $asset.browser_download_url
        } else {
            Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $setup -UseBasicParsing
        }
        if (-not (Test-Path $setup)) { throw "Не удалось скачать w64devkit" }

        $dest = Join-Path $tools "w64devkit"
        if (Test-Path $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
        Start-Process -FilePath $setup -ArgumentList "-y", "-o$dest" -Wait
        Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue

        if (-not (Test-Compiler)) {
            $found = Get-ChildItem -Path $dest -Filter "g++.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($found) {
                Write-Host "g++ найден: $($found.FullName)" -ForegroundColor Yellow
                Write-Host "Перезапустите установщик или добавьте папку в COMPILER_GPP." -ForegroundColor Yellow
                return $false
            }
            throw "g++.exe не найден после распаковки"
        }
        Write-Host "Локальный компилятор готов." -ForegroundColor Green
        return $true
    } catch {
        Write-Host "Не удалось установить локальный g++: $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "Проверка C++ останется через Judge0 (нужен интернет)."
        return $false
    }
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
$DoCompiler = $true
$DoStart = $true

function Use-All {
    $script:DoNode = $true
    $script:DoOllama = $true
    $script:DoModel = $true
    $script:DoCompiler = $true
    $script:DoStart = $true
}

function Use-None {
    $script:DoNode = $false
    $script:DoOllama = $false
    $script:DoModel = $false
    $script:DoCompiler = $false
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
                "compiler" { $DoCompiler = $true }
                "gpp" { $DoCompiler = $true }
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
    Write-Host "  4) Локальный g++ для офлайн-проверки (w64devkit) $(if (Test-Compiler) { '[уже есть]' } else { '[нужно]' })"
    Write-Host "  5) Запустить сервер после установки [да]"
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
                "4" { $DoCompiler = $true }
                "5" { $DoStart = $true }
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
if ($DoCompiler) {
    Install-Compiler | Out-Null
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
if (-not (Test-Compiler)) {
    Write-Host "Локальный g++ не установлен: проверка C++ будет идти через Judge0 и требует интернет." -ForegroundColor Yellow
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
