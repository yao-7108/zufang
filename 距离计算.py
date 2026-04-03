"""
房源骑行距离计算脚本 v4 — 统一适配 贝壳 / Wellcee / 自如 / 青浦公租房 / 闲鱼

自动识别数据来源（通过字段特征），提取地址后调高德骑行规划API计算距离。
同一小区只编码一次，节省API调用。

使用前请在 .env 文件中填写:
1. AMAP_KEY
2. 两个公司的经纬度坐标
3. 在下方 INPUT_FILES 列表中指定输入文件
"""

import json
import csv
import re
import time
import os
import requests
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

AMAP_KEY = os.getenv("AMAP_KEY", "")

# 公司坐标：从高德坐标拾取器获取 https://lbs.amap.com/tools/picker
# 格式: (经度, 纬度)  在 .env 中配置
COMPANY_A_NAME = os.getenv("COMPANY_A_NAME", "公司A")
_a = os.getenv("COMPANY_A_COORD", "0.0,0.0").split(",")
COMPANY_A_COORD = (float(_a[0]), float(_a[1]))

COMPANY_B_NAME = os.getenv("COMPANY_B_NAME", "公司B")
_b = os.getenv("COMPANY_B_COORD", "0.0,0.0").split(",")
COMPANY_B_COORD = (float(_b[0]), float(_b[1]))

# 输入文件列表 — 支持混合多个平台的文件
INPUT_FILES = [
    # "lianjia_data/贝壳房源_2026-3-19.json",
    # "lianjia_data/Wellcee房源_2026-3-19.json",
    # "lianjia_data/自如房源_2026-3-19.json",
    "lianjia_data/青浦公租房_2026-3-19.json",
    "lianjia_data/闲鱼房源_提取结果.json",
]

OUTPUT_FILE = "房源信息/房源距离计算结果_all.csv"
CITY = "上海"
# ================================


# ============ 平台识别 & 地址提取 ============

def detect_platform(item):
    """根据字段特征自动识别数据来源"""
    # --- 优先检查显式 platform 字段 ---
    plat = item.get('platform', '')
    if plat == 'wellcee':
        return 'wellcee'
    if plat == 'ziroom':
        return 'ziroom'
    if plat == 'qpgzf':
        return 'qpgzf'
    if plat == 'goofish':
        return 'goofish'

    # --- 贝壳特征: description 含 "区-板块-小区 / 面积" ---
    if 'description' in item and '/' in item.get('description', ''):
        desc = item['description']
        first_part = desc.split('/')[0].strip()
        if '-' in first_part or re.sub(r'^精选\s*/\s*', '', desc).split('/')[0].strip().count('-') >= 1:
            return 'beike'

    # --- Wellcee 特征: 有 address + landlord ---
    if 'address' in item and 'landlord' in item:
        return 'wellcee'

    # --- 自如特征: 有 location + bedroom ---
    if 'location' in item and 'bedroom' in item:
        return 'ziroom'

    # --- 青浦公租房特征: 有 name + room_types ---
    if 'name' in item and 'room_types' in item:
        return 'qpgzf'

    # --- 闲鱼特征: 有 item_id + want_count ---
    if 'item_id' in item and 'want_count' in item:
        return 'goofish'

    # --- 兜底: 看 detail_link ---
    link = item.get('detail_link', '')
    if 'ke.com' in link or 'lianjia' in link:
        return 'beike'
    if 'wellcee' in link:
        return 'wellcee'
    if 'ziroom' in link:
        return 'ziroom'
    if 'goofish' in link:
        return 'goofish'

    return 'unknown'


def extract_address_beike(item):
    """贝壳: description → "松江-泗泾-同润菲诗艾伦" """
    desc = item.get('description', '')
    title = item.get('title', '')
    if desc:
        cleaned = re.sub(r'^精选\s*/\s*', '', desc.strip())
        first_part = cleaned.split('/')[0].strip()
        if '-' in first_part:
            return first_part
    if title:
        m = re.match(r'(?:整租|合租|独栋)[·・](.+?)(?:\s+\d)', title)
        if m:
            return m.group(1).strip()
    return ''


def extract_address_wellcee(item):
    """Wellcee: address → "松江 山水四季城" """
    return item.get('address', '').strip()


def extract_address_ziroom(item):
    """自如: title → "御上海青橙1居" → 提取小区名"""
    title = item.get('title', '')
    m = re.match(r'(.+?)(\d居\+?)', title)
    if m:
        return m.group(1).strip()
    return title.strip()


