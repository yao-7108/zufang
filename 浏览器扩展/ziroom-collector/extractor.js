/**
 * extractor.js - 自如租房页面数据提取
 *
 * 关键难点: 价格用 CSS 雪碧图渲染，不是文本
 * .price .num 的 background-position 对应不同数字
 *
 * 映射表基于实际页面校准（2026-03-19）:
 *   -0px     → 5  (待校准，可能是7)
 *   -21.4px  → 4  ✓
 *   -42.8px  → 6  ✓
 *   -64.2px  → 7  (待校准，可能是5)
 *   -85.6px  → 1  ✓
 *   -107px   → 3  ✓
 *   -128.4px → 9  ✓
 *   -149.8px → 2  ✓
 *   -171.2px → 8  ✓
 *   -192.6px → 0  ✓
 *
 * 注意: 自如可能定期更换雪碧图和映射关系！
 * 如果价格不对，需要重新校准映射表。
 */

const Extractor = {

  // ===== 价格映射表 =====
  // key: background-position 的 X 值 (四舍五入到1位小数)
  // value: 对应的数字
  // 如果价格不对，修改这里即可
  PRICE_MAP: {
    '0':      7,
    '-21.4':  4,
    '-42.8':  6,
    '-64.2':  5,
    '-85.6':  1,
    '-107':   3,
    '-128.4': 9,
    '-149.8': 2,
    '-171.2': 8,
    '-192.6': 0,
  },

  /**
   * 从 .price 元素中解析价格数字
   */
  parsePrice(priceEl) {
    if (!priceEl) return { text: '', num: 0 };

    const nums = priceEl.querySelectorAll('.num');
    let digits = [];

    nums.forEach(numEl => {
      const bg = numEl.style.backgroundPosition || '';
      // 格式: "-149.8px" 或 "-149.8px 0px"
      const match = bg.match(/([-\d.]+)px/);
      if (match) {
        const posX = parseFloat(match[1]);
        // 四舍五入到1位小数再查表
        const key = String(Math.round(posX * 10) / 10);
        const digit = this.PRICE_MAP[key];
        if (digit !== undefined) {
          digits.push(digit);
        } else {
          digits.push('?');
          console.warn(`[自如收集器] 未知价格位置: ${key}px，需更新映射表`);
        }
      }
    });

    const text = digits.join('');
    const num = parseInt(text) || 0;
    return { text, num };
  },

  /**
   * 提取列表页所有房源
   */
  extractList() {
    const items = [];
    // 只选有 data-inv-no 的 .item（排除广告卡片）
    const cards = document.querySelectorAll('.Z_list-box .item[data-inv-no]');

    if (cards.length === 0) {
      console.log('[自如收集器] 未找到 .item[data-inv-no] 卡片');
      return items;
    }

    cards.forEach((card) => {
      try {
        const house_code = card.getAttribute('data-inv-no');
        if (!house_code) return;

        const bedroom = card.getAttribute('data-bedroom') || '';

        // 标题 & 链接
        const titleEl = card.querySelector('.info-box .title a');
        const title = titleEl?.textContent?.trim() || '';
        const href = titleEl?.getAttribute('href') || '';
        const detail_link = href.startsWith('http') ? href :
          href.startsWith('//') ? 'https:' + href :
          'https://sh.ziroom.com' + href;

        // 描述: "54.78㎡ | 5/25层 | 朝西"
        const descEl = card.querySelector('.desc > div:first-child');
        const description = descEl?.textContent?.trim() || '';

        // 解析面积、楼层、朝向
        const descParts = description.split('|').map(s => s.trim());
        const area = descParts[0] || '';
        const floor = descParts[1] || '';
        const orientation = descParts[2] || '';

        // 地铁: "距9号线松江大学城站步行约692米"
        const locationEl = card.querySelector('.location');
        const location_text = locationEl?.textContent?.trim() || '';

        // 价格 (CSS雪碧图解析)
        const priceEl = card.querySelector('.price');
        const { text: price, num: price_num } = this.parsePrice(priceEl);

        // 标签
        const tagEls = card.querySelectorAll('.tag span');
        const tags = Array.from(tagEls)
          .map(t => {
            // 排除活动链接标签（"3日签约限时立减"之类）
            const linkEl = t.querySelector('a');
            if (linkEl) return '';
            return t.textContent.trim();
          })
          .filter(Boolean)
          .join('|');

        // 活动标签单独提取
        const promoEls = card.querySelectorAll('.tag span a');
        const promo = Array.from(promoEls)
          .map(a => a.textContent.trim().replace(/\s*>\s*$/, ''))
          .filter(Boolean)
          .join('|');

        // 房源状态 (title 的 class: sign=可签, turn=转租, book=可预订)
        const titleClass = card.querySelector('.info-box .title')?.className || '';
        let status = '可签';
        if (titleClass.includes('turn')) status = '转租';
        else if (titleClass.includes('book')) status = '可预订';

        // 图片
        const imgEl = card.querySelector('.pic-box img');
        const image = imgEl?.getAttribute('data-original') || imgEl?.src || '';

        items.push({
          house_code,
          title,
          detail_link,
          price,
          price_num,
          area,
          floor,
          orientation,
          bedroom: bedroom + '居',
          location: location_text,
          tags,
          promo,
          status,
          image,
          platform: 'ziroom',
          source_url: window.location.href,
        });

      } catch (e) {
        console.warn('[自如收集器] 提取卡片失败:', e);
      }
    });

    return items;
  },

  /**
   * 获取当前页码
   */
  getCurrentPage() {
    const active = document.querySelector('.Z_pages a.active');
    return active ? parseInt(active.textContent) : 1;
  },

  /**
   * 获取总页数
   */
  getTotalPages() {
    const pageInfo = document.querySelector('.Z_pages span');
    const match = pageInfo?.textContent?.match(/共(\d+)页/);
    return match ? parseInt(match[1]) : 1;
  }
};

window.__extractor = Extractor;
