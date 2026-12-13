# C5 NoSQL 图数据库 Neo4j（NoSQL Graph Database Neo4j）

“诸葛亮辅佐过的君主有哪些结义兄弟？”在本章的三国数据里，回答这个问题要走两步。先沿 `SERVES` 找到君主，再沿 `SWORN_BROTHER` 找到兄弟。Neo4j 把这两种联系都存为关系，Cypher 则把问题写成一条可以直接读出来的路径。[原始 PPT](16-neo4j.pptx) · [HTML 讲义大纲](C5-NoSQL-Graph-Database-Neo4j/2.html)

## 1. 把业务问题画成属性图

**带标签的属性图**（labeled property graph）用节点表示实体，用关系连接实体。节点可以有多个标签，每条关系有一个起点、一个终点和一种类型。节点和关系都可以保存键值属性。[属性图模型](C5-NoSQL-Graph-Database-Neo4j/4.html)

| 概念 | 三国样本 | 建模时要问什么 |
| --- | --- | --- |
| 节点与标签 | 刘备是一个节点，同时带有 `:Person`、`:General` 和 `:Lord` | 哪些对象要被独立查找？同一个对象可以承担哪些角色？ |
| 节点属性 | 关羽的 `courtesy` 是“云长”，赤壁之战的 `year` 是 208 | 这个值是否单独描述一个实体？ |
| 有向关系 | `(关羽)-[:BELONGS_TO]->(蜀)` | 从起点读到终点，这个动词是否说得通？ |
| 关系属性 | 周瑜指向赤壁之战的 `PARTICIPATED_IN` 边上有 `side` 和 `role` | 这个值是否只有放在两个实体之间才有意义？ |

例如，“前线总都督”描述周瑜在赤壁之战中的分工，适合放在参战边上。战役本身有名称、年份和多名参与者，适合独立成节点。要找同场参战者，两条参战边在同一个战役节点会合即可，还能分别取出每个人在这场战役中的角色。[图建模](C5-NoSQL-Graph-Database-Neo4j/7.html) · [三国建库脚本](建库脚本.md)

```mermaid
flowchart LR
    zhuge["诸葛亮"] -->|SERVES| bei["刘备"]
    zhuge -->|SERVES| shan["刘禅"]
    bei -->|SWORN_BROTHER| guan["关羽"]
    bei -->|SWORN_BROTHER| zhang["张飞"]
```

在关系数据库中，可以用人物表和关系表表达同一问题，每增加一跳就要再匹配一次关系记录。文档里也可以保存关联对象的 ID，再按 ID 查其他文档。Neo4j 的**无索引邻接**（index-free adjacency）让引擎在找到起点后，沿已经存好的邻接记录访问邻居。在课件的记录布局示例中，节点保存首条关系的引用，关系记录包含两端节点和相邻关系的引用。索引仍然有用，例如先按姓名定位诸葛亮。[多跳关联](C5-NoSQL-Graph-Database-Neo4j/3.html) · [原生图存储](C5-NoSQL-Graph-Database-Neo4j/5.html)

遍历的成本取决于实际访问多少条边。如果从拥有大量成员的势力节点出发，再展开每个成员的所有邻居，即使只走两跳，候选路径也可能很多。优先从能精确定位的实体出发，指定关系类型、方向和深度。遇到超级节点，还要看能否按业务含义或时间段缩小邻居集合。[超级节点与关系方向](C5-NoSQL-Graph-Database-Neo4j/8.html)

原始 PPT 的数据中心案例把这个思路用于排查故障。从报障用户沿 `USER_OF` 找到应用，再沿 `RUNS_ON` 找到承载它的虚拟机，或沿 `USES` 找到它依赖的数据库。按 `status = 'down'` 筛选这些路径上的资产，就能把检查范围缩到与该用户有关的设备。[原始 PPT，第 15–19 页](16-neo4j.pptx)

## 2. 建库与写入

课件使用 Neo4j 5.x。启动本地实例后，可在 `http://localhost:7474` 打开 Neo4j Browser，驱动和 `cypher-shell` 默认通过 Bolt 连接 `bolt://localhost:7687`。以下查询使用同目录的三国数据。[连接方式](C5-NoSQL-Graph-Database-Neo4j/10.html)

