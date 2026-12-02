# C3 MySQL 备份、恢复与表分区（MySQL Backup, Recovery & Table Partitioning）

书店凌晨备份了三笔订单，上午 10:13 又收到第四笔，10:14 有人误删了订单表。只导入凌晨的备份，会少一笔已收款的订单。这些订单平时按月存在哪个分区？怎样从凌晨的备份找回 10:13 的付款，又刚好停在误删之前？

讲义以 MySQL 8.0 和 InnoDB 为主。第 2 节、第 4 节和第 5 节分别解答课后的唯一键、备份选型和 GTID 重放问题。[备份与恢复 PPT](13-mysql%20backup%20%26%20recovery.pptx) · [表分区 PPT](14-mysql%20partitioning.pptx) · [HTML 课件](C3-MySQL-Backup,Recovery&Table-Partitioning/1.html) · [课后思考题](C3-MySQL-Backup,Recovery&Table-Partitioning/40.html)

## 1. 怎么选分区键

MySQL 的**水平分区**把一张逻辑表的行按规则分开，各分区使用相同的列和索引定义。应用仍对同一个表名执行 SQL。MySQL 8.0 的 InnoDB 和 NDB 支持原生分区。对采用独立表空间的 InnoDB 表，每个分区有自己的表空间和索引树。按月分区能让数据库跳过整月的数据，也能把一个月作为归档单位。若只知道顾客编号，数据库仍可能需要在每个月的索引里各查一次。[课件第 3–4 页](C3-MySQL-Backup,Recovery&Table-Partitioning/3.html)

| 分区方式 | 一行如何找到分区 | 适合的访问方式 |
| --- | --- | --- |
| `RANGE` / `RANGE COLUMNS` | 取第一个大于键值的上界。普通 `RANGE` 用整数表达式，如 `YEAR(ordered_on)`。`RANGE COLUMNS` 可直接使用日期、字符串等列，多列按字典序比较。 | 订单按月查询或过期。11 月的上界写 12 月 1 日，这一天进入下一分区。 |
| `LIST` / `LIST COLUMNS` | 用 `VALUES IN (...)` 列出成员。普通 `LIST` 用整数表达式，`LIST COLUMNS` 也能直接按城市名等列分组。 | 将不连续的门店编号归入同一地区。未列出的值会使普通插入报错。 |
| `HASH` / `LINEAR HASH` | 用户给出整数表达式。普通 HASH 对非负值按分区数取模，例如 `HASH(customer_id)` 分 4 区时，顾客 9 落在编号 1 的分区。 | 按顾客等值访问。键值分布会影响各区负载，同一个热门顾客的行仍聚在一起。 |
| `KEY` / `LINEAR KEY` | 由 MySQL 对指定列计算哈希，字符串也可作键。`KEY()` 省略列名时优先用主键。两种 `LINEAR` 变体都用二次幂算法，增减分区时通常搬动较少的行，分布可能较不均匀。 | 希望按书号等自然键分散数据，又无需自定义整数表达式。 |

