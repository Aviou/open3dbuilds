# open3dbuilds UI 设计系统与全量控件交互规范（05）

> 本文档基于真实抓包产出的 `design_tokens.json`（969 个 CSS 变量）、`app.css`（744 KB 完整样式表）、`submenus_detail.json`、`probe_f2.json`、`ui_build_steps.json`、`ui_build_parts.json`、`ui_try_it.json` 与 21 张全状态界面截图逆向整理，并统一以 **`open3dbuilds`** 品牌体系重构命名，作为 1:1 前端工程实现与交互原型开发的权威基准规范。

---

## 一、整体布局架构与空间层级

`open3dbuilds` 采用**左右分屏协同工作台（Split-Pane Agent + 3D Workbench）**，桌面端（`>= 1024px`）默认按 `38% / 62%` 切分，中间以 `1px` 发丝线分隔：

| 区域 | 尺寸与定位规范 | 背景层级 | 职责与核心视觉特征 |
|---|---|---|---|
| **左侧对话栏（Chat Pane）** | 宽度 `38%`（最小 `360px`，最大 `520px`），全高固定布局 | `--cds-surface-1` (`#ffffff`) | 顶部 `44px` 会话标题栏；中部滚动消息流（含 Artifact 摘要卡、Agent 进度条、非阻塞提问卡片）；底部快捷建议胶囊 + 圆角输入框 |
| **右侧 3D 工作台（Workbench）** | 宽度 `62%`（可展开至 `100%` 全屏），内嵌 `44px` 标签栏 + `45px` 工具顶栏 | `--cds-surface-0` (`#f9f9f9`) | 顶部 Artifact Tab 栏 + 内部 Mode/Action 工具栏；全画布 WebGL2 3D 视口（含工程坐标网格）；四角悬浮胶囊工具栏与右侧悬浮抽屉 |
| **顶部内部工具栏（Top Bar）** | 高度 `--tb-top-row-h: 2.8125rem` (`45px`)，水平内边距 `8px` | 透明叠加或 `--cds-surface-1` | 左侧：`Editor / Try it / Build it` 分段模式切换 + `New view (+)`；右侧：`vN` 版本按钮 + `Comment ▾` + `Share` |
| **右上悬浮胶囊（Corner Bar）** | `position: fixed/absolute; top: 57px; right: 8px`；高 `36px`（内含 `28px` 控件） | `--cds-surface-popover` (`#ffffff`) | Editor 下为 `Reset ▾ | Views | Explode | Section | Display | Parts`；Try it 下为 `Rotate`；Build it 下为 `Steps | Parts` |
| **右侧悬浮抽屉（Side Card）** | Editor 零件树宽 `--card-width: 288px`；Build it 抽屉宽 `310px`–`336px`；最大高 `calc(100dvh - 120px)` | `--cds-surface-popover` (`#ffffff`) | 圆角 `12px`，附带 `--bar-shadow` 复合发丝线与柔影，底部保留安全留白不遮挡底部胶囊 |
| **底部悬浮工具胶囊（Foot Bar）** | 水平居中，距底 `16px–20px`，高 `36px–40px`，圆角 `12px` / 胶囊 `9999px` | `--cds-surface-popover` (`#ffffff`) | Editor：`Select ▾ | Measure | Edit by hand | Change`；Section/Edit by hand 激活时原地切换上下文工具栏；Build it：步骤播放控制条 |
| **底部合规提示条（Disclaimer）** | 底部居中 `bottom: 6px`，`11px–12px` | 透明 | `Have someone qualified check any design before it’s used. Give feedback` |

---

## 二、Design Token 完整规范（Light Mode 基准）

> 在 `open3dbuilds` 工程实现中，建议将前缀统一映射为 `--o3d-*`（下方保留原始 `--cds-*` 实测值对照，便于 1:1 校验）。

### 2.1 色彩系统与 Surface 层级

#### Surface 与背景层级
| 语义 Token | 精确色值 | 用途说明 |
|---|---|---|
| `--cds-page-bg` / `--cds-surface-0` | `#f9f9f9` | 3D 视口默认浅灰工程底色（Editor / Build it 画布基底） |
| `--cds-surface-1` / `--cds-surface-panel` | `#ffffff` | 左侧对话栏、顶栏容器、独立卡片底色 |
| `--cds-surface-popover` | `#ffffff` | 悬浮胶囊、下拉菜单、右侧 Parts/Steps 抽屉、居中 Modal |
| `--cds-surface-sidebar` | `#fafafa` | 左侧历史导航侧边栏（展开态） |
| `--cds-bg-editor-canvas` | `#ececec` | 辅助画布底色 / 打印床外围垫底 |
| `--cds-backdrop` | `rgba(0, 0, 0, 0.40)` (`#0006`) | Modal 弹窗（Settings / How to print / Share）遮罩层 |

