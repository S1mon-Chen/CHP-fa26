# A6 Agent 的决策、状态与工作流

“找一本 Orwell 的书，再告诉我库存。”模型可以先决定按作者搜索，读到结果后再决定要不要查某一本。这样根据**实际观察选择下一步**，就是 Agent 在本讲中的作用。宿主限制可用工具和运行时长，业务服务确认写入结果。[SE3353 课件（40 页）](A6-Agent/1.html)

## 1. 什么任务值得让模型决定下一步

| 方法 | 适合什么任务 | 怎样判断有没有进展 |
| --- | --- | --- |
| ReAct | 排查接口 504。先读超时日志，看到连接池等待时间高，再查慢查询 | 工具返回的新证据能缩小原因范围 |
| Plan-and-Execute | 升级 Java 服务涉及依赖、接口和测试。Planner 排子任务，Executor 执行，Replanner 根据实际障碍调整剩余计划 | 每个已完成步骤有产物，未完成步骤有前提和验收条件 |
| Reflexion | 一个候选程序没过空输入用例。Evaluator 给失败输入与断言，Actor 在下一次尝试使用这条经验 | 在同一失败输入上重测，检查是否引入其他退化 |

三种方法可以组合。长任务先列计划，其中一步用 ReAct 查清环境，测试失败后再写入可复用的经验。课件中的 Plan-and-Solve 侧重在提示中先拆题再作答。工程里的 Plan-and-Execute 还要执行工具，并按反馈修改计划。Reflexion 保留的是供后续读取的语言反馈，不涉及更新模型权重。[ReAct](A6-Agent/4.html) · [规划](A6-Agent/5.html) · [Reflexion](A6-Agent/6.html)

课件里的 Brain 决定缺什么信息、下一步做什么，Body 提供对外查询或行动的能力。运行时把**感知、决策、行动、观察**接起来。例如工具返回“工单已建，编号 42”后，才有依据告诉用户工单号。计算优惠、扣减库存等规则明确的动作，可以直接交给业务函数。

## 2. 一次调用的上下文和长期记忆放在哪里

| 对象 | 保存什么 | 什么时候用 |
| --- | --- | --- |
| 模型上下文 | 本轮问题、指令、可用工具和相关材料 | 组装本次模型请求时 |
| 任务状态（State） | 原始请求、证据、草稿、运行状态、计数和回执 | 节点间交接，决定下一步 |
| 检查点（Checkpoint） | 某条线程的状态和执行位置 | 暂停后继续，或查看历史 |
| 跨任务记忆（Store） | 已核实的偏好、事实和经验，带来源与适用范围 | 同一用户下次发起新任务时 |
| RAG 知识库 | 可检索的课程资料、政策或业务文档 | 当前任务需要外部证据时 |

