# 几何手札 · Proof Atlas Studio


![几何手札独立版邮箱登录页面](docs/login.png)

## 图片导入

在「导入题目」中选择或拖入一张 JPG、PNG、WebP 图片，也可以直接粘贴截图。每份文件最大 25 MB。开启模型识别会发送图片给解题服务。关闭识别时可手动填写题面或只保存原图，详情和自测都会显示题图。

## 选择运行方式

| 版本 | 启动命令 | 账号和数据 |
| --- | --- | --- |
| [Cloudflare 独立版](cloudflare/README.md) | 在 cloudflare 目录构建并部署 | Workers、D1、跨设备同步和用户名账号，可选 R2 与邮箱注册 |
| 独立版，本地体验 | `npm run cloud:dev` | 邮箱验证使用本机模拟信箱，数据存入 `.dev-data/` |
| 独立版，服务器部署 | `docker compose up -d --build` | 邮箱注册、密码登录、找回密码，服务器持久保存私人题库和原件 |
| 纯前端版 | `node scripts/package-frontend.mjs` | 无账号，数据只保存在当前浏览器的 IndexedDB |
| 原 Sites 版本 | `npm run dev` | 使用 Sites 身份、D1 和 R2，开发环境可模拟登录 |

**独立版无需 ChatGPT 账号。** 各部署的数据相互独立。旧站和纯前端版的个人数据不会自动迁入新账号。公开仓库包含精选例题，不含线上用户题库。

## 在本机体验独立版

安装 Node.js 24 LTS，进入项目根目录。独立服务器只用 Node.js 内置模块，首次体验可直接运行以下命令。

```sh
npm run cloud:dev
```

