# `open3dbuilds` 通信协议与宿主-沙箱架构深度技术规范

> **文档定位**：基于对参考 3D CAD 交互式工作台运行时、网络轨迹与跨帧消息日志的深度逆向分析，提炼其底层通信原语、能力协商模型、实时协同机制与文件虚拟化架构，并输出 **`open3dbuilds` 的 1:1 Clean-Room 全栈通信协议与 TypeScript 接口设计**。
>
> **Clean-Room 声明**：本文档仅沉淀架构模式、协议信封、状态机语义与工程约束，不包含任何专有源码拷贝或任何真实用户/组织/制品私有标识符（均以 `<artifactId>`、`<orgId>`、`<verHash>` 等占位符替代）。

---

## 目录

1. [三层 Frame/Sandbox 拓扑与引导握手](#1-三层-framesandbox-拓扑与引导握手)
2. [Host ↔ Workbench 完整双向 RPC 与事件协议（10 大能力全映射）](#2-host--workbench-完整双向-rpc-与事件协议10-大能力全映射)
3. [实时协同与 `Following Agent` 3D 光标 / 热更新协议](#3-实时协同与-following-agent-3d-光标--热更新协议)
4. [空间批注与 `Change` 上下文回传协议](#4-空间批注与-change-上下文回传协议)
5. [文件虚拟化、版本快照与客户端下载桥接](#5-文件虚拟化版本快照与客户端下载桥接)
6. [Clean-Room `open3dbuilds` 全栈通信架构（Next.js + Node.js）](#6-clean-room-open3dbuilds-全栈通信架构nextjs--nodejs)

---

## 1. 三层 Frame/Sandbox 拓扑与引导握手

### 1.1 三层隔离拓扑

捕获的运行时架构采用严格的 **三层嵌套窗口模型**，将「主对话宿主」「特权代理壳（Shell/Broker）」与「不可信 3D 渲染沙箱」彻底解耦：

```mermaid
flowchart TB
  subgraph F0["Frame 0: Host Chat Application (https://app.example.com/chat/<chatId>?artifact=<artifactId>)"]
    ChatUI["对话流 / Composer / 侧边栏 / 顶部宿主栏"]
    HostBus["__messageDoor / 宿主级状态接收器"]
  end

  subgraph F1["Frame 1: Artifact Shell / Broker (https://app.example.com/code/artifact/<artifactId>?m=light&chrome=none&hostcaps=...)"]
    ShellBroker["Capability Broker (鉴权 / 限流 / 权限弹窗 / API 转发)"]
    ChromeRelay["Chrome & Viewer-Context 中继器"]
    CommentOverlay["2D 批注浮层 / 评论输入框 / Pin 渲染器"]
    ResidentHost["Resident Controller & File Cache"]
  end

  subgraph F2["Frame 2: 3D Workbench Sandbox (https://<artifactId>.sandbox.example.com/_f/<verHash>/)"]
    Preamble["__FRAME_PREAMBLE + Runtime Core (_transforms)"]
    CapStubs["10 个按需懒加载 Capability Stub (artifact/assets/comments/db/downloads/embed/room/user/permissions/ui)"]
    ResidentAgent["按需懒加载 _comments + _resident"]
    App3D["3D Workbench SPA (React + Three.js WebGL2 + CAD/Physics/Solver Workers)"]
  end

  F0 <-->|"postMessage (__frame_chrome_state 等)"| F1
  F1 <-->|"postMessage (__frame_cap / __frame_cap_ack / __frame_cap_r / __fc_* / __fr_* / __frame_chrome_*)"| F2
  F1 <-->|"同源 Cookie REST / Streaming (/api/frame/*)"| Backend["Backend API / DB / Object Storage"]
  F2 -->|"独立子域静态只读拉取 (/_f/<verHash>/* -> 302 /_cas/<sha256>/*)"| CDN["Artifact VFS & CAS Edge"]
```

| 层级 | 所在 Origin | 核心职责 | 安全边界 |
| :--- | :--- | :--- | :--- |
| **Frame 0（Host Chat）** | 主应用域（如 `https://host.example.com`） | 对话时间线、Agent 流式输出、Composer 输入框、全局导航、接收来自 Shell 的视图上下文与动作卡片 | 持有主会话鉴权态，不直接暴露给 Frame 2 |
| **Frame 1（Shell / Broker）** | 同主应用域（`/code/artifact/<artifactId>`） | 能力代理（Broker）、向后端转发 DB/Room/Assets/Artifact/User/Comments 请求、渲染宿主级评论浮层与权限弹窗、中继 `chrome` 与 `viewer_context` 给 Frame 0 | 作为唯一可信中介；对外与 Frame 0 通信，对内校验 Frame 2 的 `source`、`origin` 与通道密钥 |
| **Frame 2（3D Workbench）** | **每制品独立隔离 Origin**（`https://<artifactId>.sandbox.example.com/_f/<verHash>/`） | 运行 Three.js WebGL2、CAD B-Rep/Mesh 内核 Worker、MuJoCo 物理仿真 Worker、应力求解器 Worker 及 3D UI | 独立 Origin 隔离 Cookie/IndexedDB/localStorage，无法直接访问主站凭证，一切特权操作必须经 `window.parent.postMessage` 走 Broker |

> **关键设计**：Frame 2 永远不直接调主站业务 API（`network_log` 中所有 `/api/frame/db/...`、`/api/frame/resident/...`、`/api/frame/track`、`/api/frame/page-health/...`、`/api/frame/telemetry` 均由同源的 Frame 1 / Frame 0 发起）；Frame 2 自身仅向隔离沙箱子域发起静态只读 GET 请求（`/_f/<verHash>/*`、`/_cas/<sha256>/*`、`/_runtime/*`、`/_blob/*`）及本地 `blob:` Worker 脚本加载。

---

### 1.2 引导握手与能力协商时序

```mermaid
sequenceDiagram
  participant F0 as Frame 0 (Host Chat)
  participant F1 as Frame 1 (Shell Broker)
  participant F2 as Frame 2 (3D Workbench)

  F0->>F1: 加载 iframe URL (?m=light&chrome=none&hostcaps=comment-mode+page-comments+artifact-nav+viewer-context+context-card+...)
  F1->>F2: 创建沙箱 iframe (src=/_f/<verHash>/, name=JSON({lang, postKey/callKey, shellKey, hot:{k}, madeNow}))
  Note over F2: 1. 服务端 HTML 注入 window.__FRAME_PREAMBLE<br/>2. 读取 meta[name="appifact-capabilities"] 声明清单
  F2->>F1: postMessage({ __frame_flags_ask: true })
  F1-->>F2: postMessage({ __frame_flags: true, values: { cad_editor_off: false, ... } })
  F2->>F1: postMessage({ __frame_health: true, report: { action: "load", outcome: "success" } })
  F2->>F1: postMessage({ __frame_type_file_get: sha256 }, [MessageChannel.port2])
  F1-->>F2: port.postMessage(ArrayBuffer | null) (同类型应用脚本预热缓存)
  Note over F2: 3. 启动 appLoader.run() 加载 app.js / later.js<br/>4. 按需调用 window.claude.use(cap) 动态 import /_runtime/<cap>.<hash>.js
  F2->>F1: postMessage({ __frame_cap: true, cap: "room", id: "r...", method: "hello", args: [], __frame_key, brokerGen })
  F1-->>F2: postMessage({ __frame_cap_r: true, id: "r...", result: { peer, by, guest, up: true } })
  F2->>F1: postMessage({ __frame_chrome_report: true, snapshot: { v:1, exports:[...], actions:[...] } })
  F1->>F0: postMessage({ __frame_chrome_state: true, state: "chrome", uuid, chrome: {...} })
  F2->>F1: postMessage({ __frame_health: true, report: { action: "ready", outcome: "success" } })
```

#### (1) 声明式能力清单（Manifest Negotiation）

3D Workbench 在 `index.html` 中通过 `<meta name="appifact-capabilities">` 声明其所需能力及细粒度配置，Shell 据此决定授予哪些能力（即协商后的 `usable` 能力集合）以及为每个能力配置什么策略与超时预算（`capBudgets`）：

```json
{
  "artifact": {},
  "assets": {},
  "comments": { "composer_only": true, "customAnchors": true },
  "db": {
    "rules": [
      { "path": "", "write": "admin" },
      { "path": "snapshots", "read": "admin", "write": "admin" },
      { "path": "versions", "read": "admin", "write": "admin" }
    ]
  },
  "downloads": {},
  "flags": {
    "keys": [
      "cad_editor_off", "cad_features_off", "cad_holiday_dates",
      "cad_view_dock", "cad_realistic_off"
    ]
  },
  "room": {},
  "user": { "scopes": ["profile"] }
}
```

与此同时，服务端在响应沙箱 HTML 时注入 `window.__FRAME_PREAMBLE`，包含：
- `v`: 协议版本（`1`）
- `cred`: 凭据模式（如 `"cookie"`）
- `at`: 当前版本短标识（用于补齐 `/_f/<at>/` 根路径）
- `origins`: 允许通信的宿主 Origin 白名单模式（支持精确匹配、`https://*.domain` 通配子域及 `http://host:*` 端口通配）
- `capabilities`: 能力名到带内容哈希的运行时脚本文件名的映射（如 `"room": "room.<hash>.js"`），实现运行时按需 `import()` 加载与强缓存。

#### (2) HostCaps 协商（Frame 0 → Frame 1）

Frame 0 通过 iframe URL Query 参数 `hostcaps` 告知 Shell 宿主自身具备哪些 UI 承载能力（以 `+` 分隔）：
- `comment-mode`：宿主顶栏/侧栏支持批注模式开关联动
- `page-comments`：支持页面级评论列表与锚点管理
- `artifact-nav` / `artifact-nav-vanity`：宿主负责制品间跳转与短链路由
- `viewer-context`：宿主接收 `viewer_context`（`ambient` 环境快照与 `send` 主动投递）
- `context-card`：宿主 Composer 支持将 3D 选中对象渲染为结构化上下文卡片
- `chrome=none`：隐藏 Shell 自带顶部导航，由 Frame 0 与 Frame 2 协作绘制 UI（Frame 2 上报 `drawsShare: true, drawsSave: true`）。

#### (3) Origin、Channel Key 与 Broker 世代校验

为了防止跨帧伪造、热重启期间的旧消息污染及多实例串扰，协议设置了 **五重通道校验**：

| 安全机制 | 载体 | 校验规则与工程作用 |
| :--- | :--- | :--- |
| **Source & Origin 强校验** | `MessageEvent.source` / `origin` | Frame 2 仅接受 `ev.source === window.parent && ev.origin === shellOrigin`；Frame 1 仅接受对应沙箱子域 `origin` |
| **Page / Call Channel Key** | `window.name` 中的 `postKey` / `callKey` → 每条出站消息注入 `__frame_key` | 当 `shellOrigin !== "*"` 且存在 `pageKey` 时，所有能力 RPC 自动附加 `__frame_key`，防止子页面导航或第三方嵌入伪造请求 |
| **Resident Shell Key** | `window.name` 中的 `shellKey` → 入站 `__fr_cmd` 携带 `key` | `_resident` 模块执行特权指令前校验 `msg.key === shellKey`，确保只有合法 Shell 才能驱动页面巡检/高亮/DOM 修补 |
| **Hot-Reload 接力密钥 (`hot.k`)** | `window.name` 中的 `hot.k` | 热重启切换新旧 iframe 时，新 iframe 遍历 `parent[i]` 寻找持有相同 `hot.k` 的兄弟窗口，通过 `cad-relay-asked` / `cad-relay-sent` 事件直接接管内存中的编辑器状态（`cadState` / `cadStore`） |
| **Broker 世代号 (`brokerGen`)** | 初始注入 + `__frame_cap_rewired` 广播 | 每条 RPC 信封由 `stamp()` 加盖 `brokerGen`（31 位非负整数）。当 Shell 重建 Broker 或热更新能力集时，向 Frame 2 发送 `{ __frame_cap_rewired: true, brokerGen, caps }`：若 `brokerGen` 变化则立即 `cut()` 拒绝所有在途 RPC；若目标能力已不在 `caps` 中则触发 `gone()` 永久撤销；否则触发 `again()` 自动重建长订阅（如 DB `onSnapshot`、Room `join`） |

#### (4) 类型级大包零冗余预热（`__frame_type_file_get` / `put`）

3D 工作台主包 `app.js` 体积达 ~5MB。为避免每个新打开的 3D 制品子域重复从网络下载相同 SHA-256 的脚本，启动器在 `index.html` 中使用 `MessageChannel` 跨帧向 Shell 缓存层查询：
- **查询**：`parent.postMessage({ __frame_type_file_get: sha256, listedIn? }, "*", [port2])`
- **校验与回退**：2000ms 超时兜底直接加载网络 URL；收到 `ArrayBuffer` 后在本地用 `crypto.subtle.digest("SHA-256", buf)` 二次校验哈希完全一致才构造 `Blob URL` 执行，杜绝缓存投毒。
- **回填**：首次网络加载成功后通过 `{ __frame_type_file_put: ArrayBuffer, listedIn? }` 回传 Shell 供后续制品复用。

---

## 2. Host ↔ Workbench 完整双向 RPC 与事件协议（10 大能力全映射）

### 2.1 统一 RPC 信封与两阶段超时机制

除部分高频轻量控制信号（如 `__fc_*`、`__fr_*`、`__frame_ui`）外，全部 10 大能力共用同一套标准请求-应答信封：

```ts
// Frame 2 -> Frame 1：RPC 调用请求
interface FrameCapRequest {
  __frame_cap: true;
  cap: 'artifact' | 'assets' | 'comments' | 'db' | 'downloads' | 'permissions' | 'room' | 'session' | 'user' | 'analytics';
  id: string;                 // 唯一关联 ID：<prefix><randomBase36>.<monotonicSeq>
  method: string;             // 方法名
  args: unknown[];            // 结构化可克隆参数数组
  brokerGen?: number;         // 当前 Broker 世代号
  __frame_key?: string;       // 通道密钥
  holds?: boolean;            // 标识该调用需要排队/持有槽位（assets/downloads）
  survivesPause?: boolean;    // 允许在后台冻结恢复后继续计时（downloads）
}

// Frame 1 -> Frame 2：长耗时受理确认（将超时窗口从默认 130s 延长至 900s）
interface FrameCapAck {
  __frame_cap_ack: true;
  id: string;
}

// Frame 1 -> Frame 2：RPC 最终应答
interface FrameCapResponse {
  __frame_cap_r: true;
  id: string;
  result?: unknown;
  error?: { code: string; message: string; [extra: string]: unknown } | null;
}
```

**关键工程细节**：
1. **前缀化关联 ID**：每个能力模块拥有固定单字符前缀（`artifact`=`s`、`assets`=`e`、`comments`=`k`、`db`=`b`（订阅 `s`）、`downloads`=`d`、`permissions`=`p`、`room`=`r`、`user`=`u`、`composer`=`composer`），便于 Shell 侧按首字母快速路由、统计和判定用户交互来源。
2. **两阶段超时（Default 130s → Ack 900s）**：对于涉及大文件上传（`assets`）、权限审批弹窗（`permissions`）、下载确认（`downloads`）或评论提交（`comments`）的调用，Shell 受理后先回发 `__frame_cap_ack: true`，客户端即把超时定时器重置为 15 分钟（`900_000ms`），避免用户在弹窗上思考超过 2 分钟导致误报超时。
3. **用户激活态与零拷贝传输**：需要触发下载或权限弹窗的调用使用现代 `postMessage(msg, { targetOrigin, includeUserActivation: true, transfer })` 透传瞬态 `UserActivation` 并零拷贝转移 `ArrayBuffer`。

---

### 2.2 10 大运行时能力协议全映射

#### (1) `artifact`（制品发布、编辑与检索）
- **暴露方法**：`publish(htmlOrFiles)`、`edit()`、`sync(fn)`、`metadata(idsOrUrls)`、`search(query, { type?, cursor? })`（同时挂载别名为 `self`）。
- **核心约束**：
  - `publish` 支持单 HTML 字符串或「多文件映射表」（最多 **256 个路径**）；每项支持 `string | Blob | null（删除） | { content, contentType?, ifMatch? } | { delete: true, ifMatch }`。
  - `ifMatch` 必须为 64 位小写十六进制 SHA-256 或 `null`（断言文件尚不存在），构成乐观并发控制（OCC）基础。
  - 自动推断 28 种标准 MIME 类型，拒绝带 `;charset=` 参数的 `contentType`。
  - **隐私保护钩子**：模块启动时自动在捕获阶段监听 `input`/`change`/`pointerdown`/`keydown`，识别密码框、文件框、信用卡/OTP `autocomplete` 及浏览器 `:autofill` 输入框并打上 `__artifactSecret = true`，防止自动同步或截图捕获敏感输入。
  - 若 `config.publish === false`，`publish`/`edit`/`sync` 均返回 `{ code: "not_granted" }`。
  - `search` 内置按 `type` 分组的**最新序列号防乱序（Last-Write-Wins）**合并器，最多 100 字符查询词，单次 `metadata` 最多 200 个去重 ID（支持标准 UUID 与 22 字符 Base58 短 ID 自动互转）。

#### (2) `assets`（二进制 Blob 资产存储）
- **暴露方法**：`upload(blob, { type?, auto? })`、`list()`、`delete(idOrUrl)`。
- **核心约束**：
  - 强校验 MIME 白名单（22 种类型：PNG/JPEG/GIF/WebP/SVG、MP4/WebM、MP3/OGG、ZIP/PDF、WOFF2/WOFF/TTF/OTF、CSV/MD/JSON/TXT/CSS/JS）。
  - 体积上限：SVG 限制 **2 MiB**，其他所有类型限制 **32 MiB**，拒绝空 Blob。
  - 返回值自动补全沙箱可读相对路径：`url = "/_blob/" + id`（`id` 为 32 位小写十六进制串）。
  - `list()` 自动循环翻页（使用 `next` 游标，最多 16 页防死循环），聚合返回 `{ assets, usage }`。
  - RPC 携带 `holds: true`，受 `capBudgets.assets[method]` 动态超时预算控制，收到 `__frame_cap_ack` 后延长至 900s。

#### (3) `comments`（批注 CRUD 与自定义 3D 锚点）
- **RPC 方法（`cap: "comments"`）**：
  - `create(payload)`、`reply(threadId, body)`、`resolve(threadId, resolved)`、`delete(id)`
  - `sendToClaude(payload)`、`canSendToClaude()`
  - `openComposer(anchorPayload)`（带移动端虚拟键盘焦点维持 trick）
  - `uiSet(patch)`（`comments_ui` 模式下同步浮层状态与焦点）
- **客户端辅助方法**：`anchorFor(element)`、`onSendToClaude(handler)`（拦截发往 AI 的评论做本地快速响应）、`customAnchors(callbacks)`、`ui(callbacks)`。
- **Shell ↔ Page 专用事件信道（`__fc_*`）**：
  - **Shell → Page**：`__fc_mode`（模式开关/手绘/草稿/区域/光标色）、`__fc_threads`（线程列表）、`__fc_drafts`（草稿列表）、`__fc_posted`、`__fc_claude`（AI 处理评论状态 `queued`/`working`）、`__fc_reveal`（定位并展开某评论）、`__fc_move`（拖拽移动锚点）、`__fc_fast` / `__fc_fast_stop`（本地快速处理钩子）、`__fc_wheel`（穿透滚轮）、`__fc_ui`、`__fc_locate`、`__fc_goto`、`__fc_deselect`、`__fc_slide`、`__fc_region`。
  - **Page → Shell**：`__fc_ca`（声明 customAnchors 注册能力与开关）、`__fc_placed`（实时提交各线程 ID 与 composer 的 2D 视口坐标 `{ x, y }`、zoom 与 frames）、`__fc_open`（点击自定义 Pin 打开评论卡）、`__fc_enter` / `__fc_exit`（进出批注模式）、`__fc_moved`、`__fc_fasted`、`__fc_bs`（onSendToClaude 注册状态）、`__fc_lit`（高亮悬停集合）、`__fc_claude_open` / `__fc_claude_stop`、`__fc_click`、`__fc_hover`、`__fc_marquee`、`__fc_rects`、`__fc_doc`、`__fc_alt`、`__fc_mouselook`。

#### (4) `db`（Firestore 风格实时文档数据库）
- **暴露方法**：`doc(path)` / `collection(path)` 链式构造器 + 底层 `get`、`query`（`where`、`orderBy`、`limit`）、`set(ref, data, { merge? })`、`update`、`delete`、`acquire`（分布式锁/租约）、`subscribe`（`onSnapshot`）、`unsubscribe`。
- **路径与负载严格校验**：
  - 路径总长 ≤ 1000 字节、最多 16 段、每段 ≤ 200 字节、仅允许 `[A-Za-z0-9_\-.~:@+]`；严格校验奇偶段数（文档必须偶数段 `col/doc`，集合必须奇数段 `col` 或 `col/doc/subcol`）。
  - 写入 JSON 负载上限 **280 KiB**（`286,720` 字节），最大嵌套深度 40，数组/对象键数上限 131,072，拒绝 TypedArray 和非纯对象原型。
  - **防泄漏自检**：内置订阅抖动检测器（2 秒内同一查询反复退订重订 ≥5 次，或 10 秒内创建 65 个不同查询时输出 React `useEffect` 警告）。
- **服务端实时推送协议（`__frame_db_ev`）**：
  - `{ __frame_db_ev: true, ev: { type: "snapshot", subId, ops: [{ type: "added"|"modified"|"removed", id, data, oldIndex, newIndex }], fromCache, hasPendingWrites } }`
  - `{ __frame_db_ev: true, ev: { type: "error", subId, code, message } }`
  - `{ __frame_db_ev: true, ev: { type: "revoked" } }`
  - **断线无闪烁重同步（Resync Shadow Mirror）**：当 Broker 重连（`__frame_cap_rewired` 触发 `again()`）时，客户端不清空当前视图，而是在 `shadow` 缓冲中累积服务端新推送的 `ops`；若首包仍是 `fromCache: true` 且先前已是服务端新鲜态，则最多缓放 10 秒等待真数据到达，再与本地 `mirror` 做最小 Diff 触发一次干净的 `onSnapshot` 回调。
  - 每次写操作同步触发 `window[Symbol.for("frame.wrote")](docId, isWriting)` 供宿主状态指示器感知写入活动。

#### (5) `downloads`（跨沙箱安全文件导出桥）
- **暴露方法**：`save({ filename, data, request? })`。
- **核心约束**：
  - `data` 支持 `string`、`Blob`、`ArrayBuffer` 或 `ArrayBufferView`；若提供 `request`（关联宿主发起的导出请求 ID，≤64 字符）且入参为 `Blob`，会先转为 `ArrayBuffer` 以便通过 `transfer: [buffer]` 零拷贝跨帧发送。
  - 文件名安全清洗管线：剔除 Unicode 格式/控制/不可见字符，替换非法路径符号，规避 Windows 保留设备名（`CON/PRN/AUX/NUL/COM1-9/LPT1-9`），按 Grapheme 截断至 UTF-8 ≤ 240 字节，并对 `.txt/.json/.md` 防止伪装执行后缀。
  - **扩展名白名单**（含 3D CAD 专用格式）：`step`、`stp`、`stl`、`3mf`、`zip`、`svg`、`pdf`、`png`、`webp`、`mp4`、`json`、`txt`、`csv` 等共 35 种。
  - **后台防冻结计时器**：使用 `setInterval(30_000)` 扣减步数（默认 5 步 = 150s，收到 `__frame_cap_ack` 重置为 30 步 = 900s），并附带 `survivesPause: true`，确保标签页后台节流时不会误判导出超时。
  - 若 `noShell === true`（独立运行模式），自动回退到本页 `<a download>` + `URL.createObjectURL` 本地下载并在 30 秒后 `revokeObjectURL`。

#### (6) `embed`（制品嵌套与交互穿透）
- **暴露方法**：`render(el, call)`、`picture(el, urlOrId)`、`host()`、`input()`、`onInput(fn)`、`fit(heightOrBool)`、`emit(json)`。
- **核心机制**：
  - 支持在 Shadow DOM 内挂载 `/artifact-slot#<slotId>` 嵌入子制品，并通过 IntersectionObserver 懒加载与 LRU 停泊（超过 12 个屏外实例自动 `park()` 释放资源）。
  - 跨帧交互桥接消息：`__frame_embed_call`、`__frame_embed_state`、`__frame_embed_takes`（声明是否接管 `scrolls`/`drags`）、`__frame_embed_pan`、`__frame_embed_drag`、`__frame_embed_zoom`、`__frame_embed_zooms`、`__frame_embed_snapshot`（返回 RGBA 像素经 `createImageBitmap` 渲染）、`__frame_embed_child`（自适应高度上报）、`__frame_embed_input`、`__frame_embed_emit`。

#### (7) `room`（实时协同、Presence、跟随与发往会话）
- **暴露方法**：`emit(topic, data)`、`presence(patch)`、`on(topic, fn, err?)`、`onPeers(fn, err?)`、`onConnection(fn, err?)`、`onFollow(fn, err?)`、`follow(goFn?)`、`followControls()`、`peers()`、`connected()`、`join(roomName)`、`sendToClaudeSession(data, opts?)`、`canSendToClaudeSession()`。
- **RPC 方法（`cap: "room"`）**：`hello`、`presence`、`emit`、`join`、`leave`、`roomEmit`、`roomPresence`、`sendToClaudeSession`、`canSendToClaudeSession`。
- **服务端推送信道（`__frame_room_ev`）**：
  - `arm: "presence"`（`peer`, `by`, `isMe`, `sameTab`, `kind: "agent"|"viewer"`, `guest`, `p`）
  - `arm: "event"`（`topic`, `peer`, `by`, `kind`, `d`）
  - `arm: "gone"`（成员离开）
  - `arm: "conn"`（`up: boolean` 连接状态）
  - `arm: "left"`（命名子房间被踢出/断开）
  - `arm: "claude_send"`（`id`, `state`, `reason?`, `shell?` — 异步追踪已发送上下文的处理状态）
  - `arm: "revoked"`（频道撤销）
- **性能与流控硬指标**：
  - 单条消息/合并后 Presence JSON 序列化上限 **4096 字节**（可通过 `config.limits` 调整在 1KB~64KB 之间）。
  - Presence 发送按 **`presenceHz`（默认 30Hz）** 节流合并；每 **20 秒** 发送一次 keepalive 心跳；新 Peer 加入时在 0~500ms 随机抖动后回补一次自身 Presence；超过 **150 秒** 静默自动清理离线 Peer（每 15 秒扫描一次）。
  - `emit` 使用客户端 **令牌桶限流**（速率 40/s，突发桶容 80），超速静默丢弃并告警一次（指导高频状态走 `presence`）。
  - `onPeers` 变更聚合在 **`requestAnimationFrame`** 内批量派发 `{ peers, joined, left, updated }`，防止高频 Presence 触发 React 重绘风暴。

#### (8) `user`（用户身份、协作者资料与头像桥）
- **暴露方法**：`id()`、`isOwner()`、`canEdit()`、`can(perm)`、`me()`、`profiles(ids, { roles? })`、`name()`、`avatarUrl()`、`search(query, { familiar? })`、`email()`。
- **核心机制**：
  - 静态能力配置预注入 `id`、`color`、`owner`、`can`、`canEdit`、`profile`、`email` 标志位，零往返即可同步回答权限判断。
  - `profiles` 内置内存缓存并在 `visibilitychange -> visible` 时清空防陈旧；请求 `roles: true` 时单次限制 ≤ 32 个 ID 并并发请求 `access` RPC；头像若返回沙箱相对路径 `/_avatar/...`，经 `readPhoto` 转为 DataURL（3s 超时）。
  - 无头像或未授权 `profile` scope 时，用 FNV/乘 31 哈希从 7 色确定性调色板生成轻量 SVG 圆点 DataURL。

#### (9) `permissions`（能力与硬件设备权限代理）
- **暴露方法**：`state(cap?)`、`request(caps?)`、`manage()`。
- **硬件 API 拦截 Shim**：若配置声明了 `devices: { declared, delegated }`，启动时自动劫持未委托的原生浏览器 API（`getUserMedia`、`getDisplayMedia`、`geolocation`、`requestMIDIAccess`、`SpeechRecognition`、`DeviceMotionEvent`/`DeviceOrientationEvent`），在调用时先向 Shell 发起 `permissions.request([device])`（透传 `userActivation`），获批后由 Shell 刷新授权或重挂载能力；同时监听 `{ __frame_cap_grant: true, cap, ver, grant, budgets, brokerGen }` 动态授予新能力。

#### (10) `ui`（宿主协作控件与内置 Composer 托盘）
- **暴露方法**：`share(opts)`、`comment(opts)`、`people(opts)`、`composer(opts)`。
- **自动注册的 Custom Elements**：`claude-header`、`claude-share`、`claude-comment`、`claude-people`、`claude-composer`（全部封装于 Shadow DOM + `adoptedStyleSheets`）。
- **双向消息协议**：
  - 宿主推送状态：`__frame_ui`（`share` / `comment` / `people` / `menu` 按钮态与头像列表）、`__frame_comments`（评论模式/数量/快捷键）、`__frame_session_ev`（`tray` 托盘高度、聚焦、输入态、工作态）。
  - 页面发起动作：`__frame_ui` (`hello: true` 或 `of, open, at, byKey`)、`__frame_comments_request` (`drawn`, `listRow`, `topPx`, `show`, `list`, `popupAt`)、`__frame_share_request`、以及 `cap: "session", method: "tray"` 管理嵌入在 Shadow DOM 内的 `/artifact-tray` 悬浮对话输入框（支持向上生长 `grows: "up"` 与动态 `clipPath` 裁剪防止遮挡画布交互）。

---

### 2.3 外壳 Chrome 与视口协同通道

除 10 大能力外，Frame 2 ↔ Frame 1 ↔ Frame 0 之间存在一条关键的 **外壳编排协议**（实测完整捕获于 `postmessage_log.json`）：

| 方向 | 消息标识 | 核心字段与语义 |
| :--- | :--- | :--- |
| Frame 2 → Frame 1 | `__frame_chrome_report: true` | 上报 `snapshot`: `{ v: 1, saved, footInset, scrolled, topGround, drawsShare, drawsSave, exports: [{format: "step"|"stl"|"3mf"|"zip"}], actions: [{id, disabled?, takesFocus?}] }` |
| Frame 1 → Frame 2 | `__frame_chrome_poke: true` | 宿主探测与同步状态：`chatInView`, `panels: { chat, sidebar }`, `footBarHidden`, `claudeDue`, `presence`, `words` |
| Frame 1 → Frame 2 | `__frame_chrome_cmd: true` | 下发指令：`cmd: "action"`（执行 `undo`/`redo`/`open_settings`/`version_history`/`follow`/`follow_stop` 等）或 `cmd: "export"`（触发指定 `format` 导出，携带 `request`, `interactive`, `variant`, `bundle`, `windowMs`）或 `cmd: "export_time"`（更新剩余超时毫秒） |
| Frame 1 → Frame 0 | `__frame_chrome_state: true` | Shell 汇总并转发给 Host Chat 的 5 类状态：<br>1. `state: "chrome"`（工具栏动作与导出格式列表）<br>2. `state: "viewer_context", mode: "ambient"`（3D 视口实时环境快照）<br>3. `state: "viewer_context", mode: "send"`（用户点击按钮主动向 Chat 发送结构化请求）<br>4. `state: "storage"`（`{ documents, maxDocuments: 25000, bytes, maxBytes: 100000000, full }`）<br>5. `state: "anchor"`（当前 Tab 锚点如 `design`、`tab-build-it`）与 `state: "comment_mode"`（批注模式及未解决计数） |
| Frame 1 → Frame 2 | `__frame_claude_activity: true` | 同步 AI 对话态：`working`, `asking`, `waitsOnYou`, `stopped`, `backgroundWork`, `keepView`, `usageLimit`, `view`（页面可通过 `__frame_claude_activity_ask: true` 主动拉取） |
| Frame 1 → Frame 2 | `__frame_viewport: true` | 同步移动端软键盘与顶/底安全区遮挡：`bottomInset`, `topInset`（3D 端据此设置 `--mc-keyboard-inset` 并滚动可见） |

---

## 3. 实时协同与 `Following Agent` 3D 光标 / 热更新协议

逆向分析揭示了一个极具启发性的架构设计：**3D 工作台实现「边看 AI 建模、跟随 AI 视角、看到实时状态气泡、WebGL 零闪烁热更新」并非依靠单一 WebSocket，而是由四个职责严密分层的信道共同驱动**：

```mermaid
sequenceDiagram
  participant Agent as AI Orchestrator & Sub-Agents (CAD/Sketch/Scene/Build)
  participant DB as Realtime Document Store (db capability)
  participant VFS as Artifact VFS + CAS (_files.json)
  participant Room as Presence & Signaling (room capability)
  participant WB as 3D Workbench (Three.js WebGL2)

  Note over Agent,WB: 阶段 A：启动后台协作与骨架流式成形
  Agent->>DB: set data/users/<uid>/chat/work/<jobId> = {}
  Agent->>DB: set data/users/<uid>/chat/loading/<tabJobId> = { add: "Build it", doing: "Working out how..." }
  Agent->>VFS: publish 渐进草图 / 零件更新 -> 生成新 <verHash>
  VFS-->>WB: hot.accept({ from, to, changed: [{ path, kind, to: sha256 }], required: "none" })
  Note over WB: 判定仅 project/* 内容变更 -> u.adopt()<br/>增量拉取差异文件 -> CAD Worker 重建网格 -> 不销毁 WebGL Context!<br/>触发新变化几何面的橙色扫描光效 (glow + stencil outline)

  Note over Agent,WB: 阶段 B：AI 3D 光标引导 & 状态气泡 (Following Agent)
  Agent->>DB: add data/users/<uid>/chat/cursor/<stepBatchId> = { steps: [{ say: "Placing the angle notches", part: "base", at: [x,y,z], section: "y=0" }] }
  DB-->>WB: __frame_db_ev (snapshot: added)
  WB->>WB: 解析步骤(Lyt) -> 若 leads=true 则平滑运镜 + 3D 虚拟光标投影 + 显示顶部 "Following Agent [Stop]" 与状态胶囊
  WB->>DB: delete data/users/<uid>/chat/cursor/<stepBatchId> (阅后即焚)

  Note over Agent,WB: 阶段 C：用户打断 / 交还控制权 & 远程视口 Ask
  WB->>WB: 用户拖动/滚轮/按键 -> handOver() 立即停止 leads，保存 personsView，显示 "Follow Agent" 按钮
  Agent->>DB: add data/users/<uid>/chat/asks/<askId> = { tab, camera, select, steps }
  DB-->>WB: __frame_db_ev -> 执行视口切换/选择/手把手演示
  WB->>DB: set data/users/<uid>/answer = { id: askId, selected | played | error }
  WB->>Room: room.presence({ context: ambientSnapshot }) -> 经 Shell 同步至 Host
```

### 3.1 `Following Agent` 3D 光标、相机控制与状态胶囊协议

在 3D Workbench 中，AI 引导体验分为 **两种形态**，均通过 `db` 实时订阅实现解耦与可靠送达：

1. **过程播报与 3D 巡检光标（`data/users/<uid>/chat/cursor` 集合）**：
   - AI 在建模/检查间隙向 `data/users/<uid>/chat/cursor/<docId>` 写入一条包含 `steps` 数组的记录（单批最多 **8 步**）。
   - 每步结构（经 `Lyt` 校验并自动完成 Y-up / Z-up 坐标系矩阵转换）：
     ```ts
     interface AgentCursorStep {
       say: string;            // 跟随光标旁的状态胶囊文案（截断至 80 字符），如 "Placing the angle notches" / "Looking inside the cable path"
       part?: string;          // 目标零件 BODY 名（或 "main"）
       at?: [number, number, number]; // 装配体坐标系下的 3D 坐标 (mm)
       look?: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'home';
       section?: string;       // 动态剖切平面表达式，如 "y=0" / "x=12.5mm"
       move?: string;          // 驱动指定关节演示运动
       apart?: boolean;        // 是否开启爆炸视图
       bed?: number | string;  // 指向打印底板编号
     }
     ```
   - **消费语义（Consume-Once）**：前端通过 `onSnapshot` 收到非缓存新增文档后，先入队播放，随即删除该文档防止刷新重放。
   - **抢占与礼让状态机（`leads` / `personsView`）**：
     - 首次构建且用户未在检查（`!isInspecting && !keepsView`）时，自动进入跟随态（`leads = true`），渲染顶部跟随指示条（`Following Agent` + `Stop` 按钮）与 3D 追踪光标胶囊；同时记录用户原始视角 `personsView`。
     - 只要用户在画布上发生任意可信输入（`pointerdown`/`wheel`/`keydown`/`touchmove`，排除点击 `Follow` 按钮本身），立即执行 `handOver()`：取消相机接管（`leads = false`），若有活跃剖切面则保留给用户（`giveUpCut`），底部出现 `Follow Agent` 恢复胶囊，光标退化为非抢占悬停提示。
     - 当屏幕宽度足以容纳状态胶囊时，文案直接跟随 3D 投影光标显示；过长或窄屏时自动降级到底部居中浮动字幕条（`.claude-caption`）。
     - 若模型面数或零件数超过性能阈值，自动降级关闭 `section`/`apart`/`move`/`bed` 动画，仅保留光标指向与文案，保证帧率。

2. **交互式教程与远程视口控制（`data/users/<uid>/chat/asks` → `data/users/<uid>/answer`）**：
   - 支持声明式视口操作：`tab`、`camera: { toward, right }`、`zoom: { center, spanMm }`、`explode`、`section: { axis, mm }`、`hidden`、`only`、`display: { ghost }`、`style`、`select: Filter[]`（按零件/面/边几何特征筛选）。
   - 支持手把手 UI 演示步骤：`steps: [{ click?, point?, set?, amount?, count?, part?, at?, say? }]` + `speed (0.25~1.0)`，最多 16 步；播放前先回写 `{ id, playing: true }`，完成后回写 `{ id, played: true }` 或 `{ id, selected: [...] }`。

3. **后台多 Agent 进度与加载态同步**：
   - `data/users/<uid>/chat/work/<jobId>`：`{}` 表示主 CAD/安全审查运行中（模型显示「构建中」状态）；`{ model: false }` 表示场景/组装/仿真分支运行中。
   - `data/users/<uid>/chat/loading/<jobId>`：`{ add | redo: tabName, doing: "不超过7词的当前动作描述" }`，在对应 Tab 标签上展示加载动画与状态提示。
   - `data/users/<uid>/chat/next/<docId>`：AI 回合结束后下发的上下文快捷工具与后续建议按钮（`{ tools, buttons: [{ label, steps? }] }`）。
   - `data/users/<uid>/view`：工作台持续回写当前设备类型（`onPhone`）与视口状态，确保 AI 指导控件与用户真实设备完全一致。

### 3.2 `room` 实时协同与 Presence 协议

- **多人协同跟随（`room.follow`）**：
  - 支持多端（或 Agent 端）通过 `room.presence({ follow: { doc, of?, file?, at?, y?, s? } })` 广播当前文档/元素锚点与滚动比。
  - 当检测到有其他 Peer 正在跟随自己时（`e.some(p => p.presence.follow?.of)`），以 200ms 周期上报自身视口定位；被跟随者切换到其他 HTML 文件时，跟随者将目标 Peer 存入 `sessionStorage("claude-room-follow")`（5 秒有效）后跳转并无缝续跟。
- **实时 Peer 列表与 Agent 身份标识**：
  - `room.onPeers` 返回的每个 Peer 显式携带 `kind: "agent" | "viewer"`、`isMe`、`sameTab`、`guest`、`presence` 与 `updatedAt`。

### 3.3 `_resident` 宿主驻留巡检与 DOM 零重载热修补

通用制品运行时还内置了一套由 `_comments` 按需懒加载的 **`_resident` 代理引擎**（收到首条 `__fr_cmd` 时动态 `import('/_runtime/_resident.<hash>.js')`），通过 `{ __fr_cmd: cmd, key: shellKey }` ↔ `{ __fr: reply }` 双向通信，支撑：
- **视口观测（`view` / `look` / `problems` / `check`）**：上报可见 DOM 轮廓、文本溢出/裁切检测（`Yt` 递归布局裁剪扫描器）、控制台错误/警告队列、用户交互行为流水（最近 50 条 click/scroll/change）。
- **无头客户端截屏（`picture`）**：无需服务端浏览器，直接在客户端将目标 DOM + 内联计算样式 + 已加载字体 + Canvas/Img 序列化为 `<svg><foreignObject>`，经离屏 2D Canvas 压缩为 Base64 JPEG（按 `0.7 -> 0.4` 质量自适应满足 200KB 体积上限，且主动脱敏 `[contenteditable]` 文本为 `x`）。
- **元素呼吸高亮与拾取（`light` / `follow` / `pick` / `step`）**：在 Closed Shadow DOM 顶层挂载 `pointer-events: none; z-index: 2147483647` 高亮框，带径向渐变呼吸扫光动画；支持键盘步进选区与十字准星点选元素，以 `{ op: "rects", at, free }` 持续向 Shell 上报实时包围盒与空白停靠方位（`end`/`under`）。
- **DOM 级增量预览与热落盘（`preview` / `settle` / `drop`）**：对静态 HTML 制品执行 LCS 节点对齐算法（`xe`/`je`），在不重载页面前提下直接对实时 DOM 做 `find/replace` 预览与回滚（带 `undo` 闭包栈）。

### 3.4 WebGL 零重载文件热更新协议（`hot` + `_files.json`）

3D Workbench 中最核心的体验保障是：**AI 每次修改零件代码发布新版本，浏览器绝不重载整个页面或重建 WebGL2 上下文**。其完整状态机如下：

```mermaid
stateDiagram-v2
  [*] --> ReceiveUpdate: hot.accept(update) 收到新版本通知
  ReceiveUpdate --> ClassifyDiff: 分析 update.required 与 update.changed 路径

  ClassifyDiff --> ContentOnly: 仅 project/* 内容文件变化<br/>且 required === "none"
  ClassifyDiff --> CodeChanged: 命中 engine-bundle/ 或 index.html<br/>或 required !== "none"

  ContentOnly --> AdoptAndFetch: 1. 立即调用 update.adopt()<br/>2. 若 changed 为 null 则拉取新 _files.json 做 SHA-256 Diff<br/>3. 过滤早于本端写入的版本 (olderThanMyWrite)<br/>4. 并发拉取变化文件 (带指数退避重试与 64 并发闸门)
  AdoptAndFetch --> ApplyInPlace: applyRemote(delta, bytesMap)<br/>增量更新内存 VFS -> CAD Worker 重建变更零件网格<br/>-> 保留 WebGL Context + 触发变更新面高亮扫描动画
  ApplyInPlace --> [*]: 更新完成 (零重载)

  CodeChanged --> BusyCheck: 检查页面是否繁忙<br/>(编辑中 / 导出中 / quietFor < 30s)
  BusyCheck --> HybridAdopt: 繁忙且 contentWhileBusy=true:<br/>先 adopt() 应用内容变更，重启排队等待空闲
  BusyCheck --> DeferRestart: 繁忙且不可拆分:<br/>调用 update.defer()，250ms 轮询等待空闲
  BusyCheck --> WarmAndRestart: 空闲:<br/>低优先级 preload 新代码文件 -> 调用 hot.restart()
  HybridAdopt --> WarmAndRestart: 空闲且无未保存更改后触发重启
  DeferRestart --> WarmAndRestart: 空闲后触发重启
  WarmAndRestart --> HotRelay: 通过 window.name.hot.k 向新 iframe 接力内存态<br/>(cad-relay-asked / cad-relay-sent)
  HotRelay --> [*]
```

**核心工程细节**：
1. **代码与内容路径严格二分**：`isCode(path)` 将 `engine-bundle/`、`index.html` 判为代码，`project/*` 判为内容。99% 的 AI 建模迭代只动 `project/*.part.txt` / `main.asm.txt` / `*.tab.txt` / `design.mesh.txt`，全部走 `ContentOnly` 零重载路径。
2. **并发抢占与合并（Coalescing）**：若在拉取 `v2` 文件期间 `v3` 已到达，正在进行的请求通过版本号 `ee !== ke` 立刻取消，未应用的文件变更合并进 `v3` 队列（若连续被抢占超过重试总预算，才降级触发一次全量重启）。
3. **静默期保护（Quiet Detector）**：监听所有 `isTrusted` 输入事件及 `__frame_host_visible`，要求代码热重启必须等待用户至少 **30 秒无交互（`quietFor >= 30_000ms`）**、无未发送编辑且限频为每分钟最多重启 1 次，杜绝打断用户操作。
4. **兄弟帧状态接力（`hot.k` Relay）**：即便是罕见的代码升级重启，Shell 也会在卸载旧 iframe 前同时挂载共享相同 `window.name.hot.k` 的新 iframe，二者通过同源 `window.parent[i]` 直接派发 `cad-relay-asked` / `cad-relay-sent` 同步内存态（`cadState` / `cadStore`），实现相机视角、未保存手绘草图与正在播放的 AI 任务状态无缝延续。
5. **变更几何可视化反馈**：热更新应用后，对比新旧网格（`FNn` 采样面中心距离与法向），在 Three.js 场景中用 Stencil Buffer + 自定义 GLSL 着色器对新增/修改的几何面播放 1.55 秒橙金色扫光动画，让用户一眼看清 AI 刚改了哪里。

---

## 4. 空间批注与 `Change` 上下文回传协议

用户在 3D 视口中点击底部工具栏 **`Change`**（快捷键 `C`）或在零件上点击批注、画笔圈选某一区域后，系统如何把「3D 零件 + 3D 空间点 + 手绘圈选轨迹 + 当前视角」精准穿透沙箱传回 AI 会话？

### 4.1 3D 空间锚点编码协议（突破 `composer_only` 校验的巧妙设计）

3D Workbench 在 manifest 中声明 `comments: { composer_only: true, customAnchors: true }`，启动后向 `comments` 能力注册 `customAnchors({ pinsOutsideMode: true, mode, threads, composing, reveal })`。

由于 `composer_only` 模式下 `comments` 运行时强制校验所有锚点字符串必须符合严格 CSS DOM 路径正则（每段 `^[a-z][a-z0-9-]{0,23}:nth-of-type\([1-9][0-9]{0,3}\)$`，以 `" > "` 连接，最多 10 段），3D 端发明了一套 **结构化伪选择器空间编码协议**：

```text
b<bodyHash>[-<matrixHash>]:nth-of-type(1)
  > p<round(x*100)>:nth-of-type(1)
  > p<round(y*100)>:nth-of-type(1)
  > p<round(z*100)>:nth-of-type(1)
  [> s<sketchId>:nth-of-type(1) | > k<selectionId>:nth-of-type(1)]
  [> r<tabHash>-<bookmark>:nth-of-type(1)]
```

| 编码段 | 含义 | 构造算法与还原逻辑 |
| :--- | :--- | :--- |
| `b<bodyHash>[-<matrixHash>]` | 零件唯一标识 | 对零件原始 ID 做 FNV-1a 32-bit 哈希转 Base36；若同一零件存在多个实例化副本，追加变换矩阵（×1000 取整）哈希消歧 |
| `p<x100> > p<y100> > p<z100>` | 3D 锚点坐标 | 零件局部坐标系（或装配体坐标系）下 `[x, y, z]`（mm）乘 100 取整，保留 0.01mm 精度 |
| `s<sketchId>`（可选） | 3D 画笔圈选记录 | 8 位随机 ID；用户用画笔圈选 3D 区域时，将投影后的平面 `[right, up]` 毫米级矢量笔触与当前相机视图元数据存入 DB `sketches/<sketchId>`（或草稿 `snapshots/drafts/sketches/<sketchId>`） |
| `k<selectionId>`（可选） | 多选几何特征集合 | 8 位随机 ID；用户选中多个面/边/零件后点 `Change`，将完整拓扑选集存入 DB `selections/<selectionId>` |
| `r<tabHash>-<bookmark>`（可选） | 视图 Tab 与动画书签 | 标识该批注落在 `Editor`、`Try it`、`Build it` 还是某 `Stress test` Tab，以及动画/步骤进度书签 |

### 4.2 空间批注完整交互闭环

1. **点选 / 圈选捕获**：
   - 用户点击 3D 零件表面，Raycaster 返回 `{ body, at: [x, y, z] }`；或用画笔在 3D 视口勾勒笔触，先写入 DB `sketches/<sketchId>`。
   - 生成人类与 LLM 双可读的上下文负载：
     - `label`：零件显示名（如 `"Base"`）或 `"Pen drawing"` / `"Canvas"` / `"Sketch"`
     - `detail`：
       - 单点标注：`"On the 3D model's body <bodyId>, at [x, y, z] mm in that part's own axes."`
       - 画笔圈选：`"On a drawing over the 3D model, which --as-seen shows. Pen strokes are in database record sketches/<id>, or else snapshots/drafts/sketches/<id>. The strokes are flat, as [right, up] in mm from their view's center."`
       - 应力测试：`"In the stress test r<hash> (a hash for --refs). ..."`
   - 调用 `customAnchors.compose(encodedAnchor, { x: screenPx, y: screenPy }, { label, detail })`，经 `cap: "comments", method: "openComposer"` 通知 Shell 在该 2D 像素点弹出浮层输入卡。
2. **实时 3D→2D 投影同步（`placed`）**：
   - 只要用户在 3D 视口旋转、缩放或平移相机，工作台在每帧将所有活跃评论线程的 3D 锚点投影到当前屏幕 CSS 像素 `{ [threadId]: { x, y }, composer: { x, y } }`，通过 `{ __fc_placed: { placed } }` 同步给 Shell 浮层，实现红点 Pin 紧贴 3D 模型表面随动。
3. **点击评论反向跳转（`__fc_reveal`）**：
   - 用户在宿主侧评论列表中点击任意批注，Shell 发送 `{ __fc_reveal: { id } }`。
   - 3D 端反解该线程锚点的 `ref`、`bookmark`、`body` 与 `sketchId`，自动切换对应 Tab、高亮零件、跳转动画书签并将相机平滑飞行至最佳观察角度。

### 4.3 `context-send` 与 `ambient` 视图上下文回传协议

除空间批注外，工作台通过两条专用通道将结构化业务上下文传回 Host Chat（已在 `postmessage_log.json` 中实测捕获）：

1. **显式动作投递（`room.sendToClaudeSession` → `viewer_context` `mode: "send"`）**：
   - 典型场景：在 `Build it` 中点击 **Find a shop**、在应力测试中点击 **Explain this result**、在新建视图菜单中点击 **Something else…**。
   - Workbench 调用：
     ```ts
     await claude.room.sendToClaudeSession(
       {
         label: "Find a shop",
         request: "Check the latest files, then link me to shops that deliver here and can make the parts under \"Filament print\".",
         row: "shop",
         rowHash: "r<hash>",
         madeBy: "Filament print",
         name: "Filament print"
       },
       { deliver: "stage", attachPresence: false, onStatus: (st) => { /* queued/sent/failed */ } }
     );
     ```
   - `room` 能力对负载执行极严格的 **安全字符与递归结构校验**（≤4096 字节、最大嵌套 8 层、每对象 ≤64 键、每数组 ≤64 项、禁止不可见控制字符/Bidirectional 覆盖字符/孤立 ZWJ、键名必须匹配合法标识符且禁止原型污染键），再以 `includeUserActivation: true` 经 Shell 转发给 Frame 0：
     ```json
     {
       "__frame_chrome_state": true,
       "state": "viewer_context",
       "mode": "send",
       "uuid": "<artifactId>",
       "id": "v1",
       "data": { "label": "Find a shop", "request": "...", "row": "shop", "madeBy": "Filament print" },
       "label": "Find a shop",
       "presence": null,
       "deliver": "stage",
       "senderActivated": true
     }
     ```
   - `deliver: "stage"` 将结构化上下文卡片预填进 Chat Composer 等用户确认；`deliver: "send"` 直接触发发送；应答返回 `{ to: "pane" | "session" | "new", id }`，后续状态通过 `room` 推送信道 `arm: "claude_send"` 回传。

2. **隐式环境快照（`viewer_context` `mode: "ambient"`）**：
   - 工作台内所有视图状态原子（相机 `toward`/`right`、`zoom: { center, spanMm, fitsAll }`、`up`、`tool`、`mode: "model"|"tab"`、`tab`、`buildShows`、`buildStep`、`printer: { name, bedMm }`、`howToPrintDialog`、`settingsDialog`、`gesturesFor`、`exportDialog`、`viewingOldVersion` 等）在变更后经 150ms 防抖与白名单 Schema 校验器序列化，同步给 Shell 并以 `state: "viewer_context", mode: "ambient"` 上报 Frame 0，供下一轮对话自动附带给 Agent（大字段如 `stepTitlesByNumber` 标记在 `onlyInRecord` 中，仅落盘 DB `data/users/<uid>/view` 避免撑爆信令帧）。

---

## 5. 文件虚拟化、版本快照与客户端下载桥接

### 5.1 三层文件虚拟化架构（VFS + CAS + Blob）

结合 `case1/_files.json`、`case2/_files.json` 与 `network_log.json`，制品文件系统采用 **清单驱动 + 内容寻址重定向 + 独立二进制 Blob** 的三层存储模型：

| 层级 | URL 形态 | 存储内容 | 缓存与读取策略 |
| :--- | :--- | :--- | :--- |
| **1. 版本清单与逻辑 VFS** | `/_f/<verHash>/_files.json`<br>`/_f/<verHash>/<path>` | `ver`（时间戳-短哈希，如 `1798168972-8f47`）及全部文件路径到 `{ sha256, size, contentType }` 的映射；分为 `engine-bundle/`（引擎代码/语言包/内核/物理/材质库）与 `project/*`（当前 3D 设计源码、网格、应力结果、Tab 配置） | 小文本文件直接 200 返回；客户端本地维护 `Map<path, { sha256, bytes }>`，热更新时只拉取 `sha256` 变更项 |
| **2. 内容寻址大对象（CAS）** | `/_cas/<sha256>/<path>` | 大体积只读静态资产与生成网格：如 CAD WASM 分片（`kernel/piece-1..5.txt`，单片 4.19MB）、Solver 分片（`solver/piece-1..3.txt`）、`project/design.mesh.txt`（可达 6MB+）、`project/firm_press.stress.txt` | 请求 `/_f/<verHash>/<bigFile>` 时边缘节点返回 **`302` 重定向**至 `/_cas/<sha256>/<path>`，实现跨版本、跨项目的永久强缓存（`immutable`） |
| **3. 动态二进制 Blob** | `/_blob/<32hex>` | 用户导入的外部 STL/STEP 文件、运行时计算缓存（`caches` 集合索引）、运行时上传的图片/媒体 | 通过 `assets.upload()` 写入，通过标准 `fetch('/_blob/<id>')` 读取 |

**`project/` 逻辑文件约定**：
- `manifest.txt`：锁定引擎版本 `{"kernel":1,"assets":1}`，避免旧设计因内核升级几何漂移。
- `design.json`：设计元信息（标题、单位、风险提示、推荐后续动作 `suggest[]`）。
- `main.asm.txt` & `*.part.txt`：装配体与参数化零件源码。
- `preview.mesh.txt` & `design.mesh.txt`：粗/精两级预烘焙网格（加速首屏渲染，随后由客户端 CAD Worker 接管交互编辑）。
- `try_it.tab.txt` / `build_it.tab.txt` / `*.test.txt` / `*.stress.txt`：物理场景、组装打印步骤与有限元应力测试数据。
- `printer.txt` / `saved-views.json` / `change.json`：用户打印机预设、保存视角以及最近一次 AI 变更标题/原因。

### 5.2 版本历史与快照恢复（`v1..v4`）

版本历史完全构建于 `db`（`versions` + `snapshots` 集合，规则限定仅 `admin` 读写）与 `artifact.publish`（带 `ifMatch` 乐观锁）之上：

1. **版本记录 Schema（`versions/<number>-<hash>`）**：
   ```ts
   interface DesignVersionRecord {
     number: number;          // 递增版本号 (1, 2, 3, 4...)
     hash: string;            // 全部设计文件规范化 JSON 的 SHA-256 前 64-bit Base36 摘要
     pins: { kernel: number; assets: number } | null;
     at: number;              // 毫秒时间戳
     by: 'AI Assistant' | 'By hand' | '';
     who?: string;            // 操作者 userId
     name?: string;           // 用户自定义版本备注名
     summary: string;         // 自动 Diff 生成的变更摘要（或取自 project/change.json.title）
     reason?: string;         // 变更原因（取自 project/change.json.reason）
     noteHash: number;        // change.json 哈希防重复归因
     neverWarned?: boolean;
   }
   ```
2. **智能防抖归档**：手动编辑与 AI 回合变更走不同合并延迟窗口；若两次提交仅是元数据/时间戳微调且核心几何源码哈希一致（`jsr` 判定等价），则合并覆盖最新记录而非制造碎片版本。
3. **版本切换与非破坏性 Restore**：
   - 查看历史版本（`v1..v4`）时，仅在前端加载对应快照并渲染（支持 **Show changes** 与任意版本对比 `comparedWithVersion`），不改写线上 VFS。
   - 点击 **Restore this version** 时：先将当前未归档状态强制打一个保护快照；比对目标版本与当前线上文件差异；对于当前线上存在但历史版本未记录且非受管的文件自动重命名为 `*_old.*` 保留；最后通过单批次带 `ifMatch` SHA-256 校验的 `artifact.publish(patch)` 原子提交，触发全局版本推进。

### 5.3 客户端 3MF / STL / STEP / ZIP 导出与下载桥接

3D 模型的工业格式导出全部在客户端 Web Worker（CAD / Convert Worker）完成，随后跨越沙箱边界落盘：

1. **双入口触发**：
   - **工作台内触发**：用户在 `Build it` / 零件菜单点击导出（`3MF`、`STL`、`STL for a shop (ZIP)`、`STEP`、`SVG/DXF`），直接生成二进制后调用 `claude.downloads.save({ filename, data: arrayBuffer })`。
   - **宿主顶栏触发**：Host Chat / Shell 的导出菜单（基于 Frame 2 在 `chrome.exports` 上报的 `[{format:"step"},{format:"stl"},{format:"3mf"},{format:"zip"}]`）点击后，Shell 下发：
     ```json
     {
       "__frame_chrome_cmd": true,
       "cmd": "export",
       "format": "3mf",
       "request": "<16-64char-request-id>",
       "interactive": true,
       "bundle": false,
       "windowMs": 120000
     }
     ```
     工作台完成网格/切片/B-Rep 转换后，调用 `claude.downloads.save({ filename, data: arrayBuffer, request })` 回传。
2. **零拷贝传输与状态闭环**：
   - 字节数据以 `Transferable` (`[arrayBuffer]`) 移交至 Shell，避免 50MB+ 高精度 STL/STEP 在主线程结构化拷贝导致卡顿。
   - 若转换耗时较长，Shell 可下发 `{ __frame_chrome_cmd: true, cmd: "export_time", request, leftMs }` 同步剩余时限；传输期间 `downloads` stub 收到 `__frame_cap_ack` 自动延长超时至 15 分钟。
   - 3MF 导出文件内嵌各零件的打印参数（壁厚、填充率、层高，在 Bambu Studio / OrcaSlicer 中映射为高度范围覆盖设置）与自动排版结果；混合工艺设计自动将 3MF 与装配体 STEP/STL 打包为 ZIP。

---

## 6. Clean-Room `open3dbuilds` 全栈通信架构（Next.js + Node.js）

在独立开源项目 `open3dbuilds` 中，我们 **不再受限于外部封闭聊天宿主**，但仍需保留这套经过生产验证的解耦架构的三大优势：
1. **WebGL 零重载热更新**（AI 边改源码、3D 视口边增量更新与扫光高亮）；
2. **实时双向协同与 AI 3D 光标跟随**（AI 推步骤与视角、用户随时无缝接管、空间批注精准回传）；
3. **部署模式双兼容**：默认采用 **单源一体化模式（Single-Origin Native Mode）**（Next.js 同页左栏 Chat + 右栏 3D Workbench，零 iframe 延迟与内存翻倍）；同时通过抽象传输层，**可选开启 iframe 沙箱隔离模式（Optional Iframe Sandbox Mode）** 用于公开嵌入分享或第三方渲染插件隔离。

### 6.1 总体全栈通信架构

```mermaid
flowchart LR
  subgraph Client["Browser Client (Next.js App)"]
    ChatPanel["Chat & Agent Timeline Panel<br/>(Composer + Context Cards + Sub-Agent Pills)"]
    Bridge["WorkbenchHostBridge<br/>(InProcessBridge 默认 | IframePostMessageBridge 可选)"]
    WB["3D Workbench<br/>(Three.js WebGL2 + 空间批注 + AI 3D 光标)"]
    Workers["Web Workers<br/>(CAD B-Rep/Mesh | MuJoCo Physics | FEA Solver | 3MF/STL/STEP Exporter)"]
  end

  subgraph Server["Node.js / Next.js Backend"]
    RestAPI["REST API (/api/projects/*, /api/cas/*, /api/blobs/*)"]
    SSE["SSE Stream (/api/chats/[id]/stream)<br/>LLM Token + Tool Call + Sub-Agent Status"]
    WSHub["WebSocket Hub (/ws/projects/[id])<br/>VFS Hot-Reload + Presence + Cursor + Asks + Comments"]
    Orchestrator["Multi-Agent Orchestrator<br/>(Main / CAD / Sketch / Scene / Build / Sim)"]
    Store["PostgreSQL (Projects/Versions/Comments/Docs)<br/>+ S3/R2/Local CAS (SHA-256 Objects & Blobs)"]
  end

  ChatPanel <--> Bridge
  Bridge <--> WB
  WB <-->|"Transferable ArrayBuffer"| Workers

  ChatPanel <-->|"SSE (下行流) + POST (发消息/上下文卡片)"| SSE
  SSE <--> Orchestrator
  Orchestrator <-->|"写入 VFS / 推 Cursor / 推 Ask / 更新 Job 状态"| Store
  Orchestrator -->|"发布实时事件"| WSHub
  WB <-->|"REST (VFS 读写/CAS 缓存/Blob/版本)"| RestAPI
  WB <-->|"WebSocket (双向低延迟同步)"| WSHub
  RestAPI <--> Store
  WSHub <--> Store
```

### 6.2 四大传输通道职责划分

| 通道 | 端点约定 | 方向 | 承载数据与 QoS 策略 |
| :--- | :--- | :--- | :--- |
| **1. REST API** | `/api/projects/:id/files` (`_files.json` + OCC 批量写)<br>`/api/cas/:sha256/:path*` (`Cache-Control: public, max-age=31536000, immutable`)<br>`/api/blobs` & `/api/blobs/:blobId`<br>`/api/projects/:id/versions` & `.../restore`<br>`/api/projects/:id/sketches/:sketchId` | 双向请求-响应 | 强一致性读写；文件发布强制 `If-Match` SHA-256 乐观锁（冲突返回 `409` 附带最新 `liveSha` 列表）；大网格/WASM 分片 302 重定向到 CAS 永久缓存 |
| **2. SSE（Server-Sent Events）** | `POST /api/chats/:chatId/messages`<br>`GET /api/chats/:chatId/stream?after=<seq>` | Server → Client | 主 Agent 文本流、结构化提问卡片、后台子 Agent（CAD/Sketch/Scene/Build/Sim）创建/完成/失败事件；支持 `Last-Event-ID` 断线续传 |
| **3. WebSocket（全双工实时通道）** | `wss://<host>/ws/projects/:projectId` | 双向全双工 | 1. **VFS 热更新推送**：`vfs:version_bump`（含 `fromVer`, `toVer`, `changed[]`），替代轮询，触发客户端零重载增量更新<br>2. **AI 3D 光标与视口控制**：`agent:cursor_steps`、`agent:view_ask`、`client:view_answer`<br>3. **Presence 与协同**：30Hz 节流 `presence:patch`、20s 心跳、150s 过期、多端/AI 跟随<br>4. **批注与任务态实时同步**：`comment:upsert`/`comment:resolve`、`job:status`、`ambient:sync` |
| **4. Typed Bridge / Worker 通道** | 同进程事件总线 (`InProcessBridge`)<br>或可选隔离帧 (`IframePostMessageBridge`)<br>+ `Worker.postMessage` | 浏览器进程内 / 跨帧 / 跨线程 | 统一封装 Host Chat ↔ 3D Workbench 交互（上下文卡片投递 `context:send`、环境视图同步 `context:ambient`、外壳动作 `chrome:cmd`、导出下载 `download:save`、批注模式联动）；重计算与 3MF/STL/STEP 编码全部下沉 Web Worker 并用 `Transferable` 零拷贝传输 |

---

### 6.3 Clean-Room 核心 TypeScript 协议与接口定义

以下接口可直接作为 `packages/protocol/src/index.ts` 落入 `open3dbuilds` monorepo，同时被 Next.js 前端、可选 iframe 沙箱适配器、Node.js WebSocket Hub 及 Multi-Agent Orchestrator 共享：

```ts
// ============================================================================
// 1. 通用错误、版本与 VFS 虚拟文件系统协议
// ============================================================================

export type ProtocolErrorCode =
  | 'invalid_argument'
  | 'conflict'
  | 'not_found'
  | 'not_granted'
  | 'rate_limited'
  | 'too_large'
  | 'too_many_files'
  | 'unsupported_type'
  | 'timeout'
  | 'revoked'
  | 'upstream_error';

export interface ProtocolError {
  code: ProtocolErrorCode;
  message: string;
  retryAfterMs?: number;
  conflicts?: Array<{ path: string; expected: string | null; actual: string | null }>;
}

/** 对应 _files.json 清单 */
export interface VfsManifest {
  ver: string; // e.g. "<epochSec>-<shortHash>"
  files: Record<string, VfsFileEntry>;
}

export interface VfsFileEntry {
  sha256: string;      // 64 lowercase hex
  size: number;        // bytes
  contentType: string; // bare media type
  casRedirect?: boolean; // true 表示大文件，GET 逻辑路径将 302 到 /api/cas/<sha256>/<path>
}

export type VfsWriteOp =
  | { content: string | ArrayBuffer; contentType?: string; ifMatch?: string | null }
  | { delete: true; ifMatch?: string }
  | null;

export interface VfsPublishRequest {
  files: Record<string, VfsWriteOp>; // 单次最多 256 个路径
  changeMeta?: { title: string; reason?: string; by: 'agent' | 'user' };
}

export interface VfsPublishResult {
  ver: string;
  changed: VfsFileDelta[];
}

export interface VfsFileDelta {
  path: string;
  kind: 'added' | 'modified' | 'removed';
  fromSha256: string | null;
  toSha256: string | null;
  scope: 'content' | 'code'; // content -> WebGL 零重载热更新; code -> 空闲时延迟重启
}

// ============================================================================
// 2. 3D 视口环境上下文、空间批注与 Context-Send 协议
// ============================================================================

export type Vec3 = [number, number, number];

export interface CameraState {
  toward: Vec3; // 视线方向单位向量
  right: Vec3;  // 相机右向单位向量
}

export interface ZoomState {
  center: Vec3;     // 观察中心 (mm)
  spanMm: number;   // 视口覆盖跨度 (mm)
  fitsAll: boolean;
}

export interface SectionState {
  axis: 'x' | 'y' | 'z';
  mm?: number;
  at?: number; // 0..1 归一化位置
  keeps?: 'above' | 'below';
}

/** 环境上下文快照：低频自动同步给 Host 与 Agent */
export interface AmbientViewerContext {
  mode: 'model' | 'tab';
  tabId?: string;          // 'editor' | 'try_it' | 'build_it' | stress test id
  dirty: boolean;
  previewing: boolean;
  up: 'y' | 'z';
  camera: CameraState;
  zoom: ZoomState;
  tool: 'Select' | 'Measure' | 'Change' | 'EditByHand' | 'Section';
  explode?: number;        // 0..1
  section?: SectionState | null;
  hiddenParts?: string[];
  selectedParts?: string[];
  displayStyle?: 'Standard' | 'Realistic' | 'PartColors';
  ghost?: boolean;
  buildStep?: { stage: string; number: number; partId?: string; playing: boolean };
  printer?: { name: string; bedMm: Vec3 };
  viewingOldVersion?: number | null;
  onPhone: boolean;
  gesturesFor: 'trackpad' | 'mouse';
}

/** 3D 空间锚点（Clean-Room 结构化版本，可选序列化为兼容 iframe 校验的伪路径） */
export interface SpatialAnchor3D {
  bodyId: string;
  instanceHash?: string;     // 同零件多实例变换矩阵消歧
  pointMm: Vec3;             // 0.01mm 精度空间点
  sketchId?: string;         // 关联矢量手绘草图记录 (sketches/<id>)
  selectionId?: string;      // 关联多选拓扑特征记录 (selections/<id>)
  tabId?: string;
  bookmark?: number;         // 动画或组装步骤书签
}

export interface SpatialSketchRecord {
  id: string;
  bodyId: string;
  camera: CameraState;
  zoom: ZoomState;
  /** 视图平面坐标系下的二维折线笔触，单位 mm，原点在视图中心 */
  strokes: Array<{ pointsMm: Array<[number, number]>; color?: string }>;
}

export interface SpatialCommentThread {
  id: string;
  anchor: SpatialAnchor3D;
  label: string;             // e.g. "Base" | "Pen drawing"
  detail: string;            // 供 LLM 直接消费的精确空间坐标与草图索引描述
  resolved: boolean;
  messages: Array<{
    id: string;
    authorId: string;
    authorKind: 'user' | 'agent';
    body: string;
    createdAt: number;
  }>;
  agentState?: 'idle' | 'queued' | 'working';
}

/** 显式 Context-Send：从 3D 工作台按钮一键向 Chat Composer 投递结构化卡片 */
export interface ContextSendPayload {
  id: string;
  label: string;             // 卡片标题，如 "Find a shop" / "Explain this result"
  request: string;           // 预填充或直发的自然语言指令
  deliver: 'stage' | 'send'; // stage=填入输入框待确认; send=立即触发 Agent
  attachAmbient: boolean;    // 是否自动附带当前 AmbientViewerContext
  metadata: Record<string, string | number | boolean | null>;
}

export interface ContextSendStatusEvent {
  id: string;
  state: 'staged' | 'queued' | 'working' | 'done' | 'failed';
  reason?: string;
}

// ============================================================================
// 3. AI 实时 3D 光标 (Following Agent) 与远程视口控制 (Ask/Answer) 协议
// ============================================================================

export interface AgentCursorStep {
  say: string;               // 光标旁状态胶囊文案 (<= 80 chars)，如 "Placing the angle notches"
  part?: string;             // 目标零件 ID 或 "main"
  at?: Vec3;                 // 装配体坐标 (mm)
  look?: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'home';
  section?: string;          // e.g. "y=0"
  move?: string;             // 演示运动的关节名
  apart?: boolean;           // 临时展开爆炸视图
  bed?: number | string;
}

export interface GeometryFilter {
  kind: 'part' | 'face' | 'edge';
  parts?: string[];
  features?: string[];
  except?: string[];
  shapes?: Array<'flat' | 'hole' | 'round' | 'curved' | 'straight' | 'circle'>;
  facing?: Vec3;
  along?: Vec3;
  diameter?: [number, number];
  size?: [number, number];
}

export interface AgentViewAsk {
  askId: string;
  tab?: string;
  camera?: Partial<CameraState>;
  zoom?: Partial<ZoomState>;
  explode?: number | null;
  section?: SectionState | null;
  hidden?: string[] | null;
  only?: string[];
  display?: { ghost?: boolean };
  style?: 'Standard' | 'Realistic' | 'PartColors';
  select?: GeometryFilter[];
  faceSelection?: boolean;
  fitSelection?: boolean;
  reset?: boolean;
  /** 手把手 UI/3D 引导演示步骤 */
  steps?: Array<AgentCursorStep & {
    click?: string | Vec3;
    point?: string;
    set?: string;
    amount?: string;
    count?: number;
    hide?: string[];
  }>;
  speed?: number; // 0.25 .. 1.0
}

export interface ClientViewAnswer {
  askId: string;
  status: 'playing' | 'played' | 'applied' | 'interrupted' | 'error';
  selected?: string[];
  error?: string;
}

export interface BackgroundJobState {
  jobId: string;
  role: 'cad' | 'sketch' | 'scene' | 'build' | 'simulation' | 'safety';
  affectsModel: boolean;     // true -> 渲染模型「构筑中」状态
  status: 'running' | 'done' | 'stopped' | 'failed';
  tabAction?: { mode: 'add' | 'redo'; tabTitle: string; doing: string };
}

// ============================================================================
// 4. WebSocket 全双工实时同步帧协议 (/ws/projects/:projectId)
// ============================================================================

export type ServerToClientWsEvent =
  | { type: 'hello_ack'; peerId: string; userId: string; role: 'owner' | 'editor' | 'viewer'; serverTime: number }
  | { type: 'vfs:version_bump'; fromVer: string; toVer: string; required: 'none' | 'hot-restart' | 'hard-reload'; changed: VfsFileDelta[] }
  | { type: 'room:presence'; peerId: string; userId: string | null; kind: 'agent' | 'viewer'; presence: Record<string, unknown>; ts: number }
  | { type: 'room:gone'; peerId: string }
  | { type: 'room:event'; topic: string; peerId: string; kind: 'agent' | 'viewer'; data: unknown }
  | { type: 'agent:activity'; working: boolean; asking: boolean; waitsOnYou: boolean; stopped: boolean; jobs: BackgroundJobState[] }
  | { type: 'agent:cursor_steps'; batchId: string; steps: AgentCursorStep[] }
  | { type: 'agent:view_ask'; ask: AgentViewAsk }
  | { type: 'agent:next_suggestions'; tools: string[]; buttons: Array<{ label: string; steps?: AgentViewAsk['steps'] }> }
  | { type: 'comments:sync'; threads: SpatialCommentThread[] }
  | { type: 'context:status'; event: ContextSendStatusEvent };

export type ClientToServerWsEvent =
  | { type: 'presence:patch'; patch: Record<string, unknown> }
  | { type: 'room:emit'; topic: string; data: unknown }
  | { type: 'ambient:update'; context: AmbientViewerContext }
  | { type: 'client:view_answer'; answer: ClientViewAnswer }
  | { type: 'agent:cursor_ack'; batchId: string }
  | { type: 'ping'; ts: number };

// ============================================================================
// 5. Host <-> Workbench 统一抽象桥（单源同进程 & 可选 iframe 沙箱通用）
// ============================================================================

export type ExportFormat = '3mf' | 'stl' | 'step' | 'zip' | 'svg' | 'dxf';

export interface ChromeSnapshot {
  v: 1;
  savedState?: 'saved' | 'saving' | 'dirty';
  exports: Array<{ format: ExportFormat; disabled?: boolean; variants?: Array<{ id: string; disabled?: boolean }> }>;
  actions: Array<{ id: string; disabled?: boolean }>;
  activeTab: string;
}

export type ChromeCommand =
  | { cmd: 'action'; id: string; peerId?: string }
  | { cmd: 'export'; format: ExportFormat; requestId: string; variant?: string; bundle?: boolean; windowMs?: number };

export interface DownloadSaveRequest {
  filename: string;
  data: ArrayBuffer | Blob;
  requestId?: string; // 关联 ChromeCommand.export
}

/**
 * 统一宿主桥接契约：
 * - 单源模式：InProcessHostBridge 直接基于 EventTarget/Zustand 零序列化调用；
 * - 沙箱模式：IframeHostBridge 通过 postMessage + __frame_key + brokerGen + Transferable 转发。
 */
export interface WorkbenchHostBridge {
  readonly mode: 'in-process' | 'iframe-sandbox';
  readonly usableCapabilities: ReadonlySet<
    'artifact' | 'assets' | 'comments' | 'db' | 'downloads' | 'embed' | 'room' | 'user' | 'permissions' | 'ui'
  >;

  // 外壳与视口双向编排
  reportChrome(snapshot: ChromeSnapshot): void;
  onChromeCommand(handler: (cmd: ChromeCommand) => void): () => void;
  reportAmbientContext(ctx: AmbientViewerContext): void;
  sendContextToChat(payload: ContextSendPayload, onStatus?: (ev: ContextSendStatusEvent) => void): Promise<{ to: 'pane' | 'session'; id: string }>;

  // 空间批注联动
  openSpatialComposer(anchor: SpatialAnchor3D, screenPx: { x: number; y: number }, meta: { label: string; detail: string }): Promise<{ opened: boolean }>;
  updateProjectedPins(pins: Record<string, { x: number; y: number } | null>): void;
  onRevealComment(handler: (threadId: string) => void): () => void;

  // VFS 与导出下载
  publishFiles(req: VfsPublishRequest): Promise<VfsPublishResult>;
  saveDownload(req: DownloadSaveRequest): Promise<{ status: 'saved' | 'declined' }>;
  uploadBlob(blob: Blob, contentType: string): Promise<{ id: string; url: string; size: number }>;
}

// ============================================================================
// 6. 可选 iframe 沙箱模式专用 postMessage 强类型信封（仅隔离部署启用）
// ============================================================================

export interface SandboxRpcEnvelope {
  __o3d_cap: true;
  cap: string;
  id: string;
  method: string;
  args: unknown[];
  channelKey: string;  // 由 window.name 注入的随机 128-bit 密钥
  brokerGen: number;   // Broker 世代号，重连递增并自动 cut 旧请求
  holds?: boolean;
}

export type SandboxBrokerReply =
  | { __o3d_cap_ack: true; id: string }
  | { __o3d_cap_r: true; id: string; result?: unknown; error?: ProtocolError }
  | { __o3d_cap_rewired: true; brokerGen: number; caps: string[] };
```

### 6.4 单源模式 vs 可选沙箱模式选型指南

| 维度 | Single-Origin Native 模式（`open3dbuilds` 默认） | Optional Iframe Sandbox 模式（嵌入/多租户可选） |
| :--- | :--- | :--- |
| **适用场景** | 自托管/开源 `open3dbuilds` 主应用（左 Chat + 右 3D Workbench） | 公开只读分享嵌入第三方站点、允许用户运行不可信自定义脚本插件 |
| **通信实现** | `InProcessHostBridge`（直接内存回调 + 共享 Zustand Store） | `IframeHostBridge`（独立子域 + `postMessage` + `channelKey` + `brokerGen` + `Transferable`） |
| **空间批注 UI** | 直接作为 React Overlay 叠在 Three.js `<canvas>` 上，零坐标同步延迟 | 沿用 `updateProjectedPins` 跨帧投影 + Shell 浮层渲染 |
| **WebGL 零重载热更新** | WebSocket 收到 `vfs:version_bump` 直接驱动本地内存 VFS 增量拉取并通知 CAD Worker，**0 毫秒帧切换** | 相同机制；代码变更时通过 `hot.k` 兄弟帧交接内存态 |
| **客户端导出下载** | Worker `postMessage(arrayBuffer, [arrayBuffer])` 回主线程后直接 `<a download>` | Worker → Sandbox → `Transferable postMessage` → Shell 清洗后下载 |
| **安全隔离边界** | 服务端严格校验 `projectId` 权限 + OCC `If-Match` + 参数化 CAD DSL 沙箱 Worker（无 DOM/网络权限） | 额外增加浏览器级独立 Origin 沙箱 + CSP 隔离 |

---

## 7. 关键工程落地检查清单（Implementation Checklist）

1. **永远保持 WebGL Context 存活**：AI 每次修改 `.part.txt` / `.asm.txt` / `.tab.txt` 都走 WebSocket `vfs:version_bump` + CAS 增量拉取，只有引擎代码升级才提示或空闲热重启。
2. **两阶段超时与并发乐观锁**：大文件上传与 3MF/STL/STEP 导出必须实现 `ack` 超时续期（130s → 900s）；多后台子 Agent（CAD / Sketch / Scene / Build）并发写 VFS 必须全部强制 `If-Match: <sha256>`，冲突时自动合并或提示重试，防止后写覆盖前写。
3. **AI 3D 光标礼让优先**：任何可信用户鼠标/触摸/滚轮/键盘事件必须在捕获阶段（`capture: true`）立即触发 `handOver()`，绝不与用户抢夺 3D 相机控制权，同时保存 `personsView` 支持一键恢复。
4. **3D 空间批注双轨存储**：轻量空间坐标、零件哈希与自然语言 `detail` 随批注同步给 LLM；重量级矢量圈选笔触（`sketches/<id>`）与多选面/边拓扑集合（`selections/<id>`）落盘数据库并按需引用，既不撑爆 Prompt 也不丢精度。
5. **CAS 302 不可变分片分发**：CAD WASM、物理引擎、应力求解器及预烘焙 `design.mesh.txt` 必须统一经 `/api/cas/<sha256>/<path>` 强缓存分发，确保二次打开或版本切换瞬间就绪。
