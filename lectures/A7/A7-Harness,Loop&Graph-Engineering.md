# A7 智能体的运行、循环与状态图

书店规定“满 100 元免运费”，初始代码却在商品恰好 100 元时多收 10 元。模型可以提议把 `>` 改成 `>=`。**谁来证明它修对了，又是谁决定可以交付？** 这两件事由模型外的运行程序负责。本讲用两个本地项目回答这个问题，一个验证代码，一个验证答案的出处。

## 1. Harness、Loop 和 Graph 各管什么

| 术语 | 它要回答的问题 | 书店里的例子 |
| --- | --- | --- |
| Harness（运行与验证程序） | 模型能看什么、能做什么，结果用什么验证？ | 只接收指定文件的候选源码，在隔离环境运行固定测试 |
| Loop（反馈循环） | 什么结果值得再试，什么时候停？ | 把失败断言交给模型。相同候选反复得到相同失败时停止 |
| Graph（状态图） | 现在在哪一步，哪些后续步骤合法？ | 通过测试后进入审批，拒绝就结束，批准才交付 |

运行时 Harness 负责当前任务。Test Harness 用固定输入、预设响应、模拟故障和验收条件检查运行程序。Sandbox（沙箱）只负责隔离执行。课程检索项目不运行用户代码，也需要约束读取权限、登记证据和限制尝试次数。

