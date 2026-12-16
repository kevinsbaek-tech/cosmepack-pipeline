#!/bin/sh
# 에뮬레이터 안에서 — 자료를 넣고, 시험 서버를 띄우고, 브라우저 시험을 돌린다.
#
# ⚠️ 서버가 안 뜨면 **바로 멈춘다.** 예전에는 서버가 죽은 채로 시험이 시작돼
#    모든 시험이 하나씩 시간초과로 떨어지느라 30분을 넘겼다.
set -e
cd "$(dirname "$0")/../.."

echo "─ 시험 자료 준비"
node test-auth/browser/seed.mjs

echo "─ 시험 서버 띄우기"
node test-auth/server/test-server.js > /tmp/test-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

UP=0
for i in $(seq 1 60); do
  if ! kill -0 $SERVER_PID 2>/dev/null; then
    echo "시험 서버가 죽었습니다. 로그:"; cat /tmp/test-server.log; exit 1
  fi
  code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8787/" || echo 000)
  if [ "$code" = "200" ]; then UP=1; break; fi
  sleep 1
done
if [ "$UP" != "1" ]; then
  echo "시험 서버가 응답하지 않습니다(60초). 로그:"; cat /tmp/test-server.log; exit 1
fi
cat /tmp/test-server.log

echo "─ 서버 길 확인"
for u in "/api/customer-doc?kind=sent&id=ZV1" "/api/staff-login"; do
  echo "  $u → $(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' "http://127.0.0.1:8787$u")"
done

echo "─ 실제 브라우저 시험"
npx playwright test --config test-auth/browser/playwright.config.mjs
