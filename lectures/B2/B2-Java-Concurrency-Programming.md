# B2 Java 并发编程

两名读者同时买最后一本书，两个线程都读到库存为 1。即使每个线程都算对了 `1 - 1`，两笔订单仍可能都成功。锁和原子操作解决的是**谁可以修改共享数据**。虚拟线程解决另一个问题：查询库存时，如果成千上万个请求都在等 I/O，怎样少占用操作系统线程？

## 1. 课件与示例

| 主题 | HTML | 补充 PPT |
| --- | --- | --- |
| 启动线程、中断、内存可见性、同步 | [3～9 页](B2-Java%20Concurrency%20Programming/3.html) | 3～53 页，含共享计数器和生产者、消费者 |
| 显式锁、CAS、容器、线程池与任务编排 | [10～17 页](B2-Java%20Concurrency%20Programming/10.html) | 54～74 页，含 Fork/Join |
| 平台线程、虚拟线程与结构化并发 | [18～31 页](B2-Java%20Concurrency%20Programming/18.html) | 75～82 页，含 Echo 客户端和服务器 |

示例按 Java 21 讲解。虚拟线程在这个版本已正式发布，`ScopedValue` 和结构化并发示例需要启用预览。第 17 节给出编译命令。[补充 PPT](06-multithreading.pptx) · [Java 示例](se3353_6_multithread/src/org/reins.se3353/)

## 2. 进程、线程与任务

### 2.1 并发和并行

| 概念 | 含义 | 例子 |
| --- | --- | --- |
| 并发 Concurrency | 多个任务在一段时间内交替或重叠推进 | 单核 CPU 轮流处理多个请求 |
| 并行 Parallelism | 多个任务在同一时刻执行 | 多核 CPU 同时处理多个图像分块 |
| 进程 Process | 拥有相对独立的地址空间和运行资源 | 一个运行中的 JVM |
| 线程 Thread | 进程内的一条执行路径 | 请求处理线程、后台任务线程 |
| 任务 Task | 要完成的一项工作 | 查询订单、压缩图片 |

一个 JVM 是一个进程，其中的线程各有调用栈，同时共享堆。即使两个方法各用自己的局部变量，只要变量指向同一份购物车，它们修改的仍是同一个对象。平台线程通常对应一个操作系统线程。JVM 则可以把许多虚拟线程调度到少量平台线程上。

### 2.2 定义任务与启动线程

补充 PPT 和 `HelloRunnable.java`、`HelloThread.java` 展示两种写法：

```java
// Runnable 描述任务，Thread 负责执行。
Runnable task = () -> System.out.println("Hello from a thread!");
Thread worker = new Thread(task, "hello-worker");
worker.start();
worker.join(); // 片段所在方法需要处理或声明 InterruptedException
```

也可以继承 `Thread` 并重写 `run()`。一般把任务写成 `Runnable` 或 `Callable`，更方便交给不同执行器运行。

- `start()` 启动一个新线程，由它执行任务。
- 对普通 `Runnable` 调用 `run()` 是当前线程中的普通方法调用，不产生并发。
- 同一个 `Thread` 只能启动一次，结束后不能再次 `start()`。
- `Callable<T>` 可以返回结果并抛出受检异常；`Runnable.run()` 没有返回值。

### 2.3 Java 的六种线程状态

| `Thread.State` | 含义 | 典型情形 |
| --- | --- | --- |
| `NEW` | 已创建，尚未启动 | `new Thread(...)` |
| `RUNNABLE` | 在 JVM 中可运行或正在执行 | 等待 CPU、执行计算；某些 I/O 等待也可能这样显示 |
| `BLOCKED` | 等待进入或重新进入监视器 | 竞争 `synchronized` 的同一把锁 |
| `WAITING` | 无期限等待其他动作 | `wait()`、等待存活线程的 `join()`、`park()` |
| `TIMED_WAITING` | 带时间限制的等待 | `sleep(...)`、带超时的 `wait` / `join` / `park` |
| `TERMINATED` | 执行结束 | `run()` 返回或因未捕获异常退出 |

Java 没有独立的 `RUNNING` 枚举值。这些是 JVM 状态，不与操作系统状态一一对应。等待 `ReentrantLock` 时通常通过 `park` 进入等待状态，不能把所有“拿不到锁”都叫作 Java 的 `BLOCKED`。诊断时应同时查看栈、CPU 使用率和等待对象。[Thread.State 官方定义](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Thread.State.html)

## 3. 线程控制与协作式中断

### 3.1 `sleep`、`yield`、`join` 的区别

| 操作 | 作用于谁 | 是否释放调用者已经持有的锁 | 用途 |
| --- | --- | --- | --- |
| `Thread.sleep(ms)` | 当前线程 | 不释放 | 暂停一段时间；不能替代同步 |
| `Thread.yield()` | 当前线程 | 不释放 | 给调度器一个提示，调度器可忽略 |
| `t.join()` | 当前线程等待目标线程 `t` | 不会自动释放调用者持有的其他业务锁 | 等待目标结束 |
| `lock.wait()` | 当前线程 | 释放 `lock` 的监视器，保留其他锁 | 等待条件改变 |

`join(timeout)` 返回可能只是超时，不能直接认定目标线程已结束，应继续检查 `isAlive()`。计时也不保证到点后立即获得 CPU。

### 3.2 中断是一项请求

| API | 含义 |
| --- | --- |
| `t.interrupt()` | 向目标线程发出中断请求；具体响应由阻塞操作和任务代码决定 |
| `t.isInterrupted()` | 查询目标线程的中断状态，不清除 |
| `Thread.interrupted()` | 查询并清除**当前线程**的中断状态 |

`sleep`、`wait`、`join` 因中断抛出 `InterruptedException` 时，会清除当前线程的中断标记。上层能处理取消，就把异常抛上去。若本层负责结束任务，就清理资源后退出。还需让外层看到中断时，调用 `Thread.currentThread().interrupt()` 恢复标记。

