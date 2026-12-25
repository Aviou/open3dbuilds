# `open3dbuilds` 技术规格书（三）：CAD DSL、几何内核与四格式制造导出管线

> **文档定位**：本文档基于对参考系统（3D Builds / OpenBuildDSL / OpenKernel）架构、依赖声明、DSL 规范、示例工程（Case 1 狮子公仔、Case 2 可调手机支架）与客户端导出/比对管线的深度逆向工程剖析，提炼其核心工程机制，并严格遵循 **Clean-Room（洁净室）原则**，为开源项目 `open3dbuilds` 设计一套 100% 原创、基于成熟开源 WASM/npm 生态的参数化 CAD DSL、混合几何内核、增量差异分析与四格式制造导出蓝图。

---

## 目录

1. [底层几何内核与开源依赖深度剖析](#1-底层几何内核与开源依赖深度剖析)
2. [参数化零件 DSL（`*.part`）与装配 DSL（`main.asm`）深度拆解](#2-参数化零件-dslpart与装配-dslmainasm深度拆解)
3. [打印机公差体系、版本变更与语义参数 Diff 引擎](#3-打印机公差体系版本变更与语义参数-diff-引擎)
4. [四格式制造导出管线（3MF / STL / Shop ZIP / STEP AP242）](#4-四格式制造导出管线3mf--stl--shop-zip--step-ap242)
5. [Clean-Room `open3dbuilds` CAD 引擎架构蓝图](#5-clean-room-open3dbuilds-cad-引擎架构蓝图)

---

## 1. 底层几何内核与开源依赖深度剖析

### 1.1 关键发现：并非 OCCT 或 Manifold，而是自研 Rust→WASM 模块化混合内核（OpenKernel）

通过剖析 `THIRD_PARTY_NOTICES.txt`、`NOTICE-script.txt`、`solver/THIRD_PARTY_NOTICES.txt`、`physics/THIRD_PARTY_NOTICES.txt`、`third-party-licenses.js`、`wasm.mjs` 以及对 `kernel/piece-1..5.txt` 中全部 WebAssembly 二进制段（Import / Export Section）的直接解码，我们得出一个核心结论：

**参考系统并没有使用 OpenCASCADE（OCCT）、Manifold、Parasolid 或 ACIS 等现有几何内核，而是内置了一套从零用 Rust 编写并编译为 WebAssembly 的自研 CAD 内核 `OpenKernel`（`rustc 1.95.0-nightly`）**，辅以自研 FEA/打印强度求解器（Rust→WASM）和未修改的 DeepMind **MuJoCo 4.1.0** 刚体物理引擎。

#### 1.1.1 全栈第三方开源依赖清单（按层级）

| 层级 | 组件 / 包名 | 许可证 | 工程用途 |
|---|---|---|---|
| **OpenKernel CAD 内核 & Solver（Rust→WASM）** | Rust stdlib / `compiler-builtins` / `dlmalloc` / `hashbrown` / `indexmap` / `serde` / `serde_json` | MIT / Apache-2.0 | WASM 运行时内存管理、确定性哈希表、JSON/二进制序列化 |
| | `rust-lang/libm 0.2.16` + `fdlibm / FreeBSD msun` + `CORE-MATH` | MIT / SunPro | 跨浏览器/跨平台严格一致的 IEEE-754 数学函数（避免 JS `Math` 差异导致拓扑不一致） |
| | `CPython math.fsum` / Hettinger 精确求和 + **J. Shewchuk 自适应精度谓词** | PSF-2.0 / 0BSD / Public | 消除浮点舍入误差，保证 B-Rep 布尔求交与共面判定的数值鲁棒性 |
| | **Delaunator** (Mapbox) | ISC | 2D 约束/自由 Delaunay 三角剖分（用于平面草图/曲面网格化） |
| | **PNPOLY** (W. R. Franklin) & **softSurfer** (Dan Sunday) | Permissive | 高速点在多边形内（Point-in-Polygon / Winding Number）判定 |
| | **Möller–Trumbore** 算法 | MIT | 射线与三角形求交（拾取、截面、厚度与间隙测量） |
| | `de Berg et al.` / `Sutherland–Hodgman` / `QUADPACK` / `Shepperd` | 学术公开算法 | 计算几何、多边形裁剪、自适应数值积分（样条/惯量）、旋转矩阵转四元数 |
| | `ttf-parser 0.25.1` + 嵌入式字体（`Poppins 4.004`, `Lora 3.008`, `Geist Mono 1.701`） | MIT / Apache-2.0 / OFL-1.1 | 直接在 `script.wasm` 内将文字轮廓转为可拉伸/雕刻的 2D 贝塞尔曲线 |
| | `rustc-hash` / `xxHash` / `FNV-1a` / `MurmurHash3` / `SplitMix64` / `foldhash` | MIT / BSD-2 / Zlib | 几何体内容哈希、缓存键与确定性抖动（`jitter`） |
| **物理仿真层（WASM）** | **MuJoCo 4.1.0** (`physics/mujoco.txt`) | Apache-2.0 | 铰链/滑轨运动学、卡扣按压力（Detent click）、翻倒稳定性仿真 |
| **前端 3D 渲染与导出层（JS/npm）** | **three** `0.187.0` | MIT | WebGL 视口渲染、法线/包围盒计算、矩阵变换 |
| | **meshoptimizer** `1.1.1` | MIT | 网格顶点重排、增量压缩与简化（用于 `preview.mesh.txt` / `design.mesh.txt`） |
| | **fflate** `0.8.4` | MIT | Web Worker 内零依赖高速 ZIP/Deflate 打包（用于 3MF 与多零件 Shop ZIP） |
| | `react 19.3.1` / `@base-ui/react 1.9.0` / `@tanstack/react-virtual` / `reselect` | MIT | UI 框架、虚拟列表（Feature Tree / Parts）、派生状态缓存 |

---

### 1.2 WASM 拆包与按需动态链接架构（30.91 MB 内核的浏览器优化）

参考系统的 WASM 分发设计极其精妙，解决了大型 CAD 内核在浏览器中首屏加载慢的问题：

1. **分片打包与完整性校验**：将所有 WASM 模块分别 Gzip 压缩后 Base64 编码，拼接为单一连续流并按固定 `4,190,000` 字节切分为 `piece-1.txt` ~ `piece-5.txt`（共 ~16.5 MB 文本，解压后 **30.91 MB 原始 WASM**）；加载时按字节偏移区间切片、经浏览器原生 `DecompressionStream("gzip")` 解压，并对每个模块执行 `crypto.subtle.digest("SHA-256")` 校验。同时针对 WebKit（`AppleWebKit/6`）在编译前执行字节码补丁（向函数体注入栈清理序列）规避 Safari WASM 引擎 Bug，并支持动态改写 WASM Memory Section 上限（`_()` 函数）。
2. **动态链接 WASM Side-Module（按需加载）**：`plain.wasm` 作为主模块导出线性内存、函数表及上千个内部函数符号（命名空间 `554cd4da0799.*`），而重量级扩展能力（`hollows`、`edits`、`files`）作为动态链接侧模块，只在 OpenBuildDSL 脚本真正用到 `shell`/`offset`/`import STEP` 时才触发 `host.need(name)` 懒加载！

| WASM 模块 | 原始大小 | 压缩 Base64 大小 | 链接方式 | 核心职责与关键导出符号 |
|---|---:|---:|---|---|
| `script.wasm` | 5.04 MB | 2.48 MB | 独立（导入 `kernel.call/take`） | OpenBuildDSL 词法/语法解析、单位推导、公式求值、字体解析、网格空间查询（`mesh_gap`, `mesh_nearest`, `mesh_rays`） |
| `plain.wasm` | 9.48 MB | 5.11 MB | **核心主模块**（导出内存与函数表） | 核心 B-Rep 造型、草图布尔、拉伸/旋转/放样/扫掠、圆角/倒角、SDF `sculpt`、布尔求交（`plain_run`, `plain_call`, `plain_lay`） |
| `hollows.wasm` | 1.12 MB | 0.61 MB | 侧模块（导入 `plain` 319 个符号） | 抽壳（`shell`）与等厚偏置壳体算法 |
| `edits.wasm` | 3.71 MB | 2.04 MB | 侧模块（导入 `plain` 766 个符号） | 直接建模操作（面偏置 `offset`、面移动 `move`、拔模 `draft`、删面 `delete`、曲面修剪） |
| `files.wasm` | 6.26 MB | 3.41 MB | 侧模块（导入 `plain` 1109 个符号） | STEP / STL / SVG / DXF 解析与几何体导入缝合（`stitch`） |
| `draw.wasm` | 1.46 MB | 0.80 MB | 独立模块 | 2D 工程图投影、隐藏线消除、可打印性分析（`draw`, `printable`） |
| `index.wasm` | 136 KB | 74 KB | 独立模块 | 大型 STEP 装配体流式索引与子件定位（`index_scan`, `index_sweep`） |
| `tree.wasm` | 187 KB | 106 KB | 独立模块 | 装配树拓扑重建与实例映射（`build`, `uses`, `users`） |
| `saver.wasm` | 4.26 MB | 2.29 MB | 独立模块 | 高性能 STEP AP242 B-Rep 实体序列化器（`save`, `room`, `answer`） |
| **Solver 4 模块** | 21.96 MB | 9.68 MB | 独立模块组（`solver/piece-1..3`） | `fea-usual.wasm`（13.0 MB 有限元应力求解）、`print.wasm`（4.4 MB FDM 各向异性层间强度）、`geometry.wasm`（3.9 MB）、`skins.wasm`（662 KB） |

```mermaid
flowchart TB
    subgraph Browser["浏览器主线程 / Worker 编排层"]
        UI["React UI + Three.js 视口"]
        W["CAD Worker (cad.mjs + worker.mjs)"]
        CW["Convert Worker (convert-worker.mjs)"]
        PW["Print Overhang Worker (print-worker.mjs)"]
        EW["Export Blob Worker (fflate + STL/3MF)"]
    end

    subgraph WASM_Kernel["OpenKernel 9-Module WASM 内核 (按需懒加载)"]
        Script["script.wasm (5.0MB)<br/>OpenBuildDSL 编译器 + 字体 + 网格查询"]
        Plain["plain.wasm (9.5MB)<br/>核心 B-Rep + SDF Sculpt 引擎"]
        Side["动态链接侧模块<br/>hollows (1.1MB) / edits (3.7MB) / files (6.3MB)"]
        IO["独立辅助模块<br/>saver (4.3MB) / draw (1.5MB) / index / tree"]
    end

    UI <-->|RPC + Transferable TypedArrays| W
    W --> Script
    Script <-->|kernel.call / take| Plain
    Plain -.->|共享 Memory & Table| Side
    W --> IO
    UI -->|Mesh->STEP 逆向拟合| CW
    UI -->|0.2mm 悬垂切片检测| PW
    UI -->|3MF / STL / Shop ZIP| EW
```

### 1.3 为什么必须采用「解析 B-Rep + 隐式 SDF/Sculpt」混合内核？

对比 Case 1（狮子公仔，16 个有机分色零件 + 精确方销装配）与 Case 2（可调手机支架，6 个精密机械零件 + 45°/60°/75° 棘轮卡扣），可以清晰看到单一几何范式的结构性缺陷，以及**双态混合范式**的必要性：

| 对比维度 | 纯解析 B-Rep（如 OCCT / `plain.wasm` B-Rep 路径） | 纯网格 / SDF（如 Manifold / Marching Cubes） | **混合架构（B-Rep → 单向跃迁至 SDF/Mesh）** |
|---|---|---|---|
| **机械零件精度** | 极高：解析柱面/圆锥/圆环面，精确圆角、螺纹标注、AP242 GD&T、无缝导出 STEP | 较差：曲面近似为多边形，无解析圆角链，无法直接导出工程 STEP | **在 B-Rep 阶段完成全部精密特征与 STEP 导出** |
| **有机造型能力** | 极难：NURBS 曲面拼接极易自交，LLM 几乎无法直接写出狮子鬃毛、手臂指缝等复杂有机曲面 | 极强：球体/变径胶囊（`limb`）+ 平滑布尔融合（Smooth-min `blend`）+ 表面凹凸（`raise`）天生鲁棒，永不拓扑崩溃 | **通过 `sculpt([...])` 隐式场生成有机体，再经等值面提取转为水密网格** |
| **晶格与纹理（TPMS）** | 崩溃：Gyroid 晶格产生数万张裁剪曲面，B-Rep 布尔耗时数十分钟且内存爆炸 | 极快：逐体素求值 `abs(gyroid(12mm)) > 0.8mm` 即可生成 50 万面片晶格 | **通过 `cut(where: ...)` 隐式不等式直接生成晶格/滚花** |
| **有机体 + 机械配合接口** | — | 难以与精确基准面/装配约束耦合 | **先 `sculpt` 有机外形，再在同一文件中用 `cut` / `hole` 切出精确平面与方销槽（见 Case 1 `arm.part`、`mane.part`）** |

> **关键状态机约束（单向不可逆跃迁）**：在一个零件的构建流水线中，只要执行了 `sculpt(...)`、`cut(where: ...)` 或 `import("*.stl")` 三者之一，该零件的内部表示便**单向跃迁为 Mesh 状态**。此后仍可继续执行 `extrude` / `cut` / `hole` 等布尔运算（在网格布尔引擎中完成），但不再允许调用 `fillet`、`chamfer`、`shell`、`thread`、`rib`、`wrap:` 或面直接编辑，且导出 STEP 时必须省略或经过 `convert-worker.mjs` 进行解析曲面逆向拟合（最小二乘拟合平面/球/柱/锥/环面）。因此规范要求「圆角/抽壳/螺纹务必写在 Mesh 跃迁之前」。

---

## 2. 参数化零件 DSL（`*.part`）与装配 DSL（`main.asm`）深度拆解

### 2.1 为什么 LLM 编写该 DSL 的一次通过率接近 100%？（对比 Three.js / OpenSCAD / CadQuery）

对比传统程序化 CAD 方案，OpenBuildDSL 的语言学设计几乎每一条都精准击中了 LLM 代码生成的痛点：

1. **强制物理量纲与单位类型系统（消除换算错误）**：
   - 每个带物理意义的数值必须带单位（`40 mm`、`15 deg`、`3/4 inch`、`20 N`），纯数字仅代表 `count`（计数）或 `ratio`（比例）。
   - `wall + 0.4` 直接报编译期量纲错误，必须写 `wall + 0.4 mm`；公式中支持完整量纲传播（如 `coat * gravity`、`torque * spin / 1 rad`、`20 N * (plate.length - 4 mm) / base.pivot_up`）。LLM 无需心算 mm/inch/rad 换算。
2. **扁平静态单赋值（SSA）特征流水线 + 隐式并集**：
   - 无复杂控制流（无 `if`/`for`/`while` 嵌套，循环由声明式 `repeat`/`spin`/`plot`/`spread` 替代，分支由数组下标 `[1.5 mm, 0][half]` 表达）。
   - 每行恰好定义一个具名特征：`lug_right = extrude(lug_plan, ...)`。新增实体与已有实体重叠即自动布尔合并（无需手动管理 `union(a, union(b, c))` 嵌套括号）。
   - **天然映射到 UI 特征树（Feature Tree）**：每一行具名特征就是右侧特征树的一个节点；用户在 UI 点击「隐藏/抑制某步骤」时，编辑器只需在该行行首添加/移除 `//off ` 前缀，完全不破坏代码结构，LLM 也能一眼识别用户的手动抑制。
3. **语义拓扑命名（解决 CAD 领域著名的 Topological Naming Problem）**：
   - Raw OCCT / CadQuery 往往依赖脆弱的索引或复杂选择器字符串（如 `faces(">Z").edges("|X")`），一旦尺寸变化极易选错面。
   - OpenBuildDSL 为每个特征提供三层稳定寻址机制：
     - **语义面名**：`block.top` / `bottom` / `left` / `right` / `front` / `back`；拉伸/旋转/放样提供 `start` / `end` / `sides` / `side(outline.left)`；切除提供 `floor` / `walls` / `wall(PIECE)`；孔提供 `wall` / `floor` / `counterbore_wall` / `countersink`。
     - **边谓词交集**：`edges(slab.top, slab.sides)`、`edges(foot.top, wall, concave)`、`edges(block, vertical)`，支持 `convex` / `concave` / `straight` / `circular` / `vertical` / `horizontal`。
     - **几何近邻锚定**：当台阶或阵列产生多张同向面时，使用 `.near([x, y, z])` 精确锁定最近面/边（如 `tray.walls.near([tray_w / 2, 60 mm, height - 1 mm])`），阵列拷贝后支持 `more_grooves[0].groove.floor` 与随动坐标系 `local(...)`。
4. **具名参考坐标系（`frame`）彻底解耦零件建模与总装配定位**：
   - LLM 写 OpenSCAD/Three.js 最常犯的错误是「算错多级嵌套的 `translate`/`rotate` 欧拉角矩阵」。
   - OpenBuildDSL 在零件内部定义语义 `frame`（如 `frame hinge = place(origin: [0, 0, hinge_z], z: [1, 0, 0], x: [0, 1, 0])`、`frame print_bed = place(slab.bottom, at: [0, 0])`、`frame shaft_end = axis(shaft_hole, at: knob.bottom)`），装配体只需声明 `joint tilt = revolute(base.hinge, plate.hinge, same_way: true, limit: 42..95 deg)`——求解器自动对齐两个 Frame（原点重合、X 轴对齐、Z 轴反向或 `same_way: true` 同向），彻底消灭手工矩阵计算。
5. **函数式公式闭包（`formula(...)`）实现跨特征与跨间隙复用**：
   - Case 2 `base.part.txt` 用 `let foot_y = formula(a, is: ...)` 和 `let rise = formula(a, is: ...)` 封装了三角连杆运动学闭合解，使 `45° / 60° / 75°` 三个棘轮槽位与倾斜让位缺口随参数联动；
   - Case 1 `pants.part.txt` / `mane.part.txt` 用 `let foot = formula(g, is: group([...]))` 将公差偏置量 `g` 参数化，调用 `foot(0.2)` 即可直接在短裤上挖出等距放大 `0.2 mm` 的脚背配合凹槽。
6. **宽容降级（Fault-Tolerant Partial Build）与设计意图注释**：
   - 单行特征失败（如圆角过大）不会中断整个构建，而是跳过该行、继续构建后续特征，并返回结构化诊断与建议尺寸；
   - 规定 `// why:`（记录不可误删的工程理由，如 `// why: the weight keeps a tap on the phone from tipping the stand.`）与 `// rough:`（标记待用户确认的估算尺寸），在多轮 Agent 迭代中保留设计意图。
7. **两阶段速写机制（`sketch-1.txt`）**：
   - 在 Agent 深度构思与调用内核前，先输出最多 30 行的超轻量纯文本占位草图（`box` / `rod` / `ball` / `tube` / `lathe` / `plate` / `link` / `gear` + `doing lid Sketching the lid`），让用户 1 秒内看到实时反馈，再异步替换为完整 OpenBuildDSL。

---

### 2.2 零件 DSL（`*.part`）完整原语与特征操作目录

#### A. 文件头、材料、工艺与参数声明
- **版本与块**：`OpenBuildDSL 3` + `part "Title" { ... }`
- **材料与外观**：`material "PLA"`（内置密度与力学库：`6061-T6`, `7075-T6`, `1018 steel`, `304 stainless`, `360 brass`, `PLA`, `PETG`, `ABS`, `PA12`，自定义需 `(density: 200 kg/m3)`）、`color "#c4694b"`、单面着色 `color label.top "#d97757"`、`mass 300 g`、`com [x, y, z]`、`designation "ISO 4762 M3 x {length:mm}"`。
- **制造工艺声明**：`bought` 或 `made by <op1> then <op2>`（支持 `print(walls, infill, layer, supports, process, in_place, multicolor, piece)`、`machine`、`mill`、`turn`、`laser`、`waterjet`、`cnc_router`、`saw`、`bend`、`mold`、`injection_mold`、`cast`、`weld`、`glue`、`papercraft` 等 30+ 工艺），支持多行备选 `or made by print(process: "SLS"), material "PA12"`。
- **参数与表达式**：`param <name>[: count|ratio|stress|temperature] = <val> [in <min>..<max>] ["UI Label"]`、`let <name> = <expr>`、`let <fn> = formula(arg, is: <expr>)`、`use other = part("other.part")`（跨文件引用只读参数，如 `base.plate_w`）。

#### B. 2D 草图原语与约束（`sketch <name> on <plane|face|frame> [at [x,y,z]] { ... }`）

| 类别 | 语法与能力 | 暴露子边/角名称 |
|---|---|---|
| **基础平面** | `xy`（+X,+Y→+Z）、`xz`（+X,+Z→-Y）、`yz`（+Y,+Z→+X）、偏移 `xy(10 mm)`、中分面 `mid(f1, f2)` | — |
| **基本图元** | `rect(w, h, center:, corner:, turn:)`、`circle(d:|r:, center:)`、`ellipse(w, h)`、`ngon(n, across:)`、`slot(from:, to:, width:, end_width:)` | `left/right/top/bottom`, `corner[i]`, `rim`, `edge[i]`, `start_cap/end_cap` |
| **自由路径与曲线** | `polygon(pts, corner:)`、`path(p0, line(p1), arc(p2, through:|center:|radius:, way: cw|ccw), spline(pts, smooth: start|end|both))`、`spline(pts)`、`stroke(path, width:)` | `edge[i]`, `seg[i]`, `left[i]/right[i]` |
| **工程图元** | `gear(teeth, module:, pressure_angle:, backlash:, shift:, cone:, inside:, arcs:)`（支持内齿轮、变位齿轮、斜齿/锥齿放样切片） | `edge[i]` |
| **文字与外部导入** | `text("75", height: 5 mm, font: sans|bold|serif|mono, italic:, stroke:, at:, align:)`、`import("logo.svg"|"a.dxf", width:, layer:, color:, lines:)`、`outline()`（投影当前面轮廓） | `edge[i]`, `rim` |
| **2D 布尔与变换** | `a + b`（并）、`a - b`（差）、`a & b`（交）、`move`、`turn`、`mirror(s, across: x|y, at:)`、`offset(s, d)`、`round(s, r)`、`repeat(s, at:)`、`spin(s, count:, step:)` | 继承原名称 |
| **点列生成器** | `row(from:, to:, count:)`、`grid(center:, count:, step:)`、`ring(center:, d:, count:, start:)`、`spread(shape, step:, margin:, stagger:, jitter:)`、`mirrored(pts, across:)`、`plot(t, from:, to:, count:, at:)` | — |
| **2D 几何约束** | 猜测点 `[~20 mm, ~30 mm]` + `keep length/distance/angle/radius == ...` 及 `horizontal/vertical/parallel/perpendicular/tangent/equal/on/midpoint/symmetric` | — |

#### C. 3D 特征操作完整目录

| 类别 | 特征操作 | 核心参数与行为机制 |
|---|---|---|
| **基础增减材** | `extrude(sketch, h)` | `down:`, `both:`, `from:`, `to: face`, `draft: deg`, `upright: [...]`, `wrap: curved_face`（圆柱/圆锥/球/环面无畸变包裹浮雕） |
| | `cut(sketch, depth:)` | 默认贯穿；`outside: true` 实现**布尔交集（Intersect）**；`cut(above:|below: plane)` 半空间裁切；支持 `wrap:`、`axis:`、`loft:`、`along:`、`skin:`、`sew:`、`import:` |
| | `hole(face|frame, at:, d:)` | `depth:`, `point: 118 deg`, `draft:`, `counterbore_d/depth`, `countersink_d/angle`, `thread: "M4"`（自动钻底孔并写入 AP242 螺纹 PMI）, `at: from(f1, d1, f2, d2)` |
| **旋转与高级扫掠** | `revolve(sketch, axis: x|y)` | `at:` 偏移轴线、`angle:` 部分旋转 |
| | `loft([s1, s2, ...])` | 2~200 截面；支持 `guides:` 引导线、`leave:/arrive: tangent|curvature|vec`、`from:/to:` 尖点收口、`wall:` |
| | `tube(along:, d:, bend:)` / `sweep(sketch, along:)` | 折线圆角路径、`spline(...)`、`helix(d:, pitch:, turns:, hand:)`（支持变螺距弹簧）、`to: end_sketch`、`guide:`、`wall:` |
| **自由曲面与钣金** | `skin(curves, thick:)` / `sew([patches])` | 多截面空间曲线蒙皮与封闭缝合（支持高达 25,000 控制点）；`cut(surface:, toward:)` 开放曲面裁切；`fill(face, bulge:, match: curvature)` G1/G2 补面 |
| | `flange(edge_face, len)` | 钣金折弯：`angle:`, `radius:`, `flush:`, `inset:`, `wider:`, `miter:`, `width:`, `at:`, `relief:` 止裂槽 |
| **细节修饰与薄壁** | `fillet(edges, r)` / `chamfer(edges, d)` | 变半径 `[r1, r2], at: [p1, p2]`、相切延续 `run_on: false`、面间圆角 `fillet(between: [f1, f2], r:|full:)`、非对称倒角 `[d1, d2], along:` 或 `angle:` |
| | `shell(open:, wall:)` | 抽壳：`inside: round`、`except: [[face, thick]]` 差异壁厚；`thicken(faces, t, side:)` |
| | `thread(face, pitch:, length:, from:)` | 真实螺旋槽切削（耗时高，仅用于 3D 打印螺纹）；`rib(pts, on:, thickness:, toward:)` 加强筋 |
| **分件与直接编辑** | `split(by: plane|surface:, half: 0|1)` / `lip(face, along:, width:, height:)` | 一文件拆两半（子口唇边 `lip` 与凹槽负高度配合） |
| | `offset(faces, by:, within:)` / `move(faces|between:, by:|to:)` / `draft(faces, angle:, from:)` / `delete(faces)` | 直接修改实体或导入 STEP 模型的面拓扑（支持 `within:` 局部曲面凹凸贴片） |
| **阵列与镜像** | `repeat(feat, count:, by:|at:)` / `spin(feat, count:, about:)` / `mirror(feat, across:)` | 支持组合特征 `mirror(lug_right + soft_lug, across: yz)`；自动保留独立可寻址子名 |
| **隐式场与有机雕刻** | `cut(where: [expr...], detail:)` | 隐式不等式晶格/滚花：内置 `x, y, z, inside, gyroid(cell), zigzag(t, pitch)`，触发向 Mesh 态跃迁 |
| | `sculpt([ops...], blend:, detail:)` | **SDF 有机雕刻引擎**：`ball(at, d)`（三轴椭球）、`limb(pts, d)`（变径平滑样条扫掠体，支持各点三轴尺寸）、`slab(shape, t, on:, round:)`、`group([...])`（独立局部布尔作用域）、`cut`/`keep`、`raise(shape, by:, rough:)`（表面隆起/凹槽/随机噪点纹理）、`pair: true`（X 对称镜像）、`spin: N`、`on_surface: offset` / `toward: dir`（自动贴附前序表面生成毛发/指缝/鳞片） |
| **工程基准与检验** | `datum A = face(...)` / `tolerance ... = size(..., fit: "H7") | position(..., within:, from:)` | 导出至 STEP AP242 PMI 语义标注 |
| | `check min_wall >= 2 mm` / `overhang <= 45 deg` / `capacity(...)` / `mass < 200 g` | 声明式工程校验断言（CLI 显式触发检查） |

---

### 2.3 具名步骤追踪（Feature Tree）与编辑器双向绑定机制

在 `cad.mjs` 与 `app.js` 中，OpenBuildDSL 源码并非「一次性黑盒编译」，而是经过 `resolve()` 解析为结构化的**语义模型（Model AST）**：

```ts
// 参考系统 cad.mjs resolve() -> app.js model 结构抽象
interface ParsedPartModel {
  file: string;
  title: string;
  material?: string;
  color?: string;
  params: Array<{ key: string; label: string; value: number; kind: UnitKind; unit: string; min?: number; max?: number }>;
  features: Array<{
    name: string;         // 行首标识符，如 "socket", "soft_top", "wells_right"
    isOff: boolean;       // 是否以 "//off " 开头被用户抑制
    text: string;         // 原始语句文本（用于 AST 归一化 diff）
    thread?: string;      // 螺纹规格（如 "M4"）
    values: Array<{       // 语句内部抽取的具名数值字面量（非 param），如 depth: 10.5
      key: string;        // e.g. "depth"
      label: string;      // e.g. "Depth"
      value: number;
      kind: UnitKind;
      unit: string;
      isParam: boolean;
    }>;
  }>;
  offUses: Array<{ file: string }>; // 装配体中被 //off 抑制的零件引用
}
```

这套结构支撑了三项核心 UI 交互：
1. **Feature Tree 步骤回放（Rewind to feature）**：界面显示「Rewound to `{feature}`」，通过截断该特征之后的特征语句重编译，让用户逐步观察零件成型过程；
2. **非破坏性特征抑制**：UI 切换某步骤开关直接增删行首 `//off `，若被抑制特征被下游引用，可生成 `// stand-in, regenerated from the suppressed lines` 占位；
3. **直接拖拽/滑动编辑非 Param 字面量**：点击特征树任意一步（例如 `arm.part` 的 `socket = cut(pin_plan, depth: 10.5)`），UI 可直接展示并编辑该步的 `values`（`depth`），无需人工将其提升为顶部 `param`。

---

### 2.4 装配 DSL（`main.asm`）与爆炸/装配步骤编码

参考系统的装配表达分为两层：

#### 第一层：`main.asm`（几何拓扑、运动副、配合公差与姿态）
以 Case 1（`main.asm.txt`，静态分色拼接）和 Case 2（`main.asm.txt`，双铰链机构）为典型对照：

- **零件实例化与镜像/复用**：
  - `use arm_r = part("arm.part")` + `use arm_l = part("arm.part", mirror: yz)`（零重复代码生成对称件）
  - `use pins = part("pin.part", copies: 4)`（同一模型多实例复用几何缓存，通过 `pins[0].seat` ~ `pins[3].seat` 分别约束）
  - 装配体可直接读取零件的 `param` 与 `let`（如 Case 2 中 `let strut_turn = formula(a, is: ... base.hinge_z ... base.strut_len)` 精确计算任意倾角下的撑杆角度）
- **运动副（Joints）**：
  - `fixed(f1, f2, same_way: true)`、`revolute(..., limit: 42..95 deg, at: base.angle_mid)`、`prismatic`、`ball(limit:, twist:)`、`cylindrical(limit_z:, pitch:)`、`pin_slot`、`planar`、`parallel`
  - 联动副：`follows: drive, ratio: -0.5`（齿轮啮合）或 `per_turn: 8 mm`（丝杠/齿条）
  - 闭环连杆：`free: true` + `close last = revolute(...)`；凸轮随动：`close ride = rides(tappet.axle, cam.rim, radius: 5 mm)`
  - 动力学与电机：`physics calm = damper(...) / friction(...) / spring(...)`、`motor: arm`（读取 `torque_limit` / `speed_limit`）
- **过盈/螺纹免碰撞声明（`fit`）**：
  - Case 2：`fit grip_a = pressed(hinge_pins, base, by: 0.3 mm)` — 告诉 `no_collisions()` 碰撞检测器：开口销张开端与底座孔之间 `<= 0.3 mm` 的几何干涉是设计好的过盈配合，不应报碰撞错误！同样支持 `threaded(bolts, housing)` 与 `pinched(tongue, housing, by:)`。
- **命名姿态（`pose`）**：
  - `pose low_45 = [tilt: base.angle_low, prop: strut_turn(base.angle_low)]` — 驱动 Try it 与视图一键切换。

#### 第二层：`build_it.tab.txt`（装配爆炸向量、工序动画与走线）
`main.asm` 本身**不硬编码爆炸向量**；通用的爆炸视图由前端基于包围盒质心径向自动计算，而精密的**分步装配爆炸方向与动画轨迹**则编码在 `build_it.tab.txt` 的 `steps[].moves` 中：
- **翻转工作基准**：`{"on": "base", "up": "-z"}`（把底座倒扣贴橡胶脚垫）
- **沿指定方向插入/爆炸退刀向量**：`{"add": "strut", "on": "plate", "from": [0, 0.577, -0.817]}`、`{"add": "hinge_pins[0]", "on": "base", "from": "+x", "by": "press", "with": "hand"}`、`{"add": "arm_r", "on": "pins[2]", "from": [0.5, 0, -0.866], "glue": true}`
- **柔性线缆路径可视化**：`wires: [{color, d, from, to, via}]`（因为刚体 CAD 不建软线模型，由 Build it 阶段按控制点动态插值渲染 USB-C 线束）。

---

## 3. 打印机公差体系、版本变更与语义参数 Diff 引擎

### 3.1 打印机配置（`printer.txt` / `plates.txt`）与打印公差参数化

#### A. `printer.txt` 与 `plates.txt` 架构设计
在 `app.js` 的文件分类表（`SX`）中，项目文件被严格划分为版本化文件与非版本化环境文件：
- **`printer.txt`（归类为 `unversioned`，不污染设计版本历史）**：
  ```json
  {"name": "Bambu A1, P1 or X1", "bed": ["256 mm", "256 mm", "256 mm"]}
  ```
  前端内置 6 套主流机型预设（`Y4e`）：
  - `Bambu A1, P1 or X1` (`256 × 256 × 250 mm`, `side: 19` 打印头避让边距)
  - `Bambu A1 mini` (`180 × 180 × 180 mm`)
  - `Prusa MK4` (`250 × 210 × 220 mm`)
  - `Prusa CORE One` (`250 × 220 × 270 mm`)
  - `Creality Ender-3 or K1` (`220 × 220 × 250 mm`)
  - `Other`（用户自定义 `50..2000 mm`）
- **`plates.txt`（归类为 `settings`）**：保存 `{ "byColor": true, "downs": { "base.part": [0, 0, -1] } }`，记录是否按颜色分盘及用户在 Build it 界面手工覆盖的贴热床朝向。
- **贴床朝向优先级链**：零件内 `frame laid_by_hand`（用户显式固定） > `plates.txt` `downs`（临时调整，直到 `print_bed` 变化） > 零件内 `frame print_bed`（作者/AI 指定的最优打印面） > 自动启发式猜测最大平面。

#### B. 3D 打印配合公差工程化法则（来自 `cli.mjs` `--help fits` 与 Case 1 / Case 2 实证）
参考系统将 FDM 打印误差建模为严格的工程包络，而非盲目拍脑袋留缝：

| 配合类型 | 物理误差规律（FDM 实测基准） | OpenBuildDSL 工程实现范式（Case 1 & Case 2 实证） |
|---|---|---|
| **单表面尺寸漂移** | 相对图面 `-0.05 mm` 至 `+0.10 mm`（典型 `+0.05 mm` 偏肥）；孔两侧累加 ×2，双打印件配合 ×4 | 所有配合尺寸均在 OpenBuildDSL 中以公式显式表达间隙，禁止写死魔数 |
| **插销/滑配（Sliding Fit）** | 单边 `0.1 mm` 极易卡死，单边 `0.2 mm` 顺滑滑动 | Case 1 `pin.part` (`6.0 mm` 方销) vs `pants/arm/mane` (`rect(6.3, 6.3)` = 单边 `0.15 mm` 粘接紧滑配)；Case 2 `base.part` 铰链槽 `plate_w + 1 mm`（单边 `0.5 mm`）、撑杆槽 `foot_d + 0.6 mm`（单边 `0.3 mm`） |
| **一体打印（Print-in-Place）** | 间隙需 `>= 0.4 mm` 防止层间粘连 | 配合 `made by print(in_place: true)` 导出时保持装配相对位姿 |
| **刚性压配 vs 弹性卡扣** | 刚性压配窗口仅 `0.05 mm`，小于打印机误差！**必须改用柔性悬臂/开口销** | Case 2 `hinge_pin.part` 采用 `slit = slot(..., width: 1.2 mm)` 开口销 + `param grip = 0.7 mm`（总过盈 `0.3 mm` 经由开口弹性压缩吸收），并配合 `strut.part` 镂空双腿 `param leg_w = 5 mm` 提供可控按压回弹力 |
| **首层象脚（Elephant's Foot）** | 首层挤压外扩导致贴床孔变小/边缘变肥 | Case 2 `base.part`: `bed_edge = chamfer(edges(slab.bottom, slab.sides), 0.6 mm)` |
| **悬空面/桥接下表面** | 支撑面更粗糙，需额外加大间隙 | Case 2 `plate.part` 下巴托架采用 45° 倾角免支撑设计；`hinge_pin.part` 切平一侧 `flat_plan` 便于卧打提升层间抗剪强度 |
| **三机虚拟公差验算** | 对每个关键配合，按 **偏紧机 / 标准机 / 偏松机** 三档模拟插拔力与材料应变（PLA 重复应变 `<1.5%`，PETG `<2.5%`，手指推力 `10–40 N`） | 通过 CLI `--fit lid,box --way=+z --grow=...` 与 `print.wasm` 验证三档打印机均不裂不松 |

---

### 3.2 `change.json` 与自动语义参数 Diff 引擎（`v2 → v3 → v4` 与「仅重打变动件」）

#### A. `change.json` 轻量版本日志协议
每次 Agent 修改现有设计时（除单纯自修报错外），在 `project/change.json`（归类为 `temporary` 临时元数据）写入仅含两个字段的 JSON：
```json
{"title": "双手改成叉腰", "reason": ""}
// 或带工程原因：
{"title": "Thicken the fork", "reason": "It bent under a 40 kg load."}
```
版本快照提交时，服务端/存储层消费 `change.json` 并持久化为该版本（`v2`、`v3`、`v4`）的标题与工程原因，供 Version History 面板展示。

#### B. 语义参数 Diff 引擎完整算法（逆向剖析 `app.js` `pPn / HQo / VQo / fPn / zQo / dwr`）

参考系统并没有做低效且对非专业用户毫无意义的「纯文本 git diff」，而是构建了一套 **AST 语义 + 几何哈希 + 质量变化的四层自动比对引擎**：

```mermaid
flowchart LR
    V1["Earlier Version (vN)<br/>Parsed Model + Built Bodies + Shapes"] --> P["Semantic Diff Engine (pPn)"]
    V2["Later Version (vM)<br/>Parsed Model + Built Bodies + Shapes"] --> P

    P --> L1["Layer 1: 顶层参数 Diff (fPn)<br/>匹配 param.key → 格式化单位区间<br/>如 Depth: 160 → 175 mm"]
    P --> L2["Layer 2: 命名特征 Diff (VQo)<br/>New / Deleted / Suppressed / Unsuppressed<br/>非 param 字面量抽取 + 去数字文本归一化"]
    P --> L3["Layer 3: 属性与材质 Diff (HQo)<br/>Name / Material / Color / Thread"]
    P --> L4["Layer 4: 几何与实例 Diff (zQo + aCr)<br/>Shape 内容哈希 + 拷贝数(×2→×4)<br/>矩阵位移(>1e-4→Moved) + 总质量(g→g)"]

    L1 & L2 & L3 & L4 --> Filter["过滤出真正变更的零件集合<br/>{file, title, note, lines[], ids[]}"]
    Filter --> UI["Version History 变更卡片<br/>如 Arm: Socket depth: 8.5 → 10.5 mm"]
    Filter --> Focus["3D 视口聚焦 + 高亮变更件<br/>+ 增量局部导出/仅重打变更件"]
```

核心算法细节（按精确逻辑还原）：

1. **具名特征内联参数自动抽取与「去数字归一化」防噪音技巧（`VQo` + `fPn`）**：
   - 对于同一特征名（例如 Case 1 `arm.part` 中的 `socket = cut(pin_plan, depth: 8.5)` 改为 `depth: 10.5`）：
   - 第一步：调用 `fPn(oldFeat.values, newFeat.values.filter(v => !v.isParam), featDisplayName)`，按参数键匹配旧值与新值，自动拼接特征名与字段标签并带单位格式化，生成人类可读条目：**`Socket depth: 8.5 → 10.5 mm`**！
   - 第二步：判断该特征除了数值改动之外，有没有结构性变化（比如换了函数名或加了选项）——当 `o.length > 0`（已检测到数值变化）时，将新旧语句文本中的**全部数字字面量正则擦除**（`normalize(text).replace(/\d[\d.]*/g, "")`）后再比较：
     - 若归一化后文本完全一致 → **只输出 `Socket depth: 8.5 → 10.5 mm`**，不输出冗余的 `"Edited"`；
     - 若归一化后文本不同 → 在参数变更列表后追加 `[featureName, "Edited"]`。
   - 第三步：如果 `isOff` 状态翻转，直接输出 `"Suppressed"` 或 `"Unsuppressed"`；如果螺纹规格变化，输出 `"{feature} thread: M4 → M5"`。
2. **几何指纹与实例级变更高精度判定（`zQo`）**：
   - 有些改动来自上游引用零件的参数修改（例如改了 `base.part` 的 `tray_w`，导致引用它的 `strut.part` 自身源码一行未改，但生成的 3D 几何体变宽了！）。
   - `zQo` 比较旧版与新版同一零件的 `bodies` 列表：
     - 实例数量变化 → 输出 `×2 → ×4`；
     - 即使当前文件文本级 `lines` 为空，但 `shapeHash(old.shape) !== shapeHash(new.shape)` 或颜色变化 → 仍准确标记为 **`Edited`**（捕获跨文件参数联动引发的几何变动！）；
     - 4×4 变换矩阵任意元素差值 `> 1e-4` → 标记为 **`Moved`**。
3. **「只重打 Arm（增量重打集合）」的自动推导与交互闭环**：
   - 经过上述过滤后，最终 `changes` 数组**仅保留真正发生几何/属性变更的零件**（`{ file, title, note, lines, ids }`）；未变化的零件被彻底过滤掉。
   - 联动总质量对比（`aCr` 异步计算旧版与新版总质量，显示 `242 g → 256 g`）。
   - 用户在 Version History 中点击某变更零件条目时，调用 `view.fit(new Set(ids))` 自动将 3D 镜头拉近并高亮该零件，且导出管线的 `selectionOf(changedIds)` 支持一键只将受影响的零件（及其绑定在一起的多色/一体打印伴随件）排盘导出为 3MF/STL，实现**「改了手臂槽深 → 自动识别仅 `arm.part` 几何变更 → 只重新打印手臂」**的制造闭环。

---

## 4. 四格式制造导出管线（3MF / STL / Shop ZIP / STEP AP242）

参考系统的导出管线全部在**客户端浏览器本地完成（零后端几何渲染成本）**，采用「**双 Worker 异步接力**」架构：
- **Worker 1 (`kernel/worker.mjs`)**：以 `fine: true, faceless: true`（网格格式）或 `stepsOf`（STEP 格式）重建高精度几何体；
- **Worker 2（动态内联 Blob Worker + `fflate`）**：执行顶点哈希去重、负行列式镜像法线翻转、单位换算、多切片软件 XML 生成与 ZIP 压缩，通过 Transferable `ArrayBuffer` 零拷贝回传主线程触发下载。

### 4.1 格式一：`3MF`（`For 3D printing (3MF)` — 全主流切片软件原生兼容包）

参考系统的 3MF 生成器（`app.js` `Jr / Yr / Xr / Kr / Zr / jr / Wr`）堪称工业级最佳实践——它不是只塞一个裸网格，而是**一次性在同一个 3MF ZIP 包中同时写入 Bambu Studio / OrcaSlicer、PrusaSlicer / SuperSlicer 和 UltiMaker Cura 三大切片生态的专有配置文件**，并结合热床自动排盘（2D Bin Packing）与悬垂自动检测！

#### 3MF ZIP 内部文件树与 XML 规范

```text
adjustable-phone-stand.3mf  (ZIP archive via fflate)
├── [Content_Types].xml                 # 声明 rels, model, config, xml MIME 类型
├── _rels/.rels                         # 指向 /3D/3dmodel.model (3dmanufacturing/2013/01/3dmodel)
├── 3D/3dmodel.model                    # 核心几何体 + 颜色/材质 + Cura 元数据 + 热床排盘矩阵
├── Metadata/model_settings.config      # Bambu Studio / OrcaSlicer 每零件壁厚/填充/支撑/挤出机配置
├── Metadata/layer_config_ranges.xml    # Bambu/Orca 按 Z 高度区间覆盖层高/壁厚/填充（多色/差异配置时生成）
└── Metadata/Slic3r_PE_model.config     # PrusaSlicer / SuperSlicer 每对象 perimeters/fill_density/support 配置
```

#### 关键工程实现细节
1. **顶点去重与镜像手性修复（`mr` + `or`）**：
   - 使用开放寻址哈希表对 `Float32` 顶点比特位做精确去重；
   - 计算零件 4×4 变换矩阵行列式 `det(M)`：若 `det < 0`（即 `mirror: yz` 生成的镜像零件，如 `arm_l`、`foot_l`），自动将三角形索引绕序由 `[0, 1, 2]` 翻转为 **`[0, 2, 1]`**，彻底防止切片软件报非流形/法线反面错误！
2. **三切片器元数据同步映射表**：
   - **Bambu Studio / OrcaSlicer (`Metadata/model_settings.config`)**：
     - `wall_loops` ← `walls`
     - `sparse_infill_density` ← `${infill}%`（`infill === 100` 时自动追加 `sparse_infill_pattern="zig-zag"`）
     - `layer_height` ← `layer`
     - `enable_support` ← `1`（由 `print-worker.mjs` 自动检测或 `supports: true` 开启）
     - `extruder` ← 1-indexed 挤出机/耗材槽位号
   - **PrusaSlicer / SuperSlicer (`Metadata/Slic3r_PE_model.config`)**：
     - `perimeters` ← `walls`、`fill_density` ← `${infill}%`（`100%` 时 `fill_pattern="rectilinear"`）、`layer_height` ← `layer`、`support_material="1"` + `support_material_auto="1"`、每 `<volume firstid="..." lastid="...">` 绑定 `extruder`。
   - **UltiMaker Cura（内嵌于 `3D/3dmodel.model` 的 `<metadatagroup>`）**：
     - `xmlns:cura="http://software.ultimaker.com/xml/cura/3mf/2015/10"`
     - `cura:extruder_nr`（0-indexed）、`cura:wall_line_count`、`cura:infill_sparse_density`、`cura:support_enable="True"`。
3. **品牌感知的多色材质编码（`Jr` + `Xr`）**：
   - 当识别到 Prusa 打印机（`/prusa/i.test(printerName)`）或单耗材对象时，将同对象网格合并为单个 `<object>`；多色零件拆分为子 `<object>` 并由父 `<object><components>` 组装；
   - 当识别到 Bambu 打印机且所有网格均有 `filament` 编号时，省略 `3dmodel.model` 上的 `pid`/`pindex`（避免与 Bambu `model_settings.config` 冲突），否则同时写入 `<basematerials id="1">` 与 `<m:colorgroup>`（RGBA `#RRGGBBFF`）。
4. **自动悬垂检测与热床排盘（`print-worker.mjs` + `qVn`）**：
   - 在导出 3MF 前，`print-worker.mjs` 将零件按 `print_bed` 旋转至贴床姿态，按 `0.2 mm` 层厚做 2D 栅格列扫描，检测悬空起点（`starts in mid-air`）、倾角 `> 60°`、无支撑悬挑 `> 2 mm` 或跨距 `> 50 mm` 的桥接区，自动决定 `hasSupports`；
   - 按 `printer.txt` 的热床尺寸（如 `256 × 256 mm`）和是否按颜色分盘（`byColor`）进行 2D 排盘，若超过单盘容量则输出多盘打包为 ZIP（文件名带盘号/颜色后缀）。

---

### 4.2 格式二：单文件 `STL`（`Just the shape (STL)`）

- **二进制格式（Binary STL）**：
  - `80` 字节 Header：写入 ASCII 单位声明 `"Coordinates in mm"`（或用户在英制模式下选单 STL 导出时写入 `"Coordinates in inch"` 并乘以换算系数）；
  - `4` 字节 `uint32`（Little-Endian）：总三角形数；
  - 每个三角形 `50` 字节：`Float32[3]` 单位面法线 + `Float32[3×3]` 三顶点坐标 + `Uint16` 属性字节（`0`），全部小端序写入。
- **装配与镜像处理**：将所有选中零件按各自世界矩阵（或单件贴床矩阵）变换并合并为一个连续二进制缓冲区，同样对 `det(M) < 0` 的镜像零件翻转三角形绕序并重算外法线。

---

### 4.3 格式三：`STL / 3MF for a shop`（分件制造包 ZIP）

面向 CNC 加工厂、3D 打印代工厂（如 JLCPCB / PCBWay / Xometry）或用户自行逐件切片的场景（`app.js` `Yo()` 与 `later.js` `w8` / `e2` / `Iwe`）：

1. **相同零件自动去重与计数**：调用等价分组器（`IC`）将完全相同的多实例零件（例如 4 根相同的 `pin.part`、2 根相同的 `hinge_pin.part`）归并为一条，**注意：镜像件（`mirror: yz`）与原件不合并，各自独立成文件**。
2. **标准化文件命名规范**：
   ```text
   {序号}-{英文slug}-x{数量}.{扩展名}
   ```
   以 Case 2 手机支架为例，导出的 `adjustable-phone-stand-for-shop.zip` 内部结构为：
   ```text
   adjustable-phone-stand-for-shop.zip
   ├── 1-base-x1.stl          # 已按 frame print_bed 放平至 Z=0 热床面
   ├── 2-back-plate-x1.stl
   ├── 3-strut-x1.stl
   ├── 4-hinge-pin-x2.stl     # 明确标注需打印/加工 2 件
   ├── 5-strut-pin-x1.stl
   └── notes.txt              # 自动汇总螺纹规格、公差与 Build it 制造说明（如有）
   ```
3. **贴床放平与附带工程清单**：每个零件通过 `aloneOf(id)` 独立旋转至其 `print_bed` 朝向，且在 `Build it` 导出时可按需附带 `notes.txt`（注明「此处尺寸可能四舍五入，精确公称尺寸请以 STEP 文件为准」+ 所有攻丝孔/工艺要求）及 `buy.txt`（外购件 BOM 清单）。

---

### 4.4 格式四：`STEP`（`For CAD (STEP)` — ISO 10303-21 AP242 含 PMI）

参考系统的 STEP 导出是三阶段精密管线：

1. **B-Rep 实体生成（`saver.wasm`）**：
   - 将解析 B-Rep 实体直接序列化为标准 ISO 10303-21 `MANIFOLD_SOLID_BREP` / `CLOSED_SHELL` 文本；
   - 支持整装导出（保持装配体层级与 `NEXT_ASSEMBLY_USAGE_OCCURRENCE` 相对位姿）与分件导出（`stepsOf: "each part"`）；若某零件在装配中处于镜像态（`det < 0`），分件导出会拒绝并提示「该零件在文件中被镜像，请导出整装 STEP」，避免左右手混淆。
2. **AP242 PMI 后处理注入器（`convert.mjs` `toStep`）**：
   - 将基础 STEP 头升级为 **`AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }`**，并写入 `CAx-IF Rec.Pracs.---Representation and Presentation of Product Manufacturing Information (PMI)---4.1---2024-06-20`；
   - 将 OpenBuildDSL 中的 `datum`、`tolerance`（尺寸公差、ISO 286 配合如 `H7`、位置度/平面度/圆柱度/同轴度/轮廓度等 GD&T 框格）及 `hole(..., thread: "M4")` 螺纹规格，精确绑定到对应的 `ADVANCED_FACE` STEP 记录号（`GEOMETRIC_ITEM_SPECIFIC_USAGE` → `DATUM_FEATURE` / `DIMENSIONAL_SIZE` / `LIMITS_AND_FITS` / `GEOMETRIC_TOLERANCE`）；
   - 若有任何标注无法写入或实体存在内核警告，自动将可读告警写进 STEP 文件头的 `FILE_DESCRIPTION` 字段（`markedStep`），确保下游工程师打开 STEP 时第一时间可见。
3. **Mesh-to-STEP 解析曲面逆向拟合（`convert-worker.mjs`）**：
   - 对于外部导入的 STL / 3MF / OBJ 网格（或需要转为 STEP 的网格），内置了一套纯 JS 逆向工程算法：
     1. 网格修复：顶点空间哈希焊接（`weld`）→ 裂缝缝合与 T-junction 劈分（`closeCracks`）→ 去除背靠背重合面（`dropBackToBack`）→ 法线一致性定向与动态规划最优三角补洞（`orient` / `fillHoles`）→ 狭长退化三角形边坍缩/翻边（`removeSlivers`）；
     2. 解析曲面分割与拟合：按二面角折痕（`CREASE = 39°`）做区域生长，先提取平面（`flatsOf`），再对曲面片生成解析初值（`ruledGuesses` 圆柱/圆锥、`doublyCurvedGuesses` 球面/圆环面），并用带阻尼的 **Levenberg–Marquardt 非线性最小二乘法（`refine` / `refineRobustly`）** 精确拟合 5 类解析面，最终生成干净的解析 B-Rep STEP 文件！

---

## 5. Clean-Room `open3dbuilds` CAD 引擎架构蓝图

在 `open3dbuilds` 中，我们**绝不**从零重写一个 30 MB 的闭源 Rust B-Rep 内核，也不复制任何参考实现代码。相反，我们可以组合当前最成熟、许可证友好的**开源 WASM 几何生态**，在数周内搭建出**同等甚至更易扩展的混合 CAD 引擎**！

### 5.1 开源技术栈选型（100% 开源可商用）

| 子系统 | 选型开源包（npm / WASM） | 许可证 | 选型理由 |
|---|---|---|---|
| **解析 B-Rep 内核** | **`replicad`** + **`replicad-opencascadejs`** (OCCT 7.6/7.8 WASM) | Apache-2.0 + LGPL-2.1 | 业界最成熟的浏览器端解析 B-Rep 方案；原生支持 `Extrude / Revolve / Loft / Sweep / Fillet / Chamfer / Shell / Draft / Offset`，原生导入导出精确 **STEP AP214/AP242** 与高质量曲面细分，且已自带优雅的 TypeScript 拓扑选择器（FaceFinder / EdgeFinder） |
| **SDF 雕刻 + 晶格 + 高速水密网格布尔** | **`manifold-3d`** (WASM) | Apache-2.0 | **杀手级武器**：(1) 保证 100% 流形（Watertight）的高速 3D/2D 布尔运算；(2) 原生内置 **`Manifold.levelSet(sdfFn, bounds, edgeLength)`**（基于 Marching Tetrahedra/Cubes 的平滑等值面提取），可直接实现 `sculpt`（球/胶囊/平滑融合 `smin`/表面浮雕）与 `cut(where: gyroid)` TPMS 晶格，零额外依赖！ |
| **2D 草图布尔与文字轮廓** | `manifold-3d` (`CrossSection`) + **`opentype.js`** + **`earcut`** | Apache-2.0 / MIT / ISC | `CrossSection` 提供工业级 2D 布尔（并/差/交）与精确等距偏置（`offset` + 圆角化）；`opentype.js` 加载 OFL 字体生成矢量轮廓 |
| **3D 视口与网格优化** | **`three`** + **`meshoptimizer`** (`meshopt_simplifier` / `meshopt_encoder`) | MIT | 标准 WebGL2/WebGPU 渲染、锐边轮廓线提取、极速缩略预览网格打包 |
| **制造导出与压缩** | **`fflate`** + 自研 Clean-Room 3MF/STL/STEP-PMI 编解码器 | MIT | 浏览器端零后端高速生成多切片器兼容 3MF（Bambu + Prusa + Cura XML）、Binary STL、Shop ZIP |
| **运动学与物理仿真（Phase 2）** | **`@dimforge/rapier3d-compat`** 或 **`mujoco-js`** | Apache-2.0 | 浏览器端刚体铰链、卡扣阻力与防倾倒测试 |
| **Worker RPC 通信** | **`comlink`** 或自研轻量 Typed RPC + `AbortController` | Apache-2.0 | 主线程零卡顿、支持取消中断与两阶段渲染（先出低精度预览，再出高精度制造网格） |

### 5.2 Clean-Room Web Worker 多线程架构

```mermaid
flowchart LR
    subgraph MainThread["Main Thread (Next.js / React + Three.js)"]
        Store["Project Store<br/>(*.obp / assembly.oba / printer.json / change.json)"]
        Diff["Semantic AST & Geometry Diff Engine<br/>(vN vs vM 参数对比 + 仅重打清单)"]
        View["Three.js Viewport<br/>(Feature Tree / 选面标注 / 爆炸视图 / 剖切)"]
    end

    subgraph KernelWorker["Worker 1: CAD Kernel Worker"]
        Parser["BuildLang / TS-DSL Compiler<br/>(单位校验 + AST 特征树 + 抑制 //off)"]
        Cache["Content-Addressed Step Cache<br/>(SHA-256 步级缓存，改单步无需全量重算)"]
        OCCT["OCCT B-Rep Engine<br/>(replicad-opencascadejs)"]
        Manifold["Manifold SDF/Mesh Engine<br/>(manifold-3d levelSet + 布尔)"]
        Asm["Assembly Solver<br/>(Frame 对齐 + Joint 运动学 + Pose)"]
    end

    subgraph ExportWorker["Worker 2: Manufacturing & Export Worker"]
        Bed["2D Shelf/MaxRects 热床排盘器<br/>(读取 printer.json + print_bed)"]
        Overhang["0.2mm 列扫描悬垂检测器<br/>(自动决策 hasSupports)"]
        Packer["4-Format Exporter<br/>3MF(Bambu/Prusa/Cura) · Binary STL · Shop ZIP · STEP"]
    end

    Store --> Parser
    Parser --> Cache
    Cache -->|B-Rep 态| OCCT
    Cache -->|Sculpt/TPMS/STL 跃迁| Manifold
    OCCT -->|单向跃迁: Tessellate -> Manifold| Manifold
    OCCT & Manifold --> Asm
    Asm -->|Transferable Float32/Uint32 + FaceMap| View
    Store & Asm --> Diff
    Asm -->|Fine Mesh / B-Rep STEP| Bed --> Overhang --> Packer
```

#### 核心工程约束与防坑设计
1. **严格的 WASM 内存生命周期管理（Arena / Scope Guard）**：OCCT WASM（Emscripten）与 `manifold-3d` 均使用手动堆内存，必须在内核封装层使用 `withScope((track) => ...)`（或 TypeScript `using` Explicit Resource Management），确保每次特征构建结束或异常抛出时 100% 调用 `.delete()`，防止连续编辑 20 次后触发 WASM OOM。
2. **两阶段渐进式网格化（Coarse → Fine）**：
   - 交互编辑阶段：线性偏差 `tolerance = 0.2 mm`、角度偏差 `15°`，控制在 100–300 ms 内出图；
   - 制造导出阶段：自动切换 `tolerance = 0.02 mm`、角度偏差 `3°` 重新细分，保证 3D 打印弧面无多边形棱角。
3. **步级内容哈希缓存与特征回放**：
   - 将每个特征节点及其全部上游依赖参数哈希为 `stepHash`，用户在 UI 修改 `angle_marks` 或拖动末步特征时，直接命中前序 `slab` / `trough` / `wells` 的 B-Rep 快照，实现毫秒级响应；
   - 若某特征触发 OCCT 异常（如圆角半径过大），捕获异常并标记该步骤为 `status: "skipped"` + 返回安全建议值，**保留前一步合法实体继续执行后续特征**。

---

### 5.3 Clean-Room 声明式 CAD DSL / TypeScript API 设计（`open3dbuilds/kernel`）

为了兼顾 **LLM 高一次通过率**、**静态类型与单位安全**、**UI Feature Tree 双向绑定** 以及 **自动语义参数 Diff**，我们为 `open3dbuilds` 设计两层等价表示：
- **底层核心 API（TypeScript Fluent/Builder API，可在沙箱 Worker 中直接执行，无需复杂自研解析器即可立即上线）**；
- **表层精简文本 DSL（`obd 1`，后续可 1:1 编译为同一套 Builder IR）**。

#### 核心设计原则
1. **量纲类型安全（Branded Quantity Types）**：`mm(96)`、`deg(45)`、`in_(0.75)` 在类型层和运行时同时携带 `{ valueMm | valueRad, unit, raw }`，禁止裸数与长度混加。
2. **显式具名步骤（`p.step(id, label, fn)`）**：每个建模步骤自带稳定 `id`、自然语言 `label`、可选 `suppressed: boolean` 与内联参数记录表 `meta`，引擎自动构建 Feature Tree 并驱动 `vN → vM` 语义 Diff。
3. **语义面/边选择器（`FaceQuery` / `EdgeQuery`）**：基于法线方向（`top/bottom/left/right/front/back`）、特征归属（`of("slab")`）、凹凸性（`concave/convex`）及空间近邻锚点（`near([x, y, z])`）实现稳定拓扑选择。
4. **混合 B-Rep → SDF 单向跃迁 API**：提供 `p.sculpt(id, (sdf) => ..., { detail, blend })` 与 `p.cutImplicit(id, (x, y, z, inside) => ..., { detail })`，底层调用 `manifold-3d` 的 `Manifold.levelSet`，并在零件元数据中自动标记 `representation: "mesh"`（禁用后续 B-Rep-only 算子并在 STEP 导出时提示）。

---

### 5.4 完整 Clean-Room 工作示例：可调手机支架底座（`base.obp.ts`）

以下是一个 **100% 原创洁净室设计、语法与架构完全自洽** 的 `open3dbuilds` 零件定义文件，完整复现可调手机支架底座的全部工程特征（参数声明、连杆运动学公式、主体圆角与防象脚倒角、双镜像铰链耳座、滑槽导角、弧形转轴避让槽、45°/60°/75° 三档棘轮槽与倾角让位、拔模卡扣凹坑、隐藏走线孔+底槽+卡线耳、橡胶脚垫凹槽、铰链销孔、顶面凹刻角度数字及 4 个语义 Frame）：

```ts
// parts/base.obp.ts — open3dbuilds Clean-Room Parametric Part Definition
import {
  definePart,
  mm,
  deg,
  plane,
  sketch,
  frame,
  faces,
  edges,
  mfg,
} from "@open3dbuilds/cad-dsl";

export default definePart({
  id: "base",
  title: "Phone Stand Base",
  material: "PLA",
  color: "#c4694b",
  // 工程备注：50% 填充增重，防止点击手机屏幕顶部时底座后翻
  manufacturing: [
    mfg.fdm({ walls: 3, infill: 50, layerHeight: mm(0.2), supports: false }),
    mfg.sls({ material: "PA12" }),
  ],

  // 1. 可调工程参数（自动映射至右侧参数滑块 & 语义 Diff 引擎）
  params: {
    width:     { default: mm(96),  range: [mm(92),  mm(120)], label: "Width" },
    depth:     { default: mm(175), range: [mm(170), mm(180)], label: "Depth" },
    height:    { default: mm(17),  range: [mm(16),  mm(22)],  label: "Height" },
    angleLow:  { default: deg(45), range: [deg(43), deg(50)], label: "Lowest angle" },
    angleMid:  { default: deg(60), range: [deg(57), deg(63)], label: "Middle angle" },
    angleHigh: { default: deg(75), range: [deg(70), deg(77)], label: "Steepest angle" },
    strutLen:  { default: mm(74),  range: [mm(72),  mm(76)],  label: "Strut length" },
    pivotUp:   { default: mm(64),  range: [mm(62),  mm(66)],  label: "Strut pivot height" },
    footDia:   { default: mm(7.6), range: [mm(7),   mm(8)],   label: "Strut foot thickness" },
    plateW:    { default: mm(76),  range: [mm(72),  mm(80)],  label: "Back plate width" },
    trayW:     { default: mm(46),  range: [mm(44),  mm(48)],  label: "Detent tray width" },
    cableW:    { default: mm(6),   range: [mm(5),   mm(8)],   label: "Cable channel width" },
    // FDM 配合公差显式参数化（支持一键按打印机误差微调）
    slideGap:  { default: mm(0.3), range: [mm(0.15), mm(0.5)], label: "Per-side sliding clearance" },
  },

  build(p, { params: P }) {
    // 2. 衍生几何常量与连杆运动学闭式求解器
    const pivotBack = 2; // 撑杆转轴位于背板铰链线后方 2 mm
    const hingeZ = P.height.mm;
    const footZ = P.height.mm - 6;
    const frontY = -20;
    const rearY = frontY + P.depth.mm;
    const seatR = P.footDia.mm / 2 + P.slideGap.mm;

    /** 给定背板倾角(rad)，计算撑杆脚落点 Y 坐标 */
    const calcFootY = (angleRad: number): number => {
      const dx = P.pivotUp.mm * Math.cos(angleRad) + pivotBack * Math.sin(angleRad);
      const dz = hingeZ + P.pivotUp.mm * Math.sin(angleRad) - pivotBack * Math.cos(angleRad) - footZ;
      return dx + Math.sqrt(Math.max(1, P.strutLen.mm ** 2 - dz ** 2));
    };

    /** 给定背板倾角(rad)，计算撑杆相对底座的仰角(rad) */
    const calcStrutRise = (angleRad: number): number => {
      const dz = hingeZ + P.pivotUp.mm * Math.sin(angleRad) - pivotBack * Math.cos(angleRad) - footZ;
      return Math.asin(Math.min(0.99, Math.max(-0.99, dz / P.strutLen.mm)));
    };

    const angles = [
      { label: "75", rad: P.angleHigh.rad },
      { label: "60", rad: P.angleMid.rad },
      { label: "45", rad: P.angleLow.rad },
    ].map((a) => ({ ...a, y: calcFootY(a.rad), rise: calcStrutRise(a.rad) }));

    // 3. 具名特征流水线（每一步自动注册至 Feature Tree 并支持 //off 抑制与步级缓存）

    // Step 1: 底座主体平板
    p.extrude("slab", "Main base slab", {
      sketch: sketch(plane.XY).rect(P.width, P.depth, {
        center: [0, (frontY + rearY) / 2],
        cornerRadius: mm(12),
      }),
      distance: P.height,
    });

    // Step 2: 顶面大圆角 & 底面防象脚倒角
    p.fillet("soft_top", "Round top perimeter", {
      edges: edges.between(faces.of("slab").top(), faces.of("slab").sides()),
      radius: mm(4),
    });

    p.chamfer("bed_edge", "Anti-elephant-foot bottom chamfer", {
      edges: edges.between(faces.of("slab").bottom(), faces.of("slab").sides()),
      distance: mm(0.6),
    });

    // Step 3: 双侧铰链耳座（右耳 + 圆角 → 镜像左耳）
    const lugStartX = P.plateW.mm / 2 + 0.5;
    const lugThick = P.width.mm / 2 - lugStartX;

    p.extrude("lug_right", "Right hinge lug", {
      sketch: sketch(plane.YZ.offset(mm(lugStartX))).circle(mm(16), {
        center: [0, hingeZ],
      }),
      distance: mm(lugThick),
    });

    p.fillet("soft_lug", "Fillet hinge lug outer edge", {
      edges: edges.between(faces.of("lug_right").end(), faces.of("lug_right").sides()),
      radius: mm(1.5),
    });

    p.mirror("lug_left", "Mirror left hinge lug", {
      features: ["lug_right", "soft_lug"],
      across: plane.YZ,
    });

    // Step 4: 撑杆滑动浅槽及导向倒角
    const trayMaxY = angles[2].y + 7;
    const trayMinY = 10;

    p.cut("tray", "Strut sliding tray", {
      sketch: sketch(plane.XY.offset(P.height)).rect(P.trayW, mm(trayMaxY - trayMinY), {
        center: [0, (trayMaxY + trayMinY) / 2],
        cornerRadius: mm(2),
      }),
      depth: mm(5),
    });

    p.chamfer("tray_lead", "Guide chamfer into tray", {
      edges: edges.between(
        faces.of("tray").walls().near([P.trayW.mm / 2, 60, hingeZ - 1])
          .union(faces.of("tray").walls().near([-P.trayW.mm / 2, 60, hingeZ - 1])),
        faces.of("slab").top()
      ),
      distance: mm(1.2),
    });

    // Step 5: 背板圆弧下端旋转避让槽
    p.cut("trough", "Back-plate hinge clearance trough", {
      sketch: sketch(plane.YZ)
        .circle(mm(13.4), { center: [0, hingeZ] })
        .union(
          sketch(plane.YZ).polygon([
            [0, hingeZ - 6.7],
            [3.35, hingeZ - 5.8],
            [13.4, hingeZ],
            [13.4, hingeZ + 9],
            [-6.7, hingeZ + 9],
            [-6.7, hingeZ],
          ])
        ),
      depth: mm(P.plateW.mm + 1),
      symmetric: true,
    });

    // Step 6: 45°/60°/75° 三档棘轮承重槽与前向倾角让位（右侧切除 → 镜像左侧）
    p.cut("wells_right", "Three-angle detent wells (right)", {
      sketch: sketch(plane.YZ.offset(mm(P.trayW.mm / 2 - 3.75))).compose((s) => {
        for (const a of angles) {
          // 竖直承重槽
          s.slot([a.y, footZ], [a.y, hingeZ + 6], mm(P.footDia.mm + 2 * P.slideGap.mm));
          // 前倾让位缺口，随撑杆仰角 rise 自动旋转
          s.polygon([
            [a.y, footZ],
            [a.y - seatR * Math.sin(a.rise), footZ - seatR * Math.cos(a.rise)],
            [
              a.y - seatR * Math.sin(a.rise) - 12 * Math.cos(a.rise),
              footZ - seatR * Math.cos(a.rise) + 12 * Math.sin(a.rise),
            ],
            [a.y, footZ + 8],
          ]);
        }
      }),
      depth: mm(7.5),
      symmetric: true,
    });

    p.mirror("wells_left", "Mirror detent wells (left)", {
      features: ["wells_right"],
      across: plane.YZ,
    });

    // Step 7: 侧壁拔模卡扣凹坑（供撑杆弹性凸点咔哒锁入）
    const rightWallFrame = frame.at([P.trayW.mm / 2, 0, footZ], { z: [-1, 0, 0], x: [0, 1, 0] });

    p.cut("dimples_right", "Click detent dimples (right)", {
      sketch: sketch(rightWallFrame).compose((s) => {
        for (const a of angles) s.circle(mm(5.6), { center: [a.y, 0] });
      }),
      depth: mm(1.4),
      draftAngle: deg(50),
    });

    p.mirror("dimples_left", "Mirror click detent dimples (left)", {
      features: ["dimples_right"],
      across: plane.YZ,
    });

    // Step 8: USB-C 隐藏穿线孔、底部走线槽与防脱落卡线小耳
    p.cut("cable_drop", "USB-C plug pass-through opening", {
      sketch: sketch(plane.XY).rect(mm(16), mm(19), {
        center: [0, 23.5],
        cornerRadius: mm(4),
      }),
      throughAll: true,
    });

    p.cut("channel", "Underside cable channel", {
      sketch: sketch(faces.of("slab").bottom()).rect(P.cableW, mm(rearY - 25), {
        center: [0, -(rearY + 25) / 2 - 1],
      }),
      depth: mm(6.5),
    });

    const tabW = (P.cableW.mm - 3.2) / 2 + 0.5;
    p.extrude("cable_tabs", "Cable retaining tabs", {
      sketch: sketch(plane.XY).compose((s) => {
        for (const yPos of [48, 85, rearY - 12]) {
          const cx = P.cableW.mm / 2 + 0.5 - tabW / 2;
          s.rect(mm(tabW), mm(7), { center: [cx, yPos] });
          s.rect(mm(tabW), mm(7), { center: [-cx, yPos] });
        }
      }),
      distance: mm(1.2),
    });

    // Step 9: 底部 4 枚 10 mm 硅胶防滑垫凹槽（+0.6 mm 粘贴余量）
    p.hole("foot_pads", "Rubber feet recesses", {
      on: faces.of("slab").bottom(),
      points: [
        [-34, -(frontY + 13)],
        [34, -(frontY + 13)],
        [-34, -(rearY - 13)],
        [34, -(rearY - 13)],
      ],
      diameter: mm(10.6),
      depth: mm(1),
    });

    // Step 10: 左右铰链销穿孔（6.2 mm 适配 5.8 mm 开口销）
    const pinAxisFrame = frame.at([0, 0, hingeZ], { z: [1, 0, 0], x: [0, 1, 0] });
    p.hole("pin_holes_right", "Right hinge pin bore", {
      on: pinAxisFrame,
      points: [[0, 0]],
      diameter: mm(6.2),
      depth: mm(P.plateW.mm / 2),
    });

    p.mirror("pin_holes_left", "Left hinge pin bore", {
      features: ["pin_holes_right"],
      across: plane.YZ,
    });

    // Step 11: 顶面 0.6 mm 凹刻角度数字标识
    p.cut("angle_marks", "Engraved angle markings", {
      sketch: sketch(plane.XY.offset(P.height)).compose((s) => {
        for (const a of angles) {
          s.text(a.label, {
            height: mm(5),
            font: "sans-bold",
            at: [33, a.y - 2.5],
            align: "center",
          });
        }
      }),
      depth: mm(0.6),
    });

    // 4. 导出语义参考坐标系（供装配约束、热床排盘与导出管线消费）
    return {
      frames: {
        printBed: frame.onFace(faces.of("slab").bottom(), [0, 0]),
        hinge:    frame.at([0, 0, hingeZ], { z: [1, 0, 0], x: [0, 1, 0] }),
        pinRight: frame.at([P.width.mm / 2 - 0.3, 0, hingeZ], { z: [1, 0, 0], x: [0, 1, 0] }),
        pinLeft:  frame.at([-P.width.mm / 2 + 0.3, 0, hingeZ], { z: [-1, 0, 0], x: [0, 1, 0] }),
      },
      // 暴露给下游零件（plate / strut / main.asm）的只读计算量
      exports: {
        hingeZ: mm(hingeZ),
        footZ: mm(footZ),
        pivotBack: mm(pivotBack),
        stops: angles.map((a) => mm(a.y)),
      },
    };
  },
});
```

---

### 5.5 关键模块落地清单（实施路线图）

为使 `open3dbuilds` 团队能够按迭代快速落地，建议分三个里程碑交付：

1. **M1 — 解析 B-Rep + Feature Tree + 3MF/STL/STEP 导出（3–4 周）**：
   - 封装 `@open3dbuilds/cad-dsl`（量纲系统 + `definePart` / `defineAssembly` + `FaceQuery`/`EdgeQuery`）并对接 `replicad-opencascadejs` Worker；
   - 实现步级内容哈希缓存、`//off` 抑制、粗/精两阶段细分与 `preview.mesh` 压缩；
   - 实现完整 4 格式 Export Worker（同步生成 Bambu/Prusa/Cura 3MF 元数据、Binary STL、Shop ZIP 命名与去重、OCCT STEP 导出）。
2. **M2 — 语义 Diff + 打印机排盘 + 悬垂检测（2 周）**：
   - 实现 AST 参数 + 特征字面量去数字归一化 Diff 引擎与 Shape 哈希跨文件传播检测；
   - 实现 `printer.json` / `plates.json`、2D 热床自动排盘（支持按色分盘）以及 `0.2 mm` 栅格悬垂检测 Worker；
   - 打通「变更件聚焦 + 一键仅重打变动件」闭环。
3. **M3 — 混合 SDF/Sculpt + 晶格 + 物理/强度验证（3–4 周）**：
   - 集成 `manifold-3d` 的 `Manifold.levelSet`，落地 `sculpt`（`ball`/`limb`/`slab`/`smin`/`raise`/`onSurface`）与 `cutImplicit`（Gyroid/滚花），支持 B-Rep → Mesh 单向跃迁与后续机械孔槽布尔；
   - 可选接入 `mujoco-js` / `rapier3d` 支持铰链拖拽、棘轮卡扣与重心翻倒验证。
