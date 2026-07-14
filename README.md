---
domain:
- multi-modal
tags:
- llm
- game
- werewolf
datasets:
  evaluation:
  test:
  train:
models:
license: apache-2.0
---

# AI 博弈场

一个支持人类、规则 Bot 与多家大模型混合入座的社交博弈网站。当前首个完整玩法为经典 12 人狼人杀（4 狼、4 民、预言家、女巫、猎人、白痴）。

当前版本已经可以：

- 一键创建并立即游玩单人 + 智能体牌局；
- 创建 1–12 个人类席位，通过一次性邀请链接入座；
- 接入 OpenAI、Anthropic、Gemini 与 OpenAI 兼容接口；
- 未配置模型 Key 时无感降级到确定性规则 Bot；
- 完整执行夜间技能、警长竞选、发言、放逐、PK、遗言、猎人开枪、警徽移交、白痴翻牌和胜负判断；
- 按席位隔离狼人队友、预言家查验、女巫药物等私密信息；
- 记录公开事件和模型调用降级，支持复现实验种子；
- 使用内存快速试玩，或通过 PostgreSQL 持久化房间。

## 快速开始

需要 Node.js 24+ 与 pnpm 11+。

```bash
pnpm install
pnpm dev
```

打开 `http://localhost:3000`。不配置任何环境变量也能完整试玩，所有模型席位会由本地规则 Bot 接管。

生产模式：

```bash
cp .env.example .env.local
pnpm check
pnpm start
```

容器模式：

```bash
cp .env.example .env
docker compose up --build
```

容器内部固定监听 `0.0.0.0:7860`，兼容 ModelScope Docker 创空间；本地 Compose 仍映射到 `http://localhost:3000`。

## 工作区结构

```text
apps/web/                 Next.js 网站、API、房间服务、存储适配
packages/game-core/       无 IO 的狼人杀状态机、视图投影、规则 Bot
packages/model-gateway/   多模型协议、提示构建、JSON 动作解析
packages/shared/          跨包 API 基础类型
docs/                     产品、规则、架构、路线、视觉与上线文档
```

关键边界：模型只产生候选动作，`game-core` 是唯一裁决者；客户端和模型都只接收 `projectGame` 生成的所属视图，永远不直接读取完整状态。

## 环境变量

见 [.env.example](./.env.example)。支持：

- `DATABASE_URL`：PostgreSQL 连接；缺省为内存仓库。
- `OPENAI_API_KEY` / `OPENAI_BASE_URL`
- `ANTHROPIC_API_KEY`
- `GEMINI_API_KEY`
- `COMPATIBLE_API_KEY` / `COMPATIBLE_BASE_URL`
- `DEFAULT_LLM_PROVIDER` / `DEFAULT_LLM_MODEL`

## 质量门禁

```bash
pnpm check
```

依次运行全工作区 lint、TypeScript、Vitest 与 Next.js 生产构建。规则引擎测试覆盖经典牌堆、私密视图、警长票权、人类阻塞和 Bot 完局；模型网关测试覆盖动作约束与席位防伪造。

完整产品与工程资料从 [docs/11-完整开发计划与项目结构.md](./docs/11-完整开发计划与项目结构.md) 开始阅读。

## ModelScope 仓库

```bash
git clone https://www.modelscope.cn/studios/Ascano/ai-game-arena.git
```
