# 剑来设定集生图后台项目基线

更新时间：2026-07-20 20:20

项目目录：`/Users/staff/Desktop/qm-work/设定集生图 pro/jianlai-dify-task-admin`

当前阶段：三阶段任务后台已实现，真实标准图与维度图 Dify App、ECS 素材上传接口待发布配置

## 0. 三阶段生图基线

新任务固定为“一任务一物品”，任务行表示同一物品的不同维度

新任务流程：

1. 生成标准物品图和结构化视觉锚点
2. 运营确认标准形象并启动全部维度
3. 维度工作流参考标准图生成 `768x640` 无字插画
4. ECS 将维度图、固定底板和文字确定性合成为最终图鉴页

标准图未确认前禁止运行维度任务。重新确认新标准版本后，旧结果保留并标记为旧标准版本

历史任务标记为 `legacy`，只支持结果回看

详细输入输出和 Prompt 见 `docs/three-stage-workflow-contract.md`

## 1. 产品定位

这个后台服务于运营进行《剑来》设定集物品生图

后台不复刻 Dify 内部生图逻辑，只负责导入、任务编排、调用 Dify、解析图片、保存结果、回看历史和单项重跑

核心交付物是可直接展示的图片，前端不展示裸 URL，图片统一通过本地 `/api/images/:attemptId` 返回

## 2. 当前用户路径

### 角色入口

- 打开后台后先进入角色选择页
- 选择角色是主操作，新建角色入口下放到底部
- 角色只用于任务分组，不做登录、密码或权限隔离
- 默认角色为 `admin`
- 历史任务默认归入 `admin`
- 选择角色后 URL 使用 `?role=<roleId>`，同时写入 localStorage 作为下次默认角色

### 生图工作台

- 顶部支持手动切换 `批量生图` 和 `单个生图`
- 同一时间只展示一个入口
- 批量生图支持上传 Excel/CSV 后自动解析预览
- 单个生图支持手填四个 workflow 字段后立即生成
- 历史任务为轻量抽屉，用于回看任务、结果和失败记录

### 结果查看

- 批量任务展示子任务状态列表和选中图片大图
- 单个任务展示单条图片结果和调用历史
- 每个子任务保留 attempt 历史
- 单项重新生成不会删除旧 attempt
- 新 attempt 成功后才更新当前展示图
- 新 attempt 失败时不覆盖旧成功图

## 3. 输入字段基线

Dify workflow 当前固定使用四个输入字段：

| 字段 | 中文表头 | 是否必填 | 说明 |
| --- | --- | --- | --- |
| `image_name` | 图片名称 | 是 | 章节或条目名称，当前作为生成条目的名称展示 |
| `item_description` | 物品描述 | 是 | 物品设定主体描述 |
| `visual_requirements` | 画面要求 | 否 | 画面构图、风格、禁止项等要求 |
| `copywriting` | 文案 | 是 | 设定文案或补充描述 |

导入支持中文表头和英文字段名

CSV 支持逗号或 tab 分隔，支持常规双引号转义和 BOM

Excel 读取第一个工作表

上传后自动解析，不再提供页面内手动粘贴表格入口

## 4. 数据模型基线

SQLite 数据库路径默认：`./data/app.sqlite`

### `roles`

- `id`
- `name`
- `created_at`
- `updated_at`

约束：

- 角色名非空且唯一
- `admin` 自动创建
- `admin` 不允许重命名
- 当前不支持删除或归档角色

### `tasks`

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

当前 `source_type`：

- `file`
- `paste`
- `mixed`
- `single`

当前 `status`：

- `draft`
- `running`
- `succeeded`
- `partial_failed`
- `failed`

### `task_items`

- 每行导入数据对应一个子任务
- 保存四个 workflow 输入字段
- 保存当前展示图 `current_attempt_id`
- 保存子任务状态和失败原因

### `generation_attempts`

