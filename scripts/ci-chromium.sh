#!/usr/bin/env bash
# CI: встановлення Chromium для Playwright із захистом від зависань.
# Зазвичай триває 20–45 с, але іноді зависає на завантаженні — тоді обриваємо й пробуємо знову.
set -u
LIMIT="${CHROMIUM_LIMIT:-180}"  # секунд на спробу
TRIES=3

for i in $(seq 1 "$TRIES"); do
  timeout -k 10 "$LIMIT" npx playwright install --with-deps chromium && exit 0
  echo "::warning::Chromium: спроба $i з $TRIES не вдалась (помилка або понад $LIMIT с)"
  [ "$i" -lt "$TRIES" ] || break
  # apt працює від root, timeout його не зупиняє — інакше він тримав би блокування для наступної спроби
  sudo pkill -x apt-get || true
  sleep 5
  sudo timeout 60 dpkg --configure -a || true
done
echo "::error::Chromium не встановлено за $TRIES спроби"
exit 1
