# 剑来设定集生图后台 Site 重建 Brief

## 1. 项目目标

搭建一个团队内使用的《剑来》设定集物品生图后台

这个网站服务于运营批量或单个调用既有 Dify workflow 生成设定集物品图，不在后台复刻生图逻辑。后台只负责角色分组、导入解析、任务编排、调用 Dify、解析图片结果、保存本地图片、历史回看和单项重跑

核心体验要求：

- 前端始终展示真实图片，不展示裸 URL
- 支持团队内多个角色分组，每个角色只看自己的任务
- 支持 Excel/CSV 批量导入
- 支持手填单个任务立即生成
- 支持任务命名、历史回看、失败原因展示、单项重新生成
- 支持局域网或团队内部稳定访问

## 2. 推荐技术栈

当前已验证技术栈：

- 前端：React + Vite
- 后端：NestJS
- 数据库：SQLite，本地持久化
- 图片存储：图片 base64 存 SQLite，通过 `/api/images/:attemptId` 返回真实图片
- 动效：framer-motion
- 图标：@phosphor-icons/react
- 表格解析：xlsx
- 服务端数据库驱动：better-sqlite3

Node 要求：

- Node.js >= 22

## 3. 信息架构与页面

### 角色入口页

首次进入后台时，如果 URL 没有 `?role=<roleId>`，展示角色入口页

角色能力：

- 默认角色：`admin`
- 可新建角色
- 可重命名非 admin 角色
- 不做登录、密码、权限隔离
- 角色仅用于任务分组
- 选择角色后进入该角色工作台
- URL 写入 `?role=<roleId>`
- localStorage 保存最近角色，下次默认进入

交互侧重点：

- 选择角色是主操作
- 新建角色作为下方辅助入口
- 不使用团队空间概念
- 页面保留留白，不做重卡片工具面板

### 生图工作台

顶部区域：

- 左侧：品牌与当前角色状态
- 中间：模式切换 `批量生图 / 单个生图`
- 右侧：切换角色、刷新、历史任务

工作台主区：

- 左侧：当前模式的输入入口
- 右侧：生成结果与任务详情

### 批量生图

流程：

1. 输入任务名称
2. 上传 Excel/CSV
3. 上传后自动解析预览
4. 点击 `保存并开始生成`
5. 后端创建任务并异步入队
6. 前端轮询任务详情
7. 结果区展示子任务状态墙和选中图片大图

不需要页面内手动粘贴表格模块

### 单个生图

流程：

1. 输入任务名称
2. 手填四个 workflow 字段
3. 点击生成单张
4. 创建 `source_type=single` 的任务并立即入队
5. 展示单图结果和 attempt 历史

### 历史任务

历史任务是轻量抽屉，不做重型任务管理系统

能力：

- 展示当前角色下的任务
- 展示任务名、状态、成功数/总数、最近更新时间
- 点击任务回看结果
- 不跨角色展示任务

## 4. 输入字段

Dify workflow 固定使用四个字段：

| 字段 | 中文表头 | 必填 | 说明 |
| --- | --- | --- | --- |
| `image_name` | 图片名称 | 是 | 条目名称 |
| `item_description` | 物品描述 | 是 | 物品设定主体描述 |
| `visual_requirements` | 画面要求 | 否 | 构图、风格、禁止项等 |
| `copywriting` | 文案 | 是 | 底部正文或设定文案 |

导入要求：

- 支持中文表头和英文字段名
- Excel 读取第一个工作表
- CSV 支持逗号或 tab 分隔
- CSV 支持 BOM 和双引号转义
- 上传后自动解析
- 解析结果需要保留表头映射，用于预览展示

## 5. 数据模型

### roles

字段：

- `id`
- `name`
- `created_at`
- `updated_at`

规则：

- 自动创建 `admin`
- 角色名唯一、非空
- `admin` 不允许重命名
- 不支持删除角色

### tasks

字段：

- `id`
- `role_id`
- `name`
- `source_type`
- `status`
- `total_count`
- `success_count`
- `failed_count`
- `created_at`
- `updated_at`

`source_type`：

- `file`
- `paste`
- `mixed`
- `single`

`status`：

- `draft`
- `running`
- `succeeded`
- `partial_failed`
- `failed`

### task_items

每行输入对应一个子任务

字段包括：