- 每次 Dify 调用对应一个 attempt
- 保存 attempt 序号、状态、Dify run id、原始响应、源图片 URL、图片 MIME、图片 base64、错误信息、耗时
- 图片以 base64 存入 SQLite，适合当前中小批量使用

## 5. 后端接口基线

后端技术栈：NestJS + better-sqlite3

默认端口：`3108`

### 角色接口

- `GET /api/roles`
- `POST /api/roles`
- `PATCH /api/roles/:roleId`

### 角色作用域任务接口

- `GET /api/roles/:roleId/tasks`
- `POST /api/roles/:roleId/tasks`
- `POST /api/roles/:roleId/tasks/single-run`
- `GET /api/roles/:roleId/tasks/:taskId`
- `POST /api/roles/:roleId/tasks/:taskId/run`
- `POST /api/roles/:roleId/tasks/:taskId/items/:itemId/regenerate`

### 兼容旧接口

旧 `/api/tasks...` 接口仍保留，默认映射到 `admin`

- `GET /api/tasks`
- `POST /api/tasks`
- `POST /api/tasks/single-run`
- `GET /api/tasks/:taskId`
- `POST /api/tasks/:taskId/run`
- `POST /api/tasks/:taskId/items/:itemId/regenerate`

### 导入与图片接口

- `POST /api/import/preview`
- `GET /api/images/:attemptId`

`/api/images/:attemptId` 从 SQLite 读取图片 base64，返回真实图片响应和正确 `Content-Type`

## 6. Dify 调用基线

Dify 地址通过 `DIFY_BASE_URL` 配置，当前默认形态为 `http://dify.qmniu.com/v1`

API Key 只放在 `.env.local`，不写入前端和代码

真实调用：

- `POST {DIFY_BASE_URL}/workflows/run`
- `response_mode = blocking`
- `user = jianlai-dify-task-admin`
- 超时时间 10 分钟

输出解析：

- 优先解析 Markdown 图片语法 `![...](url)`
- 其次解析裸 URL
- 解析成功后立即下载图片并保存到 SQLite
- Dify 原始响应保留在 attempt 中

异常处理：

- Dify HTTP 非 2xx 会保存错误信息
- Dify 返回非 JSON 会保存错误信息
- 输出中无图片 URL 会保存错误信息
- 图片下载失败会保存错误信息
- 图片地址返回非 `image/*` 会保存错误信息

### 文字排版基线

真实图片的标题和正文不是由前端绘制，而是由 Dify workflow 内部调用 ECS 合成服务生成

合成服务地址：

- `http://182.92.106.69/jianlai-compose/compose`

已在 2026-07-10 修复正文自动缩字号问题：

- 原逻辑：正文从 `layout_body_font_max_size` 开始试排，放不下会逐步缩到 `layout_body_font_min_size`
- 问题：同一任务内文案长短不同，会出现正文大小不一致
- 新逻辑：正文使用固定字号渲染，先按当前版面试排；超出最大行数或文字区高度时调用 LLM 压缩润色正文，再重新断行排版；如果 LLM 不可用或重写后仍放不下，则截断并补省略号兜底
- 当前字号：`30`
- 当前生效配置：ECS systemd 环境变量 `JIANLAI_BODY_FONT_SIZE=30`
- 当前溢出重写配置：ECS systemd 环境变量 `JIANLAI_REWRITE_ON_OVERFLOW=1`、`OPENAI_BASE_URL=<redacted>`、`OPENAI_API_KEY=<redacted>`、`OPENAI_TEXT_MODEL=gpt-5.4-mini`
- Dify DSL 基线：`layout_body_font_max_size=30`
- 影响：新生成图片字号保持一致；历史已生成 PNG 不会自动重排，需要对子任务重新生成

服务重启恢复：

- 启动时会扫描 `pending` 和 `running` attempt
- 对 running attempt 会尝试查询 Dify logs 和 run detail 恢复图片
- 无法恢复的 attempt 标记失败，并提示重新生成

## 7. 队列与重跑基线

任务执行为异步入队，接口调用后立即返回任务详情

