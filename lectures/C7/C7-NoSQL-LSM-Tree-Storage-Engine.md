# C7 NoSQL LSM-Tree 存储引擎（NoSQL LSM-Tree Storage Engine）

商品 `sku:042` 的库存从 8 件改成 5 件，随后商品下架，服务删除了这个键。此时普通查询返回“找不到”，下架前打开的盘点快照仍能读到 **5**，磁盘上的旧文件里甚至还写着 **8**。三个结果都对。要解释它们为什么能共存，得分清**写入何时可见、何时能从故障中恢复、何时能回收旧版本**。[原始 PPT](17-log%20structured%20db%26vector%20db.pptx) · [HTML 讲义大纲](C7-NoSQL-LSM-Tree-Storage-Engine/1.html) · [学习目标](C7-NoSQL-LSM-Tree-Storage-Engine/2.html)

[写入与恢复](#2-一次写入何时可以返回) · [点查与范围扫描](#3-怎样读到正确的库存) · [归并与墓碑](#4-归并何时可以丢掉旧版本) · [放大与停顿](#5-怎样估算读写和空间放大) · [Java 实验](#8-用-java-复现库存查询) · [课后思考](#9-课后思考与实验自检)

## 1. 为什么把更新写到新位置

**LSM-Tree**（Log-Structured Merge-Tree，日志结构合并树）把分散的更新先收进内存，按键排好序，成批写出不可变的有序文件，再由后台归并。应用仍能插入、修改、删除。修改同一个键时，引擎写入新版本，删除时写入一条带版本号的**墓碑**（Tombstone）。[追加写与异地更新](C7-NoSQL-LSM-Tree-Storage-Engine/5.html)

机械硬盘做随机 I/O 要寻道并等待盘片旋转。SSD 没有磁头，但闪存按页写、按更大的块擦除，更新分散时，闪存转换层（FTL）回收空间可能需要搬移许多有效页。把小写入合并为大块顺序写，可以减少前台等待。后台重写的数据量仍要计入设备负担。[存储介质](C7-NoSQL-LSM-Tree-Storage-Engine/3.html)

| 操作 | B+Tree（以 InnoDB 聚簇索引为例） | LSM-Tree（以 RocksDB 为例） |
| --- | --- | --- |
| 把库存 8 改成 5 | 定位叶子页，在缓冲池中修改，记录日志，之后刷脏页 | 追加日志，把新版本插入内存表，通常无需先读旧数据页 |
| 按键读库存 | 沿根和内部节点定位叶子页，再按读视图取值 | 检查内存表及可能含该键的有序文件，找最新可见版本 |
| 连续读一批商品 | 定位起点后沿叶子页扫描 | 从多个有序序列的起点开始归并，同时处理旧版本和删除 |
| 长期代价 | 随机页访问、脏页回写、插入时可能分裂 | 文件重写、旧版本占空间、后台归并落后时写入受阻 |

假设一次只改 50 B，恰好为它单独刷回一个 16 KiB 页，仅这一页就写了 `16,384 / 50 ≈ 328` 倍的数据。若同页有 100 处各 50 B 的改动一起刷回，这部分降到约 **3.28 倍**。两次计算都没计入日志和双写缓冲。由此可见，页大小本身推不出一套系统的写放大。[B+Tree 更新开销](C7-NoSQL-LSM-Tree-Storage-Engine/4.html)

经典模型把内存中的有序结构记为 $C_0$，把磁盘上的结构记为 $C_1,\ldots,C_k$，每轮只归并相应键区间。Bigtable 使用内存表与有序文件组织数据，LevelDB 将类似做法实现为嵌入式有序键值库，RocksDB 在 LevelDB 的基础上发展出并行后台任务、列族和多种归并策略。**经典模型的 $C_0$ 在内存，RocksDB 的 L0 已经是磁盘文件。** [经典分层](C7-NoSQL-LSM-Tree-Storage-Engine/7.html) · [引擎演进](C7-NoSQL-LSM-Tree-Storage-Engine/8.html)

## 2. 一次写入何时可以返回

RocksDB 是链接到应用进程里的 C++ 存储引擎。键和值都是字节串，应用决定怎样编码业务对象。以下沿用常规设置，开启预写日志（Write-Ahead Log，WAL），使用分层归并（Leveled Compaction），只讨论普通的 `Put` 和单键 `Delete`。[组件全图](C7-NoSQL-LSM-Tree-Storage-Engine/9.html) · [RocksDB 概览](https://github.com/meta/rocksdb/wiki/RocksDB-Overview)

```mermaid
flowchart LR
    op["Put / Delete"] --> batch["写批次并分配序列号"]
    batch --> wal["追加 WAL"]
    wal --> mem["Active MemTable"]
    mem -->|发布新版本| ack["写入返回"]
    mem -->|切换写入表| imm["Immutable MemTable"]
    imm -->|Flush| l0["L0 的 SST 文件"]
    l0 -->|Compaction| lower["更深层的 SST 文件"]
    wal -.->|重启时重放| mem
```

### 前台怎样合并小写入

1. **组批。** 应用可以把多条变更放进一个 `WriteBatch`，由引擎按顺序原子应用。引擎还可以把多个线程提交的兼容批次编成一组（Group Commit），由一个线程代表整组写日志，分摊同步开销。前者决定哪些操作必须一起生效，后者优化 I/O。[写入流程](C7-NoSQL-LSM-Tree-Storage-Engine/15.html) · [WAL 组提交](https://github.com/meta/rocksdb/wiki/WAL-Performance)
2. **编号并追加 WAL。** 普通写入按顺序获得递增的序列号。日志按操作顺序追加，供重启时重放。经典 WAL 格式按 32 KiB 分块，每个片段头含 4 B 校验码、2 B 长度和 1 B 类型。完整记录用 `FULL`，跨块记录用 `FIRST`、零或多个 `MIDDLE` 和 `LAST` 拼回。[WAL 格式](https://github.com/meta/rocksdb/wiki/Write-Ahead-Log-File-Format)
3. **更新 MemTable。** 活跃内存表常用跳表（SkipList）。底层按键有序，上层用稀疏指针跳过一段键，查找和插入期望为 $O(\log n)$。若每次继续升层的概率为 $1/4$，忽略层高上限，每项平均有 $1+1/4+1/16+\cdots=4/3$ 个前向指针。写批次发布后，新读者就能看到它，无需等到生成磁盘数据文件。[跳表](C7-NoSQL-LSM-Tree-Storage-Engine/11.html)

### 返回成功后，崩溃会丢什么

假设没有启用手动刷新 WAL，且文件系统与设备遵守同步写语义。这里的“进程退出”指应用崩溃但操作系统继续运行。[讲义的恢复流程](C7-NoSQL-LSM-Tree-Storage-Engine/10.html) · [RocksDB 同步写与异步写](https://github.com/meta/rocksdb/wiki/Basic-Operations)

| 写入方式 | 成功返回时 | 生成 SST 前发生故障 |
| --- | --- | --- |
| 开启 WAL，`sync=false` | 日志已交给操作系统，未要求每次同步到持久介质 | 仅进程退出通常可重放，整机断电可能丢最近的写入 |
| 开启 WAL，`sync=true` | 等日志同步完成再确认 | 已确认的写入可从持久化日志恢复 |
| `disableWAL=true`，异步写 | 该次更新只在内存表中 | 仅进程退出也可能丢失，适合另有可靠来源可重建的数据 |

### Flush 后，重启怎样找到文件

当活跃表达到 `write_buffer_size` 等触发条件时，引擎把它冻结为 **Immutable MemTable**，新写入转向新表。冻结表仍参与查询。后台 **Flush** 按键顺序遍历冻结表，生成 L0 的 **SSTable**（Sorted String Table，简称 SST）。全库内存或 WAL 用量过高也可能提前触发 Flush。[冻结与刷盘](C7-NoSQL-LSM-Tree-Storage-Engine/12.html) · [MemTable 触发条件](https://github.com/meta/rocksdb/wiki/MemTable)

数据库目录里的文件分工不同。重启时先读 `CURRENT`，找到当前 `MANIFEST-*`，根据其中的版本变更记录恢复有效 SST 清单及其所在层，再重放仍需恢复的 WAL，重建内存表。**WAL 记录键值变更，MANIFEST 记录文件集合等元数据的变更。** 新 SST 写好且变更生效后，相关内存表才能退出读路径。等所有依赖某段 WAL 的数据都安全落盘后，该段日志才可回收。[MANIFEST 与 CURRENT](https://github.com/meta/rocksdb/wiki/MANIFEST)

例如 `sku:042` 的 8 已在 SST 中，5 只写入了已同步的 WAL 和内存表。此刻断电，重启时从文件清单找回 8，再从日志重建 5，最新读返回 **5**。若关闭了这次写入的 WAL，重启后就可能只剩 **8**。

## 3. 怎样读到正确的库存

### 先确定快照，再找版本

RocksDB 用内部键（Internal Key）把版本纳入排序。常规格式在用户键后附加一个 8 B 标记，其中 56 位是序列号，8 位是记录类型。按默认字节序比较用户键，**同一用户键的版本按序列号从大到小排列**。下文用 `042@20=5` 表示用户键 `sku:042` 在序列号 20 写入库存 5。编号补齐三位，让键的字节顺序与商品编号顺序一致。[MVCC 与 Snapshot](C7-NoSQL-LSM-Tree-Storage-Engine/25.html)

假设引擎在序列号 15 和 20 时各创建并保留了一个快照，30 时删除商品。省略其他键的写入后，读者面对的是同一条版本链。

```text
sku:042    @30  DELETE    →    @20  PUT 5    →    @10  PUT 8
```

**读序列号为 S 的规则**是跳过所有序列号大于 S 的版本，取剩下的第一条。若它是墓碑，就结束查找并返回不存在。快照固定的是创建时的读视图，不能事后任意指定一个旧序列号找回历史，也不能靠它在重启后恢复数据。[快照的生命周期](https://github.com/meta/rocksdb/wiki/RocksDB-Overview)

| 读者 | 跳过哪些记录 | 第一条可见记录 | 查询结果 |
| --- | --- | --- | --- |
| 当前读，S = 30 | 无 | `@30 DELETE` | 不存在，停止查找 |
| 下架前的盘点，S = 20 | `@30` | `@20 PUT 5` | 5 |
| 更早的盘点，S = 15 | `@30`、`@20` | `@10 PUT 8` | 8 |

### 点查会看哪些文件

先查活跃 MemTable，再从新到旧查冻结表。假设这些表中都没有待查区间内的键，磁盘布局如下。表中省略 `sku:` 前缀，只列出扫描区间 `[041, 046)` 内的记录，文件范围一栏则写出实际最小键和最大键。[读路径](C7-NoSQL-LSM-Tree-Storage-Engine/16.html)

| 层与文件 | 文件范围 | 区间内的记录（按键递增） |
| --- | --- | --- |
| L0，B（新） | [042, 046] | `042@30=DEL`，`045@29=6` |
| L0，A（旧） | [041, 044] | `041@18=2`，`042@20=5`，`044@19=7` |
| L1，C | [040, 041] | `041@12=1` |
| L1，D | [043, 049] | `043@14=9`，`044@15=4` |
| L2，E | [010, 090] | `042@10=8` |

每次 Flush 只对自己那批数据排序，所以 **L0 的文件范围允许重叠**。在分层归并下，L1 及更深层各自构成一个有序序列，同层文件按键区间划分，普通点查通常每层至多选一个候选文件。**不同层之间仍会重叠。** [Leveled 文件组织](https://github.com/meta/rocksdb/wiki/Leveled-Compaction)

查 `042` 时，当前读在 B 看到墓碑即可返回。S = 20 的快照略过 B 中过新的版本，在 A 读到 5。S = 15 的快照连 A 的版本也要略过。L1 中 C 的最大键是 041，D 的最小键是 043，可以跳过整层，到 L2 的 E 读到 8。

### 进入一个 SST 后怎样少读磁盘

典型的块式 SST（Block-Based Table）把有序键值对分成多个 Data Block。查找时可以从文件尾的 Footer 定位索引和元索引。**元索引**指向过滤器等元数据，**数据索引**用分隔键定位候选数据块的偏移和长度。块索引让不可变文件也能高效点查。[SST 文件布局](C7-NoSQL-LSM-Tree-Storage-Engine/13.html) · [BlockBasedTable 格式](https://github.com/meta/rocksdb/wiki/Rocksdb-BlockBasedTable-Format)

| 要回答的问题 | 使用的结构 | 省下的工作 |
| --- | --- | --- |
| 这个文件里可能有该键吗？ | 整文件 Bloom Filter 或 Ribbon Filter | 确定没有时跳过这个文件的数据块 |
| 可能在哪个块？ | Index Block | 按分隔键二分定位，免去全文件扫描 |
| 这个块还在内存吗？ | Block Cache | 命中时复用缓存块，未命中再向文件系统读取 |
| 从块中哪里开始解码？ | 重启点（Restart Point）数组 | 二分找重启点，只顺序解码附近的一小段 |

例如 `sku:041` 与 `sku:042` 共享前 6 个字节 `sku:04`。只看用户键，第二个键可写成“共享 6 字节，后缀为 `2`”。若每个键都依赖前一个键，查块尾就要从头解码。引擎周期性保存完整键作为重启点，兼顾前缀压缩和随机定位。

**Bloom Filter 为什么能排除文件？** 插入键时把 $m$ 位数组中的 $k$ 个位置置 1。查询时只要有一位为 0，该键就一定没有插入过。全为 1 时，这些位也可能由其他键凑齐，仍需核实。即使真的存有该键，读者还要检查版本和墓碑。[过滤器原理](C7-NoSQL-LSM-Tree-Storage-Engine/14.html)

在理想均匀散列模型下，插入 $n$ 个不同键后，一位仍为 0 的概率约为 $e^{-kn/m}$。对一个未插入的键，误判率与合适的哈希次数约为

$$
p \approx (1-e^{-kn/m})^k, \qquad k_{\mathrm{opt}} \approx (m/n)\ln 2.
$$

每键 10 bit、取 7 次哈希，理论误判率约 **0.82%**。工程估算常取 1%。相近误判率下，Ribbon Filter 可以节省约三成常驻过滤器空间，代价是构建时需要更多 CPU 和临时内存。[RocksDB 的 Bloom 与 Ribbon](https://github.com/meta/rocksdb/wiki/RocksDB-Bloom-Filter)

### 范围扫描为什么不能在第一个文件停下

对 `[sku:041, sku:046)` 做迭代，各个有序序列先 `Seek` 到下界，再按键做多路归并，同键只输出最新可见的值，遇到可见墓碑就跳过该键。上界 046 不属于结果。普通的整键 Bloom Filter 能排除单个键，无法凭下界 041 缺失就断言整个区间为空。

- **S = 30** 时，041 和 044 都选 A 中的较新版本，042 被 B 的墓碑遮住，043 来自 D，045 来自 B。输出 `[(041, 2), (043, 9), (044, 7), (045, 6)]`。
- **S = 20** 时，B 的两条记录都不可见。042 重新出现，045 尚未写入。输出 `[(041, 2), (042, 5), (043, 9), (044, 7)]`。

## 4. 归并何时可以丢掉旧版本

**Flush** 把内存表写成 SST，**Compaction** 把已有的有序文件归并成新文件，**Compression** 用压缩算法减少字节数。三个过程可以配合使用。即使关闭块压缩，后台仍要做归并。[归并的目的](C7-NoSQL-LSM-Tree-Storage-Engine/17.html)

### 用一次错误的删除理解墓碑

假设把第 3 节的 B、A 和 L1 中与之重叠的 C、D 归并到 L1。归并器按内部键顺序读取各输入，写出一组新的有序文件，再通过 MANIFEST 更新有效文件集合。L2 的 E 没有参与本轮归并。[LevelDB 归并规则](https://github.com/google/leveldb/blob/main/doc/impl.md) · [原始 PPT，第 9–10 页](17-log%20structured%20db%26vector%20db.pptx)

1. **两个快照仍在。** S = 20 还要读到 5，S = 15 还要读到 8，当前读要看见删除。归并必须保留这三种读结果。
2. **两个快照都释放后。** 再有归并处理到 `042` 时，旧值 5 可以淘汰。若连同墓碑一起丢掉，下一次当前读将一路查到 E，把库存 **8** 当成有效值。此时仍要留下墓碑。
3. **后续归并覆盖 E。** 当旧值 8 也能一起清掉，且确定更深层没有需要遮蔽的旧版本，也没有快照依赖这些记录，就可以连墓碑一起丢弃。

**删除生效后，最新读立即查不到该键，磁盘空间却未必减少。** 长时间持有快照会使归并保留快照可见的旧版本。长时间持有迭代器还可能使旧文件本身无法删除。

### 不同归并策略把开销放在哪里

一个**有序序列**（sorted run）可以是单个有序文件，也可以是按键区间首尾排列的一组文件。查询要合并多少路，取决于有多少个候选有序序列。[归并策略对比](C7-NoSQL-LSM-Tree-Storage-Engine/19.html) · [RocksDB 的 Compaction](https://github.com/meta/rocksdb/wiki/Compaction)

| 策略 | 怎样选择文件 | 适用情形与代价 |
| --- | --- | --- |
| Leveled | 从某层选文件，与下一目标层中键范围重叠的文件归并 | 控制点查候选数和空间占用，可能反复重写下层数据 |
| Size-Tiered（如 Cassandra 的 STCS） | 大小相近的文件积累到一定数量再合并 | 减少小批量重复重写，查询可能要检查更多重叠文件 |
| Universal（RocksDB 的分级归并策略） | 按新旧排列有序序列，根据大小比例、序列数和空间占用等选择相邻序列合并 | 写密集时可降低写放大，大归并需要临时磁盘空间 |
| FIFO | 典型做法是在容量超限时整份淘汰最旧文件 | 适合允许整批丢弃旧数据的缓存或日志，文件年龄无法保证逐键精确过期 |

**大 Value 为何值得单独存？** 若键长 16 B、值长 4 KiB，归并即使只比较键，也可能连同 4096 B 的值反复搬运。WiscKey 的思路是把值放到独立日志中。RocksDB 的集成式 BlobDB 可把大值放入 Blob 文件，SST 里保留键和引用。归并少搬数据，读取完整值可能多一次访问，更新留下的无效值也需要垃圾回收。[键值分离](C7-NoSQL-LSM-Tree-Storage-Engine/23.html) · [BlobDB 的空间回收](https://github.com/meta/rocksdb/wiki/BlobDB)

## 5. 怎样估算读写和空间放大

**RUM 猜想**讨论读开销（Read）、更新开销（Update）和额外内存或存储开销（Memory）的取舍。增加 Bloom Filter 占用内存，能少读数据块。更积极地归并能减少候选文件和无效版本，同时增加后台写入。比较两个引擎时，应固定工作负载、持久性设置和统计口径。[讲义中的三种放大](C7-NoSQL-LSM-Tree-Storage-Engine/6.html) · [RUM 原文摘要](https://stratos.seas.harvard.edu/publications/designing-access-methods-rum-conjecture)

| 指标 | 本例的统计口径 | 算例 |
| --- | --- | --- |
| 写放大 WA | 同期引擎写出字节数 / 应用逻辑写入字节数 | 写入 100 MiB，WAL、Flush、归并分别写出 100、100、800 MiB，WA = 10 |
| 读放大 RA | 实际读取字节数 / 应用所需字节数 | 为取 128 B 的值，从设备读入一个 4 KiB 块，RA = 32 |
| 空间放大 SA | 某时刻数据文件总大小 / 当前有效数据大小 | 有效数据 90 GiB，SST 共 108 GiB，SA = 1.2 |

此处 WA 计入 WAL，忽略文件系统元数据和 SSD 内部搬移。SA 的示例只统计 SST。对一次查空，返回值字节数为零，用**每次查询读取几个块**更合适。比较统计结果时还要注明是逻辑块访问、文件系统读取，还是设备 I/O。[RocksDB 调优指南](https://github.com/meta/rocksdb/wiki/RocksDB-Tuning-Guide)

### 从层数能推算什么

设有 L0 到 L6 共 7 层，L0 有 4 个范围重叠的文件。以 L1 为基准，从 L2 起每层的目标容量约为上一层的 $T=10$ 倍。下面沿用讲义的简化模型。[分层容量](C7-NoSQL-LSM-Tree-Storage-Engine/18.html) · [放大推导](C7-NoSQL-LSM-Tree-Storage-Engine/20.html)

- **点查。** 若所有范围都覆盖目标键，内存未命中，最多要考虑 `4 + 6 = 10` 个候选 SST。假设索引和过滤器已在内存，每个文件都有误判率 1% 的过滤器，每次放行只需访问一个数据块。键在所有文件中都不存在时，期望访问 `10 × 0.01 = 0.10` 个数据块。只有最后一个文件真命中时，期望为 `1 + 9 × 0.01 = 1.09` 个。若上层真有旧版本或墓碑，就不能把它们算作误判。
- **空间。** 假设底层大小为 $D$，上层依次为 $D/10,D/100,\ldots$，忽略 L0 等额外占用，则总量约为 $D/(1-1/10)=10D/9$。这说明底层约占总容量的 90%。只有再假定有效数据量约为 $D$，才能估出 SA 约为 1.11。快照、压缩和归并时新旧文件共存都会改变实测值。
- **写入。** 若粗略地给 WAL、Flush 各计 1 份写入，每次跨层平均计 $T$ 份，7 层之间有 6 次下沉，得到讲义的 `2 + 6 × 10 = 62` 倍估算。这个假设把键区间重叠程度固定了。实际归并有时只需移动文件的层级元数据，有时要重写大量重叠数据，**62 不能当作固定值或严格上界**。

### 为什么写得快，过一阵却停了

沿用 WA = 10 的算例。若设备可供引擎持续写入的带宽为 300 MiB/s，仅按写带宽估算，业务最多维持约 **30 MiB/s**。入口长期达到 40 MiB/s 时，每秒就多出约 10 MiB 的逻辑写入量。加大缓冲能吸收突发流量，长期缺口仍需靠减少写放大、增加处理能力或降低入口速率解决。

**写停顿**（Write Stall）是 RocksDB 在积压过多时主动减速或暂停前台写入的机制。先从 `LOG` 中确认触发原因，再把下列指标与写入 P99、CPU 和磁盘带宽按时间对齐。阈值可在列族上配置，一个列族触发停顿可能影响整个数据库。[写停顿的诱因](C7-NoSQL-LSM-Tree-Storage-Engine/21.html) · [RocksDB Write Stalls](https://github.com/meta/rocksdb/wiki/Write-Stalls)

| 现象 | 相关配置 | 优先检查 |
| --- | --- | --- |
| 冻结内存表越积越多 | `write_buffer_size`、`max_write_buffer_number` | Flush 是否有可用线程和带宽，内存能否容纳更多写缓冲 |
| L0 文件数持续上升 | `level0_slowdown_writes_trigger`、`level0_stop_writes_trigger` | Flush 产生文件的速度是否长期高于归并消化速度 |
| 待归并字节数持续上升 | `soft_pending_compaction_bytes_limit`、`hard_pending_compaction_bytes_limit` | 深层归并是否受 CPU、设备吞吐或可用空间限制 |

`max_background_jobs` 控制后台任务并发。常见做法是用高优先级线程池做 Flush，低优先级线程池做归并。CPU 和设备仍有余量时，增加并发才可能提高吞吐。RocksDB 的 `RateLimiter` 可平滑 Flush 和归并的 I/O，设得过低反而会增加积压。服务入口的限流和排队需要另外设计。[调优与线程池](C7-NoSQL-LSM-Tree-Storage-Engine/22.html) · [RateLimiter 的作用范围](https://github.com/meta/rocksdb/wiki/Rate-Limiter)

## 6. 快照、批写和事务各保证什么

假设一次下架要把最后的库存写入归档，再从在售清单删除。可以在同一数据库中建立 `stock`、`archive` 两个**列族**（Column Family，CF）。每个列族有自己的键空间、MemTable、SST 和归并配置，各列族共享一套 WAL，可以用一个 `WriteBatch` 跨列族提交。列族是逻辑分区，把库存和价格拆进不同列族也不会自动得到分析型列式文件。[列族与元数据](C7-NoSQL-LSM-Tree-Storage-Engine/24.html) · [跨列族原子写](https://github.com/meta/rocksdb/wiki/Column-Families)

| 问题 | 合适的机制 | 仍需处理的情况 |
| --- | --- | --- |
| 盘点期间每次读取能否看到同一时刻的库存？ | 同一 Snapshot 配合多次 Get 或迭代 | 其他线程仍可写入，快照用完要释放 |
| 写归档和删在售能否一起生效？ | 把两条操作放进一个 WriteBatch | 组批之前读到的库存可能已变化 |
| 归档的必须是删除时的最后库存，怎样防止并发改写？ | 在事务中 `GetForUpdate`，再写归档、删除、提交 | 按冲突处理超时、回滚或重试 |

例如线程甲读到 5，线程乙把库存改为 4，甲随后用批次归档 5 并删除当前键。两次写确实一起生效了，归档值却过时了。悲观事务 `TransactionDB` 可以在甲执行 `GetForUpdate` 时锁住这个键，乙需要等待或超时。乐观事务 `OptimisticTransactionDB` 在提交时检查冲突，若乙已经改写，甲应重新读取并重做判断。普通 `Get` 不会自动把这次读取登记为提交前提。[事务对照](C7-NoSQL-LSM-Tree-Storage-Engine/26.html) · [GetForUpdate 语义](https://github.com/meta/rocksdb/wiki/Transactions)

**跨节点怎么办？** 两阶段提交（2PC）由协调者收集参与者的 Prepare 结果，再决定 Commit 或 Rollback。RocksDB 的事务写策略决定本地数据何时进入 MemTable，分布式协调和故障后的决议恢复还需要上层系统负责。[两阶段提交](C7-NoSQL-LSM-Tree-Storage-Engine/27.html) · [事务写策略](https://github.com/meta/rocksdb/wiki/WritePrepared-Transactions)

- `WriteCommitted` 在提交阶段把写集应用到 MemTable。
- `WritePrepared` 将这部分工作提前到 Prepare。提交时记录提交标记，读取时结合准备序列号和提交序列号判断可见性。
- `WriteUnprepared` 允许在 Prepare 之前就分批写出部分写集，减轻大事务的内存压力。提前写入的未提交数据仍需对其他普通读者隐藏。

## 7. 哪些系统把 RocksDB 嵌在内部

RocksDB 解决单机有序键值存取。若本机磁盘整个丢失，靠这块盘上的 WAL 也无法恢复。比较下面三个系统时，可以先问**谁保存了另一份足以恢复的状态**。

| 使用场景 | 本地 RocksDB 保存什么 | 上层怎样恢复或保持一致 |
| --- | --- | --- |
| [TiKV](C7-NoSQL-LSM-Tree-Storage-Engine/28.html) | 业务 KV 和多版本信息，典型列族有 `default`、`write`、`lock` | 按键范围划分 Region，每个 Region 通过 Raft 复制。课件把 Raft 日志与业务数据分放在两个 RocksDB 实例，也有用专用 [Raft Engine](https://docs.pingcap.com/tidb/stable/tikv-configuration-file/#raft-engine) 保存日志的配置 |
| [Flink](C7-NoSQL-LSM-Tree-Storage-Engine/29.html) | `EmbeddedRocksDBStateBackend` 保存窗口聚合、关联等算子状态 | [增量 Checkpoint](https://flink.apache.org/2018/01/30/managing-large-state-in-apache-flink-an-intro-to-incremental-checkpointing/) 复用远端已有的不可变 SST，上传新文件及必要元数据，故障后按检查点恢复 |
| [Kafka Streams](C7-NoSQL-LSM-Tree-Storage-Engine/30.html) | 每个任务的本地状态，例如商品的累计销量 | 开启变更日志后，用 Kafka 中的 [Changelog Topic](https://kafka.apache.org/38/documentation/streams/architecture/) 重建状态。备用副本可减少迁移时的重放量 |

Flink 的一个细节体现了文件不可变的两面性。若上一次检查点引用 A、B，本次只多了 C，就能复用 A、B。若归并把 A、B 重写成 D，即使逻辑上的库存几乎没变，D 也是需要上传的新文件。因此增量检查点的上传量可能远大于业务变更量。

### 同一批商品怎样兼顾交易和报表

**HTAP**（Hybrid Transactional/Analytical Processing）要同时服务两类请求。交易（OLTP）按商品键修改少数记录，关心单次延迟。分析（OLAP）可能遍历整个月的销售明细，只读品类、数量和金额几列，关心扫描量。原始 PPT 第 20–31 页给出一种基于 RocksDB 的扩展设计。[HTAP 原始方案](17-log%20structured%20db%26vector%20db.pptx) · [讲义的行列混存](C7-NoSQL-LSM-Tree-Storage-Engine/31.html)

- **写入侧。** 收集分发层在节点停顿时暂存数据，按节点剩余内存比例分配可调度的负载。若两台机器分别空闲 6 GiB 和 2 GiB，权重为 75% 和 25%。有固定键归属时，分发仍需遵守分片和顺序约束。
- **查询侧。** 行存便于整条写入，列存能让报表少读无关列。按文件记录历史访问，若预计原格式读成本超过新格式读成本加转换写成本，就值得考虑转换。也可以在归并生成新文件时选择格式。这需要额外的列式布局与查询支持，普通 RocksDB 的 SST 不会随层级自动变成列存。

硬件也能改变归并成本。NVMe ZNS 要求在区内顺序写，可将寿命相近的 SST 放在一起，失效后整区重置，减少回收时的数据搬移。SPDK 用用户态驱动和轮询减少 I/O 路径开销，需要为轮询分配 CPU。这两种优化都需要相应的存储后端支持。[ZNS 与 SPDK](C7-NoSQL-LSM-Tree-Storage-Engine/32.html)

## 8. 用 Java 复现库存查询

### 跟踪仓库里的 Spring Boot 服务

配套工程使用 Java 17、Spring Boot 3.1.5 和 `rocksdbjni 8.5.4`。原始 PPT 第 14–19 页与这套源码对应。HTML 讲义的 `8.8.1`、Jackson 和 `/api/kv` 属于后续实验方案。[pom.xml](se3353_17_rocksdb/pom.xml) · [讲义的 Spring 配置](C7-NoSQL-LSM-Tree-Storage-Engine/33.html)

| 源码入口 | 读代码时要跟踪的行为 |
| --- | --- |
| [KVRepository.java](se3353_17_rocksdb/src/main/java/org/reins/se3353/se3353_17_rocksdb/repository/KVRepository.java) | 定义 `save`、`find`、`delete`，用 `Optional` 表达查不到 |
| [RocksDBRepository.java](se3353_17_rocksdb/src/main/java/org/reins/se3353/se3353_17_rocksdb/repository/RocksDBRepository.java) | 在 `@PostConstruct` 中加载 JNI 库，打开 `/tmp/rocks/spring-boot-db`。键用 `getBytes()`，值用 Spring `SerializationUtils` 做 Java 对象序列化 |
| [Api.java](se3353_17_rocksdb/src/main/java/org/reins/se3353/se3353_17_rocksdb/api/Api.java) | 把 POST、GET、DELETE 映射到 `/api/{key}`。保存成功返回 200 和原对象，删除成功返回 204，查询为空返回 404 |

在[示例目录](se3353_17_rocksdb/)中用 JDK 17 执行 `mvn spring-boot:run`。在另一个终端对练习库依次执行以下请求，第二次 POST 使用同一个键。

```bash
url='http://localhost:8080/api/sku:042'
curl -i -H 'Content-Type: application/json' -d '{"stock":8}' "$url"
curl -i -H 'Content-Type: application/json' -d '{"stock":5}' "$url"
curl -i "$url"             # 200，{"stock":5}
curl -i -X DELETE "$url"   # 204
curl -i "$url"             # 404
```

HTTP 请求体是 JSON，写入 SST 的值却是 Java 序列化字节。若换成 Jackson，要考虑已有值的迁移和键的字符编码。还有一处容易误读，仓库的 `find` 捕获 `RocksDBException` 后也会返回空，控制器可能把读失败映射为 404。实际服务应区分键缺失和存储异常。[讲义的序列化方案](C7-NoSQL-LSM-Tree-Storage-Engine/34.html) · [REST 接口](C7-NoSQL-LSM-Tree-Storage-Engine/35.html)

### 保留快照，观察归并后的结果

上面的 HTTP 接口只能读最新值。下面的独立小程序使用临时库，在默认列族中用两个键表示在售和归档。为了看清版本变化，值直接存 UTF-8 数字。这里只运行一个写线程，因此可以用批写演示归档。并发下要用第 6 节的事务保护先读后写。

```java
import java.nio.file.Files;
import static java.nio.charset.StandardCharsets.UTF_8;
import org.rocksdb.*;

class StockDemo {
    public static void main(String[] args) throws Exception {
        RocksDB.loadLibrary();
        String path = Files.createTempDirectory("c7-stock-").toString();
        try (Options opt = new Options().setCreateIfMissing(true);
             RocksDB db = RocksDB.open(opt, path);
             WriteOptions wo = new WriteOptions().setSync(true);
             WriteBatch batch = new WriteBatch()) {
            byte[] key = "sku:042".getBytes(UTF_8);
            byte[] archived = "archive:042".getBytes(UTF_8);
            db.put(key, "8".getBytes(UTF_8));
            db.put(key, "5".getBytes(UTF_8));
            Snapshot snapshot = db.getSnapshot();
            try (ReadOptions ro = new ReadOptions().setSnapshot(snapshot)) {
                batch.put(archived, db.get(ro, key));
                batch.delete(key);
                db.write(wo, batch);
                db.compactRange();
                System.out.println(db.get(key) == null);
                System.out.println(new String(db.get(ro, key), UTF_8));
                System.out.println(new String(db.get(archived), UTF_8));
            } finally {
                db.releaseSnapshot(snapshot);
            }
        }
    }
}
```

将代码保存为 `StockDemo.java`。下面的命令使用 JDK 17 和 Maven 本地仓库中的 JAR，版本号按配套工程填写。

```bash
version=8.5.4
jar="$HOME/.m2/repository/org/rocksdb/rocksdbjni/$version/rocksdbjni-$version.jar"
java -cp "$jar" StockDemo.java
```

预期依次输出 **`true`、`5`、`5`**。当前读确认在售键已删除，快照读仍能看到下架前的值，归档键也保存了 5。这里手动调用 `compactRange()` 是为了检验归并没有破坏读视图，日常写入不需要每次主动归并。[RocksJava 资源管理](https://github.com/meta/rocksdb/wiki/RocksJava-Basics)

## 9. 课后思考与实验自检

[全讲复盘](C7-NoSQL-LSM-Tree-Storage-Engine/39.html) · [三道原题与实验评分](C7-NoSQL-LSM-Tree-Storage-Engine/40.html)

**① L0 达到停写门限，为什么读请求也可能超时？** 假设服务有 200 个工作线程，停顿后每秒有 100 个写请求进入且没有完成，约 2 秒就能占满线程池。若客户端超时立即重试，排队量还会增大。仓库示例的三个方法都是 `synchronized`，一个线程在 `db.put` 中等归并时，其他读写线程还会等同一把 Java 锁。引擎可能仍能读，服务却已无法及时响应。题设中的 10 秒取决于并发数、超时和重试策略。

应限制排队长度和重试次数，对可重试请求使用带随机抖动的退避，必要时快速返回过载信号。结合 L0 文件数、待归并字节和停顿时间判断何时恢复流量。若用 `no_slowdown` 让引擎在需要等待时返回未完成，调用方仍要处理失败。[写停顿与非阻塞写](https://github.com/meta/rocksdb/wiki/Write-Stalls)

**② JVM 堆很空，为什么进程仍会被杀？同一目录能开几次？** JNI 对象持有 C++ 资源，`-Xmx` 只限制 Java 堆。预算还应包括块缓存、各列族的内存表、索引和过滤器、线程栈及其他本地分配。对照进程常驻内存和容器内存用量，短期的 `ReadOptions`、`WriteOptions`、`WriteBatch` 用 try-with-resources，停机时停止接收请求，待在途操作完成后关闭数据库及相关资源。示例缺少显式关闭逻辑。[RocksDB 内存构成](https://github.com/meta/rocksdb/wiki/Memory-usage-in-RocksDB)

同一目录通常只打开一个读写实例，多个线程共享这一实例。再次以读写方式打开该目录可能因获取 `LOCK` 文件锁失败而抛出 `RocksDBException`。共享数据库对象不意味着可以无保护地共享可变的批次或迭代器。[并发与文件锁](https://github.com/meta/rocksdb/wiki/Basic-Operations)

**③ 什么时候更倾向 B+Tree？** 例如商品目录更新少，常按编号连续取几十条记录，读延迟有严格上限。若内部节点已缓存，所需记录又集中在少数相邻叶子页，B+Tree 的读取量较容易预测。LSM 的同一区间可能跨多个有序序列，还要跳过旧版本，整键 Bloom Filter 帮助有限。若实测混合负载下归并使读 P99 超标，且可接受页更新成本，就有理由选 B+Tree。反过来，大量分散的小写入和可批量处理的流状态值得评估 LSM。RUM 本身推不出某类业务必须排除哪种引擎。

讲义还对照了 **Bw-Tree**。它用映射表把逻辑页号映到物理位置，通过原子比较交换（CAS）发布增量记录，读者合并基础页与增量链，链长后再做整理。这种设计减少了并发修改页面时的锁竞争，也增加了读取和维护增量链的工作。[三类引擎对照](C7-NoSQL-LSM-Tree-Storage-Engine/38.html)

### 对照讲义的实验要求

- **生命周期和接口。** 按实验要求使用 `rocksdbjni 8.8.1+`，配置单例、启动失败处理和 `@PreDestroy`，以 UTF-8 和 Jackson 实现泛型读写。为 `/api/kv/put`、查询、删除补上覆盖写、查空、重启恢复和异常响应测试。
- **批写对照。** 固定键值大小、总条数、并发数、WAL 与同步设置，比较逐条 Put 和不同批量的 WriteBatch。记录每秒写入条数、P99、错误率和停顿时间，持续到后台归并进入稳定状态。讲义的 10 倍提升是待检验的目标。
- **内存和监控。** 以讲义的 512 MiB LRUCache 和 `max_background_jobs=8` 为试验起点。把缓存置入 `BlockBasedTableConfig` 后，还要通过 `Options.setTableFormatConfig` 等方式把它用于实际打开的库。用 Statistics 统计同一时段的缓存命中与未命中增量，按 `hits / (hits + misses)` 算命中率，另取待归并字节数，经 Micrometer 暴露给 Prometheus。对照吞吐与内存曲线解释参数选择。[缓存配置](C7-NoSQL-LSM-Tree-Storage-Engine/36.html) · [监控指标](C7-NoSQL-LSM-Tree-Storage-Engine/37.html)

## 附录　按键查商品与按相似度找商品

原始 PPT 第 34–51 页还讨论向量数据库。已知商品编号查库存，用 `Get("sku:042")` 即可。若问题变成“找出与这张商品图最相似的三款在售商品”，需先把图片编码为向量，结合在售状态等元数据过滤，按相似度取 Top-K，再用返回的商品 ID 查最新库存。[向量数据库与 Pinecone 示例](17-log%20structured%20db%26vector%20db.pptx)

向量检索常用余弦相似度、点积或欧氏距离。近似最近邻搜索（ANN）用召回率换取查询速度。随机投影降低维度，乘积量化（PQ）把子向量编码为紧凑的码，局部敏感哈希（LSH）让相近向量更可能落入同一桶，HNSW 沿多层近邻图寻找候选。

PPT 的八维例子里，查询向量每一维都是 0.3，向量 C 与它相同，B 和 D 每一维分别是 0.2 和 0.4。C 的欧氏距离为 0，B 和 D 的**平方欧氏距离**都为 `8 × 0.1² = 0.08`，欧氏距离约为 0.283。若改用余弦相似度，三个非零向量方向都相同，得分全是 1。可见，选什么距离会直接改变“相似”的含义。