短期状态也能存数据库。长期记忆既可以用向量索引，也可以用键值表。Agent 可通过 MCP 访问工具，通过 RAG 找依据，通过 Skill 读取办理规则。例如处理客服工单时，先查政策是否适用，再通过工具查询当前订单。把某次 504 的原因写进记忆时要记下现场条件，否则下次很容易错套结论。[记忆](A6-Agent/7.html) · [MCP、RAG 与 Skill](A6-Agent/8.html) · [LangGraph 持久化](https://docs.langchain.com/oss/python/langgraph/persistence)

## 3. 用 LangGraph 描述客服邮件的去向

图里有三件事要先写清。**State** 保存字段，**Node** 读状态、做一件事并返回更新，**Edge** 决定下个节点。Reducer 规定同一字段怎样合并更新。例如 `draft` 覆盖旧稿，消息列表可以采用追加规则。使用 `add_messages` 时，同 ID 的消息可以更新。采用追加规则的节点只需返回新增消息，返回整段历史会重复。`TypedDict` 可描述字段，来自用户、模型或外部 API 的值仍要做运行时校验。[节点](A6-Agent/12.html) · [状态](A6-Agent/13.html) · [条件边](A6-Agent/14.html)

客服 Notebook 根据邮件类型和紧急程度分流。

```text
read_email → classify_intent
  ├─ 账单问题或紧急程度 critical → human_review
  ├─ question / feature → search_documentation → draft_response
  ├─ bug → bug_tracking → draft_response
  └─ 其他 → draft_response

draft_response → 高优先级或复杂问题送审，其余进入 send_reply
human_review   → 批准后进入 send_reply，拒绝则结束
```

**账单问题可以跳过起草节点，直接进入人工审阅。** 此时状态里可能还没有 `draft_response`。如果后续代码无条件截取草稿字符串，就会出错。可以先生成草稿再交给人审，或把“分诊确认”和“审阅草稿”设为两个节点。示例的文档检索返回固定规则，工单号写为 `BUG-12345`，`send_reply` 只打印文本。[客服邮件 Notebook](A10%20langgraph_thinkinginlanggraph.ipynb)

条件边只允许跳向已注册的节点。分类未知时给它一个明确的去向。也可以用 `Command(update=..., goto=...)` 在一次返回中更新状态、指定下一步。若同一节点还配置了固定后继，两条路径可能都会运行。`END` 表示图结束，任务是成功、被拒还是失败要另记状态。`recursion_limit` 配在调用配置顶层，限制图执行的 super-step 数。因为并行节点可在同一步内执行，模型调用数、超时和总预算要分别约束。[Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)

### 出错或需要人工输入时

| 情形 | 处理 |
| --- | --- |
| 网络短暂不可用 | 对可以重试的操作退避并限制次数 |
| 工具参数错 | 返回错误字段，让模型修正 |
| 缺订单号或审批 | 保存状态，等用户补充或审批事件到达 |
| 程序错误、状态损坏 | 停止当前动作，保留异常和上下文，供排查 |

Checkpointer 按 `thread_id` 找到原任务。内存 saver 随进程退出而消失，重启后恢复要用持久化存储。下面的审阅节点等待人工决定。假设 `app` 是用 checkpointer 编译的图，条件边只让已获批准的回复进入发送节点。

```python
from langgraph.types import Command, interrupt

def review(state):
    decision = interrupt({"draft": state["draft"]})
    return {"approved": decision["approved"],
            "draft": decision.get("edited_draft", state["draft"])}

config = {"configurable": {"thread_id": "ticket-42"}, "recursion_limit": 20}
# 宿主核实审批人和待审草稿后，使用同一线程恢复
app.invoke(Command(resume={"approved": True}), config=config)
```

动态中断恢复时，节点从头执行，到 `interrupt()` 处才取得恢复值。把发送邮件放在中断前面，恢复后就可能再发一次。静态 `interrupt_before` / `interrupt_after` 常用于调试，在同一配置下用 `invoke(None, config)` 继续。两种恢复方式不可混用。HTTP 服务若要等待数小时审批，可先返回任务号和 `waiting`，回调到达后再恢复。[错误分类](A6-Agent/15.html) · [中断语义](https://docs.langchain.com/oss/python/langgraph/interrupts)

## 4. 三份 Notebook 的阅读入口

| 示例 | 最值得走一遍的路径 |
| --- | --- |
| [计算器 QuickStart](A10%20langgraph_quickstart.ipynb) | `bind_tools()` 将加法、乘法和除法工具的说明提供给模型。`llm_call` 产生调用，`tool_node` 执行，`ToolMessage.tool_call_id` 对回原请求，再回模型。没有工具调用时到 `END` |
| [客服邮件](A10%20langgraph_thinkinginlanggraph.ipynb) | 给同样的邮件分别走普通咨询和账单审阅路径，检查每条路径在审阅时有哪些字段 |
| [综合示例](A10%20langgraph.ipynb) | 对照 Planner/Worker/Critic、Retriever/Reader、Coder/Tester 与角色游戏。检索器按字符串匹配，引用的 `agent.txt` 未随附。Tester 执行后直接结束，图上没有回到 Coder 的修复边 |

QuickStart 用 Graph API 和 Functional API 写了同一个循环。前者用 `for` 依次执行工具，后者先提交工具任务再取回结果。`llm_calls` 在示例里只是计数，要做硬上限还得在路由处检查。综合示例里生成的程序退出码为零，只说明这次进程正常退出，行为还要靠断言验证。

## 5. n8n 书店工作流，按一条请求走

n8n 有两种连线。**主链**传递数据项，走到节点就执行。**AI 子节点**给 Agent 挂载模型、记忆和可选工具。把 HTTP 查询挂成工具，模型可以选择跳过。若业务要求每次都校验，就将校验放在固定流程里。Schedule、Webhook 和 Chat Trigger 分别以时间、HTTP 请求和聊天输入发起执行。[触发器](A6-Agent/23.html) · [Agent 节点](A6-Agent/24.html)

1. `Webhook` 接收 `POST /webhook/booksearch`。例如请求体 `{"Question":"有哪些 Orwell 的书？","sessionId":"class-01"}`。`Edit Fields` 从 `body.Question` 取值，写入 `message`，字段大小写要一致。
2. `Agent` 使用 Ollama `qwen2.5:7b`、Simple Memory 和 MCP Client。相邻两次提问传同一 `sessionId` 才能关联历史。A2 网页只传 `Question`，工作流的缺省表达式会尝试生成新 ID。
3. 工具结果回到 Agent，`Respond to Webhook` 把输出放进 `Answer`。导出文件用 Text 模式拼接形似 JSON 的文本。答案含引号或换行时，手工插值可能产生无效 JSON。稳定接口应让序列化器输出对象。[书店工作流](Demo_%20My%20first%20AI%20Agent%20in%20n8n%20-%20BookStore.json) · [A2 网页源码](../A2/bookmcp/index.html)

**8000 和 8001 为什么容易接错？** 导出的 MCP Client 指向 `127.0.0.1:8001/mcp`。A2 的内存书店显式使用 8001，有 `search_books` 等四个只读工具。A6 自带的书店 README 示例使用 8000，提供按书名或作者查书、查库存、`buy_book`、`restock_book` 等八个工具。实际调的是哪个，由该地址上运行的服务决定。用 `tools/list` 查看工具名即可辨认。[A2 内存书店](../A2/bookmcp/json_mcp.py) · [A6 书店说明](mcp-bookstore/README.md)

A6 的 `buy_book` 校验数量和库存后更新 `data/books.json` 的 `count`，不会创建订单或扣款。文件读改写缺少并发锁和业务幂等，重复购买请求可能重复扣库存。`check_availability` 的数量检查也比购买宽松。联调时可以先调用只读工具验证数据源。[A6 书店实现](mcp-bookstore/src/bookstore_mcp/server.py)

材料中的 A6 服务需要 Python 3.13 或以上。若要让工作流连接 A6 的书店，可在 8001 端口空闲时从仓库根目录启动服务。

```sh
cd A6/mcp-bookstore
uv sync
uv run fastmcp run src/bookstore_mcp/server.py -t http --port 8001
```

若 n8n 在容器里，`localhost` 与 `127.0.0.1` 都指该容器。访问同一 Docker 网络的服务用服务名和容器端口，访问 Docker Desktop 宿主机可用 `host.docker.internal` 并核对服务监听地址。Test URL 要在编辑器打开测试监听，Production URL 要启用或发布工作流。两份导出 JSON 都标为 `active: false`。[部署与 Webhook](A6-Agent/29.html)

## 6. 两个专家怎样把结果交给同一个汇总节点

分级分析工作流由定时器触发。`Index Expert` 用 HTTP 工具取 `BTCUSDT` 的 24 小时行情，`Ser Expert` 用搜索工具取新闻并生成情绪评分。两条分支都会产生名为 `output` 的字段，先分别改名为 `tech_result` 和 `ser_output`，再用 `Merge` 按位置合并。`Policy Agent` 读取这两个字段产生汇总。若扩展为多品种、多时间点，按业务键配对可以避免一边少一条时把两份不同对象的报告拼在一起。[导出工作流](Quan%20Expert.json)

汇总文本走两条主链。一条直接把全文发给 `POST /api/message`，另一条经 `Basic LLM Chain` 提取 `BUY`、`SELL`、`HOLD` 之一，再将结果发给同一接口。Express 服务监听 3000 端口，通过 WebSocket 广播给已连接的浏览器。这里展示的是消息传递，没有交易下单节点。HTTP 成功也没有证明每个浏览器都收到，示例没有送达确认或断线补发。[WebSocket 服务](websocket-app/server.js) · [展示页](websocket-app/index.html)

调度时间、字段名和分支执行顺序都能在导出文件中核对。

- 手册用“每小时”举例，JSON 选的是 `minutes`。手册一处写 `tech_output`，实际汇总表达式读取 `tech_result`。[搭建手册](Session%203%20-%20Agent%20指导手册.pdf)
- `Merge` 表达两路依赖已汇合。导出配置的 `executionOrder: "v1"` 按分支顺序执行，画布上的分叉不足以证明模型同时运行。[n8n 分支执行顺序](https://docs.n8n.io/flow-logic/execution-order/)
- 提示词要求保存反思或返回指定枚举，图里却没有相应的持久化写入或严格枚举校验。确认这两项能力，要找存储节点和解析代码。展示服务的入口是 `node server.js`，依赖可在 `A6/websocket-app` 下用 `npm ci` 安装。[服务配置](websocket-app/package.json)

## 7. LangGraph、n8n 和 Spring AI 如何配合

| 组件 | 在客服工单案例里负责什么 |
| --- | --- |
| n8n | 接 Webhook、转换字段、调用服务、通知结果。固定检索可放主链，按需检索可挂工具 |
| LangGraph + FastAPI | 将分类、检索、草拟、审阅写成有状态的图，由 HTTP 端点 `/query` 接收请求。长任务返回任务号与可查询状态 |
| Spring AI 与业务 Service | `ChatClient` 组织模型调用，Advisor 可加入检索或记忆，注册的工具把业务请求交给已有 Service，后者落实授权、事务并返回回执 |

三者可以分别使用。若跨语言组合，Java 与 Python 服务之间需要真实的 HTTP/MCP 请求、明确的字段和错误语义。第 18 页接口只返回 `draft_response`，第 20 页的客户端示例却还读取 `status` 和 `classification`，联调前应核对两端契约。第 36～38 页画的是综合方案，本目录提供的是上面可分别阅读的 Notebook 和工作流。[HTTP 入口](A6-Agent/18.html) · [联调示例](A6-Agent/20.html) · [综合架构](A6-Agent/36.html)

**自测。** 一个工单节点返回 HTTP 200，并写“已退款”。怎样检查？先查可信业务服务有没有创建退款记录和回执，再查图是否走过审批与执行节点。若只走了生成回复的节点，200 只能证明这次 HTTP 请求收到了响应。下一讲用 Harness 把这些检查写进运行流程。[A7 智能体运行与验证](../A7/A7-Harness,Loop&Graph-Engineering.md)
