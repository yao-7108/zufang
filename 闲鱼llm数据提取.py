#!/usr/bin/env python3
"""
goofish_extractor.py - 闲鱼房源标题结构化提取

从闲鱼采集的 JSON 中，用 LLM 提取小区名、面积、户型、朝向、楼层等字段，
输出可直接喂给 calc_distance_v3.py 的 JSON 文件。

支持三种 LLM 后端：
  1. dashscope  - 阿里云 DashScope (Qwen)
  2. openai     - OpenAI 兼容 API (DeepSeek 等)
  3. ollama     - 本地 Ollama

用法：
  python goofish_extractor.py 闲鱼房源_xxx.json
  python goofish_extractor.py 闲鱼房源_xxx.json --backend ollama --batch-size 5
  python goofish_extractor.py 闲鱼房源_xxx.json --backend openai --api-key sk-xxx --base-url https://api.deepseek.com/v1
"""

import json
import argparse
import sys
import time
import re
import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

# ============================================================
# 配置区 - 从 .env 读取，也可通过命令行参数覆盖
# ============================================================
DEFAULT_BACKEND = "dashscope"          # dashscope / openai / ollama
DEFAULT_BATCH_SIZE = 5              # 每批处理条数

# DashScope 配置
DASHSCOPE_API_KEY = os.getenv("DASHSCOPE_API_KEY", "")
DASHSCOPE_MODEL = "qwen3-max"

# OpenAI 兼容 API 配置 (DeepSeek 等)
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
OPENAI_BASE_URL = os.getenv("OPENAI_BASE_URL", "")
OPENAI_MODEL = "qwen-14b"

# Ollama 配置
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = "qwen-14b"

# 请求间隔（秒），避免限流
REQUEST_INTERVAL = 0.5
# ============================================================


SYSTEM_PROMPT = """你是租房信息提取助手。从闲鱼标题中提取结构化字段，只返回JSON。

## 字段说明
- 小区：小区名称，如"顺康苑""润江花苑"。地铁站名(洞泾/泗泾/佘山)和区域名(松江/九亭)不是小区。没有则填""。
- 面积：数字，如"55"。没有则填""。
- 户型：如"一室一厅""单间""次卧""主卧"。没有则填""。
- 朝向：如"朝南""南北通透"。没有则填""。
- 楼层：如"6楼""中楼层"。没有则填""。

## 示例

标题：合租 | 9号线洞泾，民用电单间，押一付一，顺康苑 随时看
提取：{"小区": "顺康苑", "面积": "", "户型": "单间", "朝向": "", "楼层": ""}

标题：润江花苑 泗泾地铁站 精装一室 民水民电 拎包入住 55平 朝南
提取：{"小区": "润江花苑", "面积": "55", "户型": "一室", "朝向": "朝南", "楼层": ""}

标题：松江9号线地铁房洞泾泗泾佘山次卧900可短租
提取：{"小区": "", "面积": "", "户型": "次卧", "朝向": "", "楼层": ""}

标题：因个人原因转租，房子位于佘山地铁附近，朝南采光好 6楼
提取：{"小区": "", "面积": "", "户型": "", "朝向": "朝南", "楼层": "6楼"}

标题：新凯家园一期 两室一厅 90平 中楼层 南北通透
提取：{"小区": "新凯家园一期", "面积": "90", "户型": "两室一厅", "朝向": "南北通透", "楼层": "中楼层"}

## 严格要求
- 未提及的字段必须填""，不要编造
- 只返回JSON，不要任何额外文字"""


def build_user_prompt(titles_with_ids):
    """构建用户 prompt，支持批量"""
    if len(titles_with_ids) == 1:
        item_id, title = titles_with_ids[0]
        return f"""提取以下标题的租房信息，返回JSON对象（含id字段）：

标题：{title}
返回格式：{{"id": "{item_id}", "小区": "", "面积": "", "户型": "", "朝向": "", "楼层": ""}}"""
    else:
        lines = []
        for item_id, title in titles_with_ids:
            lines.append(f"[{item_id}] {title}")

        return f"""提取以下{len(titles_with_ids)}条标题的租房信息，返回JSON数组。每条一个对象，必须包含id字段。

标题列表：
{chr(10).join(lines)}

返回格式示例：
[{{"id": "xxx", "小区": "润江花苑", "面积": "55", "户型": "一室", "朝向": "朝南", "楼层": ""}}]"""


# ============================================================
# LLM 后端调用
# ============================================================

