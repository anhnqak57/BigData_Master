#!/usr/bin/env bash
# Chạy tại thư mục repo trong Linux/WSL. Khóa ngày UTC chung để tránh lệch ngày giữa các container.
set -euo pipefail
cd "$(dirname "$0")"
export END_DATE="${END_DATE:-$(date -u +%F)}"
if [[ ! -f ./crawler/Dockerfile && -z "${CRAWLER_DIR:-}" ]]; then
    export CRAWLER_DIR=../BigData_Crawler/crawler
fi
if [[ ! -f "${CRAWLER_DIR:-./crawler}/Dockerfile" ]]; then
    echo "Cần đặt CRAWLER_DIR trỏ đến crawler của nhánh feat/binance-crawler." >&2
    exit 1
fi
if [[ -n "$(docker compose ps -q --status running batch)" ]]; then
    echo "Đã có một Batch đang chạy." >&2
    exit 1
fi
docker compose config -q
docker compose build crawler batch serving
docker compose up -d --no-build trades serving batch
code=$(docker wait "$(docker compose ps -aq batch)")
docker compose logs --tail 15 crawler sink batch
exit "$code"
