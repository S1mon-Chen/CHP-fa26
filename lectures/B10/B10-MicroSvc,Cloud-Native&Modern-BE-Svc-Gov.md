# B10 微服务、服务发现与故障排查

读者登录书店后点击购书，两次请求都先进网关。第一次要找认证服务，第二次要找图书服务。如果登录要等两秒，先查网关选了哪个实例，再看这两秒花在网关、认证服务还是数据库。

## 1. 课件与示例

本讲有 40 页 HTML 讲义和 66 页 PPT。下表给出各主题的起始页和示例代码。[课程大纲](B10-MicroSvc,Cloud-Native%26Modern-BE-Svc-Gov/2.html) · [配套 PPT](10-microservices.pptx)

| 主题 | HTML 页码 | PPT 页码与本地示例 |
| --- | --- | --- |
| 单体演进、DDD、数据所有权、故障风险 | [3–10](B10-MicroSvc,Cloud-Native%26Modern-BE-Svc-Gov/3.html) | 3–15，在线商店如何拆分 |
| 服务注册、实例发现、负载均衡 | [11–18](B10-MicroSvc,Cloud-Native%26Modern-BE-Svc-Gov/11.html) | 16–26，[Eureka 最小示例](se3353_10_microservice/) |
| 路由、路径改写、JWT 与熔断 | [19–25](B10-MicroSvc,Cloud-Native%26Modern-BE-Svc-Gov/19.html) | 27–36，[独立网关](se3353_10_gateway/) 与[路径改写示例](se3353_10_routingandfiltering/) |
| Serverless、FaaS、函数组合 | [26–30](B10-MicroSvc,Cloud-Native%26Modern-BE-Svc-Gov/26.html) | 37–42，[Spring Cloud Function 示例](se3353_10_functionsample/) |
| Service Mesh、Dapr 与可观测性 | [31–37](B10-MicroSvc,Cloud-Native%26Modern-BE-Svc-Gov/31.html) | 9–13 有故障、监控、跟踪和日志示意，Istio 与 Dapr 见 HTML |
| 书店综合案例、全讲回顾与思考题 | [38–40](B10-MicroSvc,Cloud-Native%26Modern-BE-Svc-Gov/38.html) | 43–63，[书店的四个模块](se3353_10_bookservice/) |

示例使用 Java 20。采用 Spring Cloud 的模块使用 `2022.0.4` 版本列车，Spring Boot 多为 `3.1.3`，书店认证模块为 `3.1.4`。几个示例会分别占用 `8080`，请按正在读的示例核对端口。

## 2. 从业务边界到数据所有权

单体书店可以用一次本地事务同时改订单和库存。拆成两个服务后，库存忙时可以单独扩容，订单服务也可以独立发布。代价会在失败时出现。订单已经保存，扣库存却超时了，调用方就得确认库存到底有没有扣，并决定怎么收尾。

### 怎样划定边界

DDD 把一套业务术语和规则适用的范围称为**限界上下文**。认证服务眼中的“用户”有凭证和角色，订单服务眼中的“买家”有收货地址。两者可共用用户 ID，但修改登录密码不应影响历史订单上的收货信息。

- **战略设计**划清业务归属。谁能确认订单，谁能预留库存，谁只需要订阅“订单已确认”？经常因同一条规则而同步发布的服务，值得重新检查边界。
- **战术设计**决定服务内部谁能修改哪些数据。订单有稳定的 ID，是实体。收货地址可按字段取值比较，是值对象。让订单这个聚合根统一检查状态，就能拒绝给已确认的订单再加一项商品。

### 拆进程之后为什么还要划分数据

| 演进阶段 | 得到的能力 | 随之而来的约束 |
| --- | --- | --- |
| 单体应用、共享数据 | 模块间调用廉价，跨表事务直接 | 一次发布或一次内存故障可能波及整个应用 |
| 服务独立、仍共享表 | 可以分别部署前台与管理服务，迁移成本较低 | 改列名会影响其他服务的 SQL，慢查询与大事务仍会争抢数据库资源 |
| 各服务管理自己的数据 | 表结构可独立演进，服务通过 API 或事件交换数据 | 跨服务查询需要组合或读模型，跨服务业务要定义一致性和补偿策略 |

“一服务一库”首先管写入权。订单服务拥有订单表，其他服务通过 API 或事件读取订单信息。独立 schema 和数据库权限就能先划清边界，需要隔离硬件资源时再拆实例。