#### 中性灰阶与透明墨水阶梯
| Token | 色值 | 典型场景 |
|---|---|---|
| `--cds-text-primary` | `#000000e6` (90% 黑) | 主正文、按钮标题、零件名、对话框标题 |
| `--cds-text-secondary` | `#00000099` (`#0009`, 60% 黑) | 次级说明、操作类型标签（`Extrude/Cut/Fillet`）、时间戳 |
| `--cds-text-muted` | `#00000077` (`#0007`, 47% 黑) | 禁用态文字、快捷键提示、免责声明、特征序号 `1..20` |
| `--cds-solid-primary` | `#0b0b0b` | 深色主按钮背景（`Copy list`、`Download`、`Done`、`Send all`）、Tooltip 底色 |
| `--cds-fill-primary` | `#191919` / hover `#3c3c3c` | 强调型实心黑色按钮 |
| `--cds-fill-secondary` | `#0000000d` (5% 黑) / hover `#00000013` (7.5% 黑) | 次级按钮、分段控件轨道（`--cds-segmented-control-track`）、用户消息气泡 |
| `--cds-fill-ghost-hover` | `#0000000d` (5% 黑) | 图标按钮 / 列表行悬浮态 |
| `--cds-fill-ghost-selected` | `#0000001a` (10% 黑) | 选中态 Tab（`Editor`/`Steps`）、展开态按钮 |
| `--cds-alpha-1` ~ `--cds-alpha-5` | `hsl(from #0b0b0b h s l / 5%, 10%, 20%, 35%, 50%)` | 滑块轨道 (`10%`)、滑块填充 (`20%`)、开关轨道 (`20%`)、滚轮条 (`35%`) |

#### 语义角色色与状态高亮色
| 语义组 | 主填充 Fill | Hover / 深色文字 | 浅色背景 Tint | 边框 Border | 核心用途 |
|---|---|---|---|---|---|
| **Accent（CAD 蓝）** | `#257de0` | `#2370cd` / `#1757ac` | `#e7f2fc` (`12%`) | `color-mix(#257de0 22.2%, transparent)` | 选中模式（`Select`、`Measure`、`Section`、`X-Ray`、`Change` 激活态）、尺寸标尺、Blueprint 模式基准色、焦点环 |
| **Agent / Clay（暖陶橙）** | `#d97757` | `#ba5b3c` / `#90370f` | `#d25f2524` (`14%`) | `#d97757` | Following Agent 视口发光边框、Agent 光标与浮标、Artifact 摘要卡片底色（`#f9ece7` / `#f7e6dd`） |
| **Success（安全绿）** | `#10a122` | `#008a17` / `#006c10` | `color-mix(#10a122 14%, transparent)` | `color-mix(#10a122 25.6%, transparent)` | 仿真通过、参数验证通过、已复制 Toast |
| **Warning（警告琥珀）** | `#fbb315` | `#e49c06` / `#895902` | `#fbb3151f` (`12%`) | `#bf8004` | 评论批注高亮、壁厚/倾倒风险提示 |
| **Danger（错误红）** | `#c83839` | `#b62e30` / `#a42528` | `#dc3c3d1f` (`12%`) | `color-mix(#dc3c3d 22.2%, transparent)` | 删除操作、物理碰撞/失效警告、表单校验失败 |
| **3D 网格坐标轴色** | X 轴 `#e88c7d`（柔红） | Y 轴 `#7ab88f`（柔绿） | 主网格线 `#00000010` / 细网格 `#00000008` | — | 3D 视口地面参考网格 |

---

### 2.2 Hairline 边框、焦点环、阴影与圆角

| 类别 | Token | 精确定义 | 视觉规范 |
|---|---|---|---|
| **Hairline 边框** | `--cds-border` | `#00000014` (`rgba(0,0,0,0.08)`) | 全局 1px 极细分割线（面板分割、列表隔线、胶囊外框） |
| **强边界线** | `--cds-border-line` / `--cds-border-strong` | `rgba(0,0,0,0.12)` / `rgba(11,11,11,0.20)` | 表单输入框外框、悬浮胶囊外环 `--bar-edge-color` |
| **复合胶囊环** | `--bar-ring` | `0 0 0 1px rgba(0,0,0,0.12)` | 悬浮工具条外轮廓发丝线，避免纯阴影在浅白背景糊边 |
| **悬浮阴影（Popover）** | `--cds-shadow-popover` | `0 8px 24px #0000001f, 0 2px 6px #00000014` | 所有下拉菜单、右侧抽屉、底部工具栏、Modal 弹窗 |
| **浅层阴影（Sm / Md）** | `--cds-shadow-sm` / `--cds-shadow-md` | `0 1px 2px rgba(11,11,11,.06), 0 2px 8px rgba(11,11,11,.08)` | 分段按钮激活滑块、浮起卡片、快捷键胶囊 |
| **键盘焦点光晕** | `--cds-focus-shadow` | `inset 0 0 0 1px #f9f9f9, 0 0 0 1px #257de0, 0 0 0 4px rgba(37,125,224,0.12)` | `:focus-visible` 多阶柔光蓝环（无障碍必配） |
| **圆角体系** | `--cds-radius` | `8px` (`0.5rem`) | 标准按钮、菜单项、下拉面板、卡片内部块 |
| **大卡片/弹窗圆角** | `--cds-radius-composer` / `rounded-card` | `14px`（输入框/问题卡片）/ `12px`（抽屉与 Modal） | Settings 弹窗、Parts/Steps 抽屉、非阻塞问题卡 |
| **胶囊/小控件圆角** | `--bar-chip-round` / `--cds-checkbox-radius` | `10px`（工具栏胶囊外框）/ `5px`（复选框）/ `9999px`（纯圆药丸按钮） | 悬浮工具条、尺寸读数标签、状态药丸 |

---

