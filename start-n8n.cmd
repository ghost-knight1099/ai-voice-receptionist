@echo off
cd /d "%~dp0"
set "N8N_USER_FOLDER=%CD%\data\garage-n8n"
set "N8N_LISTEN_ADDRESS=127.0.0.1"
set "N8N_HOST=localhost"
set "N8N_PORT=5678"
set "N8N_DIAGNOSTICS_ENABLED=false"
set "N8N_PERSONALIZATION_ENABLED=false"
set "N8N_VERSION_NOTIFICATIONS_ENABLED=false"
"data\garage-node\node_modules\node-win-x64\bin\node.exe" "data\n8n24\node_modules\n8n\bin\n8n" %*
