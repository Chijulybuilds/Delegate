#!/usr/bin/env bash
# Films the tutorial against a fresh demo server. Run from the repository root after `npm run build`.
#   tutorial/run.sh               film every chapter, then put the video together
#   tutorial/run.sh 04 05         film chapters 04 and 05 again, then put the video together
set -euo pipefail
cd "$(dirname "$0")/.."
PORT=4100
MOCK=4199
# Ports 4100 (app) and 4199 (voice stand-in) must be free.
MOCK_GEMINI_PORT=$MOCK node tutorial/mock-gemini.mjs > /tmp/tutorial-mock.log 2>&1 &
MOCK_PID=$!
env PORT=$PORT NODE_ENV=development ALLOW_DEMO_RESET=true SUPABASE_URL= SUPABASE_ANON_KEY= SUPABASE_SERVICE_ROLE_KEY= \
  ADMIN_EMAIL= ANTHROPIC_API_KEY= RESEND_API_KEY= SIMULATE_PROVIDERS=true INTERNAL_SCHEDULER=false \
  STRIPE_SECRET_KEY= PAYSTACK_SECRET_KEY= SLACK_CLIENT_ID= WHATSAPP_TOKEN= GOOGLE_API_KEY= \
  GEMINI_API_KEY=tutorial GEMINI_API_BASE=http://localhost:$MOCK GEMINI_LIVE_URL=ws://localhost:$MOCK/ws \
  node apps/api/dist/index.js > /tmp/tutorial-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $MOCK_PID $SERVER_PID 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do curl -sf http://localhost:$PORT/api/health >/dev/null && break; sleep 0.5; done
if [ $# -gt 0 ]; then TUT_ONLY="$(IFS=,; echo "$*")" node tutorial/record.mjs; else node tutorial/record.mjs; fi
node tutorial/assemble.mjs