### 2.3 字体排版与可读性规范

- **UI 无衬线栈（`--cds-font-sans`）**：`"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`（开源替代专有 `Provider-A Interface`，保持几何比例与高 x-height 一致）。
- **等宽数值栈（`--cds-font-mono`）**：`"SF Mono", "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace`（必须启用 `font-variant-numeric: tabular-nums` 用于 `mm` 尺寸、角度 `°`、克重 `g`、剖切偏置、版本序号与快捷键）。

| 语义层级 | 字号 (`font-size`) | 行高 (`line-height`) | 字重 (`font-weight`) | 典型应用 |
|---|---|---|---|---|
| **Caption** | `12px` (`0.75rem`) | `17px` (`1.0625rem`) | `400` / `500` | 零件特征类型、快捷键徽章、免责声明、尺寸浮标 |
| **Footnote** | `13px` (`0.8125rem`) | `17px` (`1.0625rem`) | `435` (control) / `500` | 工具栏按钮文字、下拉菜单项、零件树行项、版本号 `v3` |
| **Code / Numeric** | `13px` (`0.8125rem`) | `19px` (`1.1875rem`) | `400` / `500` | 剖切输入框 `0 mm`、总尺寸 `96.0 × 175.0 × 148.2 mm` |
| **Body** | `14px` (`0.875rem`) | `20px` (`1.25rem`) | `400` / `520` (header) | Modal 副标题、问题卡片选项、Build 步骤正文 |
| **Prose** | `15px` (`0.9375rem`) | `21px` (`1.3125rem`) | `400` | 左侧对话栏正文与工程分析说明 |
| **Heading** | `15px` (`0.9375rem`) | `20px` (`1.25rem`) | `580` / `600` | Settings 弹窗标题、抽屉标题（`Version history`、`How to print`） |
| **Title** | `22px` (`1.375rem`) | `28px` (`1.75rem`) | `600` | 独立引导页主标题 |

---

### 2.4 图标尺寸、控件高度与自定义 CAD 光标

| 维度 | 精确规格 | 说明 |
|---|---|---|
| **标准控件高度** | `--cds-h-control: 28px` (`1.75rem`) | 顶栏 Tab、Corner Bar 按钮、Foot Bar 按钮、下拉菜单行高均为 `28px` |
| **紧凑/大号控件** | `xs: 24px` / `nested: 22px` / `lg: 40px` | `40px` 用于 Build it 左右切换步骤圆形按钮（`Previous / Next step`） |
| **图标尺寸** | 标准 `16px × 16px`（容器 `20px` `--cds-icon`），线宽 `1.5px–1.75px`，`stroke-linecap: round; stroke-linejoin: round` | 保证与 13px 按钮文字视觉重心对齐 |
| **Split Button 下拉箭头区** | 主按钮 `28×28px` + 紧邻箭头区 `14×28px`（如 `Select` + `▾`、`Reset` + `▾`、`Comment` + `▾`） | 共用外圆角，悬停联动高亮 |
| **CAD 专属光标** | `--orbit-cursor`（32×32 旋转环箭头）、`--pan-cursor`（24×24 四向十字箭头）、`--pick-or-pan-cursor`（箭头+四向复合）、`crosshair`（量测与圈选） | 通过内联 Data-URI SVG 实现，附带白色外描边以适配浅/深模型表面 |

---

### 2.5 两种全局视口覆层态（Visual Mode Overlays）

#### 1. Blueprint 模式（`Edit by hand` 手动编辑态）
- **DOM 状态钩子**：`document.documentElement.setAttribute("data-by-hand", "")`
- **背景着色 Token**：`--by-hand-tint: color-mix(in srgb, #257de0 13%, #f9f9f9)`（等效实色 **`#dde9f6`**，清透工程蓝图质感），地面网格切换为蓝色系网格线 `rgba(37, 125, 224, 0.16)`。
- **视口外框**：`inset: 0`，内侧 `2px solid #257de0` 蓝框（无圆角紧贴工作台边缘）。
- **顶部状态胶囊**：居中紧贴顶栏下方，`background: #257de0`，圆角 `0 0 8px 8px`，文字 `#ffffff` 显示 `Editing by hand` + 右侧内嵌半透明按钮 `Done`（若有未提交草图则切换为 `Cancel`）。
- **底部栏替换**：原 `Select ▾ | Measure | Edit by hand | Change` 原地替换为草图工具胶囊：`Select ▾ | Measure | Rectangle (R) | Circle (O) | Line (L) | Done（深黑实心按钮）`。

#### 2. Following Agent 橙色发光边框（AI 实时操作态）
- **DOM 状态钩子**：`.mc-follow[data-framed]` + `.following-agent`（原始类名 `.following-claude`）
- **边界高亮 Token**：`--mc-follow: var(--cds-clay)`（**`#d97757`**），`outline: 2px solid #d97757; outline-offset: -2px;` + 轻微内发光 `box-shadow: inset 0 0 18px rgba(217, 119, 87, 0.14)`，进入动画 `.16s ease-out`。
- **顶部跟随胶囊**：居中紧贴顶栏下方，`background: #ba5b3c`（深陶橙），圆角 `0 0 8px 8px`，白字 `Following open3dbuilds` + 右侧内嵌 `Stop` 按钮（点击后解绑视角跟随，用户接管自由旋转，边框切回静止或淡出）。
- **视口内虚拟光标与浮标**：暖橙色实心指针 + 右下跟随药丸标签（`background: #c85f33; color: #fff; border-radius: 999px; font-size: 12px`），实时播报当前动作（如 `Placing the angle notches`、`Looking inside the cable path`、`Weighing it to see when it tips`），并在模型目标区域绘制暖橙脉动圆环或线框高亮。
- **完成态**：Agent 结束后 `--mc-follow` 降级为 `--cds-gray-400` (`#878787`) 并在 `1.2s` 后平滑淡出。

