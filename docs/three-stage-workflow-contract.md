# 物品标准形象与多维度图鉴服务契约

更新时间：2026-07-20

## 1. 标准形象 Dify Workflow App

输入字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `item_name` | string | 是 | 物品真实名称 |
| `standard_description` | string | 是 | 固定轮廓、数量、材质、主色、纹样和关键部件 |

输出字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `standard_image` | string | 是 | Markdown 图片或公网图片 URL |
| `visual_anchor` | object/string JSON | 是 | 结构化视觉锚点 |

标准图 Prompt 基线：

```text
你是《剑来》设定集的物品视觉设计师

请根据物品名称与标准描述生成一张标准物品主体图，作为后续不同维度图片共同引用的唯一视觉身份证

物品名称：{{item_name}}
标准描述：{{standard_description}}

要求：
1. 只展示物品主体，保持完整无遮挡，不出现人物、手持者、文字、边框、图鉴底板和复杂场景
2. 使用中性浅色背景与清晰的三分之二标准视角
3. 严格固定主体数量、整体轮廓、长宽比例、主材质、主色、纹样位置和关键部件
4. 输出 1024x1024 图片
5. 同时提取 visual_anchor JSON，字段至少包括 subject_count、silhouette、proportions、materials、colors、patterns、key_parts、immutable
```

## 2. 维度插画 Dify Workflow App

输入字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `standard_image_url` | string | 是 | 已确认标准图的稳定公网 URL |
| `visual_anchor` | string JSON | 是 | 已确认标准版本的视觉锚点 |
| `image_name` | string | 是 | 当前维度或图鉴栏目名称 |
| `item_description` | string | 是 | 当前维度需要表达的内容 |
| `visual_requirements` | string | 否 | 构图、状态和场景要求 |
| `copywriting` | string | 是 | 原始设定文案 |

输出字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `dimension_image` | string | 是 | Markdown 图片或公网图片 URL |
| `page_title` | string | 是 | 最终图鉴标题 |
| `body` | string | 是 | 整理后的正文 |

维度图 Prompt 基线：

```text
你是《剑来》设定集的物品视觉编辑

必须把参考图片中的物品视为不可替换的同一件物品，严格遵守 visual_anchor
只允许改变本次要求中的视角、景别、状态、光线和场景，不允许改变主体数量、轮廓比例、材质、主色、纹样位置和关键部件

参考图：{{standard_image_url}}
视觉锚点：{{visual_anchor}}
当前维度：{{image_name}}
维度描述：{{item_description}}
画面要求：{{visual_requirements}}

输出一张 768x640 的无文字插画
主体必须完整落在安全区域 x=60..708、y=30..610 内
不要生成图鉴边框、分区线、标题、正文、数字、假字、乱码或水印
背景需要能与浅色宣纸图鉴底板自然融合
```

文案节点继续整理 `page_title` 与 `body`，正文目标 80 至 150 个汉字，不改动设定事实

## 3. ECS 标准图素材上传

接口：`POST /jianlai-compose/assets/upload`

请求头：

```http
Authorization: Bearer <COMPOSE_SERVICE_TOKEN>
Content-Type: application/json
```

请求体：

```json
{
  "image_b64": "<base64>",
  "image_mime": "image/png",
  "target_name": "山水印",
  "asset_type": "standard"
}
```

响应体：

```json
{
  "image_url": "https://public-host/jianlai-compose/assets/standard/<asset-id>.png"
}
```

要求：上传接口校验 Bearer Token，读取地址公开且长期稳定，文件名由服务端生成，禁止使用未经清洗的 `target_name` 作为路径

## 4. ECS 上半区合成

沿用 `POST /jianlai-compose/compose`，新增以下字段：

```json
{
  "illustration_mode": "upper_panel",
  "illustration_width": 768,
  "illustration_height": 640,
  "safe_area": {
    "left": 60,
    "top": 30,
    "right": 708,
    "bottom": 610
  }
}
```

服务端先把插画归一化到 `768x640`，再放入 `768x1024` 逻辑画布顶部，最后按比例映射到实际 `1086x1448` 模板

固定底板、边框、分区线与文字均由确定性代码合成，不调用生图模型重绘

正文继续使用固定 30 号字，溢出时调用现有 LLM 压缩润色，失败时截断并补省略号

## 5. 发布检查

- 两个 Dify App 分别发布并获得独立 API Key
- 标准图 App 返回 `standard_image` 与 `visual_anchor`
- 维度图 App 能访问 ECS 公网标准图并返回 `dimension_image/page_title/body`
- ECS `/assets/upload` 支持鉴权上传与公网读取
- ECS `/compose` 识别 `illustration_mode=upper_panel`
- 使用一张标准图和两个维度完成小规模真实联调后再开放批量任务
