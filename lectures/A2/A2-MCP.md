# A2 模型上下文协议（MCP）

用户问“书店还有几本《动物农场》？” 模型可以理解书名，库存却在书店系统里。**MCP 约定了应用怎样发现书店的查询工具、传入参数、取回结果。** 书店仍然负责查数和鉴权。本讲的协议细节按 MCP 2025-06-18 规范核对。[SE3353 课件（46 页）](A2-MCP/1.html)

## 1. 一次查询里有谁

| 参与者 | 库存查询里做什么 |
| --- | --- |
| Host（宿主应用） | 接收问题，管理模型、上下文和工具权限，决定向哪个服务发出调用 |
| Client（协议客户端） | 在宿主内维护与一个 Server 的连接，协商能力，收发协议消息 |
| Server（服务端） | 公布可用能力，检查访问权限，运行查询并返回业务结果 |

一个 Host 可以为书店和天气服务分别建立 Client，远程 Server 也可以服务多个客户端。假设有 $N$ 个宿主、$M$ 套业务系统，两两定制最多需要 $N\times M$ 组适配。采用共同协议后，各宿主实现客户端，各系统提供服务端，适配工作接近 $N+M$ 份。每套系统的账号、权限和业务字段仍需单独对接。[参与者与架构](A2-MCP/6.html)

A1 的 **Function Calling** 让模型表达“调用 `search_books`，参数是 `Orwell`”。**MCP** 把这项请求送到正确的书店服务。**ReAct** 描述拿到结果后如何决定下一步，例如直接回答库存，或请用户在两本同名书中选一本。[A1 指令工程](../A1/A1-Prompt.md)

## 2. 先连通，再协商，再调用

| 传输 | 怎样收发消息 | 常见的排错入口 |
| --- | --- | --- |
| STDIO | Client 启动子进程，通过标准输入和标准输出交换逐行协议消息 | 检查启动命令、工作目录和环境变量。调试日志写 `stderr`，普通 `print` 混入 `stdout` 会破坏消息 |
| Streamable HTTP | Client 向一个 MCP 端点发请求，服务端可以返回普通 JSON 或 SSE 事件流 | 检查端点、HTTP 状态和响应类型。本地 JSON 书店使用 `/mcp` |
| 旧式 HTTP + SSE | 客户端通过 SSE 长连接接收事件，向服务端指定的另一个端点发消息 | 对接旧实现时确认传输方式。SSE 只负责从服务端推送事件 |

传输负责送达，JSON-RPC 2.0 规定消息长什么样，工具或资源决定要办理哪件事。切换传输通常可以复用业务代码。[传输规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)

一次新连接要先完成握手，再开展业务。

1. Client 发 `initialize`，包含支持的协议版本、客户端能力和实现信息。
2. Server 返回协议版本、服务端信息及能力。Client 检查能否使用该版本，兼容才继续。
3. **Client 发 `notifications/initialized`**，然后才进入正常操作。课件第 11 页在这里写“Server 确认配置”，读时留意真正发就绪通知的是 Client。
4. Server 声明了工具能力，Client 才用 `tools/list` 发现工具，再用 `tools/call` 发送参数。结束会话时由底层传输关闭，例如 STDIO 客户端可以关闭子进程的输入流。课件图里的 `shutdown`、`exit` 在这一版规范中都没有对应的通用 RPC。[生命周期课件](A2-MCP/11.html) · [生命周期规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle)