---

### 2.6 动效时长与缓动曲线

| Token | 数值 | 适用场景 |
|---|---|---|
| `--cds-dur-fast` | `60ms` | 按钮 hover、图标色切换、链接下划线 |
| `--cds-dur-snap` | `120ms` | 下拉菜单展开、胶囊状态翻转、Tooltip 出现 |
| `--cds-dur-base` | `200ms` | 分段控件滑块滑动、复选框/开关、抽屉内容切换 |
| `--cds-dur-sheet` | `300ms` | 右侧 Parts/Steps/Version 抽屉滑入与 Modal 进出场 |
| `--cds-dur-slow` / `--pace` | `440ms–450ms` | 3D 相机视角插值、爆炸图展开、模式切换过渡 |
| `--cds-ease-snap` | `cubic-bezier(.32, .72, 0, 1)` | 绝大多数 UI 位移与弹层（iOS 级阻尼急停） |
| `--cds-ease-overshoot` | `cubic-bezier(.34, 1.3, .64, 1)` | 气泡提示、Toast 与状态徽章弹出 |

---

## 三、全量按钮、下拉菜单、抽屉与弹窗交互规范总表

> 下表覆盖 `open3dbuilds` 全部 7 大区域、60+ 交互节点。所有快捷键均区分输入态（在文本输入框聚焦时不触发单键快捷键）。

### A. 顶部工作台导航栏（Top Mode & Collaboration Bar）

| 控件/菜单项 | 位置与类型 | 快捷键 | 交互与状态流转（State Transitions） | 空态 / 加载态 / 错误态（Empty / Loading / Error） |
|---|---|---|---|---|
| **Editor** | 顶栏左侧 · 分段按钮 (`83×28px`) | — | 切换至 3D CAD 编辑主视图；激活态白底+轻阴影+深色文字；自动还原上次相机视角与工具状态 | 首次生成中显示橙色线框预览 + `Following open3dbuilds`；无几何体时显示空工程网格 |
| **Try it** | 顶栏左侧 · 分段按钮 (`78×28px`) | — | 切换至物理/场景仿真视图（书桌环境+可交互道具+底部场景控制器）；退出 Edit by hand / Section 等编辑态 | 未生成 `try_it.tab` 时提示 `Adding your design...` 加载药丸；物理引擎报错时显示回退静态预览 + 重试按钮 |
| **Build it** | 顶栏左侧 · 分段按钮 (`89×28px`) | — | 切换至制造与装配指导视图（切割垫+打印床+右侧 Steps/Parts 抽屉+底部步骤播放器） | 未生成 `build_it.tab` 时显示步骤构建骨架屏；无打印件时隐藏打印床切换 |
| **New view (`+`)** | 顶栏左侧 · 图标按钮 (`28×28px`) | — | 点击展开 `211px` 宽下拉菜单，含 3 项：<br>1. `Try it`（副标：`Add another scenario`）→ 向对话发送新建测试场景指令<br>2. `Build it`（副标：`Add another way to build it`）→ 新建工艺方案（如 CNC/激光切割/SLS）<br>3. `Something else…`（副标：`Describe it to open3dbuilds`）→ 聚焦左侧输入框并预置自定义视图上下文 | 模型处于 v0 生成中时菜单项置灰并 Tooltip 提示 `Wait for the first version.` |
| **`vN` Version history** | 顶栏右侧 · 胶囊按钮 (`36×28px`) | — | 点击切换右侧 `Version history` 抽屉（宽 `288px`）；选中历史版本（如 `v1`、`v2`）时顶部弹出 `Comparing...` 药丸，底部切换为只读栏 `View only | Back to editing`，3D 视口实时回放该版本几何与参数差异（Diff） | 仅 1 个版本时仅展示 `v1 (Current)`；加载历史快照时按钮内旋加载环；快照损坏时提示 `Snapshot unavailable` |
| **Comment（主按钮）** | 顶栏右侧 · Split 图标按钮 (`28×28px`) | `C` | 进入评论打点模式（顶部提示 `Click to pin a comment` 或 `Click to pin, or drag to draw`）；点击 3D 表面锚定黄色批注针并弹出评论输入框 | 只读权限时不可新建评论；已有未解决评论时按钮右上角显示蓝/橙圆点徽章 |
| **More comment options (`▾`)** | 顶栏右侧 · Split 箭头 (`14×28px`) | — | 展开评论过滤菜单：`Show all comments` / `Hide resolved` / `Hide comments on canvas` | 无任何评论时菜单内展示空态提示 `No comments yet` |
| **Share** | 顶栏右侧 · 图标+文字按钮 (`75×28px`) | — | 弹出居中 `Share` 弹窗：查看权限切换（`Only you` / `Anyone with link can view` / `Can edit`）、一键 `Copy link`、嵌入代码（Embed）切换 | 离线/本地模式显示 `Local draft — export package to share`；复制成功触发底部 Toast `Link copied` |