def extract_address_qpgzf(item):
    """青浦公租房: name=小区名, address=门牌号 → 用小区名定位更准"""
    return item.get('name', '').strip()


def extract_address_goofish(item):
    """
    闲鱼: title 是长文描述，尝试从中提取小区名或地址关键词
    策略:
      1. 正则匹配常见的 "XX路XX弄" / "XX路XX号" 门牌格式
      2. 正则匹配 "XX小区" / "XX花园" / "XX公寓" 等小区名
      3. 兜底用 area（区名）
    """
    title = item.get('title', '')

    # 尝试匹配门牌地址: XX路XX弄 / XX路XX号
    m = re.search(r'[\u4e00-\u9fa5]{2,}(?:路|街|道|大道|中路|南路|北路|东路|西路)\s*\d+\s*弄', title)
    if m:
        return m.group(0).strip()

    # 尝试匹配小区名: XX苑/花园/公寓/新城/名都/城/邨/府/庭 等
    m = re.search(
        r'[\u4e00-\u9fa5]{2,}(?:苑|花园|公寓|新城|名都|家园|小区|广场|城|邨|府邸|府|庭|湾|居|里|坊|阁|轩|园|墅|宅|邸|华庭|嘉园|雅苑|锦苑|馨苑)',
        title
    )
    if m:
        return m.group(0).strip()

    # 兜底: 返回区名
    return item.get('area', '').strip()


def extract_address(item, platform):
    """统一入口"""
    if platform == 'beike':
        return extract_address_beike(item)
    elif platform == 'wellcee':
        return extract_address_wellcee(item)
    elif platform == 'ziroom':
        return extract_address_ziroom(item)
    elif platform == 'qpgzf':
        return extract_address_qpgzf(item)
    elif platform == 'goofish':
        return extract_address_goofish(item)
    return item.get('title', '')


# ============ 地理编码地址构建 ============

def build_geocode_address(raw_addr, platform):
    """根据平台构建适合高德地理编码的地址字符串"""
    if platform == 'beike':
        # "松江-泗泾-同润菲诗艾伦" → "上海松江同润菲诗艾伦"
        parts = raw_addr.split('-')
        if len(parts) >= 3:
            return f"上海{parts[0]}{parts[-1]}"
        elif len(parts) == 2:
            return f"上海{parts[0]}{parts[1]}"
        return f"上海{raw_addr}"

    elif platform == 'wellcee':
        # "松江 山水四季城" → "上海松江山水四季城"
        return f"上海{raw_addr.replace(' ', '')}"

    elif platform == 'ziroom':
        return f"上海{raw_addr}"

    elif platform == 'qpgzf':
        # 青浦公租房的小区都在青浦区
        return f"上海青浦{raw_addr}"

    elif platform == 'goofish':
        # 闲鱼有 area 字段（如"松江区"），但 raw_addr 可能已经是门牌/小区名
        # 如果 raw_addr 本身就是区名（兜底情况），直接返回
        if raw_addr.endswith('区'):
            return f"上海{raw_addr}"
        return f"上海{raw_addr}"

    return f"上海{raw_addr}"


# ============ 统一字段提取 ============