```java
// Runnable 任务片段：响应取消，finally 保证清理路径。
try {
    while (!Thread.currentThread().isInterrupted()) {
        Thread.sleep(1000);
        // 执行一小段工作；长计算也应在合适位置检查中断。
    }
} catch (InterruptedException e) {
    Thread.currentThread().interrupt();
} finally {
    // 关闭任务拥有的文件、连接等资源。
}
```

中断不会强制终止任意代码，也不会自动打断所有 I/O。调用链还需要超时、可取消的 API 和明确的资源关闭策略。

### 3.3 `SimpleThreads` 的执行逻辑

主线程启动 `MessageLoop`，用 `join(1000)` 每次最多等一秒。默认耐心是 4 秒，工作线程每条消息前要睡 2 秒。超出耐心且工作线程仍活着时，主线程调用 `interrupt()`，再用 `join()` 等它退出。恰好在边界上能打印几条消息，要看线程实际被调度的时间。[SimpleThreads 源码](se3353_6_multithread/src/org/reins.se3353/SimpleThreads.java)

## 4. 线程安全与 Java 内存模型

### 4.1 原子性、可见性、有序性

| 性质 | 要解决的问题 | 常见误解 |
| --- | --- | --- |
| 原子性 | 操作能否作为不可分割的整体完成 | 一行 Java 代码就是原子操作 |
| 可见性 | 一个线程的写入能否按约定被另一个线程观察到 | 等一会儿或 `sleep` 后一定能看到 |
| 有序性 | 线程之间允许观察到什么执行顺序 | 源码先写的操作一定先被其他线程观察到 |

例如 `count++` 至少包含“读取、计算、写回”三个逻辑步骤。以下交错会丢失一次递增：

| 时刻 | 线程 A | 线程 B | 共享 `count` |
| --- | --- | --- | --- |
| 1 | 读到 0 | | 0 |
| 2 | | 读到 0 | 0 |
| 3 | 计算并写入 1 | | 1 |
| 4 | | 计算并写入 1 | 1 |

两个线程各递增一次，结果仍可能为 1。即使把字段改成 `volatile int count`，复合的读—改—写仍不具备原子性。

单次读写的原子性也不能与复合操作混淆：普通引用和大多数基本类型的单次读写是原子的；规范允许非 volatile 的 `long` / `double` 读写被拆分，volatile 的读写则包括这两类在内都具有原子性。这些保证仍不涵盖 `++`。[JLS §17.7](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.7)

**Data race** 指不同线程对同一变量存在未被 happens-before 排序的冲突访问，且至少一个为写入。更广义的 **race condition** 还包括“单个方法都线程安全，但组合起来业务结果仍依赖时序”的情况，例如先检查再更新。

### 4.2 Java 内存模型规定另一个线程能看到什么

一个线程先写结果，再设“完成”标记。另一个线程读到标记时，能否放心使用结果？Java 内存模型（JMM）规定哪些操作之间有 **happens-before** 关系。有了这条关系，前一步的写入才有相应的可见性保证。仅凭两个线程的打印时间推不出这个结论。

### 4.3 常用 happens-before 规则

| 规则 | 可用于推导的保证 |
| --- | --- |
| 程序次序 | 同一线程中，前面的动作 happens-before 后面的动作 |
| 监视器 | 对某监视器的解锁 happens-before 后续对同一监视器的加锁 |
| `volatile` | 对某 volatile 字段的写 happens-before 后续对同一字段的读 |
| 启动线程 | `start()` happens-before 被启动线程中的动作 |
| 线程结束 | 线程中的动作 happens-before 其他线程成功检测到其终止，例如等待结束的 `join()` 返回 |
| 传递性 | A happens-before B，B happens-before C，则 A happens-before C |

happens-before 是可见性与顺序约束，不是要求每条机器指令都按墙钟时间执行，也不意味着“禁止全部重排”。实现仍可优化，只要可观察行为符合规范。带超时的 `join()` 仅因超时返回，不能当作已观察到线程终止。[JLS §17.4.5](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4.5)

### 4.4 `volatile` 能做什么

一次发布的简化示意：

```java
class PublishedResult {
    private int answer;
    private volatile boolean ready;

    void publish() {           // 假设只有一次发布
        answer = 42;
        ready = true;
    }

    Integer readIfReady() {
        return ready ? answer : null;
    }
}
```

读线程读到发布者写入的 `ready == true` 后，可以观察到此前的 `answer = 42`。这不意味着任意多次修改 `answer` 都受保护。

- 适合状态标志、正确设计的安全发布等情形。
- 不提供互斥，不能使 `count++`、先检查再扣减自动原子化。
- `volatile` 引用不等于对象所有字段或数组元素都变成 volatile。
- 双重检查锁单例的共享实例引用需要正确的发布机制；典型写法使用 `volatile`，也可使用静态初始化等更直接的方式。

## 5. `synchronized`、复合操作与不可变对象

### 5.1 必须明确锁的是哪个对象

| 写法 | 使用的监视器 |
| --- | --- |
| 实例 `synchronized` 方法 | 当前实例 `this` |
| `static synchronized` 方法 | 对应的 `Class` 对象 |
| `synchronized (lock)` | 表达式求值所得对象 |

两个线程锁住不同对象，就没有形成同一把锁上的互斥。类锁与实例锁也不是同一把锁。

`synchronized` 同时提供互斥和可见性，正常返回、抛异常退出时都会释放监视器。它支持可重入：`SynchronizedCounter.increment()` 持有 `this` 后，再调用同样同步的 `value()`，不会因为重复获取自己的锁而死锁。

锁要覆盖完整的不变量。例如“库存不能为负”，需要把**检查库存与扣减库存**放进同一受保护操作。将读取、写入分别加锁，仍可能在两次调用之间被其他线程插入。

### 5.2 `SynchronizedRGB`：单个方法安全，组合读取未必一致

`SynChronizedRGBDemo` 先读 `getRGB()`，睡眠后再读 `getName()`。另一个线程可能在两次读取之间把黑色改成红色，从而得到“黑色数值 + Scarlet 名称”。每个 getter 加锁，只保证各自调用的正确性。

```java
int rgb;
String name;
synchronized (color) {
    rgb = color.getRGB();
    name = color.getName();
}
System.out.println(rgb + " / " + name);
```

