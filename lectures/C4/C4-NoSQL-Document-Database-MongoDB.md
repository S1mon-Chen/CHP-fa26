# C4 NoSQL 文档数据库 MongoDB（NoSQL Document Database MongoDB）

一部电影有年份、多个题材和一组评分。显示电影详情时，这些字段通常一起读，适合放进同一个 MongoDB 文档。统计各题材的平均分时，同一部电影又可能要参与两个分组。例如，本章样本中的《月港》只存一份，它的 8 分却要分别计入科幻和剧情。

| 想弄清的问题 | 课程材料 |
| --- | --- |
| 哪些数据放在同一文档？怎样查询和修改？ | [文档与集合，第 6 页](C4-NoSQL-Document-Database-MongoDB/6.html) · [嵌入建模，第 8 页](C4-NoSQL-Document-Database-MongoDB/8.html) · [CRUD，第 11 页起](C4-NoSQL-Document-Database-MongoDB/11.html) |
| 怎样算题材均分、筛手机规格、找附近门店？ | [聚合管道，第 15 页起](C4-NoSQL-Document-Database-MongoDB/15.html) · [复合索引，第 22 页](C4-NoSQL-Document-Database-MongoDB/22.html) · [空间查询，第 24 页](C4-NoSQL-Document-Database-MongoDB/24.html) · [数组条件，第 27 页](C4-NoSQL-Document-Database-MongoDB/27.html) |
| Spring 怎样拼出一个横跨 MySQL 和 MongoDB 的人物对象？ | [Spring Data，第 29 页起](C4-NoSQL-Document-Database-MongoDB/29.html) · [原始 PPT，第 39–58 页](15-nosql%26mongodb.pptx) |
| 主节点宕机后谁接管？增加机器怎样分摊写入？ | [复制集，第 34 页](C4-NoSQL-Document-Database-MongoDB/34.html) · [分片键，第 38 页](C4-NoSQL-Document-Database-MongoDB/38.html) · [课后思考题，第 40 页](C4-NoSQL-Document-Database-MongoDB/40.html) |

