#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
mode=${1:-javascript}
case "$mode" in
  all|javascript|native) ;;
  *) echo "Usage: npm run check -- [javascript|native]" >&2; exit 2 ;;
esac

if [[ "$mode" != javascript && "$(uname -s)" != Darwin ]]; then
  echo "The native gate requires macOS. Run npm run check -- javascript for the portable checks." >&2
  exit 2
fi

if [[ "$mode" != native ]]; then
  : "${DATABASE_URL:?Set DATABASE_URL to a disposable PostgreSQL test database}"
  : "${DATABASE_URL_UNPOOLED:?Set DATABASE_URL_UNPOOLED to the direct URL for that test database}"
  export DATABASE_URL DATABASE_URL_UNPOOLED

  node --test scripts/release/release.test.mjs
  if [[ "${GITHUB_ACTIONS:-}" == true || "${TEST_RELEASE_DB:-}" == true ]]; then
    node --test scripts/release/database.test.mjs
  fi
  npm run typecheck
  npm run build
  ./node_modules/.bin/tsc -p test/ui/tsconfig.json
  node --test packages/domain/test/*.test.ts
  CI=1 npm run test:ui
  npm run db:migrate -w @minuform/server

  export TIMER_TEST_ORIGIN=http://localhost:3000
  export MINUFORM_PUBLIC_ORIGIN="$TIMER_TEST_ORIGIN"
  ./node_modules/.bin/next start apps/web --hostname 127.0.0.1 --port 3000 &
  web_pid=$!
  cleanup_web() {
    kill "$web_pid" 2>/dev/null || true
    wait "$web_pid" 2>/dev/null || true
  }
  trap cleanup_web EXIT
  curl --retry 10 --retry-connrefused --retry-delay 1 --max-time 5 --fail --silent --show-error \
    "$TIMER_TEST_ORIGIN/api/v1/openapi" >/dev/null
  kill -0 "$web_pid"
  node --input-type=module -e 'import { smoke } from "./scripts/release/release.mjs"; await smoke("127.0.0.1:3000", {}, "http")'
  node --test --test-concurrency=1 packages/server/test/*.test.ts
  cleanup_web
  trap - EXIT
else
  npm run build -w @minuform/desktop
fi

if [[ "$mode" != javascript ]]; then
  manifest=apps/desktop/src-tauri/Cargo.toml
  cargo check --locked --manifest-path "$manifest" --features custom-protocol
  cargo test --locked --manifest-path "$manifest" --features custom-protocol
fi
