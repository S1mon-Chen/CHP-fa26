# 作业 10　书城好友推荐

陈熹朗　524031910668

提交包保留原书城的相对路径，包含本次功能涉及的源码、配置、脚本、运行截图和实验报告。可单独运行图谱部分。完整页面使用前期作业的书城工程。

## 在书城中运行

在已有的 `bookstore` 目录合入同路径文件，使用 Docker Compose v2、JDK 21 或 23、Maven 3.9+、Node.js 22.22.2+ 或 24.15+、npm 和 Python 3.9+。在该目录执行 `bash start.sh`。启动脚本会等 Neo4j 就绪，再运行 `infra/neo4j/init.cypher`。多次启动不会重复添加样本。

打开 [电子书店](http://127.0.0.1:5173/)，以 `student` 和 `bookstore-demo-2026` 登录，选择“好友在读”。点击封面进入书城详情。另开终端，在同一目录执行 `bash verify.sh 10` 可只读核对接口。启动终端按 Ctrl+C 停止。

## 单独复现图谱

解压提交包，从其中的 `bookstore` 目录执行下列命令。已通过 `start.sh` 启动时可以直接打开 Browser。

```bash
docker compose up -d --wait neo4j
docker compose exec -T neo4j sh -c 'exec cypher-shell -a bolt://localhost:7687 -u neo4j -p "${NEO4J_AUTH#*/}"' < infra/neo4j/init.cypher
```

访问 [Neo4j Browser](http://127.0.0.1:7474/browser/)，连接 `bolt://127.0.0.1:7687`，使用本地演示账号 `neo4j` 和初始密码 `bookstore-graph-2026`。分别执行以下语句，查看图谱、唯一性约束以及每本书的路径数与实际购买人数。

```cypher
MATCH p = (:User)-[:FRIEND_OF|PURCHASED]->() RETURN p;
```

```cypher
SHOW CONSTRAINTS YIELD name, type, labelsOrTypes, properties RETURN *;
```

```cypher
MATCH (me:User {username: 'student'})-[:FRIEND_OF*1..2]-(f:User)-[:PURCHASED]->(b:Book)
WHERE NOT (me)-[:PURCHASED]->(b) AND f <> me
RETURN b.bookId AS bookId, b.title AS title, count(*) AS paths,
       collect(DISTINCT f.username) AS buyers, count(DISTINCT f) AS friendCount
ORDER BY friendCount DESC, bookId ASC;
```

初始结果应为《活着》3 人、《艺术的故事》2 人、《置身事内》2 人和《乡土中国》1 人。经 alice 和 bob 都能找到 carol，她购买的《乡土中国》只计一人。单独运行完毕后执行 `docker compose stop neo4j`。

## 核心文件

以下路径相对于 `bookstore`。

| 位置 | 用途 |
| --- | --- |
| `compose.yml`、`infra/neo4j/init.cypher` | 单机 Neo4j、唯一性约束与样本 |
| `store/pom.xml`、`store/src/main/resources/application-storefront.properties` | Spring Data Neo4j 依赖与 Bolt 配置 |
| `store/src/main/java/com/bookstore/recommendation/` | 图实体、事务管理、参数化查询、结果映射与推荐接口 |
| `store/src/main/java/com/bookstore/repository/OrderItemRepository.java` | 读取当前用户未取消订单的书号 |
| `frontend/src/services/bookService.js`、`frontend/src/pages/RecommendationsPage.jsx` | 调用推荐接口、渲染书单和打开详情 |
| `frontend/src/App.jsx`、`frontend/src/components/Header.jsx`、`frontend/src/pages/BookDetailPage.jsx` | 桌面及手机导航、从详情返回 |
| `scripts/verify_recommendations.py`、`frontend/src/test/recommendations.test.jsx` | 接口验收与前端测试 |
| `evidence/10-*.png` | Neo4j Browser 图谱与查询、书城书单与详情原图 |

接口 `GET /api/recommend/books` 从登录凭证确定账号。好友及其购买关系取自 Neo4j 样本，新增订单不自动写入图谱。为避免继续推荐用户刚下单的书，接口还会过滤其 MySQL 未取消订单中的书号。因此实际购买后的列表可能短于初始结果。
