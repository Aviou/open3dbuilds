# `open3dbuilds` 深度技术规格书（07）：CAD 内核极限优化原理、多模态视觉自检闭环与 Next.js Clean-Room 实现蓝图

> **编写目标**：回答两个核心工程问题：
> 1. **为什么参考实现的自研 CAD 内核能够生成如此平滑、锐利、高可靠且极速的 3D 模型？**（深度逆向拆解其内部 8 大底层工程优化机制）
> 2. **如何设计完整的多模型 BYOK + 多模态看图（参考图解构 / 多视角自检）迭代精修闭环**，使开源项目 `open3dbuilds` 在 Next.js + React + 100% 开源技术栈（`Replicad / OpenCascade.js` + `Manifold-3D` + `meshoptimizer` + `MuJoCo WASM` + `Vercel AI SDK v5`）上达到 1:1 的视觉品质与几何可靠性。
>
> **Clean-Room 声明**：本文档提取的均为公开计算机图形学、计算几何、编译器缓存与多模态系统架构的通用算法原理与工程不变量，全部落地设计均为面向开源生态的 100% 洁净室（Clean-Room）原创实现规范。

---

## 目录

- [1. 为什么自研 CAD 内核手感如此丝滑、锐利、稳定且极速（8 大底层工程优化全解）](#1-为什么自研-cad-内核手感如此丝滑锐利稳定且极速8-大底层工程优化全解)
  - [优化 1：混合解析 B-Rep + 隐式 SDF 剖分与「解析法线 + 25° 折痕分裂 + 夹角加权」着色管线](#优化-1混合解析-b-rep--隐式-sdf-剖分与解析法线--25-折痕分裂--夹角加权着色管线)
  - [优化 2：持久拓扑命名（Persistent Topological Naming）与四级内容寻址 DAG 增量缓存](#优化-2持久拓扑命名persistent-topological-naming与四级内容寻址-dag-增量缓存)
  - [优化 3：WASM 按需分片动态链接与自适应多线程并行调度](#优化-3wasm-按需分片动态链接与自适应多线程并行调度)
  - [优化 4：布尔/圆角鲁棒性、优雅降级阶梯与面向 LLM 的结构化故障定位](#优化-4布尔圆角鲁棒性优雅降级阶梯与面向-llm-的结构化故障定位)
  - [优化 5：双层 LOD 网格压缩（`preview.mesh` vs `design.mesh`）、7 视角软件遮挡剔除与零拷贝 Worker 传输](#优化-5双层-lod-网格压缩previewmesh-vs-designmesh7-视角软件遮挡剔除与零拷贝-worker-传输)
  - [优化 6：原生可打印性不变量（水密流形、悬垂/桥接体素扫描、自动最优摆放与 2D 多板排布）](#优化-6原生可打印性不变量水密流形悬垂桥接体素扫描自动最优摆放与-2d-多板排布)
  - [优化 7：偏斜射线网格全行程动态干涉检测与 FDM 公差配合力学仿真](#优化-7偏斜射线网格全行程动态干涉检测与-fdm-公差配合力学仿真)
  - [优化 8：零 GPU / 零浏览器依赖的纯 CPU 2×SSAA 工业审图光栅化器](#优化-8零-gpu--零浏览器依赖的纯-cpu-2ssaa-工业审图光栅化器)
- [2. 多模态看图与迭代精修闭环架构（Multimodal Vision-Loop）](#2-多模态看图与迭代精修闭环架构multimodal-vision-loop)
  - [2.1 输入侧：参考照片 / 三视图 / 实体配合件的结构化几何解构协议](#21-输入侧参考照片--三视图--实体配合件的结构化几何解构协议)
  - [2.2 验证侧：标准化四宫格 + 剖切封口 + 爆炸图 + 面标定自检闭环](#22-验证侧标准化四宫格--剖切封口--爆炸图--面标定自检闭环)
  - [2.3 视觉审图判定 Rubric、缺陷闭环终止条件与 Token 预算控制](#23-视觉审图判定-rubric缺陷闭环终止条件与-token-预算控制)
  - [2.4 多模型 BYOK 异构路由设计（Vercel AI SDK v5）](#24-多模型-byok-异构路由设计vercel-ai-sdk-v5)
- [3. `open3dbuilds` Clean-Room 全栈工程实现蓝图（Next.js App Router）](#3-open3dbuilds-clean-room-全栈工程实现蓝图nextjs-app-router)
  - [3.1 项目目录结构与模块边界](#31-项目目录结构与模块边界)
  - [3.2 核心开源依赖清单（`package.json` 规范）](#32-核心开源依赖清单packagejson-规范)
  - [3.3 混合内核 Worker 管线设计（`Replicad/OCCT` + `Manifold-3D` + 零拷贝传输）](#33-混合内核-worker-管线设计replicadocct--manifold-3d--零拷贝传输)
  - [3.4 洁净室纯 CPU/OffscreenCanvas 多视角审图器与 Vision Critique API 路由](#34-洁净室纯-cpuoffscreencanvas-多视角审图器与-vision-critique-api-路由)
  - [3.5 端到端数据流与状态机总图](#35-端到端数据流与状态机总图)
  - [3.6 工程实施里程碑与关键性能验收指标（SLO）](#36-工程实施里程碑与关键性能验收指标slo)

---

## 1. 为什么自研 CAD 内核手感如此丝滑、锐利、稳定且极速（8 大底层工程优化全解）

传统开源 Web CAD 方案（直接裸调 Three.js CSG、OpenSCAD WASM 或未经优化的 OCCT.js）常给用户留下「曲面有棱角马赫带、边线发虚、改一个参数全盘卡死 10 秒、圆角一崩整块白屏、导出的 STL 一切片就报错」的粗糙印象。

深度分析参考内核架构后，可以确认其“工业级丝滑感”并非源于某单一黑科技，而是由 **8 项环环相扣的计算几何与系统工程优化** 共同构建的结果：

```mermaid
flowchart LR
    A[参数化 DSL / 草图] --> B[优化2: 内容寻址 DAG + 四级缓存]
    B --> C[优化3: 按需分片 WASM + 自适应 Worker 池]
    C --> D[优化1: 解析 B-Rep + SDF 混合求解]
    D --> E[优化4: 崩溃热重启 + 降级阶梯 + 结构化错误]
    D --> F[优化1: 解析法线 + 25°折痕分裂 + 显式边线链]
    F --> G[优化5: 双层 LOD 压缩 + 7视角遮挡剔除 + 零拷贝]
    F --> H[优化6/7: 流形/悬垂/自动摆放/全行程碰撞检验]
    F --> I[优化8: 纯 CPU 2×SSAA 多视角审图 + 剖切封口]
    I --> J[多模态 Vision LLM 闭环精修]
```

---

### 优化 1：混合解析 B-Rep + 隐式 SDF 剖分与「解析法线 + 25° 折痕分裂 + 夹角加权」着色管线

为什么同一个模型里，机械孔位/倒角能做到刀削般锐利，而动物/握柄/晶格又能如黏土般有机平滑？答案在**双几何表示 + 分层法线求值管线**：

1. **解析 B-Rep 与隐式 SDF (`sculpt` / `carve`) 双轨分工**：
   - 机械特征（`extrude`、`revolve`、`loft`、`sweep`、`fillet`、`shell`、`thread`）运行在**精确解析 B-Rep 域**，所有面都保留真实数学定义（`plane`、`cylinder`、`cone`、`sphere`、`torus`、NURBS 曲面）。
   - 有机造型（`sculpt`：球体 `ball`、变径管道 `limb`、圆角板 `slab`、平滑并/差 `blend`、表面浮雕 `raise` 与噪点纹理 `rough`）和晶格/滚花（`carve` / `cut(where:)`：`gyroid`、`zigzag`、`inside` 距离场）运行在**隐式有向距离场（SDF）域**，在指定体素分辨率 `detail`（默认建议为整体尺寸的 `1/200`）下提取等值面，并自动清除小于 1% 体积的内部封闭空腔与悬空碎屑。
   - **关键设计边界**：隐式 SDF 转换后的实体向下游显式标记为 `isMesh = true`，仍支持平面切割、钻孔和布尔加减，但禁止在其后执行 B-Rep 专属操作（如 `fillet`、`shell`、`thread`），从源头消灭三角网强行倒圆角导致的性能雪崩与拓扑崩溃。

2. **三级法线精度策略（彻底消除圆柱高光棱角与硬边晕染）**：
   - **Level 1 — 解析微分法线（B-Rep 基本面）**：网格化输出时不依赖三角面叉积估算顶点法线，而是针对 `plane`、`sphere`、`cylinder`、`cone`、`torus` 直接将顶点坐标代入解析曲面方程求单位法向量（乘以 `outer ? 1 : -1` 决定内外向）。即使圆柱仅剖分 24 段，镜面高光依然数学级丝滑，零马赫带！
   - **Level 2 — 25° 折痕角动态顶点分裂（SDF / 雕刻曲面）**：对 `sculpt`/`carve` 生成的自由网格，设定折痕阈值 $\theta_{\text{crease}} = 25^\circ$（$\cos 25^\circ \approx 0.9063$）。遍历每个三角面时计算面积加权法线 $\vec{n}_t = (p_b - p_a) \times (p_c - p_a)$；若该顶点已有累计法线 $\vec{s}_v$ 且满足：
     $$\vec{s}_v \cdot \vec{n}_t < \cos(25^\circ)\,\|\vec{s}_v\|\,\|\vec{n}_t\|$$
     则沿 `nextCopy` 链为该顶点动态分裂出新槽位独立累加，而非强行平均。这样同一块 SDF 网格中，平滑曲面自动共享法线（丝滑），而硬切削棱线（$>25^\circ$）自动断开法线（锐利）。
   - **Level 3 — 顶点夹角加权平均（NURBS / 导入网格）**：对无解析方程的自由面与外部 STEP/STL 网格，不使用朴素面平均（易受狭长三角形污染），而是按顶点处两条边向量的夹角作为权重：
     $$w = \frac{\operatorname{atan2}(\|\vec{u}\times\vec{v}\|,\; \vec{u}\cdot\vec{v})}{\|\vec{u}\times\vec{v}\|}, \quad \vec{n}_v \mathrel{+}= w\,(\vec{u}\times\vec{v})$$
     由于权重纯粹依赖几何张角而与三角形剖分密度无关，即便相邻三角形面积相差 100 倍，着色过渡依然完全均匀。

3. **显式拓扑边界边线提取（Crisp CAD Edges）**：
   - 视口之所以像 SolidWorks / Onshape 般清晰，关键在于渲染了独立的**精确拓扑轮廓线**。内核在构建面网格的同时，依据每三角形归属的面 ID（`faceOf`）扫描共享顶点对：
     - 跨不同 B-Rep 面的半边配对后组装为连续折线链（`chains`），并在拓扑角点处打断；
     - 同一面内部的自交尖脊边（`convex`/`concave`）利用二面角最小贪心路径（`crease`）沿最锐折痕连通起止点；
     - 输出纯 `Float32Array` 线段缓冲，直接供前端以独立深度偏移（`polygonOffset`）渲染，完全不依赖易产生伪影的屏幕空间 Sobel 边缘检测。

---

### 优化 2：持久拓扑命名（Persistent Topological Naming）与四级内容寻址 DAG 增量缓存

CAD 编辑器最臭名昭著的难题是 **Topological Naming Problem**（改大底板宽度，原本倒在第 4 条边上的圆角突然跳到第 7 条边或直接报错）以及**改一个小参数整棵特征树重算**。参考内核用「语义谱系 + 几何指纹双轨命名」+「四级增量缓存」完美解决：

1. **双轨持久拓扑命名机制**：
   - **主轨 — 特征谱系树（Feature Origin Graph）**：每个 B-Rep 面携带来源标签链 `{ step, role, piece, along, from }`（例如 `block.side(left)`、抽壳内壁 `role: "inner"` 并记录 `from: [outer_origin]`）。特征步名与草图图元名共同构成确定性地址，参数变动时只要草图语义未变，面/边引用自动稳定追踪。
   - **回退轨 — 几何指纹推断（Geometric Fingerprint Inference）**：当底层布尔运算或导入 STEP 丢失原生标签时，内核启动空间索引回退：
     - 将上一步所有面按「远离原点的基准点 $\vec{F} = (317, 541, 733)$ 上的投影标量 `level`」排序并二分查找候选面（`candidates()`）；
     - 执行解析曲面同构判定 `oneSurface(face, old, flipped)`（法线/轴向共线、半径/半顶角误差 `< 1e-5`）与包围盒包含判定 `parent()`；
     - 若为 `shell` 抽壳操作且未匹配到父面，自动将所有旧面沿法向内缩 `thickness`（`sunk(face, thickness)`，平面平移、圆锥移顶点、球/圆柱/环面缩半径）再反向比对，精准反推出每一块内壁面的原始来源！
   - **稳定实体 ID 量化**：每个面/边按 `(kind, record, bbox, area, centroid)` 乘以 `1e6` 取整生成指纹键，确保同一几何拓扑在跨会话缓存与视口拾取中拥有不变的数字 ID。

2. **四级内容寻址 DAG 增量缓存**：

| 缓存层级 | 缓存键（Key） | 命中效果 | 内存控制与防泄漏策略 |
| :--- | :--- | :--- | :--- |
| **L1：操作子图步骤缓存** | `JSON.stringify([opDAG, inputPaths]) + "#" + fileHashes`（每步用 FNV-1a 生成确定性短 ID `n<base36>`） | 改下游倒角/孔参数时，上游 `extrude`/`loft`/`shell` **0 ms 直接命中** | **256 MB LRU**；对连续步骤的 `faces/edges` 数组执行跨版本字段级去重引用共享（`shareLists`），内存估算按复用率折减（最高折减 78%） |
| **L2：拓扑表增量 Diff 传输** | `lists_since = prevPart.lists_sum` | WASM 仅序列化本步新增/改动的面与边，未变面以整数索引回指上一步（`shortened` 标志） | 清理两代之前的历史中间列表（`forgetEarlierLists`），仅保留最近活动拓扑 |
| **L3：面级网格哈希缓存** | `faceId + " " + dualHash32(trianglesOfFace) + " " + isCarved` | 仅对三角形二进制双哈希发生变化的面重做法线计算与边界边线链提取，其余面零拷贝复用 `rows.drawn` | 统计陈旧缓存字节（`Tally.stale()`），超过 `32 MB` 自动换代重置 |
| **L4：装配体零件级缓存** | `part.sum`（综合源码文本 + 参数实参 + 导入文件哈希） | 装配体改一个零件或调一个关节位姿时，其余未变零件跳过整个内核构建 | 保留最近 `BUILDS = 3` 个装配体构建快照；每次构建结束下发 `dropSolids(liveOps)` 主动释放 WASM 侧废弃 B-Rep 句柄 |

---

### 优化 3：WASM 按需分片动态链接与自适应多线程并行调度

浏览器主线程和移动端设备的内存/启动预算极其严苛，如果把 30 MB 完整 CAD 内核一次性塞进单个 WASM，首次打开将卡顿 5–10 秒且容易在 iOS/低内存设备上 OOM。内核采用了三项关键系统优化：

1. **WASM 按需分片加载（Lazy Splitting via Custom Section）**：
   - 主模块 `plain.wasm` 通过 WebAssembly Custom Section `"pieces"` 声明可选子模块表；
   - 仅当特征列表真正出现对应算子时，Host 才异步拉取并实例化链接对应分片：
     - `edits` 分片：`offset_faces`、`move_faces`、`replace_faces`、`delete_faces`、`draft`
     - `hollows` 分片：`shell`、`offset`、`thicken`
     - 大装配体专享分片：`index`、`tree`、`draw`、`saver`
   - 常见基础建模（拉伸/旋转/布尔/圆角/钻孔）无需加载抽壳、直接编辑或大型 STEP 编辑分片，大幅降低冷启动下载量与编译延迟。

2. **自适应多 Worker 线程池调度**：
   - 并行度计算公式：`workers = floor(min(4, hardwareConcurrency, deviceMemoryGiB / 2, partCount / 4))`，在内存受限设备（如移动端或 `< 4 GiB`）自动降级为单线程串行并在每零件之间插入 `setTimeout(0)` 让出事件循环 + 立即 `endPart()` 释放中间句柄（`builtOneByOne`）。
   - 每个 Worker 收到零件后，将纯计算的步骤缓存结果回传主线程合并进全局 L1 缓存（`addAnswers`），既享受多核加速又保证后续交互编辑命中同一份缓存。

3. **超大 STEP 文件的流式字节范围读取与替身测绘（Stand-In Survey）**：
   - 打开数百 MB STEP 装配体时，**绝不整文件读入 WASM 堆**：先用 `index.wasm` 扫描建立每个实体（`MANIFOLD_SOLID_BREP`）的稀疏字节区间表，并用 **Varint 差分编码 (`Cursor` / `pack`)** 压缩存储；
   - 渲染时按「复用次数 / 字节数」密度排序，将相近字节区间合并为不超过 8 MB 的连续磁盘/Blob 预读窗口（`sweep` + 64-way read-ahead），并实行**先粗（`ROUGH=100`）后精（`fineness=1000`）两阶段渐进出图**；
   - 当超大文件超过单次测绘内存预算（400 MB）时，自动切换 `byStandIns` 模式：用极简虚拟球面壳（`SPHERICAL_SURFACE`）替代非共享实体先解析顶层装配树，再分批逐个测量真实几何属性，彻底突破浏览器 WASM 2–4 GB 内存天花板。

---

### 优化 4：布尔/圆角鲁棒性、优雅降级阶梯与面向 LLM 的结构化故障定位

CAD 内核最怕的不是慢，而是 **一处圆角或布尔失败就导致整颗树崩溃，且只吐出 `Standard_Failure` 这种让人类和 LLM 都束手无策的黑盒异常**。参考内核建立了完整的“防崩—降级—诊断”闭环：

1. **硬超时熔断与崩溃透明自愈**：
   - Node 环境下用 `node:vm` `runInContext(..., { timeout })` 对单次 WASM 调用实施毫秒级强行打断，防止病态曲面求交把进程卡死；
   - 一旦触发 `WebAssembly.RuntimeError`（panic）或内存溢出，内核管理器立刻销毁被污染的 WASM 实例，在全新的洁净实例上**自动热重试一次**；
   - 已超时的特定操作哈希会被登记到 5 分钟短时缓存 `timedOut`，避免用户拖动其它参数时反复撞进同一个死胡同。

2. **多级优雅降级阶梯（Graceful Degradation）**：
   - **特征级隔离**：脚本中某一行特征失败时，仅跳过该失败行并附带告警，其余前后特征继续尽力构建并出图，绝不白屏；
   - **推拉面自动保圆角回退**：`offset_faces` 默认直推失败后，自动追加 `{ blends: "keep", sides: "straight_if_refused" }` 重试一次；
   - **剖分缺面自动粗化兜底**：精细剖分（`fineness=1000`）若检测到 `facesMissing` 标志，自动以 `ROUGH=100` 重新剖分，若粗网格覆盖面数更多则自动降级采纳并保留诊断标记；
   - **可打印细网格超时兜底**：`printable` 极细剖分崩溃或超时时，自动降级为 `draw(1000)` 并打上 `rough` 位掩码（`flags |= 8`）。

3. **面向 LLM 的可行动诊断翻译 + 精确 3D 故障坐标**：
   - 将底层数百种晦涩状态码归约为精确的**自然语言修复建议**（`REFUSALS` 映射表），例如：
     - `blend.overflow` → `"The fillet or chamfer runs into a neighboring face. Try a smaller size."`
     - `hair` → `"Two faces or edges almost touch here. Change the size or position slightly."`
     - `leave most of this edge sharp` → `"That chamfer would leave most of this edge sharp. Try chamfering before filleting."`
   - **构建后自动自交/切线接触体检（`whereTouchesItself`）**：
     - `touchAtAnEdge`：将所有三角顶点排序去重后，编码有向边 `a * count + b`，若同一条有向边出现两次以上即捕获非流形重复边，并返回中点坐标 `[x, y, z] mm`；
     - `touchInsideAFace`：检测圆柱面与平面、圆柱面与圆柱面沿公切线的零厚度接触（常见于“两物体刚好相切而非微重叠”导致的布尔病态），直接向 LLM 报警 `"The part touches itself along a line. Leave a gap there, or overlap."` 并附带精确坐标和源码行号！

---

### 优化 5：双层 LOD 网格压缩（`preview.mesh` vs `design.mesh`）、7 视角软件遮挡剔除与零拷贝 Worker 传输

为了实现“卡片列表秒开 + 复杂装配体在手机/慢电脑上零重算秒开 + 多核 Worker 通信无 GC 抖动”，内核设计了一套极致紧凑的网格编解码与 LOD 调度系统：

1. **双文件分轨策略**：
   - **`preview.mesh.txt`（极速卡片预览，严格上限 `150 KB` gzip / `750 KB` JSON）**：
     - 将所有零件按包围盒尺寸归一化至 `[0, 8000]` 整型空间（`Bot = 8000`）；
     - 以递增体素步长 `Cot = [4, 12, 22, 32, 48, 72, 120, 240]` 进行空间顶点量化焊接与退化三角形剔除，保留同构实例的 4×4 矩阵复用（`copies`）；
     - 对量化后的整型坐标与索引分别执行**一阶差分编码（Delta Encoding）**：`points[i] - points[i-3]`、`corners[i] - corners[i-1]`，大幅提升 Gzip 熵压缩率；
     - 若压缩后仍超 `150 KB` 或总渲染三角超过 `400,000`，以几何级数递增误差阈值（`growth = 1.5`）迭代调用渐进边折叠简化器，直到精确压进字节预算。
   - **`design.mesh.txt`（完整交互缓存，默认预算 `6 MB`）**：
     - 在后台 Worker 线程中运行，采用 **误差-权重比贪心抽稀调度器（`Yt` / `Te`）**：为每个零件定义单位视觉误差的权重收益 `weightPerMm = weight / (tol + cbrt(nextError))`，优先简化“三角形极多但轻微抽稀肉眼几乎不可见”的零件；
     - 结合 **`meshoptimizer` WASM** 执行顶点缓存优化（`compactMesh` / `meshopt_optimizeVertexFetchRemap`）、位置重映射（`generatePositionRemap`）以及锁边界简化（`simplify(..., ["LockBorder"])`），保证简化后拼缝严丝合缝无裂纹；
     - 采用**头部 JSON + 尾随原始二进制块（`{$bytes: len}` 占位）**的自定义封包格式（`mesh 2`），并且**按零件哈希分片存储**：下次只改了装配体中的一个零件，其余零件的二进制块直接原封不动复用。

2. **大装配体视口 LOD 与 7 视角 CPU 软件遮挡剔除（`whole/simple.mjs`）**：
   - 当一个节点或子装配体的总三角形超过视口预算（默认 `most = 30,000`）时，执行三步极致裁剪：
     1. **密集小件空间聚合**：若某类重复零件仅用包围盒（12 三角）都会吃掉一半预算，将其按 `32×32×32` 网格合并成代理块；
     2. **7 方向软件光栅化可见性测算（`look` + `paint`）**：在 7 个主视向（3 正交轴 + 4 立方体对角线）上，以 `256×256`（`PIXELS = 65536`）双面 Z-Buffer（正反两面同时记录）光栅化所有零件，统计每个零件的真实暴露面积 `item.area`。**完全被外壳遮挡的内部零件（`area === 0`）直接剔除不渲染！**
     3. **拉格朗日乘子全局最优 LOD 分配（`fitted`）**：每个零件预先生成多级 16-bit 量化（`Uint16Array` `[0..65535]`）几何阶梯（原网格 + 空间聚类 `[48, 24, 12, 6, 3]` + 12 面包围盒），并记录近似视觉误差 `wrong`。通过 14 轮几何二分查找拉格朗日价格因子 $\lambda$，最小化总目标函数：
        $$\min \sum_i \left( \text{visibleArea}_i \cdot \text{wrong}_{i, l_i} + \lambda \cdot \text{triangles}_{i, l_i} \right) \quad \text{s.t.} \sum_i \text{triangles}_{i, l_i} \le \text{budget}$$
        从而把宝贵的三角形预算精准花在“大面积外露曲面”上，微小或被遮挡零件自动退化为极低面数代理体。

3. **全链路零拷贝 Worker 传输与显式堆外内存回收（`whole.mjs`）**：
   - Worker 通信封装自动递归遍历返回值，收集所有 `byteLength > 4096` 的 TypedArray 底层 `ArrayBuffer` 注入 `postMessage({ result }, transferList)`，彻底避免 10–100 MB 网格数组的结构化克隆（Structured Clone）拷贝与主线程掉帧；
   - 提供跨环境立即释放原语 `free({ buffer })`：Node.js 调用 `buffer.transfer(0)` 瞬间缩容归还操作系统；浏览器端针对 `>64 KB` 缓冲创建临时 `MessageChannel`，将 `buffer` 转移给已关闭端口，绕过 V8 延迟 GC 强制释放物理内存。

---

### 优化 6：原生可打印性不变量（水密流形、悬垂/桥接体素扫描、自动最优摆放与 2D 多板排布）

传统 3D 生成工具只管“屏幕上看像”，切片软件一导入全是破洞、浮空和满屏支撑。参考内核直接把 **FDM 3D 打印物理约束** 内置进了 `print-worker.mjs` 与排板引擎：

1. **2D 射线柱体素化流形与悬垂/桥接分析（`print-worker.mjs`）**：
   - 将网格旋转至任意候选底面法线 `down` 朝 `-Z`，自适应决定平面采样步长 $r = \max(0.2\text{ mm}, \text{span}/500, \sqrt{\text{area}/400000})$，层高固定 $F = 0.2\text{ mm}$；
   - 对所有三角形执行扫描线插值记录每像素柱体的 $Z$ 交点序列：
     - **水密流形硬校验**：若任意像素柱交点数为奇数（`f.length % 2 === 1`），立即抛出 `"The mesh isn't closed, so its overhangs are UNKNOWN."`；
   - **逐层 8 邻域支撑传播 + 桥接豁免**：
     - $z = 0$ 触床柱体标记 `out = 0`；向上逐层计算每像素到下方实体的横向悬挑距离，允许按 $60^\circ$ 最大自支撑斜角递减（每层放宽 $U = 0.2 \cdot \tan 60^\circ / \cos 22.5^\circ \approx 0.375\text{ mm}$），悬挑超过 `ledge = 2 mm` 判为待支撑区；
     - **24 方向桥接检测 (`D()`)**：对非自由边缘的悬垂孤岛，发射 24 个方向的水平探测射线，若某方向两端均在 `bridge = 50 mm` 内搭接到稳固实体，则判定为**可打印桥接**，将整条桥跨置 `out = 0` 免加支撑！
     - **薄壁下垂容忍**：允许最底层最多 4 层（`G = { layers: 4, mmOut: 6 }`）轻微牺牲下垂而不误报支撑；
   - **输出双资产**：同时返回可视化支撑柱线段 `posts`（给 3D 视口渲染预览）和**精准自然语言诊断**（如 `"starts in mid-air"`、`"slopes 72 deg from upright"`、`"spans about 65 mm"`、`"sticks out about 14 mm"` + 面积与包围盒），让 LLM 能够对症修倒角或改摆放！

2. **全自动 `print_bed` 最优摆放朝向评分（`Vhe` / `Fje` / `M$t`）**：
   - 对所有三角面法线做空间量化哈希聚类，按总面积选出 Top-K 候选平面朝向；
   - 逐一计算四项指标：**触床面积 `contact`**、**悬垂面积 `overhang`**、**高宽长细比 `slenderness`** 以及 **底面凸包倾覆平衡性 `isBalanced`**（底面最小外接矩形面积对比整件投影面积）；
   - 自动挑选最大化 `contact - overhang` 且不细长倾倒的朝向；若零件宽度超单边但小于床面对角线，还自动旋转至 $45^\circ$ 对角线方向适配热床！

3. **2D 多板排布与多材料 3MF 覆写导出（`DB` + `yWe`）**：
   - 采用按高度降序排列的 Shelf/Row 2D 装箱算法（`DB`）自动将多件装配体排布到一台或多台构建板上（支持“同色一板”或“全件混排”），导出符合 Bambu Studio / OrcaSlicer / PrusaSlicer 规范的 3MF 包，并在对象级写入每件独立的壁厚（`walls`）、填充（`infill`）、层高（`layer`）与自动开启的支撑标志。

---

### 优化 7：偏斜射线网格全行程动态干涉检测与 FDM 公差配合力学仿真

1. **偏斜抗退化射线网格静态/动态干涉检测（`overlap-worker.mjs`）**：
   - 两零件包围盒重叠时，沿重叠区最薄轴作为主投影轴，在另外两轴建立 $120 \times 120$ 网格并施加微小旋转偏斜（`j = 5 / 59.5`），从数学上规避射线恰好落在规则网格的共享边或顶点上造成奇偶判定翻转；
   - 沿每条射线用静态链表收集两网格的交点区间，计算交叠段长度，再采样最深点对双侧网格计算真实最小表面距离（`yt`），精准输出**最大穿透深度 `depth`** 与 **碰撞中心坐标 `at`**；
   - **全运动行程扫描**：对装配体中每个主动运动副（`revolute`/`prismatic` 等）在其行程 `[min, max]` 内均匀采样 **14 个位姿（`ot = 13`）**，仅对相对运动矩阵发生变化的零件对重新检测，并缓存相对刚体变换指纹（`Zt`），自动豁免 `fit` 声明的螺纹/过盈/卡扣配合区间！

2. **FDM 工艺公差与装配配合拟合（`--fit`）**：
   - 内置真实桌面级 FDM 尺寸漂移先验：打印表面相对名义尺寸偏移落在 `-0.05 mm ~ +0.10 mm`（典型值 `+0.05 mm` 偏肥），孔径方向叠加 2 倍，双打印件配合叠加 4 倍；
   - 引导模型用弹性悬臂/开槽柔性壁替代脆弱的刚性过盈（0.05 mm 窄窗），并在需要时通过虚拟位移加载与应变求解评估插拔力与断裂风险。

---

### 优化 8：零 GPU / 零浏览器依赖的纯 CPU 2×SSAA 工业审图光栅化器

参考实现中一个极具启发性的工程亮点在于：**Agent 每次执行 `$cad project --picture look.png` 自我审图时，完全没有启动 Puppeteer / Playwright 或 Headless Chrome！**

它直接在纯 JavaScript 中实现了一个约 120 行核心代码的 **CPU 2× 超采样抗锯齿（SSAA）工业 CAD 光栅化器**（位于 `cli.mjs` 的 `_7t` / `tme` / `QL`）：

- **标准化四宫格正交视图**：单张 `1280×960` PNG 包含 4 个视角（默认 `iso`、`under`、`front`、`top`，支持按需切换 `right`、`back`、`left`、`bottom`），每个象限先以 `2×` 分辨率（`1280×960`）光栅化，再经 2×2 Box Filter 下采样至 `640×480`，边缘锯齿与细线条清晰度极高；
- **高效遮挡剔除**：利用包围盒沿视图三轴极值投影（`LL(box, axis)`）与当前 Z-Buffer 对比，直接跳过被完全遮挡的小件；
- **工业视觉增强着色**：
  - 固定双面方向光（`0.45 + 0.55 * max(0, dot(n, light))`）确保背光面仍有清晰层次；
  - **暗色材质防死黑保护（`E7t` + sRGB LUT）**：对黑色/深灰零件自动在线性空间施加微量底部抬升，避免 Vision LLM 看不清深色件的结构边界；
- **剖切面奇偶模版封口 + 45° 斜线剖面纹理**：开启 `--section y=5mm` 时，在光栅化阶段用 `Uint8Array` 奇偶翻转位图（`v[gt] ^= 1`）精准捕获所有被切开的实体内部截面像素，并按零件序号交替绘制正向/反向 45° 机械制图剖面斜线（`(x ± y) % 20 < 3`），不同零件在剖视图中一目了然！
- **智能自适应反色 CAD 边线**：遍历所有显式拓扑边线，按 Z-Buffer 深度测试（含 `oVe = 3` 深度偏置防 Z-Fighting）直接叠加像素；检查周围 4 邻域亮度，若处于极暗像素之上自动切换亮灰色边线（`onDark = 60`），浅色背景用纯黑边线（`usual = 0`）；
- **零外部依赖原生 PNG 编码（`QL`）**：手写 CRC32 + `IHDR`/`IDAT`/`IEND` 区块，调用 Web 标准 `CompressionStream("deflate")` 直接输出标准 PNG，**整个四视图渲染+编码在 Node.js 中仅需 ~150–400 ms，无需任何显卡驱动或 300 MB Chromium 依赖！**

---

## 2. 多模态看图与迭代精修闭环架构（Multimodal Vision-Loop）

要让 `open3dbuilds` 在开源模型与多厂商 BYOK 环境下也能稳定产出高审美、高精度的可制造 3D 模型，**绝不能只靠“文本 Prompt → 一次生成代码”的开环模式**，必须建立“**输入侧视觉解构** + **输出侧多视角渲染自检** + **确定性几何验算**”三位一体的闭环系统。

### 2.1 输入侧：参考照片 / 三视图 / 实体配合件的结构化几何解构协议

当用户上传参考图片（产品照片、手绘草图、三视图、要包裹/适配的真实物体照片或平面 Logo）时，最常见的失败模式是：**“一眼看懂是什么东西，但长宽厚比例全错，细节特征漏掉一半”**。

Clean-Room `open3dbuilds` 的输入视觉管线严格执行 **4 步几何解构协议**：

1. **意图分流（4 类图像路由）**：
   - **A 类 — 复刻/参考造型图**：要求高度还原轮廓比例与辨识特征 → 进入完整解构 + 视觉比对闭环；
   - **B 类 — 实体配合件照片（要设计卡扣/保护壳/支架去套住实物）**：提示用户最好提供 3 张不同侧面的近景照（并附带参照物如银行卡/硬币/直尺），先用已有尺寸开建，再按像素透视比反推校准；
   - **C 类 — 平面图形 / Logo / 轮廓线**：禁止让 LLM 靠肉眼估算坐标！强制路由到内置图像矢量化工具（Potrace / ImageTracer WASM）转为精确 SVG 路径，直接供草图 `importSvg()` 拉伸/雕刻；
   - **D 类 — 问题定位图 / 局部批注图**：仅作缺陷定位上下文，不改变整体设计风格。
2. **局部裁剪放大与像素比例测算（Crop-and-Measure）**：
   - 在模型规划前，提供 `inspect_image_crop(imageId, bbox)` 工具，允许 Vision 模型放大细节区域（如卡扣、散热孔阵列、倒角过渡）进行特征计数与像素级比例量测；
   - 以用户给出的任一已知尺寸（或参照物标准尺寸）作为全局比例尺 $\alpha = \text{mm} / \text{px}$，结合透视衰减估算其余关键尺寸，输出结构化 `DesignBlueprint` JSON：
     ```ts
     export interface DesignBlueprint {
       objectType: string;
       manufacturingProcess: 'fdm_print' | 'cnc_machine' | 'laser_cut' | 'concept';
       boundingBoxMm: { x: number; y: number; z: number };
       scaleConfidence: 'exact_user_dim' | 'reference_object' | 'estimated';
       symmetry: { x: boolean; y: boolean; radialCount?: number };
       colorPalette: string[]; // 打印件强制 <= 4 主色，避免过度多色切料
       parts: Array<{
         name: string;
         role: string;
         geometryMode: 'brep' | 'sdf_sculpt' | 'hybrid';
         keyDimensionsMm: Record<string, number>;
         featureCountNotes: string; // 例如 "顶部 6 颗均匀分布的 M3 沉头孔，底面 4 条防滑筋"
         matingInterface: string;
       }>;
       distinctiveFeatures: string[]; // 不可遗漏的视觉辨识特征清单
     }
     ```
3. **杜绝“传话失真”原则（Direct Image Passthrough）**：
   - 在多 Agent 协作中，**绝不由主对话 Agent 用纯文字转述图片后只把文字发给 CAD Author Agent**；
   - 必须把原始参考图（作为多模态 `image` content part）连同 `DesignBlueprint` 一起直接送入 CAD Author 和 Vision Critic，确保几何编码与最终审图都直接对齐原图！

---

### 2.2 验证侧：标准化四宫格 + 剖切封口 + 爆炸图 + 面标定自检闭环

模型构建完成后，系统自动触发**双通道验证**（确定性几何验算 + 多模态视觉审图）：

```mermaid
sequenceDiagram
    participant User as 用户 / 主对话
    participant Sketch as Sketcher Agent (快模型)
    participant Author as CAD Author Agent (代码强模型)
    participant Kernel as Hybrid CAD Worker (Replicad+Manifold)
    participant Render as 无头审图器 (CPU 2×SSAA / OffscreenCanvas)
    participant Critic as Vision Critic (多模态前沿模型)

    User->>Sketch: 提交需求 + 参考图(可选)
    Sketch-->>User: <2s 下发 6~25 原语粗草图 (视口秒现轮廓)
    par 并行正式建模
        User->>Author: 需求 + 原始参考图 + DesignBlueprint
        loop 最多 3 轮自检迭代 (Iter 1..3)
            Author->>Kernel: 提交参数化零件/装配代码
            Kernel-->>Author: B-Rep/SDF 编译结果 + 确定性检查<br/>(流形/自交/碰撞/悬垂/最薄壁厚/精确行号报错)
            alt 编译错误或严重几何故障
                Author->>Author: 根据结构化错误与 [x,y,z] 坐标直接修复代码
            else 编译成功
                Kernel->>Render: 零拷贝传入网格 + 显式边线 + 面 ID
                Render-->>Critic: 输出标准化审图包:<br/>1) contact_4view.png (iso/under/front/top)<br/>2) section_cut.png (带 45° 斜线封口, 装配体/中空件必出)<br/>3) exploded.png (多零件装配体必出)
                Critic->>Critic: 对比 [用户需求 + 参考图 + 审图包 + 几何指标]
                Critic-->>Author: 返回结构化 VisionCritique JSON<br/>(pass/fail + 缺陷清单 + 精确修改指令)
                alt passed == true 或 达到 maxIterations
                    Author-->>User: 保存正式模型 + 推送最终 3D 视口 & 摘要
                end
            end
        end
    end
```

**审图器输出的 4 类标准诊断图**：

| 图像类型 | 默认分辨率与布局 | 捕获的核心缺陷类型 | 触发时机 |
| :--- | :--- | :--- | :--- |
| **`contact_4view.png`** | `1280×960`（2×2：`iso`、`under`、`front`、`top`，2×SSAA + 显式反色边线） | 整体轮廓比例失真、背面/底面漏封口、浮空悬空件、与参考图特征不符、外观简陋 | **每次成功构建必出** |
| **`section_cut.png`** | `1280×960`（沿主对称面 `x=0` 或 `y=0` 剖切，含不同方向 45° 斜线实心封口） | 内部干涉穿模、盲孔打穿外壁、抽壳壁厚不均、轴孔配合间隙过大/过小 | 装配体、中空壳体、或检测到内部空腔/碰撞时自动触发 |
| **`exploded.png`** | `1280×960`（沿包围盒质心向量外推 `explode=0.6`） | 零件重复叠放、紧固件遗漏、不可装配的死扣结构 | 多零件装配体首次构建与最终验收 |
| **`face_mark.png`** | 特定视角 + 目标面高亮粉色（`#f43f8e`） | 校验 LLM 选面/选边是否准确、复现用户在视口画下的手绘批注（`pen strokes`） | 局部修改或用户圈选批注时按需触发 |

---

### 2.3 视觉审图判定 Rubric、缺陷闭环终止条件与 Token 预算控制

为了让 BYOK 用户不会因为无限自检烧光 API 账单，Vision Critic 必须采用**结构化评分量表（Structured Output via Zod）+ 严格收敛策略**：

```ts
export const VisionCritiqueSchema = z.object({
  verdict: z.enum(['PASS', 'REVISE', 'FAIL_ESCALATE']),
  scores: z.object({
    proportionAndSilhouette: z.number().min(1).max(5), // 与需求/参考图比例还原度
    structuralIntegrity: z.number().min(1).max(5),     // 无浮空、无穿模、合理壁厚与连接
    manufacturability: z.number().min(1).max(5),       // 可打印/可加工、无荒谬悬垂
    industrialCraft: z.number().min(1).max(5),         // 倒角、细节层次、避免积木感
  }),
  defects: z.array(z.object({
    severity: z.enum(['critical', 'major', 'minor']),
    category: z.enum([
      'proportion', 'clipping', 'floating', 'missing_feature',
      'overhang_support', 'thin_wall', 'pose_alignment', 'aesthetics'
    ]),
    viewObservedIn: z.enum(['iso', 'under', 'front', 'top', 'section', 'exploded']),
    description: z.string(),
    actionableFix: z.string(), // 精确到零件名、参数名与建议数值方向
  })),
  needsExtraView: z.object({
    view: z.enum(['right', 'back', 'left', 'bottom']).optional(),
    section: z.object({ axis: z.enum(['x', 'y', 'z']), mm: z.number() }).optional(),
  }).optional(),
});
```

**收敛与预算护栏规则**：
1. **确定性优先（Fail-Fast）**：只有当几何编译无 Error 且确定性校验（流形闭合、无自交、静态干涉为 0）通过后，才触发 Vision Critic，避免拿明显残缺的模型浪费视觉 Token；
2. **早停机制**：第 1 轮若 `defects` 中无 `critical` 且无 `major` 且四项评分均 `>= 4`，直接 `PASS` 交付（典型简单零件仅消耗 1 次视觉调用）；
3. **最大迭代上限**：默认单次建模任务 `maxVisionRounds = 3`（用户可在 Settings 调为 `1` 省钱模式或 `5` 极致模式）；若连续两轮同一 `critical` 缺陷未消除，停止循环并向用户透明汇报当前模型与受阻点；
4. **视觉 Token 压缩**：四宫格固定 `1280×960`（对大多数视觉模型仅占 ~1,000–1,600 input tokens），单张图承载 4 个正交/等轴视角的信息量，比连发 4 张独立高清图节省 **65% 以上视觉 Token**。

---

### 2.4 多模型 BYOK 异构路由设计（Vercel AI SDK v5）

`open3dbuilds` 面向开源社区，核心定位是 **100% BYOK（Bring Your Own Key）**：用户自带 OpenAI / Provider-A / Google Gemini / OpenRouter / DeepSeek / 本地 Ollama/vLLM 密钥，系统按角色能力与延迟特征做**异构模型路由**：

| Agent 角色 | 核心能力诉求 | 推荐模型档位（BYOK 路由默认优先级） | 是否强制 Vision | 典型延迟目标 |
| :--- | :--- | :--- | :--- | :--- |
| **1. Orchestrator / Planner** | 意图理解、需求澄清、参考图初始拆解、向用户简洁汇报 | **Frontier Multimodal**<br/>AI Assistant Sonnet/Opus · GPT-4o/GPT-5 · Gemini 2.5 Pro | 有参考图时必需 | 首字 `< 1.5s` |
| **2. Sketcher（极速占位草图）** | 根据对话在 2 秒内产出 6–25 行粗几何 JSON 让 3D 视口立即可见 | **Fast / Mini Tier**<br/>AI Assistant Haiku · GPT-4.1-mini · Gemini 2.5 Flash · DeepSeek-Chat | 否 | 总耗时 `< 2.5s` |
| **3. CAD Author（几何代码主力）** | 高精度空间几何推理、编写无 Bug 的 TypeScript CAD DSL、根据报错精修 | **Top Coding / Reasoning**<br/>AI Assistant Sonnet/Opus · o3/GPT-5 · Gemini 2.5 Pro · DeepSeek-R1/V3 | 推荐（有参考图时直传） | 单轮 `8~25s` |
| **4. Vision Critic（审图质检）** | 从四宫格/剖面图精准抓出比例、穿模、浮空、倒扣、审美瑕疵 | **Strong Vision + Structured Output**<br/>AI Assistant Sonnet/Opus · GPT-4o/GPT-5 · Gemini 2.5 Pro | **强制** | 单轮 `3~6s` |
| **5. Build / Physics Planner** | 编写装配步骤、打印参数建议、MuJoCo 场景 JSON | **Balanced Fast Tier**<br/>AI Assistant Sonnet/Haiku · GPT-4.1-mini · Gemini 2.5 Flash | 否 | 单轮 `4~10s` |

**Vercel AI SDK v5 BYOK Provider Factory（Clean-Room 实现规范）**：
- **密钥零落盘安全模型**：用户在前端 Settings 输入的 API Key 仅存在浏览器 `localStorage` / WebCrypto 加密态，每次调用 Next.js API Route 时通过自定义 Header（`x-byok-anthropic`、`x-byok-openai`、`x-byok-google`、`x-byok-openrouter`、`x-byok-base-url`）随请求透传至无状态 Route Handler，服务端**严禁写入日志、数据库或磁盘**；
- **单 Key 自动降级路由**：若用户只填了**一个**厂商 Key（例如仅填了 OpenAI 或 Gemini Key），路由器自动把 5 个角色全部映射到该厂商的高/中/快子型号（如 `gpt-5` + `gpt-4.1-mini`，或 `gemini-2.5-pro` + `gemini-2.5-flash`）；若用户仅配了纯文本编程模型（如 DeepSeek-R1）而无视觉模型，系统自动优雅跳过 Vision Critic 步骤，并在 UI 提示“配置任一支持视觉的模型 Key 即可开启自动多视角审图纠错”。

```ts
// src/lib/ai/model-router.ts (Clean-Room Vercel AI SDK v5 BYOK Factory)
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { LanguageModel } from 'ai';

export type AgentRole = 'orchestrator' | 'sketcher' | 'cad_author' | 'vision_critic' | 'planner';

export interface ByokConfig {
  keys: {
    anthropic?: string;
    openai?: string;
    google?: string;
    openrouter?: string;
    custom?: { apiKey: string; baseURL: string; modelId: string; supportsVision?: boolean };
  };
  overrides?: Partial<Record<AgentRole, { provider: string; modelId: string }>>;
}

export interface ResolvedModel {
  model: LanguageModel;
  provider: string;
  modelId: string;
  supportsVision: boolean;
}

export function resolveModelForRole(role: AgentRole, cfg: ByokConfig): ResolvedModel {
  const override = cfg.overrides?.[role];
  const make = (provider: string, modelId: string, supportsVision = true): ResolvedModel => {
    if (provider === 'anthropic' && cfg.keys.anthropic) {
      return { model: createAnthropic({ apiKey: cfg.keys.anthropic })(modelId), provider, modelId, supportsVision };
    }
    if (provider === 'openai' && cfg.keys.openai) {
      return { model: createOpenAI({ apiKey: cfg.keys.openai })(modelId), provider, modelId, supportsVision };
    }
    if (provider === 'google' && cfg.keys.google) {
      return { model: createGoogleGenerativeAI({ apiKey: cfg.keys.google })(modelId), provider, modelId, supportsVision };
    }
    if (provider === 'openrouter' && cfg.keys.openrouter) {
      const or = createOpenAI({ apiKey: cfg.keys.openrouter, baseURL: 'https://openrouter.ai/api/v1' });
      return { model: or(modelId), provider, modelId, supportsVision };
    }
    if (provider === 'custom' && cfg.keys.custom) {
      const custom = createOpenAI({ apiKey: cfg.keys.custom.apiKey, baseURL: cfg.keys.custom.baseURL });
      return {
        model: custom(modelId),
        provider,
        modelId,
        supportsVision: Boolean(cfg.keys.custom.supportsVision),
      };
    }
    throw new Error(`Provider "${provider}" requested for role "${role}" has no API key configured.`);
  };

  if (override) return make(override.provider, override.modelId, true);

  // 自动按角色最优能力匹配可用 Key（支持单 Key 全自动降级）
  const priorityByRole: Record<AgentRole, Array<[string, string, boolean]>> = {
    orchestrator: [
      ['anthropic', 'claude-sonnet-4-5', true],
      ['openai', 'gpt-4o', true],
      ['google', 'gemini-2.5-pro', true],
      ['openrouter', 'anthropic/claude-sonnet-4.5', true],
    ],
    sketcher: [
      ['google', 'gemini-2.5-flash', true],
      ['openai', 'gpt-4.1-mini', true],
      ['anthropic', 'claude-haiku-4-5', true],
      ['openrouter', 'google/gemini-2.5-flash', true],
    ],
    cad_author: [
      ['anthropic', 'claude-sonnet-4-5', true],
      ['openai', 'o3', true],
      ['google', 'gemini-2.5-pro', true],
      ['openrouter', 'anthropic/claude-sonnet-4.5', true],
    ],
    vision_critic: [
      ['anthropic', 'claude-sonnet-4-5', true],
      ['google', 'gemini-2.5-pro', true],
      ['openai', 'gpt-4o', true],
      ['openrouter', 'anthropic/claude-sonnet-4.5', true],
    ],
    planner: [
      ['openai', 'gpt-4.1-mini', true],
      ['google', 'gemini-2.5-flash', true],
      ['anthropic', 'claude-haiku-4-5', true],
      ['openrouter', 'openai/gpt-4.1-mini', true],
    ],
  };

  for (const [provider, modelId, vision] of priorityByRole[role]) {
    if ((cfg.keys as Record<string, unknown>)[provider]) {
      return make(provider, modelId, vision);
    }
  }
  if (cfg.keys.custom) {
    return make('custom', cfg.keys.custom.modelId, Boolean(cfg.keys.custom.supportsVision));
  }
  throw new Error('No BYOK API key configured. Please add at least one provider key in Settings.');
}
```

---

## 3. `open3dbuilds` Clean-Room 全栈工程实现蓝图（Next.js App Router）

本节给出可直接初始化开发仓的 **Next.js App Router（单仓根结构或 Turborepo `apps/web`）** 完整工程蓝图，100% 开源可商用（MIT / Apache-2.0 / LGPL-2.1-with-exception）。

### 3.1 项目目录结构与模块边界

```text
open3dbuilds/
├── package.json
├── next.config.ts                     # 配置 WASM asyncWebAssembly + COOP/COEP headers (SharedArrayBuffer)
├── public/
│   └── wasm/                          # 静态托管分片 WASM（支持 CDN + 浏览器长期缓存）
│       ├── replicad_single.wasm       # OpenCASCADE.js B-Rep 引擎
│       ├── manifold.wasm              # Manifold-3D 布尔/SDF 引擎
│       ├── meshopt_simplifier.wasm    # meshoptimizer LOD 简化与压缩
│       └── mujoco.wasm                # MuJoCo 物理仿真引擎
├── src/
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx                   # 主工作台（左对话 + 右 3D 画布 + 顶模式栏）
│   │   └── api/
│   │       ├── chat/route.ts          # Orchestrator 流式主通道 (Vercel AI SDK v5 streamText)
│   │       ├── sketch/route.ts        # Sketcher 极速草图直出端点 (streamObject / <2s)
│   │       ├── cad-author/route.ts    # CAD Author 建模 + 工具调用循环端点
│   │       ├── vision/
│   │       │   ├── analyze-ref/route.ts   # 参考图裁剪/比例反推 -> DesignBlueprint JSON
│   │       │   └── critique/route.ts      # 接收 4-view/section PNG -> VisionCritique JSON
│   │       └── keys/validate/route.ts # BYOK 连通性与模型能力探测（零存储）
│   ├── components/
│   │   ├── viewport/
│   │   │   ├── CadCanvas.tsx          # R3F 主画布（Classic CAD / Realistic PBR 双模式）
│   │   │   ├── CrispEdgesLayer.tsx    # 显式拓扑边线渲染层（LineSegments + 深度偏置）
│   │   │   ├── SectionStencilCap.tsx  # 剖切面模板封口 + 45° 斜线 GLSL 着色器
│   │   │   ├── ExplodeController.tsx  # 装配体包围盒外推爆炸动画
│   │   │   ├── MeasureOverlay.tsx     # 拓扑面/边/圆心吸附测量工具
│   │   │   ├── PrintBedView.tsx       # 热床排板 + 支撑柱预览 + 悬垂高亮层
│   │   │   └── AgentCursorOverlay.tsx # Agent 实时操作状态胶囊与 3D 锚点光标
│   │   ├── studio/
│   │   │   ├── TopModeBar.tsx         # Editor / Try it / Build it / Stress Test 切换
│   │   │   ├── PartsTreeDrawer.tsx    # 零件树、参数滑块、特征回退/抑制
│   │   │   ├── ChatSidebar.tsx        # 多模态上传（参考图/STEP/STL）+ 非阻塞问卷卡
│   │   │   └── ByokSettingsModal.tsx  # 多模型 BYOK 密钥与角色路由配置弹窗
│   │   └── simulation/
│   │       ├── TryItSandbox.tsx       # MuJoCo WASM 实时物理交互沙盒
│   │       └── BuildItStudio.tsx      # 分步装配动画、BOM 清单与 3MF/STEP/STL 导出
│   ├── lib/
│   │   ├── ai/
│   │   │   ├── model-router.ts        # Vercel AI SDK v5 多模型 BYOK 异构路由器
│   │   │   ├── prompts/               # Clean-Room 系统提示词（orchestrator / sketcher / author / critic）
│   │   │   └── schemas.ts             # Zod Schemas (DesignBlueprint, VisionCritique, SketchDSL)
│   │   ├── kernel/
│   │   │   ├── dsl-runtime.ts         # 声明式 CAD Builder API（包装 Replicad + Manifold 统一原语）
│   │   │   ├── dag-cache.ts           # 四级内容寻址 LRU 缓存（FNV-1a + 256MB 预算 + 面级哈希）
│   │   │   ├── topo-naming.ts         # 特征谱系 + 解析曲面指纹回退命名器
│   │   │   ├── normals-and-edges.ts   # 解析法线求值 + 25° 折痕分裂 + 夹角加权 + 边线链提取
│   │   │   ├── mesh-codec.ts          # preview.mesh（Delta+Gzip）& design.mesh（meshopt LOD）编解码
│   │   │   ├── error-translator.ts    # OCCT/Manifold 异常 -> LLM 可行动修复建议 + 3D 坐标
│   │   │   ├── exporters/
│   │   │   │   ├── export-3mf.ts      # fflate 生成多板/多参数 3MF
│   │   │   │   ├── export-stl.ts      # 二进制 STL（带法线校验与镜像翻转修正）
│   │   │   │   └── export-step.ts     # Replicad STEP AP214/AP242 导出 + 装配体合并
│   │   │   └── checks/
│   │   │       ├── printability.ts    # 2D 射线柱流形/60°悬垂/50mm桥接/自动最优摆放/2D排板
│   │   │       ├── collision.ts       # 偏斜 120×120 射线网静态 + 14 步全行程动态碰撞检测
│   │   │       └── self-intersect.ts  # 重复有向边 & 切线零厚度自交体检
│   │   ├── vision/
│   │   │   ├── cpu-rasterizer.ts      # 零 GPU 2×SSAA 四宫格 + 剖切斜线封口 + 反色边线 PNG 渲染器
│   │   │   ├── offscreen-capture.ts   # 浏览器端 WebGL2 OffscreenCanvas 高清 PBR 截图备选器
│   │   │   └── refinement-loop.ts     # 前端/服务端协同的「编译 → 渲染 → Vision 审图 → 修复」状态机
│   │   └── vfs/
│   │       └── project-store.ts       # 虚拟文件系统（VFS）+ 内容寻址版本快照（v1..vN）+ 语义参数 Diff
│   ├── workers/
│   │   ├── cad-kernel.worker.ts       # 主几何 Worker（懒加载 Replicad + Manifold，支持崩溃热重启）
│   │   ├── print-check.worker.ts      # 可打印性体素分析 + 自动摆放独立 Worker
│   │   ├── overlap.worker.ts          # 静态/动态碰撞检测独立 Worker
│   │   ├── mesh-pack.worker.ts        # meshoptimizer 异步抽稀与 preview/design.mesh 压缩 Worker
│   │   └── mujoco.worker.ts           # MuJoCo 固定步长物理仿真 Worker
│   └── stores/
│       └── useWorkbenchStore.ts       # Zustand 全局工作台状态（项目 VFS、选中拓扑、视口状态、迭代日志）
```

---

### 3.2 核心开源依赖清单（`package.json` 规范）

```json
{
  "name": "open3dbuilds",
  "version": "0.1.0",
  "private": true,
  "dependencies": {
    "next": "^15.3.0",
    "react": "^19.1.0",
    "react-dom": "^19.1.0",
    "three": "^0.175.0",
    "@react-three/fiber": "^9.1.0",
    "@react-three/drei": "^10.0.0",
    "replicad": "^0.19.0",
    "replicad-opencascadejs": "^0.20.0",
    "manifold-3d": "^3.1.0",
    "meshoptimizer": "^0.22.0",
    "mujoco-js": "^0.0.7",
    "ai": "^5.0.0",
    "@ai-sdk/anthropic": "^2.0.0",
    "@ai-sdk/openai": "^2.0.0",
    "@ai-sdk/google": "^2.0.0",
    "zustand": "^5.0.0",
    "fflate": "^0.8.2",
    "zod": "^3.24.0",
    "lucide-react": "^0.487.0"
  },
  "devDependencies": {
    "@types/three": "^0.175.0",
    "@types/node": "^22.0.0",
    "typescript": "^5.8.0",
    "tailwindcss": "^4.1.0"
  }
}
```

> **Next.js 关键配置提示（`next.config.ts`）**：
> 1. 启用 `webpack.experiments = { asyncWebAssembly: true, layers: true }`（或 Turbopack 静态托管 `public/wasm/*.wasm` 通过 `fetch` + `WebAssembly.compileStreaming` 懒加载，更推荐后者以避免打包体积爆炸）；
> 2. 配置 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: require-corp`，以解锁 `SharedArrayBuffer` 及多线程 WASM 能力。

---

### 3.3 混合内核 Worker 管线设计（`Replicad/OCCT` + `Manifold-3D` + 零拷贝传输）

如何在开源生态中 1:1 复现“解析 B-Rep 的精准圆角/STEP + 隐式 SDF 的丝滑雕刻/晶格 + 永不崩溃”？核心是**双引擎统一抽象层 + 零拷贝 `Transferable` 协议**：

1. **双引擎协同分工**：
   - **主轨 `Replicad`（OpenCASCADE.js WASM）**：负责 90% 的工程机械建模（草图约束、拉伸、旋转、扫掠、放样、圆角/倒角、抽壳、精确面/边拓扑枚举与解析法线提取、原生 STEP 导出）。
   - **副轨 `Manifold-3D`（Apache-2.0 WASM）**：
     - 承接 `sculpt`（通过自定义 SDF 表达式 `Manifold.levelSet(sdfFn, bounds, detail)` 生成 100% 保证水密流形的有机实体、晶格 `gyroid`、滚花纹理）；
     - 承接外部高面数 STL 导入、网格布尔差集/并集、以及 **OCCT 复杂布尔失败时的鲁棒降级兜底**（自动将两 B-Rep 细剖分后转 `Manifold` 执行保证成功的水密布尔，并向 LLM 返回 `isMesh: true` 告警提示）。
2. **解析法线 + 25° 折痕分裂后处理（`src/lib/kernel/normals-and-edges.ts`）**：
   - 对 Replicad `shape.mesh({ tolerance, angularTolerance })` 产出的每个面，保留 OCCT 解析曲面法线与 `faceGroups` 映射，直接构造显式轮廓边 `shape.meshEdges()`；
   - 对 Manifold `levelSet` / `sculpt` 产出的三角网，在 Worker 中执行 25° 折痕角顶点分裂算法（`splitNormalsByCreaseAngle(positions, indices, 25)`），输出独立顶点缓冲与光滑/锐利混合法线，同时提取二面角 `> 25°` 的硬折痕线段注入 `edges` 缓冲。
3. **零拷贝 Worker 消息契约**：

```ts
// src/workers/protocol.ts — 零拷贝 Transferable 契约
export interface KernelBuildRequest {
  requestId: string;
  files: Record<string, string>; // 虚拟文件系统中的所有 .obp.ts / .oba.ts
  entry: string;
  quality: 'draft' | 'standard' | 'printable'; // draft=粗网格快出图, standard=视口精修, printable=导出极细
  pose?: Record<string, number>;
  runChecks?: {
    selfIntersect?: boolean;
    overhangs?: boolean;
    collisions?: boolean;
  };
}

export interface PackedPartMesh {
  partId: string;
  contentHash: string;         // 命中浏览器缓存时可省略下方大缓冲
  positions: Float32Array;     // [x0,y0,z0, ...] (Transferable)
  normals: Float32Array;       // 解析法线或 25° 折痕分裂法线 (Transferable)
  indices: Uint32Array;        // 三角索引 (Transferable)
  faceOf: Uint32Array;         // 每三角形所属拓扑面索引 (Transferable)
  edgeLines: Float32Array;     // 显式 CAD 锐利边线线段对 [x0,y0,z0,x1,y1,z1,...] (Transferable)
  facesMeta: Array<{
    stableId: string;          // 持久拓扑命名 ID（特征谱系 + 几何指纹）
    kind: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'freeform';
    area: number;
    normal?: [number, number, number];
    radius?: number;
    firstTri: number;
    triCount: number;
  }>;
  bbox: [number, number, number, number, number, number];
  volumeMm3: number;
  isWatertight: boolean;
  isMeshOnly: boolean;         // true 表示经由 SDF/STL，不支持导出原生解析 STEP
}

export interface KernelBuildResponse {
  requestId: string;
  elapsedMs: number;
  cacheHitRatio: number;       // 0..1，用于前端性能遥测
  parts: PackedPartMesh[];
  instances: Array<{
    bodyId: string;
    partId: string;
    matrix16: Float32Array;
    colorHex: string;
    material: string;
  }>;
  diagnostics: Array<{
    severity: 'error' | 'warning' | 'info';
    code: string;
    file?: string;
    line?: number;
    atMm?: [number, number, number]; // 精确 3D 故障点（供视口标红 + LLM 定向修复）
    message: string;
    suggestedFix?: string;           // 翻译后的 LLM 可行动修改建议
  }>;
}

// Worker 发送端自动收集 >4KB 的 ArrayBuffer 实现零拷贝移交
export function collectTransferables(obj: unknown, set = new Set<Transferable>()): Transferable[] {
  if (ArrayBuffer.isView(obj) && obj.buffer.byteLength > 4096) {
    set.add(obj.buffer);
  } else if (Array.isArray(obj)) {
    for (const item of obj) collectTransferables(item, set);
  } else if (obj && typeof obj === 'object') {
    for (const val of Object.values(obj)) collectTransferables(val, set);
  }
  return Array.from(set);
}
```

4. **崩溃热重启守护（Worker Supervisor）**：
   - 主线程封装 `CadKernelSupervisor`：维护单任务硬超时计时器（默认 `draft: 15s`、`standard: 45s`、`printable: 120s`）；若 Worker 触发超时或 `onerror`（WASM abort/OOM），立即 `worker.terminate()` 释放全部内存、自动拉起新 Worker，并把导致崩溃的步骤哈希记入 `crashCache` 防止重复卡死，同时向 LLM 返回结构化 `OUT_OF_TIME` / `KERNEL_CRASHED` 提示（建议降低 `detail` 精度或拆解布尔操作）。

---

### 3.4 洁净室纯 CPU/OffscreenCanvas 多视角审图器与 Vision Critique API 路由

为了同时支持**浏览器纯前端本地审图（零服务端算力）**与**无头 Node.js 自动化测试/CI 审图**，`open3dbuilds` 提供双模式渲染管线：

- **模式 A（推荐默认，零 WebGL 上下文竞争）**：`src/lib/vision/cpu-rasterizer.ts` — 100% 洁净室 TypeScript 实现的纯 CPU 2×SSAA 正交多视角光栅化器（约 300 行代码），直接消费 `PackedPartMesh` 的 `positions`、`indices`、`edgeLines` 与 `faceOf`：
  - 内置 4 视角相机矩阵（`iso`、`under`、`front`、`top`）+ 可选 `right/back/left/bottom`；
  - 支持任意轴向 `--section` 剖切：利用奇偶模板缓冲（`stencil[px] ^= 1`）绘制实心剖面封口，并按零件索引渲染正反 45° 斜线剖面阴影；
  - 支持深色材质防死黑亮度抬升 + 邻域亮度自适应反色 CAD 边线；
  - 用 `fflate.zlibSync` 打包为标准 `1280×960` PNG `Uint8Array`（转 Base64 即可直接喂给 Vercel AI SDK `image` 字段）。
- **模式 B（真实 PBR 材质审图）**：在浏览器端通过 Three.js 隐藏 `OffscreenCanvas` 复用主场景灯光与 PBR 材质渲染 `Realistic` 视角，用于检查透明玻璃/金属反光等外观效果。

**Vision Critique API Route（`src/app/api/vision/critique/route.ts`）核心实现**：

```ts
// src/app/api/vision/critique/route.ts
import { generateObject } from 'ai';
import { resolveModelForRole, type ByokConfig } from '@/lib/ai/model-router';
import { VisionCritiqueSchema } from '@/lib/ai/schemas';

export const maxDuration = 60;

export async function POST(req: Request) {
  const body = await req.json() as {
    userPrompt: string;
    blueprintJson?: unknown;
    referenceImages?: string[];    // data:image/...;base64,...
    contactSheetPng: string;       // 1280x960 4-view contact sheet (iso/under/front/top)
    sectionCutPng?: string;        // optional section cut with hatched solid caps
    explodedPng?: string;          // optional exploded assembly view
    geometryMetrics: {
      overallBboxMm: [number, number, number];
      partCount: number;
      overhangWarnings: string[];
      collisionWarnings: string[];
      minWallMm?: number;
    };
    iteration: number;
    byok: ByokConfig;
  };

  const resolved = resolveModelForRole('vision_critic', body.byok);
  if (!resolved.supportsVision) {
    return Response.json({ skipped: true, reason: 'Configured model does not support vision.' });
  }

  const content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; image: string }
  > = [
    {
      type: 'text',
      text: [
        `You are a Principal Industrial Designer & Mechanical CAD Reviewer (Iteration ${body.iteration}).`,
        `User Request: ${body.userPrompt}`,
        body.blueprintJson ? `Target Blueprint: ${JSON.stringify(body.blueprintJson)}` : '',
        `Deterministic Geometry Telemetry: ${JSON.stringify(body.geometryMetrics)}`,
        `Inspect the standardized 4-view contact sheet (top-left: iso, top-right: under, bottom-left: front, bottom-right: top)` +
          `${body.sectionCutPng ? ', the hatched section-cut view' : ''}` +
          `${body.explodedPng ? ', and the exploded view' : ''}.`,
        `Flag ONLY concrete geometric, proportion, clipping, floating, overhang, or craft defects with exact actionable fixes.`,
      ].filter(Boolean).join('\n'),
    },
    ...(body.referenceImages ?? []).map((img) => ({ type: 'image' as const, image: img })),
    { type: 'image', image: body.contactSheetPng },
    ...(body.sectionCutPng ? [{ type: 'image' as const, image: body.sectionCutPng }] : []),
    ...(body.explodedPng ? [{ type: 'image' as const, image: body.explodedPng }] : []),
  ];

  const { object } = await generateObject({
    model: resolved.model,
    schema: VisionCritiqueSchema,
    messages: [{ role: 'user', content }],
    temperature: 0.1,
  });

  return Response.json({
    critique: object,
    modelUsed: `${resolved.provider}:${resolved.modelId}`,
  });
}
```

---

### 3.5 端到端数据流与状态机总图

下面汇总了 `open3dbuilds` 从用户发出一句需求（加参考图）到最终产出可 3D 打印 / 可物理仿真 / 可导出 STEP 的完整端到端状态机：

```mermaid
stateDiagram-v2
    [*] --> Intake: 用户输入文本 + 可选参考图/STEP/STL
    Intake --> RefAnalyze: 含参考图
    Intake --> FastSketch: 纯文本新建
    RefAnalyze --> FastSketch: 输出 DesignBlueprint (保留原图直传)

    state "并发双轨启动 (降低体感等待至 <2s)" as FastSketch {
        [*] --> SketchStream: Sketcher (快模型) 流式输出 6~25 原语轮廓
        SketchStream --> ViewportDraft: R3F 视口即时渲染占位轮廓 + Agent 光标
    }

    FastSketch --> AuthorGen: CAD Author (强代码模型) 编写参数化 .obp.ts / .oba.ts
    AuthorGen --> KernelCompile: CadKernelWorker (L1~L4 缓存 + Replicad/Manifold)

    KernelCompile --> AuthorFix: 编译错误 / 自交 / 崩溃热重启报告
    AuthorFix --> KernelCompile: 根据 [x,y,z] 坐标 + 修复建议定向改代码

    KernelCompile --> DetChecks: 编译成功 -> 并行跑 print-check + overlap Worker
    DetChecks --> HeadlessRender: 零拷贝网格送入 CPU 2×SSAA 审图器
    HeadlessRender --> VisionCritique: 4-view (+ section/exploded) -> Vision Critic

    VisionCritique --> AuthorFix: verdict == REVISE 且 iter < maxRounds
    VisionCritique --> Finalize: verdict == PASS 或达到 maxRounds

    state Finalize {
        [*] --> PackMesh: mesh-pack Worker 生成 preview.mesh + design.mesh
        PackMesh --> SaveSnapshot: VFS 落盘新版本 vN + 语义参数 Diff
        SaveSnapshot --> AsyncTabs: 可选异步生成 Try it (MuJoCo) & Build it (3MF 排板)
    }

    Finalize --> [*]: 视口无缝热更新 + 简洁中文/英文工程交付摘要
```

---

### 3.6 工程实施里程碑与关键性能验收指标（SLO）

为了避免一次性工程过度复杂，建议按 **4 个递进里程碑** 落地 `open3dbuilds`：

| 阶段 | 核心交付物 | 关键性能 / 质量验收指标（SLO） |
| :--- | :--- | :--- |
| **Phase 1：混合内核与渲染底座** | `cad-kernel.worker.ts`（Replicad + Manifold）、解析法线 + 25° 折痕分裂、显式 CAD 边线、L1/L3 缓存、零拷贝传输、R3F 视口 + 剖切斜线封口 | 常规 10 步机械件全量构建 `< 1.2s`；改下游圆角/孔参数增量重算 `< 150ms`；圆柱无马赫带、硬边无漏光；WASM 崩溃 100% 自动热重启不白屏 |
| **Phase 2：BYOK 多模型与视觉自检闭环** | Vercel AI SDK v5 `model-router.ts`、Sketcher 秒级占位草图、`cpu-rasterizer.ts` 四宫格 + 剖面图、`analyze-ref` 与 `critique` API 路由 | 首个草图轮廓出现在视口 `< 2.5s`；单次 4-view 2×SSAA 渲染 `< 400ms`（纯 CPU）；参考图建模 3 轮内消除 95% 明显浮空/穿模/比例失真 |
| **Phase 3：可打印性、动态碰撞与制造导出** | `print-check.worker.ts`（水密/60° 悬垂/50mm 桥接/自动最优摆放）、`overlap.worker.ts`（14 步动态干涉）、3MF/STL/STEP 导出、`mesh-pack.worker.ts` | 100% 拦截非流形破洞与浮空件；3MF 导出经 Bambu Studio / OrcaSlicer / PrusaSlicer 原生零报错切片；`preview.mesh` 严格 `< 150 KB` |
| **Phase 4：物理沙盒与分步装配工作室** | `mujoco.worker.ts`（Try it 实时交互物理）、`Build it` 分步动画与自动多板排布、版本历史与语义参数 Diff | 60 FPS 流畅拖拽关节与刚体碰撞；装配体修改单件后 Diff 准确高亮“仅需重打变动件” |

---

## 附：架构核心取舍速查表

| 工程抉择 | 参考实现方案 | `open3dbuilds` 洁净室开源等价方案 | 保留的决定性优势 |
| :--- | :--- | :--- | :--- |
| **解析 B-Rep 内核** | 自研 Rust→WASM 分片内核 | `replicad` + `replicad-opencascadejs`（懒加载 WASM） | 精确解析法线、工业级倒圆角/放样、原生 STEP 导出 |
| **有机雕刻 / 晶格 / 鲁棒布尔** | 自研 SDF `sculpt` / `carve` | `manifold-3d`（`levelSet` SDF + 保证水密流形 CSG） | 零破洞、支持有机形体与晶格、OCCT 布尔失败兜底 |
| **曲线平滑 + 硬边锐利** | 解析法线 + 25° 折痕分裂 + 显式边线链 | 同等数学公式独立实现于 `normals-and-edges.ts` | 机械硬边如刀削，有机曲面丝滑无马赫带 |
| **增量编辑极速响应** | 步骤 DAG 哈希 + 面级双哈希 + 256MB LRU | `dag-cache.ts` + 零件哈希复用 + 零拷贝 `Transferable` | 改参不重算未变动特征与未变动面 |
| **无头多视角审图** | 纯 JS 2×SSAA 光栅化 + 奇偶剖面封口 | `cpu-rasterizer.ts` + `fflate` 原生 PNG 编码 | 零 GPU / 零 Playwright 依赖，跨浏览器与 Node 毫秒出图 |
| **多模型视觉闭环** | 封闭单厂商多 Agent 编排 | Vercel AI SDK v5 多厂商 BYOK 异构路由 + Zod 审图量表 | 用户自带任意 Key，快慢模型解耦，3 轮收敛防烧钱 |
