#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ -f logs/launcher.pid ]]; then
  read -r launcher_pid < logs/launcher.pid
  if [[ "$launcher_pid" =~ ^[0-9]+$ ]] && kill -0 "$launcher_pid" 2>/dev/null; then
    # Request shutdown from this project only. Its launcher owns all the child processes.
    touch "logs/stop-$launcher_pid"
    while kill -0 "$launcher_pid" 2>/dev/null; do sleep 1; done
    exit 0
  fi
fi
echo '没有已就绪的书店实例；启动过程中可在启动终端按 Ctrl+C。'