配套讲义列出 11 项职责。任务开始时要管理记忆、组织上下文、构造提示、解析模型输出。执行时要编排循环、调工具、更新状态、处理异常与权限。结束前要验证结果，多 Agent 时还要分配和汇总子任务。这些职责可以由同一程序实现。[讲义第 5 页](智能体驾驭工程.pdf#page=5) · [SE3353 课件（40 页）](A7-Harness,Loop&Graph-Engineering/1.html)

## 2. 怎样画出一个会停止的修复循环

```mermaid
flowchart LR
    A[生成候选] --> B{格式和路径合格？}
    B -->|合格| C[隔离运行固定测试]
    B -->|不合格| F[记录具体失败]
    C -->|断言失败| F
    C -->|执行环境故障| X[报告执行错误]
    F --> D{有预算且有进展？}
    D -->|是| A
    D -->|否| S[停止并保留记录]
    C -->|通过| H[按任务要求审批或交付]
```

DAG 的边不能形成有向环，但调度器仍可重试其中一个任务。要把“根据上次失败改出新候选”明确画出来，就在状态图中加一条反馈边。LLM 节点提出方案，Data 节点取材料，Guard 节点检查条件，Action 节点操作文件或调用服务。条件边只读已知状态并选择合法目标，未知状态应进错误分支。[图与 DAG](A7-Harness,Loop&Graph-Engineering/2.html) · [节点与路由](A7-Harness,Loop&Graph-Engineering/5.html)

**State 保存什么，Reducer 就合并什么。** 当前候选和状态通常覆盖旧值，执行事件追加，带 ID 的证据可以按 ID 去重。两个并行分支若都改 `status`，要规定由谁汇总。Reducer 可以合并两份字典，对同一文件的两次写入还得另行协调。[Reducer](A7-Harness,Loop&Graph-Engineering/8.html)

**图上有 `END`，还要保证每条回边最终能走到它。** 例如令 $V$ 表示剩余候选数。初始 $V=3$，每次生成前减一，到零就禁止再次生成。若每个工具都能在有限时间内返回或超时，内部重试也有上限，自动修复阶段才会在有限时间内停止。人工审批可以挂起，此时计算已停，业务仍在等待。LangGraph 的 `recursion_limit` 另行限制 super-step 数，并行节点可以在同一步内执行。[停止条件](A7-Harness,Loop&Graph-Engineering/7.html) · [A6 状态图](../A6/A6-Agent.md)

| 失败信号 | 接下来做什么 |
| --- | --- |
| 短暂网络错误 | 有限次数退避。节点使用 `RetryPolicy(max_attempts=3)` 时，首次尝试算一次 |
| 候选语法错、测试断言失败 | 把具体错误交给模型，生成新候选，消耗候选额度 |
| 相同动作与结果反复出现 | 对比参数、版本、失败摘要与新增证据。新补丁上的同一测试值得重跑 |
| Docker 未启动、测试超时或输出超限 | 记录执行环境故障。模型没有得到有效的业务测试结论 |
| 缺授权或已达总期限 | 挂起等待所需决定，或记录停止原因并结束 |

节点若自己吞掉异常并返回普通结果，框架重试策略就看不到异常。把要重试的传输故障与要交还模型的业务失败区分开，才能同时限制请求次数和修复轮数。[节点重试](A7-Harness,Loop&Graph-Engineering/9.html)

## 3. 回放、恢复和分支有什么区别

状态记录驱动下一步，事件说明过去做了什么，产物保存候选文件、测试报告或证据原文。LangGraph 的检查点在 super-step 边界保存状态及待执行节点。`thread_id` 定位某条任务历史，`checkpoint_id` 定位其中一个快照，`checkpoint_ns` 区分图与子图。访问这些记录仍要验证身份和授权。[持久化](https://docs.langchain.com/oss/python/langgraph/persistence)

| 操作 | 实际会发生什么 |
| --- | --- |
| 历史回放（Replay） | 展示已录制的事件，或按请求匹配录制结果重新走控制逻辑。两个课堂项目的历史回放都不会重新调用模型和真实工具 |
| 恢复（Resume） | 继续同一个未完成任务。使用原线程、剩余预算和已记录的回执，待执行动作可能真的发生 |
| 时间旅行（Time Travel） | 从历史检查点继续计算。此前节点的状态可复用，后续模型和 API 调用可能给出新结果 |
| 分支（Fork） | 从某个历史状态试另一种方案。保存父运行和起点，使用新候选及其自己的测试、审批记录 |

`update_state()` 会产生新检查点，并按相应 Reducer 合并更新。`as_node` 会影响下一步从哪里继续。改了图里的 `approved` 或回到旧快照，都不会撤销已经发出的邮件、文件修改或数据库提交。[时间旅行与分支](https://docs.langchain.com/oss/python/langgraph/use-time-travel)

静态断点在指定节点前后停，适合调试。动态 `interrupt(payload)` 可在节点内提出审批，用原线程和 `Command(resume=decision)` 恢复。该节点从头执行，交付等不可重复动作宜放在审批之后，并按操作号记录回执。若远端已写入、本地还没存回执就崩溃，先凭操作号查询，再恢复。SQLite 适合本地单机教学，PostgreSQL 或 Redis 方案还要考虑并发、持久化与过期策略。Temporal/Cadence 管长任务、LangGraph 管内部决策时，两层应约定由谁重试同一次外部动作。[中断](https://docs.langchain.com/oss/python/langgraph/interrupts) · [长任务编排](A7-Harness,Loop&Graph-Engineering/19.html)

## 4. 多个 Agent 怎样交接，谁来收尾

- **主管调度（Supervisor）。** 主管派发任务，Worker 返回结果，再由主管决定下一步。适合需要统一汇总和停止条件的任务。
- **分层调度（Hierarchical）。** 项目主管交给领域主管，再由各领域派发子任务。总预算要包含所有子任务，避免每一层都重新获得同样额度。
- **点对点（Peer-to-Peer）。** 当前 Agent 可直接将任务交给另一个。Handoff 会转交下一步控制权。把另一个 Agent 当工具调用时，调用方拿回结果后继续主持任务。

例如 Coder 把补丁交给 Tester，应传任务号、基线、补丁哈希、要验证的行为和剩余预算。Tester 返回针对该候选的报告。子图保留局部草稿，全局状态只接收明确的输出。跨进程消息带发送者、接收者、任务号、消息 ID 与关联 ID，便于发现重复投递和追踪交接。Coder 和 Reviewer 反复互相打回时，还需总轮数、截止时间和无进展判断。[协作拓扑](A7-Harness,Loop&Graph-Engineering/22.html) · [交接](A7-Harness,Loop&Graph-Engineering/23.html) · [消息契约](A7-Harness,Loop&Graph-Engineering/28.html)

课件用 LangGraph、AutoGen、CrewAI 比较三种表达协作的方式。读代码时分别找状态图中的节点与边、Agent 之间的消息、按角色分配的任务与流程。例如 Reviewer 打回一份补丁，就沿着反馈查下去，看谁收到了意见、谁决定重试、什么时候停止。[框架比较](A7-Harness,Loop&Graph-Engineering/29.html)

## 5. 哪些测试能发现书店的运费错误

`calculate_total(items, coupon)` 先用 `Decimal` 累加商品总额，若优惠券是 `SAVE10` 就乘 0.9，再对折后小计做一次 `ROUND_HALF_UP`，保留两位。**用舍入后的小计判断是否满 100 元**，不足收 10 元，空车收零元。数量必须是正整数并排除 `bool`，单价接受十进制字符串、整数或 `Decimal`，拒绝负数、非有限值、浮点数和 `bool`。空车同样要检查非法优惠券。[任务契约](bookstore-agent-harness/TASK.md) · [固定业务测试](bookstore-agent-harness/tests_business/test_bookstore.py)

| 购物车（数量均为 1） | 折后并舍入的小计 | 应收运费 | 正确总额 |
| --- | ---: | ---: | ---: |
| `100`，无券 | 100.00 | 0.00 | 100.00 |
| `99.995`，无券 | 100.00 | 0.00 | 100.00 |
| `111.111`，`SAVE10` | 100.00 | 0.00 | 100.00 |
| `100`，`SAVE10` | 90.00 | 10.00 | 100.00 |

四行最终金额恰好一样，最后一行却走了收费分支。初始代码的 `> 100` 会让前三行得到 110.00，最后一行仍然通过。只测“用了优惠券，总价是 100”无法定位这个缺陷。[初始实现](bookstore-agent-harness/starter/bookstore.py)

**一次候选怎么走。** `LOAD → GENERATE → VALIDATE → APPLY → TEST`。模型只能返回恰含 `path` 和 `code` 两个字符串的 JSON，目标只允许 `bookstore.py`。控制器检查路径、UTF-8 字节长度和 Python 语法，保存本轮候选，再用固定测试验证。Python 引擎测试通过即报 `SUCCESS`。LangGraph 引擎先进入 `WAITING_APPROVAL`，核对 `run_id`、`approval_id`、`code_hash` 和测试产物后才允许本地交付。这个交付步骤写本地目录。[共用运行逻辑](bookstore-agent-harness/harness/runtime.py) · [图与审批](bookstore-agent-harness/harness/graph_engine.py)

默认总预算为 3 个候选，非法候选也占额度。每个候选允许 1 次模型请求重试，相同代码哈希和相同失败摘要累计 2 次触发 `STALLED`。测试限时 20 秒。执行器在受限 Docker 中运行固定命令，采用只读挂载、非 root 用户、禁网、CPU/内存/进程和输出限制。语法检查防止不合语法的候选进入执行，环境隔离限制影响范围，业务断言检查金额。这三项各有作用。[默认配置](bookstore-agent-harness/config.json) · [执行器](bookstore-agent-harness/harness/executor.py)

沙箱也分层次。常规 Linux 容器与宿主共享 Linux 内核。gVisor 用用户态应用内核处理许多系统调用，Firecracker 用 KVM 运行轻量虚拟机。选 E2B、Modal 等托管环境时还要查实际网络、文件挂载和凭据配置，产品名本身无法说明某次运行能访问哪些资源。[沙箱课件](A7-Harness,Loop&Graph-Engineering/32.html) · [gVisor](https://gvisor.dev/docs/) · [Firecracker](https://firecracker-microvm.github.io/)

书店的持久化版本只允许从 **LOAD 已完成、首个 GENERATE 尚未开始**的位置 Fork。子运行获得独立身份，重新测试和审批。Resume 则保留原任务的预算与指纹。课堂学生包里的教师验收数字是历史结果，本次练习要看自己的测试报告。[恢复与分支实现](bookstore-agent-harness/harness/service.py) · [教师历史验收](bookstore-agent-harness/docs/verification-phase3.md)

## 6. 在课程检索实验中，哪段原文能作证

这个项目用普通 Python、课程资料快照和关键词检索。`list_documents` 列可读文档，`search_documents` 找到片段和摘要，`read_document` 才读取完整片段。比如搜“HDFS 副本”，标题含关键词的片段可能排第一。要回答“文件块和副本有何关系”，应读到解释二者关系的正文，再引用那一段。[HDFS 样例资料](course-retrieval-agent/corpus/hdfs_basics.md) · [检索实现](course-retrieval-agent/app/search.py)

1. 三个工具共同应用可信配置的允许集合。`allowed_document_ids: null` 表示可以访问已登记的全部文档，`[]` 表示一份也不可读。读取需用快照中的文档 ID 与片段 ID。
2. `read_document` 成功后，Harness 核对快照、权限和内容，登记 `E1`、`E2` 等证据 ID，保存正文、行号与哈希。搜索摘要只能用于定位。工具反馈进入上下文时仍是资料。
3. 每条实质结论需要引用本次登记的证据。完整回答用 `answered`，一部分能回答就用 `partial` 并列出缺项，完全缺证据就用 `insufficient_evidence`，留下资料缺口。**`COMPLETED` 可以和 `insufficient_evidence` 同时成立**，表示这次查询完成，而且如实报告了缺什么。引用存在还需要检查它是否支持那句话。[工具边界](course-retrieval-agent/app/tools.py) · [答案契约](course-retrieval-agent/app/agent_types.py)

默认上限是 8 个决策轮、10 次额度内工具尝试、每轮 3 次调用、总计 180 秒。已登记的证据和新发现都参与无进展判断。历史回放读取该次保存的 `evidence.json`，即使今天的资料更新了，也能看到当时引用的原句。浏览器刷新可以恢复展示，后端进程中断后无法续跑那次真实任务。[控制循环](course-retrieval-agent/app/agent.py) · [预算](course-retrieval-agent/agent-config.json) · [网页运行说明](course-retrieval-agent/docs/web-architecture.md)

## 7. 怎样做一次可解释的评测

| 运行方式 | 模型回复来自哪里 | 观察结果来自哪里 |
| --- | --- | --- |
| Live | 当前模型 | 真实工具和验证器 |
| Scripted | 预设候选或工具请求 | 真实工具。书店用真实 Docker 测试时要先准备镜像，检索项目读真实课堂资料 |
| 显式模拟 | 预设候选 | 预设观察。适合只看控制流 |
| 历史回放 | 录制的回复 | 录制的观察。书店的 Tape 还可匹配请求并重走控制逻辑 |

书店依赖安装后，在 `A7/bookstore-agent-harness` 中可用 `bookstore-harness scripted --scenario repeated --simulate` 观察停滞，或准备好 Docker 后用 `bookstore-harness scripted --scenario success --engine langgraph` 观察测试后的审批。检索项目在 `A7/course-retrieval-agent` 中运行 `python -m app.cli agent ask 'HDFS 文件块与副本有什么关系？' --mode scripted --scenario single`，跟踪从搜索到登记 E1 的过程。两个项目使用各自的 Python 环境。[书店学生入口](bookstore-agent-harness/STUDENT_START.md) · [检索实验入口](course-retrieval-agent/README.md)

**Pass@k 怎样读。** 对同一题按约定采样 $n$ 个候选，$c$ 个通过。从中不放回地取 $k$ 个，至少一个通过的估计为

$$
\widehat{\mathrm{Pass@}k}=1-\frac{\binom{n-c}{k}}{\binom{n}{k}},\qquad 1\le k\le n.
$$

例如 $n=10,c=2,k=3$，三个都失败的组合有 $\binom{8}{3}=56$ 个，总组合有 $\binom{10}{3}=120$ 个，因此 Pass@3 约为 53.3%。有多道题时先逐题算再平均。若第二个候选看过第一个的失败断言，应另报“给定预算内修复成功”的比例，并记录模型调用、工具次数、延迟与成本。模型没返回的 token 用量应记为未知。[HumanEval 评测实现](https://github.com/openai/human-eval/blob/master/human_eval/evaluation.py)

**自测。** 书店候选已测试通过但仍在等待审批，检索任务已结束但报告资料不足。书店还需要对当前候选作交付决定。检索流程已经完成，缺的是能支持回答的原文。A8 把同样的区分延伸到远端提交、PR 和合并回执。[A8 系统架构与 Capstone](../A8/A8-System-Architecture&Capstone.md)
