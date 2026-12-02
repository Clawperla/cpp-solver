$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$port = if ($env:PORT) { $env:PORT } else { "8787" }

if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) {
    Write-Host "OpenSSH-клиент не найден. Установите компонент «Клиент OpenSSH» в Windows." -ForegroundColor Red
    exit 1
}

Write-Host "Запускаю Pinggy. Ссылка появится ниже; она живёт около 60 минут."
Write-Host "Для остановки нажмите Ctrl+C."
Write-Host

& ssh -F NUL -o StrictHostKeyChecking=no -o ServerAliveInterval=30 -p 443 -R0:localhost:$port a.pinggy.io
