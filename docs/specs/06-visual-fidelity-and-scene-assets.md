# `open3dbuilds` 深度技术架构规范（06）：3D 视觉保真度、光照阴影管线与场景资产逆向重建指南

> **文档性质**：Clean-Room（净室）视觉渲染与场景资产架构分析及 Next.js + Three.js / R3F 1:1 复刻蓝图  
> **适用模块**：`open3dbuilds` Realistic 渲染引擎、`Try it` 桌面物理世界舞台、`Build it` 制造与装配工作室、CC0 资产与程序化道具管线  
> **核心问题**：解答为什么原型版的 `Try it` 桌面与 `Build it` 打印机/切割垫/涂胶动画在质感上远逊于参考系统，揭示参考系统的资产真相、双轨光照阴影数学模型与动画编排细节，并给出 **100% Clean-Room、零版权风险、支持渐进式替换自定义 GLB 资产** 的 Next.js + Three.js/R3F 工程重建方案。

---

## 目录

1. [资产真相（Asset Truth）：预烘焙资产库 vs 程序化几何的混合真相](#1-资产真相asset-truth预烘焙资产库-vs-程序化几何的混合真相)
2. [为什么参考系统具有照片级与触感级质感（双轨渲染管线深度解剖）](#2-为什么参考系统具有照片级与触感级质感双轨渲染管线深度解剖)
3. [`Build it` 视觉编排全解：FDM 3D 打印机、木框切割垫、自动涂胶与 7-DOF 弹簧镜头](#3-build-it-视觉编排全解fdm-3d-打印机木框切割垫自动涂胶与-7-dof-弹簧镜头)
4. [`open3dbuilds` 1:1 Clean-Room 重建工具包（Next.js + Three.js / R3F）](#4-open3dbuilds-11-clean-room-重建工具包nextjs--threejs--r3f)

---

## 1. 资产真相（Asset Truth）：预烘焙资产库 vs 程序化几何的混合真相

在深入代码之前，先破除一个最容易让人走弯路的误判：**参考系统既不是“100% 纯代码 Three.js 拼装”，也不是“外链一堆零散 `.glb` / `.hdr` 文件”**。  
基于对 `_files.json`、`library/THIRD_PARTY_NOTICES.txt`、`app.js`（5.09 MB）与 `later.js`（2.05 MB）的逐字节取证，其真实架构是**“场景分轨的混合资产管线”**：

- **`Try it` 物理世界（桌面、台灯、盆栽、陶瓷杯、书堆、玩具车、冬日雪景窗与阳光、地板墙面）**：**由打包在 `library/*.js` 中的 713 个预烘焙 3D 网格、CC0 真实 PBR 贴图与 CC0 天空/室内 IBL 驱动**（总计约 **30 MB**），再叠加实时 GLSL 气候/光影着色器。
- **`Build it` 装配工作室（木框绿色切割垫、动态缩放 FDM 3D 打印机、旋转料盘与供料管、涂胶瓶与 70 颗胶滴）**：**95% 以上由高精细度程序化工业 CAD 几何与自定义 GLSL 着色器实时生成**（虽然资产库中也存有静态 `printer_3d` 与 `cutting_mat` 供 `Try it` 物理世界使用，但 `Build it` 为了适配任意大小的零件并实现可动部件动画，完全使用程序化参数化模型）。

### 1.1 `_files.json` 与 `app.js` 字节索引表实证

`_files.json` 显示，整个发布包内**不存在任何 `.glb` / `.gltf` / `.hdr` / `.exr` 文件**；所有外部美术资源均被离线编译器打包进 `engine-bundle/` 下的 **15 个 JS 切片包**，并在 `app.js` 的 `uQo` 函数中维护一张精确到字节偏移的静态索引表（`assetName: ["pack.js", byteOffset, byteLength]`），共 **713 条记录**：

| 资产包文件（`engine-bundle/`） | 体积 | 条目数 | 资产类型（`kind`） | 代表性条目与来源 |
| :--- | ---: | ---: | :--- | :--- |
| `rooms.js` | 3.89 MB | 144 | `model` / 室内 `sky` | `desk`, `mug`, `book`, `book_stack`, `desk_lamp`, `desk_plant`, `toy_car`, `phone`, `notebook`, `pencil`, `window`, `daylight`, `sunny`, `studio`, `shop_lights`, `evening` |
| `winter.js` | 2.34 MB | ~45 | `model` / `sun` | `winter_desk`, `winter_desk_window`, `winter_desk_window_trim`, `winter_mug`, `winter_desk_plant`, `winter_sun`（冬日窗格光影与节日装饰替换层） |
| `wood-tile-and-cloth.js` | 3.96 MB | ~25 | `surface`（PBR 贴图） | `oak`, `walnut`, `butcher_block`, `plywood`, `floorboards`, `cutting_mat`, `carpet`, `linen`, `leather`（来自 **ambientCG CC0 1.0**） |
| `concrete-and-metal.js` | 2.05 MB | 19 | `surface`（PBR 贴图） | `plaster`, `concrete`, `painted_brick`, `steel`, `epoxy_floor`, `wallpaper`（ambientCG CC0 1.0） |
| `ground.js` / `stone-and-grass.js` | 6.48 MB | 30 | `surface`（PBR 贴图） | `snow`, `sand`, `gravel`, `lawn`, `marble`, `granite`, `paving`（ambientCG CC0 1.0） |
| `skies.js` | 2.82 MB | 19 | `sky`（天空+IBL） | `clear`, `fair`, `golden`, `overcast`, `winter`, `sunset`, `night`（来自 **Poly Haven CC0 1.0** 15 个天空球） |
| `works.js` | 2.11 MB | ~65 | `model` | `printer_3d`（36.9 KB 静态摆件版）, `workbench`, `cnc_machine`, `screwdriver`, `pliers`, `tape_measure` |
| `nature.js` / `more-models.js` / `new-year.js` | 3.30 MB | 63 | `model` | 树木、岩石、`aa_battery`, `sticky_note`, 新年港湾装饰 |
| `creatures.js` | 1.83 MB | 22 | `creature`（骨骼蒙皮） | `man`, `woman`, `boy`, `girl`, `motion_m`, `motion_f`（改编自 MIT 协议 **Microsoft Rocketbox Avatar Library**） |
| `tools.js` | 209 KB | 243 | 程序化参数配方 | `tool-glue`, `tool-screwdriver`, `tool-wrench`, `tool-file`, `tool-calipers` 等（纯 JSON 几何原语 + `beat` 动画表达式） |
| `examples.js` | 1.33 MB | 3 | 示例工程 | `examples/dragon`, `examples/ocarina`, `examples/unicorn` |

> **版权溯源铁证（`library/THIRD_PARTY_NOTICES.txt`）**：文档明确声明图片/纹理改编自 **Poly Haven**（15 套 `puresky` 等 CC0 天空）与 **ambientCG**（80 套 `Wood046..Wood062`, `WoodFloor034`, `Plaster001`, `Concrete*`, `Metal*`, `Fabric*`, `Snow005` 等 CC0 1.0 材质），角色改编自 MIT 许可的 **Microsoft Rocketbox Avatar Library**。这意味着 `open3dbuilds` 完全可以**合法地直接从 Poly Haven 与 ambientCG 官方源下载同等级 CC0 1.0 纹理与 HDRI**，无需触碰参考系统的任何打包字节。

### 1.2 逐项资产真相清单：`Try it` 桌面 vs `Build it` 工作室

| 视觉元素 | 所属视图 | 真实生成方式 | 实测资产细节与体积（取证自 `app.js` / `later.js` / `library/*.js`） |
| :--- | :--- | :--- | :--- |
| **木质书桌 (`desk`)** | `Try it` | **预烘焙多材质网格 + CC0 橡木贴图** | `rooms.js` 19.4 KB，尺寸 `1400×700×750 mm`，3 个子网格：橡木桌面（`surface: "oak"`, 910 顶，引用 `wood-tile-and-cloth.js` 196 KB WebP albedo+bump）、哑光漆件（`rough: 0.42`, 151 顶）、金属件（`rough: 0.32, metal: 1`, 267 顶），**附带 1 张预烘焙地面接触阴影贴图**（`shadows[0]`, `axis: 2`）。 |
| **蓝色陶瓷杯 (`mug` / `winter_mug`)** | `Try it` | **预烘焙网格（+冬季热气 GLSL）** | `rooms.js` 30.4 KB（`117×85×95 mm`，`#5d8aa8`，双子网格共 2135 顶，高光釉面 `rough: 0.2`）。冬季主题自动替换为 `winter.js` 的 `winter_mug`（36.3 KB），附带 `steam: [0,0,86,38]` 触发 3 层上升热气 GLSL 着色器（`xCe`）与预烘焙桌面接触影。 |
| **堆叠精装书 (`book` / `book_stack`)** | `Try it` | **预烘焙网格 + 书页纹理 WebP** | `rooms.js` `book` 27.7 KB（`155×225×28 mm`），硬壳封面子网格（`rough: 0.62`, `tint: true` 支持 Case 1 实例改色 `#35506b`/`#b5533c`）+ 书页侧边子网格（`rough: 0.9`, 内嵌微缩 WebP 纸张条纹纹理）。 |
| **桌面盆栽 (`desk_plant`)** | `Try it` | **预烘焙网格 + Alpha 叶片贴图** | `rooms.js` 54.2 KB（`203×211×218 mm`，3202 顶），4 子网格：陶瓷盆（`rough: 0.4`）、泥土（`rough: 1.0`）、枝干（`rough: 0.5`）、叶片网格（`leaf: true, rough: 0.35`, 内嵌 16.3 KB WebP 叶片贴图，启用 Alpha-to-Coverage 与次表面透射光着色器）。 |
| **桌灯 (`desk_lamp`)** | `Try it` | **预烘焙网格 + 自发光子网格** | `rooms.js` 27.6 KB（`361×160×453 mm`，2536 顶），5 子网格：墨绿漆灯罩（`#4f7468`, `rough: 0.32`）、金属连接杆（`metal: 1, rough: 0.28`）、灯座配重、灯罩内壁柔光（`glow: 0.8`）、灯珠（`glow: 1.8`）+ 预烘焙接触影。 |
| **红木玩具车 (`toy_car`)** | `Try it` | **预烘焙网格 + 橡木染漆材质** | `rooms.js` 30.9 KB（`133×72×68 mm`，1842 顶），车身采用 `#d04434` 染色叠加 `oak` 木纹 PBR（`tint: true`），轮轴为 `rough: 0.55` 独立子网格；Case 1 中被等比缩放到 `[76, 42, 39]` mm。 |
| **冬日窗景与斜射阳光 (`window` + `winter_desk_window` + `winter_sun`)** | `Try it` | **预烘焙窗框 + 发光雪景贴图 + 程序化飘雪/灯串 + 窗格阳光遮罩** | 默认 `place: "desk"` 在 `y=560` 墙面放置 `window`（49.3 KB）。在冬季主题（`YIe` in `later.js`）下，系统自动执行 `swaps/trims`：① 将窗替换为 `winter_desk_window`（113.3 KB，玻璃面贴 111 KB 高亮 `glow: 1.2` 雪景 WebP，并叠加 4 层程序化动态飘雪 GLSL `gft`）；② 挂上 `winter_desk_window_trim`（55.6 KB，含 **22 个暖光闪烁灯串粒子精灵**）；③ 加载 `winter_sun`（27.2 KB，`up: 23°`, `blur: 0.085` + **窗格投影遮罩 WebP `mask.shade`**），将斜射的暖金冬日窗格光斑精准投射到桌面与模型上！ |
| **房间墙面与地板 (`LU` + `mj`)** | `Try it` | **程序化大面片 + CC0 PBR 贴图 + 解析墙角 AO** | `desk` 房间尺寸 `x:[-2000,1900], y:[-3000,560], high:2700`，地板铺 `floorboards` WebP PBR，墙面铺 `plaster`（`#d5ddd2`）并自动生成 95 mm 高踢脚线（`#e9e6df`），同时注入解析盒内墙角暗角 AO 着色器（`IN_ROOM`）。 |
| **木框绿色切割垫 (`N0e` / `F0e`)** | `Build it` | **100% 程序化几何 + 定制 GLSL 着色器** | 仅 1 个动态缩放的 `BoxGeometry(1,1,1)`！Realistic 模式由 `J0r` 片段着色器在 GPU 实时绘制拼板木框（单条随机色差+3D 年轮）+ 圆角墨绿自愈垫面 + 凹边倒角阴影 + `5×/25×` `fwidth` 抗锯齿网格 + 表面微磨损；Classic 模式则用 2-Pass Vogel-Disk 软阴影 FBO 合成浅灰蓝点阵垫板。 |
| **FDM 3D 打印机 (`Y5` + `rbe`/`Oue`/`Aue`/`vue`)** | `Build it` | **100% 程序化参数化工业机械装配** | 按待打印零件尺寸 `o` 动态生成：2020 V-Slot 阳极氧化铝型材 CoreXY 框架（前立柱自动淡出防挡镜头）、带前握柄与 4 颗红色调平旋钮的金色/深灰自适应 PEI 纹理热床（带同色首层擦拭线）、黄铜喷嘴+5片红色散热鳍片+9叶旋转风扇、6辐条旋转料盘+逐帧重算的三次贝塞尔供料管。 |
| **涂胶瓶与 70 颗胶滴 (`w7` + `Rde`)** | `Build it` | **100% 程序化旋转体 + `InstancedMesh`** | 默认胶瓶由 4 段 `LatheGeometry` 旋转体拼出（橙色尖嘴 `#e8772e`、奶白瓶身 `#fbfaf6`、蓝色腰标 `#4f7fc4`）；若指定特定工具则从 `tools.js` 的参数配方实例化；胶滴为 70 实例 `SphereGeometry(1,12,8)`（`roughness: 0.25, emissive: #555555`）。 |

### 1.3 参考系统超紧凑二进制网格与纹理压缩原理（工程借鉴价值）

参考系统之所以能把 144 个室内 3D 模型压缩到仅 **3.89 MB**（平均每个精细多材质模型仅 **27 KB**），靠的是 `uP`（`later.js`）的一套极致编码格式：
1. **分通道均匀量化（`ranges`）**：对 `position(3) + normal(3) + color(3) + uv(2)` 共 11 个标量通道各自记录 `[min, step]`，将浮点量化为 16-bit 整数。
2. **一阶差分 + ZigZag 编码 + 高低字节平面分离（Planar Byte-Split）**：存储相邻顶点的差分 `delta`，并用 ZigZag `(i >> 1) ^ -(i & 1)` 映射到无符号整数，再把所有 16-bit 值的**低字节拼成前半段、高字节拼成后半段**（使高字节几乎全为 `0x00`），最后经 Gzip 压缩——压缩率比原始二进制 glTF 高 5–8 倍，且浏览器原生 `DecompressionStream("gzip")` 零依赖毫秒级解压！
3. **纹理 WebP 复用通道**：表面材质 `bump` 贴图的 **RG 存切线空间法线 XY，B 通道存微表面粗糙度调制因子**（着色器中用 `roughnessFactor *= 0.5 + 0.5 * mapN.z`，法线 Z 通过 `sqrt(max(0.05, 1.0 - dot(mapN.xy, mapN.xy)))` 重建），单张 WebP 同时携带法线与粗糙度贴图，显存减半！

> **对 `open3dbuilds` 的 Clean-Room 启示**：在开源项目中，我们无需自造私有二进制格式——标准 **glTF 2.0 (`.glb`) + Meshopt / Draco 几何压缩 + KTX2/WebP 纹理** 就能达到几乎相同的体积与加载速度，且天然兼容 Blender、Poly Haven、Kenney 与所有社区贡献者资产。

---

## 2. 为什么参考系统具有照片级与触感级质感（双轨渲染管线深度解剖）

轻量化原型之所以看起来“塑料感强、发灰、像早年网页 3D”，根本原因在于缺少 **正确的微表面环境反射、多尺度接触遮蔽（Contact AO）、防闪烁粗糙度校正、真实色调映射与场景微瑕疵**。参考系统为此专门打造了**两套各自独立、高度特化的 PBR 渲染管线**：

```mermaid
flowchart TB
    subgraph PipeA["管线 A：Design & Build it — Realistic 工作室引擎 (app.js)"]
        IBL_A["JEt 软箱 IBL 预过滤<br/>512×256 HalfFloat 6-Mip<br/>5 软箱灯 + 3 负补光黑旗板"]
        SH_A["aMt 5 视角 3 级 Chebyshev 方差阴影<br/>1 Key + 4 Sky 半球图集 (2o×o)<br/>Fine / Middle / Coarse 三尺度软影 + AO"]
        MAT_A["sMt + JUn 定制微表面着色<br/>Toksvig 法线导数高光 AA + Karis 解析 BRDF<br/>彩色多反弹 AO + 0.2mm FDM 层纹 + 3D 噪点"]
        TM_A["lookToned 自定义 S 型曲线<br/>暗部轻压 + 高光双曲肩部退饱和"]
        IBL_A --> MAT_A
        SH_A --> MAT_A
        MAT_A --> TM_A
    end

    subgraph PipeB["管线 B：Try it — 真实物理世界引擎 (later.js)"]
        IBL_B["zU 对数 HDR 天空/室内 IBL<br/>(385^tex - 1)/16 → PMREM<br/>按地板平均色动态调和地面反弹光"]
        SH_B["双级联太阳影 + 16-Tap 天光水平面 AO<br/>2048px 近级联 + 1024px 远级联 (8-tap Vogel)<br/>1024px 顶光深度图驱动 16-tap skyShareOf()"]
        MASK_B["sunMask 窗格阳光遮罩 + 预烘焙道具接触影<br/>IN_ROOM 解析墙角暗角 + 冬季冷暖双色温调色"]
        TM_B["CustomToneMapping (保色相电影曲线)<br/>指数大气雾 + 叶片 A2C/SSS + 蒸汽/飘雪"]
        IBL_B --> MASK_B
        SH_B --> MASK_B
        MASK_B --> TM_B
    end
```

### 2.1 管线 A 核心秘密：Design & `Build it` 工作室照片级渲染（`app.js`）

#### (1) GPU 实时预过滤虚拟摄影棚软箱 IBL（`JEt` / `lookRoom`）
与普通 Three.js 项目随便套一个 `RoomEnvironment` 不同，参考系统在初始化时用纯片元着色器（`vdr`）离线渲染了一张 **`512×256` `HalfFloatType` 6 级 Mipmap 经纬度环境贴图**，忠实还原了工业产品棚拍的**“软箱 + 黑旗板（Negative Fill）”**布光法：
- **冷暖天地底色**：地面为暖米白 `vec3(1.0, 0.965, 0.91)`（模拟桌面/棚底漫反射），天顶为清冷白 `vec3(0.98, 0.99, 1.0)`，在地平线 `smoothstep(-0.06, 0.04, d.y)` 处平滑过渡。
- **3 块暗色负补光黑旗板（关键质感来源！）**：在三个侧面方向将环境亮度分别压暗 **86%、80%、80%**（`light *= 1.0 - 0.86 * panel(...)`）。没有黑旗板，高光塑料与金属表面会呈现一片惨白；有了黑旗板，曲面倒角上立刻出现**锐利的明暗交替反光带**，瞬间建立立体感与材质厚重感。
- **5 块色温分离的高动态柔光箱**：
  - 暖主软箱：`vec3(1.0, 0.98, 0.95) * 6.2`，方向 `(-0.62, 0.55, 0.56)`；
  - 冷轮廓灯带：`vec3(0.94, 0.97, 1.0) * 4.6`，方向 `(1.0, 0.2, 0.42)`；
  - 侧后勾边灯：`2.4`、顶置长条灯：`1.4`、背光柔补：`1.1`。
- **GGX 重要性采样逐级预过滤**：6 级 Mipmap 分别使用 `[1, 32, 192, 384, 384, 256]` 条黄金螺旋射线（`turn = 2π * fract(0.618034 * k)`），对应粗糙度 `rough = 1 - sqrt(1 - mip / 5)`，运行时仅需 1 次 `textureLod(lookRoom, uv, 5.0 * rough * (2.0 - rough))` 即可完成全粗糙度物理镜面反射查询！

#### (2) 5 视角 3 级 Chebyshev 方差软阴影 + 地板抖动 AO（`aMt`）
普通 `PCFShadowMap` 在微距 CAD 零件的细缝、螺孔和底面接触处容易出现锯齿、悬浮感或阴影暗斑。参考系统用自研的 **5 视角 3 尺度深度矩（Multi-Scale VSM）** 彻底解决：
1. **单张 `2o × o` 深度图集（`nVn`）**：左半幅（`50%×100%`）渲染主光源方向 `oVn = normalize(0.55, -0.45, 1.0)`（绕 Z 旋至 Home 方位角）；右半幅 4 个象限（各 `25%×50%`）渲染 4 方向天空半球光（方位角 `0.15 + k·π/2`, 仰角 `z = 0.8`），并通过对齐步长 `l/16` 消除旋转时的阴影抖动。
2. **三尺度深度矩金字塔（`FUn`）**：
   - 第 0 级（`lookFine`）：用 `6×6` 帐篷权重核对深度图统计 `(sum_z, 10^4 * variance, coverage)`；
   - 后续级联：用 `5×5` 隔像素帐篷核递归降采样 4 次，取 `halves[0]`（`lookFine` 局部接触影）、`halves[d-2]`（`lookMiddle` 中距软影）、`halves[d]`（`lookCoarse` 大尺度天光 AO）。
3. **三尺度 Chebyshev 联合遮蔽 + 防漏光抑制（`lookOpen`）**：
   在单次调用中同时查三张矩图，以方差构造上界 `high = under + mix(3e-5, 6e-5, level) * variance / (covered * under)`，并对超出距离的伪影施加三次衰减 `1 / (1 + past^3)`，最终输出 `open.x * open.y * open.z` —— 既拥有针尖般紧贴零件底部的接触黑缝，又拥有平滑如丝的大范围环境遮蔽。
4. **地板暖炭阴影 + R2 蓝噪点抖动（`UUn`）**：阴影片采用暖炭色 `vec3(0.06, 0.05, 0.04)`（而非死黑 `(0,0,0)`），在边缘做径向平滑淡出，并叠加 R2 准随机抖动 `fract(dot(gl_FragCoord.xy, vec2(0.754877, 0.56984)))`，彻底消除浅灰背景上的 8-bit 阴影阶梯带（Banding）。
5. **5 档动态帧率 LOD（`Qge` + `qEt`）**：从 Tier 0（`1024px + 4 天空图 + 2× DPR`）到 Tier 4（`256px + 无天空图 + 1× DPR`），交互帧耗时超过 `17.6 / 22 / 36 ms` 自动降档保流畅，停手静止 **15 帧**后无感回升到 Tier 0 满画质！

#### (3) 微表面材质、Toksvig 倒角高光 AA、0.2 mm FDM 层纹与自定义色调映射（`JUn` / `XUn` / `pCt`）
- **法线导数高光抗锯齿（倒角触感核心！）**：
  ```glsl
  float swing = length(fwidth(normal));
  rough = clamp(length(vec2(max(rough, 0.06), 0.8 * swing)), 0.0, 1.0);
  ```
  当相机拉远或观察极细 CAD 圆角/倒角时，屏幕空间法线梯度 `fwidth(normal)` 增大，自动拉高局部有效粗糙度，把锯齿闪烁转化为**温润丝滑的边缘高光线（Subtle Bevel Edge Highlight）**！
- **彩色多反弹 AO（告别死灰阴影）**：
  `mix(0.14 + min(base, 1.0) * vec3(0.6, 0.58, 0.54), vec3(1.0), ao)` —— 零件凹槽越深，阴影越偏向该零件自身固有色的暖色二次反弹（如橙色小狮子凹槽里是深暖棕红而非脏灰）。
- **Karis 2014 解析 Split-Sum BRDF + Schlick 清漆层**：零 LUT 纹理开销计算金属/非金属菲涅尔反射，并对 `ceramic / PETG / enamel / gloss` 等材质叠加独立的 `coat: 1.0` 透明清漆高光层（`glaze = 0.7 * coat * (0.04 + 0.96 * (1 - facing)^5)`）。
- **0.2 mm FDM 3D 打印层纹着色器（`pCt.print` + `lookCells` 256×256 周期性双通道 3D 噪点）**：
  ```glsl
  // 0.2 mm FDM 层纹（仅作用于陡峭侧壁，fwidth 自动抗锯齿并随视距渐隐防摩尔纹）
  float s = world.z / 0.2;
  float steep = smoothstep(0.0, 0.02, fwidth(s));
  diffuseColor.rgb *= 1.0 + steep * (
      0.16 * cos(6.2831853 * s) * (1.0 - smoothstep(0.3, 0.6, fwidth(s))) +
      0.14 * lookNoise(vec3(0.02 * world.xy, 0.25 * s)) * (1.0 - smoothstep(3.0, 7.0, fwidth(s)))
  );
  ```
  同时 `XUn` 利用同一张 `lookCells` 3D 噪点纹理驱动 **程序化木材年轮**（`surface == "wood"`，带暖冷色相偏移 `exp(vec3(0.85, 1.0, 1.2) * ...)`）、**石材颗粒**（`surface == "stone"`）和 **织物微纹理**（`surface == "cloth"`）。
- **材质预设标定表（`hSt` / `Nar` in `app.js`）**：

| 材质类别 | `rough` | `metal` | `coat` | `clear` | `surface` / 特殊效果 |
| :--- | ---: | ---: | ---: | ---: | :--- |
| PLA / 普通塑料 | `0.38–0.40` | `0` | `0` | — | 打印态叠加 0.2 mm FDM 层纹 + 微噪点 |
| PETG / 陶瓷 / 釉面 / 碳纤维 | `0.35` | `0` | `1.0` | — | 双层高光（基底漫反射 + 锐利清漆反射） |
| 哑光（Matte） | `0.72` (金属 `0.52`) | 原值 | `0` | — | 显式压制清漆层 |
| 拉丝/缎面（Brushed/Satin） | `0.45` (金属 `0.35`) | 原值 | `0` | — | 柔和宽反射带 |
| 铝合金 / 钛合金 | `0.37` | `1.0` | `0` | — | 配合 3 块黑旗板呈现极强金属明暗对比 |
| 黄铜 / 红铜 / 镀镍 | `0.23` | `1.0` | `0` | — | 低粗糙度暖色镜面 |
| 镀铬 / 镜面 | `0.07` | `1.0` | `0` | — | 清晰映射棚拍灯箱轮廓 |
| 木材（Wood） | `0.54` | `0` | `0` | — | 3D 年轮与纤维噪点 |
| 橡胶（Rubber） | `0.62` | `0` | `0` | — | 宽柔和漫反射 |
| 透明亚克力 / 玻璃 | `0.04` | `0` | `0` | `0.13` | 掠射菲涅尔增透 `clear + 0.65*(1-|n.z|)^3` |

- **自定义 S 型电影感色调映射（`lookToned`）**：暗部温和微压防发灰（`low < 0.08`），亮部在 `peak >= 0.76` 进入平滑双曲肩部压缩 `top = 1.0 - 0.0576 / (peak - 0.52)` 并随过曝程度向纯白柔和退饱和，使高光温润不刺眼。

---

### 2.2 管线 B 核心秘密：`Try it` 真实物理桌面场景渲染（`later.js`）

`Try it` 的桌面（如小狮子摆在书堆上、玩具车撞击、冬日窗外飘雪与斜射阳光）采用了另一套专门针对**大场景室内外自然光照**设计的管线（`SK` + `zU` + `LU` + `kU`）：

1. **三光源 + 双级联太阳阴影 + 16-Tap 天光实时 AO（`zU` & `DCe`）**：
   - 渲染器故意将 `renderer.shadowMap.type` 设为 `BasicShadowMap (0)`，绕过 Three.js 默认阴影，转而在 `lights_fragment_begin` 中注入自研阴影着色器：
     - **近级联主太阳 `sun`（`2048px` / 移动端 `1024px`）** + **远级联太阳 `farSun`（`1024px`，8-tap 黄金角旋转圆盘 PCF + `dFdx/dFdy` 接收面斜率偏置 `slope`）**，通过 `smoothstep(0.28, 0.42, ...)` 无缝混合，兼顾桌面上 2 mm 细小零件的锐利影与整个房间 3 m 范围的宏大影！
     - **天光深度图 `sky`（`1024px` 顶部正交投影）驱动 16-Tap 水平面遮蔽 `skyShareOf()`**：以黄金角步进在 16 个方向扫描上方遮挡物高度，实时算出半球天空可见度 `skyShare`，并用它同时衰减 IBL 漫反射（`mix(0.4 * albedo, 1.0, skyShare)` 彩色反弹）与环境镜面高光！
     - **相机跟随补光 `fill`**：固定偏离相机水平视线 `±48°`（室内强度 `0.85`，室外 `0.55`），保证用户旋转到背光面时模型依然轮廓清晰。
2. **对数高动态 WebP IBL + 地板反弹色融合（`zU.surroundingsOf`）**：
   - `skies.js` / `rooms.js` 内的 `light` 仅是几 KB 的 WebP 低分辨率等距柱状图，但像素值采用对数压缩 HDR 编码，渲染前在片元着色器 `FCe` 中精确还原为线性 HDR 亮度：
     $$\vec{L}_{\text{HDR}} = \frac{385^{\vec{c}_{\text{tex}}} - 1}{16}$$
   - 下半球自动乘以场景地板的调制颜色（室内与暖木色 `(0.5, 0.42, 0.33)` 混合 65%），再送入 Three.js `PMREMGenerator` 烘焙为环境贴图，让蓝色陶瓷杯、金属灯杆和塑料小狮子自然反射出“真实的木桌与窗户亮面”！
3. **窗格阳光遮罩投影（`sunMask`）+ 静态道具预烘焙接触影（`shadows[]`）**：
   - `daylight`、`sunny`、`winter_sun` 等环境附带一张 `mask.shade` WebP 遮罩贴图，着色器把世界坐标投影到太阳空间（`toSunMask`）采样出 `sunShare`，在桌面和模型上直接投出**带有柔和窗棂边缘的真实窗格阳光斑块**！
   - 书桌、台灯、盆栽、马克杯等静态家具道具还自带预烘焙的平面接触阴影贴图（`#120c06` 暖黑、`opacity: 0.45` 地面 / `0.30` 墙面、`renderOrder: -200`），几乎零开销地把每件道具“钉死”在木桌上，绝不发飘。
4. **房间解析墙角 AO（`LU` / `IN_ROOM`）**：
   - 根据像素到房间六面墙的最小距离 `gap`，实时叠加双尺度指数暗角 `1.0 - 0.2 * exp(-gap / (0.2 * H)) - 0.14 * exp(-gap / 70mm)`，并施以 `pow(..., vec3(0.9, 1.0, 1.15))` 的冷暖色相偏移，同时在暗部垂直墙面上增加柔和室内漫反射补光（`iblIrradiance *= 1.0 + vec3(0.4, 0.43, 0.46) * ...`）。
5. **保色相电影级 `CustomToneMapping`（`VC`）与冬季冷暖双色温调色（`YIe`）**：
   - 有场景时启用自定义 `CustomToneMapping`（亮度超过 `0.6` 后指数软肩压缩 `0.6 + 0.4 * (1 - exp((0.6 - c)/0.42))`，并与最大通道等比缩放混合保色相，最后再经 `0.36 + 0.68 * L / (L + 0.06)` 提升微对比度）；无场景退回 `NeutralToneMapping`。
   - **为什么冬日桌面格外迷人（`YIe`）**：系统把环境漫反射与阴影整体染上一层清冽的冬日冷天光 `vec3(0.8, 0.92, 1.1)`，同时把透过窗户射入的太阳直射光补偿为醇厚暖金 `vec3(1.92, 1.67, 1.22) / vec3(0.8, 0.92, 1.1)`，形成极富电影感的 **冷青阴影 × 暖金阳光（Teal & Gold）** 强烈色温对比，再叠加上窗外缓慢飘落的 4 层景深雪花（`gft`）、22 颗微微闪烁的暖橙灯串（`yCe`/`bCe`）与陶瓷杯上升的半透明热气（`xCe`），氛围感直接拉满！

---

## 3. `Build it` 视觉编排全解：FDM 3D 打印机、木框切割垫、自动涂胶与 7-DOF 弹簧镜头

`Build it`（`later.js` 的 `A7` + `k9` + `Y5` + `w1e` + `w7`，以及 `app.js` 的 `F0e` / `N0e`）把枯燥的装配说明书变成了一部流畅的工业微距动画短片。其四大视觉支柱的精确实现机制如下：

### 3.1 FDM 3D 打印机动画（`Y5` + `w1e` + `k9`）

#### A. 程序化高精机械结构（随零件尺寸 `o` 自适应缩放）
- **CoreXY 铝型材机架（`rbe` + `Tue`）**：4 根带槽 2020 阳极氧化铝立柱 + 4 条线性导轨 + 上下横梁 + 前面板控制屏。**核心细节**：面向镜头一侧的框架立柱与横梁（`nearSide`）在打印进度 `z ∈ [0.05, 0.11]` 自动平滑淡出，绝不遮挡观看视角！
- **自适应纹理 PEI 磁吸热床（`Oue`）**：
  - 用贝塞尔轮廓挤出真实打印机前端“双耳握柄”的弹簧钢板；
  - **自动避撞色切换**：若待打印零件偏暖黄/橙色（`r > 0.25 && r > 1.6*b && g > b`），热床自动切换为深炭灰纹理板（`#616265`），否则使用经典的金色纹理 PEI 板（`#ad9768, rough: 0.4, metal: 0.85` 叠加颗粒微闪着色器），保证首层永远清晰可见；
  - 细节拉满：4 颗红色热床调平旋钮、四角丝印对齐角标、以及沿热床前缘自动生成的一条与零件同色的**挤出擦拭线（Purge Line）**。
- **热端喷头与动态料盘供料（`Aue` + `vue`）**：
  - 车削黄铜喷嘴（尖端 `0.25 → 0.95 → 1.25` 六角螺母）+ 铝制加热块 + 铜加热棒 + 5 片红色散热鳍片 + **9 叶倾斜风扇（以 `70 * z` 高速旋转）**；
  - 侧挂 6 辐条镂空料盘随打印进程加速转动（`-9 * z^2`），并**每帧用 `CubicBezierCurve3` 动态重建从料盘到移动喷头顶部的弧形耗材导管（`TubeGeometry`）**。

#### B. 四阶段逐层打印 + 3D 视差内部填充剖面（`Y5.at(z)` & `w1e`）
1. **阶段 1（`z ∈ [0.00, 0.03]`）**：喷头从上方平滑降落到首层起始点；前侧框架立柱淡出。
2. **阶段 2（`z ∈ [0.03, 0.27]`）——真实首层轮廓描边（`Utt`）**：
   - 在首层高度 `low` 处对 CAD 网格真实切片得到闭合轮廓环（`A1e`），用贪心最近邻连接所有环，动态增长 `DN` 挤压条带网格，喷头沿真实路径逐段画出带微凸亮度的首层塑料丝！
3. **阶段 3（`z ∈ [0.29, 0.39]`）——斜向首层填充扫掠**：
   - 喷头在首层包围盒对角线上高频正弦往复扫掠（`sin(6πH)`），同时着色器推进 `swept` 斜切阈值（`p.x + p.y > swept` 丢弃），实时扫出实体底面。
4. **阶段 4（`z ∈ [0.39, 0.92]`）——逐层生长 + 视差 3D 内部网格填充 + 支撑柱同步生长**：
   - **平滑喷头运动学**：采样 `10` 个高度的真实切片轮廓（`T1e`），并用 **21 点滑动窗口均值滤波器（`Wtt`）**平滑喷头轨迹，既跟随零件真实外形又消除尖角抽搐；同时同步驱动 Y 轴横梁与 Z 轴导轨联动。
   - **2D 实时截面掩码 + 3D 视差内部蜂窝/网格填充（`Ftt` + `Ctt`）**：每当打印高度 `level` 抬升，CPU 对当前水平截面光栅化出一张紧凑 RGBA `DataTexture` 截面掩码（`mask`），放在 `z = level` 的水平顶盖平面上。片元着色器根据视线倾角 `lean = eye.xy / max(eye.z, 0.02)` 对周期网格 `g = p.xy / (8 * bead)` 做**单步解析视差深度追踪**，计算视线打到内部网格壁的深度 `deep` 并施加指数景深变暗 `exp(-0.24 * deep / bead)`——从上方俯瞰时，你能**真切看到打印件内部中空立体的网格填充槽**！
   - **层纹实时凹凸（`ktt`）**：打印侧壁以 `0.75 * p.z / bead` 叠加正弦层纹反射率调制与解析法线凹凸（`bump = 0.13 * bead * cos(2πs)`），打印完成前（`0.95–1.00`）柔和收敛为最终成品外观。
   - **悬垂支撑柱同步生长（`Gtt`）**：异步调用 `print-worker` 获取支撑柱坐标（最多 `6000` 个 `InstancedMesh` 方柱），随打印高度 `level` 逐帧同步增高，并在打印结束（`0.94–1.00`）平滑收缩消失。
5. **阶段 5（`deliveriesOf`）——无碰撞抛物线弧形抛送上切割垫**：
   - 加工完成进入 `deliver` 区间时，`k9.deliveriesOf` 将热床上的成品零件按底面高度与尺寸排序，调用无碰撞弧线规划器 `r6` 绕开切割垫上已有零件，以带拱高（`0.1 × focusSize`）的优美抛物线轨迹将新打印零件平稳飞落到切割垫的待装区域。

---

### 3.2 木框绿色切割垫着色器（`N0e` / `F0e` in `app.js`）

`Build it` 工作台仅用一个单位立方体 `BoxGeometry(1, 1, 1)`，通过 `bench.real.lay(matBox, floorZ, unit, shown)` 动态插值尺寸（平滑系数 `1 - exp(-5 * dt)`），所有视觉细节全部在 `J0r` 片段着色器内零贴图实时合成：

1. **内外圆角矩形 SDF 划分**：
   - 以 `rim = (abs(p.xy) - 0.5) * extent.xy + 12.0`（留出 `12 * unit` 宽的木框边缘）和圆角半径 `4.0 * unit` 构造有符号距离场 `far`；用 `smoothstep(-blur, 0.0, far)` 实现次像素抗锯齿过渡，得到 `onMat ∈ [0, 1]`。
2. **外框：程序化拼板实木桌框（`onMat < 1.0`）**：
   - 沿 Y 向每 `9.0` 单位分一行（`row`），沿 X 向每 `95.0` 单位错缝切分为独立木条（`stave`），每根木条用 `lookHash` 赋予独立的深浅色差（`0.36 * (tone - 0.5)`）与 300 单位随机纹理偏移；
   - 用 3D `lookNoise` 生成弯曲木纹年轮与高频纤维，并以 `exp(vec3(0.85, 1.0, 1.25) * ...)` 调制基础暖木色 `#d2b083`，真实还原指接实木工作台面！
3. **内区：自愈哑光墨绿切割垫（`onMat > 0.0`）**：
   - 基底线性色 `vec3(0.209, 0.279, 0.266)`（sRGB 约 `#7c928e`，呈现高级灰绿而非刺眼荧光绿），粗糙度过渡到 `rough = 0.85`；
   - **边缘嵌入式凹槽阴影**：在 `-0.6` 到 `-0.3` 边界处乘以 `1.0 - 0.55 * smoothstep(...)`，营造垫板略微嵌于木框边缘的立体厚度感；
   - **双尺度 `fwidth` 抗锯齿刻度线（`ruled`）**：细格 `pitch = 5.0`（线宽 `0.035`，40% 权重）+ 粗格 `pitch = 25.0`（线宽 `0.07`，100% 权重）+ 完整内框边线，混入 42% 浅灰白 `vec3(0.75)`；
   - **双频微磨损质感（`wear`）**：叠加低频斑驳（`0.07 * lookNoise(q/14)`）与高频微颗粒（`0.10 * lookNoise(q*4)`），彻底消除纯色平面的数码假感。

---

### 3.3 涂胶瓶 24 方向无遮挡路径规划与 70 颗实例化胶滴（`w7` in `later.js`）

当装配步骤声明 `"glue": true` 时，`w7` 控制器在后台分片预算（`400 ms` 上限，不卡 UI）内完成一套精密的几何规划与动画编排：

1. **配合接触面自动采样与路径串联（`flt` + `ult`）**：
   - 求待装零件 `parts` 与基座零件 `work` 的包围盒交集（外扩 `q1 = 1.2 mm`）；
   - 筛选法线反向（`dot(nA, nB) < -0.6`）的相近三角面片对，在小面积三角形内用低差异准随机采样（上限 **`2500` 个点**），保留到对方表面最近距离 `< 1.2 mm` 的接触点；
   - 用渐进式泊松圆盘抽稀（起始间距 `2.4 * unit`，若超量则每次 `×1.3`）将点集压缩至 **最多 `70` 个点（`ru.dots = 70`）**；
   - 通过贪心最近邻排序串联成连续平滑路径 `path`，并计算接触面平均外法线 `out`。
2. **24 方向锥形射线无遮挡入位角搜索（`hlt` + `j3e`）**：
   - 预设 **24 个球面候选接近方向**（`j3e`）：3 个仰角层（`z ∈ {0.15, 0.8, 2.5}`）× 8 个水平方位角（每 `45°` 一档）；
   - 从目标接触路径抽样最多 `8` 个点（`ru.tries = 8`），沿候选方向 `g` 的 **4 条张角锥形射线**（`flare = 0.25`，射程 `30 * unit`，模拟胶瓶瓶身锥体包络）对基座上面积最大的 `1500` 个三角面做精确射线-三角形求交；
   - 优先选取默认理想角度 `u = normalize(0.8 * out + (-0.4, -0.3, 1))`；若存在遮挡则评估全部 24 方向，取 `dot(g, u) - hitCount` 得分最高者作为最终无穿模倾斜姿态 `way`！
3. **胶瓶动画与 70 颗实例化胶滴同步编排（`w7.at`）**：
   - **胶瓶位姿**：归一化步骤进度 `d ∈ [0, 1]` 中，`[0, 0.2]` 沿 `way` 方向俯冲放大入场，`[0.2, 0.85]` 沿接触路径 `path.at(f)` 匀速滑行涂胶，`[0.85, 1.0]` 抬起缩小退场；
   - **70 颗胶滴（`InstancedMesh`）**：共享 `SphereGeometry(1, 12, 8)`（`roughness: 0.25, emissive: #555555` 呈半透明晶莹胶珠感；浅色/蓝色零件自动切淡紫 `#a98be8` 提对比，深色件用纯白 `#ffffff`）。第 `g` 颗胶滴的缩放半径随胶嘴经过时间依次弹出（`smoothstep(0.19, 0.23, d - 0.65 * path.times[g])`），并在零件压合到位的最后 `0.3 s`（`[until - 0.3, until]`）平滑收缩隐去！

---

### 3.4 7-DOF 临界阻尼级联弹簧镜头构图（`aim()` in `later.js`）

`Build it` 之所以镜头丝滑如电影摄影机、绝不生硬跳变，靠的是 **`7` 自由度级联指数阻尼滤波器**：

1. **7-DOF 状态向量**：
   $$\mathbf{s} = [t_x,\; t_y,\; t_z,\; \ln(\text{span}),\; \text{yaw},\; \text{tilt},\; \text{lean}]$$
   其中缩放采用对数空间 $\ln(\text{span})$，保证从宏观整机推近到 5 mm 细小螺钉/涂胶特写时，视觉缩放倍率始终匀速！方位角 `yaw` / 俯仰角 `tilt` 经 `dE(target, current)` 做最短圆弧角差展开，永不出现 360° 抽风旋转。
2. **动态安全区与焦点盒自动计算**：
   - 扣除侧栏、顶部控件和底部字幕高度（`44 px`）后得到真实可视安全区 `v = {size, aside}`；
   - 按当前阶段自动选取焦点盒（加工工位盒 `shop.focus` / 涂胶特写盒 `gluing.focus` / 当前步骤移动件+接收件 `step.focus + 5*unit` / 成品盒 `finished`），旋转到相机局部坐标系求投影宽高 `(x, y)`，取 `mmPerPixel = max(x / (0.88 * v.size.x), y / (0.94 * max(120, v.size.y)))`，并施加安全区重心补偿向量 `E = (-v.aside.x * A, v.aside.y * A, 0)` 使主体永远居中于“不被 UI 遮挡的视觉中心”！
3. **双级联平滑（`lead` + `now`，近似临界阻尼弹簧，零过冲、二阶连续）**：
   ```ts
   const k = isGliding ? 7.0 : 4.5;              // 秒⁻¹ 响应刚度
   const alpha = 1 - Math.exp(-k * dt);          // 帧率无关指数步进
   for (let i = 0; i < 7; i++) {
     lead[i] += (target[i] - lead[i]) * alpha;   // 一阶前导滤波器
     now[i]  += (lead[i]   - now[i])  * alpha;   // 二阶跟随滤波器（起止加速度均为 0）
   }
   ```
4. **用户拖拽礼让与防丢焦（`followIfLost`）**：用户任意时刻拖动/滚轮旋转视角，系统立刻置 `camera = null` 交出控制权；仅当步骤推进导致焦点移出屏幕 `[20%, 80%]` 内安全框且偏移超过 `0.05 * focusSpan`（同时用户未在交互）时，才温柔接管拉回取景。

---

## 4. `open3dbuilds` 1:1 Clean-Room 重建工具包（Next.js + Three.js / R3F）

为了在 `open3dbuilds`（Next.js App Router + React Three Fiber + Three.js）中**1:1 复刻上述全部视觉质感与编排能力**，同时保持 100% Clean-Room 开源合规与极低维护成本，推荐以下完整工程架构。

### 4.1 推荐模块目录结构（含可热插拔 CC0 资产槽位）

```text
apps/web/
├── public/
│   └── assets/
│       ├── hdri/                    # 可选 drop-in：Poly Haven CC0 1K .hdr / .exr
│       │   ├── daylight-room.hdr    # 室内自然光 IBL（可选，缺失自动退回程序化软箱 IBL）
│       │   └── winter-sky.hdr       # 室外/冬日天空 IBL
│       ├── surfaces/                # 可选 drop-in：ambientCG CC0 1K WebP (color + normalRough)
│       │   ├── oak/                 # color.webp + normal_rough.webp
│       │   ├── floorboards/
│       │   ├── plaster/
│       │   └── walnut/
│       ├── masks/
│       │   └── window-sun-gobo.webp # 自绘 256×256 柔和窗格光斑投影遮罩（纯原创/程序化均可）
│       └── props/                   # 可选 drop-in 自定义 .glb 槽位（零代码改动即可覆盖程序化道具！）
│           ├── desk.glb
│           ├── mug.glb
│           ├── book.glb
│           ├── desk_lamp.glb
│           ├── desk_plant.glb
│           ├── toy_car.glb
│           ├── phone.glb
│           └── manifest.json        # 记录可用 GLB 清单、包围盒归一化尺寸与接触阴影参数
└── src/
    └── engine/
        ├── rendering/
        │   ├── StudioSoftboxIBL.ts      # Clean-Room 6-Mip GGX 软箱+黑旗板 IBL 生成器
        │   ├── MultiScaleShadowRig.ts   # 5视角/3级联方差软阴影 + 地板抖动 AO (Design/Build)
        │   ├── WorldLightingRig.tsx     # R3F Try it 世界光照：双级联太阳 + 16-tap天光AO + 窗格遮罩 + 冬季调色
        │   ├── CustomToneMapping.ts     # 保色相 S 型电影感 Tone Mapping 补丁
        │   ├── ProceduralNoise3D.ts     # 256×256 周期性双通道 3D 噪点 DataTexture
        │   ├── MaterialFactory.ts       # 统一 PBR 材质库 + Toksvig 倒角 AA + 0.2mm FDM 层纹 GLSL
        │   └── SectionStencilCap.ts     # 3-Pass 模板斜线剖切封口
        ├── assets/
        │   ├── PropAssetResolver.ts     # 统一道具解析器：优先加载 public/assets/props/<id>.glb，缺失无缝回退程序化 Builder
        │   ├── SurfaceTextureLoader.ts  # 优先加载 CC0 WebP PBR，缺失无缝回退 3D 程序化木纹/石材/布料
        │   ├── ContactShadowDecal.ts    # 静态道具贴地柔和接触阴影片（零实时开销防悬浮）
        │   └── proceduralProps/         # 高精细度程序化兜底道具（倒角+多子材质+真实比例，非简陋方块）
        │       ├── buildDesk.ts
        │       ├── buildMug.ts          # Lathe 陶瓷杯+双层厚壁+弧形把手+可选蒸汽着色器
        │       ├── buildBook.ts         # 倒角硬壳封面+内凹纸页块+书脊压痕
        │       ├── buildDeskLamp.ts     # 曲臂金属灯+锥形灯罩+发光灯丝内胆
        │       ├── buildDeskPlant.ts    # 陶盆+泥土+曲面贝塞尔叶片簇
        │       ├── buildToyCar.ts       # 倒角木质车身+车窗凹槽+4 轮毂轮胎
        │       └── buildWindowFrame.ts  # 多格窗框+高亮外景面片+可选 4 层飘雪着色器
        ├── stages/
        │   ├── DeskRoomStage.tsx        # Try it 完整桌面房间：墙面+踢脚线+解析墙角 AO+地板+窗景+季节切换
        │   ├── CuttingMatBench.tsx      # Build it 木框绿切割垫（全程序化 GLSL 拼板木框+SDF 绿垫+双频网格）
        │   └── FdmPrinterStation.tsx    # Build it 参数化 CoreXY 打印机+4阶段打印+视差内部填充+弧线抛送
        └── choreography/
            ├── GlueChoreographer.ts     # 接触面采样 + 24 方向无遮挡搜索 + 70 实例化胶滴动画
            └── SpringCamera7DOF.ts      # 7-DOF 级联指数阻尼镜头 + 安全区构图 + 用户拖拽礼让
```

---

### 4.2 关键 Clean-Room 实现蓝图（可直接落地代码骨架）

#### 1. R3F `<Canvas>` 基础配置与 Tone Mapping 标定
```tsx
// src/engine/rendering/ViewportCanvas.tsx
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { installFilmicToneMapping } from './CustomToneMapping';

// 模块初始化时注册 Clean-Room 保色相电影感色调映射（仅修改 CustomToneMapping 槽位）
installFilmicToneMapping();

export function ViewportCanvas({ mode, children }: { mode: 'cad' | 'world' | 'build'; children: React.ReactNode }) {
  return (
    <Canvas
      dpr={[1, 2]}
      shadows={mode === 'world' ? 'basic' : false} // world 模式用自定义 8-tap Vogel + 16-tap 天光 AO 阴影；cad/build 用自研 3 级 VSM
      gl={{
        antialias: true,
        alpha: true,
        stencil: true,                             // 必须开启：支撑剖切面 3-Pass 模板封口
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      }}
      onCreated={({ gl }) => {
        gl.outputColorSpace = THREE.SRGBColorSpace;
        gl.localClippingEnabled = true;
        gl.toneMapping = mode === 'world'
          ? THREE.CustomToneMapping
          : THREE.ACESFilmicToneMapping;           // 或在自定义工作室着色器末尾走内联 S 曲线
        gl.toneMappingExposure = 1.0;
      }}
    >
      {children}
    </Canvas>
  );
}
```

#### 2. 工作室软箱 + 黑旗板 IBL 预设参数（彻底告别“塑料发灰”）
在 `StudioSoftboxIBL.ts` 中，用一张 `512×256` `HalfFloatType` 离屏 `WebGLRenderTarget` 一次性烘焙 6 级 Mipmap（也可在 R3F 中直接用 `@react-three/drei` 的 `<Environment resolution={256} frames={1}>` 组合 `<Lightformer>` 快速起步，再升级为全精度手写 GGX 预过滤）：

| 棚拍灯板 / 旗板 | 类型 | 方向 / 位置（归一化） | 尺寸 `(w, h)` | 颜色（线性 RGB） | 强度 / 衰减 | 视觉作用 |
| :--- | :--- | :--- | :--- | :--- | ---: | :--- |
| **暖主软箱 (Key)** | 发光面 | `(-0.62, 0.55, 0.56)` | `(0.52, 0.68)` | `(1.00, 0.98, 0.95)` | `+6.2` | 主高光带与温润质感 |
| **冷侧轮廓灯 (Rim)** | 发光面 | `(1.00, 0.20, 0.42)` | `(0.26, 1.40)` | `(0.94, 0.97, 1.00)` | `+4.6` | 勾勒冷色金属/塑料边缘 |
| **侧后辅灯 (Accent)** | 发光面 | `(0.60, 0.30, -1.00)` | `(0.20, 1.10)` | `(1.00, 1.00, 1.00)` | `+2.4` | 打破暗面单调感 |
| **顶置长条灯 (Top)** | 发光面 | `(0.20, 1.00, 0.05)` | `(1.00, 0.32)` | `(1.00, 1.00, 1.00)` | `+1.4` | 水平顶面柔和过渡 |
| **负补光黑旗板 ×3** | 遮光卡 | `(0.15,-0.05,1)`, `(1,-0.05,-0.25)`, `(-1,-0.05,-0.3)` | `(0.35, 1.45)` | 吸光乘子 | `×0.14–0.20` | **制造锐利暗反射带，让高光立体而不发白** |

#### 3. Clean-Room 0.2 mm FDM 打印层纹 + Toksvig 倒角抗锯齿材质注入
```ts
// src/engine/rendering/MaterialFactory.ts
import * as THREE from 'three';

export interface PrintMaterialOptions {
  color: string;
  materialKind: 'pla' | 'petg' | 'matte' | 'aluminum' | 'brass' | 'ceramic' | 'wood';
  layerHeightMm?: number; // 默认 0.2 mm
  enableFdmLayers?: boolean;
}

const MATERIAL_PRESETS = {
  pla:      { roughness: 0.38, metalness: 0.0,  clearcoat: 0.0 },
  petg:     { roughness: 0.35, metalness: 0.0,  clearcoat: 0.85 },
  matte:    { roughness: 0.72, metalness: 0.0,  clearcoat: 0.0 },
  aluminum: { roughness: 0.37, metalness: 1.0,  clearcoat: 0.0 },
  brass:    { roughness: 0.23, metalness: 1.0,  clearcoat: 0.0 },
  ceramic:  { roughness: 0.22, metalness: 0.0,  clearcoat: 0.90 },
  wood:     { roughness: 0.54, metalness: 0.0,  clearcoat: 0.0 },
} as const;

export function createTactileCadMaterial(
  opts: PrintMaterialOptions,
  noise3DTex: THREE.DataTexture,
): THREE.MeshPhysicalMaterial {
  const preset = MATERIAL_PRESETS[opts.materialKind];
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(opts.color),
    roughness: preset.roughness,
    metalness: preset.metalness,
    clearcoat: preset.clearcoat,
    clearcoatRoughness: 0.14,
    dithering: true,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLayerMm = { value: opts.layerHeightMm ?? 0.2 };
    shader.uniforms.uEnableFdm = { value: opts.enableFdmLayers ? 1.0 : 0.0 };
    shader.uniforms.uNoiseCells = { value: noise3DTex };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWorldMm;`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvWorldMm = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uLayerMm, uEnableFdm;
        uniform sampler2D uNoiseCells;
        varying vec3 vWorldMm;
        float sampleNoise3D(vec3 p) {
          vec3 i = mod(floor(p), 256.0), f = smoothstep(0.0, 1.0, fract(p));
          vec2 uv = (mod(i.xy + i.z * vec2(37.0, 113.0), 256.0) + 0.5 + f.xy) / 256.0;
          vec2 g = textureLod(uNoiseCells, uv, 0.0).rg;
          return mix(g.r, g.g, f.z) - 0.5;
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Toksvig 风格法线导数高光 AA：让细小圆角与棱边呈现丝滑高光而非锯齿闪烁
        float normalGrad = length(fwidth(vNormal));
        roughnessFactor = clamp(length(vec2(max(roughnessFactor, 0.06), 0.78 * normalGrad)), 0.0, 1.0);`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uEnableFdm > 0.5) {
          float layerIdx = vWorldMm.z / uLayerMm;
          float fw = fwidth(layerIdx);
          float sideWall = smoothstep(0.0, 0.02, fw);
          float ridge = 0.15 * cos(6.2831853 * layerIdx) * (1.0 - smoothstep(0.3, 0.6, fw));
          float jitter = 0.12 * sampleNoise3D(vec3(0.02 * vWorldMm.xy, 0.25 * layerIdx))
                       * (1.0 - smoothstep(3.0, 7.0, fw));
          diffuseColor.rgb *= 1.0 + sideWall * (ridge + jitter);
        }`,
      );
  };
  return mat;
}
```

#### 4. 可热插拔 CC0 资产槽位解析器（`PropAssetResolver.ts`）
实现**“开箱即用程序化精细道具 + 放入 `.glb` 即自动无感替换”**，用户随时可以从 Poly Haven / Blender 下载或自建任意风格道具丢进 `public/assets/props/`，无需修改一行渲染引擎代码：

```ts
// src/engine/assets/PropAssetResolver.ts
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface PropAssetSpec {
  id: string;                             // 如 "mug" | "desk" | "book" | "desk_lamp" | "toy_car"
  targetSizeMm: [number, number, number]; // 物理归一化尺寸（Z 向上，底面贴 Z=0）
  tintColor?: string;
  contactShadow?: { rx: number; ry: number; opacity: number };
}

export type ProceduralPropBuilder = (spec: PropAssetSpec) => THREE.Group;

export class PropAssetResolver {
  private gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private manifestPromise: Promise<Set<string>> | null = null;
  private cache = new Map<string, Promise<THREE.Group>>();
  private fallbacks = new Map<string, ProceduralPropBuilder>();

  registerFallback(id: string, builder: ProceduralPropBuilder) {
    this.fallbacks.set(id, builder);
  }

  private async getAvailableGlbs(): Promise<Set<string>> {
    if (!this.manifestPromise) {
      this.manifestPromise = fetch('/assets/props/manifest.json')
        .then((r) => (r.ok ? r.json() : { models: [] }))
        .then((j: { models?: string[] }) => new Set(j.models ?? []))
        .catch(() => new Set<string>());
    }
    return this.manifestPromise;
  }

  async resolve(spec: PropAssetSpec): Promise<THREE.Group> {
    const key = `${spec.id}:${spec.targetSizeMm.join('x')}:${spec.tintColor ?? ''}`;
    if (this.cache.has(key)) return (await this.cache.get(key)!).clone(true);

    const task = (async () => {
      const available = await this.getAvailableGlbs();
      let group: THREE.Group;

      if (available.has(spec.id)) {
        // 1) 优先走用户 / CC0 drop-in GLB 槽位，自动归一化到目标物理毫米尺寸且底面坐落 Z=0
        const glb = await this.gltf.loadAsync(`/assets/props/${spec.id}.glb`);
        group = new THREE.Group();
        group.add(glb.scene);
        normalizeToMillimeters(group, spec.targetSizeMm);
      } else {
        // 2) 零外部依赖回退到高精度程序化多材质 Builder
        const builder = this.fallbacks.get(spec.id);
        group = builder ? builder(spec) : buildFallbackProxy(spec);
      }

      if (spec.tintColor) applyTintToTaggedMeshes(group, spec.tintColor);
      if (spec.contactShadow) attachContactShadowDecal(group, spec.contactShadow);
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      return group;
    })();

    this.cache.set(key, task);
    return (await task).clone(true);
  }
}

function normalizeToMillimeters(group: THREE.Group, target: [number, number, number]) {
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const sx = size.x > 1e-4 ? target[0] / size.x : 1;
  const sy = size.y > 1e-4 ? target[1] / size.y : 1;
  const sz = size.z > 1e-4 ? target[2] / size.z : 1;
  group.children[0].position.set(-center.x, -center.y, -box.min.z);
  group.scale.set(sx, sy, sz);
}

function attachContactShadowDecal(
  group: THREE.Group,
  cfg: { rx: number; ry: number; opacity: number },
) {
  // 径向高斯衰减暖炭色接触影，将道具牢牢“钉”在木桌/地板上
  const geo = new THREE.PlaneGeometry(cfg.rx * 2.4, cfg.ry * 2.4);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -0.15,
    uniforms: { uOpacity: { value: cfg.opacity } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uOpacity; varying vec2 vUv; void main(){ float d = dot(vUv, vUv); float a = uOpacity * exp(-3.2 * d) * (1.0 - smoothstep(0.55, 1.0, d)); gl_FragColor = vec4(0.07, 0.047, 0.024, a); }`,
  });
  const decal = new THREE.Mesh(geo, mat);
  decal.position.z = 0.08; // 0.08 mm 微抬防 Z-fighting
  decal.renderOrder = -200;
  group.add(decal);
}
```

---

### 4.3 合法 CC0 1.0 免费视觉资产采购单（即下即用，直接匹配参考品质）

由于所有背景纹理与天空球均可在 **CC0 1.0（完全公有领域、可商用、可随开源仓库分发）** 站点免费获取，建议在 `scripts/fetch-cc0-assets.mjs` 中一键拉取并转码为 1K WebP / KTX2：

| 槽位路径（`public/assets/`） | 推荐 CC0 1.0 免费官方来源 | 用途与调参建议 |
| :--- | :--- | :--- |
| `surfaces/oak/` | **ambientCG** `Wood049` / `Wood051` (1K WebP) | `Try it` 书桌木面（物理平铺 `900×480 mm`，`roughness: 0.55`） |
| `surfaces/walnut/` | **ambientCG** `Wood062` (1K WebP) | 餐桌/深色木道具（`900×480 mm`） |
| `surfaces/floorboards/` | **ambientCG** `WoodFloor034` (1K WebP) | 房间木地板（`1200×1200 mm`） |
| `surfaces/plaster/` | **ambientCG** `Plaster001` (1K WebP) | 室内粉刷墙面（叠加 `#d5ddd2` 莫兰迪浅灰绿染色） |
| `hdri/daylight-room.hdr` | **Poly Haven** `kloofendal_48d_partly_cloudy_puresky` / 室内 `studio_small_09` (1K EXR/HDR) | `Try it` 主环境 IBL（配合室内地板反弹色混合） |
| `hdri/winter-sky.hdr` | **Poly Haven** `overcast_soil_puresky` / `kloppenheim_06_puresky` | 冬日冷色调天光 + 暖金主太阳形成 Teal & Gold 对比 |
| `props/*.glb`（可选升级包） | **Poly Haven Models (CC0)**（如 `CeramicMug`, `DeskLamp`, `PottedPlant`, `HardcoverBook`）或自建 Blender Meshopt `.glb` | 放入 `public/assets/props/` 并登记至 `manifest.json` 即可零代码替换程序化兜底模型 |

---

### 4.4 视觉保真度立竿见影的 6 步优先落地顺序（ROI 排序）

如果要在 1 周内把原型视觉直接拉齐到参考水准，建议按以下投入产出比（ROI）顺序迭代：

1. **P0（1 天，视觉提升 +50%）**：上线 **StudioSoftboxIBL（含 3 块负补光黑旗板）** + **保色相 S 型电影感 Tone Mapping** + **Toksvig 法线导数倒角高光 AA** + **0.2 mm FDM 层纹着色器**。仅此一步，CAD 模型与打印件立刻摆脱“廉价塑料感”。
2. **P0（1 天，视觉提升 +25%）**：上线 **`Build it` 全程序化木框绿切割垫（`CuttingMatBench.tsx`）** 与 **3 级软阴影 + 暖炭抖动接触影**。工作台立刻拥有“精密手工模型工作室”的高级质感。
3. **P1（1.5 天）**：上线 **`Try it` 桌面房间舞台（`DeskRoomStage.tsx`）**：接入 4 套 ambientCG CC0 贴图（橡木、木地板、墙面、核桃木）+ 解析墙角 AO + 窗格光斑 `sunMask` 投影 + 暖金/冷青双色温（含可选冬季飘雪与热杯蒸汽开关）+ 静态道具接触阴影片。
4. **P1（1.5 天）**：上线 **`PropAssetResolver` + 6 个高精细度程序化多材质兜底道具**（倒角、多子材质、真实毫米尺寸），同时开放 `public/assets/props/*.glb` 热插拔槽位，随时换入 Poly Haven CC0 或自建精致模型。
5. **P2（2 天）**：上线 **`Build it` 完整参数化 CoreXY FDM 3D 打印机（`FdmPrinterStation.tsx`）**：自动淡出前立柱、金色/炭灰自适应 PEI 热床、9 叶旋转风扇、动态贝塞尔供料管、4 阶段切片轮廓+视差 3D 内部网格填充+支撑柱同步生长+抛物线弧形落垫。
6. **P2（1 天）**：上线 **涂胶编排器（`GlueChoreographer.ts`：24 方向无遮挡锥形射线探测 + 70 实例化胶滴）** 与 **7-DOF 级联指数阻尼镜头（`SpringCamera7DOF.ts`）**。
