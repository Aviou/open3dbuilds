<div align="center"><a name="readme-top"></a>

<a href="https://open3dbuilds.com">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/banner-night.webp">
    <source media="(prefers-color-scheme: light)" srcset="docs/media/banner-day.webp">
    <img src="docs/media/banner-day.webp" width="960" alt="open3dbuilds — 免费开源的 Claude 3D Builds 浏览器平替：AI Text-to-CAD、Replicad B-Rep、MuJoCo 物理与 28 款 FDM 打印机">
  </picture>
</a>

# open3dbuilds

### 说得出来，就打得出来。

**免费开源、支持任意模型的 Claude 3D Builds 浏览器平替 —— AI Text-to-CAD、6 自由度 MuJoCo 物理沙盒与 FDM 制造工作台。**<br/>
几何由 Replicad（OpenCASCADE）+ Manifold-3D 的 WebAssembly 内核实打实算出来，<br/>
在 MuJoCo 里做物理验证，对照 28 台真实打印机检查，再导出 3MF、STL、STEP AP242、1:1 模板、MP4 视频或离线工具包。

[![CI](https://github.com/open3dbuilds/open3dbuilds/actions/workflows/ci.yml/badge.svg)](https://github.com/open3dbuilds/open3dbuilds/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-16191d?style=flat)](LICENSE)
[![Next.js 15](https://img.shields.io/badge/Next.js-15-16191d?style=flat&logo=next.js&logoColor=white)](https://nextjs.org)
[![Three.js / R3F](https://img.shields.io/badge/Three.js-R3F-2563eb?style=flat&logo=threedotjs&logoColor=white)](https://threejs.org)
[![Replicad + Manifold-3D](https://img.shields.io/badge/CAD-Replicad_%2B_Manifold--3D-d97757?style=flat)](https://replicad.xyz)
[![MuJoCo WASM](https://img.shields.io/badge/Physics-MuJoCo_WASM-16191d?style=flat)](https://mujoco.org)
[![18 AI Providers](https://img.shields.io/badge/AI_Providers-18_BYOK-2563eb?style=flat)](#2-byok-ai-配置18-家服务商)
[![No account](https://img.shields.io/badge/account-not_required-10a122?style=flat)](#1-快速开始)

**[在线体验](https://open3dbuilds.com)** &nbsp;·&nbsp; **[对比 Claude 3D Builds](https://open3dbuilds.com/claude-3d-builds-alternative)** &nbsp;·&nbsp; **[快速开始](#1-快速开始)** &nbsp;·&nbsp; **[BYOK 配置](#2-byok-ai-配置18-家服务商)** &nbsp;·&nbsp; **[图解流程](#3-图解完整流程)** &nbsp;·&nbsp; **[架构](#4-架构与技术栈)** &nbsp;·&nbsp; [English](README.md) · **简体中文**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fopen3dbuilds%2Fopen3dbuilds&project-name=open3dbuilds&repository-name=open3dbuilds)

<br/>

<a href="https://open3dbuilds.com"><img src="docs/media/showcase.webp" width="880" alt="open3dbuilds — 60fps 交互实操演示：提示词生成 3D CAD、3D Pin 批注、MuJoCo 物理、28 款打印机、应力分析与离线 kit.zip"></a>

<sub>[▶ 观看 60fps 有声高清 WebM 完整版（3.1 MB）](docs/media/showcase.webm?raw=true) &nbsp;·&nbsp; 独立开源项目，与 Anthropic 或 Claude 无关。</sub>

</div>

---

## 为什么做 open3dbuilds

**Claude 3D Builds** 让大家看到了对话式 AI CAD 的样子——用自然语言描述零件、调参数、做测试、直接发去 3D 打印。我们做 **open3dbuilds**，就是为了让这套完整的 **AI Text-to-CAD** 工作流跑在一个**零安装、开源、免登录的浏览器工作台**里，自由接你手上已有的任意大模型或本地 Ollama，不被单一厂商锁定。

用一句话描述一个零件，得到的是**真正的参数化实体**——不是不可编辑的网格团，也不是渲染图。实时 CSG 布尔运算（`add` / `subtract` / `intersect`、2D 拉伸/旋转与 TPMS 螺旋晶格）在浏览器中由 **Manifold-3D WebAssembly** 求值，**Replicad（OpenCASCADE WASM）** 驱动内置沙盒 B-Rep 代码编辑器（带自适应圆角回退）与原生解析 STEP AP242 导入导出，因此每个实体都水密、每个尺寸都是毫米、每份导出都能直接拿去制造。

它和常见的「AI 3D」演示有四点不同：

- **真参数化 + B-Rep 内核，直接在浏览器里跑。** 拖动滑块带零延迟仿射预览，需要精确 OpenCASCADE 圆角/放样时切到沙盒 **Replicad JS 代码编辑器**；支持双层 `⌘Z` / `⇧⌘Z` 撤销重做，并在浏览器 **IndexedDB** 里保存无限多项目（支持 `.o3d.json` 整库备份与恢复）。
- **指着几何改图，不用写小作文。** **三维标注编辑（Pin-to-Edit）** 自动记录精确毫米坐标、朝外法线及识别出的 B-Rep 语义特征（孔径、圆柱轴线、主平面），多轮对话自动区分问答与局部补丁修改。
- **密钥永远不离开你的设备。** 零账号、零服务端存储。自带 **18 家服务商**的 API Key（或本地 Ollama / LM Studio / vLLM），只保存在浏览器 `localStorage` 中随请求头转发。所有不需要大模型的功能——范例、滑块、Replicad 代码编辑器、物理、打印检查、导入与全部导出——**完全不需要密钥**。
- **一路做到打印热床。** 对照 **28 台真实 FDM 打印机**与切刀禁入区做检查，覆盖浮空岛 / 悬垂 / 薄壁 / `<0.25 mm` 配合间隙等 DFM 检查，把 **SpoolmanDB** 真实耗材色卡写入 3MF `<basematerials>`，提供带自定义铰链与静态倾覆裕度检测的 **MuJoCo WASM** 物理沙盒及 **MP4** 录制、1:1 等比模板，以及零依赖的离线 `kit.zip`。

---

## 横向对比

**open3dbuilds** vs **Claude 3D Builds** vs **Open Maker** 横向对比快照（2026 年 12 月）。完整对比与常见问答见 [open3dbuilds.com/claude-3d-builds-alternative](https://open3dbuilds.com/claude-3d-builds-alternative)。

| 能力维度 | **open3dbuilds** | Claude 3D Builds | Open Maker |
| --- | :---: | :---: | :---: |
| **开源协议 & 私有部署** | **MIT 开源** | 闭源 / Anthropic | AGPL-3.0 开源 |
| **零安装浏览器工作台** | **是**（`open3dbuilds.com`） | 是（Web） | 桌面应用（Electron） |
| **多模型 BYOK（18+ 服务商含 DeepSeek / Ollama）** | **是（纯浏览器本地）** | 仅 Claude | Anthropic / OpenAI / 自定义 |
| **免登录 / 服务端 0 存密钥** | **是** | 需登录账号 | 本地应用 |
| **双几何内核（Manifold-3D + Replicad B-Rep）** | **是 + 内置 JS 代码编辑器** | 自研闭源 | Replicad (OpenCASCADE) |
| **3D Pin-to-Edit（坐标 + 法线 + 孔/面语义拾取）** | **是** | 仅聊天 | 面/边拾取 |
| **MuJoCo 6 自由度物理沙盒与倾覆校验** | **是（支持 MP4 录制）** | 是 | 无 |
| **28 款 FDM 打印机 + 禁打区 & DFM 检查** | **是（含 SpoolmanDB 3MF）** | 基础 | 基础 |
| **直接导入改图（`STL / OBJ / 3MF / STEP / SVG / DXF`）** | **是（6 种格式）** | 有限 | STEP / STL |
| **1:1 等比打印模板 & 零联网离线 `kit.zip`** | **是（内置 `file://` 查看器）** | 无 | 无 |
| **Claude Code / Codex 闭环 MCP 工具** | **是（`o3d_look/check/export`）** | 无 | 无 |

---

## 目录

1. [快速开始](#1-快速开始)
2. [BYOK AI 配置（18 家服务商）](#2-byok-ai-配置18-家服务商)
3. [图解完整流程](#3-图解完整流程)
4. [架构与技术栈](#4-架构与技术栈)
5. [导入与导出格式](#5-导入与导出格式)
6. [Agent 技能与 MCP 服务](#6-agent-技能与-mcp-服务)
7. [参与贡献](#7-参与贡献)
8. [许可证](#8-许可证)

---

## 1. 快速开始

需要 Node 20+ 和 pnpm。不需要数据库，不需要 API Key，不需要注册。

```bash
git clone https://github.com/open3dbuilds/open3dbuilds.git
cd open3dbuilds
pnpm install          # postinstall 会把 CAD WASM 内核复制到 public/wasm
pnpm dev              # http://localhost:3000
```

打开后点任意一个范例，它会立刻建模——内核、物理引擎和所有导出器都跑在你自己的机器上。

```bash
pnpm typecheck        # tsc --noEmit
pnpm build            # 先复制 WASM，再执行 Next.js 生产构建
pnpm start            # 启动生产构建
```

部署到 Vercel 零配置即可：应用不往磁盘写任何东西，在只读的 Serverless 文件系统上同样安全。一键部署按钮在本文
顶部。

<div align="right"><a href="#readme-top">↑ 回到顶部</a></div>

---

## 2. BYOK AI 配置（18 家服务商）

<img src="docs/media/api-key-modal.webp" width="760" alt="API Key 弹窗，包含服务商选择、密钥输入、模型 ID 和「Test & Save」按钮">

点右上角的 **API Key**，或者直接输入提示词——任何需要模型的操作都会先弹出这个窗口，把你的请求暂存住，等密钥
测试通过的那一刻立即执行。

1. 从列表里选一家服务商。
2. 粘贴 API Key，需要的话改一下模型 ID。
3. 点 **Test & Save**。open3dbuilds 会向该端点发一次最小的真实请求，并显示往返延迟：`Connected · 184 ms`。
   如果密钥、Base URL 或模型 ID 有误，你当场看到服务商自己返回的错误，而不是在后面某一步悄悄失败。

测试不通过就不会保存；一旦修改密钥、Base URL、协议或模型 ID，已验证状态会立即清除，过期凭据绝不会被当成有效的。

| 服务商 | 协议 | 默认模型 |
| :-- | :-- | :-- |
| Anthropic | Anthropic | `claude-sonnet-5-6` |
| OpenAI | OpenAI | `gpt-6.2-sol` |
| Google Gemini | Google | `gemini-4-neon` |
| DeepSeek 深度求索 | OpenAI 兼容 | `deepseek-flash` |
| xAI Grok | OpenAI 兼容 | `grok-3` |
| 通义千问 / 百炼 | OpenAI 兼容 | `qwen-max` |
| Kimi / 月之暗面 | OpenAI 兼容 | `moonshot-v1-auto` |
| 智谱 GLM | OpenAI 兼容 | `glm-4-plus` |
| SiliconFlow 硅基流动 | OpenAI 兼容 | `deepseek-ai/DeepSeek-V4.1-Flash` |
| Groq | OpenAI 兼容 | `llama-3.3-70b-versatile` |
| Together AI | OpenAI 兼容 | `Qwen/Qwen2.5-Coder-32B-Instruct` |
| OpenRouter | OpenAI 兼容 | `anthropic/claude-sonnet-5.6` |
| Vercel AI Gateway | OpenAI 兼容 | `anthropic/claude-sonnet-5.6` |
| Ollama | OpenAI 兼容 | `qwen2.5-coder:32b`，本地运行，无需密钥 |
| LM Studio | OpenAI 兼容 | `local-model`，本地运行，无需密钥 |
| vLLM / LiteLLM | OpenAI 兼容 | `Qwen/Qwen2.5-Coder-32B-Instruct` |
| 自定义 OpenAI 兼容 | OpenAI | `gpt-6.2-sol`，你自己的 Base URL |
| 自定义 Anthropic 兼容 | Anthropic | `claude-sonnet-5-6`，你自己的 Base URL |

**什么留在本地。** 密钥写入 `localStorage` 的 `open3dbuilds:byok:v2`，以请求头的形式发送。服务端只在一次上游
调用期间持有它。没有数据库，没有会话 Cookie，没有账号表——认证系统是被整个删掉的，不是被关掉的。

**完全不需要密钥就能用的功能：** 全部四个范例、所有参数滑块、参数边界守卫、三维标注、测量、剖切、物理沙盒、
28 台打印机的打印检查、装配时间线、应力测试、全部导入器，以及包括离线工具包在内的全部导出。

<div align="right"><a href="#readme-top">↑ 回到顶部</a></div>

---

## 3. 图解完整流程

### 3.1 从提示词、照片或范例开始

首页就是一个提示词输入框加四个工程范例。输入你想要的东西，或者附上一张参考照片（在发出之前就已在你的浏览器里
完成压缩），或者打开一个范例、从能用的几何开始改。把 STL、STEP 或 SVG 直接拖到输入框上就会打开导入器。

<img src="docs/media/home-screen.webp" width="880" alt="提示词输入框，下方是四个范例卡片">

### 3.2 指着模型说哪里不对

<img src="docs/media/pin-to-edit.webp" width="880" alt="手机支架某个面上的三维标注，显示精确坐标与表面法线">

**三维标注编辑（Pin-to-Edit）** 是最值得一试的功能。点击任意表面并输入指令，标注会记录下精确的毫米级命中点与
朝外的面法线——`[24.23, 22.24, 63.01] mm`、`n [0.00, -0.87, 0.50]`——所以「这里的唇边抬高 2 mm」指的是某个
零件的某个具体面，而不是一段文字描述。旋转视角时标注始终钉在几何上，模型的回复也会出现在这条标注自己的气泡里。

### 3.3 Try it —— 真实物理，不是动画

<img src="docs/media/try-it-desk.webp" width="880" alt="手机支架在 MuJoCo 物理沙盒的桌面上">

**Try it** 把装配体连同真实质量与桌面摩擦系数放进 **MuJoCo WASM（`mj_step`）** 刚体物理沙盒（WASM 不可用时
自动回退到确定性 6-DOF 求解器）。你可以抓取、抬起、抛掷零件，或在打印前运行场景检查。

### 3.4 Build it —— 你手上那台真实的打印机

<img src="docs/media/build-it-printers.webp" width="880" alt="Build it 模式：零件在带禁入区的打印热床上排布">

从 **28 台消费级 FDM 打印机**中选择，每台都带真实成型尺寸和切片软件禁入矩形。零件会自动以最大平面落在热床上、
跨盘排版，并以 CoreXY 喷头轨迹逐层预览。随后的装配时间线会依次走完打印、备料、装配和收尾。

### 3.5 Stress Test —— 诚实的估算，并且明说它是估算

<img src="docs/media/stress-test-fea.webp" width="880" alt="应力测试模式：云图着色的零件、安全系数与变形量">

每个范例都声明了真实的工况。面板会基于**当前实际建出来的几何**计算一个**名义悬臂（nominal cantilever）**
估算——夹持点到受力点的跨距、由零件真实材料体积摊算出的截面、以及在当前壁数和填充率下实际打印出来的实心率——
并对照 PLA 各向异性的 Z 层间屈服强度 33 MPa，而不是 XY 方向的 65 MPa。

面板上写着 `Nominal cantilever`，因为它就是这个东西：工程师动手前先在纸上算的闭式校核，它会随每一根滑块变化，
但它不是求解出来的有限元。任何要承载的设计，请让有资质的人复核。

### 3.6 什么都能导入，什么都能导出

<img src="docs/media/import-export-kit.webp" width="880" alt="导入的 STL 在工作台中，导出菜单已展开">

支持导入 **STL、OBJ、3MF、STEP、SVG、DXF**。导入的几何会被量测成一份**几何特征摘要（Geometry Feature
Digest）**——包围盒、体积、三角面数、是否水密、主要平面，以及检测到的孔径——这份摘要会附在对话里，于是你可以
直接要求修改一个并非你设计的零件。

<div align="right"><a href="#readme-top">↑ 回到顶部</a></div>

---

## 4. 架构与技术栈

```
浏览器主线程                     Web Worker                      Edge / Serverless
─────────────────────          ────────────────────            ─────────────────────
React 19 + R3F 视口      ◄──►  cad-kernel.worker               /api/chat
Zustand 工作台 store           ├─ Replicad（OpenCASCADE WASM）  /api/sketch
next/dynamic 代码分割          ├─ Manifold-3D WASM 布尔运算     /api/cad-author
localStorage BYOK 配置         ├─ 内容寻址 DAG 缓存              /api/vision/*
                               ├─ STEP 导入                     /api/providers/test
                               └─ 参数边界守卫模糊测试            /api/keys/validate
                               overlap.worker  （干涉检查）       /api/bridge/session
                               printcheck.worker（热床适配）      ── 无状态、零磁盘写入
                               mujoco.worker   （6 自由度物理）
```

| 层 | 选型 | 原因 |
| :-- | :-- | :-- |
| 框架 | Next.js 15 App Router、React 19、TypeScript 5.8 | 首页用服务端组件保持轻量，工作台用客户端孤岛 |
| 几何 | Manifold-3D + Replicad（OpenCASCADE），均为 WASM | Manifold WASM 负责实时参数化与布尔；OpenCASCADE WASM 负责 STEP 导入与解析 B-Rep STEP 导出 |
| 视口 | three.js + `@react-three/fiber` + `drei` | 影棚级着色，并带自适应画质调度 |
| 物理 | MuJoCo WASM（`mj_step`）+ 回退求解器 | 真实 6-DOF 刚体接触动力学求解，WASM 不可用时平滑回退 |
| 状态 | Zustand 5 | 单一 store，无 Provider 树，版本历史可直接快照 |
| 样式 | Tailwind CSS v4 | 无运行时，无主题对象 |
| AI | Vercel AI SDK v5 | 用一套接口覆盖三种传输协议 |

**性能。** 首页的 First Load JS 为 **125 kB**，且不创建任何 WebGL 上下文。CAD 内核、物理引擎、打印机库、
范例几何和所有弹窗都做了代码分割，只在真正需要时才加载。

<div align="right"><a href="#readme-top">↑ 回到顶部</a></div>

---

## 5. 导入与导出格式

### 导入

| 格式 | 说明 |
| :-- | :-- |
| **STL**（`.stl`） | 二进制与 ASCII，按毫米读取 |
| **OBJ**（`.obj`） | `o` / `g` 分组会拆成独立实体 |
| **3MF**（`.3mf`） | 核心规范，并遵循文件自己声明的单位 |
| **STEP / STP** | 在内核 Worker 中经 OpenCASCADE 读取真实 B-Rep |
| **SVG**（`.svg`） | 闭合轮廓按真实宽度标定后拉伸，孔洞绕向自动处理 |
| **DXF**（`.dxf`） | `LWPOLYLINE` / `POLYLINE` / `LINE` / `CIRCLE` / `ARC`，本身即真实单位 |

所有导入器都在你的浏览器里运行，不上传任何文件。

### 导出

| 格式 | 面向 | 说明 |
| :-- | :-- | :-- |
| **3MF**（`.3mf`） | 拓竹 Studio · OrcaSlicer · PrusaSlicer · Cura | 多盘排版，写入 SpoolmanDB `<basematerials>` 耗材颜色及逐零件壁数、填充率与层高 |
| **二进制 STL**（`.stl`） | 任意切片软件 | 所选单位制下的水密网格 |
| **车间 ZIP**（`.zip`） | 打印农场与加工厂 | 每种零件一个去重压平后的 STL，外加物料清单 |
| **STEP AP242**（`.step`） | SolidWorks · Fusion 360 · FreeCAD | 自定义与 Replicad 代码模型走 OpenCASCADE 原生解析 B-Rep 导出（真圆柱/圆锥/平面）；网格与程序化装配导出水密共享边 faceted AP242 实体 |
| **1:1 模板**（`.svg`） | 打印到纸上画线 | 实际尺寸轮廓、带直径标注的孔十字线、零件标签，以及一个 50 mm 校准方块 |
| **物理 MP4**（`.mp4`） | 分享与复盘 | 从 MuJoCo 物理沙盒直接导出快启 ISO BMFF H.264/WebCodecs 视频 |
| **离线工具包**（`-kit.zip`） | 任何人，任何地方 | 见下 |

### 离线工具包

`<project>-kit.zip` 里是把东西做出来所需的一切，而打开它什么都不需要：

```
index.html                 自包含的 3D 查看器——旋转、缩放、爆炸视图、零件列表、
                           装配步骤。零依赖、零 CDN 请求，双击用 file:// 就能打开。
files/parts/*.stl          每个零件一个可打印 STL，已压平到热床
files/plate-01.3mf         已写入打印参数的切片盘
files/assembly.step        供下游 CAD 使用的 AP242 B-Rep
files/template-1to1.svg    实际尺寸画线模板
files/make.md              打印参数表、物料清单、装配顺序
```

把它发给一个没有账号、没有 CAD 软件、没有网络的人，对方照样能在三维里看到模型，并把它做出来。

<div align="right"><a href="#readme-top">↑ 回到顶部</a></div>

---

## 6. Agent 技能与 MCP 服务

`packages/agent-skill/` 让编码 Agent 闭环驱动本地运行的工作台——把几何推进实时三维视口、抓取多视角渲染图（`o3d_look`）、运行可打印性与干涉诊断（`o3d_check`）、读取并回复你在模型上留下的三维标注（`o3d_notes`），以及直接导出制造文件（`o3d_export`）。零依赖，Node 18+。

```bash
# 作为 MCP 服务注册
claude mcp add open3dbuilds -- node packages/agent-skill/scripts/mcp-server.mjs

# 或者直接用命令行
node packages/agent-skill/scripts/open3dbuilds-cli.mjs status
SESSION=$(node packages/agent-skill/scripts/open3dbuilds-cli.mjs open --title "Bracket v1")
node packages/agent-skill/scripts/open3dbuilds-cli.mjs push --id "$SESSION" --file spec.json
node packages/agent-skill/scripts/open3dbuilds-cli.mjs notes --id "$SESSION" --open-only
```

这座桥**只走 localhost**：除非运维方显式设置 `OPEN3DBUILDS_ALLOW_PUBLIC_BRIDGE=1`，否则
`/api/bridge/session` 对任何非回环主机一律返回 403；会话只存在于进程内存中，不写磁盘。详见
[`packages/agent-skill/README.md`](packages/agent-skill/README.md)。

<div align="right"><a href="#readme-top">↑ 回到顶部</a></div>

---

## 7. 参与贡献

非常欢迎贡献——CAD 内核改进、新的参数化装配体、打印机配置、导入器、服务商适配器都可以。

1. Fork 并开分支：`git checkout -b feat/your-feature`
2. 本地开发：`pnpm install && pnpm dev`
3. 提 PR 前先验证：`pnpm typecheck && pnpm build`
4. 提一个聚焦的 Pull Request；涉及视口或界面改动的，请附上前后对比截图。

动手前请先读 [`ARCHITECTURE.md`](ARCHITECTURE.md)，了解模块边界。
Bug 反馈和功能建议请提到
[Issues](https://github.com/open3dbuilds/open3dbuilds/issues)。

### 关于诚实的一点说明

这个项目会把工程数字摆在界面上——质量、安全系数、变形量、配合间隙。每一个数字都必须由屏幕上当前的几何算出来；
凡是近似的，就必须在它出现的那个界面里说清楚它是近似的。一个看起来很像那么回事、实际上是写死常数的数字，在这里
算 Bug，不算占位符。

<div align="right"><a href="#readme-top">↑ 回到顶部</a></div>

---

## 8. 许可证

基于 **[MIT License](LICENSE)** 发布。

<div align="center">

**[open3dbuilds.com](https://open3dbuilds.com)** &nbsp;·&nbsp;
**[GitHub](https://github.com/open3dbuilds/open3dbuilds)** &nbsp;·&nbsp;
**[Issues](https://github.com/open3dbuilds/open3dbuilds/issues)**

<a href="https://star-history.com/#open3dbuilds/open3dbuilds&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=open3dbuilds/open3dbuilds&type=Date&theme=dark">
    <img src="https://api.star-history.com/svg?repos=open3dbuilds/open3dbuilds&type=Date" width="620" alt="open3dbuilds star history">
  </picture>
</a>

</div>

<div align="right"><a href="#readme-top">↑ 回到顶部</a></div>