多列范围按**整个元组**比较。例如，上界为 `(5, 12)` 时，`(4, 99)` 和 `(5, 11)` 都在此上界之下，`(5, 12)` 本身进入下一区间。对可空的单列键，`RANGE` 把 `NULL` 放入最低分区，`LIST` 需要显式列出 `NULL`，`HASH` 表达式结果为 `NULL` 时按 0 处理。按月归档的订单可将日期声明为 `NOT NULL`，让缺日期的订单在写入时就暴露出来。[分区类型](https://dev.mysql.com/doc/refman/8.0/en/partitioning-types.html) · [NULL 的路由规则](https://dev.mysql.com/doc/refman/8.0/en/partitioning-handling-nulls.html)

若一个月份仍然太大，可以在顶层 `RANGE` 或 `LIST` 下按 `HASH` 或 `KEY` 再做子分区。各顶层分区的子分区数必须相同。12 个月各分 4 个子区，共有 48 个子分区，索引和维护工作也随之增加。[课件第 9 页](C3-MySQL-Backup,Recovery&Table-Partitioning/9.html)

## 2. 哪些查询能跳过整个月

在空的练习实例中建库。保留 `p_before_oct`，使 `p202610` 的范围恰好是 10 月。`p_future` 接住尚未单独建分区的未来日期。

```sql
CREATE DATABASE c3_bookstore;
USE c3_bookstore;

CREATE TABLE orders (
    order_id    BIGINT UNSIGNED NOT NULL,
    ordered_on  DATE NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    amount      DECIMAL(10,2) NOT NULL,
    PRIMARY KEY (order_id, ordered_on),
    KEY ix_customer_day (customer_id, ordered_on)
) ENGINE=InnoDB
PARTITION BY RANGE COLUMNS (ordered_on) (
    PARTITION p_before_oct VALUES LESS THAN ('2026-10-01'),
    PARTITION p202610      VALUES LESS THAN ('2026-11-01'),
    PARTITION p202611      VALUES LESS THAN ('2026-12-01'),
    PARTITION p202612      VALUES LESS THAN ('2027-01-01'),
    PARTITION p_future     VALUES LESS THAN (MAXVALUE)
);

INSERT INTO orders (order_id, ordered_on, customer_id, amount) VALUES
    (101, '2026-10-31', 7, 39.00),
    (102, '2026-11-01', 7, 42.00),
    (103, '2026-11-30', 8, 56.00);
```

```sql
EXPLAIN FORMAT=TRADITIONAL
SELECT order_id FROM orders
WHERE ordered_on >= '2026-11-01' AND ordered_on < '2026-12-01';

EXPLAIN FORMAT=TRADITIONAL
SELECT order_id FROM orders WHERE customer_id = 7;
```

看执行计划的 `partitions` 列。第一条只列出 `p202611`，其中有 102、103 两笔订单。这是优化器根据日期做的**分区裁剪（partition pruning）**。第二条列出全部五个分区，因为顾客 7 可以在任何月份下单。`ix_customer_day` 仍可用于各区内部查找。如果显式写 `FROM orders PARTITION (p202611)`，查询范围由调用者限定，即使 10 月也有这位顾客的订单，也只返回 11 月的结果。[分区裁剪](https://dev.mysql.com/doc/refman/8.0/en/partitioning-pruning.html) · [分区课件第 72–73 页](14-mysql%20partitioning.pptx)

**思考题 1 · 为什么单独声明 `UNIQUE(order_id)` 会触发 Error 1503？** InnoDB 分区表的每个唯一键（包括主键）都必须包含分区表达式用到的全部列。这样两个可能冲突的键一定落在同一区，本地唯一索引就足以判重。这里的 `PRIMARY KEY (order_id, ordered_on)` 允许编号 101 在不同日期再次出现。如果订单号必须全局唯一，可以保留普通订单表上的单列唯一约束，或用一张普通表登记唯一订单号，并在同一事务中写登记表和订单表。设计前也要检查外键，MySQL 8.0 的用户分区 InnoDB 表既不能定义外键，也不能被其他表的外键引用。[唯一键限制](https://dev.mysql.com/doc/refman/8.0/en/partitioning-limitations-partitioning-keys-unique-keys.html) · [InnoDB 分区与外键](https://dev.mysql.com/doc/refman/8.0/en/partitioning-limitations-storage-engines.html)

## 3. 从可能发生的故障倒推备份方案

| 故障 | 可以从哪里恢复 | 能恢复到哪里 |
| --- | --- | --- |
| 进程崩溃或主机掉电，磁盘和日志完好 | InnoDB 重启后用 redo 重做页变更，用 undo 回滚未提交事务 | 恢复到本机持久化日志所能重建的一致状态。 |
| 数据盘损坏 | 把独立存储上的全量备份恢复到另一实例，再按顺序应用增量 | 最后一段完好且连续的增量所覆盖的位置。 |
| 已提交的误删或误更新 | 在隔离实例恢复事故前的基线，再应用 binlog 到错误事务之前 | 得到可核对的事故前副本。普通复制也会传播这次误操作。 |

**RPO**（恢复点目标）是业务能容忍丢失多长时间的数据，**RTO**（恢复时间目标）是业务能容忍中断多久。沿用课件的例子，周日 13:00 做全备，周三 08:00 磁盘损坏。若异地只保存到周二 13:00 的日志，最后 19 小时的写入都可能丢失。若日志连续归档到周三 07:58，缺口缩为 2 分钟。假设 08:25 完成数据核验并恢复接单，实际中断为 25 分钟。后一种方案达到了 RPO 5 分钟和 RTO 30 分钟的目标。[备份课件第 17–24 页](13-mysql%20backup%20%26%20recovery.pptx) · [课件第 37 页的恢复演练](C3-MySQL-Backup,Recovery&Table-Partitioning/37.html)

备份可以从三个独立维度描述。一份 InnoDB 全量备份既可以是在线逻辑转储，也可以是在线物理热备。[MySQL 备份类型](https://dev.mysql.com/doc/refman/8.0/en/backup-types.html)

| 要决定什么 | 可选方式和代价 |
| --- | --- |
| 保存什么 | **逻辑备份**保存建表定义与行值，便于选表、迁移和检查，还原时需要装载行并建立索引。**物理备份**保存表空间等文件，适合同版本兼容环境下的整实例还原。 |
| 保存多少 | **全量**覆盖选定范围在某一时刻的全部数据。**增量**保存基线以后的变化。物理增量按日志序列号（LSN）追踪变更页，binlog 增量记录数据库变更事件，两者各有自己的恢复步骤。 |
| 备份时能否营业 | **热备**允许业务读写，**温备**在备份窗口的部分或全部时间允许读、限制写，**冷备**在服务器正常停止后复制所需文件。热备仍可能在建立一致性点时短暂持锁。 |

课件的 **3-2-1** 策略指三份数据（含工作副本）、两种存储介质、一份异地副本。把备份任务放在副本上可减轻主库的读 I/O，但备份对应的是副本**已经应用**的事务，应记录其对应的源端位点或 GTID，并检查复制延迟。卷快照要让数据、redo 等必要文件处于同一一致性点。同一块盘上的写时复制快照仍依赖原盘，需要把可还原的副本送到独立存储。归档可先压缩再加密，恢复演练也要检验密钥能否取回。[备份策略](C3-MySQL-Backup,Recovery&Table-Partitioning/15.html) · [卷快照](C3-MySQL-Backup,Recovery&Table-Partitioning/16.html) · [从副本备份](C3-MySQL-Backup,Recovery&Table-Partitioning/33.html)

## 4. 建立可以接上 binlog 的备份

### 用 mysqldump 留下三笔订单和对应位点

练习使用两个独立实例。`c3-source` 和 `c3-restore` 是用 `mysql_config_editor` 配好的连接名，分别指向只有这一个业务库的源实例和空白恢复实例。源端已启用 binlog，两端的 GTID 模式一致。下例使用 MySQL 8.0.32 及以上版本的客户端与服务端。

```sh
mysqldump --login-path=c3-source --single-transaction --quick \
  --source-data=2 --routines --events --triggers \
  --databases c3_bookstore > c3-full.sql

grep -m 1 -E '(SOURCE|MASTER)_LOG_FILE=' c3-full.sql
```

`--single-transaction` 让 InnoDB 表在同一个 MVCC 快照中读取，`--quick` 逐行取数，控制客户端内存。`--source-data=2` 把**与快照对应**的 binlog 文件名和位置写成 SQL 注释，便于恢复时接着读。这个组合在开头会为取位点短暂获取全局读锁，随后业务可以继续写。转储期间应避开对目标表的 `ALTER`、`DROP`、`TRUNCATE` 等 DDL，MyISAM 表也没有同样的事务快照保证。课件里的旧选项名为 `--master-data=2`，8.0.26 起可写成 `--source-data=2`。[课件第 19 页的快照示例](C3-MySQL-Backup,Recovery&Table-Partitioning/19.html) · [mysqldump 选项](https://dev.mysql.com/doc/refman/8.0/en/mysqldump.html)

| 希望还原什么 | 导出和导入时要配对的步骤 |
| --- | --- |
| 整个业务库及其行为 | `--databases` 包含建库和 `USE`。触发器默认随表导出，过程和函数用 `--routines`，调度事件用 `--events`。恢复后核对对象及其 `DEFINER` 账号。 |
| 先检查表结构，再装载数据 | `--no-data` 可单独导出定义用于试建表。`--no-create-info` 省略建表语句，适合把行装入已经建好的表。 |
| 分隔文本中的大量行 | `mysqldump --tab=目录` 为每张表生成两个文件。客户端写建表用的 `.sql`，服务端写含数据的 `.txt`，后者受 `FILE` 权限和 `secure_file_priv` 约束。先执行建表 SQL，再按导出时的分隔和转义设置用 `LOAD DATA INFILE` 载入行。[文本转储](https://dev.mysql.com/doc/refman/8.0/en/mysqldump-delimited-text.html) |

### 百 GB 或 TB 级库如何选工具

**思考题 3 · 整个实例宕机和只找回一张表，要付出的恢复成本有什么不同？**

| 工具 | 恢复时实际做什么 | 哪种需求值得用它 |
| --- | --- | --- |
| `mysqldump` | 用 `mysql` 执行 SQL，重建表、写入行 | 小库、选表转储、查看或移植 DDL。大库要把重新装载的时间计入 RTO。 |
| MySQL Shell | `util.dumpInstance()`、`dumpSchemas()` 或 `dumpTables()` 并行分块导出，`util.loadDump()` 并行装载。课件还介绍了第三方并行工具 `mydumper` / `myloader`。 | 需要选库选表、迁移到兼容的新版本或平台，同时希望提高逻辑导入吞吐。 |
| Percona XtraBackup / MySQL Enterprise Backup | 在线复制数据文件并收集 redo。以 XtraBackup 8.0 为例，`--prepare` 使全备达到事务一致状态。若有物理增量，按 LSN 顺序合并，中间步骤用 `--apply-log-only` 将回滚留到最后。准备完毕后，停掉目标实例，用 `--copy-back` 还原到空数据目录。 | 大实例整库恢复且 RTO 紧。恢复通常能省去逐行导入和重建索引，但需要核对工具与服务器的版本兼容性。[准备物理增量](https://docs.percona.com/percona-xtrabackup/8.0/prepare-incremental-backup.html) |

MySQL Shell 的两次调用分别在连到源端和恢复端的 JavaScript 会话中执行。目录位于运行 Shell 的机器上，恢复端会话需要能读到同一份转储，目标服务器需要启用 `local_infile`。这里只展示并行转储的用法，第 5 节演练使用前面生成的 `c3-full.sql`。[MySQL Shell 转储与装载 API](https://dev.mysql.com/doc/dev/mysqlsh-api-javascript/8.0/group__util.html)

```javascript
// 源端会话
util.dumpSchemas(["c3_bookstore"], "/backup/c3-dump", {threads: 4, consistent: true})
// 恢复端会话
util.loadDump("/backup/c3-dump", {threads: 4})
```

给 TB 级订单库制定目标时，可以让物理全备和连续 binlog 承担整库恢复，再为经常需要单独提取的库表保留逻辑转储。用一次完整演练计时，把取回备份、准备或装载、日志重放、业务校验和恢复接单都算进停机时间。[课件第 38 页的分层备份方案](C3-MySQL-Backup,Recovery&Table-Partitioning/38.html)

若遇到表损坏，MyISAM 可尝试 `REPAIR TABLE`。InnoDB 应优先从完好备份还原。严重损坏且仍需抢救数据时，可在损坏文件的副本上从最低的 `innodb_force_recovery` 级别尝试启动，再导出可读数据。[课件第 17 页的表损坏处理](C3-MySQL-Backup,Recovery&Table-Partitioning/17.html) · [InnoDB 应急导出](https://dev.mysql.com/doc/refman/8.0/en/forcing-innodb-recovery.html)

## 5. 恢复到误删之前的最后一次提交

**时间点恢复**（PITR）先导入事故前的全备，再从快照记录的位置顺序重放 binlog。用 `SHOW BINARY LOGS` 可核对文件顺序，`FLUSH BINARY LOGS` 会切换到新文件，旧文件仍须归档。若业务依赖多个库，基线和日志必须覆盖相关库及跨库事务。[PITR 与二进制日志](https://dev.mysql.com/doc/refman/8.0/en/point-in-time-recovery-binlog.html)

binlog 按事件记录变更。`ROW` 格式下，插入订单会产生行事件，而 `DROP TABLE` 这样的 DDL 仍以语句记录。每个事件的位置都是**当前文件内的字节偏移**，轮转后从新文件重新计数。因此一个可用的恢复位点必须同时给出文件名和位置。[二进制日志格式](https://dev.mysql.com/doc/refman/8.0/en/binary-log-formats.html)

在第 4 节备份成功后，以下 SQL 只在一次性的源实例执行。先写入订单 104，再轮转日志，使最后一笔付款和误删操作分处两个文件，便于观察跨文件恢复。

```sql
USE c3_bookstore;
INSERT INTO orders (order_id, ordered_on, customer_id, amount)
VALUES (104, '2026-12-02', 7, 68.00);
FLUSH BINARY LOGS;
DROP TABLE c3_bookstore.orders;
```

1. **还原基线。** 在空白恢复实例执行 `mysql --login-path=c3-restore < c3-full.sql`。此时应有 3 行，金额合计 137.00。从备份注释取出第一个文件和起始位置。
2. **定位误操作。** 在归档日志上用大致时间缩小查找范围，再沿 `# at`、GTID 和提交事件确认边界。要找的是包含 `DROP TABLE` 的**整个事务组的起点**。多个事务可能发生在同一秒，只按时分秒截断可能漏掉同秒的好事务。
3. **重放并核对。** 把文件按顺序交给一次 `mysqlbinlog`，再用一个 `mysql` 连接执行输出，避免会话临时表在换文件时丢失。`--start-position` 包含起点，只作用于首文件。`--stop-position` 排除从该位置开始的事件，只作用于末文件。[按事件位置恢复](https://dev.mysql.com/doc/refman/8.0/en/point-in-time-recovery-positions.html) · [mysqlbinlog 选项](https://dev.mysql.com/doc/refman/8.0/en/mysqlbinlog.html)

在两个 MySQL 8.4.8 独立实例的演练中，备份注释给出的起点是 `binlog.000001` 的 1580，误删事务的 GTID 事件始于 `binlog.000002` 的 198。复现时从自己的备份和日志读取文件名与位置，并把时间窗口换成实际执行练习的时段。窗口按运行 `mysqlbinlog` 的本地时区解释。

```sh
# 练习源仍可读取时，将这两个文件以原始格式归档到当前目录
mysqlbinlog --login-path=c3-source --read-from-remote-server --raw \
  binlog.000001 binlog.000002

# 查看事务边界，行变更以注释形式显示
mysqlbinlog --base64-output=DECODE-ROWS --verbose \
  --start-datetime='2026-12-02 10:13:00' --stop-datetime='2026-12-02 10:16:00' \
  binlog.000001 binlog.000002

# 保留可执行的行事件，通过同一连接重放两个文件
mysqlbinlog --start-position=1580 --stop-position=198 \
  binlog.000001 binlog.000002 > c3-replay.sql &&
  mysql --login-path=c3-restore < c3-replay.sql
```

```sql
SELECT COUNT(*) AS order_count, SUM(amount) AS total
FROM c3_bookstore.orders;

SELECT order_id, ordered_on, amount
FROM c3_bookstore.orders WHERE order_id = 104;
```

恢复后应有 **4 笔，合计 205.00**，其中 104 的金额为 68.00。第四笔和表都在，说明既补到了全备后的付款，又停在了删表之前。若线上已经继续接单，从恢复实例取回受影响的数据，与事故后的有效订单和支付流水对账，再合并。若 binlog 本身加密，可用 `mysqlbinlog --read-from-remote-server` 经持有密钥的服务器读取，并用 TLS 验证服务器身份。[加密 binlog 的读取方式](https://dev.mysql.com/doc/refman/8.0/en/point-in-time-recovery-binlog.html)

**思考题 2 · 带 GTID 的重放什么时候会被跳过？** 每个 GTID 标识一笔源事务。目标的 `@@GLOBAL.gtid_executed` 若已包含它，就会静默跳过这一笔。比如基线包含源端事务 1–40，从正确位点重放 41 时，41 仍应执行。若目标声称已执行 41 却缺少相应数据，应先核对基线及其 GTID 集合。单库逻辑转储也可能携带源实例其他库的 GTID。`mysqlbinlog --skip-gtids` 会移除输出中的源 GTID，使事务能以新事务执行，重复执行可能造成重复写入或主键冲突。这个选项适用于已确认要在独立实例重新执行特定事务的情形。常规 PITR 保留源 GTID，用事务边界排除误操作。[GTID 的自动跳过机制](https://dev.mysql.com/doc/refman/8.0/en/replication-gtids-concepts.html) · [mysqlbinlog 的 GTID 选项](https://dev.mysql.com/doc/refman/8.0/en/mysqlbinlog.html)

## 6. 滚动增加月份并归档旧订单

在恢复实例的四笔订单上继续练习。已有兜底分区 `p_future` 时，可以把它拆为 2027 年 1 月和新的兜底区。已写入的行会按新边界归位。如果原表没有 `MAXVALUE`，才可以直接用 `ADD PARTITION` 在最高端追加更大的边界。[RANGE / LIST 分区管理](https://dev.mysql.com/doc/refman/8.0/en/partitioning-management-range-list.html)

```sql
USE c3_bookstore;
ALTER TABLE orders REORGANIZE PARTITION p_future INTO (
    PARTITION p202701  VALUES LESS THAN ('2027-02-01'),
    PARTITION p_future VALUES LESS THAN (MAXVALUE)
);

CREATE TABLE orders_202610 LIKE orders;
ALTER TABLE orders_202610 REMOVE PARTITIONING;
ALTER TABLE orders EXCHANGE PARTITION p202610
    WITH TABLE orders_202610 WITH VALIDATION;

SELECT COUNT(*) AS october_rows FROM orders PARTITION (p202610);
SELECT order_id, amount FROM orders_202610;
```

`EXCHANGE PARTITION` **交换**一个分区与一张结构匹配的非分区普通表中的数据。归档表起初为空，所以交换后 `p202610` 有 0 行，而归档表里有订单 101，金额 39.00。如果普通表原来有数据，这些行会反向进入分区，默认的 `WITH VALIDATION` 会检查它们是否符合边界。交换仍需取得元数据锁，运行时间取决于锁等待和校验量。查询 `INFORMATION_SCHEMA.PARTITIONS` 能查看分区名和范围，InnoDB 的 `TABLE_ROWS` 是估算值，核对归档行数可用上例的 `COUNT(*)`。[交换分区的条件](https://dev.mysql.com/doc/refman/8.0/en/partitioning-management-exchange.html)

确认归档内容并留好独立副本后，可用 `ALTER TABLE orders DROP PARTITION p202610` 同时移除分区定义及其中的数据。整区清理省去逐行 `DELETE` 的开销。这里移除 10 月的上界后，11 月分区的下界会向前延伸，迟到的 10 月订单也能写入其中。若业务要拒绝过期订单，还需在写入时校验日期。只想清空行、保留原边界时用 `TRUNCATE PARTITION`。对于 `HASH` / `KEY`，用 `ADD PARTITION PARTITIONS n` 增加分区，用 `COALESCE PARTITION n` 减少分区并重新分布数据。[分区课件第 55–70 页](14-mysql%20partitioning.pptx) · [按时间清理数据](C3-MySQL-Backup,Recovery&Table-Partitioning/34.html)
