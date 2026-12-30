#!/usr/bin/env bash
# Chạy tại thư mục repo trong Linux/WSL. Khóa ngày UTC chung để tránh lệch ngày giữa các container.
set -euo pipefail
cd "$(dirname "$0")"
export END_DATE="${END_DATE:-$(date -u +%F)}"
if [[ -n "$(docker compose ps -q --status running batch)" ]]; then
    echo "Đã có một Batch đang chạy." >&2
    exit 1
fi
docker compose config -q
docker compose build crawler batch speed serving
docker compose up -d --no-build trades speed serving batch
code=$(docker wait "$(docker compose ps -aq batch)")
docker compose logs --tail 15 crawler sink batch
exit "$code"
