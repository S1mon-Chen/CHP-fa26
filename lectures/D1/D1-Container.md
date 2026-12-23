# D1 容器（Container）

[配套的 Spring Boot 工程](se3353_23_dockerwebsample/)默认监听 `8080`，为什么 [PPT 第 58 页](23-virtualization.pptx)访问 `localhost:9000/greeting` 也能得到 `Hello World!`？因为 **`9000` 是宿主机接收请求的端口，`8080` 是容器里应用监听的端口**。再启动一个相同的容器，它也可以监听 `8080`。如果把两个应用放进同一个 Kubernetes Pod，这样做就会发生端口冲突。

[讲义大纲](D1-Container/1.html) · [学习目标](D1-Container/2.html) · [Java 示例](#2-在-docker-中运行-spring-boot-示例) · [进程隔离](#3-namespace-隔离了什么) · [资源配额](#4-怎样读懂-cgroups-v2-的配额与事件) · [镜像分层](#5-镜像分层与写时复制) · [Dockerfile](#6-用-dockerfile-构建-todo-应用) · [持久化](#7-换掉容器后怎样保留数据) · [网络](#8-从宿主机端口到容器网络) · [Compose](#9-用-compose-编排-todo-和-mysql) · [运行时与 Pod](#10-从-oci-运行时到-kubernetes-pod) · [课后题](#11-课后思考与实验自检)

## 1. 从镜像到容器

只把 JAR 复制到另一台机器，还得在目标机准备合适的 Java 运行环境。**镜像**（Image）把程序、运行时、所需的用户态库和默认启动配置放在一起。**容器**（Container）是从镜像创建的实例，有自己的标识、运行配置和可写层。一个镜像可以创建许多容器，停止的容器也可以再次启动。[交付与环境一致性](D1-Container/3.html) · [原始 PPT，第 3–7 页](23-virtualization.pptx)

假设有 $M$ 种应用、$N$ 种部署环境。逐对编写安装脚本要处理 $M\times N$ 种组合。采用统一镜像格式后，每种应用打包一次，每种环境适配容器运行时一次，适配工作可近似看成 $M+N$。这只是分工模型。仍要核对 CPU 架构、内核能力、外部数据库和部署配置。

| 比较项 | 虚拟机（VM） | 常规 Linux 容器 |
| --- | --- | --- |
| 隔离边界 | Hypervisor 提供虚拟硬件，客户机启动自己的内核 | 宿主内核直接调度应用进程，按进程组隔离和限额 |
| 启动工作 | 引导客户机操作系统，再启动服务 | 准备根文件系统和隔离环境，再启动服务 |
| 多开一个实例 | 还要负担一个客户机内核及系统服务 | 可共享只读镜像层，仍要为应用进程、JVM 堆等分配内存 |
| 适合的需求 | 运行不同内核，或加强租户间隔离 | 快速复制同一服务，独立发布各组件 |

一台虚拟机里也可以跑很多容器。例如 macOS 上的 Docker Desktop 通过 Linux 虚拟机运行 Linux 容器，容器共享的是这台虚拟机的内核。下文提到的 `/proc`、cgroup 文件和 Linux 网桥都在 Linux 一侧。[VM 与容器](D1-Container/4.html) · [Docker Desktop 网络架构](https://docs.docker.com/desktop/features/networking/)

### 一条 Docker 命令操作的是哪个对象

Docker 采用客户端与服务端架构。命令行和 IntelliJ IDEA 都可以作为客户端，通过 API 请求 Docker 守护进程 `dockerd` 管理镜像、容器、网络和卷。Registry 是分发镜像的服务，如 Docker Hub。同一个标签（Tag）可以先后指向不同版本，摘要（Digest）则标识确定的内容。[原始 PPT，第 6、12–14、47–49 页](23-virtualization.pptx)

| 操作 | 发生了什么 |
| --- | --- |
| `docker build -t todo:v1 .` | 以当前目录为构建上下文，构建镜像并打标签 |
| `docker tag todo:v1 user/todo:v1` | 给同一镜像加一个引用，`user` 代表自己的仓库命名空间 |
| `docker push user/todo:v1`、`docker pull user/todo:v1` | 前者将镜像推送到有写权限的仓库，后者从仓库拉取镜像 |
| `docker run -d todo:v1` | 默认在本地缺少镜像时拉取，创建并启动**新容器** |
| `docker stop`、`docker start` | 停止或再次启动**原容器**，沿用其配置和可写层 |
| `docker rm` | 删除已停止的容器及其可写层。镜像和命名卷各有独立的生命周期 |

假如把修改过的代码重新构建为 `todo:v1`，旧容器仍引用原来的镜像。`docker restart` 也不会换成新代码。发布时需要从新镜像创建实例，保留旧版本的标签或摘要便于回滚。可以用 `docker ps -a` 看包括已退出实例在内的容器，用 `docker image ls` 看本地镜像。[Docker 容器运行与存储](https://docs.docker.com/engine/containers/run/)

## 2. 在 Docker 中运行 Spring Boot 示例

[启动类](se3353_23_dockerwebsample/src/main/java/org/se/reins/se3353/se3353_23_dockerwebsample/Se335323DockerwebsampleApplication.java#L6-L11)启动应用，[Greeting.java](se3353_23_dockerwebsample/src/main/java/org/se/reins/se3353/se3353_23_dockerwebsample/Greeting.java#L6-L11)将 `GET /greeting` 映射到返回 `"Hello World!"` 的方法。[application.properties](se3353_23_dockerwebsample/src/main/resources/application.properties) 为空。在未通过环境变量等方式覆盖默认配置时，内嵌 Web 服务器监听 `8080`。

[项目的 pom.xml](se3353_23_dockerwebsample/pom.xml#L5-L43) 使用 Spring Boot 3.2.0、Java 17 和 `spring-boot-maven-plugin`，并把 `java.version` 传给 `BP_JVM_VERSION`。执行 `package` 得到可执行 JAR，执行 `spring-boot:build-image` 则由插件调用 Cloud Native Buildpacks，把应用和 Java 运行环境制成 OCI 镜像。这个工程可以直接走 Paketo Buildpacks 流程，无需另写 Dockerfile。[讲义第 18 页](D1-Container/18.html) · [Spring Boot 3.2.0 Maven 插件](https://docs.spring.io/spring-boot/docs/3.2.0/maven-plugin/reference/htmlsingle/)

从仓库根目录开始，使用 JDK 17。先在本机验证接口。看到应用已启动后，在另一终端执行 `curl -fsS http://127.0.0.1:8080/greeting`，再用 `Ctrl+C` 停止本机进程。

```bash
cd lectures/D1/se3353_23_dockerwebsample
./mvnw package
java -jar target/se3353_23_dockerwebsample-0.0.1-SNAPSHOT.jar
```

接下来保持在该工程目录，并确保 Docker 引擎已启动。PPT 在 IDEA 的 Maven 面板选中 `spring-boot:build-image`，再在 Docker 的 Port Bindings 中填 Host port `9000`、Container port `8080`。等价的命令如下，额外指定了回环地址，方便仅在本机练习。[原始 PPT，第 50–58 页](23-virtualization.pptx)

```bash
./mvnw spring-boot:build-image
image=se3353_23_dockerwebsample:0.0.1-SNAPSHOT
docker run -d --name d1-web-a -p 127.0.0.1:9000:8080 "$image"
docker run -d --name d1-web-b -p 127.0.0.1:9001:8080 "$image"
docker port d1-web-a
docker logs d1-web-a
```

`-d` 让容器在后台运行。`-p` 按 **宿主机地址、宿主机端口、容器端口** 的顺序发布端口。只写 `-p 9000:8080` 时，默认可能从宿主机的其他网络接口访问。两个实例各有网络命名空间，可以各自监听 `8080`。宿主机则用不同的端口区分两条转发路径。[Docker 端口发布规则](https://docs.docker.com/engine/network/port-publishing/)

```mermaid
flowchart LR
    a["127.0.0.1:9000"] --> x["容器 A · 8080"]
    b["127.0.0.1:9001"] --> y["容器 B · 8080"]
    im["同一个 Spring Boot 镜像"] -.-> x
    im -.-> y
```

等两个实例都启动后，分别请求 A 和 B，再停止 A 并重试 B。三次请求都应返回 `Hello World!`。

```bash
curl -fsS http://127.0.0.1:9000/greeting
curl -fsS http://127.0.0.1:9001/greeting
docker stop d1-web-a
curl -fsS http://127.0.0.1:9001/greeting
docker stop d1-web-b
docker rm d1-web-a d1-web-b
```

遇到 `port is already allocated`，检查左边的宿主机端口。连接被拒绝，先看 `docker ps -a` 和 `docker logs`，再查右边端口是否与应用监听的一致。若访问 `/` 返回 HTTP 404，说明已有 HTTP 服务应答，本例的处理方法注册在 `/greeting`。

## 3. Namespace 隔离了什么

从 Linux 宿主机看，容器里的应用仍是普通进程。**Namespace（命名空间）决定进程看到哪些系统资源，cgroups 对用量计账并施加限制，根文件系统（rootfs）提供应用所见的文件。** 三者可以分别配置。两个进程可以共享网络，同时保持各自的根目录。[容器的三个组成部分](D1-Container/5.html)

| 讲义的“6 + 1”种命名空间 | 隔离对象 | 可以观察到的现象 |
| --- | --- | --- |
| PID | 进程编号和进程树 | 同一个进程在容器内是 PID 1，宿主机上可能是 PID 28412 |
| Mount（mnt） | 挂载点视图 | 相同路径可挂载不同的卷，可配合 `pivot_root` 切换根目录 |
| Network（net） | 网卡、路由、回环接口、端口 | 两个独立容器都能监听 `8080` |
| IPC | System V IPC 对象、POSIX 消息队列 | 两组进程可各自使用相同的共享内存键 |
| UTS | 主机名和 NIS 域名 | 容器可以有自己的 `hostname` |
| User | UID、GID 映射 | 配置映射后，容器内 UID 0 可对应宿主机的普通用户 |
| Cgroup | 进程所见的 cgroup 路径 | `/proc/self/cgroup` 中看到的根会变化，资源上限另由控制器设置 |

讲义按上述七类讲解，Linux 还支持 Time Namespace。用 `ls -l /proc/$$/ns/` 查看当前 shell 所属的命名空间。在同一 Linux 系统上比较两个进程的 `ns/net` 链接，若两者都指向同一个 `net:[编号]`，就共享网络命名空间。[讲义第 6 页](D1-Container/6.html) · [七类隔离对象](D1-Container/7.html) · [Linux namespaces 手册](https://man7.org/linux/man-pages/man7/namespaces.7.html)

### 用 unshare 观察 PID 1

`clone` 可让新子进程进入新命名空间，`unshare` 让调用者解除部分资源共享，`setns` 用于加入已有命名空间。PID 有一个容易漏掉的细节，`unshare --pid` 改变的是**随后创建的子进程**所属的 PID 命名空间，所以实验要配合 `--fork`。[最小隔离实验](D1-Container/8.html) · [unshare 手册](https://man7.org/linux/man-pages/man1/unshare.1.html)

在允许创建非特权用户命名空间、装有 util-linux 的 Linux 实验机上运行下面的命令。`--map-root-user` 把当前用户映射为新用户命名空间内的 root。`--mount-proc` 在新的挂载视图里重新挂载 `/proc`，让 `ps` 显示新进程树。

```bash
readlink /proc/$$/ns/pid
unshare --user --map-root-user --pid --fork --uts --mount-proc /bin/sh -c '
  echo "$$"
  readlink /proc/$$/ns/pid
  ps -ef
'
```

新 shell 应输出 `1`，两次读取的 PID 命名空间编号不同。外层仍能看到这个 shell，内层的 `ps` 看不到外层进程。这里沿用原有文件和网络，也没有新增内存限额。要让进程使用镜像中的 `/bin`、`/lib`，运行时还要准备并切换 rootfs。

## 4. 怎样读懂 cgroups v2 的配额与事件

容器里即使只看得见一个进程，这个进程也可以创建许多线程争抢 CPU。**控制组**（Control Groups，cgroups）以一组进程为单位计量和分配资源、设置上限。v1 的 CPU、内存、块 I/O 控制器可以各有一棵树，v2 使用统一层级，便于按同一组进程观察内存和回写 I/O。[资源控制](D1-Container/9.html) · [v1 与 v2](D1-Container/10.html) · [Linux 内核 cgroup v2 文档](https://docs.kernel.org/admin-guide/cgroup-v2.html)

### 为什么平均只用两核，仍会出现延迟尖峰

`cpu.max` 的两个数依次是**配额和周期**，单位均为微秒。讲义中的 `200000 100000` 表示每 100 ms 最多累计使用 200 ms 的 CPU 时间，平均上限相当于 `200000 / 100000 = 2` 核，对应 Docker 的 `--cpus=2`。假设没有额外突发额度，机器上有足够多的空闲核，忽略调度开销。[配额与节流](D1-Container/11.html)

| 同时跑满的线程数 | 100 ms 周期内怎样消耗配额 | 对新请求的影响 |
| ---: | --- | --- |
| 1 | 用掉 100 ms，尚有余量 | 单线程无法同时用两核 |
| 2 | 各用 100 ms，刚好用完 | 可以持续执行到周期末 |
| 10 | 各跑 20 ms，合计已用 200 ms | 此后约 80 ms 可能被节流，新请求只能等下一周期 |

`cpu.weight` 决定竞争时的相对份额，`cpu.max` 给出带宽上限，`cpuset.cpus` 限定可以在哪些 CPU 上运行。若 P99 延迟升高，可对照同一时间段内 `cpu.stat` 的 `nr_throttled` 和 `throttled_usec` 增量，检查是否频繁提前用完配额。[Docker 资源限制](https://docs.docker.com/engine/containers/resource_constraints/)

### 为什么内存触顶与进程被杀是两件事

- `memory.min` 和 `memory.low` 分别提供较强和尽力而为的回收保护，实际保护量还受上级分组约束。
- 超过 `memory.high` 后，进程会受到节流并承受更大的内存回收压力，可能表现为请求变慢。
- `memory.max` 是硬上限。新分配无法在上限内满足时，内核先尝试回收。回收仍不足时可能触发组内 OOM（Out of Memory），由内核终止进程释放内存。

查看目标组的 `memory.current` 和 `memory.events`。其中 `high`、`max`、`oom_kill` 分别帮助判断是否发生节流、触顶和 OOM 杀进程。Docker 中还可查 `docker inspect -f '{{.State.OOMKilled}}' 容器名`。退出码 `137` 常见于收到 `SIGKILL`，单凭它无法判定 OOM。对 Java 应用要给线程栈、元空间和堆外缓冲留出空间，`-Xmx` 只约束 Java 堆。

### 有了限额，还要限制进程能做什么

Linux **Capabilities** 把特权分成多项，普通 Web 服务可先移除多余能力，再按需授予。**Seccomp** 按系统调用及参数过滤请求。以挂载为例，即使调用通过 Seccomp，内核仍会检查相应权限。配合非 root 用户、只读挂载和 AppArmor 或 SELinux 策略，可以进一步缩小访问范围。为修复一个目录的写权限而开启 `--privileged` 会同时放宽大量无关限制。[权限裁剪与过滤](D1-Container/12.html) · [Docker 权限模型](https://docs.docker.com/engine/security/) · [Seccomp](https://docs.docker.com/engine/security/seccomp/)

## 5. 镜像分层与写时复制

### 仓库里存了什么

开放容器倡议（Open Container Initiative，OCI）定义了镜像的组织形式。以一次多平台镜像拉取为例，标签可以指向 **Image Index**。客户端按 `linux/arm64` 或 `linux/amd64` 等平台选择一份 **Manifest**，再按清单中的摘要获取配置和各层。单平台镜像也可以直接指向 Manifest。[镜像结构](D1-Container/13.html) · [OCI Image Manifest](https://github.com/opencontainers/image-spec/blob/main/manifest.md)

- **Config** 记录架构、环境变量、工作目录、用户、默认入口与参数等。
- **Layers** 按顺序保存文件系统的增删改。应用这些差分后得到根文件系统，里面可以有 Alpine 或 Ubuntu 的用户态文件。运行普通 Linux 容器时，系统调用仍由宿主 Linux 内核处理。
- **内容寻址**让不同版本复用相同的层。若只改了业务代码，目标机器已经有对应的基础层和依赖层，就可以只下载缺少的内容。

### 两个容器同时读写一个路径

以经典 Docker `overlay2` 驱动为例。Linux OverlayFS 把共享的只读层 `lowerdir` 和容器私有的可写层 `upperdir` 合并为应用所见的 `merged`，另有 `workdir` 供内核执行中间操作。使用 containerd 镜像存储时也可通过 OverlayFS 快照实现分层，具体目录布局会不同。[联合挂载图](D1-Container/14.html) · [Docker OverlayFS](https://docs.docker.com/engine/storage/drivers/overlayfs-driver/)

假设镜像中的 `/app/banner.txt` 内容为 `v1`。A 和 B 来自同一镜像，且该路径没有挂载外部存储。

| 依次执行的操作 | A 或替换它的 C 读到 | B 读到 | 文件系统做了什么 |
| --- | --- | --- | --- |
| 两个容器刚创建 | `v1` | `v1` | 都从共享的下层读取 |
| A 首次修改文件内容为 `v2` | `v2` | `v1` | 发生写时复制（CoW），将下层文件复制到 A 的上层再修改，称为 `copy_up` |
| A 再修改成 `v3` | `v3` | `v1` | 直接写 A 已有的上层副本 |
| A 删除文件 | 文件不存在 | `v1` | 上层留下 whiteout 标记，遮住下层同名文件 |
| 删除 A，从原镜像新建 C | C 读到 `v1` | `v1` | A 的上层随之删除，C 获得新的可写层 |

[讲义的 10 GB 文件例子](D1-Container/15.html)说明了首次写入的代价。若普通下层大文件只被原地改动 1 B，文件级 `copy_up` 也可能复制整个文件。后续写同一副本无需重复复制。新建文件直接写到上层。构建镜像时也有类似现象，如果先在一层下载大文件，下一层才删除，先前那一层的字节仍要分发。[内核对 whiteout 的说明](https://docs.kernel.org/filesystems/overlayfs.html)

## 6. 用 Dockerfile 构建 Todo 应用

[原始 PPT，第 8–14 页](23-virtualization.pptx)的 Todo 是单独的 [Docker Getting Started App](https://github.com/docker/getting-started-app)。它用 Node.js 在 `3000` 端口提供待办列表。后面三节都使用这个应用，与第 2 节的 Java 工程相互独立。

PPT 使用 `node:18-alpine` 和 Yarn。下面以包含 [package-lock.json](https://github.com/docker/getting-started-app/blob/main/package-lock.json) 的源码为例，使用 npm 和 [Node 22 的两个 Debian 镜像](https://hub.docker.com/_/node)。在单独的练习目录里获取应用，后续命令都在 `getting-started-app` 下执行。

```bash
git clone https://github.com/docker/getting-started-app.git
cd getting-started-app
```

把下面内容保存为 `Dockerfile`。第一阶段用完整的 Node 环境安装生产依赖，第二阶段只取应用目录，保留相同的 Node 主版本和系统库环境，便于复用 SQLite 的原生模块。[指令与缓存](D1-Container/16.html) · [多阶段构建](D1-Container/17.html)

```dockerfile
# syntax=docker/dockerfile:1
FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY src/ ./src/
CMD ["node", "src/index.js"]

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
COPY --from=build /app/ ./
RUN mkdir -p /etc/todos && chown node:node /etc/todos
USER node
EXPOSE 3000
ENTRYPOINT ["node"]
CMD ["src/index.js"]
```

```bash
docker build --target build -t d1-todo:full .
docker build -t d1-todo:slim .
docker image inspect -f '{{.RepoTags}} {{.Size}}' d1-todo:full d1-todo:slim
```

| 读 Dockerfile 时要问的问题 | 在这个例子中怎样回答 |
| --- | --- |
| 什么时候执行命令？ | `RUN` 在构建时安装依赖、准备目录。最后两条指令在容器启动时组合成 `node src/index.js` |
| 改一行 JS 要重装依赖吗？ | 先复制清单和锁文件，再执行 `npm ci`，最后复制 `src`。只改源码时，前面的依赖安装步骤可以命中缓存 |
| 怎样替换启动参数？ | `docker run --rm d1-todo:slim --version` 用 `--version` 替换 `CMD`，保留 `ENTRYPOINT`，实际执行 `node --version` |
| 为什么用 JSON 数组？ | 直接执行程序，减少中间 shell 对停止信号的影响。容器内的 PID 1 还要处理信号和回收已退出的子进程 |
| `EXPOSE 3000` 能让浏览器直接访问吗？ | 它记录预期端口。要从宿主机的指定端口访问，还需 `-p` 或 Compose 的 `ports` |
| 为什么第二个 `FROM` 可以减小体积？ | 最终镜像从精简基底重新开始，`COPY --from` 只带入指定文件。编译工具仍可能留在构建缓存里 |

**BuildKit** 能按依赖关系并行执行独立阶段。例中 `type=cache` 复用 npm 下载缓存，即使锁文件变化，也有机会少下载一些包。用 `.dockerignore` 排除 `.git`、`node_modules`、`.env` 等本地内容。构建时需要私有仓库凭据，可用 `type=secret` 临时挂载。**Buildpacks** 则像第 2 节那样，按项目类型选择构建步骤和运行环境。[构建缓存](https://docs.docker.com/build/cache/optimize/) · [多阶段构建](https://docs.docker.com/build/building/multi-stage/) · [构建凭据](https://docs.docker.com/build/building/secrets/)

**镜像小和依赖安全是两个检查项。** 常规 [Distroless 镜像](https://github.com/GoogleContainerTools/distroless)去掉了 shell 和包管理器，排查时也就不能依赖 `docker exec … sh`。软件物料清单（SBOM）用 SPDX、CycloneDX 等格式记录组件和版本。遇到某个库披露漏洞时，可先用清单定位受影响的镜像，再结合 Trivy、Docker Scout 等工具的扫描结果安排更新。[镜像交付与审计](D1-Container/19.html) · [生成 SBOM](https://docs.docker.com/build/metadata/attestations/sbom/)

## 7. 换掉容器后怎样保留数据

Todo 在没有配置 `MYSQL_HOST` 时会使用 [SQLite](https://github.com/docker/getting-started-app/blob/main/src/persistence/sqlite.js)，默认文件是 `/etc/todos/todo.db`。想让新实例接着读原来的记录，关键在于**这个路径下的字节归谁管理**。[状态与生命周期](D1-Container/20.html) · [三种挂载](D1-Container/21.html)

| 写入位置 | 停止再启动同一容器 | 删除并创建新容器 | 常见用途 |
| --- | --- | --- | --- |
| 容器可写层 | 保留 | 丢失 | 可重新生成的中间文件 |
| 命名卷（Volume） | 保留 | 挂回原卷可见 | Docker 管理的数据库目录 |
| 绑定挂载（Bind Mount） | 保留 | 挂回原宿主机路径可见 | 源码、配置文件 |
| 内存挂载（tmpfs） | 停止后丢失 | 丢失 | 短期缓存。启用 swap 时，内容仍可能被换出到磁盘 |

挂载会遮住目标目录原有内容。挂入**空命名卷**时，Docker 默认先把容器中该目录的已有内容复制进去，可用 `volume-nocopy` 关闭。绑定挂载则直接显示宿主机目录。因此把整个项目绑定到 `/app`，可能连镜像中安装好的 `/app/node_modules` 也一起遮住。[Volume](https://docs.docker.com/engine/storage/volumes/) · [Bind Mount](https://docs.docker.com/engine/storage/bind-mounts/) · [tmpfs](https://docs.docker.com/engine/storage/tmpfs/)

### 用同一条待办验证持久化

按 [PPT 第 15–21 页](23-virtualization.pptx)和[讲义第 22 页](D1-Container/22.html)，把命名卷挂到整个 SQLite 目录，让数据库及其辅助文件都落在卷里。用 `docker volume inspect` 可以查到卷在 Docker 引擎一侧的挂载位置。

```bash
docker volume create todo-db
docker volume inspect todo-db
docker run -d --name d1-sqlite -p 127.0.0.1:3000:3000 \
  --mount type=volume,src=todo-db,target=/etc/todos d1-todo:slim
```

等日志显示 `Listening on port 3000` 后，新增一条记录并记下响应中的 `id`。删除容器，再用**另一个名字**创建实例。

```bash
curl -fsS -H 'Content-Type: application/json' \
  -d '{"name":"review-D1"}' http://127.0.0.1:3000/items
docker stop d1-sqlite
docker rm d1-sqlite
docker run -d --name d1-sqlite-new -p 127.0.0.1:3000:3000 \
  --mount type=volume,src=todo-db,target=/etc/todos d1-todo:slim
```

新实例就绪后，用 `curl -fsS http://127.0.0.1:3000/items` 核对相同的 `id`。仅做 `docker restart` 即使没有挂卷也可能通过，无法证明数据独立于容器。验证完执行 `docker stop d1-sqlite-new` 和 `docker rm d1-sqlite-new`，为下一组实验释放 `3000` 端口。

[PPT 第 22–32 页](23-virtualization.pptx)的开发实验则把源码绑定到容器里，配合 `nodemon` 在代码变化时重启 Node 进程。绑定挂载负责让进程看到新文件，监听和重载由开发工具负责。正式发布仍要重新构建镜像。

## 8. 从宿主机端口到容器网络

把 Todo 的数据库换成独立的 MySQL 服务后，浏览器访问 `127.0.0.1:3000`，应用连接 `mysql:3306`。为什么不都填 `localhost`？**回环地址指向发起请求的进程所在的网络命名空间。** 浏览器在宿主机上，Node 在应用容器中，MySQL 又在另一个容器中。

### 沿着一次新增待办的请求看网络

```mermaid
flowchart LR
    user["浏览器"] -->|"127.0.0.1:3000"| host["宿主机发布端口"]
    host -->|"转发到容器端口 3000"| app["app · Node.js"]
    app -.->|"解析 mysql"| dns["Docker 内嵌 DNS"]
    app -->|"mysql:3306"| db["mysql · MySQL"]
    db -->|"/var/lib/mysql"| vol["命名卷 todo-mysql-data"]
```

1. **宿主机到应用。** 在典型 Linux 桥接网络中，发布端口可通过 Netfilter 规则做目的地址转换（DNAT），把流量转到容器 IP 和端口。Docker Desktop 还需经宿主机与 Linux 虚拟机之间的转发。[单机网络](D1-Container/23.html)
2. **应用到数据库。** 在自定义 Bridge 网络中，应用可以通过 Docker 内嵌 DNS（`127.0.0.11`）解析服务名 `mysql`。一对虚拟以太网设备（veth pair）的一端在容器内，另一端接入 Linux 网桥。网桥在同一二层网络内转发帧。两容器用内部端口直接通信，MySQL 无需向宿主机发布 `3306`。[服务发现](D1-Container/25.html) · [Bridge 网络](https://docs.docker.com/engine/network/drivers/bridge/) · [Docker DNS](https://docs.docker.com/engine/network/)
3. **容器主动访问外网。** 在常见的桥接 NAT 配置中，宿主机将容器私有源地址转换为出口地址（SNAT 或 Masquerade）。回包由连接跟踪关联回原连接。

[PPT 第 33–41 页](23-virtualization.pptx)先用 `docker network create todo-app` 创建网络，两个容器启动时都加 `--network todo-app`，数据库还加 `--network-alias mysql`。新建的自定义网桥支持名称解析，Docker 自带的默认 `bridge` 通常只能按 IP 联系其他容器。可用 `docker network inspect todo-app` 查成员，再从同一网络内用 `dig mysql` 验证解析。容器重建后 IP 可能改变，已有连接也可能断开，应用需要重新解析和连接。

| [网络模式](D1-Container/24.html) | 地址与端口归谁 | 适用情形 |
| --- | --- | --- |
| `bridge` | 各自有网络命名空间和 IP，通过网桥互联 | 单机多个独立服务 |
| `host` | 在 Linux 上共享宿主机网络，`-p` 不再起作用 | 需要使用宿主机网络栈，须避免端口冲突 |
| `container:名称` | 加入指定容器的网络命名空间，可通过回环地址互访 | 与主进程共用网络的辅助工具 |
| `none` | 保留本地回环，默认无对外接口 | 离线计算 |
| `macvlan` / `ipvlan` | 前者给各接口独立 MAC，后者可共享父接口 MAC | 接入已有物理网络，需事先规划地址和路由 |

### 如果两个容器分布在不同节点

单机网桥不能直接连接另一台机器的容器。**VXLAN** 在源节点把以太网帧封装进 UDP，经底层 IP 网络送到对端再解封，代价包括额外报头和可用 MTU 变小。**路由方案**可以通过 BGP 发布每个节点负责的容器子网，底层网络能路由这些地址时，就可直接转发 IP 包。

**CNI**（Container Network Interface）规定运行时怎样调用网络插件，例如用 `ADD` 配置接口与地址、`CHECK` 检查结果、`DEL` 回收资源。至于数据包经过隧道还是路由，由插件和网络配置决定。这里的 Overlay 网络处理跨节点通信，第 5 节的 OverlayFS 处理文件层。[跨节点网络](D1-Container/26.html) · [CNI 规范](https://www.cni.dev/docs/spec/)

## 9. 用 Compose 编排 Todo 和 MySQL

应用和数据库分开部署，可以独立更新、扩容，也便于以后把数据库换成托管服务。Compose 把服务、网络、存储和启动依赖写进同一份 YAML。默认情况下，Compose 为项目创建网络，服务名 `mysql` 就是应用可以使用的主机名。[讲义第 32 页](D1-Container/32.html) · [原始 PPT，第 42–46 页](23-virtualization.pptx)

[Todo 的存储选择逻辑](https://github.com/docker/getting-started-app/blob/main/src/persistence/index.js)检查 `MYSQL_HOST`。设置后应用使用 [MySQL 实现](https://github.com/docker/getting-started-app/blob/main/src/persistence/mysql.js)，连接指定数据库并创建 `todo_items` 表。**切换后端不会迁移第 7 节的 SQLite 记录。** 要验证 MySQL 持久化，应切换后再写一条新记录。

### 让应用等到数据库可用

在第 6 节的 Dockerfile 旁保存 `docker-compose.yml`。PPT 用 MySQL 8.0 和 root 连接。这里用 [MySQL 8.4 官方镜像](https://hub.docker.com/_/mysql)和单独的应用账号 `todo`。在本地练习目录的 `.env` 里分别设置 `TODO_PASSWORD`、`MYSQL_ROOT_PASSWORD` 两个不同的实验密码。将 `.env` 排除在版本控制和构建上下文之外。

```yaml
services:
  app:
    build: .
    ports:
      - "127.0.0.1:3000:3000"
    environment:
      MYSQL_HOST: mysql
      MYSQL_USER: todo
      MYSQL_PASSWORD: "${TODO_PASSWORD:?set TODO_PASSWORD}"
      MYSQL_DB: todos
    depends_on:
      mysql:
        condition: service_healthy

  mysql:
    image: mysql:8.4
    environment:
      MYSQL_ROOT_PASSWORD: "${MYSQL_ROOT_PASSWORD:?set MYSQL_ROOT_PASSWORD}"
      MYSQL_DATABASE: todos
      MYSQL_USER: todo
      MYSQL_PASSWORD: "${TODO_PASSWORD:?set TODO_PASSWORD}"
    volumes:
      - todo-mysql-data:/var/lib/mysql
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "127.0.0.1", "--silent"]
      interval: 5s
      timeout: 3s
      retries: 20
      start_period: 20s

volumes:
  todo-mysql-data:
```

- **变量名分两边看。** `MYSQL_DATABASE` 供 MySQL 镜像在空数据目录里初始化数据库，`MYSQL_DB` 由 Node 应用读取。已有数据卷时，修改初始化变量不会重置原账号和密码。
- **启动顺序和就绪条件分开看。** 简写 `depends_on: [mysql]` 只保证启动顺序。上例用 `service_healthy` 等待健康检查通过。`mysqladmin ping` 能确认服务应答，应用账号的权限还要靠实际读写验证。数据库在运行中断开时，客户端仍需处理重连。[Compose 启动顺序](https://docs.docker.com/compose/how-tos/startup-order/)

### 用 HTTP 和 SQL 交叉验证

```bash
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs app
```

等日志出现 `Connected to mysql db at host mysql` 和 `Listening on port 3000` 后，调用 [Todo 的 HTTP 接口](https://github.com/docker/getting-started-app/blob/main/src/index.js)写入记录。下面的 MySQL 命令会提示输入 `todo` 用户的密码。

```bash
curl -fsS -H 'Content-Type: application/json' \
  -d '{"name":"D1-mysql-check"}' http://127.0.0.1:3000/items
docker compose exec mysql mysql -u todo -p todos \
  -e "SELECT id, name, completed FROM todo_items WHERE name='D1-mysql-check';"
docker compose down
docker compose up -d
```

等应用再次就绪，执行 `curl -fsS http://127.0.0.1:3000/items`。若返回的 `id` 与先前 HTTP 响应、SQL 查询中的值相同，就验证了新容器能从原卷读回应用写入的记录。

`docker compose down` 默认删除本项目的容器和相应网络，保留命名卷。**本实验不要加 `-v`**，它会删除这里声明的命名卷。还要保持 Compose 项目名一致，避免连到另一份新卷。默认本地卷只解决同一台机器上的复用，跨节点迁移和数据备份还需另行安排。[Compose down 的删除范围](https://docs.docker.com/reference/cli/docker/compose/down/)

## 10. 从 OCI 运行时到 Kubernetes Pod

### 谁负责把镜像变成进程

同一份镜像可以由 Docker 构建，存放在 Harbor，再由 Kubernetes 节点上的 containerd 拉取。要读懂这条路径，先区分三种接口。[OCI 的由来](D1-Container/27.html) · [运行时分层](D1-Container/30.html)

| 规范或接口 | 连接哪两端 | 解决什么问题 |
| --- | --- | --- |
| OCI Image / Runtime | 镜像工具、运行时和底层执行器 | 镜像如何表达文件和默认配置，准备好的运行环境怎样创建、启动和删除 |
| CRI（Container Runtime Interface） | kubelet 与 containerd 的 CRI 插件、CRI-O 等 | 通过 gRPC 请求镜像服务和运行时服务，管理镜像、Pod 沙箱及容器 |
| CNI（Container Network Interface） | 运行时与网络插件 | 给沙箱配置网络接口、地址、路由并在退出时回收 |

```mermaid
flowchart TD
    cli["Docker CLI 或 IDEA"] --> dockerd["dockerd"]
    dockerd --> cd["containerd"]
    k["Kubernetes 节点上的 kubelet"] -->|"CRI"| cd
    cd -->|"配置 Pod 网络"| net["CNI 插件"]
    cd -->|"管理任务"| shim["containerd-shim"]
    shim -->|"传入 OCI Bundle"| run["runc"]
    run -->|"设置隔离、限额和挂载，启动程序"| proc["Linux 内核调度的应用进程"]
    shim -.->|"维持 I/O，收集退出状态"| proc
```

图中画的是常见的 containerd 路径，CNI 分支对应 Kubernetes 的 Pod 网络。追踪一次启动可以分三步。

1. **准备文件。** containerd 管理镜像内容（Content）、快照（Snapshot）、元数据（Metadata）和执行任务（Task）。它拉取缺少的层，准备容器的根文件系统，并结合部署参数生成运行配置。
2. **创建进程。** OCI Bundle 通常包含 `rootfs/` 和 `config.json`。镜像 Config 给出默认值，Bundle 中的 `config.json` 则说明**这个实例**的启动参数、挂载、命名空间、资源和权限。shim 调用 `runc` 执行 `create`、`start` 等操作。`runc` 直接与 Linux 内核交互，无需自行下载镜像。[讲义第 28 页](D1-Container/28.html) · [runc 的 Bundle 示例](https://github.com/opencontainers/runc)
3. **维持运行。** 创建和启动命令完成后，`runc` 可以退出，`containerd-shim` 继续处理标准输入输出、等待进程退出并上报状态。只要 shim 和应用仍存活，containerd 重启后可以重新连接，期间管理操作可能暂时不可用。[shim 的作用](D1-Container/31.html) · [containerd Runtime v2](https://github.com/containerd/containerd/blob/main/docs/runtime-v2.md)

Kubernetes 1.24 移除了内置的 **dockershim**，它曾把 kubelet 的请求转换成 Docker Engine 能理解的操作。换用支持 CRI 的运行时后，仍能运行符合规范、平台匹配的 Docker 构建镜像。这里移除的适配层与上图持续管理进程的 `containerd-shim` 职责不同。[讲义第 29 页](D1-Container/29.html) · [CRI](https://kubernetes.io/docs/concepts/containers/cri/) · [Dockershim 移除说明](https://kubernetes.io/blog/2022/02/17/dockershim-faq/)

### 为什么以 Pod 为调度单位

Compose 可以在一台机器上启动整套 Todo。若希望某台机器故障后仍有三个 Web 副本服务，就需要跨节点调度和持续检查。Kubernetes 通过控制循环让实际状态趋近期望状态。例如 [Deployment](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/) 管理 ReplicaSet，ReplicaSet 维持 Pod 数量，调度器为待调度的 Pod 选择节点，节点上的 kubelet 负责让容器运行起来。[从单机到集群](D1-Container/37.html)

**Pod** 是 Kubernetes 的最小调度单元，可以只有一个容器，也可以把必须一起调度的主程序与辅助容器（Sidecar）放在一起。常见 Linux 实现用 `pause` 基础设施容器维持 Pod 沙箱的网络命名空间，业务容器加入这个网络。只要沙箱仍在，单个业务容器重启时就可以沿用网络环境。[Pod 设计](D1-Container/38.html) · [Pod 生命周期](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)

| 把第 2 节的两个 Web 实例放在哪里 | 能否都监听 `0.0.0.0:8080` | 如何互访 |
| --- | --- | --- |
| 同一自定义网桥上的两个普通容器 | 能，各自有端口空间 | 用容器名和 `8080` |
| 同一个普通 Pod 的两个容器 | 不能，共享 IP 和端口空间 | 给一个改用 `8081`，另一个可连 `localhost:8081` |
| 两个普通 Pod | 能，各自有 Pod IP | 可按 Pod IP 访问，持久的服务入口可用 Service 和 DNS |

同一 Pod 默认共享网络，各容器仍有自己的根文件系统。主程序与日志 Sidecar 要读写同一批文件，须分别挂载同一个卷。`emptyDir` 能跨该 Pod 内的容器重启保留，Pod 被移除时数据也会删除。共享进程命名空间则需显式配置 `shareProcessNamespace: true`。[Pod 共享资源](https://kubernetes.io/docs/concepts/workloads/pods/) · [卷的生命周期](https://kubernetes.io/docs/concepts/storage/volumes/) · [共享进程命名空间](https://kubernetes.io/docs/tasks/configure-pod-container/share-process-namespace/)

回到 Todo，给每个 Web 副本都配一个独立 MySQL，会把记录分散到不同数据库。更合适的做法是 Web 独立扩容，所有副本通过同一服务地址访问数据库。需要跟随每个 Web 实例一起部署的本地代理才适合做 Sidecar。

## 11. 课后思考与实验自检

[全讲复盘](D1-Container/39.html) · [思考题与实验要求](D1-Container/40.html)

### ① Seccomp 和 Capabilities 为什么无法完全隔离未知内核漏洞

即使只允许应用读写文件、收发网络数据，内核仍要处理这些请求。若缺陷恰好位于允许调用的路径，过滤器不会因为该路径存在未知缺陷而自动阻止请求。权限检查也依赖同一个内核正确执行。多个租户共享内核时，一个内核故障可能影响同机的其他租户。[共享内核的风险](D1-Container/33.html)

| 运行方式 | 应用请求先由谁处理 | 选择时看什么 |
| --- | --- | --- |
| 常规 `runc` 容器 | 宿主 Linux 内核 | 可信微服务可共享内核，额外开销小，注意最小权限和内核更新 |
| [Kata Containers](https://github.com/kata-containers/kata-containers/blob/main/docs/design/architecture/README.md) | 轻量虚拟机中的客户机内核，通常一个 Pod 共用一台虚拟机 | 需要将不同租户隔在不同内核时，可接受额外内存、启动和设备虚拟化成本 |
| [gVisor](https://gvisor.dev/docs/architecture_guide/intro/) | 用户态应用内核 Sentry 实现一部分 Linux 系统调用 | 减少直接暴露给工作负载的宿主内核接口，需测试兼容性和高频系统调用开销 |
| [WebAssembly 与 WASI](https://docs.wasmtime.dev/security.html) | Wasm 运行时执行字节码，模块通过获准的宿主接口访问资源 | 适合边缘函数和插件，需确认程序能编译为 Wasm 且所需接口可用 |

Kata 把租户程序与宿主内核之间的直接调用改为经过客户机内核和虚拟化边界，能缩小单个客户机内核故障的影响范围。虚拟机监控器、设备实现和宿主机仍需维护。选型时先看租户之间能否互信，再用实际工作负载测兼容性、冷启动和常驻内存。[Kata 与 gVisor](D1-Container/34.html) · [Wasm 与 WASI](D1-Container/35.html) · [运行时比较](D1-Container/36.html)

### ② 怎样证明镜像缩小了至少 80%，并且重建后数据还在

讲义要求用 Go 或 Node.js 后端做多阶段构建，再用 Compose 编排应用和独立 MySQL。可按第 6 节和第 9 节的 Todo 路径逐项检查。

1. **镜像体积。** 固定源码、目标平台和测量方式，用 `docker image inspect` 的 `.Size` 分别记下完整镜像 $B$ 和最终镜像 $R$。缩减比例为 $(1-R/B)\times100\%$。例如从 1000 MB 到 180 MB，缩减 82%。这是算例，实际是否达标要看构建结果。两份镜像都要能提供同一接口。
2. **服务互通。** 检查应用日志中的主机名是 `mysql`，通过 HTTP 写入一条带唯一标记的待办，再从 `todos.todo_items` 查到同一个 `id`。
3. **持久化。** 记录重建前的 `docker compose ps -q mysql`，执行 `docker compose down && docker compose up -d`。待服务就绪后，对比数据库容器 ID 和待办 ID。预期是**容器 ID 改变，待办 ID 不变**。保留 Dockerfile、Compose 配置、体积数据和读写结果，便于复核。
