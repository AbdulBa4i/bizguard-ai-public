#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
PYTHON_EXECUTABLE="${BIZGUARD_PYTHON:-$PROJECT_DIR/.venv/bin/python}"
BACKEND_PORT="${BIZGUARD_BACKEND_PORT:-8000}"
FRONTEND_PORT="${BIZGUARD_FRONTEND_PORT:-5173}"
if [ ! -x "$PYTHON_EXECUTABLE" ]; then
  printf 'Python environment missing. Run ./setup_bizguard.sh with Python 3.12 first.\n' >&2
  exit 1
fi
for APP_PORT in "$BACKEND_PORT" "$FRONTEND_PORT"; do
  if ! [[ "$APP_PORT" =~ ^[0-9]+$ ]] || (( APP_PORT < 1024 || APP_PORT > 65535 )); then
    printf 'Ports must be integers between 1024 and 65535.\n' >&2; exit 1
  fi
done
export BIZGUARD_ALLOWED_ORIGINS="${BIZGUARD_ALLOWED_ORIGINS:-http://127.0.0.1:$FRONTEND_PORT,http://localhost:$FRONTEND_PORT,http://127.0.0.1:$BACKEND_PORT,http://localhost:$BACKEND_PORT}"
cd "$PROJECT_DIR"
export MPLCONFIGDIR="${MPLCONFIGDIR:-$PROJECT_DIR/.runtime/matplotlib}"
mkdir -p "$MPLCONFIGDIR"
BACKEND_PID=''
FRONTEND_PID=''
cleanup() {
  [ -z "$FRONTEND_PID" ] || kill "$FRONTEND_PID" 2>/dev/null || true
  [ -z "$BACKEND_PID" ] || kill "$BACKEND_PID" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
"$PYTHON_EXECUTABLE" - "$BACKEND_PORT" "$FRONTEND_PORT" "${1:-}" <<'CHECK'
import socket, sys
ports = sys.argv[1:2] if sys.argv[3] == "--production" else sys.argv[1:3]
for port in ports:
    try:
        with socket.socket() as connection:
            connection.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            connection.bind(("127.0.0.1", int(port)))
    except OSError:
        raise SystemExit(f"Port {port} is occupied. Stop that server or set BIZGUARD_BACKEND_PORT / BIZGUARD_FRONTEND_PORT.")
CHECK
if [ "${1:-}" == '--production' ] && [ ! -f frontend/dist/index.html ]; then
  printf 'Build the frontend first: cd frontend && npm run build\n' >&2; exit 1
fi
"$PYTHON_EXECUTABLE" -m uvicorn backend.main:app --host 127.0.0.1 --port "$BACKEND_PORT" --no-proxy-headers &
BACKEND_PID=$!
"$PYTHON_EXECUTABLE" - "$BACKEND_PORT" <<'READY'
import json, time, urllib.request, sys
url = f"http://127.0.0.1:{sys.argv[1]}/api/health"
for _ in range(240):
    try:
        result = json.load(urllib.request.urlopen(url, timeout=1))
        if not result.get("model_loaded") or not result.get("explainer_loaded"):
            raise SystemExit("Demonstration model not ready. Restore the verified saved artifacts.")
        research = json.load(urllib.request.urlopen(url.replace('/health', '/research/health'), timeout=1))
        if not research.get('model_loaded') or not research.get('explainer_loaded'):
            print('Restore the verified research artifacts to use Research Mode. Synthetic Demonstration Mode is available.')
        break
    except (OSError, ValueError):
        time.sleep(0.5)
else:
    raise SystemExit("Backend did not start. Inspect the startup error above.")
READY
if [ "${1:-}" == '--production' ]; then
  printf 'BizGuard built app: http://127.0.0.1:%s · Ctrl+C stops the server\n' "$BACKEND_PORT"
  wait "$BACKEND_PID"
else
  export BIZGUARD_API_TARGET="http://127.0.0.1:$BACKEND_PORT"
  (cd frontend && exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port "$FRONTEND_PORT" --strictPort) &
  FRONTEND_PID=$!
  printf 'BizGuard: http://127.0.0.1:%s · API/docs: http://127.0.0.1:%s/docs · Ctrl+C stops both\n' "$FRONTEND_PORT" "$BACKEND_PORT"
  while kill -0 "$BACKEND_PID" 2>/dev/null && kill -0 "$FRONTEND_PID" 2>/dev/null; do sleep 1; done
  printf 'One of the servers stopped. Shutting down the other.\n' >&2
  exit 1
fi