课后题可按题号复习。[第 1 题 · 分片写热点](#8-分片怎样分摊容量和写入) · [第 2 题 · 跨库扣款与发放](#6-spring-data-与三国应用的跨库读取) · [第 3 题 · 聚合管道优化](#3-聚合管道怎样算出各题材均分)

## 1. 文档、集合与建模边界

课程把数据分为三类。订单表有固定的列、类型和约束，属于**结构化数据**。不同型号手机的参数有名称和值，字段组合随型号变化，属于**半结构化数据**。头像的图像内容属于**非结构化数据**，它的格式、大小和所属人物仍可单独建模。NoSQL 涵盖多种模型，例如 Dynamo 按键取值，Bigtable 按列族组织数据，MongoDB 和 CouchDB 保存文档。选型要看要查询哪些字段、哪些数据必须一起修改。[数据三态](C4-NoSQL-Document-Database-MongoDB/3.html) · [NoSQL 系统](C4-NoSQL-Document-Database-MongoDB/4.html)

| MongoDB 概念 | 关系模型中相近的概念 | 需要记住的差异 |
| --- | --- | --- |
| Database（数据库） | 数据库 | 数据库包含多个集合。`admin` 用于管理，`local` 存本节点的数据（包括复制集的 oplog），`config` 保存分片等内部元数据。 |
| Collection（集合） | 表 | 同一集合的文档可以有不同字段。用校验规则约束必填字段和类型，例如要求评分为数值。`blog.posts` 与 `blog.authors` 是两个独立集合，点号只是一种命名约定。 |
| Document（文档） | 行 | 以 BSON（二进制 JSON）保存字段和值，支持数组、嵌入文档、日期、二进制和 `ObjectId` 等类型。 |
| Field 与 `_id` | 列与主键 | 未分片的普通集合用不可变的 `_id` 唯一标识文档。插入时若省略，驱动通常生成 `ObjectId`。字段名区分大小写，数值 `8` 与字符串 `"8"` 的匹配结果也不同。 |

字段名不能含空字符，同一级的字段名应唯一。查询时，`"address.city": "上海"` 只比较城市，即使地址还有街道也能命中。用整个嵌入文档做等值匹配时，里面的字段、值和字段顺序都要吻合。[BSON 与键名](C4-NoSQL-Document-Database-MongoDB/7.html)

**嵌入还是引用？** 电影详情总要读取一小组题材和评分，把它们嵌入电影文档，一次查询即可取齐，一次写入也可以原子地修改多个字段。影评会持续增长，还要按作者单独检索，可以把每条影评存成独立文档，用 `movieId` 引用电影。这样需要额外查询或 `$lookup`，但电影文档的大小保持可控。单个 BSON 文档上限是 **16 MiB**，无限增长的数组最终会触及这个边界。[MongoDB 文档结构](https://www.mongodb.com/docs/v8.0/core/document/) · [嵌入模型](https://www.mongodb.com/docs/v8.0/data-modeling/embedding/)

## 2. 用四部电影练习 CRUD

以下示例以 MongoDB Server 8.0 为准。启动本地服务（`mongod`）后，在终端运行 `mongosh "mongodb://localhost:27017"`。在同一个 shell 会话中按顺序执行以下代码，使用空练习库 `c4_notes`。如果库和集合尚未创建，首次插入会创建它们。影片和评分均为练习数据，重复插入相同的 `_id` 会触发重复键错误。[课件连接示例](C4-NoSQL-Document-Database-MongoDB/10.html)

```javascript
const c4 = db.getSiblingDB("c4_notes")
c4.movies.insertMany([
  { _id: "m1", title: "月港", year: 2024, rated: "PG", genres: ["科幻", "剧情"], imdb: { rating: 8 } },
  { _id: "m2", title: "北站", year: 2024, rated: "PG-13", genres: ["剧情"], imdb: { rating: 6 } },
  { _id: "m3", title: "远星", year: 2025, rated: "PG", genres: ["科幻"], imdb: { rating: 9 } },
  { _id: "m4", title: "旧月台", year: 2020, rated: "PG", genres: ["剧情"], imdb: { rating: 5 } }
])
```

`find(过滤条件, 投影)` 的两个参数分别决定**返回哪些文档**和**每个文档返回哪些字段**。下面查询 2024、2025 两年中符合分级且评分至少为 8 的电影，按年份从新到旧返回《远星》《月港》。`"imdb.rating"` 访问嵌入字段，`_id: 0` 关闭默认返回的标识。

```javascript
c4.movies.find(
  {
    year: { $gte: 2024, $lt: 2026 },
    rated: { $in: ["PG", "PG-13"] },
    "imdb.rating": { $gte: 8 }
  },
  { _id: 0, title: 1, year: 1 }
).sort({ year: -1, _id: 1 })
```

同一个过滤文档里的不同字段按 **AND** 组合。`{ $or: [{ year: 2025 }, { genres: "剧情" }] }` 表示两项至少满足一项。这里 `genres: "剧情"` 可以匹配含“剧情”的数组，包括有两个题材的《月港》。`find()` 返回游标，按唯一键取一条可用 `findOne({ _id: "m1" })`。[条件与逻辑运算](C4-NoSQL-Document-Database-MongoDB/13.html)

用一条临时影片对比局部更新和整篇替换，中间两次读取最容易看出差异。

```javascript
c4.movies.insertOne({ _id: "draft", title: "工作片", votes: 0, note: "待审" })
c4.movies.updateOne(
  { _id: "draft" },
  { $set: { title: "送审片" }, $inc: { votes: 1 }, $currentDate: { updatedAt: true } }
)
c4.movies.findOne({ _id: "draft" })  // votes 为 1，note 仍在
c4.movies.replaceOne({ _id: "draft" }, { title: "定稿" })
c4.movies.findOne({ _id: "draft" })  // 只剩 _id 和 title
c4.movies.deleteOne({ _id: "draft" })
```

`$inc` 在数据库内完成加法，并发投票时可避免两个客户端读到同一旧值再分别覆盖。`updateMany`、`deleteMany` 作用于所有匹配文档，每篇文档的写入各自原子。需要一批文档共同提交或回滚时，可以在复制集或分片集群上使用多文档事务。[单文档原子性与事务](https://www.mongodb.com/docs/v8.0/core/write-operations-atomicity/) · [整体替换的语义](https://www.mongodb.com/docs/v8.0/reference/method/db.collection.replaceone/)

## 3. 聚合管道怎样算出各题材均分

问题是“2024–2025 年，每种题材有几部电影，平均评分是多少？”一部多题材电影在每个所属题材中各计一次。沿用上节的四部电影，可逐步核对每个阶段的输出。

```javascript
c4.movies.aggregate([
  { $match: { year: { $gte: 2024, $lt: 2026 } } },
  { $project: { _id: 0, genres: 1, score: "$imdb.rating" } },
  { $unwind: "$genres" },
  { $group: { _id: "$genres", films: { $sum: 1 }, avgScore: { $avg: "$score" } } },
  { $sort: { avgScore: -1, _id: 1 } },
  { $limit: 2 }
])
```

| 阶段 | 本例中发生的变化 |
| --- | --- |
| `$match`、`$project` | 年份过滤将 4 部缩为 3 部。投影保留题材，把嵌入评分改名为 `score`，仍然是 3 篇文档。 |
| `$unwind` | 3 篇变成 4 条题材记录。《月港》的 8 分分别进入科幻和剧情。默认跳过空数组、缺失值和 `null`，要保留这些文档可设置 `preserveNullAndEmptyArrays: true`。 |
| `$group` | 每种题材输出一行。科幻有 2 部，均分 `(8 + 9) / 2 = 8.5`。剧情有 2 部，均分 `(8 + 6) / 2 = 7`。组内 `$sum: 1` 统计记录数，`$avg` 只计数值评分。 |
| `$sort`、`$limit` | 按均分降序取前两组，依次为科幻、剧情。同分时按组键确定顺序。需要分页可在排序后用 `$skip` 跳过前几组。 |

**思考题 3 · 哪一步最值得提前？** 能在原始字段上判断的 `$match` 尽量前置。若有合适的年份索引，数据库可以先缩小读取范围，也减少 `$unwind` 展开和 `$group` 累加的记录数。本例前置 `$project` 是为了给评分命名。MongoDB 会自动裁剪未使用的字段，单纯提早列出字段通常没有额外收益。分组后的 `avgScore` 是运行时算出的值，原集合的评分索引无法提供这个排序。[管道优化](https://www.mongodb.com/docs/v8.0/core/aggregation-pipeline-optimization/)

需要观察中间结果时，在 Compass 选中 `c4_notes.movies`，进入 **Aggregations**，逐个添加阶段，先看 `$unwind` 后《月港》出现几次，再运行完整管道。数据量大时，`$group` 或无索引支持的 `$sort` 可能超过 100 MB 内存阈值。MongoDB 6.0 起，允许写临时文件的阶段由 `allowDiskUseByDefault` 控制默认行为，也可用单次命令的 `allowDiskUse` 覆盖。[Compass 管道编辑器](https://www.mongodb.com/docs/compass/create-agg-pipeline/) · [聚合内存限制](https://www.mongodb.com/docs/v8.0/core/aggregation-pipeline-limits/)

## 4. 复合索引与数组查询

### 按分级筛选，再按年份排序

普通单字段索引（如 `{ year: 1 }`）按一个键排序。下面的复合 B 树索引先排分级，再排年份，最后用唯一的 `_id` 打破同年并列。查 `rated: "PG"` 时，这个分级的索引项相邻。去掉末尾的 `.explain("executionStats")` 可以核对结果，三条记录的编号依次为 `m3`、`m1`、`m4`。

```javascript
c4.movies.createIndex({ rated: 1, year: -1, _id: 1 })
c4.movies.find(
  { rated: "PG" }, { year: 1, _id: 1 }
).sort({ year: -1, _id: 1 }).explain("executionStats")
```

固定前缀 `rated` 后，正向扫描支持 `{ year: -1, _id: 1 }`，整段反向扫描支持 `{ year: 1, _id: -1 }`。只翻转其中一项时，索引顺序无法直接满足两个排序键。若查所有分级的最新电影，这棵树先按分级分段，也无法直接给出全局年份顺序。[复合索引的前缀](https://www.mongodb.com/docs/v8.0/core/indexes/index-types/index-compound/) · [排序方向](https://www.mongodb.com/docs/v8.0/core/indexes/index-types/index-compound/sort-order/)

在执行计划里找 `IXSCAN`（扫描索引）、`COLLSCAN`（扫描集合）、`FETCH`（取原文档）及 `SORT`（额外排序）。把 `totalKeysExamined`、`totalDocsExamined` 与 `nReturned` 对照，可区分“扫描了多少”和“实际返回多少”。四条样本适合核对顺序，实际选用的计划取决于数据量、分布和投影。每多一个索引，插入、删除与相关字段更新也多一份维护成本。[索引课件](C4-NoSQL-Document-Database-MongoDB/21.html)

### 手机参数为什么需要 `$elemMatch`

课件的关系模型用一张手机表加一张 EAV（实体–属性–值）表保存可变规格。要找“待机超过 100 小时且为 OLED 屏”的手机，两项规格位于不同行，需要按手机 ID 求交集。用文档建模，可以把一部手机的规格放入 `params` 数组，并将待机时长保存为数值。下面增加一台测试机，专门检验筛选会不会把刷新率当作待机时长。[手机 EAV 案例，PPT 第 68–73 页](15-nosql%26mongodb.pptx)

```javascript
c4.mobiles.insertMany([
  { _id: "xs", name: "iPhone Xs Max", params: [
    { name: "Standby time", value: 200 }, { name: "Screen", value: "OLED" }
  ] },
  { _id: "s10", name: "S10", params: [
    { name: "Standby time", value: 300 }, { name: "Screen", value: "Curve" }
  ] },
  { _id: "test", name: "测试机", params: [
    { name: "Standby time", value: 60 }, { name: "Refresh rate", value: 120 },
    { name: "Screen", value: "OLED" }
  ] }
])
c4.mobiles.createIndex({ "params.name": 1, "params.value": 1 })
c4.mobiles.find({
  params: { $all: [
    { $elemMatch: { name: "Standby time", value: { $gt: 100 } } },
    { $elemMatch: { name: "Screen", value: "OLED" } }
  ] }
}, { _id: 0, name: 1 })
```

结果只有 **iPhone Xs Max**。每个 `$elemMatch` 要求名称和值来自**同一个数组元素**，外层 `$all` 要求两项规格都存在。若只写 `{ "params.name": "Standby time", "params.value": { $gt: 100 } }`，测试机也会匹配，前一个条件命中待机项，后一个条件命中刷新率 120。对普通数组，`{ genres: { $all: ["剧情", "科幻"] } }` 允许任意顺序和额外题材，直接写数组相等则要求元素及顺序相同。[数组查询课件](C4-NoSQL-Document-Database-MongoDB/27.html) · [`$all` 语义](https://www.mongodb.com/docs/v8.0/reference/operator/query/all/)

索引的两条路径都取自同一个 `params` 数组，MongoDB 会为它维护**多键索引（multikey index）**。在公共数组路径上用 `$elemMatch` 绑定一组条件，优化器才有机会同时收紧该组名称和值的索引扫描范围。[多键索引边界](https://www.mongodb.com/docs/v8.0/core/indexes/index-types/index-multikey/multikey-index-bounds/)

## 5. 地理空间索引与距离单位

| 想找什么 | 存储与索引 | 距离怎么解释 |
| --- | --- | --- |
| 平面图上的附近点 | 传统坐标对 `[x, y]`，建 `2d` 索引，使用 `$near` | 按平面坐标单位计算。在每格代表一米的场地图上，半径 10 表示 10 米。 |
| 地球表面附近的门店 | GeoJSON `Point`，坐标为 **[经度, 纬度]**，建 `2dsphere` 索引 | 使用 `$near` 或 `$nearSphere` 加 `$geometry` 时，`$maxDistance` 用米。旧式坐标对配合 `$nearSphere` 时，距离用弧度。 |

例如，以 `[121.430, 31.030]` 为中心找两公里内的门店。查询按距离由近到远返回，下面两条数据中只会命中“A 店”。[地理空间查询](https://www.mongodb.com/docs/v8.0/geospatial-queries/) · [球面查询的两种坐标格式](https://www.mongodb.com/docs/v8.0/reference/operator/query/nearsphere/)

```javascript
c4.stores.insertMany([
  { _id: "A 店", loc: { type: "Point", coordinates: [121.431, 31.030] } },
  { _id: "B 店", loc: { type: "Point", coordinates: [121.460, 31.030] } }
])
c4.stores.createIndex({ loc: "2dsphere" })
c4.stores.find({
  loc: { $near: {
    $geometry: { type: "Point", coordinates: [121.430, 31.030] },
    $maxDistance: 2000
  } }
}, { _id: 1 })
```

课程的 `se3353_15_geospatialindex` 用 `int[] properties` 保存坐标。派生方法 `findByPropertiesNear(Point, Distance)` 收到带 `Metrics.KILOMETERS` 的距离时，Spring Data 会按球面查询换算单位。另一个手写的 `@Query` 将 `double distance` 直接绑定到 `$maxDistance`，读这个数必须结合实际坐标格式。运行该项目需要事先准备坐标文档，并在 `properties` 字段上建立匹配的空间索引。[仓库查询接口](se3353_15_geospatialindex/src/main/java/org/reins/se3353/se3353_15_geospatialindex/repository/PersonRepository.java) · [调用参数](se3353_15_geospatialindex/src/main/java/org/reins/se3353/se3353_15_geospatialindex/Se335315GeospatialindexApplication.java) · [Spring Data 空间查询](https://docs.spring.io/spring-data/mongodb/reference/mongodb/repositories/query-methods.html)

## 6. Spring Data 与三国应用的跨库读取

**单库示例。** `se3353_15_mongodbsample` 用 Spring Data 的 `@Id` 把 `Person.id` 映射为 `_id`。`PersonRepository` 继承 `MongoRepository<Person, String>`，获得 `save`、`findById` 等方法，还能根据方法名生成查询。例如 `findByFirstName("Bei")` 按 `firstName` 等值查找，返回示例人物 Bei Liu。启动类会先调用 `deleteAll()`，再写入三个人物，运行演示时应把连接指向专用练习库。[PersonRepository](se3353_15_mongodbsample/src/main/java/org/reins/se3353_15_mongodbsample/repository/PersonRepository.java) · [启动类和样本数据](se3353_15_mongodbsample/src/main/java/org/reins/se3353_15_mongodbsample/Se335315MongodbsampleApplication.java)

**双库示例。** `se3353_15_mysql_mongodb` 把人物及其参加的事件放在 MySQL，把头像放在 MongoDB 的 `samples.personicon` 集合。以人物 2 为例，两端用同一个整数关联，MySQL 的 `persons.id = 2` 对应头像文档的 `_id: 2`。MongoDB 中的 `iconBase64` 是可以直接用作图片地址的 data URL。[人物实体](se3353_15_mysql_mongodb/src/main/java/org/reins/se3353/se3353_15_mysqlmongodb/entity/Person.java) · [头像文档映射](se3353_15_mysql_mongodb/src/main/java/org/reins/se3353/se3353_15_mysqlmongodb/entity/PersonIcon.java) · [头像样本](se3353_15_mysql_mongodb/src/main/resources/samples.personicon.json)

1. 浏览器请求 `GET /findPerson/2`，`PersonController` 调用 `PersonServiceImpl.findPersonById(2)`，服务再调用 `PersonDaoImpl.findOne(2)`。
2. DAO 通过 JPA 的 `personRepository.getOne(id)` 取得人物实体引用，通过 MongoDB 的 `personIconRepository.findById(id)` 查头像。DAO 调用 `person.setIcon(...)` 在内存中组装结果。人物的 `getPersonIcon()` 标为 JPA `@Transient`，因此 JPA 持久化时跳过该属性。
3. 控制器返回人物，JSON 通过 `personIcon.iconBase64` 把头像交给前端。若头像缺失，DAO 设置 `null`。此时示例页面直接读取子字段会报错，前端可以先判空再展示缺省头像。[控制器](se3353_15_mysql_mongodb/src/main/java/org/reins/se3353/se3353_15_mysqlmongodb/controller/PersonController.java) · [DAO 的组装逻辑](se3353_15_mysql_mongodb/src/main/java/org/reins/se3353/se3353_15_mysqlmongodb/daoimpl/PersonDaoImpl.java) · [前端取值](se3353_15_mysql_mongodb/src/main/webapp/index.html)

**思考题 2 · 扣银两和发装备怎样保持一致？** 课件把双库读取扩展成了双库写入。若先在 MySQL 扣款，写 MongoDB 前进程崩溃，就会出现“已扣款、未发装备”。两阶段提交（2PC）要求两端都能加入同一协调协议，先持久化准备结果，再按协调者的决定提交或回滚。给示例方法加一个普通的 Spring `@Transactional`，其本地事务管理器只覆盖自己管理的资源。[课后问题](C4-NoSQL-Document-Database-MongoDB/40.html) · [Spring Data 事务的作用域](https://docs.spring.io/spring-data/mongodb/reference/mongodb/client-session-transactions.html)

若业务要求扣款成功时就已取得装备，可把**余额和装备所有权**放进同一个 MySQL 事务，MongoDB 保存可重建的展示文档。若允许短暂的“待发放”状态，可在扣款事务中同时写入购买记录和待发送事件（事务发件箱）。后台用购买号作为发放记录的唯一键写入 MongoDB，成功后标记已发放。即使在写入后、确认前崩溃，重试同一购买号也只发一份装备。持续失败的订单可对账并按业务规则补偿。[事务发件箱模式](https://microservices.io/patterns/data/transactional-outbox.html)

## 7. 复制集怎样接管故障

**复制集（replica set）让多个 `mongod` 维护同一份数据。** 常见的三个数据节点中，一个 Primary 接收写入并记录 oplog，两个 Secondary 异步复制并应用这些操作。主节点失联后，可选举的从节点需要取得多数投票才能接任。三个有投票权的数据节点剩两个互通时仍可选主，选举期间写入会短暂停顿。可选的 Arbiter 只投票，不保存数据副本。[课件第 34 页](C4-NoSQL-Document-Database-MongoDB/34.html) · [复制集成员](https://www.mongodb.com/docs/v8.0/core/replica-set-members/) · [选举](https://www.mongodb.com/docs/v8.0/core/replica-set-elections/)

客户端用 **write concern** 指定写到什么程度才确认。以上述三个投票数据节点为例，`w: "majority"` 要求多数节点确认，`w: 1` 的写入若只到达原主节点，在故障切换后可能回滚。**Read preference** 决定向哪类节点读，**read concern** 决定读取的数据需要满足哪种可见性保证。从异步复制的 Secondary 读可能暂时看不到刚写入的数据。[写确认级别](https://www.mongodb.com/docs/v8.0/reference/write-concern/)

## 8. 分片怎样分摊容量和写入

当磁盘容量、活跃数据所需的内存或写入吞吐超过单个复制集能承担的范围，可以用**分片（sharding）**把一个集合分布到多个 shard。在 MongoDB 8.0 分片集群中，每个 shard 都部署为复制集，保存集合的一部分，并为这部分提供冗余。单纯在一个复制集中增加 Secondary，普通写入仍然汇集到同一个 Primary。[分片动机](C4-NoSQL-Document-Database-MongoDB/35.html) · [集群组件](https://www.mongodb.com/docs/v8.0/core/sharded-cluster-components/)

```mermaid
flowchart LR
    app["应用 / 驱动"] --> router["mongos 查询路由"]
    router -->|读取并缓存范围映射| config["Config Server 复制集"]
    router -->|路由到目标分片| shardA["Shard A 复制集"]
    router -->|路由到目标分片| shardB["Shard B 复制集"]
```

普通复制集的驱动连接 `mongod` 成员并发现主节点。分片集群中，应用连接 `mongos`。它根据配置服务器记录的“分片键范围 → shard”映射路由请求，并汇总结果。含有完整分片键的等值查询通常可定位一个 shard，缺少可用于路由的条件时则要广播并合并结果（scatter-gather）。各 shard 上的普通索引仍决定请求到达后要扫描多少文档。[集群组件](https://www.mongodb.com/docs/v8.0/core/sharded-cluster-components/) · [mongos 查询路由](https://www.mongodb.com/docs/v8.0/core/sharded-cluster-query-router/)

| 分片策略 | 数据怎样分布 | 查询和写入的代价 |
| --- | --- | --- |
| 范围分片（ranged） | 按原始键值的连续区间分布。每个 chunk 对应一个左闭右开的范围。 | 时间区间查询能缩小目标范围。按递增时间写入时，最新记录集中到持有末端范围的 shard。 |
| 哈希分片（hashed） | 对键值求哈希，再按哈希值范围分布。 | 高基数、递增的不同键值可以打散写入。完整键等值查询仍可定位，原始键的连续范围可能涉及多个 shard。同一个热门键的哈希值始终相同。 |

**思考题 1 · 写热点和 jumbo chunk 是怎样形成的？** 以时间戳做范围分片键时，新写入总去当前持有最大键值区间的 shard。即使把历史区间搬走，下一批写入仍集中在最新区间。另一种问题来自**大量文档具有完全相同的分片键值**，区间内缺少可用的切分点，过大的不可分范围可能被标为 jumbo，常规迁移会受限。选键时要一起看不同取值有多少、单个热门值出现多频繁、键是否单调，以及常见查询是否带键。例如按用户查订单可评估 `userId`，还要检查大客户是否占去过多写入。[分片键选型](https://www.mongodb.com/docs/v8.0/core/sharding-choose-a-shard-key/) · [热点与 jumbo 排查](https://www.mongodb.com/docs/v8.0/core/sharding-troubleshooting-shard-keys/)

**分裂**改变范围边界，**迁移**把一个范围的数据移到另一个 shard 并更新归属。课件第 39 页用 64 MB 后对半切分举例。MongoDB 8.0 的默认范围大小为 **128 MB**，自 6.0.3 起旧的自动分裂机制已停用。8.0 的 Balancer 运行在配置服务器复制集的主节点上，按各 shard 上该集合的数据量差异安排迁移。若需改换分片键，MongoDB 5.0 起支持 `reshardCollection`。[课件第 39 页](C4-NoSQL-Document-Database-MongoDB/39.html) · [默认范围大小](https://www.mongodb.com/docs/v8.0/tutorial/modify-chunk-size-in-sharded-cluster/) · [自动分裂的版本说明](https://www.mongodb.com/docs/v8.0/reference/method/sh.disableautosplit/) · [Balancer 工作方式](https://www.mongodb.com/docs/v8.0/core/sharding-balancer-administration/)