这里用同一把锁保护组合读取，并将打印放在临界区外。另一种接口设计是提供一个加锁的 `snapshot()`，一次返回包含两个字段的不可变快照。

### 5.3 不可变对象减少共享写入

`ImmutableRGB` 的字段为 `private final`，类为 `final`，没有 setter；`invert()` 返回新对象，不修改原对象。

设计不可变对象时，还需注意：

- 对数组、集合等可变成员进行防御性复制，避免通过 getter 泄漏内部可变状态。
- `final` 引用只保证引用不变，不保证引用指向的对象不变。
- 构造期间不要让 `this` 逃逸给其他线程。
- 若通过共享变量替换整个不可变对象，仍需为该变量选择正确的发布方式。

### 5.4 锁实现细节需要带版本阅读

课件以“偏向锁 → 轻量级锁 → 重量级锁”介绍 HotSpot 的历史优化。它不应被背成所有 JDK 的固定状态机；偏向锁已经不适合作为 Java 21 的常规运行路径来解释。

同样，Mark Word 位布局、Monitor 内部队列、锁膨胀与回收属于实现细节。“锁只能升级、永远不能退回”过于绝对。应用首先应依赖互斥、可重入和内存可见性契约，再针对实际 JVM 版本分析性能。

## 6. 线程协作：Guarded Blocks 与生产者—消费者

### 6.1 等待条件，而不是等待某条通知

`Drop` 是容量为 1 的消息槽：

| 状态 | 生产者 `put` | 消费者 `take` |
| --- | --- | --- |
| `empty == true` | 可以放入消息，改成非空 | 等待 |
| `empty == false` | 等待 | 可以取出消息，改成空 |

正确模式是：**持锁检查条件 → 条件不满足则等待 → 被唤醒并重新拿到锁 → 再检查条件。**

```java
// 教学改写：与原 Drop 相比，向调用者传播中断。
final class MessageSlot {
    private String message;
    private boolean empty = true;

    public synchronized void put(String value) throws InterruptedException {
        while (!empty) {
            wait();
        }
        message = value;
        empty = false;
        notifyAll();
    }

    public synchronized String take() throws InterruptedException {
        while (empty) {
            wait();
        }
        String result = message;
        message = null;
        empty = true;
        notifyAll();
        return result;
    }
}
```

关键规则：

1. 调用某对象的 `wait` / `notify` / `notifyAll` 前，必须持有该对象的监视器。
2. `wait()` 释放该监视器；返回前重新获得它。
3. `notifyAll()` 发出通知后，当前线程仍持锁，其他线程必须等它释放。
4. 用 `while`，不用 `if`：存在虚假唤醒，而且醒来重新拿到锁时条件可能已再次变化。
5. 条件检查、状态修改和等待协议必须使用一致的同步方式。

### 6.2 本地示例的边界

`Producer` 发送四条消息后放入 `"DONE"`，`Consumer` 读到它后退出。这是终止标记（poison pill）的简化形式。

- 该协议适用于示例中的一个生产者、一个消费者；多个消费者不能指望一个标记让所有人退出。
- 标记不能与正常业务消息混淆。
- 原 `Drop`、`Producer`、`Consumer` 存在空的中断捕获块，不适合作为可取消服务的完整实现。

业务中通常优先使用 `ArrayBlockingQueue` 等现成队列，让 `put()` / `take()` 处理条件等待；仍需设计容量、结束协议、超时和中断处理。

## 7. 活跃性：死锁、饥饿与活锁

| 问题 | 表现 | 思路 |
| --- | --- | --- |
| 死锁 Deadlock | 线程相互等待，谁也无法继续 | 统一锁顺序、避免嵌套锁、超时失败并释放已持有资源 |
| 饥饿 Starvation | 某些任务长期得不到资源 | 检查公平性、临界区长度和资源分配 |
| 活锁 Livelock | 线程不断重试或让步，但没有业务进展 | 有限重试、退避、减少相互干扰 |

`Deadlock.java` 的风险来自两把锁的获取顺序相反：

```text
线程 A：持有 Alphonse 的锁 → 调用 Gaston.bowBack() → 等 Gaston 的锁
线程 B：持有 Gaston 的锁   → 调用 Alphonse.bowBack() → 等 Alphonse 的锁
```

死锁发生与线程交错有关，这个演示不保证每次都卡住。死锁的经典必要条件是互斥、占有并等待、不可抢占和循环等待；统一锁顺序可以破坏循环等待条件。

`Safelock.java` 依次尝试两把锁，没有全部成功就释放已经取得的锁，因此不会持有一把锁无限等待另一把锁。但 `tryLock()` 本身不自动保证无死锁；失败分支的释放、重试策略和其他加锁路径同样重要。随机等待也不是公平性证明。

## 8. 显式锁、Condition 与 AQS

### 8.1 `ReentrantLock` 提供更灵活的获取方式

| 能力 | `synchronized` | `ReentrantLock` |
| --- | --- | --- |
| 可重入与互斥 | 支持 | 支持 |
| 异常退出后释放 | 自动 | 需要 `finally` 中 `unlock()` |
| 立即尝试获取 | 无对应语法 | `tryLock()` |
| 限时等待锁 | 无对应语法 | `tryLock(timeout, unit)` |
| 等锁时响应中断 | 进入监视器不因此抛中断异常 | `lockInterruptibly()` |
| 公平性配置 | 无对应选项 | 构造时指定 |
| 多个条件等待集合 | 一个对象的 wait set | 多个 `Condition` |

```java
// lock 是共享的 ReentrantLock；方法向上传播 InterruptedException。
lock.lockInterruptibly();
try {
    // 访问由该锁保护的状态。
} finally {
    lock.unlock();
}
```

获取成功后才进入负责解锁的 `try`，避免获取失败却执行 `unlock()`。公平锁偏向等待最久者，但不保证 OS 调度公平；无参数 `tryLock()` 不遵守公平设置。[ReentrantLock API](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/locks/ReentrantLock.html)

### 8.2 `Condition` 将不同条件分开

