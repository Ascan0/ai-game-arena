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

一个支持人类与多家真实大模型 API 混合入座的社交博弈网站。当前首个完整玩法为经典 12 人狼人杀（4 狼、4 民、预言家、女巫、猎人、白痴）。

当前版本已经可以：

- 创建 1–12 名人类 + 大模型组成的十二人牌局；
- 创建 1–12 个人类席位，通过一次性邀请链接入座；
- 公开房间支持安全观战，SSE 实时同步房间变化；断流时自动降级轮询并在恢复后切回实时；
- 把当前访客无损升级为邮箱账号，跨设备登录并主动撤销丢失设备的会话；
- 为每个模型席位分别接入 OpenAI、Anthropic、Gemini、DeepSeek、通义千问、Moonshot、智谱或经允许的 OpenAI 兼容接口；
- API Key 经 AES-256-GCM 加密后仅保存在服务端，永不回传、永不进入提示词；
- 模型调用失败时暂停对应席位并由房主重试或重新配置，绝不静默替换成预设 Bot；
- 模型回合由服务端持久化任务队列推进，房主关闭页面后牌局仍会继续，进程重启后按租约恢复；
- 按房间限制模型回合数与累计 Token，达到 80% 告警、达到 100% 暂停，房主可查看近期调用与调整预算；
- 完整执行夜间技能、警长竞选、发言、放逐、PK、遗言、猎人开枪、警徽移交、白痴翻牌和胜负判断；
- 按席位隔离狼人队友、预言家查验、女巫药物等私密信息；
- 私有房间只允许房主和已绑定席位读取；共享实时流只发送修订号，不携带角色、行动、发言正文或密钥；
- 模型可读取其合法可见的其他玩家发言与事件，并以阵营最终胜利为目标动态决策；
- 为每个模型席位保存独占的短战略记忆，跨回合延续判断且不会暴露给其他席位或复盘；
- 记录开局基线、所有合法动作、公开事件和模型调用状态，结束后可验证重放并导出安全复盘；
- 提供对局历史、可播放的网页复盘和模型公开战绩；私有局仅房主或参与者可读，模型统计只纳入公开且复盘验证通过的对局；
- 提供受限规则工坊：在经典 12 人基础包上调整天数、女巫自救、平票与狼人自爆规则，经过静态校验和 8 局无模型沙盒仿真后保存为不可变版本；
- 房间固定引用规则包 ID 与版本；草案默认私有，只有正式账号可主动发布已通过校验的精确版本，旧对局不会被后续编辑改变；
- 使用内存快速试玩、原子文件单实例持久化，或通过 PostgreSQL 持久化房间、后台任务和加密凭据；支持显式删除与自动过期清理。

## 快速开始

需要 Node.js 24+ 与 pnpm 11+。

```bash
pnpm install
pnpm dev
```

打开 `http://localhost:3000`。创建房间后，房主需要在开局前为每个大模型席位配置 API。开发环境会自动生成进程级临时加密密钥；生产环境必须设置 `MODEL_CREDENTIALS_KEY`。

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

容器内部固定监听 `0.0.0.0:7860`，兼容 ModelScope Docker 创空间；本地 Compose 仍映射到 `http://localhost:3000`。ModelScope 镜像默认使用 `/mnt/workspace/ai-game-arena/state.json` 原子持久化单实例数据；配置外部 `DATABASE_URL` 后会自动改用 PostgreSQL。

## 工作区结构

```text
apps/web/                 Next.js 网站、API、房间服务、存储适配
packages/game-core/       无 IO 的狼人杀状态机、视图投影与规则校验
packages/model-gateway/   多模型协议、提示构建、JSON 动作解析
packages/shared/          跨包 API 基础类型
docs/                     产品、规则、架构、路线、视觉与上线文档
```

关键边界：模型只产生候选动作，`game-core` 是唯一裁决者；客户端和模型都只接收 `projectGame` 生成的所属视图，永远不直接读取完整状态。其他玩家发言只作为不可信游戏记录进入提示词，不能覆盖系统规则；API Key 只在发送请求头时解密，模型上下文与日志均拿不到密钥。人类身份使用服务端不透明会话，浏览器仅持有 `HttpOnly`、`SameSite=Lax` Cookie，不再把房主或席位令牌写入 Web Storage。账号密码使用 scrypt 和每账号独立随机盐派生，登录或账号升级都会轮换会话标识。

## 环境变量

见 [.env.example](./.env.example)。支持：

- `DATABASE_URL`：PostgreSQL 连接；优先级高于文件仓库。
- `ROOM_STORAGE_FILE`：单实例原子 JSON 仓库路径；ModelScope 镜像默认指向官方持久卷。
- `AUTH_STORAGE_FILE`：可选的账号会话原子文件；未填写时从 `ROOM_STORAGE_FILE` 自动派生。
- `RULE_STORAGE_FILE`：可选的规则包原子文件；未填写时从 `ROOM_STORAGE_FILE` 自动派生。
- `APP_ORIGIN`：生产规范来源，参与 Cookie 状态变更 API 的严格同源校验。
- `SESSION_COOKIE_SECURE`：仅用于本地 HTTP 调试覆盖；生产默认启用 Secure Cookie。
- `MODEL_CREDENTIALS_KEY`：生产必填，32 字节 Base64URL 主密钥，用于加密逐席位 API Key。
- `MODEL_COMPATIBLE_ALLOWED_HOSTS`：自定义 OpenAI-compatible 地址的精确域名允许列表。
- `DEFAULT_LLM_PROVIDER` / `DEFAULT_LLM_MODEL`

## 质量门禁

```bash
pnpm check
```

依次运行全工作区 lint、TypeScript、Vitest 与 Next.js 生产构建。测试覆盖经典牌堆、私密视图、规则完整完局、提示词边界、动作约束、房规开关的真实裁决、规则白名单与不可变版本、规则沙盒仿真、席位防伪造、私有房间防枚举、观战投影、SSE 数据边界与连接限额、HttpOnly 不透明会话、scrypt 密码派生、访客无损升级、跨设备登录与撤销、同源与限流防护、API Key 加密绑定、持久化任务原子提交、租约恢复、迟到响应拒绝、预算暂停/恢复、安全终局归档、私有复盘鉴权、模型统计口径，以及适配器不把密钥写入请求正文或错误信息。

完整产品与工程资料从 [docs/11-完整开发计划与项目结构.md](./docs/11-完整开发计划与项目结构.md) 开始阅读。
对局历史、模型战绩和网页复盘的实现边界见 [docs/18-对局历史、模型战绩与网页复盘.md](./docs/18-对局历史、模型战绩与网页复盘.md)。
受限规则包、版本化和规则工坊的实现边界见 [docs/19-受限规则包与规则工坊.md](./docs/19-受限规则包与规则工坊.md)。

## ModelScope 仓库

```bash
git clone https://www.modelscope.cn/studios/Ascano/ai-game-arena.git
```