1. 打开 [本地题库](http://127.0.0.1:3000)，选择「注册账号」，输入测试邮箱。
2. 打开项目目录下 `.dev-data/mail/` 里最新的文本文件，将验证链接复制到浏览器。该模式不会向外发送邮件。
3. 设置至少 12 个字符的密码，再登录。忘记密码时走同样的邮件流程。
4. 在另一个浏览器中登录相同账号，试着收藏一道题，在右上角「我的账号」里选择「立即同步」。

本地信箱文件含一次性链接。请只在个人电脑上使用此模式，不要将本机端口或数据目录对外开放。

## Node.js 服务器部署

如使用 Cloudflare，请改看 [Workers 部署指南](cloudflare/README.md)。

准备一台有持久磁盘的服务器、一个 HTTPS 域名和一个已验证发信域名的 Resend 账号。GitHub Pages 只能托管静态文件。独立版需要运行 Node.js 进程。

```sh
cp .env.example .env
chmod 600 .env
```

编辑服务器上的 `.env`，然后启动容器。请勿把真实配置提交到仓库。

| 变量 | 用途 |
| --- | --- |
| `PUBLIC_ORIGIN` | 访问站点的完整 HTTPS 来源，例如 `https://math.example.org`，末尾不加斜杠。邮件和请求来源校验都使用该值 |
| `RESEND_API_KEY` | Resend 发信密钥，仅在服务器端使用 |
| `MAIL_FROM` | 已验证的发信地址，例如 `noreply@math.example.org` |
| `TRUST_PROXY` | 缺省为 0。仅在服务只能通过可信代理访问、代理覆盖 `X-Real-IP` 时设为 1，按访客 IP 限流 |
| `OPENAI_API_KEY`、`OPENAI_MODEL`、`DEEPSEEK_API_KEY`、`DEEPSEEK_MODEL`、`MODEL_USERS` | 选填。配置模型密钥并把获准邮箱填入英文逗号分隔的名单，才会开放模型调用。OpenAI 默认 `gpt-5.4`，DeepSeek 默认 `deepseek-flash`（支持图片），两个 Key 都配时优先 DeepSeek |

```sh
docker compose up -d --build
docker compose ps
docker compose logs --tail 30 atlas
```

容器通过宿主机的 `127.0.0.1:3000` 提供服务，数据库保存在 `atlas-data` 卷中。将域名指向服务器，在宿主机配置 HTTPS 反向代理。例如使用以下 Caddyfile，替换域名后可以设置 `TRUST_PROXY=1`。

```caddyfile
math.example.org {
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Real-IP {remote_host}
    }
}
```

也可以直接使用 Node.js 24 运行 `npm run cloud:start`，默认监听 `127.0.0.1:3000`，数据目录为 `data/`，可用 `PORT`、`HOST`、`DATA_DIR` 调整。请将站点部署在域名根路径。代理应允许 25 MiB 请求体，原件较大时注意代理的上传限制。

上线后检查 `/health` 并用自己的真实邮箱完成注册、收信和密码重置。若收不到邮件，检查发信域名、Resend 配额、垃圾邮件和服务日志。请关闭邮件服务的链接跟踪，避免修改验证链接。

## 同步、隐私和容量

- 题目、答案、掌握状态、复习时间及原始文件按账号隔离。精选例题的修改也只保存在当前账号。服务器管理员能访问数据库，请保护磁盘和备份。
- 保存时写入服务器，页面重新可见时和前台每 30 秒检查更新。编辑、导入和练习期间会暂缓刷新。两台设备改动同一题时，后提交的一方会收到冲突提示。先复制编辑文字，再刷新合并。断网时没有离线写入队列。
- 注册和重置链接有效期 20 分钟，只能使用一次。密码使用 scrypt 加盐哈希，生产会话使用 Secure、HttpOnly 和 SameSite Cookie，有效期 7 天。重置密码后所有设备需重新登录。
- 独立版适用于单机、小规模使用。SQLite 在同一持久卷内保存账号、题目和文件。每个账号题目文本上限 16 MiB、原件合计 250 MiB，单份原件上限 25 MiB。按单实例运行，定期检查磁盘用量。不要让多个实例共享同一个 SQLite 文件。
- 发信服务处理邮箱和验证邮件。仅启用模型并使用扫描识别或模型解题时，相关页面、题面和图像才会送往所配置的模型服务（OpenAI 或 DeepSeek）。默认关闭模型服务。日常编辑、文本拆题、练习和导出无需模型密钥。

## 备份和恢复

容器内执行 `docker compose exec atlas node server/backup.js`。直接运行 Node.js 时可执行 `node --env-file-if-exists=.env server/backup.js`。脚本通过 SQLite 在线备份接口生成快照并运行完整性检查，输出备份文件路径。

把备份复制到受保护的异地存储，定期演练恢复。备份含所有账号的私人数据和会话记录。恢复前停止服务，保留旧目录，将快照放入新的空数据目录并命名为 `atlas.sqlite`，确认运行用户有读写权限。不要混用旧的 WAL 或 SHM 文件。避免使用会删除数据卷的 `docker compose down -v`。

## 开发与验证

- `npm test` 运行独立版集成测试，覆盖注册、重置链接、登录、跨账号隔离、并发冲突、原件存取和重启恢复。测试使用临时数据库和内存信箱。
- 独立版入口在 `server/main.js`，账号逻辑位于 `server/auth.js`，题库接口位于 `server/atlas.js`。三个版本共用 `public/atlas/` 内的题库界面。
- 纯前端版打包后运行 `node outputs/frontend/serve-frontend.mjs`，打开 [本机静态版](http://127.0.0.1:8765/)。
- 原 Sites 版本需先执行 `npm ci`，然后执行 `npm run dev`。开发数据库使用 `drizzle/0000_records.sql`。部署到自己的 Sites 项目时需替换 `.openai/hosting.json` 中的占位符，并配置 DB、BUCKET 和平台身份服务。独立版不会读取该配置。

## 许可与第三方组件

第三方代码、字体和字符映射表保留各自的许可证，见 [第三方声明](THIRD_PARTY.md)。请勿在公开议题或提交中粘贴私人题库、邮件验证链接、密钥或数据库快照。

---

> 国内直连部署（Cloudflare Pages + D1 + KV）：见 [docs/pages-deploy.md](docs/pages-deploy.md)。线上地址 <https://proof-atlas-studio.pages.dev>。

