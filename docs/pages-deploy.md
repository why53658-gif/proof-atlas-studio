# 部署到 Cloudflare Pages（国内可直连）

线上地址：<https://proof-atlas-studio.pages.dev>
注册邀请码：`atlas-2026`（在 `wrangler.toml` 的 `INVITE_CODE`；留空即开放注册）

## 为什么不是原版那四套

原仓库的「独立版服务端」依赖 `node:sqlite`、`scrypt`（N=131072，约 160 MB 内存）和 Resend 发信，
这些东西 Cloudflare Workers 的免费运行时给不了：CPU 只有 10 ms、没有文件系统、也没有 SMTP。
所以这里把服务端重写成 Pages Functions（`_worker.js` 高级模式），数据落到 D1 + KV：

- 页面与 `/atlas/**` 静态资源由 Pages 托管，`ASSETS` 绑定回源，大陆可直连；
- 题库文本、账号、会话、限流放 D1；
- 原件字节放 KV（Key 为 `files/{owner}/{id}`），D1 只存大小和哈希；
- 密码拉伸挪到浏览器：PBKDF2-SHA256 40 万轮 → 43 字符 verifier，服务端只做一次 SHA-256 比对；
- 没有发信服务，所以注册就是「邮箱 + 密码」，找回密码改为提示联系管理员。

## 文件

| 路径 | 作用 |
| --- | --- |
| `pages/worker.js` | Pages 入口：路由、鉴权、D1/KV 读写、模型转发 |
| `pages/schema.sql` | D1 表结构（users/sessions/limits/records/files） |
| `pages/web/account.{html,js,css}` | 登录/注册页（`/account`） |
| `scripts/build-pages.mjs` | 打包 `dist/`：`public/` + 登录页 + `_worker.js` |
| `test/pages.test.js` | 离线验收：假 D1/假 KV/假 ASSETS，15 项断言 |
| `scripts/verify-live.mjs` | 线上验收：注册、登录、存取题目与原件 |
| `scripts/verify-password.mjs` | 校验浏览器端 PBKDF2 与线上接口对得上 |
| `wrangler.toml` | Pages 配置：绑定 DB/FILES、`PUBLIC_ORIGIN`、邀请码 |

## 本地检查

```powershell
node scripts/build-pages.mjs
node test/pages.test.js
```

## 重新发布

```powershell
node C:\Users\0\Desktop\deepseek\生产\letter-backend\node_modules\wrangler\wrangler-dist\cli.js `
  pages deploy dist --project-name proof-atlas-studio --branch main --commit-dirty=true
```

Wrangler 的登录态存在 `C:\Users\0\AppData\Roaming\xdg.config\.wrangler\`，
过期时跑一次 `node ...\cli.js login` 点 Allow 即可。

## 资源与绑定

- Pages 项目：`proof-atlas-studio` → `https://proof-atlas-studio.pages.dev`
- D1：`proof-atlas-studio`，id `4d5fed31-8ec9-46af-843a-c7d993fde2c4`
- KV：`FILES`，id `92c019a3975f4efeb80af00201d204b2`

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `PUBLIC_ORIGIN` | 必须与真实访问域名完全一致，否则写请求的 Origin 校验会 403、`__Host-` Cookie 也不会生效 |
| `INVITE_CODE` | 可选；填了就要求注册时输入 |
| `OPENAI_MODEL` | 走 OpenAI 时的模型名，默认 `gpt-5.1`（代码兜底 `gpt-5.4`） |
| `OPENAI_API_KEY` | 用 `wrangler pages secret put OPENAI_API_KEY` 设，别写进 toml |
| `DEEPSEEK_API_KEY` | 走 DeepSeek 时设这个；与 `OPENAI_API_KEY` 同时存在时优先 DeepSeek |
| `DEEPSEEK_MODEL` | 走 DeepSeek 时的模型名，默认 `deepseek-flash`（支持图片输入） |
| `MODEL_USERS` | 逗号分隔的邮箱白名单，只有名单内账号能调用模型 |

`askModel` 现在有两条通道：OpenAI `/v1/responses`（`input_text` / `input_image`）和 DeepSeek
`/chat/completions`（`text` / `image_url`，`response_format: json_object`）。配了哪个 Key 就走哪条，
两个都配时优先 DeepSeek；没配 Key 时「解题服务」显示未连接，其余功能不受影响。注意 DeepSeek 的
`deepseek-v4-pro` 只收文本，要识别扫描页得用 `deepseek-flash`。

## 容量

