#!/bin/sh
# 에뮬레이터 안에서 — 자료를 넣고, 시험 서버를 띄우고, 브라우저 시험을 돌린다.
set -e
cd "$(dirname "$0")/../.."

echo "─ 시험 자료 준비"
node test-auth/browser/seed.mjs

echo "─ 시험 서버 띄우기"
node test-auth/server/test-server.js &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

# 서버가 뜰 때까지 기다린다
for i in $(seq 1 40); do
  if curl -s -o /dev/null "http://127.0.0.1:8787/" ; then break; fi
  sleep 0.5
done

echo "─ 실제 브라우저 시험"
npx playwright test --config test-auth/browser/playwright.config.mjs
