# B1 应用架构、会话与 Spring Bean 作用域

读者在书店登录，把书放进购物车。下一次请求落到另一台服务器，购物车还在吗？如果购物车只存在第一台机器的内存里，第二台就找不到。把应用复制到多台机器之前，先弄清哪些数据只用一次，哪些要跟着用户走，哪些必须长期保存。

## 1. 课件与示例

| 想弄清的问题 | 从哪里看 |
| --- | --- |
| 网站变慢时，在哪一层增加资源？ | 架构图，第 3～12 页。[课程 PPT](01-architecture%20%26%20service%20component.pptx) |
| 两个会话各发两次请求，会建几个对象？ | 第 14～18 页讲会话和作用域，第 19～33 页比较不同组合。[按会话查用户的示例](se3353_1_statefulservice/) |
| 单例怎样拿到本次调用的对象？数据库需要多少连接？ | 第 34～35 页讲作用域代理，第 36 页讲连接池。[作用域代理示例](se3353_1_scope/) |

## 2. 网站流量增长时，哪一层先遇到瓶颈？

### 2.1 逻辑分层、部署方式与扩展方向

Controller 接收请求，Service 处理业务，DAO 读写数据。这是代码分层。三个模块可以打进同一个包，这个包也可以同时部署到三台机器。

| 概念 | 含义 | 例子 |
| --- | --- | --- |
| 单体应用 Monolith | 主要业务模块作为一个应用单元构建和部署 | 用户、图书、订单模块打成一个 Spring Boot 应用 |
| 单机部署 | 应用及相关资源集中在一台机器 | 应用、数据库和上传文件共用一台服务器 |
| 集群 Cluster | 多个实例共同承担一类工作 | 三个相同的应用副本接收负载均衡器分配的请求 |
| 微服务 Microservices | 按业务能力划分可独立部署的服务 | 用户服务、订单服务、库存服务分别部署 |
| 垂直扩展 Scale Up | 提升单个节点的资源 | 增加 CPU、内存或磁盘性能 |
| 水平扩展 Scale Out | 增加节点或实例数 | 增加应用副本或只读数据库副本 |

即使把数据库迁到另一台机器，用户、图书和订单模块仍可一起构建、一起发布。要判断是否拆成服务，看这些业务模块能否分别部署。

### 2.2 Java Web 架构的十个阶段

PPT 第 3～12 页每次改动一个部署环节。读每行时，先看原来的瓶颈，再看新组件带来的代价。

| 阶段 | 课件页 | 主要变化 | 解决的问题 | 新增问题 |
| --- | --- | --- | --- | --- |
| 1. 单机一体化 | 3 | 应用、文件、数据库同机 | 开发和部署起步简单 | 资源竞争、容量上限、单点故障 |
| 2. 应用与数据分离 | 4 | 文件和数据库独立部署 | 按 CPU、内存、磁盘需求分别配置 | 网络访问、跨机器故障处理 |
| 3. 引入缓存 | 5 | 本地缓存与远程分布式缓存 | 减少重复查询与数据库 I/O | 失效策略、数据陈旧、缓存与数据库一致性 |
| 4. 应用服务器集群 | 6 | 负载均衡器分发到多个应用副本 | 分摊请求，提高应用层容量 | Session、上传文件等本地状态如何共享 |
| 5. 数据库读写分离 | 7 | 写入主库，部分读取走副本 | 缓解主库读取压力 | 复制延迟、读到旧数据、读请求路由 |
| 6. CDN 与反向代理 | 8 | 缓存和分发可缓存内容 | 降低静态资源访问延迟与源站压力 | 缓存更新、回源策略、不同内容的缓存规则 |
| 7. 分布式数据存储 | 9 | 分布式文件与数据库，统一数据访问入口 | 突破单节点存储和吞吐限制 | 分片路由、复制、一致性、跨分片操作 |
| 8. 搜索引擎与 NoSQL | 10 | 按查询特点增加存储系统 | 全文检索及不同数据模型的访问需求 | 索引同步、多份数据的更新与运维 |
| 9. 消息服务器 | 11 | 不同应用通过消息协作 | 异步处理、解耦、缓冲流量峰值 | 重复消费、积压、失败重试与处理顺序 |
| 10. 服务拆分 | 12 | 抽取独立服务，供不同应用调用 | 复用能力，独立发布和扩展 | 远程调用、接口兼容、链路追踪与跨服务一致性 |

