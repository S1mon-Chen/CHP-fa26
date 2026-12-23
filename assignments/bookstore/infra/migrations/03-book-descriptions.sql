SET NAMES utf8mb4;
USE inventory_db;
-- Only enrich the original shelf. Preserve user edits and the bulk test fixtures.
UPDATE books SET description = CASE title
  WHEN '深入理解计算机系统' THEN '跟随一段 C 程序经历编译、链接和运行，理解指令、处理器缓存、虚拟内存和进程。'
  WHEN '设计数据密集型应用' THEN '从复制、分区、并发控制与一致性出发，分析分布式存储如何处理故障。'
  WHEN 'Redis 设计与实现' THEN '剖析内存键值数据库的字典、跳表、过期删除、淘汰策略和持久化机制。'
  WHEN '活着' THEN '福贵从富家少爷变为农民，饱经战乱与亲人离世的苦难，晚年和一头老牛相依为命。'
  WHEN '中国历代政治得失' THEN '比较汉、唐、宋、明、清五朝的中央官制、选官办法、赋税与兵役，考察制度沿革。'
  WHEN '艺术的故事' THEN '从洞穴壁画到现代绘画，沿时代脉络解读画家、雕塑家与建筑师的代表作品。'
  WHEN '经济学原理' THEN '用日常决策阐明机会成本、供求关系和价格弹性，进而讨论通货膨胀与失业。'
  WHEN '深入理解 Java 虚拟机' THEN '追踪类加载、字节码执行、堆空间分配和垃圾收集，结合实例排查应用性能问题。'
  WHEN '围城' THEN '方鸿渐留学归国，在求职、恋爱和婚姻中进退两难。小说用讽刺笔法描摹知识分子对生活的幻想与失落。'
  WHEN '乡土中国' THEN '从村落共同体、血缘和地缘出发，解释差序格局、礼治秩序与传统基层社会的人际关系。'
  WHEN '写给大家看的设计书' THEN '以名片、海报和书页为例，讲解对比、重复、对齐、亲密性四个原则以及字体和色彩搭配。'
  WHEN '置身事内' THEN '从地方政府的财政收支、土地出让和招商引资，解释产业发展、城市化与地方债务之间的联系。'
  ELSE description END
WHERE id BETWEEN 1 AND 12 AND (description IS NULL OR TRIM(description) = '');
