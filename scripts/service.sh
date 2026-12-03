#!/bin/bash
# Chạy web-tool như một dịch vụ nền của macOS (LaunchAgent): tự bật khi đăng nhập, tự chạy lại khi lỗi.
# Chạy thẳng trên máy (không Docker) nên dùng chung `claude`, ~/.claude, Keychain, git, ssh của Mac.
#
#   npm run service install     build rồi cài + bật dịch vụ (chạy lại lệnh này sau khi đổi Node/nvm)
#   npm run service update      build lại rồi khởi động lại (sau khi pull/sửa code)
#   npm run service restart | stop | start | status | logs | open | uninstall
set -euo pipefail

LABEL="com.web-tool.server"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/web-tool.log"
# Cổng riêng của dịch vụ (mặc định 3100) để chạy song song với npm run dev / npm start / Docker (3001).
# Đổi: WEB_TOOL_SERVICE_PORT=xxxx npm run service install. Không có biến này thì giữ cổng đã cài.
PORT="${WEB_TOOL_SERVICE_PORT:-}"
if [ -z "$PORT" ] && [ -f "$PLIST" ]; then
  PORT="$(/usr/libexec/PlistBuddy -c 'Print :EnvironmentVariables:PORT' "$PLIST" 2>/dev/null || true)"
fi
PORT="${PORT:-3100}"
URL="http://localhost:$PORT"
DOMAIN="gui/$(id -u)"

loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }

xml() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' <<<"$1"; }

port_busy() { lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; }

build() {
  cd "$DIR"
  [ -d node_modules ] || npm install
  npm run build
}

write_plist() {
  local node
  node="$(command -v node || true)"
  if [ -z "$node" ]; then
    echo "Không tìm thấy node trong PATH. Mở terminal có node (nvm use …) rồi chạy lại." >&2
    exit 1
  fi
  # launchd không đọc .zshrc nên ghi sẵn PATH hiện tại (có node của nvm) vào dịch vụ.
  # Terminal mở trong web-tool là shell đăng nhập (zsh -l) nên vẫn nạp .zprofile/.zshrc như thường.
  mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
  cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>WorkingDirectory</key><string>$(xml "$DIR")</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$node")</string>
    <string>$(xml "$DIR/node_modules/tsx/dist/cli.mjs")</string>
    <string>server/index.ts</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key><string>production</string>
    <key>PORT</key><string>$PORT</string>
    <key>PATH</key><string>$(xml "$PATH")</string>
    <key>SHELL</key><string>$(xml "${SHELL:-/bin/zsh}")</string>
    <key>LANG</key><string>en_US.UTF-8</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict>
</plist>
EOF
  # Sửa lỗi gõ nhầm ở trên: ProcessType phải là <string>
  sed -i '' 's#<key>ProcessType</key><string>Interactive</string>#<key>ProcessType</key><string>Interactive</string>#' "$PLIST"
  plutil -lint "$PLIST" >/dev/null
}

start() {
  if loaded; then
    launchctl kickstart -k "$DOMAIN/$LABEL"
  else
    if port_busy; then
      echo "Cổng $PORT đang bận (bản Docker hoặc npm start/dev còn chạy?). Dừng nó trước, ví dụ: docker compose down" >&2
      exit 1
    fi
    launchctl bootstrap "$DOMAIN" "$PLIST"
  fi
  wait_up
}

stop() {
  if loaded; then launchctl bootout "$DOMAIN/$LABEL" || true; fi
}

wait_up() {
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null "$URL" 2>/dev/null; then
      echo "web-tool đang chạy: $URL"
      return 0
    fi
    sleep 0.5
  done
  echo "Chưa thấy server trả lời ở $URL, xem log: npm run service logs" >&2
  tail -n 20 "$LOG" >&2 || true
  return 1
}

case "${1:-}" in
  install)
    build
    stop
    write_plist
    start
    echo "Đã cài. Tự bật mỗi khi đăng nhập. Mở $URL (Chrome: ⋮ › Truyền, lưu và chia sẻ › Cài đặt trang dưới dạng ứng dụng)."
    ;;
  update)
    build
    [ -f "$PLIST" ] || write_plist
    start
    ;;
  start)
    [ -f "$PLIST" ] || { echo "Chưa cài: npm run service install" >&2; exit 1; }
    start
    ;;
  restart) start ;;
  stop) stop; echo "Đã dừng (đăng nhập lần sau sẽ tự bật lại; gỡ hẳn: npm run service uninstall)." ;;
  status)
    if loaded; then
      launchctl print "$DOMAIN/$LABEL" | grep -E '^\s*(state|pid|last exit code)' || true
      curl -fsS -o /dev/null "$URL" && echo "Trả lời tại $URL" || echo "Không trả lời tại $URL"
    else
      echo "Chưa chạy."
    fi
    ;;
  logs) tail -n 100 -f "$LOG" ;;
  open) open "$URL" ;;
  uninstall)
    stop
    rm -f "$PLIST"
    echo "Đã gỡ dịch vụ. Log còn ở $LOG."
    ;;
  *)
    sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
