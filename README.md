# dsh_costx0_api

在 DeepSeek Harness 里添加一个“由你本人作答”的模型。没有 API Key、没有 token 账单，唯一的成本是你回消息的时间。

仓库：<https://github.com/wuhao20100108/dsh_costx0_api>

## 它做了什么

- **安装引导**：插件装好后，设置弹窗会提示你进入设置填写名字。
- **设置页**：Settings 里新增 `dsh_costx0_api` 一栏，用来编辑名字、查看待回答请求。
- **模型身份**：确认名字后，模型选择栏出现 `<你的名字>_AI(humAn beIng)`；没填名字前该 provider 不广告任何模型，不会出现在选择器里。
- **推理等级**：模型声明 `摸鱼 / 认真 / 深思` 三档，随请求一起送进收件箱；作答卡里以「本轮推理强度」显示在回答框正上方。
- **会话内作答**：打开任意会话，顶部标签栏（对话 / 轨迹 / 审批 / …）里会多出 `humAn beIng` 一栏，点进去就能看到并回答待处理请求，不用跳去设置页；标签页最上方还有一行「对话名」，可以直接给当前对话重命名（重命名会写入 `session/title` 事件并钉住标题）。
- **请求染色的阅读视图**：作答台把请求拆成结构化段落——系统提示词按小节分成「系统指令 / 工具定义 / 规则约束 / 工作流程 / 输出格式 / 示例」，会话按「用户消息 / 助手消息 / 工具结果」分块；每段有颜色、标签和行数字数，可单独折叠。历史消息默认收起（`展开历史消息（N 段）`），只把**本轮新消息**高亮显示，避免在一长串历史里找问题。DSH 注入的 `<system-reminder>` 和 `Time sampled…` 之类的运行时元数据会先被剥掉，不会被误认成“本轮问题”。
- **清爽的作答台**：进入 `humAn beIng` 标签后，DSH 自己的聊天输入框会被临时隐藏（插件注入一条 `[data-conversation-scroll]:has(...)` 作用域样式，离开本栏自动恢复）；「可用工具」收成一行可展开的按钮，默认折叠，不再占满屏。
- **回答链路**：会话调用该模型时，Host 里的 adapter 挂起这一次生成，请求进入收件箱；你提交答案后，答案以流式文本（block-start → text-delta → block-end → usage → finish）返回原会话。等待期间 adapter 每 20 秒发一个空 delta 保活，人想多久都可以。

## 布局

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 半身：注册 `dsh-costx0-human` provider、人类作答 adapter、`/api/dsh-costx0-api` JSON API |
| `segments.js` | 共享：把 `messages` 拆成可染色的结构化段落（系统小节分类 + 本轮标记） |
| `client.js` | Browser 半身：`settings.onboarding` 安装引导 + `settings.section` 设置页 + `conversation.view` 的 `humAn beIng` 作答标签页 |
| `cordis.patch.yml` | bundle patch，把 Host 半身插进 profile |
| `locale/{zh,en}.json` | 插件卡片文案（`meta.title` / `meta.description`，`meta.detail` 指向详细文档） |
| `detail/{zh,en}.md` | 插件详情页的长文介绍（必须是相对包根目录的 Markdown 路径） |
| `icon.svg` | 插件图标 |

## 数据存放

用户名字存于 `$DSH_HOME/dsh_costx0_api/settings.json`（`DSH_HOME` 未设置时为 `~/.dsh/dsh_costx0_api/settings.json`），写入使用临时文件 + rename。

## 当前骨架的边界

- 只支持文本答案，暂不支持工具调用（tool-calls）回放；收件箱会列出本次请求可用的工具，但提交仍按纯文本处理。
- 一次「agent 步骤」= 一次人工回答；多步任务会连续弹请求。
- 会话标题请求已在 adapter 内自动生成（取用户原话的前 10 个字），不会进收件箱；压缩（compaction）直接拒答、不伪造摘要（历史保持原样）；自动审查（auto-review）仍会排队，需要人工处理。
- 作答卡左侧有「拒答」按钮，一键提交预设拒答词；「跳过本条」会让本轮以中止结束。
- 收件箱快照落盘到 `$DSH_HOME/dsh_costx0_api/pending.json`：插件重载后，之前没答完的请求会以「上次运行遗留」只读卡片恢复，可关闭记录但不能补答（等待的流已中断）。
- 等待期间每 20 秒发一个空 delta 保活（可用 `DSH_COSTX0_API_HEARTBEAT_MS` 调整），所以人类可以慢慢想；点「跳过」或调用方取消时，本轮以 `finish { kind: 'aborted' }` 结束。
- 收件箱是内存队列，重载插件或重启后丢失。

## 子代理派发（0.4.0）

当一次请求的工具列表里出现 `subagent` 类工具（名称以 `subagent` 开头，在请求卡片顶部的「可用工具」里可以看到），`humAn beIng` 页的作答卡会多出一块紫色「子代理」面板：