一个有界缓冲区可用同一把锁创建 `notEmpty` 与 `notFull`：消费者等 `notEmpty`，生产者等 `notFull`。`await()` 释放关联锁，返回前重新获得；`signal()` / `signalAll()` 仍需在持锁时调用，条件判断仍使用 `while`。

收到 `signal()` 的线程还要重新拿锁。在它拿到锁前，另一个消费者可能已经取走了最后一件商品，所以要再检查 `notEmpty` 对应的条件。

### 8.3 AQS 怎样让线程排队

`AbstractQueuedSynchronizer`（AQS）用一个整数 `state` 记录资源状态。同步器先尝试获取资源，失败的线程可以入队等待。资源释放后，等待线程被唤醒，再试一次。不同同步器给这个整数不同的含义。

| 使用者 | `state` 的典型含义 | 模式 |
| --- | --- | --- |
| `ReentrantLock` | 重入次数 | 独占 |
| `Semaphore` | 可用许可数 | 共享 |
| `CountDownLatch` | 尚未归零的计数 | 共享 |

FIFO 排队不自动等于公平获取，具体同步器决定是否允许插队。课件中的 `SIGNAL(-1)` 等节点状态和 `acquireQueued` 代码属于特定版本的实现讲解，不是 Java 21 必须保持的源码结构。[AQS 官方说明](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/locks/AbstractQueuedSynchronizer.html)

## 9. CAS、原子类与统计计数

### 9.1 CAS 的含义

`compareAndSet(expected, update)` 原子地检查当前值是否符合预期，符合则更新，否则失败。失败后通常重新读取状态、重新计算并重试。

```java
import java.util.concurrent.atomic.AtomicInteger;

final class AtomicStock {
    private final AtomicInteger remaining = new AtomicInteger(10);

    boolean tryBuyOne() {
        while (true) {
            int current = remaining.get();
            if (current <= 0) {
                return false;
            }
            if (remaining.compareAndSet(current, current - 1)) {
                return true;
            }
        }
    }
}
```

这只是**单 JVM 内存库存**的示意。多实例、数据库事务和持久化库存需要在相应的数据一致性边界内处理，不能靠进程内原子变量覆盖。

CAS 避免使用阻塞锁不等于没有成本：竞争可能导致反复重试与缓存协调；一个算法使用 CAS 也不自动证明它是 lock-free 或 wait-free。回调式原子更新中的计算可能多次执行，应避免把扣款、发送通知等副作用放进去。

### 9.2 ABA 与版本标记

某线程看到 A 后暂停，其他线程将值从 A 改为 B 再改回 A。前者恢复后 CAS 仍可能成功，但状态曾经变化。只有算法依赖“期间没有发生变化”时，这才构成问题。

`AtomicStampedReference` 将引用与版本号一起比较。读取时应获取一致的引用/版本组合，所有参与更新者也必须维护版本协议；不能只给其中一个写入点加版本号。

### 9.3 `AtomicLong` 与 `LongAdder`

| 工具 | 适合的需求 | 边界 |
| --- | --- | --- |
| `AtomicInteger` / `AtomicLong` | 对单一状态执行原子更新、条件转换 | 多字段业务不变量仍需额外设计 |
| `AtomicReference` | 原子替换一个对象引用 | 对象内部可变状态不会自动受到保护 |
| `LongAdder` | 高争用的累计统计 | `sum()` 在并发更新时不是原子快照，不适合精确库存判断 |

`LongAdder` 通过分散更新位置缓解热点竞争，使用更多空间。不能将它当作所有原子计数器的通用替代品。[LongAdder API](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/atomic/LongAdder.html)

**本地源码提醒**：`AtomicCounter.decrement()` 的活动代码是 `c.incrementAndGet()`，实际仍然递增；补充 PPT 第 74 页使用的才是 `decrementAndGet()`。这是业务逻辑错误，与操作是否原子无关。

## 10. 并发容器与线程局部状态

### 10.1 容器选择

| 容器 | 特征 | 常见用途与注意点 |
| --- | --- | --- |
| `ConcurrentHashMap` | 并发映射、细粒度更新协调 | 用 `putIfAbsent`、`compute`、`merge` 表达单键原子操作 |
| `CopyOnWriteArrayList` | 写入复制底层数组，迭代器读取快照 | 读多写少且规模可控的列表；迭代不反映后续修改 |
| `ConcurrentLinkedQueue` | 无界、非阻塞队列 | 不提供“队满后等待”的容量控制 |
| `ArrayBlockingQueue` | 有界、数组实现 | 需要显式容量的生产者—消费者 |
| `LinkedBlockingQueue` | 链表实现，可指定容量 | 不指定时容量上限为 `Integer.MAX_VALUE` |
| `SynchronousQueue` | 不存储元素，直接交接 | `put` 等待配对；`offer` 可立即失败 |
| `PriorityBlockingQueue` | 按优先级取出，逻辑上无界 | 要防止低优先级任务长期等待 |

`ConcurrentHashMap` 的线程安全不覆盖任意跨调用组合，也不覆盖存进去的可变 value。比如 `containsKey()` 后再 `put()` 不是整体原子操作。`size()` 等聚合结果在并发修改时也不是全表一致快照。[ConcurrentHashMap API](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/ConcurrentHashMap.html)

```java
// 单键累计；假设 counts 是 ConcurrentHashMap<String, Integer>。
counts.merge("book-42", 1, Integer::sum);
```

课件中的两点需要修正：

- `Collections.synchronizedMap` 可以用于并发，只是采用全局同步；遍历和复合操作仍需遵循它的外部同步要求，不能说“绝对禁止”。
- 对数组引用声明 `volatile` 不会让所有数组元素自动具有 volatile 语义；并发哈希表还依赖节点字段及专门的原子访问机制。

### 10.2 `ThreadLocal` 与 `ThreadLocalRandom`

`ThreadLocal` 为每个线程维护独立绑定，常用于请求上下文。平台线程池会复用线程，应在作用域结束时清理：

```java
// context 是 ThreadLocal<UserContext>，user 是本次请求的上下文。
context.set(user);
try {
    // 处理本次请求。
} finally {
    context.remove();
}
```