---

### B. Editor 右上角视口控制胶囊（Corner Bar）

| 控件/菜单项 | 位置与类型 | 快捷键 | 交互与状态流转（State Transitions） | 空态 / 加载态 / 错误态 |
|---|---|---|---|---|
| **Reset** | Corner Bar 最左 · Split 按钮 (`55×28px`) | `0` | 平滑插值（`440ms`）重置相机回默认轴测视角，同时在已旋转/缩放/爆炸状态下显现（初始完美视角下可自动收起或置灰） | 处于初始视角时点击无抖动 |
| **Pose and view options (`▾`)** | 紧邻 Reset · Split 箭头 (`14×28px`) | — | 展开菜单：`Reset view (0)`、`Fit (F)`、`Reset pose`（复位可动关节）、`Save this view`（保存至 Saved views）、`Save pose` | 无可动关节的模型隐藏 `Reset pose` / `Save pose` |
| **Views（立方体图标）** | Corner Bar · 图标按钮 (`28×28px`) | `1`~`7`, `4`, `F` | 展开 `Views` 浮层：顶部 `Home (4)` 与 `Fit (F)` 行、`Keep cube` 开关（决定是否常驻角落交互式 ViewCube）、6 正交视图网格（`Front 1` / `Top 2` / `Right 3` / `Back 5` / `Left 6` / `Bottom 7`）、`Saved views` 列表 | 无已保存视图时隐藏 `Saved views` 分组；点击任意面平滑过渡相机 |
| **Explode（爆炸图图标）** | Corner Bar · 图标按钮 (`28×28px`) | `Shift+E` | 单击在 `0%` 与 `65%` 之间切换爆炸展开；悬停/展开浮层内含 `Amount` 滑块（`0%–100%`）与百分比读数；支持直接按住按钮垂直拖拽微调爆炸距离 | 零件数 `< 2` 时按钮禁用，Tooltip 显示 `Needs 2 parts` |
| **Section（剖切圆图标）** | Corner Bar · 图标按钮 (`28×28px`) | `X` | 激活态蓝底蓝图标；展开剖切控制：视口中出现蓝色剖切框+双向拖拽箭头+顶部偏置数值输入框（如 `0 mm`）；底部工具栏临时切换为 `Click where to cut | X | Y | Z | Flip | Done`；实时裁切 3D 网格并对截面填充斜线阴影（Hatch），被裁半侧以幽灵线框保留 | 空场景禁用并提示 `Needs a part`；切面超出包围盒时自动 clamp 至最大/最小边界 |
| **Display（圆球渲染图标）** | Corner Bar · 图标按钮 (`28×28px`) | `Shift+T` | 展开显示浮层：`Solid` vs `Transparent (X-Ray)` 单选切换（`Shift+T` 快捷切 X-Ray 透视内部结构与销孔）、`Show edges` 边线开关、`Floor grid` 地面网格开关 | X-Ray 开启时按钮高亮蓝圈，零件透明度降至 `~0.28` 并增强内部隐藏边线渲染 |
| **Parts（零件树按钮）** | Corner Bar 最右 · 文字按钮 (`50×28px`) | — | 激活态蓝框高亮，展开右侧 `288px` 悬浮 `Parts` 抽屉：<br>1. 顶层零件列表（颜色块 + 名称 + 数量如 `×2` + 材料 `PLA` + 眼睛显隐切换）<br>2. 点击展开该零件的**参数化特征树**（如 `Base` 的 `1 Slab [Extrude]` … `20 Angle marks [Cut]`，点击特征高亮对应几何区域）<br>3. 悬浮零件行高亮 3D 模型，右键/菜单支持 `Hide part (H)`、`Isolate (I)`、`Zoom to selection (Z)`<br>4. 底部统计栏：`Total weight`、`Overall size`、`Units (Metric ▾ / Imperial)` | 单个零件超过 15 个特征时内部平滑滚动并顶部吸顶；全部零件隐藏时视口居中提示 `All parts hidden` + `Show all (Shift+H)` 按钮 |

---

### C. Editor 底部交互胶囊（Foot Bar）

