# C2 MySQL / InnoDB 性能调优（MySQL / InnoDB Performance Tuning）

书店的“我的订单”只显示最近 20 笔。数据库可能读完一万笔订单，筛出这位读者的记录，排好序再返回 20 笔。它也可以直接找到这位读者的最新一笔，沿索引读满 20 笔就停。索引决定查询要访问哪些页，Buffer Pool 决定其中哪些页需要从存储读取。每插入一笔订单，数据库还要为它维护相应的索引记录。

| 想回答的问题 | 课程材料 |
| --- | --- |
| 一次查询走哪棵树？联合索引怎样支持筛选和排序？ | [HTML 第 3–12 页](C2-MySQL-or-InnoDB-Performance-Tuning/3.html) · [优化（一）PPT，第 3–25 页](11-mysql-optimization-1.pptx) |
| 一个数据页能装多少行？长文本放在哪里？ | [HTML 第 13–20 页](C2-MySQL-or-InnoDB-Performance-Tuning/13.html) · [优化（一）PPT，第 26–38、50–56 页](11-mysql-optimization-1.pptx) |
| 为什么大表扫描会拖慢其他查询？脏页何时写回？ | [HTML 第 21–29 页](C2-MySQL-or-InnoDB-Performance-Tuning/21.html) · [优化（二）PPT，第 14–20 页](12-mysql-optimization-2.pptx) |
| 怎样导入大表，定位锁等待、临时表和磁盘瓶颈？ | [HTML 第 30–38 页](C2-MySQL-or-InnoDB-Performance-Tuning/30.html) · [优化（二）PPT，第 3–12 页](12-mysql-optimization-2.pptx) · [优化（一）PPT，第 39–49 页](11-mysql-optimization-1.pptx) |

课件以 MySQL 8.0 的 InnoDB 为主，下文标出涉及的小版本差异。[第 40 页的三道思考题](C2-MySQL-or-InnoDB-Performance-Tuning/40.html)分别在第 6 节（扫描与缓存）、第 2 节（随机主键）、第 5 节（行溢出）解答。

## 1. 给慢查询建立基线

调优金字塔给出的排查顺序是业务访问方式与数据模型、SQL 与索引、存储引擎与内存、硬件与操作系统。比如订单页只展示编号和时间，查询却把每笔的长备注也取出，缩小投影就能同时减少回表、读页和网络传输。CPU 利用率低还可能是会话在等锁，判断磁盘瓶颈要同时看 I/O 延迟和等待事件。[调优金字塔](C2-MySQL-or-InnoDB-Performance-Tuning/3.html)

先划定业务时段，记录请求量、吞吐、p95 延迟（95% 的请求在该耗时内完成）和错误率。慢查询日志可以找单次耗时长的 SQL，Performance Schema 可以按语句摘要把不同参数的同类调用合在一起。下面在已选中的业务库里按**累计数据库耗时**查找候选语句。一条只需 5 ms 却执行十万次的查询，累计也要 500 秒。

```sql
SELECT DIGEST_TEXT,
       COUNT_STAR AS calls,
       ROUND(SUM_TIMER_WAIT / 1e12, 2) AS total_seconds,
       ROUND(SUM_ROWS_EXAMINED / NULLIF(COUNT_STAR, 0), 1) AS examined_per_call,
       ROUND(SUM_ROWS_SENT / NULLIF(COUNT_STAR, 0), 1) AS sent_per_call
FROM performance_schema.events_statements_summary_by_digest
WHERE SCHEMA_NAME = DATABASE() AND DIGEST IS NOT NULL
ORDER BY SUM_TIMER_WAIT DESC
LIMIT 10;
```