- `id`
- `task_id`
- `row_index`
- `image_name`
- `item_description`
- `visual_requirements`
- `copywriting`
- `status`
- `current_attempt_id`
- `error`
- `created_at`
- `updated_at`

### generation_attempts

每次 Dify 调用对应一个 attempt

字段包括：

- `id`
- `task_item_id`
- `attempt_no`
- `status`
- `dify_run_id`
- `raw_response`
- `source_image_url`
- `image_mime`
- `image_base64`
- `error`
- `duration_ms`
- `created_at`
- `updated_at`

规则：

- 重跑不删除旧 attempt
- 新 attempt 成功后才更新 `task_items.current_attempt_id`
- 新 attempt 失败不覆盖旧成功图

## 6. 后端 API

基础路径：`/api`

### 角色

- `GET /api/roles`
- `POST /api/roles`
- `PATCH /api/roles/:roleId`

### 角色作用域任务

- `GET /api/roles/:roleId/tasks`
- `POST /api/roles/:roleId/tasks`
- `POST /api/roles/:roleId/tasks/single-run`
- `GET /api/roles/:roleId/tasks/:taskId`
- `POST /api/roles/:roleId/tasks/:taskId/run`
- `POST /api/roles/:roleId/tasks/:taskId/items/:itemId/regenerate`

### 旧接口兼容

旧 `/api/tasks...` 接口默认映射到 `admin`

- `GET /api/tasks`
- `POST /api/tasks`
- `POST /api/tasks/single-run`
- `GET /api/tasks/:taskId`
- `POST /api/tasks/:taskId/run`
- `POST /api/tasks/:taskId/items/:itemId/regenerate`

### 导入与图片

- `POST /api/import/preview`
- `GET /api/images/:attemptId`

图片接口必须返回真实图片二进制和正确 `Content-Type`

## 7. Dify 调用

调用方式：

- `POST {DIFY_BASE_URL}/workflows/run`
- `response_mode=blocking`
- `user=jianlai-dify-task-admin`
- 超时时间建议 10 分钟

Dify 输出解析：

- 优先解析 Markdown 图片语法：`![...](url)`
- 其次解析裸图片 URL
- 支持多个 output 字段中递归查找图片 URL
- 找到图片后立即下载
- 保存图片 MIME 和 base64 到 SQLite
- 前端只使用 `/api/images/:attemptId`

异常处理：

- Dify HTTP 非 2xx：记录失败
- Dify 返回非 JSON：记录失败
- 无图片 URL：记录失败
- 图片下载失败：记录失败
- 非 image MIME：记录失败
- 单个子任务失败不阻断其他子任务

## 8. 队列与轮询

任务执行必须异步

行为：

- `/run` 入队后立即返回任务详情
- `/single-run` 创建单条任务并立即入队
- `/regenerate` 创建新 attempt 并入队
- 前端每 1.8 秒左右轮询当前任务详情
- 默认并发 `2`
- 服务端并发上限 `3`

## 9. 视觉与交互风格

整体风格：

- 浅色、清透、有呼吸感
- 低饱和墨绿色文字
- 白色玻璃感面板
- 克制青绿色强调色
- 8px 以内圆角
- 不做营销页
- 不使用重卡片堆叠
- 不使用团队空间文案
- 不使用 AI 紫蓝渐变

关键交互：

- 批量/单个入口必须手动切换，同一时间只展示一个入口
- 批量上传后自动解析
- 结果区直接展示图片
- 失败原因直接展示在对应子任务上
- 重跑按钮在子任务行上
- 历史任务用右侧抽屉
- 切换角色返回角色入口页

## 10. 图片合成服务

当前 Dify workflow 内部会调用外部 ECS 合成服务，不由管理台直接绘图

合成服务地址：

- `http://182.92.106.69/jianlai-compose/compose`

合成服务健康检查：

- `http://182.92.106.69/jianlai-compose/health`

当前正文排版规则：

- 正文字号固定为 `30`
- 超出版面时先调用 LLM 压缩润色正文
- 重写后重新断行排版
- LLM 不可用或仍放不下时截断并补省略号
- 历史 PNG 不会自动变化，需要重新生成

合成服务相关环境参数：

