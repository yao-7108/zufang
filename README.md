# 🏠 租房信息聚合工具

从多个租房平台采集房源数据，利用 LLM 结构化提取信息，并通过高德地图 API 计算到公司的骑行距离和地铁通勤时间，输出汇总 CSV 便于筛选对比。

## 支持平台

| 平台 | 采集方式 | 说明               |
|------|--------|------------------|
| 贝壳找房 | 浏览器扩展  | 二手房/租房           |
| Wellcee | 浏览器扩展 | 个人转租 合租          |
| 自如 | 浏览器扩展 | 长租公寓，价格解析有问题，还没修 |
| 闲鱼 | 浏览器扩展 | 个人转租房源           |

## 项目结构

```
├── 浏览器扩展/
│   ├── goofish-collector/    # 闲鱼房源采集扩展
│   ├── wellcee-collector/    # Wellcee 房源采集扩展
│   └── ziroom-collector/     # 自如房源采集扩展
├── 距离计算.py                # 骑行距离 + 地铁时间计算
├── 闲鱼llm数据提取.py         # LLM 结构化提取闲鱼标题
├── .env.example              # 环境变量模板
└── requirements.txt
```

## 快速开始

### 1. 安装依赖

```bash
pip install -r requirements.txt
```

### 2. 配置环境变量

```bash
cp .env.example .env
# 编辑 .env，填写你的 API Key 和公司坐标
```

需要配置：
- `AMAP_KEY` — [高德地图 API Key](https://lbs.amap.com/)（用于地理编码和路径规划）
- `COMPANY_A_COORD` / `COMPANY_B_COORD` — 两个通勤目的地的经纬度（从[高德坐标拾取器](https://lbs.amap.com/tools/picker)获取）
- `DASHSCOPE_API_KEY` — 阿里云 DashScope API Key（用于闲鱼标题提取，可选）

### 3. 采集房源数据

在 Chrome 中加载浏览器扩展：

1. 打开 `chrome://extensions/`，开启「开发者模式」
2. 点击「加载已解压的扩展程序」，选择 `浏览器扩展/` 下的对应目录
3. 访问对应平台的搜索页面，扩展会自动采集或提供手动采集按钮
4. 通过扩展弹窗导出 JSON 数据

### 4. 闲鱼数据提取（可选）

闲鱼标题是非结构化文本，需要用 LLM 提取小区名、户型等字段：

```bash
python 闲鱼llm数据提取.py 闲鱼房源_xxx.json
# 支持多种 LLM 后端
python 闲鱼llm数据提取.py 闲鱼房源_xxx.json --backend ollama --batch-size 5
```

### 5. 计算通勤距离

编辑 `距离计算.py` 中的 `INPUT_FILES` 列表，指定要计算的数据文件，然后运行：

```bash
python 距离计算.py
```

输出 CSV 包含：
- 各平台房源的统一字段（价格、面积、户型等）
- 到两个目的地的**骑行距离**（km）
- 到两个目的地的**地铁/公交通勤时间**（分钟）
- 房源坐标（经纬度）

## 浏览器扩展说明

### 闲鱼采集器 (goofish-collector)
- 在闲鱼搜索页面自动采集列表信息
- 提取 item_id、标题、价格、区域等

### Wellcee 采集器 (wellcee-collector)
- 支持 Vue SPA 翻页检测（MutationObserver）
- 提取房源代码、价格、地址、房东信息等

### 自如采集器 (ziroom-collector)
- 解决自如 CSS 雪碧图价格渲染问题
- 需要手动校准 `PRICE_MAP`（雪碧图更新时）

所有扩展共享相同的架构：IndexedDB 存储 + 浮动面板 UI + JSON/CSV 导出。

## LLM 后端

闲鱼数据提取支持三种 LLM 后端：

| 后端 | 说明 |
|------|------|
| `dashscope` | 阿里云 DashScope (Qwen)，默认 |
| `openai` | OpenAI 兼容 API (DeepSeek 等) |
| `ollama` | 本地 Ollama 模型 |

## License

MIT