**能力声明决定可以尝试哪些交互。** 例如 `tools.listChanged` 为真时，工具列表变化可触发 `notifications/tools/list_changed`，客户端收到后重新列举。`resources.subscribe` 则允许客户端订阅一个资源，收到 `notifications/resources/updated` 后可以重读该 URI。谁有权读这份数据，仍由服务端判断。[工具规范](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) · [资源规范](https://modelcontextprotocol.io/specification/2025-06-18/server/resources)

### 用 ID 读懂 JSON-RPC

下面这条请求调用书店的库存查询工具。

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"search_books","arguments":{"query":"Orwell"}}}
```

`method` 是协议方法，`params.name` 才是业务工具名。响应带回同一个 `id`，用 `result` 或 `error` 表示结果。多条请求同时在途时，靠 ID 配对。通知没有 `id`，接收方也不回响应。进度与跨服务追踪另有各自的标识。

若这个服务选择返回文本，按协议可这样回答同一条请求。`id: 7` 关联网络请求，`14` 才是读者要的库存。

```json
{"jsonrpc":"2.0","id":7,"result":{"content":[{"type":"text","text":"Animal Farm，库存 14 本"}],"isError":false}}
```

| 收到的信号 | 含义 | 该查什么 |
| --- | --- | --- |
| JSON-RPC `error` | 请求在协议层出错 | `-32700` 解析失败，`-32600` 请求无效，`-32601` 方法不存在，`-32602` 参数无效，`-32603` 内部错误。`-32099` 至 `-32000` 预留给服务端错误 |
| `result.isError: true` | 工具报告执行失败 | 看业务错误码和下游状态。例如数据库暂时不可用，应告知“查询失败” |
| 成功结果中 `books` 为空 | 查询执行完毕，没有匹配项 | 检查关键词或换一种查法。只有确认查询成功时才能这样解释 |

工具可以通过 `content` 返回文本等内容，也可在 `structuredContent` 放入结构化结果。服务端若声明了 `outputSchema`，结构化结果要符合它。宿主就可以直接读取 `count`，省去从“还剩 14 本”里抽取数字这一步。[JSON-RPC 课件](A2-MCP/10.html) · [工具结果与错误](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)

长任务由请求方在 `_meta` 中给出 `progressToken`，接收方可用 `notifications/progress` 回报进度。`progress` 有了对应 `total` 才能换算百分比。协议日志的方法名是 `notifications/message`，进程自己的启动日志可以走 `stderr`。[进度](https://modelcontextprotocol.io/specification/2025-06-18/basic/utilities/progress) · [日志](https://modelcontextprotocol.io/specification/2025-06-18/server/utilities/logging)

## 3. Resource、Tool 和 Prompt 怎么选

| 用户意图 | 原语与方法 | 服务端返回什么 |
| --- | --- | --- |
| 阅读某位学生的成绩单 | **Resource**。用 `resources/templates/list` 找到 `grades://{student_id}`，用 `resources/read` 读取具体 URI。固定资源可用 `resources/list` 列出 | 一份可寻址的报告，可以带 `mimeType` 和正文 |
| 找出某时段能容纳 40 人的教室 | **Tool**。`tools/list` 发现 `find_rooms`，`tools/call` 传入筛选条件 | 本次检索或计算的结果。只读搜索、修改记录都可以设计为 Tool |
| 按某门课的要求生成复习提纲 | **Prompt**。`prompts/list` 发现模板，`prompts/get` 带参数取模板 | 组装好的提示消息。Host 决定何时交给模型 |

通常由应用选择上下文、模型建议工具、用户选择提示模板，宿主也可以设计其他交互。若服务公布成绩 URI 模板，客户端可据此构造地址。要知道有哪些学生可读，还要查询具体资源并检查权限。知道 URI、符合参数类型、获准读成绩是三件需要分别检查的事。[Resources](A2-MCP/14.html) · [Tools](A2-MCP/16.html) · [Prompts](A2-MCP/19.html)

## 4. Python 与 Java 怎样接入业务

**Python / FastMCP。** 在课件使用的独立 `fastmcp` 包中，`@mcp.tool()` 注册函数，`@mcp.resource("grades://{student_id}")` 把 URI 参数交给读取函数，`@mcp.prompt()` 注册模板。用类型、枚举和 `Field(description=...)` 写清单位及必填项。`find_rooms` 的容量可以规定为正整数，楼栋是否存在、用户能否查看则在业务层验证。用 `uv init` 建项目，`uv add fastmcp` 声明依赖，`uv run main.py` 在项目环境启动。[Python 示例](A2-MCP/23.html) · [参数说明](A2-MCP/24.html)

下面用两间演示教室说明 `tools/list` 与 `tools/call` 的区别。列举操作可看到函数名、说明和参数范围。调用 `find_rooms(min_capacity=40)` 才会得到 `["302"]`。

```python
from typing import Annotated
from fastmcp import FastMCP
from pydantic import Field

mcp = FastMCP("DemoRooms")
rooms = {"301": 30, "302": 50}


@mcp.tool()
def find_rooms(
    min_capacity: Annotated[int, Field(ge=1, description="最少座位数")],
) -> list[str]:
    """在演示教室清单中，按最低容量筛选房间。"""
    return [room for room, seats in rooms.items() if seats >= min_capacity]


if __name__ == "__main__":
    mcp.run()
```