- **任务描述**（必填）：3–5 个词，给人看。
- **初始 prompt**（必填）：交给子代理的完整任务说明。
- **名称**：可选，小写字母/数字/连字符。
- **子代理模型**：只有当 DSH 子代理工具开放了 `provider`/`model`/`reasoning_effort` 参数时才出现，留空表示继承当前会话模型。
- **子代理预设**：工具暴露 `agent_preset` 时出现。

点「派发子代理」后，插件把表单转成真正的 tool call（`finish: tool-calls`），DSH 会真的拉起子代理，而不是把它当成一段文本。

面板默认折叠成一行「▸ 子代理（N 个工具）」，点标题才展开，不会挤占回答区；三档推理的提示文案对应「划水摸鱼ing…… / Let me…… / 深度思考……」。

识别与限制：只识别名称以 `subagent` 开头的工具；人类一次派发对应一个工具调用；若工具 schema 没有开放模型选择，面板只显示其余字段（这是 DSH 的模型选择策略决定的，插件不越权）。

## 工具调用（0.5.0）

请求卡片里只要有工具（「可用工具」一行），作答卡就会出现可折叠的「调用工具（N 个可用）」：

- **下拉 + 搜索**：工具多时输入关键字过滤；选中的工具会显示说明。
- **schema 表单**：按参数类型渲染文本框、数字框、布尔勾选、枚举下拉；`*` 表示必填。
- **JSON 兜底**：对象/数组参数用 JSON 子编辑；勾「高级模式」可整体手写 arguments。
- **提交前校验**：必填缺失、数字不合法、JSON 写错都会原地报错，不会发出半成品。
- **真实执行**：提交后 adapter 流出 `tool-call` chunk（`finish: tool-calls`），DSH 真的执行该工具；回文本才是 `finish: stop`。
- **子代理工具**（`subagent*`）仍走上方紫色面板，不重复出现在这里。

## 安装

```bash
# 在 DSH 里通过插件安装入口选择本目录，或使用 plugin_manager install_bundle 指向本目录
```

安装后在 Settings → dsh_costx0_api 填写名字即可。装好后顶部标签栏出现 `humAn beIng`，模型选择栏出现 `<你的名字>_AI(humAn beIng)`。

## 自检

```bash
NODE='/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
ELECTRON_RUN_AS_NODE=1 "$NODE" scripts/smoke.mjs          # Host 半：姓名门控 / 队列 / 流式 chunk / 中止
ELECTRON_RUN_AS_NODE=1 "$NODE" scripts/client-smoke.mjs   # Browser 半：slot 注册 + 组件可渲染
ELECTRON_RUN_AS_NODE=1 "$NODE" scripts/verify-detail.mjs  # 详情文档：meta.detail 能解析成可读 Markdown
ELECTRON_RUN_AS_NODE=1 "$NODE" scripts/segments-test.mjs  # 段落：系统小节分类、历史/本轮分离
ELECTRON_RUN_AS_NODE=1 "$NODE" scripts/segments-reminder-test.mjs  # 段落：剥掉 system-reminder / 运行时元数据
```

## 还没做的（除工具调用外）

- **收件箱按会话隔离**（已做）：`humAn beIng` 标签页只显示当前会话与子代理的请求，每条带「第 N 步」「子代理 · 名字」「已省略 N 条更早消息」；设置页保留全局列表，避免跨会话答错。
- **审查策略**：`auto-review` 仍会进收件箱；若要完全无人值守，需要再定策略（目前保持人工）。
- **上下文诚实化**：adapter 只把最近 8 条、1.2 万字符以内的消息送进作答卡，但对外声称 131072 窗口。计划要么按真实窗口传，要么把窗口调小交给 DSH 更早压缩，并在作答卡上标“已截断”。
- **收件箱持久化**（已做）：快照写 `pending.json`，重载后未答完的请求恢复为只读「上次运行遗留」记录，可关闭；跨进程继续作答需要会话流还活着，暂不支持。
- **截断提示**：超长请求被裁剪时在作答卡上给出明确提示（当前只静默截断）。
- **打包与演示**：README 截图、演示 GIF、版本发布记录。

## 踩坑记录

- `locale/<lang>.json` 里的 `meta.detail` **不是介绍文案本身**，而是相对包根目录、以 `.md` 结尾的路径（例如 `detail/zh.md`）。写成一段长文会被判为 `invalid`，插件详情页会显示“详细介绍文件无效”，且不会回退到 README。
- 浏览器半身的 ModuleLoader 工厂必须 `return module.exports`，否则 bundle 静默注册为 `undefined`，页面没有任何报错。
- 改完 `client.js` 后本机页面会热更；改 host 侧 `index.js` 后，已加载的旧模块不会立刻替换——要等一次 profile 重组（插件页禁用再启用 bundle，或重启应用）才会跑新代码，只 touch 文件不够。