def extract_common_fields(item, platform):
    """提取各平台的通用字段，统一输出格式"""
    raw_addr = extract_address(item, platform)

    if platform == 'beike':
        desc = re.sub(r'^精选\s*/\s*', '', item.get('description', ''))
        parts = [p.strip() for p in desc.split('/')]
        community = raw_addr.split('-')[-1] if '-' in raw_addr else raw_addr
        return {
            'house_code': item.get('house_code', ''),
            'platform': '贝壳',
            'title': item.get('title', ''),
            'community': community,
            'raw_address': raw_addr,
            'price': item.get('price', ''),
            'area': parts[1] if len(parts) > 1 else '',
            'layout': parts[3] if len(parts) > 3 else '',
            'orientation': parts[2] if len(parts) > 2 else '',
            'floor': parts[4] if len(parts) > 4 else '',
            'tags': item.get('tags', ''),
            'detail_link': item.get('detail_link', ''),
        }

    elif platform == 'wellcee':
        return {
            'house_code': item.get('house_code', ''),
            'platform': 'Wellcee',
            'title': item.get('title', ''),
            'community': raw_addr.split(' ')[-1] if ' ' in raw_addr else raw_addr,
            'raw_address': raw_addr,
            'price': item.get('price', ''),
            'area': '',
            'layout': '',
            'orientation': '',
            'floor': '',
            'tags': item.get('tags', ''),
            'detail_link': item.get('detail_link', ''),
        }

    elif platform == 'ziroom':
        return {
            'house_code': item.get('house_code', ''),
            'platform': '自如',
            'title': item.get('title', ''),
            'community': raw_addr,
            'raw_address': raw_addr,
            'price': item.get('price', ''),
            'area': item.get('area', ''),
            'layout': item.get('bedroom', ''),
            'orientation': item.get('orientation', ''),
            'floor': item.get('floor', ''),
            'tags': item.get('tags', ''),
            'detail_link': item.get('detail_link', ''),
        }

    elif platform == 'qpgzf':
        return {
            'house_code': '',
            'platform': '青浦公租房',
            'title': item.get('name', ''),
            'community': item.get('name', ''),
            'raw_address': f"{item.get('name', '')} {item.get('address', '')}",
            'price': '',  # 公租房数据无具体价格
            'area': '',
            'layout': item.get('room_types', ''),
            'orientation': '',
            'floor': '',
            'tags': item.get('type', ''),  # "人才公寓" / "公租房及人才公寓"
            'detail_link': '',
        }

    elif platform == 'goofish':
        return {
            'house_code': item.get('item_id', ''),
            'platform': '闲鱼',
            'title': item.get('title', '')[:80],  # 闲鱼标题很长，截断
            'community': raw_addr,
            'raw_address': raw_addr,
            'price': item.get('price', ''),
            'area': item.get('area', ''),
            'layout': '',
            'orientation': '',
            'floor': '',
            'tags': '; '.join(filter(None, [
                item.get('discount_info', ''),
                item.get('seller_credit', ''),
                item.get('want_count', ''),
            ])),
            'detail_link': item.get('detail_link', ''),
        }

    return {
        'house_code': item.get('house_code', ''),
        'platform': '未知',
        'title': item.get('title', ''),
        'community': raw_addr,
        'raw_address': raw_addr,
        'price': item.get('price', ''),
        'area': '', 'layout': '', 'orientation': '', 'floor': '',
        'tags': '',
        'detail_link': item.get('detail_link', ''),
    }


# ============ 高德 API ============

def geocode(address, city=CITY):
    url = "https://restapi.amap.com/v3/geocode/geo"
    params = {"key": AMAP_KEY, "address": address, "city": city}
    try:
        resp = requests.get(url, params=params, timeout=10)
        data = resp.json()
        if data.get("status") == "1" and data.get("geocodes"):
            lng, lat = data["geocodes"][0]["location"].split(",")
            return (float(lng), float(lat))
    except Exception as e:
        print(f"  [地理编码失败] {address}: {e}")
    return None


def bicycling_distance(origin, destination):
    url = "https://restapi.amap.com/v4/direction/bicycling"
    params = {
        "key": AMAP_KEY,
        "origin": f"{origin[0]},{origin[1]}",
        "destination": f"{destination[0]},{destination[1]}",
    }
    try:
        resp = requests.get(url, params=params, timeout=10)
        data = resp.json()
        if data.get("errcode") == 0 and data.get("data", {}).get("paths"):
            return int(data["data"]["paths"][0]["distance"])
    except Exception as e:
        print(f"  [骑行规划失败] {origin} -> {destination}: {e}")
    return None


def transit_time(origin, destination, city=CITY):
    """调用高德公交路径规划API，返回最优方案的地铁/公交时间（分钟）"""
    url = "https://restapi.amap.com/v3/direction/transit/integrated"
    params = {
        "key": AMAP_KEY,
        "origin": f"{origin[0]},{origin[1]}",
        "destination": f"{destination[0]},{destination[1]}",
        "city": city,
        "strategy": 0,  # 最快捷模式
    }
    try:
        resp = requests.get(url, params=params, timeout=10)
        data = resp.json()
        if data.get("status") == "1" and data.get("route", {}).get("transits"):
            duration_sec = int(data["route"]["transits"][0]["duration"])
            return round(duration_sec / 60)
    except Exception as e:
        print(f"  [公交规划失败] {origin} -> {destination}: {e}")
    return None


# ============ 主流程 ============

def load_all_data(file_list):
    """加载所有文件，返回 (item, platform) 列表"""
    all_items = []
    for filepath in file_list:
        if not Path(filepath).exists():
            print(f"[跳过] 文件不存在: {filepath}")
            continue
        print(f"加载: {filepath}")
        with open(filepath, "r", encoding="utf-8") as f:
            content = f.read().strip()
            if content.startswith("["):
                items = json.loads(content)
            else:
                items = [json.loads(line) for line in content.splitlines() if line.strip()]

        # 识别平台
        if items:
            platform = detect_platform(items[0])
            print(f"  → 识别为 {platform}，{len(items)} 条")
            for item in items:
                all_items.append((item, platform))

    return all_items


