# 几何手札

中文竞赛数学题库。支持导入 PDF 和 DOCX、校对题号和题图、编辑分步解答、按专题自测并安排复习。可导出 Markdown 或含原生公式的可编辑 Word。几何题默认使用纯几何，允许反演。

## Sites 私有站

生产部署通过 Sites 登录、D1 和 R2 管理私人题库及原件。自动解答和扫描识别读取站点的 OPENAI_API_KEY 密钥。模型默认使用 GPT-5.4，可在站点后端设置 OPENAI_MODEL。扫描识别会发送所选页面给 OpenAI，求解会发送本题题面及关联的图像。

本地开发用 npm ci 安装依赖，然后执行 npm run dev。可用本地模拟登录试用。涉及题库的测试需要先应用 drizzle/0000_records.sql。旧版 .doc 请先在 Word 中另存为 .docx。

## 纯前端

运行 node scripts/package-frontend.mjs 生成 outputs/frontend。执行其中的 node serve-frontend.mjs，并打开 http://127.0.0.1:8765/。浏览器用 IndexedDB 保存题库和原件。此版本支持文本型 PDF 和 DOCX 拆题、例题和已支持题型的解答、手动编辑与导出。通用模型求解通过 Sites 后端提供。

