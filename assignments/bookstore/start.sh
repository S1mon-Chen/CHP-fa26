#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
source scripts/java-env.sh
semantic=${WITH_SEMANTIC:-1}
vectors() { docker compose -f compose.semantic.yml "$@"; }
for tool in docker mvn npm node python3; do
  command -v "$tool" >/dev/null || { echo "缺少运行依赖 $tool" >&2; exit 1; }
done
mkdir -p logs
# Keep the advisory lock in the launcher. It is released even after an interrupted build.
exec 9>>logs/launcher.lock
python3 -c 'import fcntl; fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)' 2>/dev/null || {
  echo '本项目的启动脚本已在运行。' >&2
  exit 1
}
docker compose version >/dev/null
docker info >/dev/null
python3 - <<'PY'
import socket
for port in (5173, 8080, 18080, 18081, 18082, 18087):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(('127.0.0.1', port))
        except OSError as error:
            raise SystemExit(f'无法使用 127.0.0.1:{port} — {error}')
PY
mvn -B -DskipTests clean package
npm --prefix frontend ci --prefer-offline --no-audit --no-fund
npm --prefix frontend run build
pids=()
cleanup() {
  for pid in ${pids[@]+"${pids[@]}"}; do kill "$pid" 2>/dev/null || true; done
  wait || true
  if [[ "$semantic" == 1 ]]; then vectors stop; fi
  docker compose stop
  rm -f "logs/stop-$$" logs/launcher.pid
}
trap cleanup EXIT
trap 'exit 130' INT TERM
docker compose up -d --wait --wait-timeout 180
docker compose exec -T neo4j sh -c 'exec cypher-shell -a bolt://localhost:7687 -u neo4j -p "${NEO4J_AUTH#*/}"' < infra/neo4j/init.cypher
python3 - <<'PY'
import socket, time
for _ in range(90):
    try:
        with socket.create_connection(('127.0.0.1', 18091), 1):
            break
    except OSError:
        time.sleep(1)
else:
    raise SystemExit('Seata 未就绪，请查看 docker compose logs seata')
PY
export JWT_SECRET=${JWT_SECRET:-$(python3 -c 'import base64, secrets; print(base64.b64encode(secrets.token_bytes(32)).decode())')}
for migration in infra/migrations/*.sql; do
  docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --default-character-set=utf8mb4' < "$migration"
done
if [[ "$semantic" == 1 ]]; then
  vectors up -d --wait --wait-timeout 150
  if ! vectors exec -T ollama ollama show bge-m3 >/dev/null 2>&1; then
    vectors exec -T ollama ollama pull bge-m3
  fi
  python3 scripts/init_vectors.py
fi
export DEMO_ENABLED=true DEMO_FAILURE_ENABLED=true
launch() {
  local name="$1"
  shift
  "$@" >"logs/$name.log" 2>&1 9>&- &
  pids+=("$!")
}
for service in inventory orders checkout; do
  launch "$service" java -Xms64m -Xmx256m -jar "transactions/$service/target/tx-$service-1.0.0.jar"
done
launch store java -Xms64m -Xmx384m -jar store/target/assignment5-integrated-1.0.0.jar --spring.profiles.active=assignment4,assignment5,storefront
launch catalog java -Xms64m -Xmx256m -Dcsp.sentinel.log.dir="$PWD/logs/sentinel" -jar catalog/target/assignment7-1.0.0.jar
launch frontend node frontend/node_modules/vite/bin/vite.js preview frontend --config frontend/vite.config.js --host 127.0.0.1 --port 5173 --strictPort
python3 - <<'PY'
import time, urllib.request
client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
paths = ['/', '/api/books?page=1']
for url in ['http://127.0.0.1:18081/health', 'http://127.0.0.1:18082/health', 'http://127.0.0.1:18087/demo/health'] + ['http://127.0.0.1:5173' + p for p in paths]:
    for _ in range(90):
        try:
            with client.open(url, timeout=3):
                break
        except OSError:
            time.sleep(1)
    else:
        raise SystemExit(f'{url} 未就绪，请查看 logs/ 中对应服务的日志。')
PY
echo "$$" > logs/launcher.pid
echo '电子书店 http://127.0.0.1:5173/  ·  另开终端执行 bash verify.sh'
echo 'Neo4j Browser http://127.0.0.1:7474/browser/  ·  Ctrl+C 停止本项目，MySQL 和 Neo4j 数据保留。'
if [[ "$semantic" == 1 ]]; then
  echo 'AI 语义搜书 · Attu http://127.0.0.1:18088/ · 连接 milvus:19530 · 另开终端执行 bash verify.sh 11'
fi
while [[ ! -e "logs/stop-$$" ]]; do
  for pid in "${pids[@]}"; do kill -0 "$pid" 2>/dev/null || { echo '服务退出，请查看 logs/' >&2; exit 1; }; done
  sleep 2
done
