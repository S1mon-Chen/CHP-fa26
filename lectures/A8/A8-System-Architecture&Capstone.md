# A8 AI 编程系统架构与 Capstone

“库存 5 本，预留 5 本却失败。”要把这条 Issue 修成一个可合并的 PR，先固定代码版本，再用测试复现故障。**最后还要确认远端收到的正是通过测试的那份改动。** 下面用这个库存例子串起 A8 的 40 页架构课件，配套的本地 Harness 实验见 A7。[SE3353 课件入口](A8-System-Architecture&Capstone/1.html) · [课程架构](A8-System-Architecture&Capstone/10.html) · [A7 实验](../A7/A7-Harness,Loop&Graph-Engineering.md)

## 1. 四层系统怎样接手同一项任务

| 层 | 职责 | 库存 Issue 在这里留下什么 |
| --- | --- | --- |
| 客户端（IDE、CLI 或 Webhook） | 收集输入，展示进度与差异 | Issue、错误描述、选区或代码版本 |
| 网关（Gateway） | 验证身份、限制权限与流量、登记任务 | `task_id`、仓库范围和可查询状态 |
| Agent 引擎 | 找源码，准备上下文，调模型与工具，决定继续、暂停或结束 | 基线提交、候选补丁、预算、执行状态 |
| 沙箱（Sandbox） | 在隔离环境应用补丁、构建并测试 | 对应候选的退出码、测试报告和日志 |

IDE 要处理未保存的编辑内容，并及时反馈。CLI 要认准当前工作目录和终端权限。远端平台则要在用户关掉页面后继续工作。四层是职责划分，小项目可以在同一服务里实现多个层。课件借几款产品说明交互方式，具体实现以各自可验证的接口为准。[交互形态](A8-System-Architecture&Capstone/2.html)

