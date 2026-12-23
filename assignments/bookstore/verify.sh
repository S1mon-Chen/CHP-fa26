#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ $# -eq 0 ]]; then
  set -- 5 6 7 8 10
  if [[ "${WITH_SEMANTIC:-1}" == 1 ]]; then set -- "$@" 11; fi
fi
storefront=0
for assignment in "$@"; do
  case "$assignment" in
    5) python3 scripts/verify_queue.py ;;
    6) python3 scripts/verify_transactions.py; storefront=1 ;;
    7) python3 scripts/verify_cache.py --outage ;;
    8) storefront=1 ;;
    10) python3 scripts/verify_recommendations.py ;;
    11) python3 scripts/verify_semantic.py ;;
    *) echo '用法：bash verify.sh [5|6|7|8|10|11 ...]' >&2; exit 2 ;;
  esac
done
if [[ "$storefront" == 1 ]]; then python3 scripts/verify_storefront.py; fi