`ThreadLocal` 不会自动跨线程传播，也不保证绑定对象本身不可变。若多个线程的绑定指向同一个可变对象，仍可能共享状态。

`RandomNumbers.java` 在执行任务的线程内调用 `ThreadLocalRandom.current()`，避免多个线程争用一个随机数生成器的更新状态。它适合普通并发随机需求，不用于密码学随机数。

## 11. Executor 与平台线程池

### 11.1 将任务与执行策略分离

| 接口 | 主要能力 |
| --- | --- |
| `Executor` | `execute(Runnable)`，提交任务 |
| `ExecutorService` | `submit`、`Future`、关闭执行器 |
| `ScheduledExecutorService` | 延迟或周期调度 |

`submit()` 返回 `Future`；任务异常通常通过 `Future.get()` 的 `ExecutionException` 暴露。只提交任务而不观察结果，可能遗漏失败。`shutdown()` 停止接受新任务并处理已提交任务，调用本身不等待全部完成；`shutdownNow()` 尝试中断正在执行的任务，依然依赖任务配合。

### 11.2 `ThreadPoolExecutor` 的七个参数

| 参数 | 作用 |
| --- | --- |
| `corePoolSize` | 核心线程数；默认按需创建，并非构造时就全部启动 |
| `maximumPoolSize` | 工作线程数量上限 |
| `keepAliveTime` | 空闲线程的保留时长，默认作用于非核心线程 |
| `unit` | 保留时长的时间单位 |
| `workQueue` | 等待执行的任务队列 |
| `threadFactory` | 创建线程，设置名称等属性 |
| `handler` | 饱和或关闭时的拒绝策略 |

线程池处于运行状态、线程可正常创建时，提交路径可以概括为：

```mermaid
flowchart TD
    A["提交任务"] --> B{"线程数小于 corePoolSize？"}
    B -->|是| C["创建工作线程执行"]
    B -->|否| D{"任务能入队？"}
    D -->|是| E["等待工作线程取任务"]
    D -->|否| F{"线程数小于 maximumPoolSize？"}
    F -->|是| C
    F -->|否| G["执行拒绝策略"]
```

达到核心线程数后，线程池先尝试把新任务入队。入队失败才尝试增加工作线程，扩至上限后再按拒绝策略处理。无界队列通常会持续接收任务，结果是队列越排越长。[Java 21 ThreadPoolExecutor](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/ThreadPoolExecutor.html)

### 11.3 任务放哪种队列，排不下时怎么办？

| 队列 | 新任务怎样等 | 对线程数的影响 |
| --- | --- | --- |
| `ArrayBlockingQueue` | 按先进先出排队，创建时必须指定容量 | 队满后才会继续增加工作线程，最多到 `maximumPoolSize` |
| `LinkedBlockingQueue` | 按先进先出排队，可以指定容量。省略时默认上限为 `Integer.MAX_VALUE` | 使用默认容量时，常见的瓶颈是排队时延和内存，通常等不到扩线程 |
| `SynchronousQueue` | 不存任务，提交时直接交给一个正在等任务的线程 | 当下交不出去，就尝试增开工作线程，达到上限后执行拒绝策略 |
| `PriorityBlockingQueue` | 按优先级取任务，容量可增长 | 忙时低优先级任务可能长期等候，默认也很难触发扩线程 |

线程池运行中，队列与工作线程都没有余量时，就按下面的策略处理新任务。线程池关闭后再提交也会触发拒绝。

| 策略 | 行为 | 需要考虑的后果 |
| --- | --- | --- |
| `AbortPolicy` | 抛出 `RejectedExecutionException` | 调用方处理繁忙、重试或降级 |
| `CallerRunsPolicy` | 由提交线程执行；执行器已关闭则丢弃 | 可降低提交速度，但会阻塞调用线程，不适合随意放在事件循环中 |
| `DiscardPolicy` | 静默丢弃当前任务 | 关键业务不能默认接受丢失 |
| `DiscardOldestPolicy` | 丢弃队首任务后重试；关闭时丢弃 | 队首未必是最早提交的任务，取决于队列排序 |

静默丢弃 `submit()` 提交的任务，可能让调用方一直等在 `Future.get()`。例如下面的池选择 `AbortPolicy`，让调用方立即知道哪次提交失败了。

```java
import java.util.concurrent.*;

final class PoolExample {
    static ExecutorService create() {
        return new ThreadPoolExecutor(
                4, 8,
                30, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(100),
                Executors.defaultThreadFactory(),
                new ThreadPoolExecutor.AbortPolicy());
    }
}
```

假设任务都卡在同一个等待点，一个也没结束。按上面的配置连续提交 109 个任务：

| 到达的任务 | 会发生什么 |
| --- | --- |
| 第 1～4 个 | 各由一个核心线程开始执行 |
| 第 5～104 个 | 放入容量为 100 的队列 |
| 第 105～108 个 | 队列满了，新建 4 个工作线程直接执行这 4 个任务 |
| 第 109 个 | 8 个线程都忙，队列也满，提交时抛出 `RejectedExecutionException` |

因此排在队列里的第 5 个任务甚至可能比第 105 个更晚开始。`newFixedThreadPool` 用无界队列，`newCachedThreadPool` 则可能不断增加线程。两者积累压力的地方不同。

### 11.4 线程数是需要验证的配置

课件经验公式：

$$N_{threads} \approx N_{cpu} \times (1 + W/C)$$

`W` 是等待时间，`C` 是计算时间。例如等待 8 ms、计算 2 ms，4 核代入约为 20 个线程。把它当压测起点，同时记录排队时间、吞吐、拒绝次数和下游连接数。

如果池中 4 个工作线程都在等自己刚提交的子任务，而子任务又只能排在这个池里，就没有线程能把它们取出来。可把依赖改成异步组合，或让子任务在独立的执行器上运行。

## 12. Fork/Join 与 `CompletableFuture`

### 12.1 Fork/Join：适合可拆分计算

Fork/Join 将大任务递归拆成小任务，达到阈值后直接计算，再合并结果：

```text
计算任务
├─ 左半部分：fork，允许其他工作线程执行
└─ 右半部分：当前线程直接计算
最后 join 左半部分，合并结果
```