这是一条教学路径，实际系统可以跳过不需要的阶段。例如全文检索需求可能在流量很小时就出现，而一个内部管理系统可能长期使用模块清晰的单体。

### 2.3 几组容易混淆的组件

- **负载均衡器**负责在多个后端实例之间选择请求去向；**反向代理**代表后端接收客户端请求。一个组件可以同时承担这两种职责。
- **CDN**将可缓存内容分发到靠近用户的节点；不能把任意个性化业务响应都作为公共静态内容缓存。
- **本地缓存**保存在当前进程，各副本的内容可能不同；**分布式缓存**由多个应用实例通过网络访问。
- **读写分离**增加读取副本；**分库分表**拆分数据。增加只读副本通常不能直接消除主库的写入瓶颈。
- **消息队列**允许生产与消费按不同速度推进；消息成功入队不代表业务处理已经完成。

以书店为例：图书封面可通过 CDN 分发，热门书目可缓存，库存扣减需要在业务数据层保证正确性，订单通知可异步处理。它们对应不同的访问特点，不能用一个“加缓存”方案解决所有问题。

### 2.4 云原生与 AI 应用

把订单服务打成容器后，编排平台可以在流量增加时多启动几个副本，在某个副本退出时把请求转给其他副本。服务发现负责找到这些实例。共享会话和数据库连接预算仍由应用设计决定。

书店还可以让模型根据读者的描述检索图书，再调用订单接口。向量索引负责找书，订单服务负责校验身份和库存、记录购买结果。模型的对话即使结束，订单也要能查到。[课程单元导览](../00/0-Overview/B1-10.html)

## 3. HTTP、Session 与服务状态

### 3.1 三种“状态”讨论的是不同范围

| 范围 | 核心问题 | 例子 |
| --- | --- | --- |
| HTTP 协议 | 协议是否要求服务器记住此前请求，才能解释后续请求？ | HTTP 本身不提供自动延续的用户会话 |
| 应用实例 | 下一次请求是否依赖某个特定实例保留的客户端上下文？ | 购物车仅存在应用 A 的内存中 |
| Java Bean | 同一个对象是否在多次调用之间保存业务或会话数据？ | Service 字段中保存 `currentUser` 或购物车 |

**HTTP 无状态允许应用自行管理状态。** 登录、购物车和订单都可以跨请求存在，关键是应用如何标识用户、保存数据和恢复上下文。

### 3.2 Cookie 与 Session 的配合