摘要计数会跨请求累积。比较两个时段时，在各自的起终点按库和摘要取差值，再用增量算平均数。对选中的 SQL，先用 `EXPLAIN` 看优化器估算的路径，再用 `EXPLAIN ANALYZE` 看实际执行。复测时固定数据分布、参数、并发和缓存冷热，一次只改一个条件，并核对结果集。[语句摘要表](https://dev.mysql.com/doc/refman/8.0/en/performance-schema-statement-summary-tables.html) · [EXPLAIN 手册](https://dev.mysql.com/doc/refman/8.0/en/explain.html)

## 2. 一次查找会经过哪些页

InnoDB 普通索引采用 B+Tree。一个树节点对应一个索引页，默认页大小为 16 KiB。内部页存分隔键和子页指针，一个节点能指向多少个子页称为**扇出**。在叶页内，页目录帮助定位记录。相邻叶页按键序链接，所以范围查询只需从根定位一次起点，再沿叶页向后读。

拿课件的假设算一遍。按扇出 1,024、每个叶页 100 行估算，2,000 万行需要 20 万个叶页，上一层需要 196 页，一个根页就能指向它们。主键点查经过三层，其中已经在 Buffer Pool 里的页可以直接从内存访问。实际页数取决于键宽、行宽和填充率。[B+Tree 页与扇出算例](C2-MySQL-or-InnoDB-Performance-Tuning/4.html)

| 访问路径 | 叶页存什么 | 订单查询怎样取值 |
| --- | --- | --- |
| 聚簇索引 | 按聚簇键组织行记录，长字段可带页外指针 | 给定主键 `order_id`，定位叶页就能读到订单金额。 |
| 二级索引 | 二级键，以及定位聚簇记录所需的主键列 | 按 `customer_id` 找到主键，再查聚簇索引取金额。这一步叫**回表**。 |
| 覆盖索引 | 同一棵二级索引已经含有本次查询所需的列 | 若叶页有客户、时间和订单号，只取订单号和时间通常可直接返回。覆盖取决于这条 SQL 的筛选、排序和投影。 |

每张 InnoDB 表有一棵聚簇索引。引擎先选显式主键，再选第一个所有列均为 `NOT NULL` 的唯一索引，两者都缺失时才生成 6 字节隐藏行 ID。二级索引要带聚簇键，所以主键越宽，每棵二级索引也越大。并发更新时，一致性读有时还得访问聚簇记录和 Undo 来确认可见版本，即使查询所需列都在二级索引里。[聚簇与二级索引](https://dev.mysql.com/doc/refman/8.0/en/innodb-index-types.html) · [二级索引与 MVCC](https://dev.mysql.com/doc/refman/8.0/en/innodb-multi-versioning.html)

**思考题 2 · 随机 UUID 为什么会影响缓存？** 把一条新记录插入已满叶页的中间，InnoDB 可能要分配新页、搬动部分记录，并更新父页。随机键让连续插入落到分散的页，扩大正在写的工作集。递增主键的写入则集中在树的一端。手册给出的典型聚簇页填充率是顺序插入约 15/16，随机插入约 1/2 到 15/16。课件图中对半分裂说明的是一次分裂后的页内空余，整池的有效数据密度取决于后续写入与访问分布。把文本 UUID 改成 `BINARY(16)` 可缩短键，随机 UUID 的插入顺序仍然分散。[课件的页分裂图](C2-MySQL-or-InnoDB-Performance-Tuning/7.html) · [InnoDB 索引的物理结构](https://dev.mysql.com/doc/refman/8.0/en/innodb-physical-structure.html)

## 3. 用执行计划验证“最近 20 笔订单”的索引

在空的练习库中执行以下 SQL。样本有 100 位顾客，每人 100 笔订单，同一顾客每天有两笔。`order_id` 用来打破时间相同的并列，使前后两次查询的结果可以逐行核对。

```sql
CREATE TABLE c2_orders (
    order_id    BIGINT UNSIGNED PRIMARY KEY,
    customer_id INT UNSIGNED NOT NULL,
    created_at  DATETIME NOT NULL,
    total       DECIMAL(10,2) NOT NULL
) ENGINE=InnoDB;

INSERT INTO c2_orders (order_id, customer_id, created_at, total)
WITH RECURSIVE seq(n) AS (
    SELECT 0
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 99
), numbers(n) AS (
    SELECT 100 * a.n + b.n FROM seq AS a CROSS JOIN seq AS b
)
SELECT n + 1, MOD(n, 100),
       DATE_ADD('2026-01-01', INTERVAL (n DIV 200) DAY), 39.90
FROM numbers
ORDER BY n;
```

先记录基线。MySQL 8.0.18 起支持 `EXPLAIN ANALYZE`，它会实际运行后面的查询。读树形计划时，从缩进最深的访问节点向外看筛选、排序和 `Limit`。`actual` 部分的 `rows` 是每轮平均输出行数，`loops` 是执行次数。

```sql
EXPLAIN ANALYZE
SELECT order_id, created_at
FROM c2_orders
WHERE customer_id = 42
ORDER BY created_at DESC, order_id DESC
LIMIT 20;
```

再建立下面的索引，重跑上面同一条 `EXPLAIN ANALYZE`。去掉开头的 `EXPLAIN ANALYZE` 就能核对列表，首两笔订单号应为 `9943`、`9843`。

```sql
CREATE INDEX ix_customer_recent
    ON c2_orders (customer_id, created_at DESC, order_id DESC);
```

在 MySQL 8.4.8 独立实例上运行这份样本，前后两次返回的 20 行及其顺序完全一致。

| 看执行计划的哪一层 | 只有主键 | 加上 `ix_customer_recent` |
| --- | --- | --- |
| 找到顾客 | `Table scan` 输出 10,000 行，`Filter` 留下 100 行 | `Covering index lookup` 按 `customer_id = 42` 定位，向上层交付 20 行 |
| 找到最新 20 笔 | `Sort` 按时间、订单号取前 20 行，再交给 `Limit` | 上层只有 `Limit`，索引按所需顺序读满 20 行就停 |
| 怎样读估算 | 全表扫描的实际行数在最底层，根节点只显示返回的 20 行 | 索引节点估算这一客户有 100 行，实际因 `LIMIT` 提前停止，`rows=20 loops=1` |

若页面还要显示 `total`，这个索引仍能筛选、排序，但读取金额需要回表。把金额也加入索引可以覆盖新查询，代价是索引变宽、金额更新时也要维护它。拿“只回表 20 次”的成本与增加索引的长期写入成本作比较，才能决定是否值得。[课件的覆盖索引示例](C2-MySQL-or-InnoDB-Performance-Tuning/12.html)

## 4. 联合索引能定位、过滤和排序到哪一步

索引 `(a, b, c)` 按字典序排列。固定 `a`，组内的 `b` 有序。再固定 `b`，更小的组内才按 `c` 排序。判断一条 SQL 能怎样使用索引，可以把满足条件的键在纸上圈出来，看它们是否连成一段。这里看索引列的顺序，SQL 中 `AND` 两侧的书写顺序可以交换。[联合索引的叶页示意](C2-MySQL-or-InnoDB-Performance-Tuning/8.html)

| 查询条件或目标 | 在 `(a, b, c)` 上怎样读 |
| --- | --- |
| `a = 1 AND b = 2 AND c = 3` | 三列一起定位。若是普通索引，同键值可能有多条记录。 |
| `a = 1 AND c = 3` | 可先定位 `a = 1` 这一段。不同 `b` 组内各有自己的 `c = 3`，还要在段内筛选。 |
| `a = 1 AND b > 2 AND c = 3` | 前两列圈定扫描区间，`c` 仍可用于过滤。若需要回表并采用索引条件下推（ICP），引擎先在二级索引上测试 `c`，只为通过的记录取整行。 |
| `a = 1 ORDER BY b, c` | 该段索引已按要求排列，有机会省掉排序。放开 `a` 后，各组间的 `b, c` 次序会重新开始。 |
| 只对 `b` 做范围限制 | 无法按普通最左前缀直接圈成一段。8.0.13 起，符合条件时优化器可枚举不同的 `a`，在每组做范围查找（Skip Scan）。 |

例如对 `(status, created_at)` 查询 `SELECT status, created_at FROM t WHERE created_at >= '2026-11-01'`。当状态种类少、时间条件很窄时，逐个状态跳读可能合算。MySQL 的 Skip Scan 要求单表、查询只引用索引列，并对范围条件有要求，`GROUP BY` 或 `DISTINCT` 也会限制它。以实际计划的 `Using index for skip scan` 为准。分别给两列建单列索引时，优化器有时能用 Index Merge 合并候选行，但两个单列索引并不提供这组联合顺序。[范围访问与 Skip Scan](https://dev.mysql.com/doc/refman/8.0/en/range-optimization.html#range-access-skip-scan)

### 长字符串、排序方向和索引可见性

- **前缀索引。** `INDEX(email(12))` 只存文本的前 12 个字符，二进制串的前缀以字节计。可在代表性数据上比较 `COUNT(DISTINCT LEFT(email, 12))` 和 `COUNT(DISTINCT email)`，再检查常查前缀有多少重名。前缀很短时索引小，相同前缀的候选却多。查询完整邮箱仍需核对原值，同前缀内也没有完整邮箱的排序保证。默认 16 KiB 页下，单列索引前缀在 `DYNAMIC` 中最多 3,072 字节，在 `COMPACT` 中最多 767 字节。[前缀长度与单位](https://dev.mysql.com/doc/refman/8.0/en/create-index.html) · [InnoDB 索引限制](https://dev.mysql.com/doc/refman/8.0/en/innodb-limits.html)
- **降序索引。** 8.0 的 InnoDB 能实际存储降序键。按 `(score DESC, id ASC)` 排列的排行榜可正向读这个索引，若两列方向一起反转，可反向读。只反转其中一列时，需要重新判断排序。订单实验中时间相同的两笔也有确定次序，靠的是 `ORDER BY` 和索引都指定了 `order_id DESC`。[降序索引](https://dev.mysql.com/doc/refman/8.0/en/descending-indexes.html)
- **不可见索引（Invisible Index）。** 想知道去掉普通索引会影响哪些 SQL，可以先将它设为 `INVISIBLE`。优化器默认忽略它，引擎仍维护索引和唯一性约束。观察应覆盖低频报表，出现回退可改回 `VISIBLE`。单个测试会话可通过 `use_invisible_indexes=on` 让优化器把它列入候选。显式主键和充当隐式主键的索引必须可见。[不可见索引](https://dev.mysql.com/doc/refman/8.0/en/invisible-indexes.html)

传统 `EXPLAIN` 中，`key` 是选中的索引，`type` 表示访问方式（如 `ALL` 全表扫描、`ref` 按非唯一键查找），`rows` 是估算行数。`Extra` 中的 `Using index` 表示可从索引取得查询所需的值，`Using index condition` 表示发生了索引条件下推，`Using filesort` 表示需要额外排序，排序可能全部在内存中完成。[EXPLAIN 输出字段](https://dev.mysql.com/doc/refman/8.0/en/explain-output.html)

B+Tree 也支持区间和固定前缀查询，例如 `LIKE 'Chen%'`。空间数据的 `SPATIAL` 索引可用 R-tree 按最小包围矩形查找，`FULLTEXT` 用倒排索引把词项映射到文档。MEMORY 表默认用 HASH 索引做完整键的等值查找，需要范围查询时可选 BTREE。它适合可重建的数据，服务器重启后保留表定义，行数据会清空。[课件的索引类型对照](C2-MySQL-or-InnoDB-Performance-Tuning/5.html) · [MEMORY 引擎](https://dev.mysql.com/doc/refman/8.0/en/memory-storage-engine.html)

## 5. 行宽、排序规则与行溢出

字段每缩短一个字节，收益会随行数和包含它的索引数累积。整数 `TINYINT / SMALLINT / MEDIUMINT / INT / BIGINT` 分别占 1、2、3、4、8 字节。若状态值的业务范围容得下，把一千万行的状态从 `INT` 改为 `TINYINT`，单算这列的值就相差约 30 MB。主外键两侧要对齐类型和有无符号，金额可用约定精度的 `DECIMAL`。是否允许 `NULL` 则取决于业务，例如未支付订单的支付时间就可以为空。[数据类型与页密度](C2-MySQL-or-InnoDB-Performance-Tuning/13.html)

IPv4 地址可用 `INET_ATON()` 转成 `INT UNSIGNED` 的 4 字节值，展示时用 `INET_NTOA()` 转回文本。反过来，带前导零的书号有文本含义，转成整数会丢失信息。文本采用 `utf8mb4` 时，一个字符最多占 4 字节。排序规则还定义“两个字符串是否相等”，影响筛选、连接和唯一约束。例如 `utf8mb4_0900_ai_ci` 忽略重音和大小写，`utf8mb4_bin` 按字符码值比较，`VARBINARY` 按字节比较。关联字符串列应尽量统一字符集和比较规则。[IPv4 算例](C2-MySQL-or-InnoDB-Performance-Tuning/14.html) · [二进制字符串与排序规则](https://dev.mysql.com/doc/refman/8.0/en/charset-binary-collations.html)

**思考题 3 · 同一个长字段，COMPACT 和 DYNAMIC 的叶页各存什么？** 设订单备注声明为 `VARCHAR(10000)`。如果某条备注只写了十几个字，整行装得下时可以就地存储。当一行的实际字节太多，引擎会挑选较长的变长列放到溢出页，直到聚簇记录能放进页内。下面比较的是**已被选中移到页外的长列**。[课件的行溢出图](C2-MySQL-or-InnoDB-Performance-Tuning/17.html) · [InnoDB 行格式](https://dev.mysql.com/doc/refman/8.0/en/innodb-row-format.html)

| 行格式 | 长列发生溢出后，聚簇叶页保留什么 | 查询上的取舍 |
| --- | --- | --- |
| `REDUNDANT`、`COMPACT` | 长列前 768 字节，加 20 字节页外指针 | 即使订单列表只取小字段，长列的前缀仍占叶页空间。 |
| `DYNAMIC`（8.0 默认） | 整个列值可放到页外，页内只留 20 字节指针 | 同样大小的叶页能放下更多订单。读取完整备注时还要沿指针取溢出页。 |
| `COMPRESSED` | 支持与 `DYNAMIC` 类似的页外存储，同时压缩数据页 | 可节省存储与 I/O，读写还要承担解压、重压缩的 CPU 成本。适合用实际归档数据和更新频率验证。 |

这里首先提高的是**叶页的行密度**。内部页的扇出还取决于索引键和指针的宽度。表设计还有两道独立限制。

1. **MySQL 的行定义。** 行的内部表示最多 65,535 字节，包含长度等开销。`utf8mb4` 下两个 `VARCHAR(10000)` 的声明最大数据量就有 80,000 字节。业务上合适的长内容可改用 `TEXT/BLOB`，这类列在这一层的限额中每列计入 9–12 字节。
2. **InnoDB 的页内记录。** 默认 16 KiB 页上，记录的页内部分要小于约半页。即使通过 65,535 字节检查，太多无法外移的字段仍可能触发 `ERROR 1118 (Row size too large)`。列数也有两层上限，MySQL 为 4,096，InnoDB 为 1,017。遇到宽表要先辨认触发了哪一层。[行长与列数限制及算例](https://dev.mysql.com/doc/refman/8.0/en/column-count-limit.html)

列表只需要书名和价格时，可以让详情页按书号单取简介或封面，必要时把大字段放到一对一的详情表中。若业务按字节精确匹配长 URL，可给 `CRC32(url)` 的结果建索引，用 `WHERE url_crc = CRC32(?) AND url = ?` 查询，两处绑定相同的 URL。前一个条件缩小候选，后一个条件排除哈希碰撞。若业务忽略大小写等差异，写入和查询须按同一等价规则规范化后再求摘要，以免漏掉等价的 URL。[大字段拆分与哈希代理列](C2-MySQL-or-InnoDB-Performance-Tuning/19.html)

## 6. Buffer Pool 如何留下常用页

Buffer Pool 以**页**为单位缓存数据和索引，容纳一页的内存空间叫**页帧**。同一顾客反复看订单，根页和相应叶页都可能已经在内存中。换成遍历全部历史订单的报表，大量只读一次的叶页也会进入同一个池。两种访问争用页帧时，新页进入链表的位置和晋升条件决定哪些页能留下。

```mermaid
flowchart LR
    R["按需读入或预读"] --> O["Old 区首部"]
    O -->|"首次访问后，过了时间窗又被访问"| Y["Young 区首部"]
    O -->|"一直没有再用，逐步老化"| T["Old 区尾部"]
    T -->|"干净页可淘汰"| F["空闲页帧"]
```

**思考题 1 · 报表连续读同一页里的许多行，会把整张表变成热数据吗？** 默认 `innodb_old_blocks_pct=37`，Old 约占 LRU 链表的 3/8，Young 约占 5/8。假设扫描在 0 ms 首次访问某页，接着 5 ms 内读完该页的订单。默认 `innodb_old_blocks_time=1000`，这些短时间内的访问均留在 Old。若这页仍驻留，1.2 秒后又有业务访问，它才有机会晋升 Young。将时间窗设为 0 会让扫描页更容易晋升，原有热页更容易被挤出。效果取决于热数据规模和访问间隔。[课件的 LRU 图](C2-MySQL-or-InnoDB-Performance-Tuning/24.html) · [抗扫描与晋升时间窗](https://dev.mysql.com/doc/refman/8.0/en/innodb-performance-midpoint_insertion.html)

### 容量、实例与预热

- **容量和 Chunk。** 先估算活跃数据、索引占多少页，并给操作系统、连接、排序和临时表留内存。8.0 调整 `innodb_buffer_pool_size` 的步长是 `innodb_buffer_pool_chunk_size × innodb_buffer_pool_instances`。PPT 的例子用 128 MiB 的 Chunk、16 个实例，步长为 2 GiB，请求 9 GiB 会向上对齐到 10 GiB。用 `SELECT @@innodb_buffer_pool_size;` 查实际值。[容量与对齐](https://dev.mysql.com/doc/refman/8.0/en/innodb-buffer-pool-resize.html)
- **多个实例。** 每个页按哈希分配给一个实例，各实例分别管理空闲页、LRU 和刷脏链表，可降低高并发下的互斥竞争。8.0 的多实例设置在总池至少 1 GiB 时生效，分得过细会使每个实例能调度的页变少。是否拆分要看内存和争用指标。[多个 Buffer Pool 实例](https://dev.mysql.com/doc/refman/8.0/en/innodb-multiple-buffer-pools.html)
- **预读（Read-Ahead）。** 16 KiB 页时，一个区（extent）有 64 页。线性预读在当前区的顺序访问达到阈值时异步取下一个区，默认阈值是 56 页。随机预读从同一区已经驻留的相邻页推测还会访问其余页，8.0 默认关闭。预读节省后续等待，也可能把用不上的页带进池中。[预读触发条件](https://dev.mysql.com/doc/refman/8.0/en/innodb-performance-read_ahead.html)
- **重启预热。** `innodb_buffer_pool_dump_at_shutdown` 可在关机时把最近使用的一部分页的表空间 ID、页号写进 `ib_buffer_pool`。`innodb_buffer_pool_load_at_startup` 让启动后的后台线程按清单重新读页。`innodb_buffer_pool_dump_pct` 控制保存比例。预热仍有读盘成本，转储文件也不能用来恢复订单数据。[Buffer Pool 状态转储](https://dev.mysql.com/doc/refman/8.0/en/innodb-preload-buffer-pool.html)

### 用同一时间窗解释命中率

```sql
SHOW GLOBAL STATUS WHERE Variable_name IN (
    'Innodb_buffer_pool_read_requests', 'Innodb_buffer_pool_reads',
    'Innodb_buffer_pool_read_ahead', 'Innodb_buffer_pool_read_ahead_evicted',
    'Innodb_buffer_pool_wait_free',
    'Innodb_buffer_pool_pages_dirty', 'Innodb_buffer_pool_pages_total'
);
```

隔一段时间再取一次。当逻辑读请求的增量大于零，区间读命中率约为 `1 − ΔInnodb_buffer_pool_reads / ΔInnodb_buffer_pool_read_requests`。例如，10 秒内 100 万次逻辑读中有 1,000 次需从存储读取，命中率是 99.9%，仍相当于平均每秒 100 次未命中。将这个绝对量与设备读延迟、订单页 p95 放在一起看。若 `read_ahead_evicted` 持续增加，说明有预读页直到淘汰都没被访问。若 `wait_free` 持续增加，则有请求在等可复用的页。脏页数和总页数是当前值，两者直接相除即可看脏页占比。[Buffer Pool 监控](https://dev.mysql.com/doc/refman/8.0/en/innodb-buffer-pool.html)

## 7. 提交、刷脏与磁盘 I/O

执行 `UPDATE` 时，InnoDB 在 Buffer Pool 中改动记录所在页，把它标成**脏页**（内存内容比数据文件新），并产生描述修改的 Redo。日志先暂存在 **Log Buffer**。预写日志（WAL）要求数据页落盘前，对应的 Redo 已持久化。在通常的 `innodb_flush_log_at_trx_commit=1` 配置下，提交要等 Redo 持久化，多笔事务可以共享一次日志同步。因而用户看到“提交成功”时，订单所在的数据页仍可能是脏页，崩溃恢复可用 Redo 重放修改。[Redo 与检查点](https://dev.mysql.com/doc/refman/8.0/en/innodb-redo-log.html) · [B6 的日志与恢复笔记](../B6/B6-Database-Transactions.md)

| 机制 | 要解决的问题 | 可观察或调节的量 |
| --- | --- | --- |
| LRU 尾部刷脏 | 需要装入新页时，干净的冷页可直接淘汰，脏的冷页先要写回。Page Cleaner 提前做这件事可减少前台等待。 | 看 `Innodb_buffer_pool_wait_free` 的增量、设备写延迟。 |
| Flush List 与 Checkpoint | 写回较早变脏的页，让检查点向前推进，旧 Redo 空间得以复用。脏页比例和 Redo 生成速度都会影响刷脏。 | `SHOW ENGINE INNODB STATUS` 中比较 `Log sequence number` 与 `Last checkpoint at` 的差值趋势。8.0.30 起可结合 `innodb_redo_log_capacity` 判断日志空间压力。 |
| 刷脏水位与 I/O 预算 | `innodb_max_dirty_pages_pct_lwm` 控制何时开始提前刷脏，`innodb_max_dirty_pages_pct` 是要控制的脏页比例目标。8.0 手册给出的默认值分别是 10% 和 90%。 | `innodb_io_capacity` 估算后台可用的持续 IOPS，`innodb_io_capacity_max` 供积压时更积极地刷写。调高时同时观察前台读写延迟。 |

**如何区分池太小和刷盘追不上？** 如果读请求的未命中数持续升高，而脏页与检查点差值平稳，先看扫描和热点能否装进内存。如果批量写入时 `wait_free`、检查点差值和设备写延迟一起上升，则要查刷盘能力和写入批次。仅凭脏页占比高低，无法决定要给机器加多少内存。[Buffer Pool 刷脏](https://dev.mysql.com/doc/refman/8.0/en/innodb-buffer-pool-flushing.html) · [后台 I/O 容量](https://dev.mysql.com/doc/refman/8.0/en/innodb-configuring-io-capacity.html)

机械盘的随机寻道开销大，合并邻页写入可能划算。SSD 的随机访问代价较低，额外写入邻页也会占带宽。Unix 上的 `innodb_flush_method` 决定文件如何打开和同步。选 `fsync` 时数据文件和日志都用同步调用刷盘，`O_DSYNC` 改用同步方式打开日志。在支持的文件系统上，`O_DIRECT` 可让数据文件 I/O 绕过操作系统页缓存，减少同一页的双重缓存。提交的持久性还取决于 Redo 同步策略，启用 Binlog 时也要看 `sync_binlog`。评估刷盘方式时，用实际读写混合负载比较延迟、IOPS 和内存使用。[磁盘 I/O 课件](C2-MySQL-or-InnoDB-Performance-Tuning/33.html) · [InnoDB 刷盘方式](https://dev.mysql.com/doc/refman/8.0/en/innodb-parameters.html#sysvar_innodb_flush_method)

### Change Buffer 和自适应哈希索引各省哪一步

启用 **Change Buffer** 后，普通非唯一二级索引的目标页若尚未在内存中，可以先记下符合条件的变更，等以后读入该页或后台合并时一起应用。好处是少一次为修改冷页而发起的随机读，代价是后来合并仍要消耗 I/O。通常的唯一性检查需要访问索引以确认重复键。二级索引自身或主键含有降序列时，该二级索引不支持 Change Buffer，因此第 3 节的降序索引也有写入代价。[Change Buffer 的适用范围](https://dev.mysql.com/doc/refman/8.0/en/innodb-change-buffer.html)

**自适应哈希索引（AHI）** 针对的是读取。开启时，InnoDB 观察热点 B+Tree 键前缀的查找模式，在内存中建立哈希入口，加快重复的等值查找。换版本要核对配置，MySQL 8.0 的 `innodb_change_buffering` 默认 `all`、`innodb_adaptive_hash_index` 默认 `ON`，8.4 分别改为 `none`、`OFF`。[内存结构课件](C2-MySQL-or-InnoDB-Performance-Tuning/21.html) · [MySQL 8.4 默认值变更](https://dev.mysql.com/doc/refman/8.4/en/upgrading-from-previous-series.html)

## 8. 事务边界与批量导入

订单与明细要一起成功，可以放进一个短事务。把每次写入各自提交会增加提交次数，把整晚导入塞进一个事务又会延长持锁、保留旧版本和失败回滚的时间。合适的边界先由“哪些数据必须一起生效”决定，再对可以独立提交的工作分批。

设连接 A 在 `REPEATABLE READ` 下用普通 `SELECT` 读出昨天的订单并保留事务，连接 B 随后反复更新这些订单。A 的一致性读仍可能需要旧版本，Purge 因而不能清理仍对这个读视图可见的历史。长写事务还可能长期持有行锁，访问过表的事务也可能以元数据锁（MDL）阻塞 DDL。排查时把“谁在等行锁”“哪个事务保留了旧读视图”“DDL 在等谁”分开查。[事务管理](https://dev.mysql.com/doc/refman/8.0/en/optimizing-innodb-transaction-management.html) · [元数据锁](https://dev.mysql.com/doc/refman/8.0/en/metadata-locking.html)

```sql
SELECT trx_mysql_thread_id, trx_started, trx_state, trx_rows_locked, trx_query
FROM information_schema.innodb_trx
ORDER BY trx_started
LIMIT 10;
```

最早开始的事务若处于空闲状态，`trx_query` 可能为空，要用线程 ID 回到会话查看。在 `SHOW ENGINE INNODB STATUS` 里观察 `History list length` 的趋势，行锁等待可查 `performance_schema.data_lock_waits`。只读报表可用 `START TRANSACTION READ ONLY` 声明意图，完成后及时 `COMMIT`。启用自动提交的单条非加锁 `SELECT` 也能被识别为只读，减少分配读写事务 ID 的开销。如果主动开启的只读事务长时间保留快照，旧版本仍要留下。[只读事务的识别条件](https://dev.mysql.com/doc/refman/8.0/en/innodb-performance-ro-txn.html)

**历史订单导入的做法**

1. 按主键顺序准备数据，让相邻插入尽量落在相邻叶页。先确定订单业务键如何去重，每批的订单和明细应满足完整性约束。
2. 使用多行 `INSERT` 或 `LOAD DATA` 减少客户端往返。用显式事务把一批相关写入一起提交，记录最后成功的批次，使失败后可以从边界重试。
3. 课件举了在专用导入会话临时设置 `unique_checks=0`、`foreign_key_checks=0` 的做法。只有事先验证唯一键及父子关系才适用。导完要核对行数、重复业务键和孤儿明细，并恢复原会话设置。重新启用外键检查不会回扫此前已写入的数据。[批量导入](https://dev.mysql.com/doc/refman/8.0/en/optimizing-innodb-bulk-data-loading.html) · [外键检查的行为](https://dev.mysql.com/doc/refman/8.0/en/create-table-foreign-keys.html)
4. 用批次提交耗时、日志和磁盘压力判断能否增大批量。并发导入还涉及自增锁，MySQL 8.0 的 `innodb_autoinc_lock_mode` 默认值已是 `2`（交错分配）。因此同一批分得的自增值可能与其他批交错，应显式记录批次归属。[自增锁模式](https://dev.mysql.com/doc/refman/8.0/en/innodb-auto-increment-handling.html)

## 9. 从执行计划和状态量定位其他开销

### 报表为什么会写临时文件

计划出现 `Using temporary`，说明分组、去重或物化等操作需要内部临时表。先看有多少行进入临时表、每行是否带着大字段，以及联合索引能否提供所需顺序。8.0 默认的 TempTable 引擎从 8.0.13 起支持 `BLOB/TEXT`。8.0.28 起 `tmp_table_size` 限制单个 TempTable 内存临时表，整体内存预算由 `temptable_max_ram` 控制，溢出可使用映射文件或 InnoDB 磁盘临时表。比较 `Created_tmp_tables` 与 `Created_tmp_disk_tables` 的增量时，后者漏计映射文件的使用。[内部临时表](https://dev.mysql.com/doc/refman/8.0/en/internal-temporary-tables.html) · [计数器口径](https://dev.mysql.com/doc/refman/8.0/en/server-status-variables.html#statvar_Created_tmp_disk_tables)

等值连接也有自己的内存预算。Hash Join 可用较小的输入按连接键建哈希表，再逐行扫描另一输入探测匹配。内存足够、哈希分布均匀时，工作量接近两侧输入与输出行数之和。若同一个键在两边都重复很多次，输出本身就可能极大。`EXPLAIN FORMAT=TREE` 能看到 `Hash` 和 `Inner hash join` 等节点，超出 `join_buffer_size` 时可能落盘。8.0.18 引入 Hash Join，8.0.20 起取代原先使用 Block Nested-Loop 的情形。有合适索引的小结果集仍可能走索引嵌套循环。[Hash Join](https://dev.mysql.com/doc/refman/8.0/en/hash-joins.html)

### 开表、重用语句和回收磁盘空间

- **表句柄。** 并发会话访问同一张表时可能需要多个句柄。`Open_tables` 是当前打开量，`Opened_tables` 是累计打开次数。在预热完成、没有集中执行 `FLUSH TABLES` 的时段观察后者增速，再查 `table_open_cache`、`open_files_limit` 和系统文件描述符余量。[表缓存与打开次数](https://dev.mysql.com/doc/refman/8.0/en/table-cache.html)
- **预处理语句。** 服务器按会话缓存预处理语句及存储程序。一条连接反复执行已准备好的订单查询可以复用其内部结构，换一条连接则需在新会话准备。`max_prepared_stmt_count` 限制所有会话合计可同时持有的预处理语句数。[优化（二）PPT，第 21 页](12-mysql-optimization-2.pptx) · [语句缓存](https://dev.mysql.com/doc/refman/8.0/en/statement-caching.html)
- **空间回收。** 删除旧订单后，Purge 释放的空间可供表内重用。`DATA_FREE` 反映表空间中完全空闲的区，在共享表空间中多张表可报告同一份空闲量。若目标是把独立表空间（file-per-table）的空间还给操作系统，可评估 `OPTIMIZE TABLE` 重建表和索引。重建前要估算额外磁盘、I/O 和元数据锁等待。[空间整理课件](C2-MySQL-or-InnoDB-Performance-Tuning/37.html) · [OPTIMIZE TABLE](https://dev.mysql.com/doc/refman/8.0/en/optimize-table.html)

回到订单页。假如它**只在历史订单导入时**变慢，而执行计划仍是覆盖索引读 20 行，可以把请求的 p95 与同一时段的读页速率、`Innodb_buffer_pool_wait_free` 增量、检查点差值和磁盘延迟对齐。如果延迟随着脏页积压和设备写入排队一起升高，就降低导入速率再跑同一条查询。这样检验的是批量写入对订单读取的影响。
