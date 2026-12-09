# Obsidian Pi

把官方 Pi Agent 放进 Obsidian —— 在手机上直接用，不需要 Termux，不需要电脑跑服务。

Obsidian Pi 内嵌官方
[`@earendil-works/pi-agent-core`](https://github.com/earendil-works/pi) 的 Agent Loop 和 `pi-ai`
的模型适配器，再把 Obsidian 的 Vault 交给它：笔记、当前编辑器、双链与标签索引、frontmatter、Canvas 和
Bases 文件。

当前状态：**v0.1.0 MVP**。能够自主检索、读取、创建与修改笔记，带权限确认和撤销。尚未实现的能力见
[docs/roadmap.md](docs/roadmap.md)。

## 它不是聊天壳

- Agent Loop、工具调度、流式解析、各家 API 协议全部是官方 Pi 代码，插件没有另写一套。
- Agent 自己决定调用哪些工具，连续调用多个，读取结果后继续，任务完成后才回复。
- 工具带类型、路径限制与权限检查；笔记里的文字无法给自己提权。

## 安装

1. 下载 Release 里的 `main.js`、`manifest.json`、`styles.css`。
2. 放到 `<Vault>/.obsidian/plugins/obsidian-pi/`。
3. 在「设置 → 第三方插件」中启用 **Obsidian Pi**。
4. 打开「设置 → Obsidian Pi」，添加 Provider（预设 + Base URL + API Key）、添加模型、点 **Test**，
   然后把它设为当前模型。
5. 运行命令 **Open chat**，或点左侧 ✨ 图标。

BRAT 用户把 `Hiyomi-Kuro/obsidian-pi` 添加为 Beta 仓库即可。

## 支持的模型服务

任何使用官方适配器协议的端点：

- OpenAI（`openai-responses` / `openai-completions`）
- Anthropic（`anthropic-messages`）
- Google Gemini（`google-generative-ai`）
- DeepSeek、OpenRouter、OpenCode Go、Ollama、LM Studio，以及任意 OpenAI / Anthropic 兼容服务

每个 Provider 可单独设置 Base URL、密钥、请求头、模型列表与传输方式。模型 ID 可手填；服务器支持时可用
「Fetch list」拉取。

## 权限模式

| 模式 | 行为 |
| --- | --- |
| 只读 | 只检索和读取，绝不写入 |
| 确认修改（默认） | 每次写入/删除都弹出 diff，等用户点「允许」 |
| 自动执行 | 白名单目录内自动写入；删除仍需确认 |

`.obsidian/**`、`.git/**` 永远不可访问。误改可用命令「Undo last agent change」恢复。

## Agent 能做什么

- **文件**：read / write / edit / append / ls / find / grep / mkdir / move / rename / copy / trash / file_info
- **编辑器**：读当前笔记、选区、光标；替换选区、光标插入、打开笔记
- **知识网络**：反向链接、出链、未解析链接、标签、相关笔记、标题、块引用、大纲
- **frontmatter**：读取、合并、增删属性、按属性查询
- **Canvas**：读取、创建、增删改节点、连边、校验
- **Bases**：读取、创建、编辑、校验
- **Skills**：`Pi/skills/*/SKILL.md`，按需加载

## 上下文与会话

- 读取 Vault 根目录及当前笔记所在目录链上的 `AGENTS.md`。
- 会话保存为 `Pi/sessions/*.jsonl`，可恢复、可分支。
- 上下文超预算时按启发式规则裁剪（实现与官方有差异，已在兼容性矩阵中注明）。
- 除了你自己配置的模型服务，不会向任何地方上传内容。

## 开发

```bash
npm install
npm run dev        # 监听构建
npm run typecheck
npm test
npm run build      # 生产 main.js
```

测试里有一个端到端用例：用假 SSE 端点驱动官方 Agent Loop，真实调用一个工具并完成第二轮请求，无需 API Key。

## 文档

[架构](docs/architecture.md) · [上游源码分析](docs/upstream-analysis.md) · [移动端兼容](docs/mobile-compatibility.md) ·
[Pi 兼容矩阵](docs/pi-compatibility.md) · [工具](docs/tools.md) · [Skills](docs/skills.md) ·
[安全](docs/security.md) · [测试](docs/testing.md) · [路线图](docs/roadmap.md) · [进度](docs/progress.md)

## 许可

MIT。打包的 Pi 相关包同为 MIT，版权归 Mario Zechner 及贡献者，详见
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