def main():
    # 1. 校验公司坐标
    comp_a = COMPANY_A_COORD
    comp_b = COMPANY_B_COORD
    if comp_a == (0.0, 0.0) or comp_b == (0.0, 0.0):
        print("[错误] 请先在配置区填写公司坐标（从高德坐标拾取器获取）")
        return
    print(f"{COMPANY_A_NAME}: {comp_a}")
    print(f"{COMPANY_B_NAME}: {comp_b}\n")

    # 2. 加载所有数据
    all_items = load_all_data(INPUT_FILES)
    print(f"\n总计 {len(all_items)} 条房源\n")

    if not all_items:
        print("[错误] 没有加载到任何数据")
        return

    # 3. 按地理编码地址去重
    addr_groups = {}
    for i, (item, platform) in enumerate(all_items):
        raw_addr = extract_address(item, platform)
        geo_addr = build_geocode_address(raw_addr, platform)
        key = geo_addr
        if key not in addr_groups:
            addr_groups[key] = {
                'raw_addr': raw_addr,
                'platform': platform,
                'geo_addr': geo_addr,
                'indices': [],
            }
        addr_groups[key]['indices'].append(i)

    print(f"去重后 {len(addr_groups)} 个地址，开始编码...\n")

    # 4. 逐地址编码 + 骑行距离
    cache = {}

    for idx, (key, group) in enumerate(addr_groups.items()):
        geo_addr = group['geo_addr']
        print(f"[{idx+1}/{len(addr_groups)}] {group['raw_addr']} ({group['platform']}) → {geo_addr}")

        coord = geocode(geo_addr)
        if not coord:
            print(f"  编码失败，跳过")
            cache[key] = (None, None, None, None, None)
            time.sleep(0.2)
            continue

        dist_a = bicycling_distance(coord, comp_a)
        dist_b = bicycling_distance(coord, comp_b)
        transit_a = transit_time(coord, comp_a)
        transit_b = transit_time(coord, comp_b)

        da_km = round(dist_a / 1000, 2) if dist_a else None
        db_km = round(dist_b / 1000, 2) if dist_b else None

        print(f"  坐标: {coord}  →  {COMPANY_A_NAME}: {da_km}km/{transit_a}min  {COMPANY_B_NAME}: {db_km}km/{transit_b}min")
        cache[key] = (coord, da_km, db_km, transit_a, transit_b)
        time.sleep(0.3)

    # 5. 输出CSV
    col_a = f"到{COMPANY_A_NAME}骑行距离(km)"
    col_b = f"到{COMPANY_B_NAME}骑行距离(km)"
    col_ta = f"到{COMPANY_A_NAME}地铁时间(min)"
    col_tb = f"到{COMPANY_B_NAME}地铁时间(min)"

    fieldnames = [
        "house_code", "平台", "title", "小区", "地址",
        "price", "面积", "户型", "朝向", "楼层",
        col_a, col_ta, col_b, col_tb,
        "经度", "纬度", "tags", "detail_link"
    ]

    print(f"\n写入: {OUTPUT_FILE}")

    with open(OUTPUT_FILE, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()

        for i, (item, platform) in enumerate(all_items):
            fields = extract_common_fields(item, platform)
            raw_addr = extract_address(item, platform)
            geo_addr = build_geocode_address(raw_addr, platform)
            coord, da, db, ta, tb = cache.get(geo_addr, (None, None, None, None, None))

            writer.writerow({
                "house_code": fields['house_code'],
                "平台": fields['platform'],
                "title": fields['title'],
                "小区": fields['community'],
                "地址": fields['raw_address'],
                "price": fields['price'],
                "面积": fields['area'],
                "户型": fields['layout'],
                "朝向": fields['orientation'],
                "楼层": fields['floor'],
                col_a: da if da else "失败",
                col_ta: ta if ta else "失败",
                col_b: db if db else "失败",
                col_tb: tb if tb else "失败",
                "经度": coord[0] if coord else "",
                "纬度": coord[1] if coord else "",
                "tags": fields['tags'],
                "detail_link": fields['detail_link'],
            })

    total = len(all_items)
    addrs = len(addr_groups)
    print(f"完成！{total} 条房源，{addrs} 个地址")


if __name__ == "__main__":
    main()