def call_dashscope(system_prompt, user_prompt, api_key, model):
    """DashScope (Qwen) API"""
    import urllib.request
    url = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt}
        ],
        "temperature": 0.1,
        "response_format": {"type": "json_object"}
    }
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Authorization", f"Bearer {api_key}")

    with urllib.request.urlopen(req, timeout=60) as resp:
        result = json.loads(resp.read().decode("utf-8"))
    return result["choices"][0]["message"]["content"]


def call_openai_compatible(system_prompt, user_prompt, api_key, base_url, model):
    """OpenAI 兼容 API (DeepSeek 等)"""
    import urllib.request
    url = f"{base_url.rstrip('/')}/chat/completions"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt}
        ],
        "temperature": 0.1,
    }
    # 部分 API 支持 response_format
    payload["response_format"] = {"type": "json_object"}

    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Authorization", f"Bearer {api_key}")

    with urllib.request.urlopen(req, timeout=60) as resp:
        result = json.loads(resp.read().decode("utf-8"))
    return result["choices"][0]["message"]["content"]


def call_ollama(system_prompt, user_prompt, ollama_url, model):
    """Ollama 本地模型"""
    import urllib.request
    url = f"{ollama_url.rstrip('/')}/api/chat"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt}
        ],
        "stream": False,
        "think": False,  # 关闭 qwen3 thinking 模式
        "options": {"temperature": 0.1}
    }
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    req.add_header("Content-Type", "application/json")

    with urllib.request.urlopen(req, timeout=120) as resp:
        result = json.loads(resp.read().decode("utf-8"))
    return result["message"]["content"]


def call_llm(system_prompt, user_prompt, args):
    """统一调用入口"""
    backend = args.backend
    if backend == "dashscope":
        return call_dashscope(system_prompt, user_prompt,
                              args.api_key or DASHSCOPE_API_KEY,
                              args.model or DASHSCOPE_MODEL)
    elif backend == "openai":
        return call_openai_compatible(system_prompt, user_prompt,
                                      args.api_key or OPENAI_API_KEY,
                                      args.base_url or OPENAI_BASE_URL,
                                      args.model or OPENAI_MODEL)
    elif backend == "ollama":
        return call_ollama(system_prompt, user_prompt,
                           args.ollama_url or OLLAMA_URL,
                           args.model or OLLAMA_MODEL)
    else:
        raise ValueError(f"不支持的后端: {backend}")


# ============================================================
# 解析 LLM 返回
# ============================================================

def parse_llm_response(raw_text, expected_count):
    """解析 LLM 返回的 JSON，兼容各种格式"""
    text = raw_text.strip()

    # 去掉 qwen3 thinking 标签（兜底，即使 think:false 没生效）
    text = re.sub(r'<think>.*?</think>', '', text, flags=re.DOTALL)
    text = text.strip()

    # 去掉 markdown 代码块标记
    text = re.sub(r'^```(?:json)?\s*', '', text)
    text = re.sub(r'\s*```$', '', text)
    text = text.strip()

    # 尝试解析
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        # 尝试提取 JSON 部分
        match = re.search(r'[\[\{].*[\]\}]', text, re.DOTALL)
        if match:
            try:
                data = json.loads(match.group())
            except json.JSONDecodeError:
                print(f"    ⚠ JSON 解析失败，原始返回:\n{raw_text[:300]}")
                return []
        else:
            print(f"    ⚠ 未找到 JSON，原始返回:\n{raw_text[:300]}")
            return []

    # 统一为数组
    if isinstance(data, dict):
        # 可能是 {"items": [...]} 或单个对象
        if "items" in data and isinstance(data["items"], list):
            data = data["items"]
        else:
            data = [data]

    if not isinstance(data, list):
        print(f"    ⚠ 返回格式不是数组: {type(data)}")
        return []

    return data


# ============================================================
# 主逻辑
# ============================================================