| 控件/菜单项 | 位置与类型 | 快捷键 | 交互与状态流转（State Transitions） | 空态 / 加载态 / 错误态 |
|---|---|---|---|---|
| **Select（指针主按钮）** | Foot Bar 最左 · Split 图标按钮 (`28×28px`) | `V` / `Esc` | 默认选中态（浅蓝底 `#e7f2fc` + 蓝指针 `#257de0`）；单击选中零件/面/边，拖拽画布旋转视角（`Drag to rotate`），`Shift + drag` 平移 | `Esc` 可从任何工具瞬间退回 `Select` 态 |
| **Pointer tools (`▾`)** | 紧邻 Select · Split 箭头 (`14×28px`) | — | 展开 `209px` 菜单：<br>1. `Select`（副标：`Drag to rotate`）<br>2. `Pan`（副标：`Shift + drag`）<br>3. `Zoom to box`（框选放大区域）<br>4. 分割线 + `Settings`（打开设置弹窗） | 选择 `Pan` 或 `Zoom to box` 后，主按钮图标同步切换，光标变为 `--pan-cursor` 或 `crosshair` |
| **Measure（直尺图标）** | Foot Bar · 图标按钮 (`28×28px`) | `M` | 激活态蓝底高亮；顶部浮现提示 `Click edges or faces to measure`；3D 视口立即叠加外包围盒蓝虚线与三轴蓝色尺寸标尺胶囊（宽/深/高 `mm`）；依次点击两个零件或两点后提示变为 `Now click another` 并拉出点对点实时距离标注线（支持 Metric/Imperial 联动） | 未选第二点时只展示整体包围盒尺寸；点击空白处清除当前测距点 |
| **Edit by hand（节点图标）** | Foot Bar · 图标按钮 (`28×28px`) | `E` | 进入 **Blueprint 手动编辑模式**（整块画布切浅蓝 `#dde9f6` + 蓝框 + 顶 `Editing by hand · Done`）；底部栏原地变为草图工具集：`Select (V)`、`Measure (M)`、`Rectangle (R)`、`Circle (O)`、`Line (L)`、`Done`；支持在 3D 网格平面直接绘制矩形/圆/直线草图轮廓并生成尺寸标注 | 只读权限时禁用并提示 `Only editors can change this design.`；有未完成草图点击 `Cancel` 弹出放弃确认 |
| **Change（气泡+文字）** | Foot Bar 最右 · 按钮 (`89×28px`) | — | 激活态蓝底高亮；顶部浮现提示 `Click or circle what to change`；用户可直接在 3D 画布上**点击零件或手绘蓝线圈选区域**，松手后在圈选处弹出悬浮修改输入框，输入修改意图并提交即同步写入左侧 Chat 并触发 Agent 更新模型 | 再次点击 `Change` 或按 `Esc` 退出圈选态并清除未发送标记；空内容提交按钮禁用 |
| **Give feedback** | 底部免责行 · 文本按钮 | — | 打开反馈弹窗或将当前设计诊断信息附带至反馈表单 | 提交后 Toast 提示 `Thanks for your feedback` |

---

### D. `Settings` 设置弹窗（`620 × 448px` 居中 Modal）

| 区域/控件 | 类型 | 快捷键 / 默认值 | 交互与状态流转 | 空态 / 异常态 |
|---|---|---|---|---|
| **顶部 Tab 栏** | 居中分段控件 | `General`（默认） / `Shortcuts` | 切换「操控与单位设置」页与「完整快捷键表」页；右上角 `×` 或按 `Esc` 或点击遮罩关闭 | 关闭时自动持久化至 `localStorage["cad-settings"]` |
| **设备切换（Trackpad / Mouse）** | 左对齐下划线 Tab | `Trackpad`（默认） | 切换下方 3 张可视化手势动图卡片（`Rotate` / `Pan` / `Zoom`）的图例与文案，实时反映当前所选 CAD 预设 | 触控板无中键映射，自动替换为双指滑动/捏合说明 |
| **3 张手势说明卡** | 3 列等宽卡片 | 随设备+预设联动 | 展示微型 3D 线框立方体 + 交互示意（如 Trackpad Default：`Click and drag or Shift + swipe` 旋转、`Two-finger swipe or Shift + drag` 平移、`Pinch` 缩放） | 切换预设时卡片内容瞬间刷新，无布局抖动 |
| **Controls（CAD 操控预设）** | 5 选 1 水平分段器 | `Default`（默认） | 可选 5 套工业标准预设：<br>• **Default**：`mouse: default, scroll: orbit`（左键拖拽旋转，滚轮缩放/双指轨道）<br>• **Onshape**：`mouse: default, scroll: zoom`（右键旋转，中键平移，滚轮缩放）<br>• **SolidWorks**：`mouse: ctrlPans, scroll: zoom`（中键旋转，`Ctrl + 中键` 平移，滚轮缩放）<br>• **NX**：`mouse: shiftPans, scroll: zoom`（中键旋转，`Shift + 中键` 平移，滚轮缩放）<br>• **CATIA**：`mouse: chorded, scroll: zoom`（中键平移，中键+右键和弦旋转，滚轮缩放） | 选中的预设立即生效于当前 3D 视口指针事件监听 |
| **Units for this design** | 下拉选择器 (`75×28px`) | `Metric`（mm / g） | 支持切换 `Metric`（毫米/克）与 `Imperial`（英寸/盎司）；立即同步刷新 Measure 标尺、Section 偏置、Parts 统计栏与 Build 物料说明 | 仅作用于当前设计，不影响其他项目 |
| **Shortcuts Tab（快捷键表）** | 分组键值列表 + 可自定义监听 | 见下方完整映射表 | 展示全部视口/视图/编辑快捷键；点击任意键帽进入 `listening` 态等待新按键；提供 `Letter and number keys` 开关与 `Reset defaults` | 键位冲突时以红色边框高亮冲突项并拒绝覆盖；关闭字母数字键后提示需在 `All shortcuts` 开启 |

