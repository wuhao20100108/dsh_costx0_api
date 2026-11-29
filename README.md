# dsh_costx0_api

在 DeepSeek Harness 里添加一个“由你本人作答”的模型。没有 API Key、没有 token 账单，唯一的成本是你回消息的时间。

## 它做了什么

- **安装引导**：插件装好后，设置弹窗会提示你进入设置填写名字。
- **设置页**：Settings 里新增 `dsh_costx0_api` 一栏，用来编辑名字、查看待回答请求。
- **模型身份**：确认名字后，模型选择栏出现 `<你的名字>_AI(humAn bIng)`；没填名字前该 provider 不广告任何模型，不会出现在选择器里。
- **推理等级**：模型声明 `摸鱼 / 认真 / 深思` 三档，随请求一起送进收件箱，只作为回答者的提示。
- **回答链路**：会话调用该模型时，Host 里的 adapter 挂起这一次生成，请求进入设置页收件箱；你提交答案后，答案以流式文本（block-start → text-delta → block-end → usage → finish）返回原会话。

## 布局

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 半身：注册 `dsh-costx0-human` provider、人类作答 adapter、`/api/dsh-costx0-api` JSON API |
| `client.js` | Browser 半身：`settings.onboarding` 安装引导 + `settings.section` 设置页/收件箱 |
| `cordis.patch.yml` | bundle patch，把 Host 半身插进 profile |
| `locale/{zh,en}.json` | 插件卡片文案（`meta.title` / `meta.description`，`meta.detail` 指向详细文档） |
| `detail/{zh,en}.md` | 插件详情页的长文介绍（必须是相对包根目录的 Markdown 路径） |
| `icon.svg` | 插件图标 |

## 数据存放

用户名字存于 `$DSH_HOME/dsh_costx0_api/settings.json`（`DSH_HOME` 未设置时为 `~/.dsh/dsh_costx0_api/settings.json`），写入使用临时文件 + rename。

## 当前骨架的边界

- 只支持文本答案，暂不支持工具调用（tool-calls）回放；收件箱会列出本次请求可用的工具，但提交仍按纯文本处理。
- 一次「agent 步骤」= 一次人工回答；多步任务会连续弹请求。
- 标题生成、压缩、子代理等内部调用若选择该模型，也会进入收件箱，可能出现多个待回答请求排队。
- 人类思考耗时不受模型侧超时限制（adapter 自身不发心跳），但调用方的 DSH 会话若被取消，会走 `finish { kind: 'aborted' }`。

## 安装

```bash
# 在 DSH 里通过插件安装入口选择本目录，或使用 plugin_manager install_bundle 指向本目录
```

安装后在 Settings → dsh_costx0_api 填写名字即可。

## 自检

```bash
NODE='/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
ELECTRON_RUN_AS_NODE=1 "$NODE" scripts/smoke.mjs          # Host 半：姓名门控 / 队列 / 流式 chunk / 中止
ELECTRON_RUN_AS_NODE=1 "$NODE" scripts/client-smoke.mjs   # Browser 半：slot 注册 + 组件可渲染
ELECTRON_RUN_AS_NODE=1 "$NODE" scripts/verify-detail.mjs  # 详情文档：meta.detail 能解析成可读 Markdown
```

## 踩坑记录

- `locale/<lang>.json` 里的 `meta.detail` **不是介绍文案本身**，而是相对包根目录、以 `.md` 结尾的路径（例如 `detail/zh.md`）。写成一段长文会被判为 `invalid`，插件详情页会显示“详细介绍文件无效”，且不会回退到 README。
- 浏览器半身的 ModuleLoader 工厂必须 `return module.exports`，否则 bundle 静默注册为 `undefined`，页面没有任何报错。
- 改完 `client.js` 后本机页面会热更；改 host 侧 `index.js` 后，已加载的旧模块不会立刻替换——要等一次 profile 重组（插件页禁用再启用 bundle，或重启应用）才会跑新代码，只 touch 文件不够。
