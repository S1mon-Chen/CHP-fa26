# Bookstore 电子书店

打开首页即可浏览书架。图书筛选、详情、购物车结算和订单历史使用同一套商品 ID、库存、买家身份和订单号。

## 运行

需要 Docker Compose v2、JDK 21 或 23、Maven 3.9+、Node.js 22.22.2+ 或 24.15+、npm 和 Python 3.9+。

```bash
cd assignments/bookstore
bash start.sh
```

打开 [本机电子书店](http://127.0.0.1:5173/)。访客可以检索和查看图书。购买时使用 `student` / `bookstore-demo-2026` 登录，也可以注册自己的读者账号。Ctrl+C 或 `bash stop.sh` 停止本项目。账户、订单、库存和快照保存在专用 MySQL 卷中。启动脚本会为已有卷执行增量迁移。

## AI 语义搜书（作业 11）

启动脚本会在本机启用 [Milvus、Attu 与 Ollama](compose.semantic.yml)。首次运行需要下载镜像和约 1.2 GB 的 bge-m3 模型，后续运行复用 Docker 卷。若只需旧版书城，可执行 `WITH_SEMANTIC=0 bash start.sh`，此时语义接口需要另行启动向量服务。

访客可在导航里打开“AI 语义搜书”，输入“两台服务器同时修改订单，怎样避免互相覆盖？”。[首次结果](evidence/11-semantic.png)中《设计数据密集型应用》排在首位。选“计算机”、最高价 100 元并再次搜索，[结果](evidence/11-filter.png)只保留两本，点击封面打开详情。打开 [Attu](http://127.0.0.1:18088/)，点“连接”进入 `milvus:19530`，在 `default` 库选择 `book_vectors`，点 `embedding` 的“索引”页可查看 [HNSW 参数](evidence/11-attu-index.png)。

[入库脚本](scripts/init_vectors.py)只索引 MySQL 中书号 1 至 12 的样书，跳过用于压测的模拟书目。修改样书文本或价格后，运行 `python3 scripts/init_vectors.py` 同步。执行 `bash verify.sh 11` 可只读核对索引、真实余弦排名、筛选、详情与输入校验。完整的提交说明见[作业 11](../assignment11/README.md)。

## 好友在读（作业 10）

登录 `student`，打开导航栏的“好友在读”。初始书单依次为《活着》《艺术的故事》《置身事内》《乡土中国》。点击封面进入详情页，可以从详情页返回书单。书城启动后，执行 `bash verify.sh 10` 可只读核对登录、推荐排序和图书详情。

启动脚本通过 Bolt 执行 [图谱初始化脚本](infra/neo4j/init.cypher)。图数据保存在 Neo4j 专用卷里。打开 [Neo4j Browser](http://127.0.0.1:7474/browser/)，连接 `bolt://127.0.0.1:7687`。本地演示用户名为 `neo4j`，初始密码为 `bookstore-graph-2026`，首次启动前可通过环境变量 `NEO4J_PASSWORD` 覆盖。运行以下语句即可查看图谱。

```cypher
MATCH p = (:User)-[:FRIEND_OF|PURCHASED]->() RETURN p;
```

[推荐接口](store/src/main/java/com/bookstore/recommendation/)使用当前登录名查询图中的好友和购书样本，同一位好友对每本书只计一次。书城还会排除当前用户在 MySQL 中尚未取消的订单所含的书。新订单不会自动写入好友样本。[推荐页面](frontend/src/pages/RecommendationsPage.jsx)通过 `GET /api/recommend/books` 获取书单。可对照[图谱](evidence/10-neo4j.png)、[路径与人数](evidence/10-query.png)、[书单](evidence/10-recommendations.png)和[详情](evidence/10-detail.png)。

## 用一次购物走完答辩

1. **逛书架，演示复合索引（作业 8）。** 在“图书商城”选择“计算机”和“50–100 元”。结果数和当前页都来自 MySQL。在书架下方展开“查看本次检索的执行计划”，点“执行 EXPLAIN”。比较当前筛选的 type、key、rows 和 Extra。分页先通过 (category, price) 索引取书号，再取当前页的商品信息；对照查询使用 IGNORE INDEX。[检索截图](evidence/08-explain.png)
2. **点进一本书，演示缓存和限流（作业 7）。** 展开“详情访问记录”，刷新详情可观察 X-Cache。点击“检查缺失书号”会对同一个缺失 ID 读两次，依次得到 404 / NULL_MISS 和 404 / NULL_HIT。“并发读取本书 50 次”直接请求当前商品的详情接口，显示 HTTP 200、429 和缓存命中数。然后将这本书加入购物车。[详情截图](evidence/07-sentinel.png)
3. **在购物车里演示回滚（作业 6）。** 展开“本次结算的事务验证”，勾选“模拟本次订单写入失败”，点击“一键购买”。购物车会显示失败的 XID、第一本书的扣减前库存、扣减后库存和回滚后的实查值。书留在购物车中，多本书在同一个全局事务内回滚。[回滚截图](evidence/06-seata.png)
4. **用同一个购物车重新购买（作业 5、6）。** 故障勾选会在失败后自动清除。点击“一键购买”后先看到 HTTP 202 和排队号；Kafka 消费者随后调用跨库结算，提交成功后 SSE 推送订单号。刷新详情可以核对最新库存。[排队截图](evidence/05-queued.png) · [成功推送](evidence/05-kafka-sse.png)
5. **打开订单列表，演示成交快照（作业 8）。** 列表直接显示订单主表上的买家昵称和首本书名。展开该行可看完整商品明细、成交单价和 XID。点击页头自己的昵称并修改，再回到订单列表，历史订单仍显示购买时的昵称。[订单截图](evidence/08-order-snapshot.png)

## 交易链路与源码

| 书店操作 | 实现位置 |
| --- | --- |
| 检索、分页和执行计划 | [目录查询](catalog/src/main/java/com/bookstore/cache/CatalogSearch.java) · [四张业务表、复合索引和造数](infra/migrations/01-storefront.sql) |
| 读取图书详情 | [Redis Cache-Aside 与空对象](catalog/src/main/java/com/bookstore/cache/BookCacheService.java) · [Sentinel 5 QPS](catalog/src/main/java/com/bookstore/cache/BookFlowControl.java) |
| 提交购物车、查看进度 | [Kafka 生产、消费、SSE 和结算调用](store/src/main/java/com/bookstore/queue/) · [购物车](frontend/src/context/CartContext.jsx) |
| 跨库扣库存、落订单 | [Seata 全局事务及 Feign 调用](transactions/checkout/src/main/java/com/bookstore/tx/checkout/CheckoutService.java) · [库存分支](transactions/inventory/src/main/java/com/bookstore/tx/inventory/InventoryService.java) · [订单分支与成交快照](transactions/orders/src/main/java/com/bookstore/tx/orders/OrdersService.java) |
| 查看订单 | [只读订单主表的列表查询](store/src/main/java/com/bookstore/repository/OrderRepository.java) · [展开后加载明细](frontend/src/pages/OrdersPage.jsx) |

书店入口监听 5173。账户、队列与 SSE 在 8080，目录服务在 18087，Checkout、库存、订单服务分别在 18080、18081、18082。库存分支写入 `inventory_db.books`；订单分支将 `order_db.orders` 和 `order_db.order_items` 一起写入。库存和订单分别通过本库的 undo_log 参加 Seata AT 事务。队列 ID 是结算时的幂等键。消费者在事务结束后清除相应详情缓存，再把最终结果推给当前买家。

## 自动验收

书店运行时另开终端，在项目目录执行 `bash verify.sh`，也可执行 `bash verify.sh 5` 等单项命令。作业 6、8 的验收包含从书架筛选到多商品结算、回滚、订单历史及修改昵称的完整购物流程。测试会创建自己的订单并消费少量库存；作业 7 的依赖故障检查会短暂停止并恢复项目的 Redis。运行压测时避免同时手动刷新详情，以免共用 5 QPS 额度。响应、SQL 观察记录和执行计划保存在 `results/`，服务日志在 `logs/`。