def process_file(input_path, args):
    with open(input_path, "r", encoding="utf-8") as f:
        items = json.load(f)

    print(f"读取 {len(items)} 条闲鱼房源")
    print(f"后端: {args.backend}, 批量大小: {args.batch_size}")

    # 构建输入列表
    work_items = []
    for item in items:
        item_id = item.get("item_id", "")
        title = item.get("title", "")
        if item_id and title:
            work_items.append((item_id, title, item))

    print(f"有效条目: {len(work_items)}")

    # 按 batch_size 分批
    results = []
    total_batches = (len(work_items) + args.batch_size - 1) // args.batch_size

    for batch_idx in range(total_batches):
        start = batch_idx * args.batch_size
        end = min(start + args.batch_size, len(work_items))
        batch = work_items[start:end]

        print(f"\n[{batch_idx+1}/{total_batches}] 处理第 {start+1}-{end} 条...")

        titles_with_ids = [(item_id, title) for item_id, title, _ in batch]
        user_prompt = build_user_prompt(titles_with_ids)

        try:
            raw_response = call_llm(SYSTEM_PROMPT, user_prompt, args)
            parsed = parse_llm_response(raw_response, len(batch))

            # 建立 id -> 提取结果的映射
            extracted_map = {}
            for item in parsed:
                eid = str(item.get("id", ""))
                if eid:
                    extracted_map[eid] = item

            # 合并原始数据和提取结果
            for item_id, title, original in batch:
                ext = extracted_map.get(item_id, {})

                community = ext.get("小区", "").strip()
                area_district = original.get("area", "")  # "松江区"

                # 拼地址：区域 + 小区名
                if community and area_district:
                    address = f"{area_district}-{community}"
                elif community:
                    address = community
                else:
                    address = area_district

                result = {
                    "house_code": item_id,
                    "title": title,
                    "小区": community,
                    "地址": address,
                    "price": original.get("price", ""),
                    "面积": ext.get("面积", ""),
                    "户型": ext.get("户型", ""),
                    "朝向": ext.get("朝向", ""),
                    "楼层": ext.get("楼层", ""),
                    "area": area_district,
                    "detail_link": original.get("detail_link", ""),
                    "platform": original.get("platform", "goofish"),
                    "tags": original.get("seller_credit", ""),
                }
                results.append(result)

                status = "✓" if community else "·"
                print(f"  {status} {item_id}: 小区={community or '(空)'}, "
                      f"户型={ext.get('户型', '') or '(空)'}, "
                      f"价格={original.get('price', '')}")

        except Exception as e:
            print(f"  ✗ 批次处理失败: {e}")
            # 失败的批次也要输出，只是没有提取字段
            for item_id, title, original in batch:
                results.append({
                    "house_code": item_id,
                    "title": title,
                    "小区": "",
                    "地址": original.get("area", ""),
                    "price": original.get("price", ""),
                    "面积": "",
                    "户型": "",
                    "朝向": "",
                    "楼层": "",
                    "area": original.get("area", ""),
                    "detail_link": original.get("detail_link", ""),
                    "platform": original.get("platform", "goofish"),
                    "tags": "",
                })

        if batch_idx < total_batches - 1:
            time.sleep(REQUEST_INTERVAL)

    return results


def main():
    global REQUEST_INTERVAL
    parser = argparse.ArgumentParser(description="闲鱼房源标题结构化提取")
    parser.add_argument("input", help="输入的闲鱼 JSON 文件")
    parser.add_argument("-o", "--output", help="输出文件名 (默认: 闲鱼房源_提取结果.json)")
    parser.add_argument("-b", "--backend", default=DEFAULT_BACKEND,
                        choices=["dashscope", "openai", "ollama"],
                        help=f"LLM 后端 (默认: {DEFAULT_BACKEND})")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE,
                        help=f"每批处理条数 (默认: {DEFAULT_BATCH_SIZE})")
    parser.add_argument("--api-key", help="API Key (覆盖配置区)")
    parser.add_argument("--base-url", help="OpenAI 兼容 API 的 base URL")
    parser.add_argument("--model", help="模型名称 (覆盖配置区)")
    parser.add_argument("--ollama-url", help="Ollama 地址 (覆盖配置区)")
    parser.add_argument("--interval", type=float, default=REQUEST_INTERVAL,
                        help=f"请求间隔秒数 (默认: {REQUEST_INTERVAL})")

    args = parser.parse_args()

    REQUEST_INTERVAL = args.interval

    input_path = Path(args.input)
    if not input_path.exists():
        print(f"文件不存在: {input_path}")
        sys.exit(1)

    output_path = args.output or f"闲鱼房源_提取结果.json"

    results = process_file(input_path, args)

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)

    # 统计
    has_community = sum(1 for r in results if r["小区"])
    print(f"\n{'='*50}")
    print(f"完成！共 {len(results)} 条")
    print(f"  成功提取小区: {has_community} 条 ({has_community*100//max(len(results),1)}%)")
    print(f"  未提取到小区: {len(results) - has_community} 条")
    print(f"输出: {output_path}")


if __name__ == "__main__":
    main()