1. 选择一套空的练习实例。建库脚本开头的 `MATCH (n) DETACH DELETE n` 会清空当前库的节点和关系，空库可跳过这句。
2. 分别运行第一步中的约束和索引语句，再整段运行第二步的数据语句。后一段复用前面绑定的节点变量，并作为一笔事务提交。若途中出错，这笔事务的写入会一起回滚。
3. 脚本末尾会按类型统计关系。在初始样本中，`BELONGS_TO` 有 21 条，`SWORN_BROTHER` 和 `ROAD_TO` 各有 6 条。建库后可从配套查询的第 1 题开始练习。[建库脚本](建库脚本.md) · [15 道 Cypher 查询](查询语句.md)

样本用下面的唯一性约束保证 `:General` 内姓名唯一，并可用其配套索引定位人物。真实数据允许同名时，可以用稳定的人物 ID 作匹配键。

```cypher
CREATE CONSTRAINT general_name_unique IF NOT EXISTS
FOR (g:General) REQUIRE g.name IS UNIQUE;
```

`CREATE` 创建新节点或关系。`MERGE` 先匹配给定模式，找不到完整匹配时才创建。下面先按姓名分别确定人物和势力，再用两个已绑定的端点合并归属边。按顺序重复执行，仍然是同一个关羽属于同一个蜀国。

```cypher
MERGE (g:General {name: '关羽'})
SET g:Person, g.courtesy = '云长'
MERGE (k:Kingdom {name: '蜀'})
MERGE (g)-[:BELONGS_TO]->(k)
RETURN g.name AS general, k.name AS kingdom;
```