- `RecursiveTask<V>` 有返回值；`RecursiveAction` 无返回值。
- 工作窃取让空闲线程从其他工作线程的队列获取任务。
- 默认计算模式下，本地通常优先处理较新任务，窃取者从另一端取任务；不必死记示意图中 head/tail 的命名。
- 拆分太细会增加调度与对象创建开销，太粗则并行度不足。

`ForkBlur.java` 共享只读源数组，各子任务写入目标数组中不重叠的区间，因此无需为每个像素加锁。其本地阈值为 `10000`，补充 PPT 示例为 `100000`，应以实际源码为准。

大量普通阻塞 I/O 不适合直接压到共享 common pool；`ManagedBlocker` 等机制能处理特定阻塞情形，但不代表可以忽略容量设计。

### 12.2 `CompletableFuture`：表达任务依赖

| 方法 | 作用 |
| --- | --- |
| `supplyAsync` | 提交有结果的异步任务 |
| `thenApply` / `thenAccept` | 转换结果 / 消费结果 |
| `thenCompose` | 将返回另一个异步阶段的操作串接起来 |
| `thenCombine` | 两个阶段都完成后合并结果，不负责自动启动它们 |
| `allOf` | 等待所有阶段完成，结果类型为 `Void` |
| `anyOf` | 采用最先完成的结果或异常，不等同于“首个成功” |
| `exceptionally` / `handle` | 异常恢复 / 同时处理结果与异常 |
| `orTimeout` | 超时后让该 Future 异常完成 |

查书后用书号查库存，后一步依赖前一步，可以写 `findBook().thenCompose(book -> findStock(book.id()))`。若书目和读者偏好可以独立查询，就先启动两个任务，再用 `thenCombine` 合并。

不带 `Async` 的回调可能直接在完成上一步的线程中执行。`orTimeout()` 让等待结果的一方收到超时，底层 HTTP 请求仍可能继续。给实际的 I/O 调用也设超时，阻塞任务用合适的执行器。[CompletableFuture API](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/CompletableFuture.html)

## 13. 平台线程瓶颈与扩展性

### 13.1 I/O 等待为什么消耗并发容量

在“一个请求占用一个平台线程”的同步模型中，请求等待数据库时虽然通常不消耗大量 CPU，仍占用线程资源。增加线程可以覆盖部分等待时间，但会增加内存、调度和资源竞争成本。

课件用“线程数 × 1 MB 栈”说明量级。实际默认栈大小与平台、JVM 配置有关，**预留地址空间不等于全部已经提交的物理内存**。上下文切换也不意味着所有缓存和 TLB 必然清空，不能套用固定损耗比例。

### 13.2 Amdahl 定律

设固定任务中可并行部分比例为 `p`，处理器数量为 `N`：

$$S(N) = \frac{1}{(1-p) + p/N}$$

$$S_{max} = \frac{1}{1-p}$$

若 10% 的工作必须串行，理想加速比上限为 10。增加线程不会自动消除锁串行化，也不会让一个计算任务获得无限加速。

### 13.3 USL 与容量估算

课件给出的通用扩展性模型为：

$$X(N) = \frac{\gamma N}{1 + \sigma(N-1) + \kappa N(N-1)}$$

`γ` 表示基准吞吐量，`σ` 表示争用相关项，`κ` 表示协调相关项。它用于描述“并发增加后吞吐可能先升后降”，参数应结合测量拟合，不能直接把某个系数认作某种硬件耗时。

补充一个容量直觉：稳态下可用 Little 定律估计平均在途量 `L = λW`。例如吞吐为 1000 请求/秒、平均响应时间为 0.2 秒时，平均约有 200 个在途请求。连接数、在途请求数、每秒请求数和实际同时运行的线程数是不同指标。

## 14. Java 21 虚拟线程

### 14.1 M:N 调度与挂载、卸载

```mermaid
flowchart LR
    V["大量虚拟线程：每个任务一条执行路径"] --> S["JVM 调度器"]
    S --> C["较少的载体平台线程"]
    C --> O["OS 调度与 CPU"]
    V -->|可卸载的阻塞等待| H["保存执行状态，等待 I/O 就绪"]
    H -->|就绪后重新调度| S
```

虚拟线程运行时占用一个载体线程（carrier）。遇到支持卸载的 I/O 等待，JVM 保存它的调用栈，让载体去运行别的任务。I/O 就绪后，原任务可以在另一个载体上继续。课件中的 Continuation 指保存和恢复执行位置的机制。

