# C6 NoSQL 时序数据库（NoSQL Time-Series Databases）

一辆车在 12:00、12:04、12:05 上报的电池温度分别是 32、38、44 ℃。按每次上报等权计算，十分钟内的平均温度是 **38 ℃**。如果仪表盘只保存每五分钟的均温，再用两个均温求平均，却会得到 **39.5 ℃**。要解释这 1.5 ℃ 的差距，得先弄清一条记录代表什么、边界上的点归哪个窗口，以及汇总后还留下了什么。[原始 PPT](18-timeseries%20db.pptx) · [HTML 讲义大纲](C6-NoSQL-Time-Series-Databases/2.html)

[窗口查询](#3-五分钟均温怎样算) · [降采样与保留期](#5-分片降采样和保留期) · [引擎选型](#6-influxdb-3-与-timescaledb-怎么选) · [Java 读写](#7-从-java-示例看一次完整读写) · [课后题与实验](#9-课后思考与实验)

## 1. 什么数据适合放进时序数据库

**时序数据库**（Time-Series Database，TSDB）针对带时间戳的测量值和事件优化。车辆档案回答“这辆车属于哪个车队”，遥测记录回答“它过去一小时的温度怎样变化”。后一个问题要选出同一对象的一段历史，按时间排列，再分窗口统计。主机内存占用、接口延迟和证券逐笔行情也有类似的访问模式。[时序工作负载](C6-NoSQL-Time-Series-Databases/3.html)

| 访问特征 | 以车辆遥测为例 | 对存储的影响 |
| --- | --- | --- |
| 高频追加（Append-Only） | 新读数到达后，上一秒的读数仍有用 | 批量写入、顺序追加日志，允许断网后的迟到和补写 |
| 时间局部性（Recency Bias） | 排障查最近几分钟，月报只看趋势 | 近期留明细，远期留摘要，按时间分区回收 |
| 范围扫描与聚合 | 查某车型近一天每五分钟的最高温 | 先缩小时间和车辆范围，再读取温度列并聚合 |

按讲义假设，100 万辆车各以 1 Hz 上报，每条报文 500 B。入口每秒接收 **100 万条报文**，即 500 MB/s，一天约 **43.2 TB**（十进制）。这是未压缩的报文量。每条可以带多个测量字段，落库也可以把多条合成一次 HTTP 请求，报文数、字段值数和请求数要分开算。[车联网容量估算](C6-NoSQL-Time-Series-Databases/29.html)

若用 InnoDB 自增主键表，二级索引 `(vin, time)` 有利于单车范围查询。许多车辆交错上报时，写入还要维护分散在不同叶子页的索引项，可能增加页分裂与随机 I/O。按行清理历史记录还会产生 undo、redo。数据量适中时可以沿用关系表和时间分区，选型时重点估算写入量、常查的时间跨度，以及是否频繁关联业务表。[通用存储的开销](C6-NoSQL-Time-Series-Databases/4.html) · [时序系统选型](C6-NoSQL-Time-Series-Databases/5.html)

## 2. 从行协议读出点、序列和字段

原始 PPT 和配套 Java 工程使用 InfluxDB 2.x 的接口。**Organization** 是工作空间，**Bucket** 归属于组织，保存数据并设置保留期。下面用 `SJTU` 组织的练习桶 `c6-demo` 演示 A、B 两辆车的上报。时间均为 UTC，复现这组固定日期的样本时，桶的保留期要覆盖 2025 年 3 月 1 日。[原始 PPT，第 9–18 页](18-timeseries%20db.pptx) · [行协议](C6-NoSQL-Time-Series-Databases/7.html)

```text
battery,model=Y,vin=A cell_temp=32.0,soc=78.0 1740830400
battery,model=Y,vin=B cell_temp=26.0,soc=82.0 1740830400
battery,model=Y,vin=A cell_temp=38.0,soc=77.0 1740830640
battery,model=Y,vin=A cell_temp=44.0,soc=76.0 1740830700
```

| 行协议要素 | 从第一行读出的信息 | 在 InfluxDB 2.x 的 Flux 结果中 |
| --- | --- | --- |
| Measurement | `battery` 表示电池测量 | `_measurement` |
| Tag Set | `model=Y,vin=A` 描述车型和车辆，值是字符串 | `model`、`vin` 两列 |
| Field Set | `cell_temp` 记录温度，`soc` 记录剩余电量百分比 | 每个字段各占一行，`_field` 是字段名，`_value` 是值 |
| Timestamp | `1740830400` 秒对应 `2025-03-01T12:00:00Z` | `_time` |

**行协议**（Line Protocol）每行写一个点。上例用空格隔开测量名及标签集、字段集和时间戳。标签可省，至少要有一个字段。字段值 `23` 是浮点数，`23i` 是有符号整数，`"ok"` 是字符串，`true` 是布尔值。

向 `POST /api/v2/write?org=SJTU&bucket=c6-demo&precision=s` 提交这四行时，`precision=s` 指定秒级时间戳。把秒值当纳秒写会把这批数据放到 1970 年。若省略时间戳，服务器取当前时间，断网补传时应显式保留设备采样时间。[InfluxDB 2 行协议规范](https://docs.influxdata.com/influxdb/v2/reference/syntax/line-protocol/)

**这四行究竟有几条序列？** 取决于统计对象。[讲义的数据模型](C6-NoSQL-Time-Series-Databases/6.html) · [InfluxDB OSS 2 数据元素](https://docs.influxdata.com/influxdb/v2/reference/key-concepts/data-elements/)

- 按 OSS 2 的索引口径，**Series Key = Measurement + Tag Set**。这里只有 A、B 两种标签组合，共 2 个序列键。A 多报两次，序列键数量不变。
- 按课件画折线的口径，再指定一个 **Field Key**。两辆车各有温度、电量两条曲线，共 4 条。Flux 按字段展开这 4 个点，共有 8 条字段记录。原始 PPT 的 `census` 例中，固定 `location=klamath,scientist=anderson` 后选 `bees`，便能读出 6 分钟内从 23 到 28 的变化。

**重发会多一个点吗？** 在同一桶内，Measurement、完整标签集和时间戳相同的写入会合并字段集，同名字段以新写入的值为准。若只补写 `battery,model=Y,vin=A soc=77.5 1740830400`，第一行的温度仍是 32 ℃，电量变为 77.5%。如果把 `vin` 移入 Field，同车型两辆车在同一秒的上报就可能互相覆盖。[重复点的合并规则](https://docs.influxdata.com/influxdb/v2/write-data/best-practices/duplicate-points/)

## 3. 五分钟均温怎样算

在第 2 节的四行数据上，按车分组，再把时间切成左闭右开的窗口 `[start, stop)`。12:05 的 44 ℃ 只进入第二个窗口。B 车在第二窗没有上报，结果中省略这一行，补成 0 ℃ 会改变统计含义。[查询语言对照](C6-NoSQL-Time-Series-Databases/17.html)

| 车辆 | 窗口（UTC） | 读数（℃） | sum | count | mean（℃） |
| --- | --- | --- | ---: | ---: | ---: |
| A | [12:00, 12:05) | 32、38 | 70 | 2 | 35 |
| A | [12:05, 12:10) | 44 | 44 | 1 | 44 |
| B | [12:00, 12:05) | 26 | 26 | 1 | 26 |

### InfluxDB 2.x 的 Flux 管道

```flux
from(bucket: "c6-demo")
    |> range(start: 2025-03-01T12:00:00Z, stop: 2025-03-01T12:10:00Z)
    |> filter(fn: (r) => r._measurement == "battery" and r._field == "cell_temp")
    |> group(columns: ["vin"])
    |> aggregateWindow(every: 5m, fn: mean, createEmpty: false, timeSrc: "_start")
```

Flux 处理的是一组表，`|>` 把上一步的结果交给下一步。`range` 限定时间，`filter` 只留温度，`group` 让每辆车各占一张表，`aggregateWindow` 在各表内开窗求均值。`createEmpty: false` 跳过空窗。默认结果时间取窗口终点 `_stop`，这里指定 `_start`，方便和下方 SQL 对齐。[Flux 管道](C6-NoSQL-Time-Series-Databases/18.html) · [分组键](https://docs.influxdata.com/influxdb/v2/query-data/flux/group-data/) · [aggregateWindow 参数](https://docs.influxdata.com/flux/v0/stdlib/universe/aggregatewindow/)

**“超过 35 ℃ 的读数均值”和“均温超过 35 ℃ 的窗口”有何区别？** 把 `filter(fn: (r) => r._value > 35.0)` 放在聚合前，A 车第一窗只剩 38 ℃，均值为 38 ℃。放在聚合后，第一窗均值恰好是 35 ℃，整窗被筛掉。时间、车型和字段条件可以尽早筛选，数值条件的位置由问题决定。

### InfluxQL 与 InfluxDB 3 SQL

在装有同一组样本的数据库中，经典 InfluxQL 用 `GROUP BY time(5m)` 指定窗口，`fill(none)` 跳过空窗。[InfluxQL 分组与填充](https://docs.influxdata.com/influxdb/v1/query_language/explore-data/)

```sql
SELECT MEAN("cell_temp") FROM "battery"
WHERE time >= '2025-03-01T12:00:00Z' AND time < '2025-03-01T12:10:00Z'
GROUP BY time(5m), "vin" fill(none)
```

InfluxDB 3 支持 SQL 和 InfluxQL。SQL 中用 `DATE_BIN` 算出窗口起点，再与车辆一起分组。这里同时取出总和与样本数，便于后续合并。2.x 的 Flux 脚本和 Task 不能直接迁到 3.x。[InfluxDB 3 分桶聚合](https://docs.influxdata.com/influxdb3/core/query-data/sql/aggregate-select/) · [Flux 的版本范围](https://docs.influxdata.com/flux/v0/future-of-flux/)

```sql
SELECT vin, DATE_BIN(INTERVAL '5 minutes', time) AS window_start,
       SUM(cell_temp) AS temp_sum, COUNT(cell_temp) AS n, AVG(cell_temp) AS mean_temp
FROM battery
WHERE time >= '2025-03-01T12:00:00Z' AND time < '2025-03-01T12:10:00Z'
GROUP BY vin, window_start
ORDER BY vin, window_start;
```

分桶聚合把一组读数收成一行。若要保留每个点并显示平滑曲线，可以用 `AVG(cell_temp) OVER (PARTITION BY vin ORDER BY time ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)`。它取本车当前行和前两行，采样不等间隔时，这三行覆盖的时长也随之变化。[SQL 窗口函数](C6-NoSQL-Time-Series-Databases/19.html)

## 4. InfluxDB 2.x 怎样写入和查找数据

### WAL、Cache、TSM 与 TSI 各管什么

假设 A 车的 32 ℃ 和 38 ℃ 已经写入磁盘文件，44 ℃ 刚刚写入内存。此时查十分钟均温，若只读旧文件就会漏掉最高温。经典引擎把**故障恢复、近期查询、历史数据和标签索引**交给不同组件。[写入路径](C6-NoSQL-Time-Series-Databases/9.html) · [原始 PPT，第 22–29 页](18-timeseries%20db.pptx)

| 组件 | 写入时 | 查询或恢复时 |
| --- | --- | --- |
| WAL（Write Ahead Log） | 将批次顺序追加到预写日志，经 `fsync` 持久化 | 重启时重放尚未生成 TSM 文件的数据 |
| Cache | 按测量、标签集和字段组织未压缩的近期值 | 查询合并 Cache、正在刷盘的快照和已有 TSM 文件 |
| TSM（Time-Structured Merge Tree） | 将同一字段曲线按时间排序，压缩成列式数据块，后台合并小文件 | 按键和时间区间读取相关块，查温度可跳过电量 |
| TSI（Time Series Index） | 为新序列分配或查找 ID，维护标签到序列 ID 集合的倒排索引 | 按标签条件缩小候选集，再去取字段值 |

在 2.x 的写入路径中，引擎追加并同步 WAL、更新 Cache 后即可确认写入，无需等待 TSM 合并。文件布局也反映了分工，存储引擎目录的 `wal/` 和 `data/` 分别放日志和时序数据文件。用户、仪表盘、任务等元数据另存放在 BoltDB 中。[InfluxDB 2 存储引擎](https://docs.influxdata.com/influxdb/v2/reference/internals/storage-engine/)

用讲义的昆虫普查说明 TSI。`location=klamath` 命中序列集合 `{1001, 1005}`，`scientist=anderson` 命中 `{1001, 1018}`，两者取交集后只剩 `1001`。再限定时间并读 `bees` 列，就能判断哪些读数等于 23。**标签索引能回答“去哪些序列找”，字段值条件仍需检查候选数据。** TSI 将索引日志归并为可经内存映射访问的文件，减少索引全部驻留进程内存的压力。[倒排索引示例](C6-NoSQL-Time-Series-Databases/10.html) · [TSI 文件与位图](https://docs.influxdata.com/influxdb/v1/concepts/tsi-details/)

### 怎样估计序列基数

**序列基数**（Series Cardinality）是实际出现的不同序列键的数量。固定一个 Measurement 和一组标签名，各标签取值数的乘积给出组合上界。若有 10 个服务、100 台主机、1000 万个用户，把三者都做 Tag，最多产生 `10 × 100 × 10,000,000 = 100 亿` 种组合。若每台主机只运行一个服务，前两个维度合起来最多只有 100 种组合。实际组合越多，TSI 要维护的序列 ID 和索引项就越多，写入和查询所需的内存也会增加。[基数与建模](C6-NoSQL-Time-Series-Databases/8.html) · [高基数排查](https://docs.influxdata.com/influxdb/v2/write-data/best-practices/resolve-high-cardinality/)

建模时先问**是否靠它区分同时发生的观测**，再问**是否经常按它过滤或分组**。`vin` 的取值虽多，单车查询和点的唯一性都依赖它，适合在评估索引规模后保留为 Tag。车型、区域是常见分组维度。持续变化的温度、经纬度适合做 Field。每次请求都不同的 `trace_id` 可随日志或追踪保存。把主机名写进 `cpu_host1`、`cpu_host2` 还会让跨主机查询变复杂，统一用 `cpu,host=host1` 更方便。

### Gorilla 为什么能压缩时间序列

**时间戳的二阶差分**（Delta-of-Delta）记录采样间隔的变化。下面一组数据每隔约 15 秒采样，第四次采样晚了一秒。[Gorilla 压缩示例](C6-NoSQL-Time-Series-Databases/11.html)

| 编码步骤 | 第 1 次 | 第 2 次 | 第 3 次 | 第 4 次 | 第 5 次 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 时间戳（秒） | 171500 | 171515 | 171530 | 171546 | 171561 |
| 与上次的间隔 | — | 15 | 15 | 16 | 15 |
| 间隔的变化 | — | — | 0 | +1 | −1 |

保存起点和首个间隔后，等间隔采样只需反复编码 0，Gorilla 用一位表示这个常见情况。遇到 `+1`，解码器先把间隔从 15 恢复为 16，再加到 171530 上得到 171546。

**浮点数的 XOR 编码**对相邻两个 IEEE 754 位串做异或。完全相同就只记一个控制位。若有变化，异或结果两端连续的零可以省去，只保留中间一段及其位置。若新变化落在上次记录的区间内，还能复用区间。解码时把还原的异或结果与上一个值再异或一次，即可无损恢复。[Gorilla 论文，第 4.1 节](https://www.vldb.org/pvldb/vol8/p1816-teller.pdf)

要区分算法原理与具体实现。经典 InfluxDB TSM 对浮点值采用 Gorilla 式 XOR，时间戳则先做一阶差分和缩放，再按数据规律选用游程编码（RLE）、Simple8b 或未压缩存储。[TSM 各类型编码](https://docs.influxdata.com/influxdb/v1/concepts/storage_engine/)

## 5. 分片、降采样和保留期

### 何时能回收一个分片组

在 InfluxDB OSS 2 中，Bucket 按时间段划分 **Shard Group**，每组通常有一个 **Shard**，一个 Shard 存放多条序列的 TSM 文件。时间条件让查询跳过不相交的分片组。系统可以预建未来分片，历史补写却可能要创建旧分片并重新合并文件，因而会占用额外 I/O。[分片与合并](C6-NoSQL-Time-Series-Databases/12.html) · [原始 PPT，第 30–35 页](18-timeseries%20db.pptx)

课件把后台合并（Compaction）分成四级。L1 将 Cache 快照写成 TSM 小文件，L2 合并一批小文件，L3 进一步合并同一序列的数据块，L4 对冷分片做全量合并。合并可以减少查询要打开的文件数，同时也要读写磁盘。**压缩和合并仍保留原有读数，降采样会改变可回答的问题。** [分片生命周期](https://docs.influxdata.com/influxdb/v2/reference/internals/shards/)

**保留策略**（Retention Policy）规定数据保留多久，分片组跨度决定回收的时间粒度。以保留 7 天、每组跨度 1 天为例。8 日 12:00 的保留分界线是 1 日 12:00。覆盖 `[1 日 00:00, 2 日 00:00)` 的组里仍有半天数据在期限内，所以整组保留。到 9 日 00:00 之后，这组才可由后台巡检整体清理。按组回收省去了逐行删除的工作，也意味着单点超过 7 天后仍可能暂时可查。[保留策略](C6-NoSQL-Time-Series-Databases/25.html) · [InfluxDB 2 过期判定](https://docs.influxdata.com/influxdb/v2/reference/internals/data-retention/)

### 摘要里要留下哪些量

**降采样**（Downsampling）把高频读数按时间窗口汇总成低频摘要（Rollup）。回到 A 车，两窗的均温分别是 35 ℃ 和 44 ℃。直接平均得到 `(35 + 44) / 2 = 39.5`，这让只有一次读数的第二窗和有两次读数的第一窗权重相同。保留每窗的 **sum 和 count**，就能还原样本均值 `(70 + 44) / (2 + 1) = 38`。若问题改成“按时间平均”，还要约定两次采样之间如何估计温度，再按持续时间加权。

| 讲义示例 | 每条曲线的窗口数（无缺测） | 适合保留的信息 |
| --- | ---: | --- |
| 1 秒明细保留 7 天 | 604,800 个点 | 故障前后的原始波形 |
| 5 分钟摘要保留 90 天 | 25,920 个窗口 | `sum`、`count`、`min`、`max`，便于重算均值和检查峰值 |
| 1 小时摘要保留 3 年 | 每个平年 8,760 个窗口 | 长期趋势、容量规划所需的分组和统计量 |

按每秒采样一次计算，一条曲线在平年有 31,536,000 个点，改成五分钟摘要后只有 105,120 个窗口。行数降为 1/300，实际节省的字节数还取决于每行留多少统计量。各窗的第 99 百分位数（P99）也不能直接平均成全局 P99。需要保留原始分布，或用可合并的直方图等摘要估算。LTTB 则从相邻桶中按三角形面积挑选有代表性的点，适合画折线，统计报表应使用完整样本或相应摘要。[降采样与多分辨率存储](C6-NoSQL-Time-Series-Databases/23.html)

### 整点任务怎样等迟到的数据

InfluxDB 1.x 有持续查询（Continuous Query），2.x 可以用 Flux Task。假设实时数据写入 `battery-raw`，目标桶 `battery-5m` 保留更长时间。下面每小时运行一次，单独保存每车各五分钟窗口的峰值。保存总和、计数时可分别用 `sum`、`count`，并为每种统计量设置不同的字段名。[讲义中的任务示例](C6-NoSQL-Time-Series-Databases/24.html)

```flux
option task = {name: "battery_peak_5m", every: 1h, offset: 5m}

from(bucket: "battery-raw")
    |> range(start: -task.every)
    |> filter(fn: (r) => r._measurement == "battery" and r._field == "cell_temp")
    |> aggregateWindow(every: 5m, fn: max, createEmpty: false, timeSrc: "_start")
    |> set(key: "_field", value: "cell_temp_max")
    |> to(bucket: "battery-5m", org: "SJTU")
```

计划 13:00 执行的任务会在 13:05 启动，仍统计 `[12:00, 13:00)`。`offset` 已经推迟执行，查询范围不用再减五分钟。12:59 采样、13:03 到达的点能赶上本轮。13:08 才到的点要在明细过期前补算对应窗口，沿用原来的标签、窗口时间戳和字段名，更新同一条摘要。[Task 调度与 offset](https://docs.influxdata.com/influxdb/v2/process-data/get-started/)

## 6. InfluxDB 3 与 TimescaleDB 怎么选

**只读最近三小时的温度，能少读哪些数据？** InfluxDB 3 的 Rust 引擎用 Apache Arrow 在内存中按列组织数据，用 DataFusion 执行 SQL，把历史数据持久化为 Parquet 文件。查询先根据时间范围和分区信息排除无关文件，再利用可用的列统计信息跳过不可能命中的行组，只读时间、温度及过滤和分组所需的列。Arrow 便于成批运算，Arrow Flight 可按列批次传输查询结果。[列式引擎](C6-NoSQL-Time-Series-Databases/13.html) · [文件剪枝](C6-NoSQL-Time-Series-Databases/14.html) · [读查询优化](C6-NoSQL-Time-Series-Databases/34.html)

在 InfluxDB 3 Clustered 的存算分离架构中，Ingester 接收数据并写入对象存储，Querier 结合近期尚未持久化的数据与历史文件回答查询，Compactor 归并小文件。增加查询节点时可以共享已有文件，仍要考虑网络读取和缓存预热。新引擎减轻了旧版 TSI 随标签组合增长的负担，Tag 依然参与表内点的身份判定，过多标签也会增加排序成本。[存算分离](C6-NoSQL-Time-Series-Databases/26.html) · [InfluxDB 3 集群架构](https://docs.influxdata.com/influxdb3/clustered/reference/internals/storage-engine/) · [3.x 表与主键](https://docs.influxdata.com/influxdb3/core/write-data/best-practices/schema-design/)

**若要按运营企业查车速呢？** TimescaleDB 是 PostgreSQL 扩展。应用访问一张超表（Hypertable），底层按时间拆成多个 Chunk，还可增加按设备哈希的分区维度。近期写入集中在少数活跃块，索引工作集更容易放入内存。带时间范围的查询能排除早期块，并直接关联关系表。[超表与分块](C6-NoSQL-Time-Series-Databases/15.html) · [TimescaleDB 超表](https://www.tigerdata.com/docs/learn/hypertables/understand-hypertables)

假设 `vehicle_telemetry` 是车速超表，`vehicles` 和 `companies` 是车辆与企业档案。下面按当前档案筛出上海企业，按五分钟、企业和车型统计最近十分钟的车速样本均值。

```sql
SELECT time_bucket('5 minutes', t.time) AS window_start,
       c.id, c.company_name, v.model, AVG(t.speed) AS avg_speed
FROM vehicle_telemetry AS t
JOIN vehicles AS v ON v.vin = t.vin
JOIN companies AS c ON c.id = v.company_id
WHERE t.time >= now() - INTERVAL '10 minutes' AND t.time < now()
  AND c.city = 'Shanghai'
GROUP BY window_start, c.id, c.company_name, v.model
ORDER BY window_start, c.id, v.model;
```

上报更频繁的车在这里权重更大。若要求每辆车等权，先按窗口、企业、车型和 `vin` 求单车均速，再对各车均速求平均。反复查询的统计可以按车用 `time_bucket` 创建**连续聚合**（Continuous Aggregate），配合刷新策略增量更新。启用实时聚合后，查询还可结合尚未物化的最新数据。TimescaleDB 2.13 起默认关闭实时聚合，已物化窗口中的迟到点仍需刷新。[讲义的 JOIN 与连续聚合](C6-NoSQL-Time-Series-Databases/16.html) · [创建连续聚合](https://www.tigerdata.com/docs/build/continuous-aggregates/create-a-continuous-aggregate) · [实时聚合的边界](https://www.tigerdata.com/docs/learn/continuous-aggregates/real-time-aggregates)

选型时先写出最常用的查询。大量设备指标按时间列扫描、历史文件放对象存储时，可以评估 InfluxDB 3。频繁关联企业档案、合同和空间数据时，可以评估 TimescaleDB 与 PostGIS。主要需求是抓取服务指标、计算告警规则时，Prometheus 的采集与 PromQL 更贴近这个场景。[选型对照](C6-NoSQL-Time-Series-Databases/35.html)

## 7. 从 Java 示例看一次完整读写

原始 PPT 以 InfluxDB 2.7 为例，在 `http://localhost:8086` 初始化用户、组织和 Bucket，再用 Data Explorer 查数据。仓库是普通 Java 示例，编译目标为 Java 20，依赖 `influxdb-client-java 6.10.0`。PPT 第 41 页和 HTML 第 21 页分别展示了 7.1.0 和 7.2.0，阅读源码时以 [pom.xml](se3353_18_influxdbsample/pom.xml) 为准。[原始 PPT，第 36–49 页](18-timeseries%20db.pptx)

| 阅读顺序 | 在源码里跟踪什么 |
| --- | --- |
| [InfluxDBSample.java](se3353_18_influxdbsample/src/main/java/InfluxDBSample.java) | 用组织 ID 创建 `iot-bucket`，保留期 3600 秒，再为它生成读写授权。已有同名桶时先核对设置。 |
| [Mem.java](se3353_18_influxdbsample/src/main/java/Mem.java) | `@Measurement(name = "mem")` 指定测量名，`@Column(tag = true)` 标记 `host`，普通 `@Column` 映射 `used_percent`，`@Column(timestamp = true)` 标记 `Instant time`。 |
| [InfluxDB2Example.java](se3353_18_influxdbsample/src/main/java/InfluxDB2Example.java) | 依次用 `writeRecord` 发送行协议、`writePoint` 发送 Point、`writeMeasurement` 发送 Mem 对象。最后遍历 `FluxTable`，逐条读取 `FluxRecord`。 |

三个写法都表示 `mem,host=host1 used_percent=23.43234543`。第一种省略时间戳，后两种分别调用 `Instant.now()`，所以它们可能产生三个不同的点。示例末尾只限制了最近一小时。若桶里还有其他指标，可在 Data Explorer 里加上测量、字段和主机条件。

```flux
from(bucket: "iot-bucket")
    |> range(start: -1h)
    |> filter(fn: (r) => r._measurement == "mem" and
        r._field == "used_percent" and r.host == "host1")
    |> sort(columns: ["_time"])
```

两个入口分别使用写在源码里的令牌，建桶程序生成的授权不会自动传给读写程序。复现时使用自己实例的组织 ID、组织名和令牌，从环境变量读取令牌，避免把它写进源码或日志。这个一小时保留期的练习桶也不适合存第 2 节的历史样本。

讲义把上述写法扩展到 Spring Boot。应用启动时创建并复用 `InfluxDBClient` 和异步 `WriteApi`，满一批或到达刷新间隔就发送。接口返回 `202 Accepted` 只表示服务已受理，仍需跟踪写入成功、失败与重试事件。停机时在 `@PreDestroy` 中先关闭写入器，等待待发批次处理，再关闭客户端。[Java 批量写入](C6-NoSQL-Time-Series-Databases/21.html) · [Spring 服务生命周期](C6-NoSQL-Time-Series-Databases/22.html)

## 8. 百万辆车的遥测与告警

### 从采集到落库

```mermaid
flowchart LR
    car["车载网关"] -->|MQTT| gateway["EMQX"]
    gateway --> bus["Kafka 按 VIN 分区"]
    bus --> realtime["Flink 计算温升速率"]
    realtime --> alarm["异常告警"]
    bus --> writer["批量写入服务"]
    writer --> tsdb["时序数据库"]
    tsdb --> dashboard["Grafana 历史趋势"]
```

按 VIN 选 Kafka 分区，让同一辆车的消息在同一分区内按追加顺序消费。断网重传仍可能让旧读数排在新读数之后，需要用**采样时间**判断先后，给迟到数据留出处理窗口。边缘网关可先将未发送的数据写入本地日志，收到确认后记录已连续送达的序号，恢复联网后按序续传。缓冲能撑多久取决于可用容量和写入速率。[边缘缓存与续传](C6-NoSQL-Time-Series-Databases/27.html) · [车联网架构](C6-NoSQL-Time-Series-Databases/30.html)

采集主机指标或接入 MQTT 时，也可以用 **Telegraf**。Inputs 读取 CPU、内存、磁盘或设备报文，Processors 清洗字段，Aggregators 做局部统计，Outputs 批量投递。`metric_batch_size` 控制每批条数，`metric_buffer_limit` 控制每个输出端能暂存的指标数，缓冲满后新指标会覆盖最旧的指标。[Telegraf 四阶段](C6-NoSQL-Time-Series-Databases/20.html) · [缓冲参数](https://docs.influxdata.com/telegraf/v1/configuration/agent/)

**下游跟不上时，哪里先出问题？** 若每条报文写一个点，100 万点/秒按 5000 点满批发送，合计约 200 次请求/秒。批次越大，单次失败的重传量也越大。低流量时靠刷新间隔限制等待时间，网络受限时可批量使用 gzip。遇到 429、503 时限制并发，按 `Retry-After` 或带随机抖动的指数退避重试。如果每秒持续多进 2 万点，10 万点的空缓冲只够 5 秒，还要限流或让消息留在可重放的队列里。[批处理与背压](C6-NoSQL-Time-Series-Databases/33.html)

排查时把写入 P99、丢点数、队列积压、磁盘余量和合并任务放在一起看。若写入变慢且合并积压，先查磁盘延迟和吞吐是否已饱和。若只有长跨度看板慢，检查时间条件、投影列和聚合粒度。若内存随新设备接入持续增长，检查标签组合数和查询分组数。[运维指标](C6-NoSQL-Time-Series-Databases/37.html)

### 温度高、升温快、没有数据分别怎样发现

静态阈值比较读数本身，变化率比较相邻读数之差与实际时间差。用 `LAG(cell_temp) OVER (PARTITION BY vin ORDER BY time)` 取同车上一温度，同样用 `LAG(time)` 取上一时间。A 车最后两次读数相差 6 ℃、间隔 60 秒，升温速率为 **0.1 ℃/s**。首行缺少前值，若要判断窗口起点的速率，应多取前一条记录。时间差为零或存在长时间断档时，先标记数据质量，不能凭采样点个数断定连续超限。[温升案例](C6-NoSQL-Time-Series-Databases/36.html) · [SQL 跨行比较](https://docs.influxdata.com/influxdb3/core/query-data/sql/compare-values/)

动态基线可以用 `Z = (当前值 − 历史均值) / 历史标准差` 衡量异常程度，标准差为零时需另设判断条件。设备掉线后没有读数可供比较，静默检测（Deadman）要从应在线设备清单出发，检查各车最后一次心跳距今多久。要求连续多次越界才触发、恢复后连续稳定才解除，可以减少告警抖动。[异常检测](C6-NoSQL-Time-Series-Databases/28.html)

### 从指标追到一次请求

例如，Grafana 显示遥测接口的 P99 延迟升高。先用 **Metrics** 确定异常时段和服务，再从带有追踪标识的样例（Exemplar）跳到 **Trace**，比较每段调用（Span）的耗时，最后按同一 `trace_id` 查 **Logs**，确认慢在排队、重试还是数据库写入。这样既能关联一次请求，也避免给每个请求创建一组指标标签。[可观测性三支柱](C6-NoSQL-Time-Series-Databases/31.html)

OpenTelemetry Collector 通过 Receiver 接收遥测，Processor 做批处理和过滤，Exporter 按信号类型送往相应后端。Prometheus 可定期拉取 `/metrics`，用 PromQL 评估规则，经 Alertmanager 分组通知。长期归档可通过 `remote_write` 发送到兼容接收端，Grafana 分别查询近期指标和历史摘要。[Collector 管道](https://opentelemetry.io/docs/collector/architecture/) · [监控与归档](C6-NoSQL-Time-Series-Databases/32.html)

## 9. 课后思考与实验

**① 随机浮点数为什么可能越压越大？** 相邻读数相关性低时，异或后的非零位可能横跨符号、指数和尾数，很难复用窄区间。若需要新开一个 60 位的有效区间，Gorilla 要写 2 位控制码、5 位前导零计数、6 位长度和 60 位内容，共 **73 位**，超过原来的 64 位。压缩效果取决于相邻位串的规律，单凭采样频率推不出压缩比。

**② 哪类查询可能让 TSI 快过 Parquet 剪枝？** 在多年冷数据中找一个罕见标签下的单个读数，若标签值散落在大量文件的取值范围内，文件统计信息很难排除候选。TSI 可先定位极少数序列，再按时间找块。反过来，若要统计某车型全部车辆的月平均温度，大部分序列都会命中，批量扫描少数列更有优势。比较时要控制时间跨度、缓存冷热和存储位置。[两种引擎的过滤方式](C6-NoSQL-Time-Series-Databases/14.html)

**③ 上海特定车型车主过去一年的月均百公里能耗和极寒掉电率怎样查？** 先约定“上海”指购车地区还是行驶地点，统计单位是车主还是车队。以下按购车地区筛选，按车主和自然月出报表。[多库协作](C6-NoSQL-Time-Series-Databases/38.html)

1. MySQL 保存购车记录和车辆归属的生效区间。业务事务同时写入 Outbox，CDC 将已提交的变更发给分析端，按事件 ID 去重。将购车地区、车型、车主、VIN 和有效期同步成可关联的小表，防止车辆转手后历史行程算给新车主。
2. 在遥测侧先按 VIN 和日期累计有效行程的耗电量、里程。将极寒掉电率定义为满足约定低温条件、停车且未充电时每小时下降的 SOC 百分点，分别累加电量降幅和有效停车时长。缺测区间单独标记，跨月或归属变更处拆开统计。
3. 在分析端按 VIN 和生效时间关联筛选后的档案与摘要，按车主和上海本地月份汇总。百公里能耗为 `100 × 总耗电量(kWh) / 总里程(km)`，极寒掉电率为 `SOC 总降幅(百分点) / 有效停车小时数`。分母为零时标为无有效样本。高频查询直接读月表，迟到或更正的数据只重算受影响的月份。

### 实验自检

- **采集。** 用 Docker Compose 启动 InfluxDB、Telegraf 和 Grafana，让 Telegraf 每 10 秒采集 CPU、内存与磁盘 I/O。若沿用第 5 节的 Flux Task 和第 7 节的客户端，可选课件给出的 2.7 环境。
- **压测。** Spring Boot 模拟 1000 辆车各 1 Hz 只产生 1000 条/秒。验证讲义的 50,000+ QPS 目标时要另行提高负载，并说明统计的是上报请求、写入点还是批量 HTTP 请求，分别报告吞吐、延迟、错误和丢点。
- **看板与告警。** 对照保留 7 天的原始数据、5 分钟摘要和 10 分钟曲线，检查尖峰是否保留。讲义给出的 500 ms 是告警延迟目标，应在实时处理路径上测量，等五分钟窗口结束再报警无法达到这个目标。[全讲复盘](C6-NoSQL-Time-Series-Databases/39.html) · [三道原题与实验要求](C6-NoSQL-Time-Series-Databases/40.html)
