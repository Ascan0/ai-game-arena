# PostgreSQL 数据与凭据安全

## 1. 当前落库范围

| 数据 | PostgreSQL 表 | 安全边界 |
|---|---|---|
| 玩家账号 | `arena_users` | 邮箱规范化；密码只保存 scrypt 派生值和独立盐 |
| 登录设备 | `arena_sessions` | Cookie 原始令牌不落库，只保存 SHA-256 摘要、设备说明和到期时间 |
| 房间与游戏状态 | `game_rooms` | 修订号乐观锁；完整聚合存为 JSONB，API Key 字段只有 AES-GCM 密文 |
| 模型后台任务 | `llm_turn_jobs` | 与房间修订在同一事务写入，租约支持崩溃恢复 |
| 历史对局与参与者 | `match_archives`、`match_participants` | 终局安全档案与公开事件；私有局按房主/参与者鉴权 |
| 模型战绩 | `match_model_results` | 只统计公开且复盘校验通过的对局 |
| 自定义规则 | `rule_packages`、`rule_package_versions` | 元数据与不可变精确版本分离 |
| 公平系列赛 | `series_competitions` | 修订号并发控制；每个参赛模型凭据独立加密 |
| 数据库版本 | `ai_arena_schema_migrations` | 迁移文件名、SHA-256 校验和、执行时间 |

当前共 11 张表，其中 10 张业务表和 1 张迁移账本表。

## 2. API Key 加密

玩家提交的模型 API Key 在进入仓储前使用 AES-256-GCM 加密。每次加密使用独立 96 位随机 IV，并保存认证标签：

- 房间席位 AAD：`roomId + seatId`；
- 系列赛参赛者 AAD：`seriesId + entrantId`；
- 主密钥：32 字节 Base64URL `MODEL_CREDENTIALS_KEY`，只存在部署密钥配置，不写入数据库；
- 解密只发生在服务端准备模型请求头的瞬间，明文不进入提示词、事件、响应和日志。

复制密文到另一个房间、席位、系列赛或参赛者后会因 AAD 不一致而认证失败。丢失主密钥后已有密文不可恢复，因此数据库备份与主密钥必须分开保管但同时纳入恢复演练。

## 3. 迁移和权限分离

`DATABASE_MIGRATION_URL` 只供启动迁移器和授权脚本使用；正常请求只使用 `DATABASE_URL`。本地引导会创建 `arena_app` 应用角色，该角色：

- 不是超级用户；
- 不能创建数据库或角色；
- 不能在 `public` schema 建表；
- 只能对已迁移业务表执行所需的查询与写入。

四类仓储在一个 Node 进程内共享单个小型连接池，避免每类仓储各自占用连接。连接关闭空闲超时为 20 秒，默认池上限为 5；生产托管数据库应优先提供 transaction-mode pooler 地址。

业务请求只检查所需表是否存在，不再隐式执行 DDL。迁移器在一个短事务中获取 PostgreSQL advisory lock，创建迁移账本，并按文件名顺序执行。已经登记的迁移若校验和改变会拒绝启动，禁止静默篡改历史版本。

## 4. 本地复现与验证

```bash
pnpm secrets:bootstrap
docker compose up -d postgres
pnpm db:migrate
pnpm db:create:test
pnpm db:migrate:test
pnpm db:grant:test
pnpm test:postgres
```

密钥引导只写 `.env` 与 `apps/web/.env.local`，两者均被 Git 忽略并设置为 `0600`。数据库测试使用独立 `arena_test`，用新的仓储实例验证账号、会话、房间、任务、历史、规则和系列赛跨实例恢复，并直接断言原始 JSONB 不含测试 API Key 明文。

## 5. ModelScope 与正式环境

本机 Docker PostgreSQL 不能被 ModelScope 创空间访问。正式部署需要一个允许 ModelScope 出站访问的托管 PostgreSQL，并在创空间密钥中设置 `DATABASE_URL` 与 `MODEL_CREDENTIALS_KEY`。若希望镜像自动迁移和自动配置最小权限角色，再设置 `DATABASE_MIGRATION_URL` 与 `POSTGRES_APP_PASSWORD`；如果数据库平台自行管理角色，则应在发布前由管理员执行迁移与授权，只把应用连接交给运行容器。

不得把 PostgreSQL 数据目录直接放到 ModelScope OSSFS。没有外部 PostgreSQL 时，当前镜像仍会回退到 `/mnt/workspace` 原子文件仓库；该模式是单实例持久化，不应被描述成已接入生产数据库。
