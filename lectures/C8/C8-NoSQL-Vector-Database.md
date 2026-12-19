# C8 NoSQL 向量数据库（NoSQL Vector Database）

在[配套 Java 程序](se3353_17_pineconesample/src/main/java/DeveloperQuickstart.java)里，查询向量 `[0.1, 3.0]` 和 `vec3` 完全相同，返回的两条记录却应当是 **`vec2` 和 `vec4`**。查询还带了一个条件，用户只想看**动作片**，而 `vec3` 是剧情片。向量检索要先说清楚**哪些记录有资格入选**，再定义**怎样比较相似程度**，最后才谈**怎样少算一些距离**。[讲义大纲](C8-NoSQL-Vector-Database/1.html) · [学习目标](C8-NoSQL-Vector-Database/2.html) · [原始 PPT，第 34–51 页](../C7/17-log%20structured%20db%26vector%20db.pptx)

[手算 Top-K](#2-手算-pinecone-示例的-top-k) · [召回率](#3-用精确检索衡量-ann) · [IVF 与 PQ](#4-ivf-和-pq-怎样减少计算与存储) · [HNSW](#5-hnsw-怎样沿图找近邻) · [过滤](#6-过滤条件怎样影响召回) · [存储与一致性](#7-写入后何时能搜到新数据) · [混合检索](#8-从混合召回到-rag) · [Java 实验](#9-用-spring-boot-和-milvus-做实验) · [课后题](#10-课后思考与实验自检)

## 1. 一条向量记录能回答什么问题

**嵌入**（Embedding）是编码模型把文本、图片等对象映射成的向量 $x=f(\text{对象})\in\mathbb{R}^D$。模型在训练时学会把某些相关的对象放到相近的位置。例如，用户搜“汽车推荐”，一篇只提到“奔驰”和“轿车”的文章也可能排在前面。能否找出它，取决于模型学到了什么关系。[从关键词到语义空间](C8-NoSQL-Vector-Database/3.html)

| 用户的问题 | 需要的数据 | 数据库做什么 |
| --- | --- | --- |
| `vec3` 是哪部电影？ | 唯一 ID | 按键取回记录，查不到就返回空 |
| 哪些片子是动作片？ | 元数据 `genre` | 按标量谓词判断每条记录是否符合条件 |
| 哪些影片的情节最像这段描述？ | 描述的向量与影片向量 | 按相似度排序，取前 $K$ 条 |
| 找两部情节相似、我有权播放的动作片 | 身份、片库、类型、向量 | 在允许播放的动作片集合中取 Top-2 |

**向量数据库**存储向量及其关联信息，并支持按相似度检索。一条记录通常带有 **ID、向量值和元数据**。原文、电影详情或商品库存可以另存，用 ID 取回。向量索引负责找近邻，标量索引帮助筛选记录。数据库还要处理写入、更新、删除、持久化与并发查询。Faiss 等算法库可以承担其中的距离计算和索引工作。[原始 PPT，第 36–45 页](../C7/17-log%20structured%20db%26vector%20db.pptx) · [算法库与数据库](C8-NoSQL-Vector-Database/8.html)

```mermaid
flowchart LR
    d["电影简介"] --> e["文档编码器"]
    e --> v["影片向量与 ID"]
    v --> i["向量索引"]
    q["用户描述"] --> f["查询编码器"]
    f --> s["在合格记录中找近邻"]
    i --> s
    g["片库、权限与类型"] --> s
    s --> r["按 ID 取详情并核对可播放状态"]
```

查询和文档要用**相互匹配的编码器、预处理和度量**。两个模型都输出 1536 维，只能说明数组长度相同。换模型时，可按模型版本另建索引，重新编码旧内容，用同一批问题比较新旧结果后切换查询流量。若把不相容的向量混在一起，索引即使找到了数学上最近的点，结果也可能毫不相关。

## 2. 手算 Pinecone 示例的 Top-K

### 距离越小越近，相似度越大越近

设 $q$ 为查询向量，$x$ 为候选向量。下表以原始数学定义为准，读接口的 `score` 还要核对它返回哪一种量。[三种度量](C8-NoSQL-Vector-Database/4.html) · [Faiss 的距离与内积约定](https://github.com/facebookresearch/faiss/wiki/MetricType-and-distances)

| 度量 | 计算式 | 排序与含义 |
| --- | --- | --- |
| 欧氏距离（L2） | $d(q,x)=\sqrt{\sum_i(q_i-x_i)^2}$ | 升序，坐标重合时为 0。按平方距离排，顺序相同 |
| 内积（IP，点积） | $q^\top x=\sum_i q_i x_i$ | 降序，同时受方向和模长影响，分数可能超过 1 |
| 余弦相似度（Cosine） | $\cos(q,x)=q^\top x/(\lVert q\rVert_2\lVert x\rVert_2)$ | 降序，取值在 $[-1,1]$。正比例缩放不改分数，零向量无定义 |

把非零向量除以各自的 L2 范数，记为 $\hat q,\hat x$。展开平方距离可得

$$
\lVert\hat q-\hat x\rVert_2^2
= \lVert\hat q\rVert_2^2+\lVert\hat x\rVert_2^2-2\hat q^\top\hat x
= 2-2\hat q^\top\hat x
= 2-2\cos(q,x).
$$

所以在单位球面上，最小 L2、最大内积、最大余弦得到**相同的精确排名**。例如余弦至少 0.9，对应平方 L2 至多 0.2，L2 至多约 0.447。三者的阈值要换算。若推荐模型训练时有意让模长参与内积打分，归一化会改变排序。

### 原始 PPT 的八维例子

在 [PPT 第 47–49 页](../C7/17-log%20structured%20db%26vector%20db.pptx)中，`quickstart` 的维度是 8，度量为 `euclidean`。A 到 E 的各维分别全是 0.1、0.2、0.3、0.4、0.5。查询的八个分量都是 0.3。

- **平方 L2** 为 `8 × (0.3 − x)²`。C 得 0，B 和 D 各得 0.08，A 和 E 各得 0.32。Top-3 是 C、B、D。课件里 D 略排在 B 前面，是浮点误差造成的微小差距。B 的欧氏距离约为 0.283。
- **余弦**全是 1，因为五个非零向量方向相同。**内积**为 `8 × 0.3 × x`，E 得 1.2，反而排第一。这个例子也说明，余弦为 1 只能推出同向。

### 仓库里的二维例子

[工程配置](se3353_17_pineconesample/pom.xml)使用 Java 20 和 `io.pinecone:pinecone-client:3.0.0`。[DeveloperQuickstart.java](se3353_17_pineconesample/src/main/java/DeveloperQuickstart.java#L19-L42) 连接一个**已经存在**的 `quickstart`，往 `ns1` 命名空间写入四条记录。它没有创建索引，也没有指定度量。要复现这组数，需要二维索引，不能沿用 PPT 的八维配置。

取 $q=(0.1,3.0)$。例如 `vec2` 的平方距离是 $(2-0.1)^2+(1-3)^2=7.61$，点积是 $0.1\times2+3\times1=3.2$。余弦再除以两者模长的乘积 $\sqrt{9.01}\sqrt{5}$。

| ID | 向量 | `genre` | 平方 L2 ↓ | 内积 ↑ | 余弦 ↑ | 符合过滤条件 |
| --- | --- | --- | ---: | ---: | ---: | --- |
| `vec1` | `[1.0, 1.5]` | drama | 3.06 | 4.6 | 0.8501 | 否 |
| `vec2` | `[2.0, 1.0]` | action | 7.61 | 3.2 | 0.4768 | 是 |
| `vec3` | `[0.1, 3.0]` | drama | 0 | 9.01 | 1.0000 | 否 |
| `vec4` | `[1.0, -2.5]` | action | 31.06 | −7.4 | −0.9156 | 是 |

[查询调用](se3353_17_pineconesample/src/main/java/DeveloperQuickstart.java#L52-L64)里的 `filter` 等价于 `{"genre":{"$eq":"action"}}`。三个 `null` 依次留空稀疏向量的下标、权重和用来发起查询的记录 ID。两个布尔值表示省略向量值、返回元数据。[Pinecone Java 3.0.0 的方法签名](https://github.com/pinecone-io/pinecone-java-client/blob/v3.0.0/src/main/java/io/pinecone/clients/Index.java)

```java
index.query(2, queryVector, null, null, null, "ns1", filter, false, true);
```

假设 `ns1` 中只有这四条记录且都已可见。三种度量在这组数据上的顺序恰好相同。不限类型时，前两名是 `vec3`、`vec1`。限制为动作片时，前两名是 **`vec2`、`vec4`**。即使 `vec4` 的余弦小于 0，它仍是第二名。**Top-K 只规定数量上限**，若业务要求“足够相似”，还需另定最低分并允许结果少于 $K$ 条。

### 不连云服务也能复算

把下面代码保存为 `ExactTopK.java`，在 JDK 20 下执行 `java ExactTopK.java`。程序按平方 L2 给四部电影排好序，再比较 `filter` 和 `limit` 的执行顺序。

```java
import java.util.*;
import java.util.function.Predicate;

class ExactTopK {
    record Film(String id, double x, double y, String genre) {
        double distance2() {
            double dx = x - 0.1, dy = y - 3.0;
            return dx * dx + dy * dy;
        }
    }

    public static void main(String[] args) {
        var films = List.of(new Film("vec1", 1.0,  1.5, "drama"),
                            new Film("vec2", 2.0,  1.0, "action"),
                            new Film("vec3", 0.1,  3.0, "drama"),
                            new Film("vec4", 1.0, -2.5, "action"));
        Predicate<Film> action = f -> f.genre().equals("action");
        var byDistance = Comparator.comparingDouble(Film::distance2).thenComparing(Film::id);
        var ranked = films.stream().sorted(byDistance).toList();
        System.out.println(ranked.stream().limit(2).map(Film::id).toList());
        System.out.println(ranked.stream().filter(action).limit(2).map(Film::id).toList());
        System.out.println(ranked.stream().limit(2).filter(action).map(Film::id).toList());
    }
}
```

三行输出依次为 `[vec3, vec1]`、`[vec2, vec4]`、`[]`。第二行在完整排名中保留动作片再截取，等价于先筛出动作片再对它们排序。第三行先丢掉了排名靠后的两部动作片，后续过滤无法找回它们。

## 3. 用精确检索衡量 ANN

### 先算一遍全库扫描的成本

**精确 K 近邻**（Exact KNN）要求找出满足条件的真实前 $K$ 名。最直接的实现 **Flat** 逐个计算距离。对 $N$ 个 $D$ 维向量，距离计算量是 $O(ND)$。实际只需维护当前最好的 $K$ 项，无须像上面的演示程序那样给全部结果排序。[维度灾难与 Flat](C8-NoSQL-Vector-Database/5.html)

| 估算项 | 代入讲义的参数 |
| --- | ---: |
| 一条 1536 维 FP32 向量 | `1536 × 4 = 6144 B = 6 KiB` |
| 1000 万条原始向量 | `10,000,000 × 6144 B = 61.44 GB` |
| 一次查询独自从内存读一遍，持续带宽 100 GB/s | `61.44 / 100 = 0.6144 s`，约 614 ms |
| 若先用标量索引缩到 5000 条 | 只需比较 `5000 × 1536` 个分量，向量数据约 30.72 MB |

这里按十进制 GB、MB 计，未计入 ID、图边和元数据。614 ms 是给定带宽、单次独立扫描、没有缓存或批间复用时的理论读取时间下限。把多个查询合成矩阵运算，同一批数据可以服务多个请求。

**维度灾难**还会削弱剪枝能力。以半径为 1 的实心球为例，半径从 0.99 到 1 的外壳所占的体积比例为 $1-0.99^D$，当 $D=1536$ 时约为 99.99998%。在许多高维分布中，点间距离的相对差异也会缩小。KD-Tree 搜索时，以查询点为球心、当前最近距离为半径的球可能与很多分区相交，访问完一边还得回头检查另一边。真实嵌入的内在维数和分布会影响退化程度。

### 怎样知道少算距离漏掉了谁

**近似最近邻**（Approximate Nearest Neighbor，ANN）允许漏掉真近邻，换取更少的计算或更低的存储成本。对同一批数据、同一度量和同一过滤条件，用 Flat 算精确集合 $G_K$，待测索引给出集合 $A_K$。每个查询的索引召回率为

$$
\mathrm{Recall@}K=\frac{|A_K\cap G_K|}{|G_K|}.
$$

库里有至少 $K$ 条合格记录时，分母就是 $K$。不足时这里取实际可返回条数，真值为空的查询单独检查是否正确返回空。并列时可约定按 ID 打破平局。对各个有效查询分别计算，再取平均。[ANN 与召回率](C8-NoSQL-Vector-Database/6.html)

讲义还用 $\varepsilon$-ANN 描述距离误差。对单个最近邻，若真实最近距离为 $d^*$，返回点的距离只要不超过 $(1+\varepsilon)d^*$ 就满足这个条件。即使满足距离界，返回的 ID 仍可能与精确结果不同。评测 HNSW 等索引时通常直接测 Recall@K、每秒查询数（QPS）和 P99 延迟，即 99% 的查询能在多长时间内完成。

沿用动作片查询，$G_2=\{\text{vec2},\text{vec4}\}$。只找到 `vec2` 时 Recall@2 为 50%，先取未过滤的前两名再筛选则为 0%。前一种情况可能是 ANN 没搜到，后一种情况**即使全库排序完全精确也会发生**。若两部动作片都返回了，索引召回率是 100%，用户仍可能觉得第二部电影很不相关。衡量推荐或问答质量还要用人工标注、点击反馈或证据命中率。

| 怎样减少工作量 | 代表方法 | 可能从哪里漏掉近邻 |
| --- | --- | --- |
| 切分空间 | KD-Tree、Annoy 的随机投影树 | 限制回溯时，邻近区域可能未访问 |
| 按碰撞概率分桶 | 局部敏感哈希（LSH） | 真近邻未与查询碰到同一桶，多张哈希表可增加相遇机会 |
| 只查邻近聚类或压缩坐标 | IVF、PQ、SQ | 没探测目标桶，或量化误差改变了桶内排名 |
| 沿近邻边走 | HNSW、DiskANN | 搜索提前结束，没走到目标附近 |

[索引分类](C8-NoSQL-Vector-Database/7.html)中，随机投影有两种常见用法。直接用随机矩阵把 $D$ 维降到较低维，是为了用较少坐标近似保留几何关系。随机超平面 LSH 只记录点在超平面的哪一侧，用多个符号位组成桶号。前者得到可继续算距离的向量，后者主要用来找候选。[原始 PPT，第 39–42 页](../C7/17-log%20structured%20db%26vector%20db.pptx)

## 4. IVF 和 PQ 怎样减少计算与存储

### IVF 决定查哪些桶

**倒排文件索引**（Inverted File，IVF）把“词项 → 文档列表”换成“质心编号 → 向量列表”。以 L2 为例，用 K-Means 训练 `nlist` 个质心，每条记录分给最近的质心。查询先选距离最近的 `nprobe` 个质心，再扫描对应的列表。[IVF-Flat 与 IVF-PQ](C8-NoSQL-Vector-Database/9.html) · [Faiss 的倒排列表](https://github.com/facebookresearch/faiss/wiki/Faiss-indexes)

假设一维空间里有两个质心 0 和 10，分界点为 5。桶内最靠近分界点的记录分别是 4.0 和 5.1。查询落在 4.9，离质心 0 更近。

- `nprobe=1` 时只查左桶，得到 4.0，距离是 0.9。
- `nprobe=2` 时也查右桶，找到真正最近的 5.1，距离只有 0.2。

若 1000 万条记录均匀落在 4096 个桶，探测 32 个桶，平均比较 `10,000,000 × 32 / 4096 = 78,125` 条，约占全库 0.78%。还要付出选择质心的代价，热门大桶也会拉高尾延迟。**IVF-Flat** 在桶内保留原向量，查遍所有桶且没有其他扫描限制时可以恢复精确结果。**IVF-PQ** 即使查遍所有桶，仍可能因压缩而排错。

### PQ 决定每条候选要读多少字节

**乘积量化**（Product Quantization，PQ）把向量分成 $m$ 个子向量，每段独立训练一张码本。写入时，每段只存最近的码字编号。用 $m$ 表示分段数，避免和下一节的图连接参数 $M$ 混淆。[PQ、ADC 与 SQ8](C8-NoSQL-Vector-Database/10.html)

以 1536 维、$m=96$、每段 256 个码字为例。每段有 16 维，一个编号用 8 bit。每条向量只存 **96 B**，相对原来的 6144 B 缩小 64 倍。码本由多条记录共享，另外还有 ID、桶、索引结构和可能为精排保留的原向量。

**非对称距离计算**（Asymmetric Distance Computation，ADC）保留查询精度，只压缩库里的向量。设第 $j$ 段码本的第 $t$ 个码字为 $c_{j,t}$，记录的编号为 $a_j$。查询先建距离表，再按记录编号查表求和。

$$
T[j,t]=\lVert q_j-c_{j,t}\rVert_2^2,\qquad
\widetilde d^2(q,x)=\sum_{j=1}^{m}T[j,a_j].
$$

把 `vec1 = [1, 1.5]` 的两维各当一段。若码本把它近似为 `[1, 1]`，查询 `[0.1, 3]` 查出的两项是 0.81 和 4，估计平方距离为 4.81，原值为 3.06。换回原向量重算可以纠正这个误差，前提是 `vec1` 仍留在候选集中。

在 96 段的例子里，一张 FP32 距离表占 `96 × 256 × 4 = 98,304 B = 96 KiB`。建表仍要计算距离，扫描每条编码时只需查 96 项再求和。在常见的 IVF-PQ 实现中，先减去所属桶的质心 $u$，再对**残差** $x-u$ 编码。此时查询也要用 $q-u$ 和该桶的残差码字比较。[Faiss 的残差编码](https://faiss.ai/cpp_api/struct/structfaiss_1_1IndexIVFPQ.html)

### 不同压缩方法放弃了哪些信息

| 表示方式 | 每条 1536 维向量所占字节 | 代价 |
| --- | ---: | --- |
| FP32 | 6144 B | 保留原始浮点值，内存带宽压力大 |
| SQ8 标量量化 | 1536 B | 每维映射到 8 bit 的离散值，需处理量程与舍入误差 |
| 1-bit 二值量化 | 192 B | 在简单符号编码下只保留正负，用 XOR 和置位计数求汉明距离，丢掉幅度 |
| PQ，96 段各 8 bit | 96 B | 用码字代替一组坐标，需要训练码本，距离有重建误差 |

**SCaNN** 面向最大内积检索时，会对不同方向的量化误差赋予不同权重，优先减少会影响高分候选内积的误差。**Matryoshka 表征学习**（MRL）则在训练时让多个长度的前缀都能用于检索。支持这种用法的模型，可先用短前缀找候选，再按完整向量重排。随意截断普通模型的输出没有同样的保证。[SCaNN 讲义](C8-NoSQL-Vector-Database/14.html) · [各向异性量化论文](https://arxiv.org/abs/1908.10396) · [二值化与 MRL](C8-NoSQL-Vector-Database/15.html) · [MRL 论文](https://arxiv.org/abs/2205.13147)

## 5. HNSW 怎样沿图找近邻

**分层可导航小世界图**（Hierarchical Navigable Small World，HNSW）借用了 [C7 跳表](../C7/C7-NoSQL-LSM-Tree-Storage-Engine.md#2-一次写入何时可以返回)的分层思想。跳表按键有序，HNSW 的每一层则是一张近邻图。底层包含所有点，节点能升到更高层的概率逐层衰减。上层点少，适合大跨度移动，底层点密，适合局部搜索。[HNSW 讲义](C8-NoSQL-Vector-Database/11.html) · [HNSW 原论文](https://arxiv.org/abs/1603.09320)

### 建图与查询

1. **插入一个点。** 随机确定最高层，从当前入口逐层向下找近邻。在新点所属的各层扩大候选范围，选出邻居并建立连接，必要时裁剪超出容量的邻接表。
2. **选边要兼顾方向。** 若最近的几个候选都挤在同一小簇，连满它们很难走出这个簇。一种启发式做法是先选近点 $a$，若候选 $b$ 离 $a$ 比离新点还近，就优先把连边名额留给别的方向。
3. **上层贪心移动。** 从入口出发，若邻居中有更靠近查询的点，就移过去。当前层走不动了，从当前位置下降一层。
4. **底层保留备选。** 维护待扩展的候选队列、已访问集合及当前最好的一批点。优先扩展较近的候选。最优集合已满且待扩展队首比集合中最差的点还远时，典型搜索会停止。再从保留结果中取前 $K$ 名。

例如沿图走到 A，距查询 0.4，唯一未访问的邻居 B 距离是 0.5，B 后面还有距离 0.1 的 C。只肯走向更近节点的算法会停在 A。底层若保留并扩展 B，就有机会找到 C。搜索能否发现它，取决于连边和搜索宽度。

| 参数 | 何时生效 | 增大时的主要影响 |
| --- | --- | --- |
| `M` | 建图 | 允许更多邻接关系，通常占用更多内存，每扩展一个点可能计算更多距离 |
| `efConstruction` | 建图 | 为新点选邻居时考察更多候选，建图更慢，图质量可能提高 |
| `efSearch`，Milvus 查询参数 `ef` | 查询 | 底层保留更多候选，通常提高召回，也增加查询工作量。通常设为至少 $K$ |

`efSearch` 控制候选集合的宽度，**不能直接当成访问的节点总数**。固定一张图，先逐步增大 `efSearch` 并记录召回与延迟。如果加大到延迟超标仍达不到召回目标，再考虑调 `M`、`efConstruction` 并重建图。[超参数调优](C8-NoSQL-Vector-Database/12.html) · [hnswlib 参数说明](https://github.com/nmslib/hnswlib/blob/master/ALGO_PARAMS.md)

### 图和向量放在哪里

| 资源限制 | 思路 | 应测量的代价 |
| --- | --- | --- |
| 内存放不下完整图 | [DiskANN](C8-NoSQL-Vector-Database/13.html) 用 Vamana 图和剪枝保留不同跨度的边。在内存中用 PQ 码估计距离，从 SSD 批量读取候选的邻接表和高精度向量 | 每次查询读多少页、缓存命中率、SSD 排队时间和 P99。[DiskANN 论文](https://papers.nips.cc/paper/2019/hash/09853c7fb1d3f8ee67a61b6bf4a7f8e6-Abstract.html) |
| 有大量可并行查询 | [cuVS 与 CAGRA](C8-NoSQL-Vector-Database/16.html) 用较规整的固定出度图，让多线程协同扩展邻居并计算距离 | GPU 显存、主机传输和等待凑批的时间。[CAGRA 论文](https://arxiv.org/abs/2308.15136) |
| 单机容量或带宽受限 | [低精度表示与 CXL](C8-NoSQL-Vector-Database/32.html) 分别从每维位数、内存扩展与分层入手 | 单看向量，FP8、FP4 所占空间分别为 FP32 的 1/4、1/8。还要检查硬件支持、量化损失和跨层访问延迟 |

## 6. 过滤条件怎样影响召回

设 $F$ 为合格记录集合。目标是 $\operatorname{TopK}(F)$。第 2 节的反例证明，先取全库前 $K$ 名再与 $F$ 求交，可能一条都不剩。数据库可以用不同的执行方式来逼近这个目标。[元数据过滤](C8-NoSQL-Vector-Database/21.html)

| 执行方式 | 怎么做 | 适用条件或风险 |
| --- | --- | --- |
| 前过滤（Pre-filtering） | 先用标量索引找出合格 ID，再在其中计算距离 | 合格数据很少时直接精确扫描很划算。若只沿合格节点之间的边走，原图可能被切断 |
| 后过滤（Post-filtering） | 先取全库前 $L$ 条，再应用条件，最后取 $K$ 条 | 条件宽松时简单。即使 $L>K$，也可能凑不齐 $K$ 条 |
| 图遍历中结合过滤 | 预先生成位图等结构，分别判断某点能否继续导航、能否进入结果集 | 可借不合格的点访问邻居，仍需控制访问量，并确保结果全部合格 |
| 迭代过滤 | 迭代取出向量候选，逐个检查标量表达式，够数或耗尽时停止 | 可减少对复杂谓词的求值次数，合格比例太低时要检查很多候选 |

**允许经过一个节点，与允许把它返回给用户，是两件事。** 在上一节的 A → B → C 中，若 B 是剧情片，A、C 都是动作片，只要底层允许经过 B，仍有机会找到 C。B 不得进入返回列表。不同产品和索引实现会采用不同策略。Milvus 文档区分标准过滤与迭代过滤，向同一请求传入向量和过滤表达式，并不能证明底层采用了某一种遍历算法。[Milvus 过滤执行方式](https://milvus.io/docs/filtered-search.md)

### 多租户怎样缩小搜索范围

- **Pinecone Namespace。** 可按租户划分命名空间。第 2 节写入和查询都指定 `ns1`，换一个命名空间就换了搜索范围。应用根据已验证的用户身份决定目标命名空间。[Pinecone 多租户示例](https://docs.pinecone.io/guides/data/implement-multitenancy)
- **Milvus Partition Key。** 用 `tenant_id` 做分区键，按键值散列到有限个分区，查询带上该字段可以跳过无关分区。不同租户有可能落到同一分区，仍须检查租户谓词。[分区键的路由方式](https://milvus.io/docs/use-partition-key.md)
- **权限和资源配额。** 服务端把租户、可见状态和访问范围加入所有检索分支，按角色控制集合操作权限，按租户限制并发。若业务要求独立管理数据与资源，可再考虑独立集合或实例。[租户隔离与 RBAC](C8-NoSQL-Vector-Database/22.html)

### 相似度和业务条件放在同一条查询里

[补充阅读第 11–12 页](The_Database_Dynasty_Strikes_Back.pdf#page=11)举了电商搜索的例子。向量可以衡量商品描述与需求有多接近，但商品能否在用户所在地区出售、价格是否超过会员预算，都要按业务规则判断。用 PostgreSQL 的 pgvector 扩展，可以把这个问题写成下面的参数化 SQL。`$1` 是查询向量，`$2` 是地区，`$3` 是价格上限。

```sql
SELECT id, name, price, 1 - (embedding <=> $1::vector) AS similarity
FROM products
WHERE region = $2 AND price <= $3 AND in_stock
ORDER BY embedding <=> $1::vector
LIMIT 10;
```

`<=>` 返回余弦距离，按升序取最近的商品，展示相似度时用 1 减去距离。SQL 表达了目标结果，执行计划决定如何寻找候选。使用近似索引时仍要检查过滤后能否返回足量结果，并与精确扫描对照。[pgvector 距离算子与过滤](https://github.com/pgvector/pgvector#filtering)

## 7. 写入后何时能搜到新数据

### Milvus 怎样同时查新旧数据

沿用[讲义的 Milvus 2.x 架构](C8-NoSQL-Vector-Database/18.html)，参考 [Milvus 2.4 架构说明](https://milvus.io/docs/v2.4.x/architecture_overview.md)。一个 Collection 定义字段和向量维度，数据按段（Segment）管理，每段可独立建索引。下图描述这一版的职责划分，其他版本的组件可能合并或调整。

```mermaid
flowchart TD
    p["Proxy 接收请求"] -->|写入| w["日志流，如 Kafka 或 Pulsar"]
    w --> dn["DataNode 持久化数据"]
    w --> g["QueryNode 接收增量段"]
    dn --> o["对象存储，如 S3 或 MinIO"]
    o --> ix["IndexNode 按段建索引"]
    ix -->|写回索引| o
    o --> h["QueryNode 加载历史段与索引"]
    p -->|查询| q["搜索可见的数据段"]
    g --> q
    h --> q
    q --> r["合并各段候选，取全局 Top-K"]
```

协调层负责管理元数据、时间戳和任务调度。可以把讲义中的 RootCoord、DataCoord、IndexCoord、QueryCoord 分别理解为管理全局元数据与时间、数据段、建索引任务、查询副本与加载任务的角色。耗时的落盘、建图和查询由工作节点执行。

1. **接收增量。** 写入进入日志流，查询节点消费新记录形成可增长的段（Growing）。一旦该写入对本次读可见，查询就能检索它，哪怕历史段的索引尚未建好。
2. **封存与建索引。** 段封存（Sealed）后停止追加。数据节点将数据持久化到对象存储。讲义区分插入数据、主键统计信息和删除记录，分别称为 Insert、Stats 和 Delta Binlog。索引节点读取段数据建索引，查询节点加载后接管该段。[段的生命周期](C8-NoSQL-Vector-Database/19.html) · [Milvus 2.4 数据处理](https://milvus.io/docs/v2.4.x/data_processing.md)
3. **合并查询。** 按查询的读时间排除已删除或不可见的版本，合并增量段与历史段的候选。在记录互不重复、过滤已生效、排序规则相同且各段都精确检索时，每段只需交出局部 Top-K。一个点若在自己的段里都排不到前 $K$，全局至少已有 $K$ 个点排在它前面。若局部 ANN 漏掉了它，全局归并也无法补回。
4. **更新与回收。** 在不可变段上，修改可通过标记旧记录删除、追加新记录实现。后台 Compaction 合并小段，清理可回收的删除记录，按需重建索引并切换到新段。和 [C7 的墓碑](../C7/C7-NoSQL-LSM-Tree-Storage-Engine.md#4-归并何时可以丢掉旧版本)一样，查不到旧记录和收回磁盘空间可以发生在不同时间。[更新与压实](C8-NoSQL-Vector-Database/23.html)

### 为什么写成功了，查询还看不到

如果一部电影刚从 `drama` 改为 `action`，旧读视图可能仍将它过滤掉。即使改用 Flat，也要等到读取的版本足够新。Milvus 的一致性级别规定查询要等到什么进度。[一致性与高可用](C8-NoSQL-Vector-Database/24.html) · [Milvus 2.4 的四种一致性](https://milvus.io/docs/v2.4.x/consistency.md)

| 级别 | 读者的要求 |
| --- | --- |
| Strong | 要看到查询前已完成的写入，可能等待消费进度追上来 |
| Session | 同一客户端后续读能看到自己的写入 |
| Bounded Staleness | 允许在限定时间窗口内读到较旧数据 |
| Eventually | 允许暂时滞后，更新最终可见 |

**高可用**还要考虑副本、故障检测和重新加载所需的时间。查询副本可以分摊请求、帮助故障接管。误删会传播到副本，恢复历史数据仍需备份或可重放的数据源。

### Pinecone 的写入与查询

讲义以 [Pinecone Serverless](C8-NoSQL-Vector-Database/20.html) 为托管服务的例子。创建索引等操作由控制面处理，读写记录由数据面处理。写入先记日志、进入内存表，之后生成对象存储上的不可变文件（Slab）。查询路由器合并内存中的近期变更与执行器从缓存或对象存储中查到的结果。[Pinecone 架构](https://docs.pinecone.io/guides/get-started/architecture)

回看[示例的第 39–64 行](se3353_17_pineconesample/src/main/java/DeveloperQuickstart.java#L39-L64)。`upsert` 按命名空间和 ID 写入或替换记录，`describeIndexStats` 用于看索引统计，`query` 按向量搜近邻。`Thread.sleep(10000)` 只是等 10 秒。Pinecone 采用最终一致性，统计条数也无法证明一次同 ID 覆盖已可见。验证时可在限定时间内按 ID 检查目标版本，再测试带过滤条件的查询。[数据新鲜度检查](https://docs.pinecone.io/guides/data/check-data-freshness)

> 配套源码把密钥写在了客户端构造语句中。自行连接时应从环境变量 `PINECONE_API_KEY` 读取自己的凭据，并使用独立的练习索引。第 2 节的本地计算无需凭据。

### 哪些场景值得单独部署向量库

| 现有负载和约束 | 可先验证的方案 | 需要实测或核对的事项 |
| --- | --- | --- |
| 离线相似项计算，应用已管理数据与文件 | Faiss | 索引持久化、增量更新与服务可用性由谁负责 |
| 商品、权限、价格已在 PostgreSQL，频繁用 SQL 关联 | pgvector | 过滤后的执行计划、索引占用及更新对事务的影响 |
| 已有全文搜索，关键词和语义都重要 | Elasticsearch kNN | 分词、倒排查询与向量候选怎样合并 |
| 自建，常按结构化属性筛选 | Qdrant | Payload 索引开销、不同过滤比例下的召回与延迟 |
| 希望使用托管服务，减少集群运维 | Pinecone | 数据区域、命名空间划分、请求与存储费用 |
| 希望独立扩展读写和建索引资源 | Milvus | 消息积压、段加载、索引构建和运维成本 |

先拿真实数据测召回、P99、并发、更新频率和总成本。相同的向量条数，维度差一倍或租户过滤后保留的比例不同，适合的方案也可能改变。[专用库与扩展](C8-NoSQL-Vector-Database/17.html) · [讲义选型表](C8-NoSQL-Vector-Database/38.html)

## 8. 从混合召回到 RAG

假设用户问“**XYZ-8899 换电池后怎么重新配对？**”手册把这一步称为“更换电源后恢复无线连接”。语义检索容易找到这段改写，也可能混入相邻型号的说明。词法检索能抓住型号，却未必知道“重新配对”和“恢复无线连接”有关。[稠密与稀疏检索](C8-NoSQL-Vector-Database/25.html)

| 路径 | 索引和打分方式 | 在这个问题中负责什么 |
| --- | --- | --- |
| 稠密向量（Dense） | 双塔模型分别编码问题和文档，用向量索引比较相似度 | 找到表达不同、含义相近的操作说明 |
| 稀疏检索（Sparse） | BM25 利用词频、逆文档频率与长度归一化打分。SPLADE 则学习稀疏词项权重并可扩展相关词 | 保留型号、错误码等字面线索，需检查分词是否拆坏 `XYZ-8899` |
| 标量过滤 | 对已知的结构化字段做等值、范围或集合判断 | 若用户明确限定型号，且资料有可靠的型号字段，就把它设为硬条件 |

[混合检索](C8-NoSQL-Vector-Database/26.html)可以并行发起两路请求，两路都执行租户和权限过滤。对结果按同一层级的 ID 求并集，记录各路名次，再融合、精排。并行阶段的等待时间主要取决于较慢的一路，端到端还要加上排队、融合、精排与生成耗时。[SPLADE 论文](https://arxiv.org/abs/2107.05720)

### 怎样把两个排行榜合成一个

余弦相似度 0.9 和 BM25 得分 12 没有共同的单位。若直接各乘 0.5 再相加，BM25 只要增加 1 分，就能抵消余弦从 0 到 1 的全部增益。有代表性的标注集时，可以校准两路分数并验证权重。只有排行榜时，可以用**倒数排名融合**（Reciprocal Rank Fusion，RRF）。[讲义的融合算法](C8-NoSQL-Vector-Database/27.html) · [RRF 定义](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/reciprocal-rank-fusion)

$$
\operatorname{RRF}(d)=\sum_{i:\,d\in L_i}\frac{1}{k+r_i(d)}.
$$

$L_i$ 是第 $i$ 路召回列表，$r_i(d)$ 从 1 开始。文档在某路缺席时，该路贡献为 0。用讲义的 $k=60$，从两个列表中抽出三份资料做比较。

| 资料 | Dense 名次 | BM25 名次 | RRF 得分 |
| --- | ---: | ---: | ---: |
| A，通用配对说明 | 1 | 未命中 | $1/61\approx 0.01639$ |
| B，XYZ-8899 恢复无线连接 | 2 | 5 | $1/62+1/65\approx 0.03151$ |
| C，XYZ-8899 规格表 | 未命中 | 1 | $1/61\approx 0.01639$ |

B 在这三份资料里排第一。A 和 C 并列，可用稳定的 ID 顺序打破平局。去重时要把 B 的两次贡献加到同一个 ID 上，若只保留先返回的一路，就丢掉了交叉命中的信息。RRF 也舍弃了原分数的差距，最终效果仍应在实际问题上检验。

### 哪些片段值得送给大模型

**检索增强生成**（Retrieval-Augmented Generation，RAG）先找出能支撑答案的原文，再把问题和证据交给生成模型。对于上面的手册问题，检索单位决定了模型最后能看到哪些信息。

1. **入库时切块。** 可按标题、段落、句子递归切分，或检测相邻句子的语义变化。若采用 512 token 的固定窗口、相邻重叠 64 token，步长就是 448。重叠能保留跨边界的句子，也会增加重复命中。每块记录 `chunk_id`、`parent_id`、来源页码、版本和权限。[切块与父子文档](C8-NoSQL-Vector-Database/29.html)
2. **召回后精排。** 双塔（Bi-Encoder）可预计算文档向量。交叉编码器（Cross-Encoder，如 BGE-Reranker）把问题和候选原文放在一起打分，适合处理少量候选。ColBERT 保留词元向量，对每个查询词元找文档中最大的相似度，再求和，即 $\sum_i\max_j q_i^\top d_j$。它能复用文档编码，代价是保存更多向量。[精排模型](C8-NoSQL-Vector-Database/28.html) · [ColBERT 论文](https://arxiv.org/abs/2004.12832)
3. **补齐证据。** 用短段落定位“恢复无线连接”，再按 `parent_id` 取出同版本、同权限的上级小节，把前置条件、操作步骤和例外一起读出。合并重叠证据，保留页码。若只找到别的型号，应说明缺少对应依据。精排无法凭空补回两路都遗漏的说明书。

**多模态检索**可用 CLIP 的图像编码器处理手册插图，用配套文本编码器处理“配对按钮在哪里”，在训练对齐的共同空间中找图片。[图文检索](C8-NoSQL-Vector-Database/30.html) · [CLIP 论文](https://arxiv.org/abs/2103.00020)

**智能体的长期记忆**也可以按相似度检索。情景记忆保留“上次换电池后重新配对”的交互记录，语义记忆保存“用户的设备型号是 XYZ-8899”等提炼事实。检索要区分用户、来源和时间，用户更换设备后应更新或撤销旧事实。[情景与语义记忆](C8-NoSQL-Vector-Database/31.html)

## 9. 用 Spring Boot 和 Milvus 做实验

C8 目录里的工程演示 Pinecone。讲义第 33–37 页另给了一套 **Spring Boot + Milvus** 实验方案。下表沿用讲义的 `MilvusServiceClient` 和 `SearchParam` 接口。讲义写的 `2.3.x` 表示版本系列，在 Maven 中应填写与服务端兼容的具体版本。

| 环节 | 实验中要做的事 | 怎样验证 |
| --- | --- | --- |
| [客户端](C8-NoSQL-Vector-Database/33.html) | 引入 `io.milvus:milvus-sdk-java`，把客户端注册成单例 Bean，复用 gRPC 通道。用 `@PreDestroy` 或 Bean 的 `destroyMethod` 关闭 | 并发请求不逐次建连，退出时停止接收请求并关闭客户端 |
| [集合与索引](C8-NoSQL-Vector-Database/34.html) | 建 `enterprise_kb`，定义 Int64 主键 `id`、1536 维 FloatVector 字段 `vector`、`tenant_id` 和 `status`。启用动态字段容纳附加属性 | 批量写入，异步建 COSINE 的 HNSW 索引，先试 `M=32`、`efConstruction=200`。检查建索引任务和集合加载状态，再接收搜索请求 |
| [检索接口](C8-NoSQL-Vector-Database/35.html) | `POST /api/vector/search` 校验维度、数值和身份。服务端生成如 `tenant_id == 1001 AND status == 1` 的条件，通过 `withExpr` 传入 | 先测单路 `TopK=10`、`ef=64`。检查返回状态后，构造 `SearchResultsWrapper`，调用 `getIDScore(0)` 读取第一条查询向量的命中 ID 和分数 |
| 混合召回 | 用 `CompletableFuture` 并行发出 Dense 与 BM25 检索，为两路设置超时，按 `DocID` 融合后再取最终 Top-K | 验证单路超时、两路都为空、同一 ID 双路命中、跨租户同名文档、已下架资料等情况 |

`withSyncMode(false)` 只让客户端提交建索引任务后返回。若要比较 HNSW 与 Flat 的性能，先确认索引已建好、数据已加载，并把两次测试固定在同一份可见数据上。[Milvus Java v1 接口示例](https://milvus.io/api-reference/java/v2.4.x/v1/QuerySearch/search.md) · [索引与搜索参数](https://milvus.io/docs/v2.4.x/index.md)

### 单独验证融合逻辑

用第 8 节的 A、B、C 和另外三条只在 BM25 出现的记录，先排除网络和编码器的影响。下面按每路去重后的名次计分，`1.0` 保证使用浮点除法。保存为 `RrfDemo.java`，执行 `java RrfDemo.java`。

```java
import java.util.*;

class RrfDemo {
    static List<String> fuse(List<List<String>> lists, int k) {
        Map<String, Double> scores = new HashMap<>();
        for (var list : lists) {
            int rank = 1;
            for (String id : new LinkedHashSet<>(list)) {
                scores.merge(id, 1.0 / (k + rank), Double::sum);
                rank++;
            }
        }
        return scores.keySet().stream()
                .sorted(Comparator.<String>comparingDouble(scores::get).reversed()
                        .thenComparing(Comparator.naturalOrder()))
                .toList();
    }

    public static void main(String[] args) {
        var dense = List.of("A", "B");
        var sparse = List.of("C", "D", "E", "F", "B");
        System.out.println(fuse(List.of(dense, sparse), 60));
    }
}
```

预期输出 `[B, A, C, D, E, F]`。如果每路只取前两名，B 就丢掉了 BM25 的第 5 名贡献。**每路召回多少条**、**RRF 的平滑常数**、**最终返回多少条**应当分开设置。

### 怎样做压测与监控

固定数据快照、查询集、过滤条件、硬件与并发数。用 Flat 生成真值，再对 HNSW 试 `ef=16、32、64、128`，对 IVF 试不同 `nprobe`。按租户规模和过滤后保留比例分组，分别记录 Recall@10、QPS、P50、P99、错误率、每条向量的内存开销和建索引时间。区分冷启动与预热后数据，并测量持续写入时的变化。[讲义的压测方案](C8-NoSQL-Vector-Database/36.html) · [ANN-Benchmarks](https://ann-benchmarks.com/)

若两组配置的内存和 P99 都达标，且一组的召回率和 QPS 都更高，就可以淘汰另一组。其余配置画到 Recall–QPS 图上，再按业务最低召回和延迟上限选点。还要把数据库查询耗时和整个接口耗时分别计时，才能判断慢在编码、检索、精排还是 JVM 停顿。

[讲义的监控示例](C8-NoSQL-Vector-Database/37.html)中，`publishPercentiles(0.95, 0.99)` 计算单个应用实例的分位数。要跨实例估算 P99，可给 `Timer.builder("milvus.vector.search.latency")` 配置 `.publishPercentileHistogram()`，注册到 Prometheus 对应的计量注册表。对照 `/actuator/prometheus` 的实际指标名，若导出的是以秒为单位的经典直方图，可以这样写告警表达式。[Micrometer 分位数与直方图](https://docs.micrometer.io/micrometer/reference/concepts/histogram-quantiles.html) · [Prometheus 分位数函数](https://prometheus.io/docs/prometheus/latest/querying/functions/#histogram_quantile)

```promql
histogram_quantile(
  0.99,
  sum by (job, le) (rate(milvus_vector_search_latency_seconds_bucket[5m]))
) > 0.015
```

这里按 `job` 聚合，保留桶上界 `le`，用最近 5 分钟的数据估算 P99。配合告警规则的 `for: 2m`，表示估计值持续 2 分钟高于 15 ms 才触发。15 ms 是实验阈值。排查时可同时看查询节点负载、gRPC 排队、JVM 堆外内存与 GC 暂停。

## 10. 课后思考与实验自检

[全讲复盘](C8-NoSQL-Vector-Database/39.html) · [三道思考题与实验要求](C8-NoSQL-Vector-Database/40.html)

**① 1536 维 FP32 向量，HNSW 的 M 从 16 提高到 64，内存增加多少？**

按讲义的简化模型，原向量占 $4D$ 字节，底层为每个节点预留约 $2M$ 个邻居位置，每个邻居编号占 4 B，合计约 $4D+8M$ 字节。

| $M$ | 原向量 | 邻接表估算 | 每条合计 |
| ---: | ---: | ---: | ---: |
| 16 | 6144 B | 128 B | 6272 B |
| 64 | 6144 B | 512 B | 6656 B |

邻接表变为 4 倍，每条总量增加 **384 B，约 6.12%**，1000 万条多约 3.84 GB。实际还要计入上层图、标签、对齐与分配开销。扩展一个节点时可能读取更多分散的邻居向量，并发升高时工作集可能超出共享 L3 缓存，内存带宽和排队压力随之上升。P99 是否恶化要结合每次查询的距离计算次数、缓存未命中率和并发度验证。

**② 当租户只占 0.05% 时，为什么取 1000 条再过滤也可能为空？**

假设每个候选独立以 $p=0.0005$ 的概率合格，取 1000 条的合格数期望仅为 0.5，一条都没有的概率是 $(1-p)^{1000}\approx 60.65\%$。真实数据中租户与相似度可能相关，需用实际查询验证。可先缩小到租户所在的分区，合格集合很小时直接精确扫描。若在共享图上搜索，允许不合格节点参与导航可以保留通往合格节点的路径，最终输出仍要通过过滤。

**③ 平滑常数 60 怎样改变排名？**

直接相加时，BM25 分数范围可能远大于余弦。改用名次后，若 $k=0$，单路第一名的贡献是第二名的 2 倍。取 $k=60$ 后，比例变为 $62/61\approx1.0164$。这缩小了头部名次差距，使多路命中更有分量。增大 $k$ 也会弱化一个列表内部的名次区别，60 是讲义的实验起点。

### 对照实验评分

- **配置与依赖（20%）**。检查 `pom.xml`、客户端生命周期、集合字段和异步建索引流程。
- **源码与测试（50%）**。验证两路并发检索、租户过滤、按 ID 累加 RRF 分数、去重和并列排序。先用第 2 节和第 9 节的确定性结果做回归测试。
- **监控与压测报告（30%）**。附指标端点输出截图、P99 曲线和召回率对照，说明数据规模、过滤比例、硬件、并发数与最终参数的选择依据。