```bash
JIANLAI_BODY_FONT_SIZE=30
JIANLAI_REWRITE_ON_OVERFLOW=1
JIANLAI_REWRITE_MAX_ATTEMPTS=2
OPENAI_BASE_URL=https://proxy.vancool.top
OPENAI_API_KEY=<填入安全密钥，不要写进前端或代码仓库>
OPENAI_TEXT_MODEL=gpt-5.4-mini
```

## 11. 新项目环境变量

管理台服务需要以下环境变量：

```bash
DIFY_BASE_URL=http://dify.qmniu.com/v1
DIFY_API_KEY=<填入 Dify App API Key>
DIFY_MOCK=0
BATCH_CONCURRENCY=2
DB_PATH=./data/app.sqlite
PORT=3108
```

说明：

- `DIFY_API_KEY` 是 Dify workflow app key，必须只放服务端环境变量
- `DIFY_MOCK=1` 可用于验收演示，避免真实调用 Dify
- 生产或团队内使用时设为 `DIFY_MOCK=0`
- SQLite 数据库路径需要可持久化
- 如果 Site 平台没有持久磁盘，应改用外部数据库，例如 Postgres/Supabase

## 12. Site 部署建议

如果 Site 支持 Node 服务和持久化磁盘：

- 构建命令：`npm run build`
- 启动命令：`npm run start`
- 服务端口：`3108`
- 前端产物目录：`dist/client`
- 后端入口：`dist/server/main.js`
- 数据目录：`./data`
- 需要持久化：`./data/app.sqlite`

如果 Site 只支持静态站点：

- 不能直接承载当前 SQLite + NestJS 后端
- 需要把前端部署到 Site
- 后端单独部署到支持 Node 的服务
- 前端 `/api` 代理到后端域名
- 或者把 SQLite 改造成外部数据库和 serverless API

建议团队内工具部署方式：

- 一个 Node 全栈服务承载 React 静态文件和 NestJS API
- 后端持久化 SQLite
- 环境变量由平台安全注入
- 只在内网或团队访问域名开放
- 不把 Dify Key、OpenAI Key 写进前端 bundle

## 13. 验收清单

角色：

- 打开首页先看到角色选择
- 选择 `admin` 能进入工作台
- 新建角色后只能看到该角色任务
- 切换角色后任务隔离正常

批量：

- 上传 Excel/CSV 后自动解析
- 表头中文/英文都能识别
- 点击保存并开始生成后任务进入 running
- 子任务逐个展示状态
- 成功后展示图片，不展示 URL
- 失败时展示失败原因

单个：

- 切换到单个生图
- 填写四字段后可生成
- 生成后显示大图和 attempt 历史

历史：

- 打开历史抽屉可回看任务
- 点击历史任务可恢复结果区
- 重跑单个子任务不会删除旧 attempt
- 新图成功后成为默认展示图

服务：

- `GET /api/roles` 正常
- `GET /api/roles/admin/tasks` 正常
- `GET /api/images/:attemptId` 返回 image MIME
- Dify 真实调用成功
- 合成服务健康检查正常

## 14. 当前可复用的非密钥配置值

```bash
DIFY_BASE_URL=http://dify.qmniu.com/v1
DIFY_MOCK=0
BATCH_CONCURRENCY=2
DB_PATH=./data/app.sqlite
PORT=3108

COMPOSE_SERVICE_URL=http://182.92.106.69/jianlai-compose/compose
COMPOSE_HEALTH_URL=http://182.92.106.69/jianlai-compose/health

OPENAI_BASE_URL=https://proxy.vancool.top
OPENAI_TEXT_MODEL=gpt-5.4-mini
JIANLAI_BODY_FONT_SIZE=30
JIANLAI_REWRITE_ON_OVERFLOW=1
JIANLAI_REWRITE_MAX_ATTEMPTS=2
```

Secret 变量：

```bash
DIFY_API_KEY=<从原项目 .env.local 或安全密钥管理器复制>
OPENAI_API_KEY=<从安全密钥管理器复制>
```

## 15. 关键判断

这个项目不是纯静态站点，关键能力依赖后端队列、SQLite 和图片接口

如果使用新的 Site 项目重建，先确认它能跑 Node 服务并保留 `./data/app.sqlite`

如果 Site 只承载静态页面，需要把后端拆到单独 Node 服务，Site 只部署前端并把 `/api` 代理到后端
