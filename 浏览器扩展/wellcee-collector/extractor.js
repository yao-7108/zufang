/**
 * extractor.js - Wellcee 租房页面数据提取
 *
 * 列表页结构 (基于实际HTML):
 *   .house-item
 *     a.left  → 房东头像、名字、语言
 *     a.right → 图片、价格、标签、地址
 *       .price       → "2600 RMB/月"
 *       .tag          → 标签 (多个span)
 *       .address-txt  → "松江 山水四季城"
 *       .last-login   → "最后登录 2026-03-19"
 *     href → /rent-apartment/1773899573870629
 *
 * 翻页: Vue异步加载, URL不变(只改hash), DOM被替换
 */

const Extractor = {

  /**
   * 提取当前页所有房源卡片
   * @returns {Array} 房源数据列表
   */
  extractList() {
    const items = [];
    const cards = document.querySelectorAll('.house-item');

    if (cards.length === 0) {
      console.log('[Wellcee收集器] 未找到 .house-item 卡片');
      return items;
    }

    cards.forEach((card) => {
      try {
        // 链接 & house_code
        const rightLink = card.querySelector('a.right');
        const href = rightLink?.getAttribute('href') || '';
        const codeMatch = href.match(/\/rent-apartment\/(\d+)/);
        const house_code = codeMatch ? codeMatch[1] : '';

        if (!house_code) return;

        // 价格: "2600 RMB/月"
        const priceText = card.querySelector('.price')?.textContent?.trim() || '';
        const priceMatch = priceText.match(/(\d+)/);
        const price = priceMatch ? priceMatch[1] : '';

        // 标签
        const tagEls = card.querySelectorAll('.right .title .tag');
        const tags = Array.from(tagEls)
          .map(t => t.textContent.trim())
          .filter(Boolean)
          .join('|');

        // 地址: "松江 山水四季城"
        const address = card.querySelector('.address-txt')?.textContent?.trim() || '';

        // 最后登录
        const lastLogin = card.querySelector('.last-login')?.textContent?.replace('最后登录', '')?.trim() || '';

        // 房东信息
        const landlordName = card.querySelector('.left .name span')?.textContent?.trim() || '';
        const genderEl = card.querySelector('.left .name i');
        let gender = '';
        if (genderEl) {
          if (genderEl.classList.contains('icon-Man')) gender = '男';
          else if (genderEl.classList.contains('icon-woman')) gender = '女';
        }
        const lang = card.querySelector('.left .lang')?.textContent?.trim() || '';

        // 图片
        const imgEl = card.querySelector('.right .img-item img');
        const image = imgEl?.src || '';

        // 审核标签 (NEW / Renew / 公寓)
        const auditTags = Array.from(card.querySelectorAll('.audit-tag'))
          .map(t => t.textContent.trim())
          .filter(Boolean)
          .join('|');

        // 详情链接
        const detail_link = href.startsWith('http')
          ? href
          : `https://www.wellcee.com${href}`;

        items.push({
          house_code,
          title: `${address} - ${tags.split('|')[0] || ''}`.trim(),
          detail_link,
          price,
          price_num: parseInt(price) || 0,
          address,
          tags,
          audit_tags: auditTags,
          landlord: landlordName,
          gender,
          language: lang,
          last_login: lastLogin,
          image,
          platform: 'wellcee',
          source_url: location.href,
        });

      } catch (e) {
        console.warn('[Wellcee收集器] 提取卡片失败:', e);
      }
    });

    return items;
  },

  /**
   * 获取当前页码
   */
  getCurrentPage() {
    const activeEl = document.querySelector('.el-pager .number.active');
    return activeEl ? parseInt(activeEl.textContent) : 1;
  },

  /**
   * 获取总页数
   */
  getTotalPages() {
    const pages = document.querySelectorAll('.el-pager .number');
    if (pages.length === 0) return 1;
    const last = pages[pages.length - 1];
    return parseInt(last.textContent) || 1;
  }
};

window.__extractor = Extractor;
