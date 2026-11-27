# A4 Agent Skill 与工具调用

用户说“帮我退 100 元”。金额已经有了，还需要知道退哪笔订单、谁有权申请，以及这笔钱是否可退。**Skill 写办理流程，Tool 执行其中一个动作。** 在本章的退款示例里，工具最后返回 `PENDING_APPROVAL`，这时能告诉用户的是“已创建待审批提案”。[SE3353 课件（40 页）](A4-Skill/1.html)

## 1. 技能包里放什么

课件有时把一个原子工具也叫 Skill。读材料时看它交付什么即可。`create_refund_proposal` 接收参数、创建提案，是一个 Tool。“处理退款申请”需要核对政策、补齐资料、调用工具和解释结果，可以写成技能包。Function Calling 是模型表达调用意图的接口，MCP 让宿主能够发现并调用另一个服务提供的工具。[工具契约](A4-Skill/11.html) · [A2 MCP](../A2/A2-MCP.md)

```text
refund-assistant/
├── SKILL.md         适用场景、必填信息、办理步骤、成功和失败的示例
├── references/      会员政策、币种规则、接口说明
├── scripts/         可以重复执行的校验程序
└── assets/          输出模板等静态文件
```

`SKILL.md` 开头的 YAML 至少写 `name` 和 `description`。描述要帮助模型区分相近请求。例如“创建待审批退款提案，适用于已有订单的退款申请”能把它与“查询退款进度”区分开。宿主先读名称和描述，选中后再读正文，到某一步才加载政策、脚本或模板，这叫**渐进加载**。强制额度和权限检查写入业务服务，每次执行都会经过它们。[技能包规范](https://agentskills.io/specification) · [本地模板](skills/template/SKILL.md) · [渐进加载图解](Agent_Skills_Engineering.pdf) · [技能包案例](Agent_Skills_The_New_Programming_Standard.pdf)

## 2. 从函数签名到真正可执行的调用

工具需要可区分的名字、适用说明、输入字段、单位、输出和副作用。比如天气预报的 `location` 是城市，`days` 是 1～7 的整数，`data_type` 可以限定为 `realtime` 或 `forecast`。`required` 指定必须出现的字段，枚举限制取值，`additionalProperties: false` 拦截多余字段。可省略与允许显式传入 `null` 是两种约定。[参数定义](A4-Skill/5.html)

第 17 页的装饰器用 `inspect.signature()` 读取参数名、类型和默认值，结合函数说明构造 Pydantic 模型，再导出 JSON Schema，并把名字与实际函数一起放入注册表。这样给模型看的签名与宿主执行的签名可以来自同一份定义。`Field(description=...)` 解释字段，校验器执行具体检查。受约束解码可以在生成时逐步屏蔽不合法的 token（logit masking）。例如，当前位置只能填枚举时，生成器只允许能接成合法枚举值的 token。合法金额仍可能超过这笔订单的可退余额。[约束解码](A4-Skill/6.html) · [装饰器](A4-Skill/17.html)

同一份 Pydantic v2 定义可以拿来描述天气参数，也可以在执行前校验它们。

```python
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field


class WeatherInput(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", str_strip_whitespace=True)

    location: str = Field(min_length=1, description="城市名称")
    data_type: Literal["realtime", "forecast"]
    days: int = Field(default=1, ge=1, le=7)


schema = WeatherInput.model_json_schema()
args = WeatherInput.model_validate({"location": "上海", "data_type": "forecast"})
```

这里 `args.days` 为 `1`。若 JSON 将 `days` 设为 `8` 或 `null`，或把城市名写成纯空白，校验会失败。运行时仍要检查天气数据源是否实际提供了请求的天数。[参数校验课件](A4-Skill/16.html)

以一次查库存为例，Chat Completions 风格的调用与结果靠同一个 ID 配对。

```json
[
  {"role":"assistant","tool_calls":[{"id":"call_01","type":"function","function":{"name":"query_stock","arguments":"{\"sku_id\":\"SKU-A\"}"}}]},
  {"role":"tool","tool_call_id":"call_01","content":"{\"quantity\":42}"}
]
```

1. 宿主将工具定义与用户任务交给模型，模型返回调用 ID、名字和参数。宿主只分派已注册工具。
2. 宿主解析参数，检查类型、业务条件和调用者权限，再执行。结果附原调用 ID 回传，模型随后可以继续调用或回答。
3. 若一次返回多个调用，分别关联结果。两次独立查询可以并行。第二步若需要第一步产生的订单号，就得等它返回。并行后工具等待时间接近最慢的一项，还要计入调度、限流和模型调用时间。

不同 API 的消息结构各异，例如 Claude 用 `tool_use` 和 `tool_result` 内容块。适配时要保留调用与结果的对应关系。`tool_call_id` 用于一次协议交互，跨轮重试同一笔业务操作还需要稳定的业务幂等键。[消息角色](A4-Skill/7.html) · [并行调用](A4-Skill/8.html) · [协议适配示例](A4-Skill/4.html)

## 3. 退款流程里用到的六种设计方法

| 方法 | 放到退款场景里怎么做 |
| --- | --- |
| 单一职责 | 分开查订单、核可退额度、建提案。必须一起提交的修改放在同一业务操作里 |
| 幂等 | 同一次申请重试时沿用业务请求号，服务端按请求号和参数原子去重，返回原提案 |
| 槽位填充（Slot Filling） | 已知金额就只追问订单号和原因。保存已知字段，用户补充后重新校验 |
| 人工介入（HITL） | 先建提案，审批人看到具体订单、金额和版本。批准后才执行，拒绝或过期则停止 |
| 上下文感知 | 从登录会话取得用户和租户，以可信身份核验订单归属。将用户说的“昨天”按业务时区解析 |
| 组合 | 用程序衔接查询、检查、提案和审批，每一步记录实际状态，失败时能指出卡在哪一步 |

一次完整办理可能依次经过 `PENDING_APPROVAL`、`APPROVED`、`SUCCEEDED`。批准后执行也可能失败。退款金额若从 100 元改为 300 元，要用新提案内容核验授权。业务上的“先提案、再审批”与数据库的两阶段提交协议解决不同问题。[写操作与审批](A4-Skill/25.html) · [下一讲的模式组合](../A5/A5-Skill-Pattern.md)

工具多时，先按任务检索相关工具说明，再把入选工具的完整 Schema 交给模型。评估这种 **RAG-over-Tools** 要看正确工具有没有进入候选集。查退款政策时，检索对象换成业务文档，评估的是原文能否支持决定。[动态加载工具](A4-Skill/18.html)

## 4. 执行失败后，什么信息能帮下一步

| 发生了什么 | 该怎么处理 |
| --- | --- |
| 用户漏了订单号，或模型填错枚举 | 返回缺失或不合法的字段与允许值，已有信息继续保留 |
| 金额超过可退余额，或当前用户无权操作 | 说明业务限制或权限结果，终止这次写入 |
| 只读查询遭遇短时限流 | 在剩余时间和次数内退避重试，必要时标明使用了哪份降级数据 |
| 写请求超时 | 用原业务请求号查询结果。服务端可能已经写成，直接再建会产生第二份提案 |
| 工具抛出异常或输出十万行日志 | 返回错误类型、位置、退出状态、关键日志和完整记录位置，隐去无关个人信息和凭据 |

宿主保存失败调用和响应，下一轮模型才知道要改哪个参数。还要记录这次是否真有重试、工具是否完成、返回的是实测值还是模拟值。课件第 33 页的递归示例会重新创建消息列表，只处理第一个调用，适合拿来检查“历史是否保留、多个结果是否都回传”。[错误反馈](A4-Skill/32.html) · [纠错循环](A4-Skill/33.html) · [日志裁剪](A4-Skill/34.html)

**副作用决定在哪里运行。** 只读查询也要限制可读范围。运行代码或 shell 时，执行器控制工作目录、文件挂载、网络、资源配额和超时。普通子进程沿用宿主的许多权限，容器和微虚拟机可以提供更强的隔离。取消本地等待后还要确认后台工作是否停止。网页、代码和工具返回的文字都按数据处理，凭证留在实际访问服务的一侧。[执行隔离](A4-Skill/22.html) · [超时](A4-Skill/27.html) · [工具结果中的注入](A4-Skill/29.html)

**预演和恢复有明确边界。** 例如审查一个数据库查询改动，可以先用只读账号看 `EXPLAIN`，解析源码，在独立工作区试补丁、跑测试，再决定是否应用。`EXPLAIN ANALYZE` 可能实际执行语句。数据库事务只能回滚事务内的改动，已发出的外部请求需要查询或补偿。记录每一步的实际结果，才能判断该恢复文件、撤销事务还是重试查询。[预演与回滚](A4-Skill/26.html) · [SQL 审计与补丁案例](A4-Skill/37.html)

## 5. 两套本地示例各能证明什么

### 小示例 `skill_sample`

`main.py` 直接调用天气和支付工具。`antigravity.py` 从工作目录向上查找 `.agent/skills`，动态加载工具模块，再调用 `execute(parameters)`。加载器没有读取 `info.md`。Ollama 对话程序 `agent_chat.py` 手写工具 Schema，执行一轮后让模型总结结果。第二次模型请求没有继续提供工具集。[直接调用入口](skill_sample/main.py) · [加载器](skill_sample/antigravity.py) · [对话入口](skill_sample/agent_chat.py)

- **天气。** 工具检查地点字段、天数和数据类型，访问天气服务时设 5 秒超时。网络失败时它会返回标有 `[Mocked]` 的随机数据，外层状态仍可能是 `Executed_Success`。作答应保留“模拟数据”的说明。[天气工具](skill_sample/.agent/skills/weather_forecast/weather_tool.py)
- **支付。** 金额上限为 500，同一 `request_id` 再次提交时从进程内字典返回 `Idempotent_Skip`。示例没有实际扣款。重启会丢记录，同时到达的请求也缺少原子去重。用同一流水号改金额，还应检查参数冲突。金额字段宜用定点数并拒绝非有限值。[支付工具](skill_sample/.agent/skills/safe_payment/safe_payment_tool.py)

### 退款示例 `largeskill`

读 `FinancialAgentOrchestrator.execute_workflow_stream()`，按顺序找定位检查、澄清、查库存、500 元额度检查和创建提案。流程顺序由 Python 决定，模型参与生成追问和解释异常。界面里的“已检索政策”是预写事件，额度 `500.0` 直接写在代码里，用户补充的回答也是固定文本。异步生成器里调用的子工具含同步 `time.sleep()`，会阻塞它所在的线程。[编排器](largeskill/.agent/skills/commerce_refund_skill/core/agent_orchestrator.py) · [界面](largeskill/app.py)

**读三次调用，就能检验幂等。** 对同一新键，第一次调用把键放入 `_RETRIED_REQUESTS` 并模拟超时。第二次和第三次都能成功，却会得到两个不同的 `proposal_id`。这个集合只记录“是否触发过第一次故障”，没有保存已建提案。返回 `PENDING_APPROVAL` 后，样例中也没有持久化审批队列或实际退款。若要保证只建一单，需要存储“请求号、参数摘要、状态、既有提案号”，并在并发请求时原子处理。[模拟子工具](largeskill/.agent/skills/commerce_refund_skill/tools/sub_tools.py)

从仓库根目录进入任一示例即可找到其入口。简单示例用 `cd A4/skill_sample` 后运行 `python3 main.py`。退款示例用 `cd A4/largeskill`，再运行 `PYTHONPATH=.agent/skills python3 -m commerce_refund_skill.core.agent_orchestrator`。要看页面，同目录用 `PYTHONPATH=.agent/skills python3 -m streamlit run app.py`。模型分支使用本地 Ollama，部分失败会转入模拟流程。[退款示例说明](largeskill/README.md)

## 6. 实训和验收

实训可以从一对易混请求开始，如“兑换货币”和“求硬币面积”。写清各自的触发条件，再加入无需工具、缺参数、超限和重复提交的样本。对照运行前后的工具选择与业务状态，单看回复是否流畅看不出误调用。

| 检查项 | 一个可判定的例子 |
| --- | --- |
| 工具选择 | 明确哪些工具可以用、哪些应保持沉默。Precision 看选出的工具有多少正确，Recall 看应选的工具找全了多少，$F_1=2TP/(2TP+FP+FN)$ |
| 参数与首次成功率 | 分开统计参数是否合法、对象和单位是否选对。Pass@1 的通过条件可定义为第一次完整尝试建成正确提案 |
| 重试与审批 | 模拟响应丢失后重发同一申请，只应留下一个提案。拒绝审批后，实际执行次数应为零 |
| 成本与用时 | 对同一任务统计模型轮次、token、工具等待和总耗时，并记录是否用了降级数据 |

一道请求如果本来就无需工具，正确直答应单独计分。第 36 页以参数精确匹配示范 Pass@1。把成功标准定为办理退款时，还要核对提案数量、金额、审批状态以及用户实际收到的回复。[工具评测课件](A4-Skill/36.html)
