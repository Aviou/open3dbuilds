# `open3dbuilds` 深度技术架构规范（04）：WebGL2 渲染管线、MuJoCo 物理仿真、FEA 应力求解与 `Build it` 装配工作室

> **文档性质**：Clean-Room（净室）架构逆向分析与重建技术规范  
> **适用模块**：`open3dbuilds` 渲染内核、物理沙盒引擎、有限元结构校验引擎、`Build it` 制造与装配动画引擎  
> **规范准则**：本文档基于对参考实现运行机制、数据契约与算法原理的深度工程剖析，提炼出完整的数学模型、渲染 Pass、Worker 边界与数据结构蓝图；所有 TypeScript 与 GLSL 代码示例均为面向 `open3dbuilds` 的净室重构设计。

---

## 目录

1. [WebGL2 渲染管线与多画布架构](#1-webgl2-渲染管线与多画布架构)
2. [MuJoCo WASM 物理沙盒引擎（`try_it.tab.txt`）](#2-mujoco-wasm-物理沙盒引擎try_ittabtxt)
3. [FEA 有限元应力与力学测试引擎（`*.test.txt` + `*.stress.txt`）](#3-fea-有限元应力与力学测试引擎testtxt--stresstxt)
4. [`Build it` 制造与装配工作室（`build_it.tab.txt`）](#4-build-it-制造与装配工作室build_ittabtxt)
5. [`open3dbuilds` 净室实现总蓝图](#5-open3dbuilds-净室实现总蓝图)

---

## 1. WebGL2 渲染管线与多画布架构

### 1.1 整体渲染架构与多画布（Main Viewport + Offscreen/Thumbnail）策略

浏览器的 WebGL 上下文存在严格上限（通常为 8–16 个活跃 Context）。参考系统采用了**“单主 WebGL2 上下文 + 离屏渲染目标（FBO）+ 2D Canvas 缩略图拷贝”**架构，避免为每个 Tab 或零件卡片创建独立 WebGL Context：

```mermaid
flowchart LR
    subgraph MainThread["主线程渲染层 (Three.js WebGL2)"]
        MainGL["主 Viewport WebGL2Renderer\n(antialias, alpha, stencil, preserveDrawingBuffer)"]
        OverlaySVG["SVG 交互覆盖层\n(选区框/手绘笔迹/尺寸标注箭头)"]
        DOMLabels["DOM 浮动标注层\n(测量数值胶囊/应力极值标签)"]
        ThumbMgr["Thumbnail Scheduler\n(空闲调度 + 离屏帧捕获)"]
    end

    subgraph FBOs["离屏渲染目标 (WebGLRenderTarget)"]
        ShadowRT["阴影/AO 深度与方差缓存\n(Fine/Middle/Coarse 3级级联)"]
        MatShadowRT["工作台高度投影与 Vogel-Disk 模糊 RT"]
        RoomIBL["程序化室内 IBL 环境贴图 RT"]
    end

    subgraph Tiles["缩略图展示层 (零额外 WebGL Context)"]
        Tile2D_1["Tab 缩略图 <canvas 2D>"]
        Tile2D_2["零件列表缩略图 <canvas 2D>"]
    end

    FBOs --> MainGL
    MainGL -->|"idle 时 drawImage 拷贝"| ThumbMgr
    ThumbMgr --> Tile2D_1
    ThumbMgr --> Tile2D_2
```

**关键工程细节：**
1. **DPR 上限钳制**：`renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))`，兼顾 Retina 清晰度与高分屏填充率（Fill-rate）开销。
2. **上下文属性**：必须开启 `stencil: true`（支撑剖切封口与覆盖层隔离）、`alpha: true`（透明底叠加 UI）、`localClippingEnabled = true`（支持按材质独立裁切，避免裁切到地面、辅助箭头与标注）。
3. **空闲缩略图调度器**：监听用户指针/滚轮/键盘事件与视图缓动状态（`isArriving || isGliding || isDragging`），仅在交互静默窗口期（例如 2 秒无操作且无动画运行）逐个渲染过期 Tab 的缩略图，并通过 `ctx2d.drawImage(webglCanvas, ...)` 复制到目标 2D `<canvas>`。
4. **图层分组（Scene Layer Hierarchy）**：场景内部严格划分为 6 个逻辑层：`bodies`（实例化的主体网格与边线）、`caps`（剖切面模板封口与剖面轮廓线）、`picks`（选中高亮与遮挡透视层）、`remarks`（批注标记）、`hover`（悬停预览）、`streams`（流线/矢量场）。

---

### 1.2 光照、阴影与双模式材质管线（Classic CAD vs Realistic PBR）

系统支持两套可即时切换的着色风格：

#### A. Classic CAD 模式（默认，高可读性工程视图）
- **相机绑定双方向光（Headlamp Rig）**：两盏 `DirectionalLight` 挂载在 `lights` 容器中，每帧渲染前同步 `lights.quaternion.copy(camera.quaternion)`，保证无论模型旋转到何角度，正面与侧面均保持稳定的明暗对比：
  - 主光（Key Light）：强度 `1.9`，方向 `(-0.7, 0.7, 0.5)`（归一化）
  - 补光（Fill Light）：强度 `0.9`，方向 `(0, 0, 1)`（沿视线正面补光）
  - 环境光（Ambient Light）：强度 `0.9`，纯白 `#ffffff`
- **实体材质参数**：`MeshStandardMaterial({ roughness: 0.6, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 })`。`polygonOffset` 将实体三角面向后轻微推深，确保叠加在其上的 CAD 锐边绝不产生 Z-Fighting 断线。
- **镜像实例法线修正（关键坑点）**：装配体中左右对称零件（如小狮子的左右手/脚/耳朵）常通过负行列式变换矩阵实例化。顶点着色器在 `#include <beginnormal_vertex>` 处注入：
  ```glsl
  vec3 objectNormal = normal * sign(determinant(instanceMatrix));
  ```
  同时通过归一化的 `Uint16Array` 四通道顶点属性 `tint` 实现单网格多面染色（如打印床网格线、局部着色面），在 `#include <color_vertex>` 阶段与实例颜色混合。

#### B. Realistic PBR 模式（照片级工作室渲染）
- **多视角级联方差阴影 + 屏幕空间外环境光遮蔽（Soft Sky Shadows）**：
  - 使用 5 个正交投影方向（1 个主光 + 最多 4 个天空半球方向），渲染深度图后经两级可分离/二维帐篷核滤波（6×6 深度一阶/二阶矩提取 → 5×5 降采样模糊），生成 `Fine / Middle / Coarse` 三张高动态范围深度矩纹理（`(mean_z, variance, coverage)`）。
  - 着色器通过 Chebyshev 不等式变体在三尺度上分别计算局部接触遮蔽（Fine）、中距软阴影（Middle）与大尺度环境光遮蔽（Coarse），三者相乘得到兼具锐利接触影与柔和天光的写实光照。
- **程序化室内 IBL 与 3D 纹理噪点**：
  - 预计算 256×256 周期性双通道伪 3D 噪点图集（`lookCells`），用于实时驱动木材年轮（`lookSurface == 1`）、石材颗粒、金属拉丝以及 **FDM 3D 打印层纹着色器**：
    ```glsl
    // 0.2 mm FDM 层纹程序化着色（带 fwidth 自动抗锯齿，远景自动淡出防摩尔纹）
    float layerCoord = vWorldPos.z / 0.2;
    float fw = fwidth(layerCoord);
    float steepness = smoothstep(0.0, 0.02, fw);
    float ridge = 0.16 * cos(6.2831853 * layerCoord) * (1.0 - smoothstep(0.3, 0.6, fw));
    float grain = 0.14 * sampleNoise3D(vec3(0.02 * vWorldPos.xy, 0.25 * layerCoord))
                * (1.0 - smoothstep(3.0, 7.0, fw));
    diffuseColor.rgb *= 1.0 + steepness * (ridge + grain);
    ```

---

### 1.3 锐利 CAD 边线渲染（Crisp CAD Edge Rendering）

CAD 模型的视觉辨识度极度依赖 B-Rep 拓扑边线（而非简单的网格线框）：
1. **共享实例化边线批处理**：按共享 `shape` 分组，每个唯一形状构建一次 `InstancedBufferGeometry`，其 `position` 存放由 CAD 内核提取的精确 B-Rep 边界折线段（`edges[].points` 展开为 `LineSegments` 顶点对），并**直接复用主体 `InstancedMesh` 的 `instanceMatrix` 属性**，一次 Draw Call 绘制所有同形零件的边线（默认透明度 `0.75`，深炭色 `#101215`）。
2. **加粗屏幕空间宽线（Fat Lines / `Line2`）**：悬停边线（2px，透明度 0.5）、选中边线（3px，关闭 `depthTest` 透显）、外轮廓描边与流线采用屏幕空间四边形扩边着色器（`LineMaterial`），解决 WebGL2 `gl.lineWidth` 硬件锁定 1px 的限制。
3. **动态边线降权**：当切换到 FEA 应力云图模式时，通过渲染插件钩子自动将实体边线透明度降至 `0.15`，避免黑线干扰应力渐变判读。

---

### 1.4 自适应地板网格（`Auto 10 mm`）与工作台软阴影

- **自适应步长算法（`Auto`）**：根据当前相机 `mmPerPixel`（视口高度对应的世界毫米数 / 像素高度）计算目标屏幕间距（约 40–60 px/格），沿 $10^k \times \{1, 2, 5\}$ 对数阶梯取整（如 `1 mm`、`2 mm`、`5 mm`、`10 mm`、`20 mm`、`50 mm`），UI 下拉菜单动态显示 `Auto (10 mm)`；用户亦可手动锁定固定网格尺寸或关闭（`Off`）。
- **抗锯齿 SDF 地板 + 三尺度高度衰减阴影**：
  1. **高度投影 Pass**：将模型所有网格沿轻微倾斜方向 `vec2(0.08, -0.05) * p.z` 正交投影到地板平面 FBO，输出三通道高度衰减值：
     `vec3(exp(-max(0.0, h) / unit / 5.0), exp(-max(0.0, h) / unit / 28.0), exp(-max(0.0, h) / unit / 250.0))`（分别对应紧贴接触影、中距柔和影与大范围环境遮蔽）。
  2. **Vogel-Disk 螺旋模糊 Pass**：以 16 采样黄金角螺旋核（$\theta_k = 2.4k, r_k \propto (k/16)^{0.65}$）分别按 `1.8×`、`4.5×`、`12.0×` 半径对 R/G/B 通道做模糊，再以 `0.38*R + 0.32*G + 0.30*B` 合成单一高质量软阴影贴图。
  3. **圆角垫板 + 网格点阵着色器**：用 2D 圆角矩形 SDF 裁切地板边界，利用 `fwidth(p)` 对 `10 * unit` 间距的网格线/点阵进行次像素抗锯齿混合。

---

### 1.5 相机预设与多套工业 CAD 操控方案

#### 相机视角预设与平滑插值
- **正交/透视统一模型**：以 `(target, span, yaw, tilt, lean)` 五元组表征视角，其中 `span` 表示目标平面在视口高度上覆盖的毫米数（保证跨窗口缩放时物理尺度一致）。
- **标准工程视角快捷键**：
  - `1` Front / `2` Top / `3` Right / `5` Back / `6` Left / `7` Bottom / `f` Fit（自适应装满安全视区，自动避开悬浮侧栏与角落控件的遮挡盒）/ `0` Reset View / `n` Look at Face（垂直对准选中平面）/ `z` Zoom to Selection。
- **缓动轨迹（Glide）**：所有视角切换采用 `280 ms` 三次缓出插值（$w = (1 - t)^3$），同时对 `log(span)` 做线性插值以保证缩放速度在视觉上匀速。

#### 五大工业 CAD 操控映射表

| 方案名称 | 鼠标中键/右键行为 (`mouse`) | 滚轮行为 (`scroll`) | 旋转模型 (`tumbles`) | 背景拖拽行为 |
| :--- | :--- | :--- | :--- | :--- |
| **Default** | 左键/右键旋转，拖空白处平移 (`default`) | 轨道旋转/双指手势 (`orbit`) | 约束天顶角（Turntable） | 开启 `floorDrag` 带惯性甩动平移 |
| **Onshape** | 右键旋转，中键平移 (`default`) | 滚轮缩放 (`zoom`) | 约束天顶角（Turntable） | 标准 CAD 选框/拾取 |
| **SolidWorks** | 中键自由翻滚旋转，Ctrl+中键平移 (`ctrlPans`) | 滚轮缩放 (`zoom`) | **自由轨迹球翻滚 (`true`)** | 标准 CAD 选框/拾取 |
| **NX** | 中键旋转，Shift+中键平移 (`shiftPans`) | 滚轮缩放 (`zoom`) | 约束天顶角（Turntable） | 标准 CAD 选框/拾取 |
| **CATIA** | 中键平移，中键+左/右键和弦旋转 (`chorded`) | 滚轮缩放 (`zoom`) | 约束天顶角（Turntable） | 标准 CAD 选框/拾取 |

- **智能旋转枢轴（Smart Pivot）**：按下鼠标瞬间对光标位置做射线检测；若命中实体表面则以命中点作为本次旋转枢轴，否则退化为模型包围盒中心，确保大场景局部放大后旋转不“飞出视野”。

---

### 1.6 爆炸视图插值（`Explode`）

当用户拖动爆炸滑块 $e \in [0, 1]$（快捷切换默认 $e = 0.75$）时：
1. 将所有可见实例按 `body.id` 分组，计算各零件包围盒 $B_i$ 与总装配包围盒中心 $C_{\text{all}}$。
2. 对每个零件计算无重叠分离向量 $\vec{d}_i$：以 $C_i - C_{\text{all}}$ 为主发射方向，结合各零件包围盒尺度与层级嵌套关系迭代推开，使 $e = 1$ 时各零件投影互不遮挡。
3. 施加世界空间平移：
   $$M_i'(e) = T(e \cdot \vec{d}_i) \cdot M_i, \quad B_i'(e) = B_i + e \cdot \vec{d}_i$$
4. 批量写回 `InstancedMesh.instanceMatrix`、重新计算地面承托平面、同步更新剖切面跨度与测量锚点偏移。

---

### 1.7 剖切面模板封口与斜线阴影 GLSL 着色器（Section Cut Stencil Cap + Diagonal Hatch）

这是工业 CAD 渲染中最核心的 GPU 技巧之一。由于 3D 模型由封闭表面三角网格组成，仅开启硬件 Clipping Plane 会看到空心内壁。系统采用**逐实体三 Pass 模板计数 + 屏幕空间 45° 交替斜线封口**实现零几何重构、实时的实体剖面渲染：

```mermaid
sequenceDiagram
    participant GPU as WebGL2 Pipeline
    Note over GPU: 前置：修改 Three.js clipping_planes_pars 强制 centroid varying<br/>防止 MSAA 边缘像素外推导致剖面漏缝
    GPU->>GPU: Pass 0: 渲染所有开启 localClipping 的实体表面与边线
    loop 遍历每个与剖切面相交的实体 Body_i
        GPU->>GPU: Pass 1 (enters): BackSide, colorWrite=false, depthTest=false,<br/>stencilWrite=true, stencilZPass=IncrementWrap (+1)
        GPU->>GPU: Pass 2 (leaves): FrontSide, colorWrite=false, depthTest=false,<br/>stencilWrite=true, stencilZPass=DecrementWrap (-1)
        GPU->>GPU: Pass 3 (hatch cap): 剖切面平面 Quad, stencilFunc=NotEqual(0),<br/>stencilZPass=Zero, stencilZFail=Zero (自清零模板缓冲!)
    end
    GPU->>GPU: Pass 4: 渲染剖切交线轮廓 (cutLine, clippingPlanes=null)
```

**核心亮点剖析：**
1. **`centroid varying` MSAA 抗漏缝修复**：在多重采样抗锯齿（MSAA）下，如果裁剪距离 `vClipPosition` 使用默认插值，三角形边缘的子采样点可能被外推到裁剪面另一侧导致像素错误丢弃或溢出。将裁剪插值变量全部替换为 `centroid varying` 彻底消除黑边。
2. **自清零模板设计（Self-Clearing Stencil）**：每个实体的 Pass 3 封口材质设置 `stencilZFail: ZeroStencilOp` 且 `stencilZPass: ZeroStencilOp`。这意味着每画完一个实体的剖面封口，模板缓冲即被自动归零，**无需在实体间调用 `gl.clear(STENCIL_BUFFER_BIT)`**，且允许每个零件拥有独立的剖面基色与斜线倾角！
3. **相邻零件交替斜线倾角（±45° Cross-Hatch）**：为不同实体交替传入 `sign = +1` 与 `sign = -1` 的斜线方向向量 `across = vec2(1.0, sign) / (9.0 * min(2.0, dpr))`，遵循机械制图 ISO 128 规范，使紧贴装配的两个零件在剖面上一眼可分。

**Clean-Room GLSL 剖面斜线封口着色器蓝图：**
```glsl
// open3dbuilds Clean-Room Section Cap Hatch Fragment Shader
precision highp float;

uniform vec3 uBaseColor;      // 零件基色 (Linear -> sRGB 映射后略提亮暗色)
uniform vec2 uHatchDir;       // vec2(1.0, +1.0 or -1.0) / (9.0 * min(2.0, uDpr))

void main() {
  // 屏幕空间 45° 周期条纹：每隔 9 CSS 像素一个周期，20% 线宽为深色暗纹
  float phase = fract(dot(gl_FragCoord.xy, uHatchDir));
  float fw = fwidth(dot(gl_FragCoord.xy, uHatchDir));
  // 相比硬 step(0.2, phase)，smoothstep 可提供更柔和的斜线抗锯齿
  float stripeMask = smoothstep(0.2 - fw, 0.2 + fw, phase);
  float shade = mix(0.62, 1.0, stripeMask);
  gl_FragColor = vec4(uBaseColor * shade, 1.0);
}
```

---

### 1.8 `X-Ray`（幽灵透视）深度与 Alpha 通路

系统中的 `X-Ray`（状态键 `display.ghost` 与单件 `body.faint`）由两套互补机制构成：
1. **幽灵化基础材质（Ghost Pass）**：
   - 将非焦点零件切换为 `faintFace`（`transparent: true, opacity: 0.04, depthWrite: false`）与 `faintLine`（`opacity: 0.13`, 灰蓝 `#70757d`, `depthWrite: false`）。关闭 `depthWrite` 确保内部结构、隐藏孔洞与待装配子件永远不会被半透明外壳遮挡。
2. **双深度测试透视高亮（Visible + Occluded Dual-Pass）**：
   - 对选中/悬停/内部约束面同时挂接两层渲染：
     - **可见层**：默认 `depthFunc = LessEqualDepth`，`opacity = 0.50`（或 `0.85` 叠加自发光），`depthWrite = false`。
     - **遮挡透显层**：`depthFunc = GreaterDepth`，`opacity = 0.20`，`depthWrite = false`。
   - 借助 `GreaterDepth`，即便目标面或孔洞藏在实体深处，也能以半透明蓝/橙轮廓清晰透视出来。

---

### 1.9 `Measure` 3D 包围盒、拓扑边/面吸附与精度测量

测量引擎由 **语义吸附器（Snapper）**、**测量标尺渲染器（Dimension Overlay）** 与 **触屏放大镜（Loupe）** 三部分构成：
1. **分层优先级吸附（Priority Snapping）**：
   - 在光标周围像素半径（桌面 `6 px`，触控 `12 px`）内并发检索候选几何锚点，按语义优先级加权排序：
     - **圆心/圆柱轴心 (`center`)**：最高权重（14），并沿轴向探测同轴圆柱面以识别通孔/阶梯孔；
     - **剖切面交线 (`cut`)**：权重 12（通过 `ray.intersectPlane(sectionPlane)` 精准捕捉被剖开的壁厚与内径）；
     - **拓扑顶点/角点 (`corner`)**：权重 7；
     - **边界棱线 (`edge`)**：权重 0（通过线段最近点反算）；
     - **同实体加分 (`ownBody`)**：权重 +4（连续测同一零件尺寸时避免误跳到背景零件）。
2. **解析几何度量计算**：
   - 单选边/圆弧/圆柱面：直接输出弧长、半径 `R` 或直径 `Ø`（结合 B-Rep 元数据中的 `kind`、`radius`、`axis`、`normal`）。
   - 双选元素：自动判别几何关系——两平行平面输出垂直间距（壁厚/高度）；两同轴/平行圆柱输出中心距与最小壁厚；两非平行平面输出夹角（°）；点对点输出 3D 欧氏距离及 $\Delta X, \Delta Y, \Delta Z$ 分量。
3. **2D SVG 投影标注**：每帧将 3D 测量端点投影至屏幕像素坐标，用 SVG 绘制带白色描边的蓝色引导线、双向箭头以及自动避让屏幕边缘的单位格式化数值胶囊（支持 mm / in 即时切换）。

---

### 1.10 `Edit by hand` 射线拾取与草图平面投影

直接交互编辑（`Edit by hand`）将 3D 视口直接耦合回参数化 CAD 内核（`editor.mjs`）：
1. **平面拾取与局部坐标系锚定**：点击实体表面时，`surfaceAt(x, y)` 返回命中的三角面索引并查表映射到 B-Rep 拓扑面（`face.name`, `face.normal`, `face.origin`）。若为平面，则构建以该面法向为 $+Z$、面上主轴为 $+X$ 的局部草图平面 $P_{\text{sketch}}$。
2. **草图图元投影**：在草图模式（快捷键 `r` 矩形、`o` 圆、`l` 直线）下，将屏幕指针射线 `camera.ray(px, py)` 与 $P_{\text{sketch}}$ 求交，实时投影为局部 2D 坐标 $(u, v)$，并吸附到同面已有边线/圆心或网格步长。
3. **推拉面（Direct Face Pull）与即时干涉检查**：拖动平面手柄沿法向位移 $\Delta h$ 时，通过 `editor.mjs` Worker 的 `moveFeature` / `edit` 接口直接修改底层 OpenBuildDSL 源码中的特征参数；完成后自动触发 `overlap-worker.mjs` 对比修改前后（`before` / `after`）是否引入新增实体穿模（阈值 `leastMm` + 增量容差 `0.15 mm`）。

---

## 2. MuJoCo WASM 物理沙盒引擎（`try_it.tab.txt`）

### 2.1 `try_it.tab.txt` 声明式场景协议全解

对比 Case 1（`format: "2.126"`, `physics: 6`，小狮子摆件）与 Case 2（`format: "4.156"`, `physics: 8`，可调角度手机支架），`try_it.tab.txt` 是一套高度表达性的 JSON 物理测试剧本协议：

| 顶层字段 | 作用与语义 | 典型示例（Case 1 & Case 2） |
| :--- | :--- | :--- |
| `show` / `physics` | 固定为 `"world"`；物理内核代次（`6` / `8`），对应 `physics/mujoco.txt` | `"show": "world", "physics": 8` |
| `place` | 场景环境预设（决定地板材质、摩擦、声学反射与背景灯光） | `"desk"`（桌面）、`"workbench"`、`"floor"` 等 |
| `let` | 带单位的符号数学表达式字典，支持引用 CAD 参数（如 `base.angle_high`）与三角函数 | `"p75": "0 deg - base.angle_high - asin(...)"` |
| `design` | 针对 CAD 装配体的物理特化配置：`hollow` 声明需要空腔/凹形碰撞分解的零件；`bends` 声明弹性卡扣/柔顺机构区间 | `{"hollow": ["plate"], "bends": [{"part": "strut", "from": [...], "to": [...]}]}` |
| `props` | 场景道具字典：支持内置模型库（`book`, `mug`, `phone`, `notebook`, `pencil`, `toy_car`）及自定义参数化原语（`box`/`round`/`tube`/`lathe`/`prism`）；支持 `copies` 阵列、`on` 相对父体挂载、`ghost: true` 仅视觉不碰撞、`grams`/`mass`、`friction` | `toy_car: {size: [76,42,39], grams: "40 g", friction: 0.05}`；`phone: {mass: "220 g", at: ["plate", 0, "plate.shelf + 82 mm", ...]}` |
| `ropes` | 柔性线缆/绳索定义：`path` 锚点数组（可混合世界坐标与零件局部坐标）、线径 `d`、弹性刚度 `stiffness`（N/mm） | USB-C 充电线穿过支架通道，`stiffness: "0.005 N/mm"` |
| `grips` | 虚拟手部抓取点定义（`kind: "wrap" \| "edge" \| "pinch"`, `at`, `from`, `thumb`），驱动 IK 机械手动画 | `design: {kind: "wrap", at: [0,2,68], ...}` |
| `camera` | 初始镜头：`from: [yaw, tilt]`、`at: [x,y,z]`、`span` | `{"from": ["38 deg", "11 deg"], "at": [0,"40 mm","90 mm"], "span": "430 mm"}` |
| `scenes[]` | 测试场景列表：每个场景独立定义 `title`、`duration`/`seconds`、`expect` 断言、`inputs` 前置条件、局部 `props` 覆写（设 `null` 移除道具）、`sliders` 交互滑块、`readouts` 仪表读数、`steps` 时序动作 | 见下表 |

**`scenes[].steps[]` 动作原语全集：**
- **`carry`（搬运/抛射）**：将目标物体在 `[t, t + for]` 内沿三次贝塞尔拱形轨（抬升高度 `lift`）搬运至 `to`。若设 `throw: true` 且 `hand: false`，则切换为匀加速弹射模式并在结束时刻脱手惯性滑行。
- **`drive`（关节驱动）**：驱动指定 CAD 运动副（如 `tilt`、`prop`）运动至目标角度/位移 `to`，支持 `hold` 保压时间、`steady: true` 稳定辅助手、`most: "0.6 N·m"` 最大驱动力矩上限。
- **`push`（定点施力）**：在 `[t, t + for]` 期间对目标零件局部点 `["phone", x, y, z]` 施加持续外力矢量 `force: [fx, fy, fz]`（如模拟重按手机屏幕顶角 `[0, 2.6 N, -1.5 N]`）。
- **`change`（视觉属性动画）**：平滑插值零件 `opacity`（如设为 `0.22` 透视内部走线，再恢复 `1`）。
- **`camera`（镜头运镜）**：在 `[t, t + for]` 平滑过渡到新视角。
- **`button`（交互按钮挂载）**：将步骤暴露为视口上的交互按钮（如 `"让小车冲过去"`、`"Click to 75°"`、`"Firm tap, top corner"`），用户可随时点击复现或打断脚本自行拖拽。

---

### 2.2 CAD 零件到 MuJoCo MJCF/XML 的精确编译管线

物理 Worker（`physics/worker.js`）内置完整未修改的 **MuJoCo 4.1.0 WASM**（Apache 2.0 协议），每次加载场景时将 CAD 网格与装配关系实时编译为标准 MJCF XML：

```mermaid
flowchart TD
    CAD["CAD 装配体 (Bodies, Shapes, Joints, Print Params)"] --> Mass["真实质量/质心/惯性张量计算\n(四面体有向体积 × PLA 密度 × 壁厚/填充占比)"]
    CAD --> Decomp["碰撞体生成\n普通件: 凸包 Mesh (inertia='shell')\nhollow 件: 凹腔多凸体分解"]
    CAD --> Joints["运动副映射\nFree -> <freejoint>\nRevolute/Slide -> <joint>\nFixed -> 子体合并或 <weld>"]
    Script["try_it.tab.txt\n(props, ropes, bends, scenes)"] --> Props["道具 & 柔性绳索\nropes -> <tendon><spatial>\nbends -> 模态弹性梁子系统"]
    Mass & Decomp & Joints & Props --> MJCF["动态生成 MJCF XML (米/千克/秒 SI 制)"]
    MJCF --> MuJoCo["MuJoCo 4.1.0 WASM\nmj_loadXML -> mj_step 步进循环"]
```

**关键物理保真度实现细节：**
1. **SI 单位换算**：CAD 毫米坐标系统一乘以比例因子 $N = 0.001$ 转为米（m），质量由克（g）转为千克（kg）。
2. **真实 3D 打印质量与惯量（PLA + 壁厚/填充修正）**：
   - 通过闭合三角网格有向四面体求和公式 $V = \frac{1}{6}\sum_i (\mathbf{v}_0 \times \mathbf{v}_1)\cdot \mathbf{v}_2$ 精确求取体积与实心质心 $\mathbf{c}_{\text{solid}}$。
   - 乘以材料密度（例如 `PLA = 0.00124 g/mm³`，`PETG = 0.00127`，`ABS = 0.00104`，`6061-T6 = 0.002713`）。
   - 对于 FDM 打印件（填充率 `< 100%`），通过扫描线切片计算外壳/核心体积比 $s_{\text{hollow}}$，按等效质量比 $\eta = 1 - s_{\text{hollow}}(1 - \text{infill}/100)$ 缩放质量，并计算空心化引起的**质心偏移** $\Delta \mathbf{c} = \mathbf{o}_{\text{hollow}}(1 - 1/\eta)$。
3. **接触参数与摩擦力优先级**：依据材料数据库（`editor.mjs` 定义了 70+ 种材料的 `friction`、`bounce`、`dampingRatio`、`MPa`、`roughMm`、`rings`），为每个 `<geom>` 写入 `friction` 与接触优先级 `priority = round(1000 - 100 * friction)`，保证低摩擦表面（如 `toy_car` 的 `0.05` 或 PTFE 的 `0.08`）主导接触行为。
4. **柔性线缆（`ropes`）**：映射为 MuJoCo `<tendon><spatial>`，沿路径点在对应刚体上插入 `<site>`；指定 `stiffness` 时转化为弹簧肌腱（`stiffness / N`, `springlength=[0, L]`），否则作为不可伸长限位绳（`range=[0, L]`）。
5. **弹性卡扣（`bends`）**：对于如手机支架 `strut` 这样的柔顺分叉卡扣，Worker 维护独立的缩减阶模态弯曲状态，在接触力超过卡槽阻力时计算局部顶点挠度，超过回弹阈值时触发物理跳变与清脆的“咔哒”回弹声事件（`clicks`）。

---

### 2.3 交互式鼠标 `Drag` 弹簧约束（Equality Weld Retargeting）

用户在 3D 视口中直接用鼠标抓取并拖动模型时，系统并非生硬覆写 `qpos`（那样会穿透障碍物并破坏碰撞物理），而是采用**动态重定向 MuJoCo Equality Weld 柔性约束**：
1. 在编译 MJCF 时，在 `<equality>` 段的末尾预留一个专用 `<weld>` 约束槽位（索引 `r = model.neq - 1`）。
2. 当用户点中实体 `body` 上局部点 `own` 开始拖拽时，激活该 `<weld>`，每物理步更新：
   - 对鼠标射线目标点 `goal` 做指数平滑：`eased = lerp(eased, goal, clamp(easing * dt, 0, 1))`；
   - 将 `eased`（世界坐标）与 `own - body.com`（局部抓点）写入 `model.eq_data`；
   - 通过 `muscle.newtons` 限制最大拉力与 `heave()` 提重过载饱和，避免用户用“无限大力”把脆弱机构拽爆；
   - 若抓取的是带铰链/滑轨的子零件（如手机支架背板），约束引擎会利用雅可比投影优先沿自由度方向导引（`FS` reach + `VS` turntable），若自由度被卡死且整个模型自由放置，则平滑过渡为整体搬运（`isCarrying = true`）。
3. 放手瞬间（`letGo()`）关闭 `<weld>`，物体按当前真实线速度/角速度自然下落、滑行或弹跳。

---

### 2.4 撞击小车速度测试与倾覆稳定性评估

#### 精确初速度弹射算法（Impactor / Car Velocity Test）
在 Case 1 的 `"小车来撞"` 场景中：
- 滑块提供目标撞击速度 $v \in [0.3, 2.0]\text{ m/s}$（步长 `0.1 m/s`），小车起始于 $x_0 = -150\text{ mm}$，加速终点 $x_1 = -90\text{ mm}$（加速距离 $d = 60\text{ mm}$）。
- 脚本定义动作时长为 $T = \frac{2 d}{v}$。
- 物理引擎对 `throw: true` 的 `carry` 步骤采用**二次位移曲线** $s(\tau) = (\tau / T)^2$：
  $$x(\tau) = x_0 + d \left(\frac{\tau}{T}\right)^2 \implies \dot{x}(T) = \frac{2d}{T} = v$$
  由此保证小车在 $\tau = T$ 脱手瞬间精确达到滑块设定的物理速度 $v$，以近乎无摩擦（`friction: 0.05`）状态自由撞向装配体！

#### 自动断言与倾覆/稳定判据（`expect` Evaluator）
- **`stays upright` / `may tip`**：实时计算目标体局部 $+Z$ 轴在世界坐标系下的法向与世界竖直轴 $(0,0,1)$ 的夹角：
  $$\theta_{\text{tilt}} = \arccos\big((R_{\text{body}} \cdot \hat{\mathbf{z}}) \cdot \hat{\mathbf{z}}\big)$$
  稳定状态下保持在安全倾角阈值内即通过 `"stays upright"`；若发生倾覆则判定倾倒时刻与方向。
- **`A on B`（接触承托判据）**：检查 MuJoCo 接触列表 `data.contact` 中 A 与 B 是否存在持续法向支撑反力，且 A 质心投影位于 B 包围盒范围内（如 `"design on book[1]"`、`"phone on plate"`）。
- **`joint of X over/under Y deg`**：直接读取关节广义坐标 `data.qpos[slot.q] / unit + zero`，校验手机支架卡位后是否稳稳落在 $57^\circ \sim 63^\circ$ 区间内。

---

### 2.5 程序化 Web Audio 接触声学合成管线

参考系统**完全不依赖预录音效素材库**，而是构建了一套实时物理建模音频引擎（`sound/worker.mjs` + `sound/worklet.mjs` + `sound/running.mjs`）：
1. **模态共振预处理（`sound/worker.mjs` + WASM）**：
   - 加载零件网格与材料声学属性（`rings`：`pla`、`abs`、`wood`、`steel_mild`、`aluminium_alloy`、`glass_soda_lime`、`cfrp_laminate` 等），估算物体的特征模态频率组、阻尼衰减系数与辐射增益。
2. **实时接触声 AudioWorklet（`sound/worklet.mjs` → `registerProcessor("rubs")`）**：
   - 每个物理步后，`hearing` 模块从 MuJoCo 提取有效碰撞脉冲（法向闭合速度 `closing`、冲量 `load`）与持续滑动/滚动接触（切向滑速 `slides`、扭转 `twists`、表面粗糙度 `roughMm`、双耳声像 `pan`），打包为 32 个 `Float32` 构成的固定结构帧通过 `MessagePort` 发给 AudioWorklet。
   - Worklet 在音频线程（48 kHz）实时合成三类声音：
     - **撞击模态敲击声（Knock / Bell）**：由冲量激励各阶阻尼正弦振荡器 + 宽带接触瞬态噪声；
     - **持续摩擦刮擦声（Rubs）**：粗糙度驱动的随机脉冲流经带通共振滤波器组，音色随滑动速度与法向压力连续变化；
     - **卡扣/机构清脆声（Jointed Clicks）**：用于手机支架角度卡槽咔哒声与限位撞击声。
3. **连续机械运转声（`sound/running.mjs` → `registerProcessor("running")`）**：
   - 采用纯 DSP 状态变量滤波器（SVF）与环形延迟线，实时合成电机啸叫（`whine`）、涡轮（`turbine`）、内燃机/柴油机气缸点火脉冲+排气管梳状滤波（`engine`/`diesel`）、气流呼啸（`roar`/`rush`）与颗粒滚动声（`rubble`）。

---

## 3. FEA 有限元应力与力学测试引擎（`*.test.txt` + `*.stress.txt`）

### 3.1 `*.test.txt` 力学边界条件与载荷契约

以 Case 2 的 `firm_press.test.txt`（测试重按手机支架背板顶角）为例，载荷工况定义由以下核心字段组成：

```json
{
  "title": "Test tapping",
  "target": 2,                   // 目标安全系数 SF >= 2.0
  "maxDeflection": "3 mm",       // 最大允许挠度上限
  "body": "plate",               // 待测零件标识
  "partMaterial": "PLA",         // 材料体系
  "partUp": [0, 0.866, 0.5],     // 3D 打印层叠 Z 方向（用于各向异性层间剥离计算！）
  "down": [0, -0.966, -0.259],   // 工况重力方向矢量（支架呈 75° 使用姿态）
  "duration": 0,                 // 载荷持续时间（小时，>0 时启用塑料蠕变折减）
  "clamps": [
    {
      "name": "Hinge pins",
      "faces": ["hinge_right hole [-1,0,0] ... 0t7z-lpm3-313-@3vuh", "..."]
      // 可选 rests: true（无摩擦单向承托面，仅抗压不抗拉）
    }
  ],
  "forces": [
    {
      "name": "Firm press",
      "faces": ["plug_pocket flat [0,0,1] ..."],
      "spot": [0, "148 mm", "9 mm"],  // 局部点载荷中心（自动投影为半径 0.03*size 的球面加载区）
      "force": [0, 0, "-20 N"],
      "supports": false               // false = 外部主动施加载荷
    },
    {
      "name": "Strut",
      "faces": ["strut_hole hole [-1,0,0] ..."],
      "force": [0, "53.9 N", "44.6 N"],
      "supports": true                // true = 结构反力支撑（参与自重静平衡缩放校验）
    }
  ]
}
```

**拓扑面稳定性绑定**：`clamps` 与 `forces` 中的 `faces` 字符串包含特征名、面几何类型（`flat`/`hole`/`concave`/`convex`）、法向/轴向、局部包围盒及稳定拓扑哈希（如 `0t7z-lpm3-313-@3vuh`），并与 `madeFor` 签名一起用于判定设计变更后测试结果是否过期。

---

### 3.2 双 Rust/WASM 体积有限元求解架构（`solver.mjs` + `wasm.mjs`）

通过对 `wasm.mjs` 和 `solver.mjs` 的剖析，系统在前端浏览器内运行着一套**极其硬核的双引擎 Rust/WASM 体积有限元求解器**（分片加载自 `solver/piece-1..3.txt`，解压后编译为 4 个独立 WASM 模块）：

| WASM 模块 | 体积（编码切片） | 核心职责 |
| :--- | :--- | :--- |
| `fea-usual` | ~5.7 MB | 通用四面体体积网格划分 + 线性静力学求解 + 特征值线性屈曲分析（`buckles`）+ 几何非线性大变形校核（`bowed`）+ 脆性断裂校核（`cracking`）+ 无摩擦单向接触（`rests`） |
| `print` | ~1.8 MB | **FDM 3D 打印专用正交各向异性 / 壳体-填充复合求解器**：显式计入打印方向 `up`、壁厚圈数 `walls`（上限 30）、填充率 `infill`、层高 `layer`、顶底层数 `top`、喷嘴直径 `nozzle`（$\ge 0.4\text{ mm}$）以及蠕变时长 `hours` |
| `geometry` | ~2.1 MB | 几何预处理、表面网格与体积域边界映射 |
| `skins` | ~0.3 MB | 表面蒙皮抽取与拓扑面索引回写 |

**并行与内存保护机制：**
- 优先使用 `SharedArrayBuffer` 分配共享线性内存池（`initial = maximum = 16 * MB` 页，若设备内存不足则递归折半降级直至 `512 MB`）驱动多线程 WASM Worker 池；无 SAB 环境自动退化为单线程实例。

**核心工程力学求解流程（`solver.mjs` 的 `$a()` 与 `Wa()`）：**
1. **载荷与约束合法性前置校验（`no()`）**：拒绝无夹紧/无载荷、拒绝曲面设为无摩擦承托面（`rests`）、拒绝载荷与夹紧区重叠超过 25% 面积、自动识别孔内圆柱面施加余弦分布的**轴承接触载荷（`bearing: true`）**。
2. **FDM 打印件正交各向异性求解（`Yu()`）**：
   - 将 B-Rep 零件按 `partUp` 切片方向离散为体素/四面体单元，区分**外壁壳层**（高刚度，XY 面内强、Z 层间弱）与**内部稀疏填充**（按 `infill %` 折减等效弹性模量）。
   - 同时求解带自重（`gravity`）、卸载/空载最坏工况（防止支撑反力撤除时自重倾覆）以及最不利方向微偏工况。
3. **几何非线性与屈曲折减交叉校核（`Wa()` + Perry-Robertson / Ayrton-Perry 曲线）**：
   - 将打印件等效刚度与强度映射回 `fea-usual` 复核线性特征值屈曲因子 $\lambda_{\text{buckle}}$ 与大变形弓曲效应（`bowed`）。
   - 应用经典结构工程 **Ayrton-Perry 屈曲折减公式**（`Ta()`）计算真实失稳安全系数：
     $$\bar{\lambda} = \sqrt{\frac{\text{SF}_{\text{yield}}}{\text{SF}_{\text{buckle}}}}, \quad \Phi = \frac{1}{2}\left(1 + \alpha(\bar{\lambda} - \bar{\lambda}_0) + \bar{\lambda}^2\right), \quad \chi = \min\left(1, \frac{1}{\Phi + \sqrt{\max(0, \Phi^2 - \bar{\lambda}^2)}}\right)$$
     其中缺陷敏感系数 $\alpha = 0.49$，受压屈曲平台阈值 $\bar{\lambda}_0 \in \{0.2, 0.7\}$（依据高应力区域占比是否超过 50% 动态选取！），最终有效安全系数为 $\text{SF}_{\text{eff}} = \chi \cdot \text{SF}_{\text{yield}}$。
4. **材料双强度参数表（`Oe` in `editor.mjs`）**：
   - 金属使用三元组 `[E_MPa, poisson, yield_MPa]`（如 `6061-T6: [68900, 0.33, 276]`）。
   - 3D 打印塑料使用四元组 `[E_MPa, poisson, yield_Z_or_design, yield_XY]`（如 `PLA: [3500, 0.36, 33, 65]`，`PETG: [2100, 0.38, 19, 55]`），并针对层间薄弱面进一步施加安全折减（在 Case 2 的 `firm_press.stress.txt` 缓存键中可见有效参数 `E_MPa=3000, poisson=0.36, yield_MPa=10`）。

---

### 3.3 `*.stress.txt` 紧凑二进制结果格式与云图渲染

`firm_press.stress.txt` 采用 **`data:application/gzip;base64,...` 封装的“JSON 头 + 换行符 + 顺序二进制块”**容器格式：
- 头部 JSON 中所有大数据数组均以占位符 `{"$bytes": N}` 表示，解析器先读首行 JSON，再按遍历顺序从二进制尾部零拷贝切出 `Uint8Array` 视图。
- 实测 Case 2（`firm_press.stress.txt`，解压后 773 KB）包含：
  - `solid.skin`：未变形原始外表面（`xyz`: 25 KB, `tri`: 28 KB, `face`: 9 KB）及 48 个拓扑面的质心与面积。
  - `answer.skin`：细化后的求解表面网格（`xyz`: 152 KB，量化步长 `step = 0.003558 mm`；`tri`: 258 KB；`face`: 86 KB）。
  - `answer.stress`：逐顶点归一化应力利用率数组（50.7 KB，量化步长 `0.007525`，峰值 `peak = 15.05%`，对应安全系数 `100 / 15.05 ≈ 6.64`）。
  - `answer.move`：逐顶点 3D 变形位移矢量数组（152 KB，量化步长 `0.001418 mm`）。
  - `answer.peakAt`：最大应力坐标 `[23, 53.5, 9]`（精准落在支架背板窗框圆角应力集中处）。
  - `answer.figures`：`[{"name": "Safety factor", "value": 6.6442}]` 及可信度诊断指标（`ownShare`, `sureShare`, `turnedShare`）。

**云图、变形动画与边界条件可视化（`app.js`）：**
1. **1D LUT 色带映射**：将 256 级感知均匀色带（蓝→青→绿→黄→橙→红）写入 `256×1` RGBA `DataTexture`；将每个顶点的应力利用率映射为纹理坐标 $u \in [0, 1]$，同时绑定到 `MeshStandardMaterial` 的 `map` 和 `emissiveMap`（`color: #c4c4c4`, `emissive: #b8b8b8`, `roughness: 0.9`），保证阴影背光面的应力热区依然清晰可读。
2. **可缩放变形动画（Exaggerated / Animated Deflection）**：在顶点着色器中引入 `attribute vec3 move` 与统一变量 `uniform float swayed`，实时计算变形顶点 `position + swayScale * swayed * move`，支持用户开启“夸大变形”或往复加载动画（同时在进入 `Measure` 工具时强制切回未变形网格，防止测出失真尺寸）。
3. **夹具与外力叠加着色器（`Kvr` / `jvr`）**：
   - 固定夹具面采用专属斜线阴影着色器：平面使用世界空间 `dot(unbentPos, vec3(1.0, -0.9, -1.1))` 随面贴合条纹，曲面使用屏幕空间 `gl_FragCoord.x - gl_FragCoord.y`，并通过双通道（可见 `0.95` + 遮挡 `GreaterDepth` `0.30`）透显孔内夹紧区域。
   - 外力以 2D/3D 投影箭头阵列标注在加载面质心或 `spot` 处，极值点 `peakAt` 悬挂安全系数与 Pass/Fail/Estimate 徽章。

---

## 4. `Build it` 制造与装配工作室（`build_it.tab.txt`）

### 4.1 `build_it.tab.txt` 装配剧本协议

`build_it.tab.txt` 将设计模型转化为“采购清单 + 分盘打印 + 逐步 3D 动画装配指南”：
- **`buy[]`（动态公式 BOM）**：支持嵌入式模板表达式自动汇总质量与公差尺寸，例如：
  - Case 1：`"{mane.grams + tuft.grams as mass}"`（按颜色手动汇总零件质量）；
  - Case 2：`{"name": "{material} filament, terracotta", "parts": ["base.part", "strut.part"], "note": "About {parts.mass as mass}, for: {parts}"}`（自动解析零件集并按用户单位制格式化为 `g` / `oz`）。
- **`making[]`（加工工艺步骤）**：关联打印零件清单与 `"by": "print"` 等加工工序。
- **`steps[]`（装配步骤）**：
  - `moves[]`：`{"on": "pants", "up": "-z"}` 表示翻转底座使 `-z` 朝上；`{"add": "foot_r", "on": "pants", "from": "-z", "glue": true}` 表示沿 `-z` 方向平移插入并播放涂胶动画；`{"by": "press", "with": "hand"}` 触发手压销钉动画。
  - `do`：`{"tool": "rubber_foot", "at": [[...], ...]}` 在指定坐标点依次执行工具/贴件动作。
  - `wires[]`：定义柔性线缆穿线动画（`from` → `via` 控制点 → `to` 终点）。
  - `ownTools`：允许在项目内联定义自定义工具或耗材 3D 几何（如 Case 2 用旋转体 `round` 轮廓生成直径 10 mm、厚 2 mm 的橡胶防滑脚垫）。
  - `flexible`：标记在装配插入过程中需要动态发生弹性形变的零件（如 `strut` 支腿）。

---

### 4.2 双轨 2D 排料算法（Print Bed Packing & Sheet Nesting）

参考系统针对 **3D 打印热床** 与 **2D 激光/纸样切割** 分别实现了两套高效算法：

#### A. 3D 打印床分色排盘算法（`dhe` / `yD` / `vD` in `app.js`）
1. **自动放平定向（Print-Bed Orientation）**：
   - 优先使用零件声明的 `laidByHand` 或 `print_bed` 朝向；否则通过 `mZ` 寻找最大支撑底面法向旋转至 `-Z`。
   - 对每个零件尝试 `2` 个（0°/90°）或 `24` 个（每隔 7.5°）绕 Z 轴旋转角，择优选取**包围盒 Y 高度最小**且能装入当前打印机热床尺寸 `bedMm`（预设包含 Bambu A1/P1/X1、Creality Ender-3/K1 及自定义尺寸）的摆放姿态。
   - 若零件标为 print-in-place（`isJoined`），先作为一个整体刚性组 `knr` 旋转并整体排盘。
2. **分色分盘与 Shelf-Row 排布（`dhe`）**：
   - 当开启 `platesByColor` 时，按零件颜色/耗材分组，每组独立分配打印盘；
   - 组内按零件包围盒高度 $h_i$ 降序排列，采用**首次适应货架装箱算法（First-Fit Decreasing Height / Shelf Packing）**，零件间保留固定 `6 mm` 安全间距（`kZ = 6`），超宽/超长则自动新开一行或新开一张打印盘；
   - 所有零件装完后将整体包围盒居中平移到热床中心 $(0, 0)$；若单个零件超出打印机最大尺寸，则渲染为警示红（`#e0625a`）并记录在 `leftOffBed`。
3. **自动悬垂支撑检测与预览（`print-worker.mjs`）**：
   - 独立 Web Worker 将放平后的网格按 `0.2 mm` 层高与自适应 XY 网格光栅化为 Z 向实心区间列；
   - 逐层向上追踪每个悬垂格元到下方已支撑区域的最短 8 邻域曼哈顿/欧氏距离 `out`；
   - 应用 FDM 工艺阈值：`slope = 60°`、`ledge = 2 mm`（允许无支撑挑出）、`bridge = 50 mm`（24 方向跨桥检测：若沿某直线两端均落在已有支撑上且跨度 $\le 50\text{ mm}$ 则判定为可桥接，无需支撑！）；
   - 输出需要支撑的区域说明（`"starts in mid-air"` / `"slopes X deg"` / `"spans about X mm"`）以及按 `2.4 mm` 网格抽样的支撑柱线段列表，在热床视图中渲染为半透明琥珀色支柱（`#ffb224`）。

#### B. 2D 模板/板材精确轮廓扫描线位图排料（`kL` / `PL` / `CL` in `later.js`）
- 针对纸样 PDF 与激光切割板材，采用基于 **Scanline Run-Length Jump Table** 的真形状（True-Shape）紧密排料：
  1. 将旋转后的多边形外轮廓按 kerf/间距外扩，光栅化为逐行水平区间 `{row, from, to}`；
  2. 在板材网格上维护 `taken: Uint8Array` 占位图与 `ends: Int16Array`（记录每个被占像素连续段的最右端索引）；
  3. 搜索可行位置 `(x, y)` 时，一旦某行区间 `[x+from, x+to]` 碰撞到已占像素，直接查 `ends` 表将 `x` 跳越到该障碍段的右侧 `ends[idx] - from + 1`，相比朴素像素扫描提速一个数量级；
  4. 对于大于单页尺寸的超大部件，自动将其切片拼接（`isTaped: true`）并生成跨页拼贴虚线标记。

---

### 4.3 分色耗材克重精确 BOM 计算（Shell + Infill 体积积分）

系统并未采用粗略的 `实心体积 × 密度` 估算耗材，而是通过 **`lIn` / `Dnr` / `ZFe`（`app.js`）** 实现了考虑切片参数的精确克重计算：
1. 将网格旋转至打印朝向，按喷嘴宽 $w_n = 0.4\text{ mm}$、外壁圈数 $N_{\text{wall}}$ 与顶底实心层厚计算壁厚偏移 $t_{\text{wall}} = 0.4 \times (N_{\text{wall}} + [I > 0 ? 0.5 : 0])$。
2. 沿垂直切片扫描线对网格求交，分别统计总内部线段长度 $L_{\text{total}}$ 与距离表面超过 $t_{\text{wall}}$ 的核心填充区段长度 $L_{\text{core}}$，得出空腔占比 $s = L_{\text{core}} / L_{\text{total}}$。
3. 计算等效实心比例与耗材克重：
   $$\eta = 1 - s \cdot \left(1 - \frac{\text{infill}}{100}\right), \quad m_{\text{part}} = V_{\text{solid}} \cdot \rho_{\text{material}} \cdot \eta$$
4. 按 `buy[]` 中声明的颜色/耗材分组聚合所有关联零件的 `grams`，实时回填到采购清单。

---

### 4.4 切割垫舞台、3D 打印机与动画工具道具

- **切割垫 / 工作台舞台（`bench`）**：复用 `F0e` 三尺度软阴影与圆角点阵垫板（Classic 风格为浅灰绿工程垫板，Realistic 风格切换为写实桌面），尺寸随当前装配体与已摆放子件的联合包围盒动态平滑扩展。
- **加工工位动画（`k9` Shop）**：
  - 3D 打印工位在 `making` 阶段展示打印热床与逐层生长效果（通过动态向上推进 `Z` 剖切面与扫描光层实现），打印完成后以抛物线弧度（`deliveriesOf`）将成品运送到装配垫板上。
- **自动涂胶瓶与胶滴动画（`w7` Gluing）**：
  - 在需要 `glue: true` 的装配步骤中，后台分帧采样两配合件的接触交面（最多 2500 采样点），提取接触带中心路径 `path`；
  - 用 24 方向射线簇（`j3e`）寻找无遮挡的胶瓶倾斜入位方向 `way`；
  - 动画播放时，3D 胶瓶沿 `path` 匀速滑行，同步在接触面上按时间顺序渐显最多 70 个 `InstancedMesh` 球形胶滴（`drops`），在零件压合到位时平滑收缩消失。
- **销钉/手压/弹性变形动画（`h7` Fastening & `M7` StandIns）**：
  - 支持标准工具库（螺丝刀、扳手、钳子、锉刀等）与 `ownTools` 自定义道具（如压入 4 颗 `rubber_foot`），带按压节拍（`beat`）和对应操作音效；
  - 对 `flexible` 零件（如 `strut`），在插入经过卡槽窄口的时间段内，实时对局部顶点数组施加平滑弯曲位移场（`Olt`），真实呈现塑料卡扣“受压内收 → 弹开卡紧”的物理视觉。

---

### 4.5 逐步骤相机自动构图与分段式时间轴播放器

- **7 自由度弹簧阻尼镜头控制器（`aim()` in `later.js`）**：
  - 维护镜头状态向量 `[tx, ty, tz, log(span), yaw, tilt, lean]`。
  - 每个步骤根据当前所处子阶段（工位加工、涂胶、插装、穿线、展示成品）动态选取焦点包围盒 `focus`（融合当前移动零件、目标接收件与工具活动包络），外扩 `5 * unit` 边距并投影到当前视图坐标系计算最优 `span`。
  - **用户干预礼让与自动追焦**：用户手动拖动视角时锁定 `cameraHeldAt`；若播放推进导致当前操作焦点飘出视口安全区（`followIfLost` 检测），才温和地重新拉回取景。
- **分段式时间轴（Segmented Timeline）**：
  - 每个装配步骤划分为 `[from, waitsFrom, to]` 三段（起手入场 → 核心动作 → 停顿展示）；
  - 支持单步播放（`play(step, step)` 播完自动停在步骤末）、连续全流程播放、任意时间点拖拽跳转（`scrub` 时通过 `glide` 对所有零件位姿做 0.35s 顺滑插值防瞬移）以及同步声轨触发。

---

### 4.6 装配干涉与运动扫掠碰撞检查（`overlap-worker.mjs`）

`overlap-worker.mjs` 独立于渲染与物理引擎，专门负责高精度 **B-Rep/网格静态干涉 + 关节全行程扫掠碰撞检测**：
1. **防退化偏斜双向深度剥离体素化（Skewed Dual-Depth-Peeling Ray Grid）**：
   - 对两个 AABB 相交的实体取交集包围盒 $B_{\cap}$，选其最短轴作为射线投射轴 $i$，其余两轴建立 `120 × 120`（外扩 5 格边距）的采样栅格，并对栅格施加微小偏斜旋转 $j = 5 / 59.5$，彻底规避轴对齐平面与射线擦边导致的奇偶校验错误。
   - 分别将两实体的三角面片光栅化到该栅格，对每个射线格子的交点按 $z$ 排序并做偶奇配对（实心区间），计算两实体实心区间的重叠线段 $[z_{\text{from}}, z_{\text{to}}]$。
2. **精确穿透深度验证（True Interior Depth）**：
   - 沿重叠线段中点抽样，结合加速包围盒剪枝计算到两实体表面的精确最小点-三角形距离（`at()`），通过上界淘汰迭代收敛（`yt()`）输出真实最大穿透深度 `depth`（mm）与最深穿模点 `at`（过滤小于容差 `0.1 mm` 或相对尺寸 `0.05%` 的正常贴合接触）。
3. **关节运动扫掠检测**：
   - 自动遍历装配体中所有非从动运动关节，在其限位范围 `[from, to]` 内均匀采样 `13` 帧位姿（调用 CAD 内核 `stand` 求解运动学），缓存不变零件的相对变换哈希，仅对产生相对运动的零件对增量复检干涉，并汇总最大干涉深度与发生冲突的关节角度区间。

---

## 5. `open3dbuilds` 净室实现总蓝图

为确保 `open3dbuilds` 拥有清晰、可维护、零第三方版权风险的现代 TypeScript 架构，推荐以下模块边界、开源技术栈选型与核心数据结构设计。

### 5.1 推荐开源技术栈选型

| 子系统 | 推荐开源方案（Permissive License） | 职责定位 |
| :--- | :--- | :--- |
| **WebGL2 渲染引擎** | `three` (MIT) + 自定义 GLSL 材质扩展 | 主视口、InstancedMesh 批处理、后处理 FBO、Stencil 剖切封口 |
| **物理引擎** | `mujoco-js` / 自编译 MuJoCo 3.x/4.x WASM (Apache 2.0) | 刚体/铰链/肌腱/接触仿真，兼容标准 MJCF XML |
| **凸分解（凹形碰撞）** | `coacd` WASM (MIT) 或 `vhacd-wasm` (BSD) | 处理 `hollow` 零件的凹腔精确碰撞体生成 |
| **FEA 有限元求解器** | 自研 Rust → WASM：`nalgebra` + `faer` / `sprs`（稀疏共轭梯度/Cholesky）+ `tetgen`/`wildmeshing` 或自研八叉树/四面体网格划分 | 线弹性静力学、FDM 正交各向异性材料矩阵、特征值屈曲分析 |
| **网格优化与导出** | `meshoptimizer` WASM (MIT) + `fflate` (MIT) | 导入 STL/3MF/OBJ 简化、Gzip 流式压缩存储 |
| **声学合成** | 原生 Web Audio `AudioWorkletProcessor`（纯 TypeScript DSP） | 模态敲击、粗糙度摩擦刮擦、卡扣点击声实时合成 |

---

### 5.2 Web Worker 并发边界设计

```mermaid
flowchart TB
    Main["主线程 (React + Three.js WebGL2 + AudioContext)"]

    W_CAD["Worker 1: cad-kernel.worker.ts\nB-Rep 建模 / 参数求值 / 边面提取 / 导出"]
    W_SIM["Worker 2: physics-mujoco.worker.ts\nMJCF 编译 / MuJoCo WASM 步进 / 拖拽约束 / 断言评估"]
    W_FEA["Worker 3: fea-solver.worker.ts (+ SAB 子线程池)\n四面体划分 / 各向异性刚度组装 / 稀疏求解 / 屈曲折减"]
    W_OVER["Worker 4: geometry-checks.worker.ts\n静态&扫掠干涉检查 / 悬垂支撑扫描 / 壳体-填充体积积分"]
    W_AUDIO["AudioWorklet: contact-synth.worklet.ts\n48kHz 实时模态碰撞与滑动摩擦合成"]

    Main <-->|"Transferable Float32/Uint32"| W_CAD
    Main <-->|"状态帧包 + 指针目标点"| W_SIM
    W_SIM -.->|"接触事件流 (经主线程转发或直连 MessageChannel)"| W_AUDIO
    Main <-->|"TestSpec / 压缩 StressResult"| W_FEA
    Main <-->|"Mesh + Joint 采样 / 打印朝向"| W_OVER
```

**关键通信规范：**
- **零拷贝 Transferable**：所有几何缓冲区（`positions`, `normals`, `indices`, `stress`, `move`）与物理帧状态包一律以 `ArrayBuffer` 转移，禁止大数组 JSON 序列化。
- **Worker-to-Worker 直连声学通道**：在初始化物理沙盒时创建 `MessageChannel`，将 `port1` 交给 `physics-mujoco.worker.ts`，`port2` 交给 `AudioWorkletNode`，碰撞声事件完全绕过主线程 React 渲染循环，将音频延迟压到 `< 10 ms`。

---

### 5.3 核心 TypeScript 数据结构蓝图

```typescript
// 1. 渲染与剖切核心配置
export type CadControlScheme = "Default" | "Onshape" | "SolidWorks" | "NX" | "CATIA";

export interface SectionCutState {
  axis: 0 | 1 | 2;           // X / Y / Z
  normalizedPos: number;     // [0, 1] 沿包围盒跨度
  keepSign: 1 | -1;          // 保留正半空间或负半空间
}

export interface ViewportRenderState {
  style: "classic" | "realistic";
  showEdges: boolean;
  xrayGhost: boolean;
  gridPitchMm: "auto" | number | null;
  explodeFactor: number;     // [0, 1]
  section: SectionCutState | null;
  controlScheme: CadControlScheme;
}

// 2. MuJoCo 物理剧本与实时拖拽约束契约
export interface PhysicsSceneSpec {
  place: "desk" | "workbench" | "floor";
  design?: {
    hollow?: string[];
    bends?: Array<{ part: string; from: [number, number, number]; to: [number, number, number] }>;
  };
  props: Record<string, PropSpec | null>;
  ropes?: Array<{ path: Array<AnchorPoint>; diameterMm: number; stiffnessNPerMm?: number }>;
  scenes: Array<{
    title: string;
    durationSec: number;
    expect: string[];
    sliders?: SliderBinding[];
    steps: PhysicsStepAction[];
  }>;
}

export interface DragConstraintCommand {
  active: boolean;
  bodyIndex: number;
  localGrabPointMm: [number, number, number];
  worldTargetMm: [number, number, number];
  maxForceN: number;
}

// 3. FEA 力学测试输入与压缩输出契约
export interface FeaTestSpec {
  bodyId: string;
  material: string;
  targetSafetyFactor: number;
  maxDeflectionMm?: number;
  printConfig?: {
    upVector: [number, number, number];
    walls: number;
    infillPercent: number;
    layerHeightMm: number;
    nozzleMm: number;
    creepHours: number;
  };
  gravityVecMmS2?: [number, number, number];
  clamps: Array<{ name: string; faceRefs: string[]; frictionlessRest?: boolean }>;
  forces: Array<{
    name: string;
    faceRefs: string[];
    forceN: [number, number, number];
    torqueNmm?: [number, number, number];
    spotMm?: [number, number, number];
    isSupportReaction?: boolean;
  }>;
}

export interface FeaResultPayload {
  skinPositions: Float32Array;
  skinIndices: Uint32Array;
  skinFaceIds: Uint32Array;
  stressUtilizationPct: Float32Array; // 0..100+ (% of allowable yield)
  displacementMm: Float32Array;       // xyz per vertex
  safetyFactor: number;
  bucklingFactor?: number;
  maxDeflectionMm: number;
  peakStressPointMm: [number, number, number];
  verdict: "Pass" | "Fail" | "Estimate";
}

// 4. Build it 制造排盘与装配时间轴契约
export interface PrintBedPlate {
  plateIndex: number;
  colorGroup: string;
  bedSizeMm: [number, number, number];
  placements: Array<{
    partId: string;
    matrix: Float32Array;       // 4x4 列主序
    fitsOnBed: boolean;
    supportPillars?: Float32Array; // 支撑柱线段端点 [x0,y0,z0,x1,y1,z1...]
  }>;
  estimatedGrams: number;
}

export interface AssemblyStepTimeline {
  stepIndex: number;
  title: string;
  note: string;
  fromSec: number;
  holdSec: number;
  toSec: number;
  moves: Array<{
    targetPartId: string;
    basePartId: string;
    reorientUp?: [number, number, number];
    approachDir?: [number, number, number];
    applyGlue?: boolean;
    toolId?: string;
  }>;
  focusBoxMm: [number, number, number, number, number, number];
}
```

---

### 5.4 分阶段实施路线与验证基准

| 阶段 | 交付模块 | 核心验收指标（DoD） |
| :--- | :--- | :--- |
| **P1：WebGL2 CAD 视口** | 主视口 + InstancedMesh 边线 + 5 套 CAD 操控 + `Auto` 地板网格 + 3-Pass 模板斜线剖切 + X-Ray + Explode + 缩略图 2D 拷贝调度 | 200k 三角面稳定 60 fps；MSAA 开启下剖切封口零漏缝、相邻实体自动 ±45° 交替斜线；镜像实例法线无反黑；仅占用 1 个 WebGL Context |
| **P2：精确测量与手绘编辑** | 语义吸附（圆心/剖面边/角点/棱线）+ 2D SVG 标注 + 平面草图投影 + `geometry-checks` 干涉/悬垂 Worker | 孔中心距与壁厚测量误差 `< 0.01 mm`；扫掠干涉能准确检出铰链限位冲突；悬垂支撑识别准确区分 50mm 跨桥与真悬空 |
| **P3：MuJoCo 物理沙盒** | MJCF 编译器 + 真实 FDM 质量/惯量 + 凹腔凸分解 + Equality Weld 鼠标拖拽 + `carry`/`throw`/`drive`/`push` 剧本 + `AudioWorklet` 接触声 | `toy_car` 撞击初速度误差 `< 1%`；手机支架 3 档角度卡位点击与重按屏幕不倾覆；拖拽手感阻尼自然、接触声延迟 `< 10 ms` |
| **P4：FEA 应力求解引擎** | Rust/WASM 体积划分与稀疏求解 + FDM 正交各向异性材料本构 + Ayrton-Perry 屈曲折减 + LUT 云图与变形动画 + Gzip 二进制结果缓存 | 典型支架零件求解 `< 10 s`；输出安全系数、最大挠度与热点坐标，与参考线性/屈曲解析基准误差 `< 5%` |
| **P5：`Build it` 工作室** | 分色 Shelf 打印床排盘 + 扫描线 2D 真形排料 + 壳体/填充克重 BOM + 切割垫软阴影舞台 + 涂胶/销钉/穿线动画 + 7-DOF 自动追焦与分段播放器 | 完整驱动小狮子（16 件 4 色涂胶）与手机支架（6 件 2 色压销+穿线+贴脚垫）两大标杆装配剧本无缝播放 |