#### `open3dbuilds` 完整默认快捷键映射表（来自实测源码 `wVn` / `SW`）
| 分类 | 命令 | 默认快捷键 | 分类 | 命令 | 默认快捷键 |
|---|---|---|---|---|---|
| **基础工具** | Select | `V` | **标准视图** | Front / Top / Right | `1` / `2` / `3` |
| | Measure | `M` | | Home（默认轴测） | `4` |
| | Edit by hand | `E` | | Back / Left / Bottom | `5` / `6` / `7` |
| | Comment | `C` | | Reset view / Fit | `0` / `F` |
| | Back to Select / Cancel | `Esc` | | Zoom to selection / Look at face | `Z` / `N` |
| **检视与显隐** | Section（剖切） | `X` | **草图与编辑** | Rectangle / Fillet | `R` |
| | Explode（爆炸图） | `Shift+E` | | Circle / Line | `O` / `L` |
| | Transparency (X-Ray) | `Shift+T` | | Add force（受力测试） | `A` |
| | Hide part / Show all parts | `H` / `Shift+H` | | Details / Delete | `Enter` / `Backspace` |
| | Isolate（孤立零件） | `I` | | | |

---

### E. `Try it` 物理与场景仿真模式

| 控件/菜单项 | 位置与类型 | 快捷键 | 交互与状态流转 | 空态 / 加载态 / 错误态 |
|---|---|---|---|---|
| **Rotate** | 右上角单胶囊 (`81×28px`) | — | 切换画布交互模式：`Rotate`（拖拽自由环绕书桌视角）vs `Interact/Drag`（直接拖拽模型可动机构，如拉动手机支架调角度） | 仿真播放中点击自由旋转不中断动画 |
| **场景单选胶囊组** | 底部居中胶囊左侧 | — | 动态读取 `try_it.tab.txt` 的 `scenes[]`（如手机支架：`Change the angle`、`Tap the screen`、`See the cable`）；点击即切换对应仿真脚本并自动播放，右上角可显示实时传感器读数（如 `Tilt: 60.0°`、`Force: 2.6 N · Upright PASS`） | 场景加载中顶部显示 `Adding your design...` 药丸；无多场景时仅显示播放控制 |
| **Restart / Play-Pause** | 底部胶囊中部 (`65×28px`) | `Space` | 重置当前物理仿真至 `t = 0s` 并重新运行刚体/柔性卡扣动画 | 播放完毕后自动停留在终态帧，点击重播 |
| **Mute / Unmute** | 底部胶囊图标 (`32×32px`) | — | 开关程序化音效（卡扣清脆 `click` 声、轻敲声、桌面摩擦音） | 浏览器自动播放策略拦截时默认静音态并可一键解除 |
| **Change** | 底部胶囊最右 (`89×28px`) | — | 与 Editor 一致，允许在仿真发现问题时直接圈选位置并反馈给 Agent（如“75° 档位太容易后翻”） | 同 Editor `Change` |

---

### F. `Build it` 制造、打印与装配模式

| 控件/菜单项 | 位置与类型 | 快捷键 | 交互与状态流转 | 空态 / 加载态 / 错误态 |
|---|---|---|---|---|
| **Steps / Parts 分段切换** | 右上角胶囊 (`146×28px`) | — | 切换右侧抽屉内容：`Steps`（工具+采购清单+制造导出+分步装配指南）vs `Parts`（制造工艺分组+单件清单+打印床排版） | 默认打开 `Steps`；切换时保持当前相机距离平稳过渡 |
| **Tools `N`** | `Steps` 抽屉顶部折叠行 | — | 展开/收起所需工具清单（如 `Craft knife`、`3D 打印机`、`斜口钳` 等） | 0 工具时隐藏该栏 |
| **What to buy (`N items`)** | `Steps` 抽屉采购卡片 | — | 展开显示所有耗材（按颜色自动汇总克重 `g`）与外购件（如 `USB-C cable`、`Stick-on rubber feet ×4`）；内置操作：<br>• `Copy list`（深黑主按钮）：复制纯文本 BOM 清单至剪贴板<br>• `List options (▾)`：下拉 `Copy list` / `Download list (.txt/.csv)`<br>• `Find where to buy`：自动向左侧 Chat 发送采购寻源指令并弹出 `Added to chat` Toast | 剪贴板权限拒绝时回退选中文本框提示手动复制 |
| **Download `▾`（4 格式导出）** | `Steps` 与 `Parts` 抽屉 · 深黑下拉按钮 (`97×28px`) | — | 展开 `233px` 宽 4 项导出菜单：<br>1. **`3MF`**（`Best for most printers, in one color`）— 含打印床排版与推荐层高/填充<br>2. **`STL`**（`No colors or settings`）— 纯三角网格合并包<br>3. **`STL for a shop`**（`A file for each piece`）— 按件拆分 ZIP，供外协加工报价<br>4. **`STEP`**（`For CAD software`）— 精确 B-Rep 实体模型，供 SolidWorks/Fusion 360 二次编辑 | 导出打包中按钮显示进度微动；生成完毕触发浏览器下载并弹出 Toast；流形校验失败时标记红色告警 |
| **How to print（弹窗）** | 文本链接按钮 → `392×433px` Modal | — | 弹出居中向导弹窗：<br>• `Printer` 下拉（`Bambu A1, P1 or X1` / `Bambu A1 mini` / `Prusa MK4` / `Prusa CORE One` / `Creality Ender-3 or K1` / `Other`）<br>• `Colors` 下拉（`All one color` / `One color per plate` / `Multi-color AMS`）<br>• 4 步切片指南（动态匹配打印机对应切片软件，如 Bambu Studio / PrusaSlicer / Creality Print）与内联 `Download 3MF` 按钮<br>• 底部操作：`Ask open3dbuilds`（带上下文回聊）+ `Done` | 零件超出所选打印机热床尺寸（如 A1 mini `180×180`）时顶部显示琥珀色超界提示 |
| **Find a shop** | 文本链接按钮 | — | 将当前制造零件引用自动注入左侧 Chat，由 Agent 匹配本地/线上 3D 打印或 CNC 加工店，右下角弹出 `Added to chat` 悬浮通知（`185×44px`） | 网络不可用时提示导出 `STL for a shop` 手动上传 |
| **Put it together（步骤列表）** | `Steps` 抽屉下部可滚动列表 | `←` / `→` | 列出编号 `1..N` 装配步骤；点击任意步立即高亮卡片、展开详细装配注意事项（如方向、涂胶点、压装力度），并同步驱动 3D 切割垫视口播放该步装配拆解/合拢动画 | 步骤展开时自动滚动至视野居中 |
| **View bed（打印床视图）** | `Parts` 抽屉头部按钮 (`80×28px`) | — | 激活后 3D 视口从切割垫切换为对应机型的 3D 打印热床（带 `256×256 mm` 网格与按色分盘布局），展示各零件平铺打印姿态与支撑提示；点击任一零件行在热床上高亮对应工件 | 超出一盘时显示 `Plate 1 / Plate 2` 分盘切换胶囊 |
| **底部步骤播放器** | 视口底部居中悬浮条 | `←` / `→` / `Space` | 含当前步骤标题 `Step K of N` + 左右 `40×40px` 步进箭头 + 底部胶囊（`Play/Pause` + 分段进度条 Scrubber + `Mute/Unmute` + `Change`） | 第 1 步禁用 `Previous`；末步播放完毕自动切换为重播图标 |