订单完成后发积分，可以在同一事务里写订单和待发的 `OrderCreated` 事件。发布器重发时，积分服务用事件 ID 去重，把“已处理”记录和加积分放在同一事务里。这样即使积分服务暂停，恢复后仍能补发这笔积分一次。[B5 事件投递与去重](../B5/B5-EDA%26MoM.md) · [B7 跨服务事务](../B7/B7-Distributed-Transactions.md)

## 3. 服务发现与负载均衡

网关只配置 `lb://BOOK-SERVICE`。图书服务从注册到收到请求，要走三步。

1. 图书实例向 Eureka 登记自己的服务名和地址，之后定期续约。进程突然退出时，旧地址可能暂时留在目录里。
2. 网关拉取注册表并定期刷新本地副本。因此新实例已经启动，网关仍可能暂时看不到它。注册中心短时失联时，网关还能尝试缓存中的地址。
3. 收到购书请求时，网关的负载均衡器从列表里选一个实例，直接访问它。注册中心只在查地址时参与。[Spring Cloud Netflix](https://docs.spring.io/spring-cloud-netflix/docs/4.0.3/reference/html/)

谁选实例，就在哪里做负载均衡。客户端模式由调用方选择，例如书店网关调用图书服务。服务端模式由稳定的代理入口选择，调用方只连接代理。课件从 Ribbon 讲到 Spring Cloud LoadBalancer，还用 `@LoadBalanced` 让 `RestTemplate` 可以按服务名发请求。

### 最小 Eureka 示例

| 位置 | 源码中的设置 | 可观察的行为 |
| --- | --- | --- |
| `eureka-service` | `@EnableEurekaServer`，监听 `8761`。单机模式设置 `register-with-eureka=false` 和 `fetch-registry=false` | `localhost:8761` 提供注册中心控制台 |
| `eureka-client` | 客户端 starter 加上 `spring.application.name=a-bootiful-client` | 客户端按服务名注册，Web 端口默认 `8080` |
| `ServiceInstanceRestController` | `DiscoveryClient.getInstances(applicationName)` | `GET /service-instances/a-bootiful-client` 返回发现的实例列表，可检查 `host`、`port`、`uri` |

这个接口只查询列表。要观察负载均衡的选择结果，还需要跟踪随后发出的业务请求。综合书店使用另一套 Eureka 配置，注册中心监听 `8040`。[单机注册中心配置](se3353_10_microservice/eureka-service/src/main/resources/application.properties) · [实例查询控制器](se3353_10_microservice/eureka-client/src/main/java/org/reins/se3353/eurekaclient/ServiceInstanceRestController.java)

### 注册中心与 Kubernetes 服务发现

网络分区时，两个注册节点可能彼此失联，却都能收到本地请求。若两边都接受更新，客户端可能查到不同的实例列表。若一次写入必须获得多数派确认，少数派一侧就无法完成这次更新。分析 CAP 时要说清正在讨论注册、查地址，还是用已缓存的地址发请求。

| 机制 | 分区、扩缩容时需要理解的行为 |
| --- | --- |
| Eureka | 一个 Region 可包含多个 Zone，服务端可跨区对等复制，客户端可配置同区优先。续约量异常下降时，自我保护会抑制批量过期剔除，以保留旧地址换取部分可用性。 |
| Nacos | 可同时提供服务发现与配置管理。临时实例随客户端生命周期变化，使用 Distro 协议同步。持久实例通过要求强一致性的路径写入，分区时两类实例的行为有所不同。[实例生命周期](https://nacos.io/docs/latest/manual/user/naming/instance-lifecycle/) |
| Consul | 服务目录的写入依赖 Raft 多数派。查询可选择读取模式，`consistent` 要确认领导权，`stale` 允许服务器返回较旧的本地视图。[Consul 读取一致性](https://developer.hashicorp.com/consul/api-docs/features/consistency) |
| Kubernetes Service / DNS | 普通 ClusterIP Service 的 DNS 名解析到稳定的服务虚拟 IP，数据面再转发到就绪端点。Headless Service 可直接返回后端 Pod 地址。[Kubernetes 服务 DNS](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/) |

部署到 Kubernetes 时，进程启动、能接请求和需要重启是三件事。启动探针给慢启动的服务留时间，通过后才开始检查就绪和存活。就绪探针（readiness）持续失败，普通 Service 会停止把新流量发给这个 Pod，容器仍在运行。存活探针（liveness）连续失败达到阈值，kubelet 才会重启相应容器。[Kubernetes 探针](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/)

注册中心回答“实例在哪里”。配置中心（如 Spring Cloud Config、Nacos）分发“实例怎么运行”。加一个副本要更新注册表，改下游超时则要更新配置。

## 4. 网关如何匹配、改写和转发请求

一条 Spring Cloud Gateway 路由由三个部分构成。**Predicate** 根据 Path、Host 或请求头等条件选中路由，**Filter** 在转发前后处理请求或响应，**URI** 指定目的地。固定的 `http://` 地址适合观察路径改写，`lb://` 地址则交给负载均衡器解析。

| 本地示例 | 匹配条件 | 处理过程与结果 |
| --- | --- | --- |
| 路径改写 | `/books/**` | `GET localhost:8080/books/available` 经 `rewritePath("/books", "")` 后到达 `localhost:8090/available`，控制器返回 `Spring in Action`。同一路由下的 `/books/checked-out` 返回 `Spring Boot in Action`。 |
| 独立网关的请求头路由 | `/get` | 加入请求头 `Hello: World` 后转发至配置的 `httpbin` 目标。下游因此可以看到网关写入的头。 |
| 独立网关的熔断路由 | Host 匹配 `*.circuitbreaker.com` | 为这条路由绑定名为 `mycmd` 的断路器，降级目的地是网关本地的 `forward:/fallback`。 |

路径改写示例中的图书控制器直接声明 `/available`。外部的复数前缀 `/books` 由网关处理。综合书店另用单数前缀 `/book`，目标由 Eureka 发现。[改写规则](se3353_10_routingandfiltering/gateway/src/main/java/org/reins/se3353/gateway/GatewayApplication.java) · [图书端点](se3353_10_routingandfiltering/book/src/main/java/org/reins/se3353/book/BookApplication.java) · [独立网关路由](se3353_10_gateway/src/main/java/org/reins/se3353/se3353_10_gateway/Se335310GatewayApplication.java)

书店通过 `RouteLocatorBuilder` 构造 `RouteLocator` Bean。其中的购书路由把匹配条件、路径重写、JWT 过滤器与逻辑目的地写在一起。

```java
.route(r -> r.path("/book/**")
        .filters(f -> f.rewritePath("/book", "").filter(jwtCheckFilter))
        .uri("lb://BOOK-SERVICE"))
```

课件用 Zuul 1.x 的 Servlet 阻塞式请求处理，对照本例基于 WebFlux、Reactor 和 Netty 的网关。响应式网关可在等待下游 I/O 时让事件循环处理其他连接。若在过滤器里执行阻塞调用，同一事件循环上的其他请求也会等待。

## 5. 下游变慢时，怎样保护调用方

推荐服务变慢时，如果每个请求都一直等它，结算也可能拿不到线程或连接。修掉慢查询能降低故障发生概率，给推荐单设并发上限能缩小影响范围。这就是课件里“风险 = 发生概率 × 影响程度”的具体含义。

| 手段 | 具体控制什么 | 书店中的例子 |
| --- | --- | --- |
| 超时（Timeout） | 一次调用最多等待多久 | 把推荐服务的等待时间限制在页面剩余延迟预算内 |
| 重试（Retry） | 哪些失败值得再试、最多试几次 | 查询遇到瞬时断连可限次退避重试，扣款重试需有幂等保障 |
| 舱壁隔离（Bulkhead） | 某项依赖最多占用多少并发资源 | 推荐服务使用单独的信号量或线程池，为结算保留容量 |
| 限流（Rate Limiting） | 单位时间允许多少请求进入 | 大促时在入口按调用方限制请求速率 |
| 熔断（Circuit Breaker） | 近期失败或慢调用达到什么程度就暂停访问 | 当推荐服务持续失败，后续请求快速失败，给下游恢复时间 |
| 降级（Fallback） | 本次调用失败后给用户什么结果 | 推荐区域可返回缓存或暂时隐藏。支付结果未知时应显示待确认 |

本地网关通过 Spring Cloud CircuitBreaker 接入 Resilience4j，课件也介绍了较早的 Hystrix。假设断路器至少观察 20 次调用，失败率阈值为 50%。窗口里刚好有 20 次、其中 10 次失败，就从 `CLOSED` 转为 `OPEN`。也可以给慢调用比例单设阈值。[Resilience4j 状态机](https://resilience4j.readme.io/docs/circuitbreaker)

| 状态 | 对新调用的处理 | 转移条件 |
| --- | --- | --- |
| `CLOSED` | 放行并记录调用结果与耗时 | 窗口样本足够且统计值达到阈值，进入 `OPEN` |
| `OPEN` | 快速拒绝对该依赖的新调用 | 等待窗口结束后，可进入 `HALF_OPEN` |
| `HALF_OPEN` | 只放行有限数量的探测调用 | 探测结果达标回到 `CLOSED`，仍然超标则回到 `OPEN` |

独立网关测试让 WireMock 的 `/delay/3` 等 3 秒，再带 `Host: www.circuitbreaker.com` 发请求，断言正文是 `fallback`。一次超时就能走降级逻辑。要知道断路器是否已打开，得另外看窗口统计与状态。[网关测试](se3353_10_gateway/src/test/java/org/reins/se3353/se3353_10_gateway/Se335310GatewayApplicationTests.java)

**重试会叠加。** 假设网关访问订单服务最多尝试 3 次，订单服务每次访问库存也最多尝试 3 次，两者都含首次调用。一次点击最多会触发 9 次库存调用。把重试集中到合适的一层，限制总等待时间。涉及扣库存、扣款时，还要让重试能识别同一笔业务。

## 6. 书店综合案例中的两次请求

`se3353_10_bookservice` 有四个模块。Eureka 在 `8040` 保存实例目录，网关在 `8080` 接收客户端请求，`user-auth` 在 `11230` 访问 MySQL 的 `bookstore` 库，`book-service` 在 `11130` 提供图书端点。图的前三步是服务发现，后面是两次独立的 HTTP 请求。

```mermaid
sequenceDiagram
    participant C as 客户端
    participant G as 网关 8080
    participant R as Eureka 8040
    participant A as user-auth 11230
    participant B as book-service 11130
    A->>R: 注册并续约
    B->>R: 注册并续约
    G->>R: 注册自身并定期拉取实例列表
    C->>G: POST /user/Login
    G->>A: POST /Login
    A-->>G: 签发令牌对
    G-->>C: 返回 token 和 refreshToken
    C->>G: POST /book/buyBook，携带 token 和 bookName
    G->>G: 验签并设置 userName 请求头
    G->>B: /buyBook，传递 userName 和 bookName
    B-->>G: ResultDTO
    G-->>C: 返回图书服务的结果
```

1. **登录。** 客户端向 `POST /user/Login` 提交 `username` 和 `password` 表单字段，`Login` 的 L 是大写。网关去掉 `/user`，由 `lb://USER-AUTH` 选实例。成功响应的 `data.token` 有效期为 1 小时，`data.refreshToken` 为 10 天。[登录控制器](se3353_10_bookservice/auth/src/main/java/org/reins/se3353/auth/controller/UserinfoController.java) · [令牌签发](se3353_10_bookservice/auth/src/main/java/org/reins/se3353/auth/util/JWTUtils.java)
2. **带令牌访问图书服务。** 客户端向 `/book/buyBook` 提交 `bookName`，在 `token` 请求头里放访问令牌。网关移除 `/book`，用 HMAC256 验签，从 `user_name` 取出用户名，写入新的 `userName` 请求头，随后转发到 `lb://BOOK-SERVICE`。这一步在网关本地验签，省去了一次认证服务调用。[书店路由](se3353_10_bookservice/gateway/src/main/java/org/reins/se3353/gateway/GatewayApplication.java) · [JWT 过滤器](se3353_10_bookservice/gateway/src/main/java/org/reins/se3353/gateway/filters/JwtCheckFilter.java)
3. **读返回值。** `BookController` 把用户名和书名回显到 `ResultDTO.data`，业务成功码为 `20000`。这次实验只演示身份传递，库存和支付都没有发生。令牌校验失败时示例返回 HTTP `502`。常见 API 用 `401` 表示缺少有效凭证，用 `403` 表示权限不足。[图书控制器](se3353_10_bookservice/book/src/main/java/org/reins/se3353/book/Controller/BookController.java)

浏览器跨域发送自定义 `token` 头前会发 `OPTIONS` 预检。示例放行来源 `*`，列出 `GET` 和 `POST`，自定义头能否通过还取决于预检响应。通过 CORS 只说明浏览器允许这次跨域访问。JWT 验签用来确认身份，谁有权改书价还得由业务服务判断。[网关配置](se3353_10_bookservice/gateway/src/main/resources/application.yml)

第 38 页的书店架构图画了熔断。本地书店的 `/book/**` 路由只配置路径改写和 JWT 过滤，要看熔断如何触发降级，读第 5 节独立网关的 `mycmd` 与 `/fallback`。

## 7. Serverless、FaaS 与 Spring Cloud Function

编辑上传封面后，对象存储可以发出事件，触发一个函数生成缩略图并写回。平台负责准备实例、调度、伸缩，空闲时还可将实例数降到零。这是 Serverless 的一种执行方式，称为函数即服务（FaaS）。

| 特性 | 对函数设计的影响 |
| --- | --- |
| 事件驱动 | HTTP、定时器、对象上传或消息都可触发。若事件源会重投，需要让相同事件重复到达时产生相同的业务结果。 |
| 平台管理生命周期 | 热实例可复用初始化后的客户端或连接。实例可能随时被回收，订单状态、处理进度等持久数据应放在外部存储。 |
| 弹性与成本 | 空闲时能节省执行资源，突发调用可能遇到冷启动或并发配额。存储、网关和预置并发仍可能产生费用。 |

Spring Cloud Function 用 Java 函数 Bean 表达业务逻辑。`Supplier<T>` 产生值，`Function<T,R>` 转换值，`Consumer<T>` 消费值。Web、消息或云平台适配器负责把事件交给函数。

本地示例引入 `spring-cloud-function-web`。向 `POST /uppercase` 发送文本 `book`，函数会返回 `BOOK`。网关降级示例用 `Mono<T>` 返回至多一个值。这里的数值函数用 `Flux<T>` 处理多个值，`map` 对流中每个整数做同一次运算。下面用输入 `3` 看组合顺序。[函数定义](se3353_10_functionsample/src/main/java/org/reins/se3353/se3353_10_functionsample/Se335310FunctionsampleApplication.java) · [Web 适配依赖](se3353_10_functionsample/pom.xml)

| 函数 | 对流中一个元素执行的运算 | 输入 `3` 的结果 |
| --- | --- | --- |
| `name()` | 乘以 2 | `6` |
| `square()` | 平方 | `9` |
| `name().compose(square())` | 先平方，再乘以 2 | `18` |
| `name().andThen(square())` | 先乘以 2，再平方 | `36` |

## 8. Service Mesh、Istio 与 Dapr

Java、Go 和 Python 服务都要处理服务间的重试、证书和选址。按课件的 Sidecar 模式，每个 Pod 中的代理负责转发流量并执行这些策略，业务代码仍可使用 HTTP 或 gRPC。每多经过一个代理，就要考虑它的延迟、资源占用和配置。

| 层次 | 职责 | 书店中的例子 |
| --- | --- | --- |
| API Gateway | 处理进入系统的南北向流量，维护对外 API 契约、用户认证和配额 | 对读者保留 `/book/**`，在入口核验用户 JWT |
| Istio 控制面 `istiod` | 读取服务和路由策略，通过 xDS 向代理分发端点与配置，并管理工作负载证书 | 把“将 5% 流量发往图书服务新版本”翻译成代理配置 |
| Istio 数据面 Envoy | 在请求路径上执行选址、流量分配、超时和双向 TLS（mTLS），产生遥测数据 | 两个服务通信时验证对端工作负载身份，按路由权重选择版本 |
| Dapr 运行时 | 应用通过本地 HTTP/gRPC API 显式使用状态存储、发布订阅、服务调用等构建块 | 订单服务通过命名的 pub/sub 组件发布事件，组件配置指定消息中间件 |

若 `istiod` 暂时不可达，已有代理通常能继续按最近一次配置转发。新增端点的发现、策略变更和证书续期则依赖控制面恢复。Dapr 暴露的是应用可调用的分布式能力，例如 `/v1.0/state/{store}`。替换底层组件时，仍要核对业务是否依赖特定事务能力或消息顺序。[Istio 架构](https://istio.io/latest/docs/ops/deployment/architecture/) · [Dapr 构建块](https://docs.dapr.io/concepts/building-blocks-concept/)

## 9. 用指标、追踪和日志定位慢请求

读者反馈“登录慢，浏览正常”。首页的大量快请求会拉低全站平均耗时。先看登录接口 P99 在什么时候升高，再找那段时间的一条慢请求。

| 信号 | 用它回答什么 | 从哪里看 |
| --- | --- | --- |
| 指标（Metrics） | 哪个接口、哪个时间段有多少请求变慢？ | Micrometer 记录请求和延迟。Prometheus 从 `/actuator/prometheus` 抓取数据、评估告警规则，Grafana 展示查询，Alertmanager 分组通知。 |
| 追踪（Traces） | 这一次登录在哪个服务等得最久？ | OpenTelemetry 记录各次操作的 Span，同一请求共享 `traceId`。Collector 接收并导出数据，用 Jaeger 或 Zipkin 查看父子 Span 的时间线。 |
| 日志（Logs） | 哪个实例报错？当时执行了什么操作？ | 记录服务名、时间、`traceId` 和 `spanId`。Logstash（ELK）或 Fluentd（EFK）采集日志，写入 Elasticsearch 后可从 Kibana 检索。 |

### 用计数器算 QPS，用直方图估计 P99

以下 PromQL 假设 Prometheus 将认证服务标为 `job="auth"`，HTTP 指标带有 `uri="/Login"` 标签，并已启用经典延迟直方图。第一条取最近五分钟平均每秒请求数。第二条先把各副本相同上界 `le` 的桶合并，再估计 99% 的请求能在多少秒以内完成。[Prometheus 直方图说明](https://prometheus.io/docs/practices/histograms/)

```promql
sum(rate(http_server_requests_seconds_count{job="auth", uri="/Login"}[5m]))

histogram_quantile(
  0.99,
  sum by (le) (rate(http_server_requests_seconds_bucket{job="auth", uri="/Login"}[5m]))
)
```

请求计数能给出吞吐量，估计 P99 还需要延迟分布。把服务、路由模板、状态码作为指标维度，单次请求的 `traceId` 则留给追踪和日志，以控制时间序列数量。

### 从一条慢 Trace 回到日志

1. 在登录 P99 升高的时间窗选取一条慢 Trace。W3C `traceparent` 头携带版本、追踪 ID、父 Span ID 和标志位。下游用它延续同一条追踪，消息生产者和消费者也需要传播上下文。[W3C Trace Context](https://www.w3.org/TR/trace-context/)
2. 假设浏览器等了 800 ms，网关 Span 占 770 ms，其中认证服务占 730 ms，认证服务内一条 SQL 又占 610 ms。先查这条 SQL 和连接池等待。后三段时间相互包含，相加会把同一段等待算好几遍。并行调用则要看哪条分支拖慢了整体响应。
3. 用同一个 `traceId` 找到认证实例的日志，对齐时间戳再查慢 SQL。Reactor 切换线程时也要传播上下文。登录和购书各是一次客户端请求，通常有各自的 Trace。

## 10. 课后三道思考题

### 网络分区时，Eureka 与采用一致性协议的注册中心怎样取舍？

三个注册节点分成“两台互通、一台孤立”。Eureka 客户端仍可从可达节点或本地缓存取得地址，代价是可能把请求发给已经下线的实例。Consul 的 Raft 写入和 ZooKeeper 的 ZAB 更新则需要多数派确认。两台互通的一侧能推进更新，孤立节点不能独自提交新注册。

已有用户能否继续下单，还得看网关有没有可用的缓存地址，以及目标实例是否可达。选型时要比较两种损失：有时会拨到旧地址，或者分区期间部分新实例无法登记。

### 有 API Gateway，为什么还需要 Service Mesh？

读者登录涉及用户身份、公网路径和跨域策略，由入口网关集中处理。订单服务调用库存服务时，流量通常直接在集群内流动，网格代理可在这一跳执行工作负载 mTLS、灰度路由与超时策略。一次下单可以同时经过两层。若网关和网格都配置了重试，要协调重试次数和总时限，以免一次用户请求放大为多次下游调用。

### 怎样降低 Java FaaS 的冷启动延迟？

实例缩到零后收到首个请求，或突发流量用完热实例时，都可能需要冷启动。先分别测冷、热实例。如果耗时主要在类加载或 Spring 初始化，可裁剪依赖，或评估 AOT 和 GraalVM Native Image。

平台支持快照时，可复用初始化结果，恢复后重建失效连接、更新需要唯一的状态。首个请求的时限很紧时，预置并发或保留最小实例数可以用常驻费用换启动时间。对比方案时看冷、热调用各自的 P95/P99、冷启动比例和总成本。[课后原题](B10-MicroSvc,Cloud-Native%26Modern-BE-Svc-Gov/40.html) · [AWS Lambda SnapStart](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html)
