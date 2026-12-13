# 在 Cloudflare 上运行几何手札

本目录为独立的 Cloudflare Workers 部署入口。它复用仓库内的 `../public/` 和 `../server/web/`，请保留完整仓库结构。使用 Node.js 24 LTS 构建，运行时无需启动 Node.js 服务。

- Worker 提供用户名账号、会话、题库 API 和静态资源。可另外配置邮箱注册。默认使用 `workers.dev`，不开启预览网址。
- D1 保存账号、会话、一次性链接、题目和原件索引，第一次调用账号接口时自动建表。
- 默认由 R2 按账号存储原始图片、Word 和 PDF。保持存储桶私有，不要配置公共下载域名。
- 这个部署独立于原 Sites 站点和 SQLite 服务。旧账号与私人数据不会自动迁移。

## 账号与恢复

用户名账号注册后会显示一次性恢复码，请当场保存到密码管理器。忘记密码时输入用户名、恢复码和新密码。重置会注销旧会话，生成新恢复码。服务器只保存恢复码的摘要，无法补发原码。用户名忽略大小写，不含 `@`，不会占用邮箱地址。邮箱账号与用户名账号各有独立的题库，配置邮件服务不会自动关联两种账号。

## 发布前

选择目标 Cloudflare 账号，确认已配置 Workers 子域名、可使用 D1，并核对费用和额度。发布需要 **Workers Scripts Write、D1 Write**。使用 R2 时还需开通该服务并授予 **Workers R2 Storage Write**。如果用 API 令牌，只授权所需账号。请勿将凭据发到聊天或提交到 Git。

在本目录中创建仅自己可读的 `.env.deploy`，填入下列三项。该文件已被 Git 忽略。

| 名称 | 内容 |
| --- | --- |
| `AUTH_SECRET` | 独立随机密钥。用 `openssl rand -hex 32` 在本机生成。请安全备份，更换会导致既有密码无法验证 |
| `MAIL_FROM` | Resend 已验证域名下的发件地址，例如 `noreply@math.example.org` |
| `RESEND_API_KEY` | Resend 发信密钥。关闭邮件链接跟踪，避免验证链接被改写 |

## 不开通 R2 或暂不配置邮件

以下是可选的构建变量，按需在运行 `npm test` 或 `npm run build` **之前**设置。后续以相同配置重新构建，发布时使用 `--prebuilt`。

```sh
export ATLAS_D1_FILES=1
export ATLAS_NO_MAIL=1
# 复用已有的兼容数据库时，从控制台复制对应的 UUID
export ATLAS_DB_ID="替换为目标数据库的 UUID"
```

- `ATLAS_D1_FILES=1` 让原件按 768 KiB 分块存入 D1，Base64 编码额外占用约三分之一空间。单文件上限 25 MB，每人原件上限 250 MB，所有人还受同一数据库的总容量和读写额度限制。建议定期检查用量。后续启用 R2 时，新上传写入 R2，旧文件仍可从原 D1 读取。切勿在已有 R2 原件的情况下直接移除存储桶绑定。
- `ATLAS_NO_MAIL=1` 让首次发布只需在密钥文件中配置 `AUTH_SECRET`。未设置发信密钥时页面仅显示用户名注册和恢复码找回。启用邮箱功能时取消此变量，并在部署时补齐两个发信密钥。
- `ATLAS_DB_ID` 可省略，由 CLI 配置新库。不要绑定其他应用或不同表结构的旧库。请在本地或部署环境中设置资源 ID。

## 构建与发布

在仓库根目录执行以下命令。测试使用本机 workerd、模拟的 D1、R2 和发件箱，不会发送真实邮件。

```sh
cd cloudflare
npm ci
npm test
npx cf deploy --prebuilt --dry-run
```

确认已登录目标账号，且没有同名的其他项目。下面的命令会正式发布 `proof-atlas-studio` 并接管其流量。首次部署由 CLI 为没有资源 ID 的 DB 和 BUCKET 绑定配置资源。后续使用相同账号、Worker 名及绑定，核对资源复用情况。

```sh
npx cf deploy --prebuilt --secrets-file .env.deploy
```

也可在 Cloudflare 控制台的 Workers & Pages 中连接**整个仓库**，将项目根目录设为 `cloudflare`，Node.js 版本设为 24，构建命令设为 `npm run build`，部署命令设为 `npx cf deploy --prebuilt`。通过控制台添加上表中的运行时 Secrets。构建变量与运行时 Secrets 是两类配置。不要通过公开变量或前端代码提供密钥。

## 上线验证

1. 打开 CLI 返回的网址，确认未登录访问 `/studio` 会进入 `/account`。访问 `/health` 只验证 Worker 能响应。
2. 注册用户名并保存恢复码，测试使用恢复码重置密码。已配置邮件时另用自己的邮箱完成注册和密码重置，核对真实邮件送达。验证链接有效期为 20 分钟。
3. 从 `/studio#import` 上传试题截图，换设备登录，确认原件可读。另一个账号应看不到这道题。
4. 模型服务默认关闭。需要时在 Worker 增加 `OPENAI_API_KEY`、`MODEL_USERS`（英文逗号分隔的获准账号，用户名或邮箱）及可选的 `OPENAI_MODEL`。启用识别会将相关图片发送给模型服务。
5. 在控制台确认请求 CPU 消耗、邮件配额及存储使用量。尤其要核对登录时的密码哈希运算是否符合所选套餐的 CPU 限制。备份需同时涵盖 D1、已启用的 R2 及账号密钥，不要在此部署运行 SQLite 备份脚本。