这个例子只筛容量。要完成课后“查询实时空闲教室”的要求，还要读取对应时段的占用数据。[FastMCP 工具声明](https://gofastmcp.com/servers/tools)

长查询用异步驱动并 `await`，等待数据库时，事件循环才能去处理其他请求。如果在 `async def` 里直接调用同步驱动，执行它的线程仍会阻塞。先单测查询逻辑，再用 Inspector 验证握手、能力列表、合法调用和错误返回，最后连上实际 Host。官方 Inspector 的启动入口是 `npx @modelcontextprotocol/inspector`。[异步 I/O](A2-MCP/25.html) · [Inspector](https://modelcontextprotocol.io/docs/tools/inspector)

**Java / Spring AI。** 仓库天气示例使用 Java 17、Spring Boot 3.5.6 和 Spring AI BOM 1.0.3。`WeatherService` 用 `@Tool` 描述方法，用 `@ToolParam` 说明州代码。应用中的 `MethodToolCallbackProvider.builder().toolObjects(weatherService).build()` 将这个 Bean 注册为工具。读示例时沿这条注册路径找实现，课件其他页的 `@McpTool` 属于另一套写法。[依赖版本](se3353_a7_mcp/pom.xml) · [注册入口](se3353_a7_mcp/src/main/java/org/sjtu/se/se3353_a7_mcp/Se3353A7McpApplication.java)

`getWeatherForecastByLocation` 先用经纬度查 `/points/{latitude},{longitude}`，再访问响应里给出的预报地址。`getAlerts("NY")` 按两字母州代码查预警。这里用的是同步 `RestClient`。`contextLoads()` 能检查 Spring 上下文加载。要检验天气查询本身，还需覆盖下游超时、字段缺失和结果格式。本地进程由 Host 用命令和参数拉起，打包成 JAR 时检查 Java 版本、产物路径和 STDIO 日志，并按宿主要求放置配置文件。[天气服务](se3353_a7_mcp/src/main/java/org/sjtu/se/se3353_a7_mcp/WeatherService.java) · [进程配置](se3353_a7_mcp/src/main/resources/application.properties)

## 5. 书店网页的答案究竟从哪里来

| | 内存版 | MySQL 版 |
| --- | --- | --- |
| 数据与端点 | 程序写入 10 种书，合计 108 本。显式使用 `8001/mcp` | 查询 `bookstore.book`。启动提示为 `8000/mcp`，端口取框架默认值 |
| 提供的工具 | `search_books`、`get_all_books`、`get_book_by_id`、`get_total_count` | `search_books`、`get_all_books` |
| 搜索范围和字段 | 按书名或作者搜索，返回 `title`、`count` | 搜书名、作者、类型、简介，返回 `name`、`inventory` |

在内存版中，`search_books("Orwell")` 对应 `Animal Farm`，`count` 为 `14`。两种实现用了同一个工具名，客户端若硬编码 `inventory` 就读不到内存版的库存。多 Server 聚合时，用稳定映射区分来源，再按业务需要统一字段。MySQL 版参数化查询使用 `%s` 绑定值，但查询异常和确实无匹配都会返回空列表，这是值得单测的差别。[内存服务](bookmcp/json_mcp.py) · [MySQL 服务](bookmcp/hybrid_mcp.py)

网页和 Agent 之间的一段实现在 **A6 的 n8n 导出文件**中。一次查询会经过下面几步。

```text
网页 POST /webhook/booksearch，发送 {"Question":"Orwell 的书有几本？"}
  → n8n 的 Edit Fields 读取 body.Question，映射到 message
  → Agent 获得模型、记忆和 MCP Client，可调用 127.0.0.1:8001/mcp
  → Respond to Webhook 把模型输出放进 Answer
  → 网页解析并显示
```

按 A2 启动脚本的端口分配，这个工作流连的是内存版，尽管网页写着“数据来自数据库”。如果在 8001 启动了其他书店服务，就以 `tools/list` 和实际返回字段辨认。启动脚本负责两个 Python 服务与静态网页，n8n 需要另行运行。导出的工作流标记为 `active: false`。生产 Webhook 要启用相应工作流，测试地址另行监听。页面若能打开却收不到答案，先查 5678 的 Webhook，再从 n8n 所在环境检查 8001。[网页](bookmcp/index.html) · [启动脚本](bookmcp/start_servers.sh) · [n8n 书店工作流](../A6/Demo_%20My%20first%20AI%20Agent%20in%20n8n%20-%20BookStore.json)

复现实验还要核对两处材料。Python 清单未列全 `fastmcp` 和 `pydantic` 等实际导入项。初始化 SQL 会重建书表，应在教学数据库运行。真实服务用限定权限的账号，通过配置提供凭据，并明确区分“无结果”“无权限”和“依赖不可用”。[依赖清单](bookmcp/requirements.txt) · [建库脚本](bookmcp/setup_bookstore.sql)

## 6. 实验怎样验收

- **教务系统。** 用 FastMCP 实现查课表 `get_schedule`、查空教室 `find_rooms`、读取成绩单 `student_grades`。用异步 I/O 访问数据，给参数写明含义。分别测试正常学生、无课、学生不存在和无权查看。文件资源还要验证解析后的路径归属，并限制进程可读范围。[实验一](A2-MCP/44.html)
- **旧 API 接入。** 通过 Spring DI 或 `@Import` 引入已有 Service，把查询用户状态或重置密码包装为工具。业务层保留原有授权、事务和审计。写操作记录目标与结果，超时后先查执行状态。最后让 Host 启动服务，实际完成一次发现和调用。[实验二](A2-MCP/45.html)
- **用 AI 辅助实现。** 提供项目锁定的版本、已有 Service、工具签名和验收样例。用请求关联信息串起 Host、Server 和下游，记录工具名、耗时及结果。这样能分辨失败发生在模型选工具、协议传输还是数据库查询。[监控](A2-MCP/37.html) · [协作开发](A2-MCP/41.html)

**自测。** 网页显示“没有 Orwell 的书”，你先看哪里？先确认 Agent 实际调用了哪个 Server、传了什么参数，再检查工具原始结果。内存版应找到一种书，库存为 14 本。若调用 MySQL 版，空列表还可能来自数据库故障。
