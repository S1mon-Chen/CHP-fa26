# 作业 11　基于 Milvus 的书城语义检索

陈熹朗　524031910668

采用方案 A。提交包里的 `bookstore/` 保留了原项目的相对路径，包含本次改动、独立运行检索后端所需的目录服务源码和建表脚本、8 张运行原图。实验报告在压缩包根目录。完整网页沿用原书城的 React 工程，单独运行后端的步骤见下文。

## 在已有书城中演示

将提交包中 `bookstore/` 的内容合入已有的同名目录。使用 Docker Compose v2 或更新版本、JDK 21 或 23、Maven 3.9+、Python 3.9+、Node.js 22.22.2+ 或 24.15+ 及 npm。Python 脚本仅使用标准库。从书城目录执行以下命令。

```bash
bash start.sh
```

首次启动需联网下载镜像和约 1.2 GB 的 bge-m3 模型。本机使用 Docker Desktop，分配约 8 GB 内存。模型和向量库保存在独立的命名卷中。启动完成后另开终端，在同一目录执行 `bash verify.sh 11` 只读验收。演示结束可按 Ctrl+C 或运行 `bash stop.sh`。

1. 打开 [书城首页](http://127.0.0.1:5173/)，访客即可操作。在页头普通搜索框输入“两台服务器同时修改订单，怎样避免互相覆盖？”，显示 0 本。
2. 打开“AI 语义搜书”，在描述框输入同一句话或点击对应示例。默认前三名为《设计数据密集型应用》《写给大家看的设计书》《深入理解 Java 虚拟机》。第一本的书名、作者、分类和简介均与查询没有相同汉字。
3. 点击第一本书，核对详情页作者和售价。返回结果页，选择“计算机”，最高价填 100，再点击“语义搜索”。结果为《深入理解 Java 虚拟机》和《Redis 设计与实现》。将最高价改为 128 元，原首位图书再次入选。
4. 打开 [Attu](http://127.0.0.1:18088/)，使用预填的 `milvus:19530` 连接。在 `default` 库选择 `book_vectors`，点击 `embedding` 和“索引”查看 HNSW、COSINE、M 和 efConstruction，点“数据”查看 12 本书。

### 接口

`GET /api/books/semantic-search` 接收必填描述 `q`（1 至 300 字），可选 `category`、`maxPrice`（元，含上限）和 `topK`（1 至 12，默认 3）。返回按余弦相似度降序排列的数组。每项包含 `id`、`title`、`author`、`category`、`description`、`price`、`score`。无符合条件的书时返回空数组。参数不合法返回 400，向量服务不可用返回 503。

```bash
curl -G http://127.0.0.1:18087/api/books/semantic-search \
  --data-urlencode 'q=两台服务器同时修改订单，怎样避免互相覆盖？' \
  --data-urlencode 'category=计算机' --data 'maxPrice=100' --data 'topK=3'
```

## 仅用提交包运行后端

这条路径适合没有原前端的环境。如果完整书城已运行，可直接测试上面的接口。从解压后的 `bookstore/` 执行下列命令。原项目中只启动 MySQL 和 Redis，另启动本次实验的三个容器。

```bash
docker compose up -d --wait mysql redis
for sql in infra/migrations/*.sql; do
  docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --default-character-set=utf8mb4' < "$sql"
done
docker compose -f compose.semantic.yml up -d --wait --wait-timeout 150
docker compose -f compose.semantic.yml exec -T ollama ollama show bge-m3 >/dev/null 2>&1 || \
  docker compose -f compose.semantic.yml exec -T ollama ollama pull bge-m3
python3 scripts/init_vectors.py
mvn -f catalog/pom.xml package
java -jar catalog/target/assignment7-1.0.0.jar
```

目录服务沿用了书城原来的 Maven 构件名。另开终端，在相同目录直接测试 18087 端口。

```bash
BOOKSTORE_URL=http://127.0.0.1:18087 bash verify.sh 11
```

结束时，在 Java 终端按 Ctrl+C，再执行 `docker compose -f compose.semantic.yml stop` 和 `docker compose stop mysql redis`。

## 实现与证据

| 相对 bookstore 的位置 | 内容 |
|---|---|
| `compose.semantic.yml`、`infra/milvus/` | Milvus 2.6.18 单机版、嵌入式 etcd、Attu 2.6.4 和 Ollama 0.13.5。为小样本调低建索引行数阈值 |
| `infra/migrations/03-book-descriptions.sql`、`scripts/init_vectors.py` | 补充书号 1 至 12 的空白简介。批量生成 1024 维向量，创建集合与 HNSW 索引，按书号 Upsert 并回读 |
| `catalog/src/main/resources/application.properties`、`catalog/src/main/java/com/bookstore/cache/semantic/` | 目录服务的连接参数、Embedding 调用、Milvus 检索、批量回查和控制器 |
| `frontend/src/pages/SemanticSearchPage.jsx`、`frontend/src/services/bookService.js`、`frontend/vite.config.js` | 独立搜索页、请求参数和目录代理。页面通过已有图书上下文打开详情 |
| `scripts/verify_semantic.py`、`frontend/src/test/semantic-search.test.jsx` | 真实接口验收及前端交互测试。逐本计算余弦值仅用于独立核对 ANN 返回值 |
| `evidence/11-*.png` | Attu 索引和数据、同句普通搜索与语义搜索、筛选、详情、文学查询和手机页面 |

修改样书价格、书名或简介后，重新执行 `python3 scripts/init_vectors.py`。该脚本只同步 12 本样书，启动时对比当前数据与已有向量，跳过未变更的记录。没有配置持续同步或全库检索。实际得分可能因模型版本和浮点计算环境略有差异。

配置可对照 [Milvus 单机部署](https://milvus.io/docs/v2.6.x/install_standalone-docker.md)、[Milvus 过滤检索](https://milvus.io/docs/v2.6.x/filtered-search.md)、[Ollama 向量接口](https://docs.ollama.com/api/embed) 和 [bge-m3 模型说明](https://huggingface.co/BAAI/bge-m3)。
