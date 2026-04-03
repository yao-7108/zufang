/**
 * content.js - 自如页面注入主逻辑
 * 自如翻页是传统多页面跳转（URL带 -p1 -p2），每次加载新页面自动采集
 */

(async function () {
  const db = window.__houseDB;
  const extractor = window.__extractor;

  if (window.__ziroomCollectorLoaded) return;
  window.__ziroomCollectorLoaded = true;

  // ========== 浮动面板 ==========
  function createPanel() {
    const panel = document.createElement('div');
    panel.id = 'ziroom-collector-panel';
    panel.innerHTML = `
      <div class="zrc-header">
        <span class="zrc-icon">🏠</span>
        <span class="zrc-title">自如收集器</span>
        <button class="zrc-toggle" title="折叠/展开">−</button>
      </div>
      <div class="zrc-body">
        <div class="zrc-stats">
          <div class="zrc-stat">
            <span class="zrc-stat-num" id="zrc-count">0</span>
            <span class="zrc-stat-label">已收集</span>
          </div>
          <div class="zrc-stat">
            <span class="zrc-stat-num" id="zrc-page">-</span>
            <span class="zrc-stat-label">当前页</span>
          </div>
          <div class="zrc-stat">
            <span class="zrc-stat-num" id="zrc-this-page">0</span>
            <span class="zrc-stat-label">本页</span>
          </div>
        </div>
        <div class="zrc-log" id="zrc-log"></div>
        <div class="zrc-actions">
          <button class="zrc-btn zrc-btn-primary" id="zrc-btn-collect">🔄 手动采集</button>
          <button class="zrc-btn" id="zrc-btn-export-json">📥 JSON</button>
          <button class="zrc-btn" id="zrc-btn-export-csv">📊 CSV</button>
        </div>
        <div class="zrc-tip">
          ⚠️ 价格含?表示映射未知，需在 extractor.js 的 PRICE_MAP 中校准
        </div>
      </div>
    `;
    document.body.appendChild(panel);

    const toggleBtn = panel.querySelector('.zrc-toggle');
    const body = panel.querySelector('.zrc-body');
    toggleBtn.addEventListener('click', () => {
      body.classList.toggle('zrc-hidden');
      toggleBtn.textContent = body.classList.contains('zrc-hidden') ? '+' : '−';
    });

    makeDraggable(panel, panel.querySelector('.zrc-header'));

    document.getElementById('zrc-btn-collect').addEventListener('click', () => collectNow());
    document.getElementById('zrc-btn-export-json').addEventListener('click', () => exportData('json'));
    document.getElementById('zrc-btn-export-csv').addEventListener('click', () => exportData('csv'));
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
    const logEl = document.getElementById('zrc-log');
    if (!logEl) return;
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const line = document.createElement('div');
    line.className = 'zrc-log-line';
    line.textContent = `[${time}] ${msg}`;
    logEl.appendChild(line);
    logEl.scrollTop = logEl.scrollHeight;
    while (logEl.children.length > 50) logEl.removeChild(logEl.firstChild);
    console.log(`[自如收集器] ${msg}`);
  }

  // ========== 统计 ==========
  async function updateStats(thisPageCount) {
    const total = await db.count();
    document.getElementById('zrc-count').textContent = total;
    document.getElementById('zrc-page').textContent =
      extractor.getCurrentPage() + '/' + extractor.getTotalPages();
    if (thisPageCount !== undefined) {
      document.getElementById('zrc-this-page').textContent = thisPageCount;
    }
  }

  // ========== 采集 ==========
  async function collectNow() {
    const items = extractor.extractList();
    const page = extractor.getCurrentPage();

    if (items.length === 0) {
      log(`第${page}页: 未找到房源卡片`);
      await updateStats(0);
      return;
    }

    // 检查是否有未知价格
    const unknownPrices = items.filter(i => i.price.includes('?'));
    if (unknownPrices.length > 0) {
      log(`⚠️ ${unknownPrices.length}条价格含未知数字，需校准映射表`);
    }

    const { added, updated } = await db.save(items);
    log(`第${page}页: ${items.length}条 (新增${added}, 更新${updated})`);
    await updateStats(items.length);
  }

  // ========== 导出 ==========
  const EXPORT_FIELDS = [
    'house_code', 'title', 'detail_link', 'price', 'price_num',
    'area', 'floor', 'orientation', 'bedroom', 'location',
    'tags', 'promo', 'status', 'collected_at', 'platform'
  ];

  async function exportData(format) {
    const data = await db.getAll();
    if (data.length === 0) { log('暂无数据'); return; }

    const dateStr = new Date().toLocaleDateString('zh-CN').replace(/\//g, '-');
    let blob, filename;

    if (format === 'json') {
      const cleaned = data.map(item => {
        const obj = {};
        EXPORT_FIELDS.forEach(k => { if (item[k] !== undefined) obj[k] = item[k]; });
        return obj;
      });
      blob = new Blob([JSON.stringify(cleaned, null, 2)], { type: 'application/json' });
      filename = `自如房源_${dateStr}.json`;
    } else {
      const rows = [
        EXPORT_FIELDS.join(','),
        ...data.map(item =>
          EXPORT_FIELDS.map(h => {
            const v = String(item[h] ?? '').replace(/"/g, '""');
            return v.includes(',') || v.includes('"') || v.includes('\n') ? `"${v}"` : v;
          }).join(',')
        )
      ];
      blob = new Blob(['\ufeff' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
      filename = `自如房源_${dateStr}.csv`;
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
    log(`已导出 ${data.length} 条 → ${filename}`);
  }

  // ========== 初始化 ==========
  createPanel();
  await updateStats();
  log('自如收集器已加载');

  // 自如是传统翻页，页面加载即采集
  setTimeout(async () => {
    await collectNow();
  }, 1500);
})();
