# Hot Monitor

AI 编程博主热点雷达系统。

## 功能

- 多源抓取热点：微博热搜、B站热门、知乎热榜
- OpenRouter AI 识别热点：去重、筛选、打分、趋势判断
- 右上角弹窗提醒：新热点和升温热点自动提示
- 自动刷新：默认 30 分钟轮询一次热点
- 关键词监控：前端可手动添加关键词并立即刷新
- 独特可视化看板：热点脉冲流 + 告警堆栈 + 系统状态

## 技术栈

- Next.js 15 + TypeScript + Tailwind CSS
- OpenRouter（默认模型：`qwen/qwen3.6-plus-preview:free`）
- Zod（模型输出校验）
- RSS Parser（RSS 数据源接入）

## 本地运行

1. 安装依赖

```bash
npm install
```

2. 配置环境变量

```bash
cp .env.example .env.local
```

填写 `OPENROUTER_API_KEY`。未填写时系统会自动降级到本地规则，页面仍可演示。

3. 启动开发服务

```bash
npm run dev
```

访问 `http://localhost:3000`。

## API

- `GET /api/hotspots`

返回：

- `snapshot`：本次热点结果
- `notifications`：本次新增/升温提醒
- `sourceWarnings`：源站抓取异常提示

## Agent Skills

项目包含 3 个可直接使用的技能模板：

- `.agents/skills/hotspot-digest/SKILL.md`
- `.agents/skills/trend-tracker/SKILL.md`
- `.agents/skills/topic-idea-generator/SKILL.md`

这些技能都约定读取 `http://localhost:3000/api/hotspots`，用于把热点自动转成摘要、趋势报告和选题建议。

## 验证命令

```bash
npm run lint
npm run build
```
