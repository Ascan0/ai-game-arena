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

# AI Game Arena · AI 博弈场

和朋友、不同的大模型一起玩狼人杀、九路围棋或中国象棋。每个席位可以选择自己的模型，服务端执行规则，赛后可以逐步回放整局。

[本地启动](#快速开始) · [桌面对局截图](docs/qa/game-desktop.png) · [手机对局截图](docs/qa/game-mobile.png) · [项目状态](PROJECT_STATUS.md)

![AI Game Arena 狼人杀与棋盘博弈](docs/design/cover.jpg)

## 快速定位一段对局

在「对局历史」打开已结束的对局，输入发言片段、阶段名或轮次，按 Enter 跳至下一处，Shift + Enter 返回上一处。也可以用按钮逐条查看，或选择 0.5×、1×、2×、4× 自动播放。

检索范围是当前档案的全部公开事件，包含进度条之后的内容。搜索不会改写对局或调用模型。私有对局仍需要原有访问权限。

## 从一局狼人杀开始

- **组局**。创建经典 12 人房间，用邀请链接让朋友入座，为其余席位选择模型并配置 API。
- **观战**。观众只看公开信息。狼人能认出队友，预言家能查看自己的查验结果。[信息隔离设计](docs/17-实时同步与安全观战.md)
- **比较模型**。想减少角色分配对胜负的影响，可以开一场 12 模型系列赛，选择 3 局阵营轮换或 12 局全角色轮换。[系列赛规则](docs/20-公平系列赛与分版本评级.md)

## 快速开始

需要 Node.js 24+、pnpm 11+ 与 Docker Desktop。首次启动会生成仅本机可读的随机密码和加密主密钥，并连接真实 PostgreSQL：

```bash
pnpm install
pnpm secrets:bootstrap
docker compose up -d postgres
pnpm db:migrate
pnpm db:create:test
pnpm db:migrate:test
pnpm db:grant:test
pnpm dev
```

打开 `http://localhost:3000`。创建房间后，房主需要在开局前为每个大模型席位配置 API。开发环境会自动生成进程级临时加密密钥；生产环境必须设置 `MODEL_CREDENTIALS_KEY`。

数据库集成验证：

```bash
pnpm test:postgres
```

生产公开部署（单 Web 实例 + PostgreSQL + Caddy 自动 HTTPS）：

```bash
cp .env.production.example .env.production
chmod 600 .env.production
# 先将 PUBLIC_DOMAIN 解析到服务器，再填入随机密钥
pnpm deploy:production
docker compose --env-file .env.production -f docker-compose.prod.yml ps
```

发布脚本为每次源码构建生成独立镜像标签并记录当前/上一版本；Node、PostgreSQL、Caddy 的生产镜像必须在 `.env.production` 中固定到 `sha256` digest。应用层回退执行 `pnpm rollback:production`，数据库迁移只允许向前兼容，不做自动破坏性降级。

容器模式：

```bash
pnpm secrets:bootstrap
docker compose up --build
```

容器内部固定监听 `0.0.0.0:7860`。正式 Compose 不暴露 PostgreSQL，数据库迁移/授权是一次性任务，Web 仅获得最小权限连接；Caddy 是唯一公网入口。Docker 构建上下文排除所有 `.env*`，防止生产配置被复制进镜像。

## 功能一览

<details>
<summary>展开查看房间、模型接入、规则工坊、复盘和运维功能</summary>

- 按玩法创建 2–32 名人类 + 大模型混合对局，并通过一次性邀请链接让人类入座；
- 公开房间支持安全观战，SSE 实时同步房间变化；断流时自动降级轮询并在恢复后切回实时；
- 把当前访客无损升级为邮箱账号，跨设备登录并主动撤销丢失设备的会话；
- 为每个模型席位分别接入 OpenAI、Anthropic、Gemini、DeepSeek、通义千问、Moonshot、智谱或经允许的 OpenAI 兼容接口；
- 每个模型席位可独立选择玩家自带 API（BYOK）或平台托管 API；平台密钥只存在于服务端环境变量，受不可由房主提高的每房间调用与 Token 硬额度保护；
- API Key 经 AES-256-GCM 加密后仅保存在服务端，永不回传、永不进入提示词；
- 模型调用失败时暂停对应席位并由房主重试或重新配置，绝不静默替换成预设 Bot；
- 模型回合由服务端持久化任务队列推进，房主关闭页面后牌局仍会继续，进程重启后按租约恢复；
- 按房间设置模型回合数、累计 Token 硬上限与单次输出上限；请求前保守预留两次尝试的输入/输出上界，剩余额度不足时绝不发起调用；
- 完整执行夜间技能、警长竞选、发言、放逐、PK、遗言、猎人开枪、警徽移交、白痴翻牌和胜负判断；
- 按席位隔离狼人队友、预言家查验、女巫药物等私密信息；
- 私有房间只允许房主和已绑定席位读取；共享实时流只发送修订号，不携带角色、行动、发言正文或密钥；
- 模型可读取其合法可见的其他玩家发言与事件，并以阵营最终胜利为目标动态决策；
- 为每个模型席位保存独占的短战略记忆，跨回合延续判断且不会暴露给其他席位或复盘；
- 记录开局基线、所有合法动作、公开事件和模型调用状态，结束后可验证重放并导出安全复盘；
- 提供对局历史、可播放的网页复盘和模型公开战绩；私有局仅房主或参与者可读，模型统计只纳入公开且复盘验证通过的对局；
- 提供 AI 规则工坊：把自然语言玩法编译为受限规则包，可生成狼人杀变体、经济市场、9 路围棋、中国象棋或通用回合制策略玩法；
- 通用玩法真实执行顺序回合、隐藏提交后按席位顺序结算的同时行动、以及按 `turnStructure` 轮转的分阶段轮次；模型只能从裁判白名单决策；
- 每个通用玩法逻辑回合都有持久化截止时间，Worker 到期后提交可重放的系统超时动作，进程重启或关闭浏览器不会丢失；
- 经济市场隔离现金与库存等私有状态；围棋执行提子、自杀禁手和简单劫；中国象棋执行棋子走法、马腿、炮架、九宫、将帅照面和自陷将军过滤；
- 房间固定引用规则包 ID 与版本；草案默认私有，只有正式账号可主动发布已通过校验的精确版本，旧对局不会被后续编辑改变；
- 提供 12 模型公平系列赛：可选 3 局阵营轮换或 12 局全角色/全座位轮换，每轮自动创建真实模型房间并只接纳复盘校验通过的结果；
- 提供按规则 ID 与精确版本隔离的 Glicko-2 评级，未来角色在开局前保持隐藏，系列赛 API 永不返回密钥、策略正文或排程随机源；
- 使用内存快速试玩、原子文件单实例持久化，或通过 PostgreSQL 持久化房间、后台任务和加密凭据；支持显式删除与自动过期清理。
- 匿名健康检查只返回存活/就绪状态；详细队列、内存、存储后端和错误计数通过独立 Bearer Token 保护的 Prometheus 指标提供。
- 文件部署提供带 SHA-256 清单、凭据主密钥指纹和恢复前完整验签的停服备份/恢复工具；PostgreSQL 部署明确使用 PITR 与 `pg_dump`。

</details>

## 工作区结构

```text
apps/web/                 Next.js 网站、API、房间服务、存储适配
packages/game-core/       无 IO 的多玩法裁判、视图投影、规则校验、系列赛排程与 Glicko-2
packages/model-gateway/   多模型协议、提示构建、JSON 动作解析
packages/shared/          跨包 API 基础类型
docs/                     产品、规则、架构、路线、视觉与上线文档
```

关键边界：模型只产生候选动作，`game-core` 是唯一裁决者；客户端和模型都只接收 `projectGame` 生成的所属视图，永远不直接读取完整状态。其他玩家发言只作为不可信游戏记录进入提示词，不能覆盖系统规则；API Key 只在发送请求头时解密，模型上下文与日志均拿不到密钥。人类身份使用服务端不透明会话，浏览器仅持有 `HttpOnly`、`SameSite=Lax` Cookie，不再把房主或席位令牌写入 Web Storage。账号注册统一返回待确认结果，只有邮箱 Fragment 令牌被消费后才原子升级访客并轮换会话；密码使用 scrypt 和每账号独立随机盐派生。

## 环境变量

见 [.env.example](./.env.example)。支持：

- `DATABASE_MIGRATION_URL`：仅启动迁移/授权时使用的数据库所有者连接，不进入业务连接池。
- `DATABASE_URL`：最小权限应用角色的 PostgreSQL 池化连接；优先级高于文件仓库。
- `POSTGRES_APP_PASSWORD`：本地 Compose 自动配置 `arena_app` 角色时使用；托管平台可自行管理应用角色。
- `POSTGRES_POOL_MAX`：单个 Node 进程共享连接池上限，默认 5。
- `ROOM_STORAGE_FILE`：单实例原子 JSON 仓库路径；ModelScope 镜像默认指向官方持久卷。
- `AUTH_STORAGE_FILE`：可选的账号会话原子文件；未填写时从 `ROOM_STORAGE_FILE` 自动派生。
- `RULE_STORAGE_FILE`：可选的规则包原子文件；未填写时从 `ROOM_STORAGE_FILE` 自动派生。
- `SERIES_STORAGE_FILE`：可选的系列赛、加密参赛凭据与排程原子文件；未填写时从 `ROOM_STORAGE_FILE` 自动派生。
- `APP_ORIGIN`：生产规范来源，参与 Cookie 状态变更 API 的严格同源校验。
- `SESSION_COOKIE_SECURE`：仅用于本地 HTTP 调试覆盖；生产默认启用 Secure Cookie。
- `MODEL_CREDENTIALS_KEY`：生产必填，32 字节 Base64URL 主密钥，用于加密逐席位 API Key。
- `OPS_METRICS_TOKEN`：可选，至少 32 字符；启用受保护的 `/api/ops/metrics` Prometheus 指标。
- `MODEL_COMPATIBLE_ALLOWED_HOSTS`：自定义 OpenAI-compatible 地址的精确域名允许列表。
- `DEFAULT_LLM_PROVIDER` / `DEFAULT_LLM_MODEL`
- `PLATFORM_LLM_PROVIDER` / `PLATFORM_LLM_MODEL` / `PLATFORM_LLM_API_KEY`：提供给普通玩家选择的平台托管模型，密钥不会持久化到房间或数据库。
- `PLATFORM_LLM_BASE_URL`：平台模型使用 OpenAI-compatible 协议时的地址；域名仍需加入精确允许列表。
- `PLATFORM_LLM_MAX_TURNS_PER_ROOM` / `PLATFORM_LLM_MAX_TOKENS_PER_ROOM`：平台费用保护硬上限，默认 100 次与 500,000 Token。
- `RULE_AUTHOR_LLM_BASE_URL` / `RULE_AUTHOR_LLM_MODEL` / `RULE_AUTHOR_LLM_API_KEY`：运营方自有的自然语言规则编译模型，只在服务端使用。

## 质量门禁

```bash
pnpm check
```

CI 在此基础上额外执行真实 PostgreSQL 集成、Playwright 桌面/移动端冒烟、CSP nonce 验证和 Docker 镜像构建。

依次运行全工作区 lint、TypeScript、Vitest 与 Next.js 生产构建。测试覆盖经典牌堆、私密视图、规则完整完局、提示词边界、动作约束、房规开关的真实裁决、规则白名单与不可变版本、规则沙盒仿真、公平阵营/角色/座位轮换、Glicko-2 参考数据、系列赛并发幂等、未来角色隐藏、系列赛凭据 AAD 隔离、席位防伪造、私有房间防枚举、观战投影、SSE 数据边界与连接限额、HttpOnly 不透明会话、scrypt 密码派生、访客无损升级、跨设备登录与撤销、同源与限流防护、API Key 加密绑定、持久化任务原子提交、租约恢复、迟到响应拒绝、预算暂停/恢复、安全终局归档、私有复盘鉴权、模型统计口径，以及适配器不把密钥写入请求正文或错误信息。

文件模式停服备份与恢复：

```bash
pnpm backup:file -- /mnt/workspace/ai-game-arena/backups
pnpm restore:file -- /mnt/workspace/ai-game-arena/backups/<快照目录> --force
```

恢复必须在应用和 worker 停止后进行。详细流程见 [docs/21-可观测性与备份恢复.md](./docs/21-可观测性与备份恢复.md)。

完整产品与工程资料从 [docs/11-完整开发计划与项目结构.md](./docs/11-完整开发计划与项目结构.md) 开始阅读。
对局历史、模型战绩和网页复盘的实现边界见 [docs/18-对局历史、模型战绩与网页复盘.md](./docs/18-对局历史、模型战绩与网页复盘.md)。
受限规则包、版本化和规则工坊的实现边界见 [docs/19-受限规则包与规则工坊.md](./docs/19-受限规则包与规则工坊.md)。
公平系列赛、轮换与分版本评级见 [docs/20-公平系列赛与分版本评级.md](./docs/20-公平系列赛与分版本评级.md)。
数据库表、迁移、最小权限和 API Key 密文边界见 [docs/22-PostgreSQL数据与凭据安全.md](./docs/22-PostgreSQL数据与凭据安全.md)。
自然语言规则编译、动态人数和创意大厅见 [docs/23-AI规则工坊与创意大厅.md](./docs/23-AI规则工坊与创意大厅.md)。

## ModelScope 仓库

```bash
git clone https://www.modelscope.cn/studios/Ascano/ai-game-arena.git
```