前端通过轮询任务详情展示子任务状态变化

默认并发为 `BATCH_CONCURRENCY=2`

服务端并发上限为 3

失败子任务不阻断同任务其他子任务

`run` 只执行尚未有成功图的子任务

`regenerate` 只针对单个子任务新增 attempt

## 8. 前端基线

前端技术栈：React + Vite + Framer Motion + Phosphor Icons

默认端口：`5178`

当前信息架构：

- 角色选择页
- 生图工作台
- 批量生图入口
- 单个生图入口
- 结果查看区
- 历史任务抽屉

当前 UI 风格：

- 浅色、清透、留白优先
- 不使用团队空间概念
- 角色页不做卡片化工具面板
- 选择角色是主操作，新建角色是辅助操作
- 工作台保持运营使用场景，不做营销页

## 9. 环境与运行基线

`.env.local` 当前需要以下变量：

```bash
DIFY_BASE_URL=http://dify.qmniu.com/v1
DIFY_API_KEY=<redacted>
DIFY_MOCK=0
BATCH_CONCURRENCY=2
DB_PATH=./data/app.sqlite
PORT=3108
```

开发启动：

```bash
npm run dev
```

单独启动后端：

```bash
npm run dev:server
```

单独启动前端：

```bash
npm run dev:client
```

构建：

```bash
npm run build
```

生产启动：

```bash
npm run start
```

当前本机访问：

- `http://localhost:5178/`

当前局域网访问：

- `http://172.16.72.193:5178/`
- `http://qimaodeMacBook-Air.local:5178/`

端口监听已验证：

- 前端 `0.0.0.0:5178`
- 后端 `0.0.0.0:3108`

## 10. 当前数据快照

截至 2026-07-10 15:22：

| 角色 | 任务数 | 运行中 |
| --- | ---: | ---: |
| `admin` | 4 | 0 |
| `hushaobin` | 1 | 0 |

`admin` 下已有任务：

| 任务名 | 类型 | 状态 | 成功/总数 |
| --- | --- | --- | --- |
| 山水印 | file | succeeded | 4/4 |
| 剑来设定集批量生图 07/10 13:23 | file | succeeded | 4/4 |
| 真实 Dify 连通测试 | single | succeeded | 1/1 |
| 剑来设定集批量生图 | mixed | failed | 0/1 |

## 11. 验证基线

当前验证通过：

```bash
npm run typecheck
npm test
npm run build
```

验证结果：

- TypeScript server/client 类型检查通过
- Vitest 3 个测试文件通过
- 19 个测试用例通过
- server/client 构建通过
- `GET /api/roles` 可访问
- `GET /api/roles/admin/tasks` 可访问
- `http://localhost:5178/` 返回 200
- Playwright 使用系统 Chrome 验证角色页可进入 `admin` 工作台

现有测试覆盖：

- 导入解析
- Dify 输出图片 URL 解析
- 任务服务逻辑
- 角色隔离和单项重跑相关逻辑

## 12. 已确认边界

- 本阶段是本地 Web 服务和局域网访问，不做正式账号体系
- 角色是任务分组，不是权限安全隔离
- 不做角色删除，避免误删历史任务
- 不做任务管理重后台，只保留轻量历史回看
- 不在前端暴露 Dify API Key
- 不修改 Dify workflow 内部节点
- 图片当前存 SQLite base64，不接对象存储
- 批量导入当前以 Excel/CSV 上传为主，不保留页面粘贴表格入口

## 13. 待确认项

1. 多终端长期使用时，是否需要从本机 SQLite 迁移到共享数据库或对象存储
2. 角色是否需要归档能力，而不是删除能力
3. 任务历史是否需要按时间、状态、任务名搜索
4. 图片结果是否需要批量下载或导出打包
5. 是否需要为失败原因增加更运营化的错误分类
6. 是否需要保留 Dify 源 URL 的可见入口，当前默认只展示本地图片
7. 局域网服务是否需要改成可守护的长期进程，而不是当前开发服务方式
