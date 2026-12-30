> 本译文对应 rigdiff 0.2.4 的[英文 README](../../README.md)（`main` 分支提交 `8d19205`）。

<div align="center">

<img src="../icon.svg" width="84" alt="">

# rigdiff

### 是你的 agent 变差了，还是它的配置变了？

**为你的 coding agent 配置准备的 `git diff`。**

[试一试](#试一试) · [添加你的 agent](#你的-agent-不在列表里加一个文件) · [给 coding agent 用](#给-coding-agent-用) · [隐私](../PRIVACY.md)

</div>

上周它还会跑测试，今天却不跑了。

也许是模型变了。也许是队友改了 `AGENTS.md` 里的一行。**也许是 agent 改写了自己的规则。**

rigdiff 是一个为 coding agent 记录配置变更的工具。在它表现正常的那天保存配置，之后就能准确看到哪些地方变了。开启记录后，它还会告诉你哪些改动是 agent 自己做的。

![演示。在 agent 表现正常的一天，rigdiff snapshot 保存它的配置。一周后，agent 不再运行测试。rigdiff compare good 显示，Claude Code 修改了 AGENTS.md，把“Run all tests before committing.”改成了“Run tests when relevant.”，而且还新增了一个部署 skill。](../demo.gif)

*来自模拟会话的真实输出。*

**观看影片**（99 秒，打开声音）：

https://github.com/user-attachments/assets/d83f06c8-9a4a-422c-bab6-ec4475fed170

在你的电脑上运行。无需账号，没有遥测，不调用模型，也没有依赖。

## 试一试

在任意 Git 项目里，无需先安装或保存任何东西：

```sh
npx rigdiff since "last week"
```

```diff
  AGENTS.md  changed in 3f2a91c by Sam, 2026-12-20: docs: tidy up
-   Run all tests before committing.
+   Run tests when relevant.
```

这条命令读取的是你的 Git 历史记录。如果还想覆盖主目录和 Git 之外的文件，就先保存一个“表现正常的日子”：

```sh
npx rigdiff snapshot --name good   # on a day the agent behaves
npx rigdiff compare good           # on a day it doesn't
```

想长期使用，可以运行 `npm install -g rigdiff`。之后命令就只是 `rigdiff`。你需要 Git 和 Node.js 22.18 或更高版本，系统为 macOS 或 Linux。

## 什么时候会用上它

| | |
| --- | --- |
| **“它一夜之间变笨了”** | 先确认问题出在你的配置，还是可以排除配置因素，再去怪模型。 |
| **agent 改写了自己的规则** | 开启[记录](../RECORDING.md)后，查看哪个 agent 修改了 `AGENTS.md`、skill 或规则，以及修改时间。 |
| **队友修改了规则** | 即使改动藏在嵌套目录的 `AGENTS.md` 里，也能看到具体哪一行变了。 |
| **新 skill 正在影响它** | 查看项目或主目录里新增了什么。 |
| **你正在审查一个分支** | `rigdiff since main` 会显示这个分支对 agent 指令做了什么。 |
| **你准备升级** | 先保存基线，再升级，然后一次只测试一处变化。 |

## 它会关注哪些文件

| Agent | 文件 |
| --- | --- |
| **Claude Code** | `CLAUDE.md`、`AGENTS.md`、rules、skills、subagents、commands、output styles、`.mcp.json`、settings |
| **Codex CLI** | `AGENTS.md`、`AGENTS.override.md`、skills、hooks、`config.toml` |
| **Gemini CLI** | `GEMINI.md`、settings |
| **GitHub Copilot** | `copilot-instructions.md`、`.github/instructions`、`AGENTS.md`、prompts、agents、skills、hooks、MCP、settings |
| **Cursor**（现为 Grok Build） | `.cursor/rules`、`.cursorrules`、`AGENTS.md`、skills、agents、commands、hooks、MCP、permissions、sandbox、ignore files |
| **Aider** | `CONVENTIONS.md`、`.aider.conf.yml`、`.aiderignore` |

运行 `rigdiff agents`，可以查看这里有哪些 agent 的文件。检查范围包括项目、嵌套文件夹和你的主目录。只有指令文件会显示具体变更行。settings 里可能有密钥，所以 rigdiff 只会告诉你它们变了，绝不会显示或复制里面的内容。

## 你的 agent 不在列表里？加一个文件

每个 agent 对应一个简短的 JSON 文件，里面列出这个 agent 会读取的内容。无需写代码，也无需注册厂商账号，测试会自动识别它。

```json
{
  "name": "Your agent",
  "docs": "https://example.com/docs/rules",
  "project": ["YOURAGENT.md", ".youragent/rules/**/*.md"],
  "home": [{ "dir": ".youragent", "files": ["rules/**/*.md"] }]
}
```

把它保存为 [`agents/your-agent.json`](../../agents)，运行 `npm test`，再提交 pull request。[分步指南](../../agents/README.md) · [仍未支持的 agent](https://github.com/Sabdikay/rigdiff/issues?q=is%3Aissue+is%3Aopen+label%3A%22add+an+agent%22)

欢迎使用 coding agent 编写的 pull request。[AGENTS.md](../../AGENTS.md) 会告诉它该怎么做。

## 这次提交对应哪套配置？

可选的 hooks 会把 Claude Code 和 Codex 会话与它们创建的提交关联起来，包括你后来撤销的提交。它们还会记录 agent 何时修改了自己的指令。

```sh
npm install -g rigdiff
rigdiff init --agent claude          # preview
rigdiff init --agent claude --write  # install
rigdiff changes
```

[设置记录](../RECORDING.md)

## 给 coding agent 用

只需调用一次，就能回答“我的配置发生了什么变化？”，无需加载会话记录：

```sh
npx -y rigdiff since "last week" --json   # from Git, nothing saved needed
npx -y rigdiff compare good --json        # fingerprints and field names, no file text
npx -y rigdiff compare good               # the same, with changed lines
```

[JSON 格式与集成指南](../AGENTS.md)

## 它无法告诉你什么

rigdiff 只能看到你这一侧的变化，看不到厂商在服务器上做的修改。某个变化刚好发生在一个糟糕结果之前，只能算值得验证的线索，不能算证据。快照只显示发生了什么变化，不会恢复文件。[工作原理](../DESIGN.md)

## 一起帮忙

最快的贡献方式是[添加一个 agent](../../agents/README.md)。之后，你可以挑一个 [good first issue](https://github.com/Sabdikay/rigdiff/contribute)，或者告诉我们[你的 agent 发生变化的那一天](https://github.com/Sabdikay/rigdiff/issues/new?template=agent-got-worse.yml)。

感谢[所有贡献者](https://github.com/Sabdikay/rigdiff/graphs/contributors)。你的第一个 pull request 可以只包含一个小文件。

如果 rigdiff 帮你省下了一个下午，给它点个 star，能让下一个人更容易找到它。

[贡献指南](../../CONTRIBUTING.md) · [安全](../../SECURITY.md) · [负责任地使用](../USAGE.md) · [行为准则](../../CODE_OF_CONDUCT.md) · [Apache-2.0](../../LICENSE)

<sub>rigdiff 是一个独立项目，与 Anthropic、OpenAI、Google 或本文提到的任何其他厂商均无关联，也未获得它们的背书。</sub>