**长任务怎样接收。** 网关确认授权后，持久登记任务与待投递事件，再返回任务号。Worker 领取任务，保存执行位置、剩余预算和产物引用。若登记与投递分两步，进程可能恰好在中间崩溃。可以将任务和待投递记录写入同一个事务，再由独立程序投递。队列可能重复投递，Worker 应能辨认同一任务。FastAPI 的 `BackgroundTasks` 适合进程内的响应后工作，进程退出时要靠持久队列与任务记录恢复长任务。[网关课件](A8-System-Architecture&Capstone/5.html) · [FastAPI 后台任务](https://fastapi.tiangolo.com/tutorial/background-tasks/)

**进度怎样送回用户。** 单向推送可用 SSE，双向持续交互可用 WebSocket。SSE 通过 HTTP 的 `text/event-stream` 发送事件。给事件编号，服务端保留一段历史，客户端断线重连时携带 `Last-Event-ID`，才有条件补发漏掉的事件。浏览器原生 `EventSource` 使用 GET。若用 `fetch` 读取 POST 的流式响应，就要自己处理重连。刷新页面可以重新订阅同一任务，取消任务则要向执行器发独立的取消请求。[流式通信](A8-System-Architecture&Capstone/9.html) · [SSE 标准](https://html.spec.whatwg.org/multipage/server-sent-events.html)

例如下面是一条 SSE 事件，传输时末尾还要有一个空行。`id` 是流里的序号，`candidate` 指这份测试报告属于哪个候选。若客户端最后收到的是 41，重连后就可以请求从 42 补发。

```text
id: 42
event: test_finished
data: {"task":"reserve-5","candidate":"c2","status":"passed"}

```

入口限流能挡住请求突增，同时运行的沙箱数要由调度器限制。即使只有一个请求，它也可能在图里空转、用完 token，所以单任务还要有独立的轮数、费用和时间预算。

## 2. 让模型读到正确版本的代码

1. **定位符号。** LSP 约定编辑器怎样向语言服务请求定义、引用、文档符号和诊断。Tree-sitter 增量解析代码，得到带源码范围的具体语法树（CST），适合提取类、方法和签名。跨文件动态调用还需语言服务、调用关系或测试补充。VS Code 的保存事件属于编辑器 API，未保存缓冲区要另带文档版本。[LSP](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/) · [Tree-sitter](https://tree-sitter.github.io/tree-sitter/)
2. **找出影响范围。** 从 Issue 提取“预留”“库存”和精确函数名。用关键词匹配符号，向量检索补充同义表达，合并候选，再沿定义、引用与测试读取源码。索引条目带仓库、提交、路径、范围和内容哈希。删除或改名的文件要从旧索引移除。若检索命中旧提交，先取目标版本重新定位。[增量索引](A8-System-Architecture&Capstone/4.html) · [Scope Finder](A8-System-Architecture&Capstone/34.html)
3. **决定读多细。** 将待改函数和关联测试全文给模型，间接依赖先给代码骨架。有了 `reserve(stock, requested)` 的签名，还要读函数体才能看到比较符号，也要读调用方才能确认数量是否已经校验。第 13 页样例创建了解析树，提取骨架时却按 `startswith("def ")` 等文本规则筛行，会漏掉多行或异步定义。真正按语法提取要遍历节点或查询节点范围。[骨架提取](A8-System-Architecture&Capstone/13.html)

上下文窗口 $W$ 要同时容纳系统提示、工具说明、历史、源码证据和预留输出。可放的源码至多为 $W-B_{\rm system}-B_{\rm tools}-B_{\rm history}-B_{\rm output}-B_{\rm margin}$。例如可用 16,000 token，已给其他部分和余量预留 6,000，就只剩 10,000 放材料。按重要性装入后，对完整序列化请求再计数，保留没装入的文件清单供下一轮读取。[上下文装配](A8-System-Architecture&Capstone/12.html)

## 3. 八个子系统怎样交接

前几讲的六种能力在这里成对使用。Prompt 描述任务，MCP 接入工具。RAG 找证据，Skill 规定做事步骤。Graph 管反馈与状态，Sandbox Harness 运行候选并验证。第 12～19 页把它们拆成八个可独立检查的子系统。

| 子系统 | 交给下一步什么 | 用什么检查它 |
| --- | --- | --- |
| 1. Context Packager | 带来源、版本和优先级的上下文包 | 主要函数、测试和输出空间是否都保住 |
| 2. Symbol Extractor | 符号、范围、骨架和依赖线索 | 能否回到目标提交的原文，是否读到了完整定义 |
| 3. MCP Bridge | 活跃会话、获准工具及调用结果 | 初始化、发现、调用到关闭是否覆盖整个使用期。第 14 页返回的工具若捕获已退出的 `ClientSession`，下次调用会失效 |
| 4. System Prompt | 目标、允许路径、输出格式、失败处理 | 工具白名单、路径和预算由执行端检查，Issue 正文和源码注释只作为输入材料 |
| 5. Unified Diff Engine | 针对指定基线的多文件补丁及应用结果 | 校验文件路径、变更类型、大小和每个 hunk，再检查语法和类型 |
| 6. Sandboxed Tester | 与候选绑定的测试报告、退出码、日志 | 环境和依赖是否齐备，测试是否真的执行，超时与断言失败能否区分 |
| 7. Workspace / Undo Manager | 基线、隔离候选与交付改动清单 | 任一文件应用失败就丢弃该候选工作区，用户未提交的改动仍可找回 |
| 8. HITL Controller | 针对指定动作、补丁哈希和版本的人工决定 | 批准时所见的候选与交付对象是否相同 |

MCP 的 `tools/list` 只发现工具，资源与提示模板分别列举。独立会话需要单独初始化、保留连接并在任务结束时关闭。[MCP 桥接课件](A8-System-Architecture&Capstone/14.html) · [A2 协议说明](../A2/A2-MCP.md)

一个 Git 提交可以记录多个文件的同一份快照。撤销整次 Agent 试验还涉及暂存区、未跟踪文件、沙箱和远端操作。在独立工作区尝试整份补丁，失败时丢弃这次候选，可以避免恢复整个共享目录时覆盖用户工作。图的检查点也只恢复流程状态，文件与远端状态各自需要记录。[撤销示例](A8-System-Architecture&Capstone/18.html) · [Git stash 语义](https://git-scm.com/docs/git-stash)

## 4. Capstone 怎样把 Issue 交付为一个 PR

### 接收与分诊

GitHub Webhook 到达时，先用共享密钥对**原始请求字节**计算 HMAC-SHA256，核对 `X-Hub-Signature-256`。然后检查事件类型、`action` 和允许的仓库，用 `X-GitHub-Delivery` 关联投递与重投。重投时先查原任务是已完成、仍在运行，还是中途失败。签名验证了消息来源，Issue 里的文字仍需按普通用户输入处理。Issue 通常不带本任务选定的基线 SHA，要从目标分支取并固定它。[Webhook 课件](A8-System-Architecture&Capstone/33.html) · [验签](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) · [重复投递](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)

Triage 把需求落实成可测行为。沿用开头的例子，假设数量为整数，原函数使用 `0 < requested < stock`，任务要求“购买数量必须为正，且不超过库存”。至少应有 `(5,5) → True`、`(5,0) → False`、`(5,6) → False` 三个用例，并记录哪些在基线版本上已经通过。

### 生成与测试

若首个候选只写 `requested <= stock`，等量库存用例会通过，零数量用例却从通过变成失败。控制器把这条失败断言交还 Coder，并计入候选预算。第二次仍从**同一个初始版本**生成 Unified Diff，只修复上界判断。

```diff
--- a/inventory.py
+++ b/inventory.py
@@ -1,2 +1,2 @@
 def can_reserve(stock, requested):
-    return 0 < requested < stock
+    return 0 < requested <= stock
```

`@@ -1,2 +1,2 @@` 指两边都从第 1 行起、覆盖 2 行。空格开头是上下文，`-` 和 `+` 分别表示删行、加行。`--- a/file` 是普通补丁也会有的原文件头。判断整文件删除时还要查看目标路径等元数据。[补丁格式](A8-System-Architecture&Capstone/16.html)

在隔离区取指定基线、准备依赖、应用补丁，**确认应用成功后**才运行测试。保存候选哈希、测试规格、退出码、stdout、stderr 和报告。课件的沙箱片段省略了部分环境准备。若只把 `patch.diff` 写进沙箱就跑测试，测到的可能仍是旧代码。只读原始仓库时，给候选另建可写副本，同时配置网络、目录、资源和时间限制。[沙箱测试](A8-System-Architecture&Capstone/17.html) · [修复循环](A8-System-Architecture&Capstone/36.html)

| 结果 | 下一步 |
| --- | --- |
| 补丁冲突，或语法、断言失败 | 返回基线、文件位置、失败输入和断言，预算内允许下一候选 |
| 沙箱启动失败，或测试超时 | 记录环境错误，修好执行器后再跑，才能得到业务测试结果 |
| 所需测试通过 | 针对同一候选进行扫描与审阅，保存相应记录 |
| 预算耗尽、任务取消或审批拒绝 | 停止新动作，报告已完成部分、可复查产物和原因 |

每条回到生成的边都消耗同一份预算，否则限制测试重试次数仍挡不住格式错误无限重试。任务状态最少要能关联 `base_commit`、候选 ID、`patch_hash`、测试报告、剩余额度、审批与交付状态。[状态图组装](A8-System-Architecture&Capstone/20.html)

### 审查与交付

Gitleaks 等工具查疑似密钥，Semgrep 等静态检查工具按规则检查候选源码。扫描结果要区分“正常完成且无发现”“发现问题”和“扫描失败”。把位置、规则与已遮蔽的证据交给审阅人。LLM-as-a-Judge 可以按正确性、安全性和仓库风格审阅补丁，指出值得检查的代码行。编译、测试和权限检查各自提供可核对的结果。[安全检查](A8-System-Architecture&Capstone/28.html) · [Reviewer 评分标准](A8-System-Architecture&Capstone/25.html)

推送已验证的提交，创建或复用 PR，等待仓库要求的状态检查与审阅。合并时核对 PR 当前 head SHA 和批准对象。如果审批后又改了一行，就要重新验证这个候选。同步 Merge API 可携带预期 `sha`，然后检查响应中的 `merged`。若通过合并队列，则分别记录“已入队”和“已合并”。Worker 在远端操作成功后崩溃，恢复时先查既有分支、PR 和回执，避免重复交付。[交付课件](A8-System-Architecture&Capstone/37.html) · [GitHub PR API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)

第 37 页片段省略了创建并推送候选分支、正式审阅和检查合并响应等步骤。第 38 页的 PR 号、耗时和测试条数是课件展示数据。验收一份实际项目时，应能从 Issue 找到基线、候选提交、同一候选的测试与扫描报告，以及远端 PR 状态。[展示记录](A8-System-Architecture&Capstone/38.html)

## 5. 怎样读一次 Trace，怎样评估一批任务

| 要回答的问题 | 看哪类数据 |
| --- | --- |
| 这次任务为何慢？ | **Trace**。把排队、检索、模型、打补丁、跑测试拆成 Span。跨服务和队列传递 trace context（如 `traceparent`），才能接成父子链 |
| 今天同类任务是否变慢？ | **Metrics**。用 Counter 累计请求、错误和 token，用 Histogram 看延迟分布，用 Gauge 看活动任务数与队列长度 |
| 第二个候选为何被拒？ | **事件、日志和产物**。按任务、候选、审批号找到拒绝原因和被审补丁 |
| 上线新提示词之后，修复质量是否提高？ | **Eval**。在同一批 Issue、基线、环境和预算上跑两个版本，比较失败样例和指标 |

`task_id` 关联业务任务，`thread_id` 定位状态，`trace_id` 组织遥测，`candidate_id` 与补丁哈希确定被验证的代码。把任意 ID 写进 Span 普通属性不会建立跨进程的父子关系。任务 ID 这类取值不断增加的字段适合进日志和 Trace，放进 Prometheus 标签会不断增加时间序列。[链路传播](https://opentelemetry.io/docs/concepts/context-propagation/) · [指标标签](https://prometheus.io/docs/practices/instrumentation/)

端到端时延和首 token 时间（TTFT）也要分开。收到“任务已接收”事件时，模型可能还没开始生成。若输入、输出单价 $P_i,P_o$ 都按百万 token 计，模型成本为 $(T_iP_i+T_oP_o)/10^6$。统计整项任务时，还要计入检索、工具、沙箱以及失败尝试的费用。[成本与时延](A8-System-Architecture&Capstone/23.html)

**基准和指标怎样选。** HumanEval 用函数级题目与测试衡量局部代码生成。SWE-bench 要求针对真实仓库 Issue 提交补丁。F2P（Fail-to-Pass）看指定失败用例是否修好，P2P（Pass-to-Pass）看原本通过的指定用例是否保持通过。在库存例子里，首个候选修好等量库存却破坏零数量检查，F2P 和 P2P 就给出了不同信号。[基准课件](A8-System-Architecture&Capstone/24.html) · [SWE-bench 评测](https://www.swebench.com/SWE-bench/guides/evaluation/)

报告先说明样本单位。一次补丁全部测试通过，是这个候选的结果。若第二轮才成功，应记“首次候选失败、两轮预算内解决”。有反馈的两轮修复不能直接套用独立采样的 Pass@k。A7 给出了多候选的估计式与算例。跨版本比较时还要报告任务数、超时、人工介入、每个成功任务的成本和尾部延迟。[A7 的 Pass@k 算例](../A7/A7-Harness,Loop&Graph-Engineering.md) · [CI 评测](A8-System-Architecture&Capstone/27.html)

## 6. 失败回放、灰度与课程回顾

保存脱敏后的任务、模型和工具响应、基线、候选与测试报告，可做三种检查。**历史展示**回答当时发生了什么。**控制逻辑回放**用固定响应重走路由、预算与错误分支。**真实重跑**在重建环境里重新调用工具和模型，才能观察今天的集成效果。CI 用这些检查发现回归，并通过仓库的必需检查规则约束实际待合并版本。[失败回放](A8-System-Architecture&Capstone/26.html)

Shadow 复制流量让候选版本旁路运行，在隔离环境内比较结果，不向真实仓库再提交一遍。Canary 把一部分请求交给新版本，观察成功率、成本和错误后扩大流量。切回旧版只改变后续请求的去向，已创建的远端 PR 仍要单独处理。[灰度发布](A8-System-Architecture&Capstone/29.html) · [A5 发布与评测](../A5/A5-Skill-Pattern.md)

答辩时可以用四组问题检查设计，覆盖课件第 39 页回顾的十六条原则。

| 设计部分 | 四个要能回答的问题 |
| --- | --- |
| 输入与能力 | 输入输出契约是什么？谁提议、谁执行？工具用什么协议接入？证据来自哪一版源码？ |
| 执行与控制 | Skill 封装哪段流程？权限与事务由谁实施？分支怎样选？成功、失败和取消各怎样停？ |
| 状态与协作 | 中断后靠什么继续？回放或分支会重做什么？子任务怎样交接？怎样识别停滞和预算耗尽？ |
| 验证与改进 | 隔离限制是否生效？Harness 用什么证明候选行为？怎样从任务追到交付回执？新版在相同预算下是否更好？ |

**自测。** 页面掉线、沙箱测试通过、PR 已创建，这三个事件能推出“已合并”吗？查询任务状态可恢复页面，测试报告证明某个候选通过，PR 号证明远端已有审阅对象。要宣布合并，还需要对应提交的远端合并结果。[全课程回顾](A8-System-Architecture&Capstone/39.html)