- 单个原件 ≤ 25 MB；每人原件总量 ≤ 250 MB（KV 单值上限 25 MB，免费 KV 共 1 GB）
- 每人题库文本 ≤ 16 MB，单题 JSON ≤ 160 KB
- 模型调用：每账号 20 次/小时、60 次/日，全站 400 次/日（`solve()` 里的三道 `limit`，防 key 被刷）
- 免费额度：10 万请求/日、D1 5 GB；超了在控制台看用量

## 图片（截图）导入

「导入题目」除了 PDF / Word，也接受 PNG、JPG、WebP、BMP，可一次多选或直接拖入多张。
浏览器端 `public/atlas/images.js` 用 canvas 把每张图压到最长边 2200 px、JPEG 0.9，
再写成一个只含图片页的最小 PDF（DCTDecode），所以：

- 原件仍是 PDF，照常进 KV、可下载、可「查看原件与题图」；
- 逐页 OCR 与拆题沿用原有 PDF 链路，勾选「使用模型识别」时才会把页面送给模型；
- 没有模型也能导入：每页先给一条「【待核对】…」草稿，在校对页补录题面即可保存；
- 合成全在浏览器本地完成，Worker 侧没有新增接口，也不需要 R2。

## 后台账号管理

管理员访问 `/admin`（或点顶栏的「后台管理」），可看账号总数、停用数、近 7 天注册、题目/原件数与占用空间，
并直接**新建账号、停用/启用、重置密码、删除账号**（删除会连同题库、原件、会话一起清掉，不可恢复）。

- 谁是管理员由机密变量 `ADMIN_USERS` 决定：逗号分隔的邮箱列表，改完立即生效，不用重新部署。
  ```bash
  printf 'someone@example.com' | npx wrangler pages secret put ADMIN_USERS --project-name proof-atlas-studio
  ```
- 新建账号时管理员直接设初始密码（浏览器端拉伸后只传 verifier），把邮箱和密码线下告诉对方即可；
  停用会立刻清掉该账号所有会话，重置密码也会清会话。
- 管理员名单为空时 `/admin` 对所有人都是 403；未登录一律 303 回 `/account`。

## 手札币与档位（账务底子）

余额分两栏，都在 `users` 表里：`paid`（本金，充的）和 `bonus`（赠送）。扣费顺序是**先扣赠送、再扣本金**；赠送币不过期，退款规则是只退本金、赠送不退不提现。

| 账号 | 模型限额 |
|---|---|
| 白名单（`MODEL_USERS`） | 每天免费 3 次 |
| plus | 20 次/小时 + 60 次/天 |
| pro | 仅 60 次/天 |
| ultra | 不限 |
| 全站兜底 | 默认 5000 次/天 |

白名单免费用完且没余额时，按 1 币起扣。**新账号首次解答免费一次**：成功后 `users.free` 置 1，记录一条 0 币流水；之后再答就按余额扣。

扣费按真实 token 算：

```
cost = 输入tokens/1e6 × PRICE_IN_PER_MTOK + 输出tokens/1e6 × PRICE_OUT_PER_MTOK
币   = max(1, ceil(cost × 11))
```

`PRICE_IN_PER_MTOK` 默认 2、`PRICE_OUT_PER_MTOK` 默认 8（元/百万 token），`GLOBAL_DAILY_CAP` 默认 5000。改法：

```bash
printf '2' | npx wrangler pages secret put PRICE_IN_PER_MTOK --project-name proof-atlas-studio
printf '8' | npx wrangler pages secret put PRICE_OUT_PER_MTOK --project-name proof-atlas-studio
printf '5000' | npx wrangler pages secret put GLOBAL_DAILY_CAP --project-name proof-atlas-studio
```

余额不足时接口返回 402「手札币不足，请先充值。」。加币在后台 `/admin` 账号行的「加币」里填本金/赠送，所有变动都写进 `ledger` 表（`delta_paid`、`delta_bonus`、`reason`、`ref`、`tokens_in/out`、`cost_cny`），方便以后对账。

## 常见故障

- **写请求 403**：`PUBLIC_ORIGIN` 和地址栏域名不一致（换自定义域名后要同步改）。
- **注册 403**：邀请码不对；或密码短于 12 位被前端拦住。
- **原件 503「正在同步」**：KV 跨机房最终一致，刚上传立刻在别的地区读会短暂读不到。
- **登录后又被踢回 /account**：Cookie 名是 `__Host-atlas`，必须 HTTPS + `Path=/`，用 IP 或 http 访问会失效。