---

### G. 左侧对话栏与非阻塞提问卡片（Chat & Non-Blocking Question Card）

| 控件/模块 | 位置与类型 | 快捷键 | 交互与状态流转 | 空态 / 加载态 / 错误态 |
|---|---|---|---|---|
| **Non-blocking Question Card** | 对话流内嵌入式圆角白卡（`radius: 14px`，1px 边框） | `A`~`E` / `←` `→` / `Enter` | **核心差异化交互**：Agent 在后台持续并行建构 3D 模型的同时弹出 2 个澄清问题（如 `Which 3D printer will you use?`、`Will the phone sit on the stand in a case?`），卡片内含默认推荐项标注 `(my guess)`；支持翻页 `< 1 of 2 >`、点击选项或按字母键选择、自定义输入 `Something else` + 语音图标、`Skip`（沿用默认猜测）与 `Send all`；提交后原卡片折叠为紧凑问答摘要卡，Agent 在不中断当前轮次的前提下增量更新参数 | 未回答期间 3D 视口完全可交互不锁死；超时或跳过时自动采纳 `(my guess)` 并明确标注在摘要里 |
| **Artifact 摘要卡片** | 消息流内浅暖橙卡 (`#f9ece7`) | — | 显示 3D 图标 + 设计标题 + `3D Builds · Only you` + 快捷分享图标；点击将右侧工作台定位至该 Artifact 对应版本 | 更新中显示状态行 `Updating artifact data 24s · 4 agents >`（可点击展开查看各子 Agent 轨迹） |
| **快捷建议胶囊（Suggestions）** | 输入框上方水平胶囊行 | — | 依据当前所处 Tab 动态变化（Editor：`Try it` / `Take it apart` / `See more ideas`；Build it：`Try it` / `Get the print file` / `Explain this build plan`）；点击直接触发对应动作或发送消息 | 流式生成中自动隐藏或淡化 |
| **消息输入框（Composer）** | 左侧底栏固定区 (`radius: 14px`) | `Enter` 发送 / `Shift+Enter` 换行 | 左侧 `+` 上传参考图/文件；输入框占位 `Reply` 或 `Or reply directly...`；右侧语音输入 + 发送/停止实心黑圆按钮 | Agent 运行中发送按钮变为方形 `Stop` 停止按钮；支持在生成途中随时插话纠偏 |

---

## 四、工程落地自检清单（交付 1:1 原型与生产代码必检）

1. **零私有品牌残留**：全局 UI 文本、图标、样式类、快捷键说明、导出向导与模拟对话严格使用 **`open3dbuilds`** 品牌，不出现任何第三方私有模型/品牌名或个人账号信息。
2. **亮色发丝线美学**：绝不使用厚重深灰边框或粗糙渐变；依靠 `#ffffff` 悬浮卡片 + `#f9f9f9` 工程视口 + `1px #00000014` 发丝线 + `--cds-shadow-popover` 建立轻盈精密的工业设计软件质感。
3. **数值等宽与单位联动**：所有 `mm` / `in`、`g` / `oz`、`°` 数值强制 `tabular-nums`，切换 `Metric / Imperial` 必须同时更新 `Parts` 抽屉、`Measure` 标尺、`Section` 偏置与 `Settings`。
4. **双覆层视觉互斥**：`Blueprint`（蓝色边框+浅蓝画布）与 `Following open3dbuilds`（暖橙边框+Agent 光标）互不重叠，用户接管手动编辑时自动隐藏 Agent 跟随框。
5. **非阻塞并发体验**：左侧问题卡片的回答、跳题、发送全程不冻结右侧 3D 视口的旋转、缩放、剖切与爆炸操作。
