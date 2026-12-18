# dsh-doczone — 项目文档区

给「模型自己维护项目状态」用的插件。和 `dsh-memzone` 分工：

| | dsh-memzone | dsh-doczone |
|---|---|---|
| 记什么 | 聊过什么、试过什么 | 项目现在是什么样 |
| 形态 | 逐轮自动追加的轨迹 | 按节手动维护的状态 |
| 单位 | 一个会话一个文件 | 一个项目一个文件 |
| 何时写 | 每轮结束自动 | 改代码时模型调用工具 |

两者互不依赖，可以各自单独装。

## 目录布局

```
~/.dsh/doczones/<workspace-slug>/
  SpaceClash.md
  DemoBattle.md
```

`<workspace-slug>` 由工作区路径转成 `--C-Users-...--`。memzone 的会话记忆已改为放在工作区内的 `.dsh-memzone/`，不再使用 slug；doczone 仍沿用 slug 定位文档区。

文档区根目录可用环境变量 `DSH_DOCZONE_ROOT` 覆盖。

## 文档结构（固定 6 节）

```markdown
<!-- doczone:1 project="SpaceClash" created="2026-12-11" -->

# SpaceClash

> 一句话说明

技术栈：Unity 6 + URP

## 索引

| 节 | 内容 | 什么时候读 |
|---|---|---|
| 概览 | 项目目标、技术栈、目录结构 | 接手项目必读 |
| 架构 | 模块职责、数据流、关键文件与入口 | 改代码前 |
| 参数 | 全部可调数值及其位置（文件:行） | 改数值前 |
| 约定 | 命名、编码规范、构建与运行命令 | 每次写代码 |
| 决策 | 已否决方案与理由（防止重犯） | 想换方案时 |
| 待办 | 未完成项、已知问题 | 每轮开始 |

## 概览
...
```

**节集合是固定的**：`doc_create` 生成骨架，`doc_write` 只接受这 6 个节名，不能新增、不能改名。

这样做的理由：节固定 ⇒ 头部索引是静态的 ⇒ 索引永远不会和正文脱节。记忆插件的 INDEX 要每轮重算，文档的索引不需要——它不是内容摘要，是目录。

## 注入

每次 agent 创建时注入两样东西：

1. **规则**（`systemPrompt.section`，静态，不进对话历史）：改代码就更新文档、新项目先建文档、判断影响面、按节读。
2. **清单**（`agent.inject`，动态）：本工作区有哪些项目、一句话说明、已填几节、大小、待办首行。

注入的是清单不是内容。清单开销随项目数线性增长，每个项目约一行。

## 工具

| 工具 | 作用 |
|---|---|
| `doc_create` | 建新项目文档，生成 6 节骨架 + 索引。项目名即文件身份，建了就不要改 |
| `doc_read` | 无参 → 列项目；有 project 无 section → 只返回头部索引；有 section → 只返回那一节 |
| `doc_write` | 改写某一节，`replace`（默认）或 `append`。其它节字节不变 |
| `doc_list` | 列全部项目，附每份文档的空节提示 |

## 标签页

会话区新增「文档」标签页：

- 文档目录路径 + 打开文件夹
- 每项目一张卡片：项目名、一句话、6 节进度条、大小、更新时间、文件名
- 点开看每节状态（字符数 + 首行），可直接在资源管理器中定位文件
- 工具调用日志（最近 300 条）

## 路由

| 路由 | 说明 |
|---|---|
| `GET /doczone/state?session=` | 项目清单快照 + 调用日志 |
| `GET /doczone/read?dir=&project=` | 单份文档全文（面板展开用） |
| `GET /doczone/open?dir=&file=` | 打开文件夹；带 file 时在资源管理器中选中该文件 |

## 安装

在 DSH 中可以直接从 GitHub 安装（需要 DSH 所在机器能访问 GitHub）：

```
plugin_manager install_bundle  target=github:QSBlock/dsh-doczone
```

装完重启 DSH。如果 GitHub 不通，先给 Git / pnpm 配置代理再装。

手动安装（改 profile 的 `package.json`，**先备份**）：

```jsonc
{
  "dependencies": {
    "@local/dsh-doczone": "github:QSBlock/dsh-doczone"
  },
  "dsh": {
    "profile": {
      "bundles": [ "...原有条目...", "@local/dsh-doczone" ]
    }
  }
}
```

```powershell
cd $env:USERPROFILE\.dsh\profiles\<你的 profile>
pnpm install
```

本地开发仍可用 `link:`：`plugin_manager install_bundle target=<本目录绝对路径>`。

## 已知边界

- 一个工作区内项目名唯一。重名时 `doc_create` 拒绝并提示改用 `doc_write`。
- 项目名只清洗路径非法字符（`\ / : * ? " < > |`），中文保留。
- 单次 `doc_read` 上限 12000 字符，单份文档整篇上限 200000 字符（面板用）。
- 文档不会自动过期——代码改了文档没改，就会骗人。靠「改代码同一次回复里 doc_write」这条规则兜。

## 实现要点

- 面板请求只带 `sessionId`，Host 用 `agents.get(sid).session` + `workingDirectory.get(session)`
  反查工作区。**不能**用 `process.cwd()`：那是 Host 进程的启动目录（用户主目录），指向空文件夹。
- `doc_create` 写入第一行元数据 `<!-- doczone:1 project="…" created="…" -->`，
  回读项目名靠它（文件名 slug 可能被清洗过）。这一行也是面板判断文档归属的依据。
- 节固定 ⇒ 索引静态。这是和 `dsh-memzone` 的 INDEX 最大的区别：那边每轮要重算，这边不用。
- 写某节用 `replaceSection` 做字符串切分，其余字节原样拼回——不存在「重排小节」的风险。