应用需要会话时，服务器建立 Session，用响应头 `Set-Cookie` 把会话 ID 交给浏览器。后续请求符合 Cookie 的发送条件时，浏览器用请求头 `Cookie` 把 ID 带回来。[HTTP Cookie 规范](https://www.rfc-editor.org/rfc/rfc6265)

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant A as Web 应用
    participant S as Session 存储
    B->>A: 第一次请求，尚无会话 Cookie
    A->>S: 按需创建 Session，保存会话属性
    A-->>B: Set-Cookie: JSESSIONID=abc
    B->>A: 后续请求，Cookie: JSESSIONID=abc
    A->>S: 用 abc 查找 Session
    S-->>A: 返回会话属性
    A-->>B: 返回业务响应
```

浏览器通常只保存会话 ID（Servlet 常用 `JSESSIONID`）。服务端可以在登录前就为匿名购物车建立会话。同一浏览器的普通标签页往往共享 Cookie，要比较两个会话，可用两份独立的 Cookie 文件。

### 3.3 购物车怎样随会话保存和失效

PPT 第 15 页画了两个购物车。会话 A 和 B 各有自己的购物车，也可以同时引用同一本书。购物车条目适合存书号和数量。若两个购物车指向同一个可变的商品对象，修改这个对象会同时影响两边。

Servlet 中，`request.getSession()` 会取出已有会话，必要时创建。只想判断读者有没有会话，可用 `request.getSession(false)`，没有时返回 `null`。调用 `session.invalidate()` 或达到空闲超时后，旧 ID 就找不到原购物车。需要跨会话保留的购物车应按用户 ID 单独保存。[请求 API](https://jakarta.ee/specifications/webprofile/10/apidocs/jakarta/servlet/http/HttpServletRequest.html) · [会话 API](https://jakarta.ee/specifications/servlet/6.0/apidocs/jakarta.servlet/jakarta/servlet/http/HttpSession.html)

### 3.4 有状态应用实例与无状态应用实例

如果用户在 A 节点登录，而下一次请求被分发到 B 节点，B 无法直接读取 A 的内存 Session。这正是应用集群与状态管理相遇的地方。

| 方案 | 做法 | 适用取舍 |
| --- | --- | --- |
| 会话粘滞 Sticky Session | 尽量把同一会话的请求发往同一节点 | 实现直观，但节点故障、扩缩容和负载不均仍需处理 |
| 会话复制 | 在应用节点间复制会话数据 | 可支持节点切换，但复制量、时序和一致性会影响成本 |
| 外部共享 Session | 各实例访问同一个 Redis 或数据库等会话存储 | 应用实例更容易替换，但共享存储成为重要依赖 |
| 请求携带可验证凭据 | 每次请求携带身份声明，例如 Token | 可减少服务端登录会话查询，但业务数据、凭据失效等仍需单独设计 |

```mermaid
flowchart LR
    B["浏览器：会话 ID"] --> L["负载均衡"]
    L --> A1["应用实例 A"]
    L --> A2["应用实例 B"]
    A1 --> S["共享会话存储"]
    A2 --> S
    A1 --> D["业务数据库"]
    A2 --> D
```

采用共享 Session 后，A 和 B 能用同一个 ID 找到同一份购物车。共享存储如果停机，两边都会受影响。书店作业 4 用了另一种做法：每次请求携带 JWT，实例验证后再从数据库读取当前账号和权限。[书店认证实现](../assignments/assignment4/BookStore_s4/ASSIGNMENT4.md)

## 4. Spring Bean 的作用域

### 4.1 Scope 决定实例的创建与复用边界

Bean 定义告诉 Spring 怎样创建对象。作用域（Scope）决定下次获取这个 Bean 时复用哪个实例。

| Scope | 实例复用范围 | 典型用途 |
| --- | --- | --- |
| `singleton` | 每个 Spring IoC 容器内，每个 Bean 定义共享一个实例，默认值 | 无会话状态的 Controller、Service、DAO |
| `prototype` | 每次向容器获取该 Bean 时创建新实例 | 需要独立可变状态的工作对象 |
| `request` | 同一次 HTTP 请求内复用，其他请求使用其他实例 | 请求上下文、请求级辅助数据 |
| `session` | 同一个 HTTP Session 内复用 | 会话偏好、会话内的交互状态 |
| `application` | 同一个 `ServletContext` 内复用 | Web 应用范围共享对象 |
| `websocket` | 同一个 WebSocket 会话范围内复用 | WebSocket 会话相关对象 |

后四种需要支持相应 Web 作用域的上下文。`singleton` 的“一个”以 **Bean 定义和容器**为边界；多个应用进程各有自己的容器，不能把它理解成整个集群只有一个对象。[Spring Framework 6.2：Bean Scopes](https://docs.spring.io/spring-framework/reference/6.2/core/beans/factory-scopes.html)

`application` 与 `singleton` 的边界也不同：前者绑定 `ServletContext`，后者绑定 Spring 容器。不能仅因简单项目中数量相同，就认为两个作用域完全等价。

### 4.2 singleton 不会自动消除可变状态

两个请求同时调用下面的单例 Service，会同时写同一个字段。

```java
@Service
public class CounterService {
    private int sharedCount = 0;

    public void handleRequest() {
        sharedCount++; // 读、加一、写回，整体不是原子操作
    }
}
```

若两个线程都读到 0，再各写回 1，计数器就少记一次。把共享字段换成 `currentUser` 更危险：后来的请求可能覆盖前一个请求正在使用的用户。

本地 `UserServiceImpl.findUserById(id)` 把 ID 当参数传给 DAO，每次调用各用各的 ID。需要共享计数时，`AtomicInteger` 只管本进程。全站库存由多个实例共同更新，仍需在数据库等共享存储中原子扣减。

### 4.3 session 也不自动保证线程安全

同一个用户可以打开多个标签页，或者并发发送多个请求，这些请求可能共享同一个 session Bean。Session 隔离的是会话之间的实例，不能推出“一个 Session 一次只有一个线程访问”。Session 属性对象的并发访问仍由应用负责。[Jakarta Servlet 6.0，§7.7.1](https://jakarta.ee/specifications/servlet/6.0/jakarta-servlet-spec-6.0.pdf)

### 4.4 什么时候会创建新的 prototype 对象？

假设 Service 为 prototype，而 Controller 为默认 singleton：

```java
@RestController
public class UserController {
    @Autowired
    private UserService userService;
}
```

在普通直接注入、没有作用域代理或按需获取机制时，Controller 创建过程中获得一个 Service，并把它保存在字段中。之后调用这个字段的方法，不会再次请求容器创建 Service。

```text
创建 Controller C1
  → 解析依赖，创建 prototype Service S1
  → C1.userService = S1
  → 请求 A 调用 S1
  → 请求 B 仍调用 S1
```

要反复获取新对象，需要在适当时机调用容器、Provider 或其他动态获取机制。另一个生命周期细节是：Spring 创建和初始化 prototype 对象后，通常不再自动调用其配置的销毁回调，持有资源时要另行管理清理。[Spring：Prototype Scope 与依赖注入](https://docs.spring.io/spring-framework/reference/6.2/core/beans/factory-scopes.html#beans-factory-scopes-prototype)

## 5. 实例数量：结合作用域和获取方式一起计算

### 5.1 两个 Session，各发两个请求

假设只有一个 Spring 容器，每类只有一个 Bean 定义。A、B 两个独立会话各发两次请求。下表数实际处理请求的目标对象，代理单独算。

| Controller Scope | Service Scope | 获取 Service 的方式 | Controller 数 | Service 数 |
| --- | --- | --- | --- | --- |
| singleton | singleton | 普通直接注入 | 1 | 1 |
| singleton | prototype | 普通直接注入 | 1 | 1 |
| prototype | prototype | 每个 Controller 创建时直接注入 | 4 | 4 |
| singleton | prototype | 每次请求中调用一次 `getBean()` | 1 | 4 |
| singleton | session | 每次请求中调用一次 `getBean()` | 1 | 2 |
| session | prototype | 每次请求中调用一次 `getBean()` | 2 | 4 |
| session | session | 每次请求中调用一次 `getBean()` | 2 | 2 |
| prototype | session | 每次请求中调用一次 `getBean()` | 4 | 2 |

prototype Controller 的数量采用课件的 Spring MVC 请求处理场景：每次处理相应请求时取得一个新的 Controller。它并不改变 prototype 的一般定义。

注意表中 session Controller + prototype Service 使用的是**方法内 `getBean()`**。如果改成每个 session Controller 创建时直接注入一次，则在上述两会话条件下，Service 数量变成 2。

### 5.2 改成三个请求再算一次

A 发两次请求，B 发一次。每个请求都向容器获取一次目标 Bean，结果如下。

| Scope | 目标实例数 | 原因 |
| --- | --- | --- |
| singleton | 1 | 同容器、同定义复用 |
| prototype | 3 | 三次获取分别新建 |
| request | 3 | 三个请求各自持有实例 |
| session | 2 | 两个会话各自持有实例 |

### 5.3 如果同一请求获取两次呢？

仍是上面的三个请求，每次各调用两次 `getBean()`。prototype 一共创建 6 个，request 创建 3 个，session 创建 2 个，singleton 创建 1 个。计算时先数**实际向容器获取对象的次数**，再按作用域合并可复用的实例。直接注入的字段在 Controller 创建时就已取好。

## 6. 长生命周期 Bean 如何使用短生命周期 Bean

### 6.1 课件方式：在请求方法内调用 `getBean()`

本地 `se3353_1_statefulservice` 使用这一方式：

```java
@Autowired
WebApplicationContext applicationContext;

@GetMapping(value = "/findUser/{id}")
public User findOne(@PathVariable("id") String id) {
    UserService userService = applicationContext.getBean(UserService.class);
    System.out.println(userService);
    System.out.println(this);
    return userService.findUserById(Integer.valueOf(id));
}
```

Controller 在请求方法内调用 `getBean()`，此时 Spring 已经知道当前会话。目标作用域为 prototype 时每次获取都新建，为 session 时同一会话复用。

### 6.2 用 `ObjectProvider<T>` 按需取对象

只需延迟获取一种依赖时，可以注入它的 Provider。下例与上面的请求处理方式等价。

```java
@RestController
public class UserController {
    private final ObjectProvider<UserService> services;

    public UserController(ObjectProvider<UserService> services) {
        this.services = services;
    }

    @GetMapping("/findUser/{id}")
    public User findOne(@PathVariable("id") Integer id) {
        UserService service = services.getObject();
        return service.findUserById(id);
    }
}
```

`getObject()` 会重新通过工厂解析目标，但仍遵守目标的作用域：singleton 复用原实例，session 复用当前会话实例，prototype 创建新实例。Provider 并不意味着每次都产生新对象。[Spring 6.2：ObjectProvider API](https://docs.spring.io/spring-framework/docs/6.2.x/javadoc-api/org/springframework/beans/factory/ObjectProvider.html)

### 6.3 Scoped Proxy：注入代理，调用时找到当前目标

singleton Controller 通常比 request 或 session Bean 活得更久。若直接在容器启动时解析一个没有代理的 request/session Bean，此时可能尚无有效 Web 上下文，无法正确取得目标。

作用域代理让 Controller 保存一个代理引用，调用代理方法时，再查找当前请求或会话的目标实例。

```mermaid
flowchart LR
    C["Controller：singleton"] --> P["上下文 Bean 的作用域代理"]
    P -->|请求 A 内调用| R1["请求 A 的目标对象"]
    P -->|请求 B 内调用| R2["请求 B 的目标对象"]
```

PPT 第 35 页用下面的配置演示 request 作用域。

```java
@Component
@Scope(
    value = WebApplicationContext.SCOPE_REQUEST,
    proxyMode = ScopedProxyMode.TARGET_CLASS
)
public class RequestContext {
    private final String traceId = UUID.randomUUID().toString();

    public String getTraceId() {
        return traceId;
    }
}
```

`value` 指定何时更换目标，`proxyMode` 指定怎样创建代理。访问后台线程时，还得考虑那里是否有对应的请求上下文。

## 7. 本地示例一：`se3353_1_statefulservice`

### 7.1 请求调用链与职责

```mermaid
flowchart TD
    H["GET /findUser/{id}"] --> C["UserController：singleton"]
    C -->|请求中 getBean| S["UserServiceImpl：session"]
    S --> D["UserDaoImpl：默认 singleton"]
    D --> R["UserRepository：Spring Data JPA"]
    R --> DB["MySQL：User 实体映射到 user 表"]
```

| 文件 / 类型 | 当前实现 | 阅读要点 |
| --- | --- | --- |
| `controller/UserController.java` | `@RestController`；`@Scope("prototype")` 已注释 | Controller 实际使用默认 singleton |
| `service/impl/UserServiceImpl.java` | `@Service`、`@Scope("session")` | 每个会话复用自己的 Service 实例 |
| `dao/impl/UserDaoImpl.java` | `@Repository`，调用 `userRepository.getOne(id)` | 封装数据获取操作 |
| `repository/UserRepository.java` | 继承 `JpaRepository<User, Integer>` | 通过 Spring Data 提供持久化能力 |
| `entity/User.java` | `@Entity`，包含 ID、昵称、姓名、电话和地址 | 描述持久化对象，并参与接口返回 |
| `pom.xml` | Web、JPA、MySQL 驱动；Java 20 | 运行需要匹配编译配置并具备数据库环境 |

### 7.2 两个用户实际共享了什么？

`UserServiceImpl` 只保存 DAO 引用。用户 ID 通过参数传进来，查询结束后 Service 没有留下这个 ID。把它设为 session，可以观察每个会话反复使用同一个对象。

下表用 C 表示同一个 Controller，用 S_A、S_B 表示两个 Service。

| 请求 | 打印的 Controller | 打印的 Service |
| --- | --- | --- |
| A1 | C | S_A |
| A2 | C | S_A |
| B1 | C | S_B |
| B2 | C | S_B |

要观察代理背后的目标实例，可在目标构造时生成一个 ID，然后通过 getter 返回它。下面的 `/demo` 就是这样做的。

### 7.3 查询方法的语义补充

源码中的 `JpaRepository.getOne(id)` 在 Spring Data JPA 3.1 系列已弃用，替代的引用获取方法是 `getReferenceById(id)`。这些方法返回实体引用，访问不存在的实体时可能延迟抛出异常，不能按“查不到就返回 null”理解。[Spring Data JPA 3.1：JpaRepository API](https://docs.spring.io/spring-data/data-jpa/docs/3.1.x/api/org/springframework/data/jpa/repository/JpaRepository.html)

如果业务需要明确区分“用户存在”和“用户不存在”，应选择相应的查询接口并设计返回状态。这个问题属于数据访问与接口契约，和 Service 的 Scope 是两个独立问题。

按调用顺序读源码：[UserController](se3353_1_statefulservice/src/main/java/org/reins/se3353/se3353_1_statefulservice/controller/UserController.java) → [UserServiceImpl](se3353_1_statefulservice/src/main/java/org/reins/se3353/se3353_1_statefulservice/service/impl/UserServiceImpl.java) → [UserDaoImpl](se3353_1_statefulservice/src/main/java/org/reins/se3353/se3353_1_statefulservice/dao/impl/UserDaoImpl.java)。

## 8. 本地示例二：`se3353_1_scope`

### 8.1 实际配置是 session，类名不能代替配置

当前源码为：

```java
@Component
@Scope(
    value = WebApplicationContext.SCOPE_SESSION,
    proxyMode = ScopedProxyMode.TARGET_CLASS
)
public class RequestContext {
    private final String traceId = UUID.randomUUID().toString();

    public String getTraceId() {
        return traceId;
    }
}
```

`MyController` 使用默认 singleton，注入 `RequestContext`，在 `GET /demo` 中等待 100ms，再返回 `"Trace ID: " + requestContext.getTraceId()`。

| 比较项 | PPT 第 35 页 | 本地源码 |
| --- | --- | --- |
| 目标作用域 | `SCOPE_REQUEST` | `SCOPE_SESSION` |
| 同一会话连续发两次请求 | 两个目标实例，ID 通常不同 | 复用同一目标实例，ID 相同 |
| 新会话发起请求 | 新请求实例 | 新会话实例 |
| 同一次请求重复调用 getter | 使用同一请求目标 | 使用同一会话目标 |

UUID 随目标对象一起创建。当前配置下，同一会话的请求共用这个 ID。`Thread.sleep(100)` 只让响应晚一点返回。[MyController](se3353_1_scope/src/main/java/org/sjtu/se/se3353_1_scope/MyController.java) · [RequestContext](se3353_1_scope/src/main/java/org/sjtu/se/se3353_1_scope/RequestContext.java)

### 8.2 用两份 Cookie 观察 UUID

从仓库根目录启动示例。这个项目只需要 Java 17 和 Maven 依赖。

```bash
cd B1/se3353_1_scope
./mvnw spring-boot:run
```

应用启动后，在另一个终端创建两份独立 Cookie 文件，模拟两个会话。以下假设服务使用默认端口 8080，且没有设置其他环境覆盖配置：

```bash
b1_cookie_a=$(mktemp)
b1_cookie_b=$(mktemp)

# 会话 A：第一次建立会话，第二次带回 Cookie
curl -sS -c "$b1_cookie_a" http://localhost:8080/demo
curl -sS -b "$b1_cookie_a" -c "$b1_cookie_a" http://localhost:8080/demo

# 会话 B：使用另一份 Cookie
curl -sS -c "$b1_cookie_b" http://localhost:8080/demo
curl -sS -b "$b1_cookie_b" -c "$b1_cookie_b" http://localhost:8080/demo

rm "$b1_cookie_a" "$b1_cookie_b"
```

当前源码的预期关系为 `A1 = A2`、`B1 = B2`，A 与 B 的 UUID 通常不同。若每次 `curl` 都不保存和发送 Cookie，即使是 session Scope，也可能每次看到不同 UUID。

把目标作用域换成 `SCOPE_REQUEST` 并重启后，四次请求各自创建目标，通常会看到四个不同的 UUID。

## 9. 数据库连接池：并发能力与资源竞争

### 9.1 连接池的作用

数据库连接的建立和认证有成本。连接池维护一组可复用连接：业务操作借出连接，使用完毕后归还，其他操作再复用。池还限制同时占用的连接数量。

```text
请求进入应用 → 等待 / 借用连接 → 执行数据库操作 → 归还连接
```

用户数、HTTP 请求数、应用线程数、数据库连接数是不同指标。请求不一定全程访问数据库，数据库也无法无限并行执行查询。

过多连接可能增加上下文切换、内存消耗和锁竞争。连接池限制并发，能让等待发生在应用侧，而不是把过量工作同时压到数据库。

### 9.2 课件公式及边界

PPT 第 36 页引用了 HikariCP 的连接数经验式。

```text
connections ≈ 2 × core_count + effective_spindle_count
```

公式用数据库机器的物理核心数。若有 4 个物理核心、1 个有效磁盘主轴，估算值为 9。工作集全在内存时，有效主轴数可以取 0。SSD 的 I/O 特性不同，要用实际查询压测。[HikariCP 连接池估算](https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing)

### 9.3 应用扩容后，连接数要重新算

8 个副本，每个池最多 20 个连接，合计就可能向同一数据库借出 **160 个**。如果数据库只分给这组服务 80 个连接，且 8 个副本均分，每池最多可配 10 个。滚动部署期间新旧副本可能同时在线，也要算入预算。

遇到借连接超时，先看连接被谁占了多久，再看数据库的 CPU、慢 SQL 和锁等待。如果连接都在等同一把行锁，扩大池只会让更多事务一起等。

## 10. 设计题：书店系统的状态应放在哪里

同一笔购买会产生几类寿命完全不同的数据。

| 数据 / 对象 | 需要保存多久 | 可以放在哪里 | 与本讲的关系 |
| --- | --- | --- | --- |
| 一次请求的输入和中间计算 | 请求处理期间 | 方法参数、局部变量 | 避免写入共享 Service 字段 |
| 请求上下文 | 一次请求 | request Bean | singleton 组件通过作用域代理获取 |
| 会话内的界面偏好 | 一段会话 | session Bean / Session 存储 | 同一会话复用，跨节点要处理共享 |
| 需要跨设备恢复的购物车 | 超过单次会话 | 以用户 ID 关联的外部存储 | 生命周期不能只依赖某个进程内的 Session |
| 订单、库存与支付结果 | 长期 | 业务数据库 | 无状态应用仍然需要可靠业务状态 |
| 可重新计算的热门书目 | 允许失效的缓存周期 | 本地或分布式缓存 | 区分缓存与权威业务数据 |
| 数据库连接 | 单次操作 / 事务借用 | 由连接池管理 | 不应让用户 Session 长期独占连接 |

## 11. 复习题

1. **单例 Controller 连收四个请求，为什么有时一个 Service，有时四个？** 普通注入只在创建 Controller 时取一次对象。若在每个请求中调用 `getBean()` 获取 prototype，就会创建四个。
2. **两个标签页同时往同一购物车加书，session Scope 能保证数量正确吗？** 两个请求可能修改同一个 Cart。读数量、加一、写回要合成一次受保护的更新。
3. **扩容后偶尔丢登录态，如何判断原因？** 先看两次请求是否带了同一个会话 ID，再看它们是否落到不同实例、两个实例能否访问同一会话存储，以及会话是否已经过期。

## 12. 参考资料

两个示例使用不同的 Java 版本。查用户的项目用 Java 20、Spring Boot 3.1.3 和 MySQL。作用域代理示例用 Java 17、Spring Boot 3.5.0。[查用户示例的依赖](se3353_1_statefulservice/pom.xml) · [代理示例的依赖](se3353_1_scope/pom.xml)

- [Spring Framework 6.2：Bean Scopes](https://docs.spring.io/spring-framework/reference/6.2/core/beans/factory-scopes.html)：作用域边界、prototype 注入、作用域代理。
- [Spring Framework 6.2：ObjectProvider](https://docs.spring.io/spring-framework/docs/6.2.x/javadoc-api/org/springframework/beans/factory/ObjectProvider.html)：按需解析依赖。
- [RFC 6265](https://www.rfc-editor.org/rfc/rfc6265)：`Cookie` 与 `Set-Cookie` 的交互。
- [Jakarta Servlet 6.0 规范](https://jakarta.ee/specifications/servlet/6.0/jakarta-servlet-spec-6.0.pdf)：Session 生命周期与并发访问。
- [Spring Data JPA 3.1：JpaRepository](https://docs.spring.io/spring-data/data-jpa/docs/3.1.x/api/org/springframework/data/jpa/repository/JpaRepository.html)：`getOne()` 与实体引用语义。
- [HikariCP：About Pool Sizing](https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing)：连接数经验公式和负载测试前提。