等待数据库的请求很多时，这样可以少占平台线程。实际同时执行多少条 SQL，仍受连接池和数据库限制。纯计算任务的吞吐主要受 CPU 限制。[Java 21 虚拟线程指南](https://docs.oracle.com/en/java/javase/21/core/virtual-threads.html)

### 14.2 创建、等待与结果处理

```java
// Java 21 标准 API，无需 --enable-preview。
import java.util.concurrent.Executors;

public class VirtualTaskDemo {
    public static void main(String[] args) throws Exception {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> {
                Thread.sleep(100);
                return "book";
            });
            var second = executor.submit(() -> {
                Thread.sleep(100);
                return "price";
            });
            System.out.println(first.get() + " / " + second.get());
        }
    }
}
```

两个任务先提交，再等待结果。执行器的 `close()` 会等待任务结束；但它不自动实现“一个失败就取消所有兄弟任务”，任务不响应取消时也可能迟迟无法关闭。

也可以直接调用 `Thread.ofVirtual().name("worker").start(task)`，并用 `join()` 管理结束。虚拟线程是 daemon 线程，单独启动后立即让所有非 daemon 线程结束，不能保证任务完成。

通常采用一任务一虚拟线程，不通过复用虚拟线程来摊薄创建成本。虚拟线程调度器也不等于 `ForkJoinPool.commonPool()`。

### 14.3 Semaphore 限制资源并发

虚拟线程减少的是线程等待成本，数据库连接和服务配额仍需限制。信号量限制**同时执行数量**，不直接限制每秒请求速率。

```java
// Java 17+；可从虚拟线程调用。许可数量只是演示。
import java.util.concurrent.Callable;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

final class LimitedAccess {
    private final Semaphore permits = new Semaphore(30);

    <T> T call(Callable<T> operation) throws Exception {
        if (!permits.tryAcquire(200, TimeUnit.MILLISECONDS)) {
            throw new TimeoutException("等待资源许可超时");
        }
        try {
            return operation.call();
        } finally {
            permits.release();
        }
    }
}
```

只有成功取得许可才释放。这里的 200 ms 限制等待许可的时间，**不限制业务操作本身**，后者需要自己的超时。

现有数据库连接池已经限制连接数量，额外信号量是否需要、放在哪一层，取决于业务隔离目标。还要限制入口在途请求或等待规模，否则海量“等待许可的虚拟线程”仍可能耗尽内存。单 JVM 信号量也不是全局分布式限流。

### 14.4 Pinning 必须按 JDK 版本理解

| 版本范围 | 与本讲有关的行为 |
| --- | --- |
| JDK 21～23 | 持有 `synchronized` 监视器时发生某些阻塞，会导致虚拟线程无法卸载，占住 carrier |
| JDK 24 起 | JEP 491 消除了 `synchronized` 导致的这类 Pinning，不能继续套用“全部替换成 ReentrantLock” |
| 仍需关注的情况 | native / foreign 调用及实际阻塞路径，需要结合版本和诊断观察 |

Java 21 中可使用 `-Djdk.tracePinnedThreads=full` 辅助定位相关 Pinning；后续版本应使用对应版本的诊断方式，例如 JFR 的 `jdk.VirtualThreadPinned`。JDK 24 的改动已交付，不是尚未实现的展望。[JDK 24 变更说明](https://docs.oracle.com/en/java/javase/24/migrate/significant-changes-jdk-24.html)、[JDK 24 虚拟线程诊断](https://docs.oracle.com/en/java/javase/24/core/virtual-threads.html)

即使改用 `ReentrantLock` 让 carrier 可以释放，持有同一把锁执行长时间 I/O 仍然会串行化业务。首先考虑缩短临界区，再决定是否需要换锁。

### 14.5 Spring Boot 集成

Spring Boot 3.2 配合 Java 21 可以使用：

```properties
spring.threads.virtual.enabled=true
```

这影响受支持的自动配置路径，不会把应用里手动创建的所有线程池自动替换。自定义 `Executor`、`@Async` 选择、Web 容器和调度配置都应按项目核对，也不能据此承诺吞吐量翻倍。虚拟线程作为 daemon 线程还会影响仅靠后台任务维持进程的应用。[Spring Boot 3.2.12 官方文档](https://docs.spring.io/spring-boot/docs/3.2.12/reference/html/features.html#features.spring-application.virtual-threads)

## 15. Scoped Values 与结构化并发

### 15.1 先分清版本状态

| 特性 | Java 21 中的状态 | 阅读课件时的注意点 |
| --- | --- | --- |
| 虚拟线程 | 标准特性 | 补充 PPT 第 75 页的“预览”描述来自较早版本 |
| `ScopedValue` | 预览 API | Java 25 已成为标准 API |
| `StructuredTaskScope` | 预览 API | 本节代码固定为 Java 21 写法，不承诺兼容后续预览版本 |

同为 Loom 相关技术，不代表同一版本中都已正式定型。参见 [Java 21 预览 API 列表](https://docs.oracle.com/en/java/javase/21/docs/api/preview-list.html)与 [Java 25 ScopedValue](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/lang/ScopedValue.html)。

### 15.2 `ScopedValue`：有界作用域中的隐式参数

```java
// Java 21 预览 API；完整的独立示例。
public class ScopedContextDemo {
    private static final ScopedValue<String> USER = ScopedValue.newInstance();

    public static void main(String[] args) {
        ScopedValue.where(USER, "user-42").run(ScopedContextDemo::handle);
    }

    private static void handle() {
        System.out.println(USER.get());
    }
}
```

例如把读者 ID 绑定到 `ScopedValue`，这次调用里的各层都能读取。退出 `run` 后自动恢复外层绑定。嵌套调用可以建立自己的绑定。若绑定值是一张可变的 List，调用者仍能修改列表内容。

Java 21 的结构化任务作用域可把绑定传给子任务。普通线程池没有这项保证。传统的 `InheritableThreadLocal` 默认会把父线程的值传给子线程，共享的可变对象仍需同步。[Java 21 ScopedValue](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/ScopedValue.html)

### 15.3 结构化并发：统一管理相关子任务

例如一次请求需要并发查询用户与订单，两个结果都齐备才能响应。若一个任务失败，应统一决定是否取消另一个，并等待它退出。

```java
// 仅用于 JDK 21，需启用预览。
import java.util.concurrent.StructuredTaskScope;

public class StructuredDemo {
    public static void main(String[] args) throws Exception {
        try (var scope = new StructuredTaskScope.ShutdownOnFailure()) {
            var user = scope.fork(() -> "user-42");
            var orders = scope.fork(() -> 3);
            scope.join();
            scope.throwIfFailed();
            System.out.println(user.get() + ": " + orders.get());
        }
    }
}
```

- `ShutdownOnFailure`：失败时关闭作用域，向尚未结束的子任务发送中断。
- `ShutdownOnSuccess`：取得首个成功结果后关闭作用域，停止不再需要的任务。
- `close()` 等待子线程退出；取消仍是协作式的，忽略中断的任务可能拖延关闭。
- Java 21 默认 `throwIfFailed()` 用 `ExecutionException` 包装失败，不能理解为无条件原样抛出子任务异常。

结构化并发提供生命周期约束，不替代业务补偿、事务、幂等和实际 I/O 超时。[Java 21 StructuredTaskScope API](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/StructuredTaskScope.html)

保存上面两个预览示例后，使用 **JDK 21 的编译器和运行时**：

```bash
javac --enable-preview --release 21 ScopedContextDemo.java StructuredDemo.java
java --enable-preview ScopedContextDemo
java --enable-preview StructuredDemo
```

预览功能与 JDK 版本绑定，不能默认把 Java 21 预览代码直接交给另一个主版本编译或运行。

## 16. 并发模型选型与性能验证

| 工作负载 | 可优先考虑 | 仍要解决的问题 |
| --- | --- | --- |
| CPU 密集且可拆分 | 有界平台线程池、Fork/Join | 并行度、拆分阈值、共享写热点 |
| 大量独立的阻塞 I/O 请求 | 虚拟线程 + 同步调用代码 | 下游容量、超时、取消、入口负载 |
| 已有成熟异步系统 | 保留异步执行器与编排 | 执行器隔离、失败传播、上下文 |
| 流式处理、复杂数据流与需求控制 | Reactive Streams / Reactor 等 | 全链路执行模型、缓冲上限、阻塞隔离 |
| 多个相关子任务一起结束 | 结构化并发，匹配所用 JDK | 版本状态、取消响应、错误策略 |

比较 Echo 服务器时要说清负载：保持十万个空闲连接，和让十万个客户端持续发消息，对 CPU、带宽的要求完全不同。用同一 JDK、相同报文和日志设置，记录吞吐、错误率、P99、CPU 和进程内存。第 28 页的数字是课件示意。

书店作业 4 在图书查询前人为等待 200 ms，并记录处理请求的线程。可以用它观察阻塞式请求怎样由虚拟线程处理。数据库连接池的上限仍单独配置。处理多段流、需要下游按需取数据时，还可用 Reactor 的背压机制。[书店虚拟线程示例](../assignments/assignment4/BookStore_s4/ASSIGNMENT4.md)

## 17. 配套源码阅读与运行

### 17.1 建议阅读顺序

以下文件均位于 `se3353_6_multithread/src/org/reins.se3353/`。

| 文件 | 观察点 | 实际源码注意事项 |
| --- | --- | --- |
| `HelloRunnable`、`HelloThread` | 定义任务与启动线程 | 比较任务与线程是否耦合 |
| `SleepMessages`、`SimpleThreads` | 暂停、等待、取消 | 部分注释中的时间与代码值不一致 |
| `Counter`、`SynchronizedCounter`、`UnSafeMultipleThreads` | 共享计数器与锁 | 驱动当前启用的是 `SynchronizedCounter`；未在 main 中 `join` 后断言最终值 |
| [AtomicCounter](se3353_6_multithread/src/org/reins.se3353/AtomicCounter.java) | 原子计数 | `decrement()` 也调用了 `incrementAndGet()`。这个方法在并发时仍能原子执行，只是做错了加减法 |
| `Deadlock`、`Safelock` | 相反锁顺序与失败释放 | 死锁演示依赖时序；本地 Safelock 每线程循环 10 次 |
| [Drop](se3353_6_multithread/src/org/reins.se3353/Drop.java)、Producer、Consumer、[ProducerConsumerExample](se3353_6_multithread/src/org/reins.se3353/ProducerConsumerExample.java) | 等待条件与退出信号 | 末尾的 `DONE` 通知消费者退出。代码把中断异常吞掉了 |
| `SynchronizedRGB`、`SynChronizedRGBDemo`、`ImmutableRGB` | 组合读取与不可变性 | getter 各自安全不等于两次读取构成快照 |
| `ForkBlur`、`ImagePanel` | 分治与独立目标区间 | 会写出模糊图，但当前 Swing 窗口传入的是 `srcFile`，显示原图 |
| `RandomNumbers` | 线程内获取随机数生成器 | 不要据此选取安全令牌的随机方案 |
| `CreateNamedThreadsWithBuilders` | 虚拟线程命名 | 每启动一个就 `join`，因此两个任务顺序完成，并未并行启动 |
| `EchoServer`、`EchoClient` | 一个连接一个虚拟线程 | 行协议、逐行日志、缺少完整超时与服务关闭管理 |

并发示例中的 `println` 本身会改变时间与同步行为，不能靠“输出看起来没错”证明线程安全，也不适合直接拿来做计数器性能基准。

### 17.2 使用 JDK 21 编译本目录示例

先确认 `java -version` 与 `javac -version` 使用同一个合适的 JDK。以下从仓库根目录执行，将产物放在临时目录：

```bash
mkdir -p /tmp/chp-b2-classes
javac -d /tmp/chp-b2-classes \
  B2/se3353_6_multithread/src/org/reins.se3353/*.java

java -cp /tmp/chp-b2-classes org.reins.se3353.HelloRunnable
java -cp /tmp/chp-b2-classes org.reins.se3353.CreateNamedThreadsWithBuilders
```

源码目录名是 `org/reins.se3353`，包名是 `org.reins.se3353`。`javac -d` 会按包名生成类文件。配套工程的 23 个源文件已用 JDK 23 的 `javac --release 21` 编译，并运行了上面的两个入口。第 15 节另写的两个预览示例需要 JDK 21 本版的编译器，以及编译、运行时的 `--enable-preview`。

### 17.3 Echo Server 小实验

终端 A：

```bash
java -cp /tmp/chp-b2-classes org.reins.se3353.EchoServer 8080
```

终端 B：

```bash
java -cp /tmp/chp-b2-classes org.reins.se3353.EchoClient localhost 8080
```

客户端输入 `Hello` 并换行，预期看到 `echo: Hello`。服务端回传原始文本，前缀由客户端打印。输入 `bye` 结束该客户端，服务端仍可接受新连接。

## 18. 复习题

1. **`SynchronizedRGB` 的两个 getter 都加了锁，为什么颜色和名称还会对不上？** 两次调用之间锁已释放，另一个线程可以更新颜色。需要在同一次加锁期间把两个值读出，或一次取出不可变快照。
2. **库里还剩一本书，两个线程都读到了 1。只把字段改成 `volatile` 够吗？** 两次读取都可能正确。检查和扣减要作为一次操作完成，才能只放行一笔订单。
3. **能启动一万个虚拟线程，为什么还给下游加 Semaphore？** 一万个任务可以等待，数据库却可能只允许 20 个连接。许可限制同时进入的任务数，每秒能完成多少还取决于每次用多久。
4. **本地示例中哪两个名字值得对照源码？** `UnSafeMultipleThreads` 当前使用同步计数器，`AtomicCounter.decrement()` 实际执行递增。