把称号等可变属性交给 `SET`，就能在属性变化时继续匹配到原节点。仅在新建或已有记录上赋值可分别使用 `ON CREATE SET` 和 `ON MATCH SET`。删除属性用 `REMOVE`，删除一条边用 `DELETE r`。仍连接着边的节点要先删边，或用 `DETACH DELETE` 一并删除。[写入与合并](C5-NoSQL-Graph-Database-Neo4j/13.html) · [Cypher 5 的 MERGE 语义](https://neo4j.com/docs/cypher-manual/5/clauses/merge/)

## 3. 用 MATCH 读路径，用 WITH 做统计

圆括号表示节点，方括号表示关系，箭头指定匹配方向。冒号后面是节点标签或关系类型。`MATCH` 给模式中的变量绑定值，`RETURN` 选择要返回的列。[Cypher 模式匹配](C5-NoSQL-Graph-Database-Neo4j/11.html)

### 哪些蜀将的武力值至少为 95

```cypher
MATCH (g:General)-[:BELONGS_TO]->(:Kingdom {name: '蜀'})
WHERE g.force >= 95
RETURN g.name AS name, g.force AS force
ORDER BY force DESC;
```

关系模式先限定属于蜀的人物，`WHERE` 再按节点属性筛选。按样本里的武力值降序排列，结果依次是张飞（98）、关羽（97）、赵云（96）。

### 两跳查询怎样得到结义兄弟

```cypher
MATCH (:General {name: '诸葛亮'})-[:SERVES]->(lord:Lord)
      -[:SWORN_BROTHER]-(brother:General)
RETURN DISTINCT lord.name AS ruler, brother.name AS brotherName;
```

第一跳找到刘备和刘禅。刘禅没有结义边，只有经过刘备的两组结果满足整个模式，即“刘备、关羽”和“刘备、张飞”。样本为每对结义兄弟各存了两个方向的边，查询中的无箭头写法会匹配两个方向，`DISTINCT` 让每对姓名只出现一次。若自行建模，对称关系也可以只存一条边，查询时按两个方向匹配。[配套查询第 4–5 题](查询语句.md)

### 哪些人物至少有两件宝物

```cypher
MATCH (g:General)-[:OWNS]->(e:Equipment)
WITH g, count(DISTINCT e) AS itemCount, collect(DISTINCT e.name) AS items
WHERE itemCount >= 2
RETURN g.name AS general, itemCount, items
ORDER BY itemCount DESC, general;
```

`MATCH` 每匹配一条拥有关系就产生一行。`WITH` 以未聚合的 `g` 为分组键，把行收成每人一组，`WHERE` 此时筛选的是组。样本里关羽有青龙偃月刀和赤兔马，赵云有龙胆亮银枪和青釭剑。`count(DISTINCT e)` 数装备节点，`collect` 保留清单。下一阶段能引用的变量由 `WITH` 传递。[WITH 与投影](C5-NoSQL-Graph-Database-Neo4j/15.html) · [聚合函数](C5-NoSQL-Graph-Database-Neo4j/16.html)

## 4. 最少跳数和最短里程

`[:ROAD_TO*1..4]->` 表示沿道路方向走 1 至 4 条边。把整条路径绑定为 `p` 后，`nodes(p)` 按经过顺序给出节点，`relationships(p)` 给出关系，`length(p)` 给出跳数。下面沿每条路线累加边上的公里数。[变长路径](C5-NoSQL-Graph-Database-Neo4j/17.html)

```cypher
MATCH p = (:City {name: '成都'})-[:ROAD_TO*1..4]->(:City {name: '洛阳'})
RETURN [c IN nodes(p) | c.name] AS cities,
       length(p) AS hops,
       reduce(km = 0, r IN relationships(p) | km + r.distanceKm) AS distanceKm
ORDER BY distanceKm;
```

| 样本路线 | 跳数 | 里程 |
| --- | ---: | ---: |
| 成都 → 汉中 → 长安 → 洛阳 | 3 | 520 + 480 + 460 = 1460 km |
| 成都 → 荆州 → 襄阳 → 洛阳 | 3 | 820 + 340 + 520 = 1680 km |

假设 `a`、`b` 已绑定为这两座城市，`shortestPath((a)-[:ROAD_TO*1..4]->(b))` 按跳数可返回其中任意一条，`allShortestPaths` 会找出两条并列的三跳路径。按总里程选路时，经过汉中的路线短 220 km。在小图中枚举路径容易核算，在大路网上可以直接用 Dijkstra 按正权重求解。[最短路径](C5-NoSQL-Graph-Database-Neo4j/18.html) · [Cypher 5 路径选择](https://neo4j.com/docs/cypher-manual/5/patterns/shortest-paths/)

## 5. 从执行计划看遍历成本

```cypher
PROFILE
MATCH (g:General {name: '关羽'})-[:OWNS]->(e:Equipment)
RETURN e.name AS equipment;
```

读计划时先找定位 `g` 的算子。如果规划器用了姓名唯一性约束的索引，可以看到 `NodeUniqueIndexSeek`。接着看展开 `OWNS` 的 `Expand(All)` 产生多少行。此例从一个人走到两件装备。若某次查询从少量起点扩成大量中间行，可以据此回到具体那一跳，检查关系类型、方向和过滤条件。[索引与约束](C5-NoSQL-Graph-Database-Neo4j/19.html)

`EXPLAIN` 只规划并给出估计行数。`PROFILE` 会实际执行，提供 `Rows`、`DB Hits` 等测量值，写查询也会生效。`DB Hits` 计数的是读取节点、属性或索引项等底层访问，这些访问可能命中内存。诊断磁盘瓶颈还要看页缓存缺页和磁盘延迟。[课件执行计划](C5-NoSQL-Graph-Database-Neo4j/20.html) · [执行计划指标](https://neo4j.com/docs/cypher-manual/5/planning-and-tuning/execution-plans/)

## 6. Spring Data Neo4j 如何映射队友关系

仓库里的 Java 示例用 Greg、Roy 和 Craig 演示对象与图的映射。入口的 `CommandLineRunner` 会调用 `personRepository.deleteAll()`。三国人物也带有 `:Person` 标签，因此运行这个示例时应连接另一套空练习实例。[示例入口](se3353_16_neo4jsample/src/main/java/org/reins/se3353/se3353_16_neo4jsample/Se335316Neo4jsampleApplication.java)

| Java 示例 | 对应的图操作 |
| --- | --- |
| `@Node`、`@Id`、`@GeneratedValue` | `Person` 映射为 `:Person` 节点。源码用 `UUIDStringGenerator` 生成字符串 `personId`，仓库类型为 `Neo4jRepository<Person, String>`。 |
| `@Relationship(type = "TEAMMATE")` | `worksWith` 把对方加入 `teammates` 集合，保存实体时映射为指向对方的 `TEAMMATE` 边。 |
| `findByName`、`findByTeammatesName` | Spring Data 从方法名派生查询。后者按队友的姓名找人，例如传入 Craig 会找到把 Craig 记作队友的 Greg 和 Roy。 |
| `@Query` 与 `findByTmofTm` | 自定义 Cypher 绑定传入的姓名，连续沿两条 `TEAMMATE` 出边查找。Greg → Roy → Craig 这条路径会返回 Craig。 |

判断这些方法的结果时，要看箭头从谁出发，还要看方法返回的是路径上的哪个节点。示例同时保存了 Greg → Craig，直接相连的两人也可以有另一条经过 Roy 的两跳路径。[Person.java](se3353_16_neo4jsample/src/main/java/org/reins/se3353/se3353_16_neo4jsample/Person.java) · [PersonRepository.java](se3353_16_neo4jsample/src/main/java/org/reins/se3353/se3353_16_neo4jsample/PersonRepository.java)

## 7. 用 GDS 在内存投影上做图计算

查询某个人的邻居属于局部事务查询。计算整个网络的排名或社群则会反复遍历一批节点和边。Neo4j Graph Data Science（GDS）先把选定的标签、关系类型、方向和必要属性装入一个命名的内存图，再在这个投影上运行算法。[GDS 投影](C5-NoSQL-Graph-Database-Neo4j/23.html)

以道路为例，在装有兼容 GDS 2.x 插件的练习实例中，先建一次 `c5_routes` 投影，保留道路方向和权重。

```cypher
CALL gds.graph.project('c5_routes', 'City', {
  ROAD_TO: {orientation: 'NATURAL', properties: ['distanceKm']}
})
YIELD graphName, nodeCount, relationshipCount
RETURN graphName, nodeCount, relationshipCount;
```

这个投影包含 6 座城、6 条有向道路。向 Dijkstra 指定 `distanceKm` 作为权重，就能直接求出第 4 节的 1460 km 路线。[GDS 投影参数](https://neo4j.com/docs/graph-data-science/current/management-ops/graph-creation/graph-project/) · [Dijkstra 参数与返回值](https://neo4j.com/docs/graph-data-science/current/algorithms/dijkstra-source-target/)

```cypher
MATCH (s:City {name: '成都'}), (t:City {name: '洛阳'})
CALL gds.shortestPath.dijkstra.stream('c5_routes', {
  sourceNode: s, targetNodes: [t], relationshipWeightProperty: 'distanceKm'
})
YIELD totalCost, nodeIds
RETURN [i IN nodeIds | gds.util.asNode(i).name] AS cities, totalCost;
```

`stream` 逐项返回结果，`stats` 返回统计摘要，`mutate` 把结果加进当前内存投影，`write` 把结果写回 Neo4j 数据库。练习结束后可用 `CALL gds.graph.drop('c5_routes')` 释放投影。[GDS 执行模式](https://neo4j.com/docs/graph-data-science/current/common-usage/running-algos/)

| 想回答的问题 | 算法与结果的含义 |
| --- | --- |
| 谁连接得多？谁常居中牵线？ | 度中心性看直接邻边数，可区分入度和出度。介数中心性看多少对节点之间的最短路径经过该节点。一个连接两个群体的人可能度数小，但介数高。 |
| 谁受到有影响力的节点指向？ | PageRank 让分数沿出边传递。若边表示“效力于”，得到的高分倾向于被重要人物效力的对象，解释结果时要说明边的含义。 |
| 哪些节点连成一片？哪些群体内部联系紧密？ | WCC 忽略边方向求弱连通分量。Louvain 用模块度衡量组内连接相对预期的密集程度，一个连通分量内可有多个社群。 |
| 哪条路线代价最低？ | Dijkstra 累计边权。若有与代价单位相容且不高估剩余代价的地理距离估计，A* 可以利用它引导搜索。 |

在课件的转账例中，沿有向转账边回到起点可以发现待核查的闭环，再用时间顺序和金额检验这些转账是否相关。图学习还可以对单个账户或一整张交易网络做分类。若把两账户间的多笔交易合成一条边，可保留笔数、总额等边特征，供图神经网络聚合邻居信息时使用。原始 PPT 的向量化示例用 GraphX 的 Pregel 迭代限制传播层数，并固定取用的邻居数量，使每个样本的规模可控。[环形转账案例](C5-NoSQL-Graph-Database-Neo4j/28.html) · [原始 PPT，第 44–55 页](16-neo4j.pptx)

## 8. GraphRAG 怎样给出可追溯的答案

向量检索能按语义找出相近的文本片段。用户问“关羽所持兵器由谁监造”时，还要把人物、装备和工匠按正确的关系连起来。GraphRAG 在生成答案前，把命中的原文和相关子图一起交给语言模型。[GraphRAG 工作流](C5-NoSQL-Graph-Database-Neo4j/31.html)

1. **离线建图。** 给原文分块并保存 `chunkId` 和正文。抽取“实体—关系—实体”三元组，将“云长”等别名归到对应人物，用 `MENTIONS` 把片段连回实体。需要向量召回时，再给片段计算嵌入向量并建向量索引。
2. **在线检索。** 用相同的嵌入模型把问题转成向量，召回最相近的若干片段。从片段提及的人物出发，按问题限定 `OWNS`、`MANUFACTURED_BY` 等关系类型，扩展到能回答问题的实体，再对候选证据去重、排序。
3. **带证据回答。** 把片段编号、原文和路径交给模型，让回答引用对应片段。对重名人物还需核对别名、阵营或上下文，避免把另一人的经历接到路径上。[实体抽取](C5-NoSQL-Graph-Database-Neo4j/32.html) · [混合检索](C5-NoSQL-Graph-Database-Neo4j/34.html)

随附脚本已创建文本块 `chunk_001` 和实体关系。直接从这个已知片段出发，就能单独验证图检索这一步。

```cypher
MATCH (c:Chunk {chunkId: 'chunk_001'})-[:MENTIONS]->(g:General {name: '关羽'})
      -[:OWNS]->(e:Equipment)-[:MANUFACTURED_BY]->(m:Craftsman)
RETURN c.chunkId AS source, c.text AS passage,
       g.name AS general, e.name AS equipment, m.name AS maker;
```

这一行把 `chunk_001`、关羽、青龙偃月刀和蒲元连在一起，原文也写明由蒲元监造。关羽同样拥有赤兔马，但这条装备分支没有匹配的制造者关系。要把起点换成语义召回，需要先补上脚本中尚未生成的片段向量及其索引。Neo4j 5.26 可以用 `db.index.vector.queryNodes` 取得候选片段和相似度分数，再接相同的图匹配。[三国 GraphRAG 案例](C5-NoSQL-Graph-Database-Neo4j/35.html) · [Cypher 5 向量索引](https://neo4j.com/docs/cypher-manual/5/indexes/search-indexes/vector-indexes/)

## 9. 部署与课后思考

单机就能完成三国实验。需要高可用时，企业版集群可为同一数据库配置多个主副本（primaries），由选出的 leader 负责写入并通过多数派提交。辅助副本（secondaries）异步复制，可分担读请求。若应用要从副本读到自己刚提交的写入，可以传递 bookmark，让后续事务等待相应进度。[集群架构](C5-NoSQL-Graph-Database-Neo4j/9.html) · [Neo4j 集群与因果一致性](https://neo4j.com/docs/operations-manual/current/clustering/introduction/)

**① 采用无索引邻接，为什么多跳查询仍会因内存不足变慢？** 邻接引用能定位下一条记录，记录所在页仍可能要从磁盘读入。先看访问了多少邻边、Page Cache 缺页和随机读延迟，再看操作系统是否发生 swap。按热点工作集配置页缓存，并给 JVM 堆和操作系统留出内存。若热点仍放不下，可评估更大内存、更快存储，或把经常一起访问的数据放在同一分区。[内存与监控](C5-NoSQL-Graph-Database-Neo4j/37.html) · [Neo4j 内存配置](https://neo4j.com/docs/operations-manual/current/performance/memory-configuration/)

**② MySQL 的变更已同步到 Neo4j，每分钟的 PageRank 怎么跟上？** MySQL 可保管交易主记录，MongoDB 提供文档详情，Neo4j 提供关系视图。变更数据捕获（CDC）把已提交的变更交给消费者，由它按事件标识去重并更新事务图。已建的 GDS 投影只包含构建时读入的数据，`mutate` 处理的是投影上的算法结果。可按分钟记录已应用的事件位置，建新投影并计算带版本的结果，发布后释放旧投影。预算 JVM 堆时要计入两份投影和算法执行的内存，可用 `.estimate` 估算。[多库协作](C5-NoSQL-Graph-Database-Neo4j/38.html) · [GDS 内存估算](https://neo4j.com/docs/graph-data-science/current/common-usage/memory-estimation/)

**③ 问题有错别字，或一个种子实体能扩出上万条边，怎样重排？** 对错字或别名先保留多个候选，用原文和相邻实体消歧。已确定人物、关系明确时，可提高对应路径的排名。若候选仅因同属一个大阵营而相连，则降低这类路径的权重，优先采用能直接回答问题的原文。遍历时还可限制关系类型、跳数及每个节点的候选数。若仍有多个同名人物符合证据，可请提问者补充线索。[图与向量的混合检索](C5-NoSQL-Graph-Database-Neo4j/34.html) · [三道课后原题](C5-NoSQL-Graph-Database-Neo4j/40.html)
