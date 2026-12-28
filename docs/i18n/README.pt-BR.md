> Tradução do [README em inglês](../../README.md) da branch `main`, consultado em 28 de dezembro de 2026.

![Ícone do rigdiff](../icon.svg)

## rigdiff

### Seu agente piorou ou foi a sua configuração que mudou?

**Um `git diff` para a configuração do seu agente de programação.**

[Experimente](#experimente) · [Adicione seu agente](#seu-agente-não-está-na-lista-adicione-um-arquivo) · [Para agentes de programação](#para-agentes-de-programação) · [Privacidade](../PRIVACY.md)

Na semana passada, ele rodava os testes. Hoje, não roda mais.

Talvez o modelo tenha mudado. Talvez alguém da equipe tenha editado uma linha no `AGENTS.md`. **Talvez o próprio agente tenha reescrito as regras dele.**

O rigdiff registra mudanças na configuração de agentes de programação. Salve sua configuração em um dia bom e depois veja exatamente o que mudou. Com a gravação ativada, ele também avisa quando foi o agente que fez a alteração.

![Demonstração. Em um dia bom, o comando rigdiff snapshot salva a configuração. Uma semana depois, o agente para de rodar os testes. O comando rigdiff compare good mostra que o Claude Code editou o AGENTS.md, trocando "Run all tests before committing." por "Run tests when relevant.", e que uma skill de deploy foi adicionada.](../demo.gif)

*Saída real de uma sessão simulada.*

**Assista ao vídeo** (99 segundos, com som):

https://github.com/user-attachments/assets/d83f06c8-9a4a-422c-bab6-ec4475fed170

Roda na sua máquina. Sem conta, sem telemetria, sem chamadas a modelos e sem dependências.

## Experimente

Em qualquer projeto Git, sem instalar nem salvar nada antes:

```sh
npx rigdiff since "last week"
```

```text
  AGENTS.md  changed in 3f2a91c by Sam, 2026-12-20: docs: tidy up

-   Run all tests before committing.

+   Run tests when relevant.
```

Isso lê o histórico do seu Git. Para cobrir também a sua pasta pessoal e arquivos fora do Git, salve um dia bom:

```sh
npx rigdiff snapshot --name good   # em um dia em que o agente se comporta
npx rigdiff compare good           # em um dia em que ele não se comporta
```

Para manter a ferramenta instalada, rode `npm install -g rigdiff`. Aí o comando vira só `rigdiff`. Você precisa do Git e do Node.js 22.18 ou mais novo, no macOS ou no Linux.

## Quando você vai querer usar

| Situação | Como ajuda |
| --- | --- |
| **"Ele ficou mais burro da noite para o dia"** | Confirme ou descarte a sua configuração antes de culpar o modelo. |
| **O agente reescreveu as próprias regras** | Com a [gravação](../RECORDING.md) ativada, veja qual agente editou o `AGENTS.md`, uma skill ou uma regra, e quando. |
| **Alguém da equipe editou as regras** | Veja qual linha mudou, mesmo em um `AGENTS.md` dentro de uma subpasta. |
| **Uma skill nova está influenciando o agente** | Veja o que foi adicionado ao projeto ou à sua pasta pessoal. |
| **Você está revisando uma branch** | `rigdiff since main` mostra o que ela faz com as instruções dos agentes. |
| **Você vai atualizar** | Salve uma referência, atualize e depois teste uma mudança de cada vez. |

## O que ele acompanha

| Agente | Arquivos |
| --- | --- |
| **Claude Code** | `CLAUDE.md`, `AGENTS.md`, regras, skills, subagentes, comandos, estilos de saída, `.mcp.json`, configurações |
| **Codex CLI** | `AGENTS.md`, `AGENTS.override.md`, skills, hooks, `config.toml` |
| **Gemini CLI** | `GEMINI.md`, configurações |
| **GitHub Copilot** | `copilot-instructions.md`, `.github/instructions`, `AGENTS.md`, prompts, agentes, skills, hooks, MCP, configurações |
| **Cursor** (agora Grok Build) | `.cursor/rules`, `.cursorrules`, `AGENTS.md`, skills, agentes, comandos, hooks, MCP, permissões, sandbox, arquivos de ignore |
| **Aider** | `CONVENTIONS.md`, `.aider.conf.yml`, `.aiderignore` |

Rode `rigdiff agents` para ver quais deles têm arquivos aqui. Isso cobre o projeto, as subpastas e a sua pasta pessoal. As linhas alteradas são mostradas só para arquivos de instrução. Como as configurações podem guardar segredos, o rigdiff avisa que elas mudaram, mas nunca mostra nem copia o conteúdo delas.

## Seu agente não está na lista? Adicione um arquivo

Cada agente é um arquivo JSON curto que lista o que ele lê. Sem código, sem conta com o fornecedor, e os testes reconhecem o arquivo sozinhos.

```json
{
  "name": "Your agent",
  "docs": "https://example.com/docs/rules",
  "project": ["YOURAGENT.md", ".youragent/rules/**/*.md"],
  "home": [{ "dir": ".youragent", "files": ["rules/**/*.md"] }]
}
```

Salve como [`agents/your-agent.json`](../../agents/), rode `npm test` e abra um pull request. [Guia passo a passo](../../agents/README.md) · [Agentes que ainda faltam](https://github.com/Sabdikay/rigdiff/issues?q=is%3Aissue+is%3Aopen+label%3A%22add+an+agent%22)

Pull requests escritos com um agente de programação são bem-vindos. O [`AGENTS.md`](../../AGENTS.md) explica o que fazer.

## Qual configuração gerou este commit?

Hooks opcionais ligam as sessões do Claude Code e do Codex aos commits que elas fizeram, inclusive os que você reverteu depois. Eles também registram quando um agente edita as próprias instruções.

```sh
npm install -g rigdiff
rigdiff init --agent claude          # prévia
rigdiff init --agent claude --write  # instalar
rigdiff changes
```

[Configurar a gravação](../RECORDING.md)

## Para agentes de programação

Uma chamada responde "o que mudou na minha configuração?" sem carregar transcrições:

```sh
npx -y rigdiff since "last week" --json   # a partir do Git, sem precisar salvar nada
npx -y rigdiff compare good --json        # impressões digitais e nomes de campos, sem texto de arquivo
npx -y rigdiff compare good               # o mesmo, com as linhas alteradas
```

[Formato JSON e guia de integração](../AGENTS.md)

## O que ele não consegue dizer

O rigdiff enxerga só o seu lado. Ele não vê uma mudança que o fornecedor fez nos servidores dele. Uma mudança que veio logo antes de um resultado ruim é uma pista para testar, não uma prova. Os snapshots mostram o que mudou e não restauram arquivos. [Como funciona](../DESIGN.md)

## Ajude

A contribuição mais rápida é [adicionar um agente](../../agents/README.md). Depois disso, escolha uma [good first issue](https://github.com/Sabdikay/rigdiff/contribute) ou conte sobre [um dia em que seu agente mudou](https://github.com/Sabdikay/rigdiff/issues/new?template=agent-got-worse.yml).

Obrigado a [todas as pessoas que contribuíram](https://github.com/Sabdikay/rigdiff/graphs/contributors). Seu primeiro pull request pode ser um arquivo pequeno.

Se o rigdiff salvou uma tarde sua, uma estrela ajuda a próxima pessoa a encontrá-lo.

[Contribuindo](../../CONTRIBUTING.md) · [Segurança](../../SECURITY.md) · [Uso responsável](../USAGE.md) · [Código de conduta](../../CODE_OF_CONDUCT.md) · [Apache-2.0](../../LICENSE)

O rigdiff é um projeto independente. Ele não é afiliado nem endossado pela Anthropic, OpenAI, Google ou qualquer outro fornecedor citado aqui.
