/**
 * content.js - 闲鱼房源收集器
 * 搜索列表页自动采集 + 浮动面板
 *
 * 闲鱼搜索页特点：
 * - 传统分页（URL 带 page 参数），每次翻页整页刷新
 * - 价格是纯文本，无反爬
 * - CSS 类名带 hash 后缀但结构稳定，用 [class*="xxx"] 选择器
 * - 租房类目 categoryId=201584902
 */

(async function () {
  const db = window.__houseDB;

  // ========== 提取逻辑 ==========
  function extractListings() {
    const items = [];
    // 每个卡片是 a[class*="feeds-item-wrap"]
    const cards = document.querySelectorAll('a[class*="feeds-item-wrap"]');

    cards.forEach((card) => {
      try {
        // item_id 从 href 提取
        const href = card.getAttribute('href') || '';
        const idMatch = href.match(/[?&]id=(\d+)/);
        const item_id = idMatch ? idMatch[1] : '';
        if (!item_id) return;

        // 标题
        const titleEl = card.querySelector('[class*="main-title"]');
        const title = titleEl?.textContent?.trim() || '';

        // 价格
        const priceEl = card.querySelector('[class*="number--"]');
        const price = priceEl?.textContent?.trim() || '';

        // 价格单位（/月）
        const unitEl = card.querySelector('[class*="magnitude--"]');
        const price_unit = unitEl?.textContent?.trim() || '';

        // 区域
        const sellerWrap = card.querySelector('[class*="seller-text-wrap"]');
        const area = sellerWrap?.getAttribute('title') || '';

        // 想要人数
        const wantEl = card.querySelector('[class*="price-desc"] [class*="text--"]');
        const want_count = wantEl?.getAttribute('title') || '';

        // 降价信息
        const discountEl = card.querySelector('[class*="price-desc"] [class*="gradient-image-text"]');
        const discount_info = discountEl?.getAttribute('title') || '';

        // 卖家信用
        const creditEl = card.querySelector('[class*="credit-container"] [class*="gradient-image-text"]');
        const seller_credit = creditEl?.getAttribute('title') || '';

        // 发布时间标签（如"10小时前发布"、"9天内降价"）
        const freshEl = card.querySelector('[class*="row2-wrap-service"] [class*="gradient-image-text"]');
        const freshness = freshEl?.getAttribute('title') || '';

        // 详情链接
        const detail_link = href.startsWith('http')
          ? href
          : `https://www.goofish.com${href}`;

        items.push({
          item_id,
          title,
          price,
          price_unit,
          area,
          want_count,
          discount_info,
          seller_credit,
          freshness,
          detail_link,
          platform: 'goofish',
        });
      } catch (e) {
        console.warn('[闲鱼收集器] 提取卡片失败:', e);
      }
    });

    return items;
  }

  // ========== 浮动面板 ==========
  function createPanel() {
    const panel = document.createElement('div');
    panel.id = 'goofish-collector-panel';
    panel.innerHTML = `
      <div class="gfc-header">
        <span class="gfc-icon">🐟</span>
        <span class="gfc-title">闲鱼房源收集</span>
        <button class="gfc-toggle" title="折叠/展开">−</button>
      </div>
      <div class="gfc-body">
        <div class="gfc-stats">
          <div class="gfc-stat">
            <span class="gfc-stat-num" id="gfc-count">0</span>
            <span class="gfc-stat-label">已收集</span>
          </div>
          <div class="gfc-stat">
            <span class="gfc-stat-num" id="gfc-page-count">0</span>
            <span class="gfc-stat-label">本页</span>
          </div>
        </div>
        <div class="gfc-log" id="gfc-log"></div>
        <div class="gfc-actions">
          <button class="gfc-btn gfc-btn-primary" id="gfc-btn-collect">🔄 手动采集</button>
          <button class="gfc-btn" id="gfc-btn-export-json">📥 导出JSON</button>
          <button class="gfc-btn" id="gfc-btn-export-csv">📊 导出CSV</button>
        </div>
      </div>
    `;
    document.body.appendChild(panel);

    // 折叠
    const toggleBtn = panel.querySelector('.gfc-toggle');
    const body = panel.querySelector('.gfc-body');
    toggleBtn.addEventListener('click', () => {
      body.classList.toggle('gfc-hidden');
      toggleBtn.textContent = body.classList.contains('gfc-hidden') ? '+' : '−';
    });

    // 拖拽
    makeDraggable(panel, panel.querySelector('.gfc-header'));

    // 按钮
    document.getElementById('gfc-btn-collect').addEventListener('click', () => collectNow());
    document.getElementById('gfc-btn-export-json').addEventListener('click', () => exportData('json'));
    document.getElementById('gfc-btn-export-csv').addEventListener('click', () => exportData('csv'));
  }

  function makeDraggable(el, handle) {
    let isDragging = false, startX, startY, startLeft, startTop;
    handle.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      isDragging = true;
      startX = e.clientX; startY = e.clientY;
      const rect = el.getBoundingClientRect();
      startLeft = rect.left; startTop = rect.top;
      e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      el.style.left = (startLeft + e.clientX - startX) + 'px';
      el.style.top = (startTop + e.clientY - startY) + 'px';
      el.style.right = 'auto'; el.style.bottom = 'auto';
    });
    document.addEventListener('mouseup', () => { isDragging = false; });
  }

  // ========== 日志 ==========
  function log(msg) {
    const logEl = document.getElementById('gfc-log');
    if (!logEl) return;
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const line = document.createElement('div');
    line.className = 'gfc-log-line';
    line.textContent = `[${time}] ${msg}`;
    logEl.appendChild(line);
    logEl.scrollTop = logEl.scrollHeight;
    while (logEl.children.length > 50) logEl.removeChild(logEl.firstChild);
    console.log(`[闲鱼收集器] ${msg}`);
  }

  // ========== 更新统计 ==========
  async function updateStats(pageCount) {
    try {
      const total = await db.count();
      document.getElementById('gfc-count').textContent = total;
      if (typeof pageCount === 'number') {
        document.getElementById('gfc-page-count').textContent = pageCount;
      }
    } catch (e) {
      console.warn('[闲鱼收集器] 更新统计失败:', e);
    }
  }

  // ========== 采集 ==========
  async function collectNow() {
    const items = extractListings();
    if (items.length > 0) {
      const { added, updated } = await db.save(items);
      log(`采集 ${items.length} 条 (新增${added}, 更新${updated})`);
      await updateStats(items.length);
    } else {
      log('当前页面未找到房源卡片');
      await updateStats(0);
    }
  }

  // ========== 导出 ==========
  async function exportData(format) {
    const data = await db.getAll();
    if (data.length === 0) { log('暂无数据可导出'); return; }

    const cleaned = data.map(({ collected_at, updated_at, ...rest }) => rest);
    let blob, filename;
    const dateStr = new Date().toLocaleDateString('zh-CN').replace(/\//g, '-');

    if (format === 'json') {
      blob = new Blob([JSON.stringify(cleaned, null, 2)], { type: 'application/json' });
      filename = `闲鱼房源_${dateStr}.json`;
    } else {
      const headers = [...new Set(cleaned.flatMap(Object.keys))];
      const csvRows = [
        headers.join(','),
        ...cleaned.map(item =>
          headers.map(h => {
            const str = String(item[h] ?? '').replace(/"/g, '""');
            return str.includes(',') || str.includes('"') || str.includes('\n')
              ? `"${str}"` : str;
          }).join(',')
        )
      ];
      blob = new Blob(['\ufeff' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8' });
      filename = `闲鱼房源_${dateStr}.csv`;
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
    log(`已导出 ${data.length} 条 → ${filename}`);
  }

  // ========== 初始化 ==========
  // 只在搜索租房相关页面激活
  const searchInput = document.querySelector('input[class*="search-input"]');
  const searchQuery = searchInput?.value || '';
  const urlQuery = new URLSearchParams(location.search).get('q') || '';
  const query = searchQuery || urlQuery;

  // 检查是否租房相关搜索（宽松匹配）
  const isRentalSearch = /租房|出租|合租|整租|转租|单间|一室|两室|公寓/.test(query) ||
    location.href.includes('categoryId=201584902');

  if (!isRentalSearch) {
    console.log('[闲鱼收集器] 非租房搜索页，跳过');
    return;
  }

  createPanel();
  await updateStats();

  log(`搜索关键词: "${query}"`);
  log('页面加载完成，开始自动采集...');

  // 延迟等待CSR渲染完成
  setTimeout(async () => {
    await collectNow();
  }, 2000);

})();
