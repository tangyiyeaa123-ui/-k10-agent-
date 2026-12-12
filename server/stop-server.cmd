@echo off
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*k10-agent-monitor*server.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo K10 Agent Monitor Server stopped.
timeout /t 2 >nul
