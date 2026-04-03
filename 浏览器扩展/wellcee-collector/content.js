/**
 * content.js - Wellcee 页面注入主逻辑
 *
 * 关键点: Wellcee翻页不改URL(只改hash), 用Vue异步加载替换DOM
 * 所以用 MutationObserver 监听 .main-left 容器变化来检测翻页
 */

(async function () {
  const db = window.__houseDB;
  const extractor = window.__extractor;

  // 防止重复注入
  if (window.__wellceeCollectorLoaded) return;
  window.__wellceeCollectorLoaded = true;

  // ========== 浮动面板 ==========
  function createPanel() {
    const panel = document.createElement('div');
    panel.id = 'wellcee-collector-panel';
    panel.innerHTML = `
      <div class="wcc-header">
        <span class="wcc-icon">🏠</span>
        <span class="wcc-title">Wellcee 收集器</span>
        <button class="wcc-toggle" title="折叠/展开">−</button>
      </div>
      <div class="wcc-body">
        <div class="wcc-stats">
          <div class="wcc-stat">
            <span class="wcc-stat-num" id="wcc-count">0</span>
            <span class="wcc-stat-label">已收集</span>
          </div>
          <div class="wcc-stat">
            <span class="wcc-stat-num" id="wcc-page">-</span>
            <span class="wcc-stat-label">当前页</span>
          </div>
          <div class="wcc-stat">
            <span class="wcc-stat-num" id="wcc-this-page">0</span>
            <span class="wcc-stat-label">本页</span>
          </div>
        </div>
        <div class="wcc-log" id="wcc-log"></div>
        <div class="wcc-actions">
          <button class="wcc-btn wcc-btn-primary" id="wcc-btn-collect">🔄 手动采集</button>
          <button class="wcc-btn" id="wcc-btn-export-json">📥 JSON</button>
          <button class="wcc-btn" id="wcc-btn-export-csv">📊 CSV</button>
        </div>
      </div>
    `;
    document.body.appendChild(panel);

    // 折叠
    const toggleBtn = panel.querySelector('.wcc-toggle');
    const body = panel.querySelector('.wcc-body');
    toggleBtn.addEventListener('click', () => {
      body.classList.toggle('wcc-hidden');
      toggleBtn.textContent = body.classList.contains('wcc-hidden') ? '+' : '−';
    });

    // 拖拽
    makeDraggable(panel, panel.querySelector('.wcc-header'));

    // 按钮
    document.getElementById('wcc-btn-collect').addEventListener('click', () => collectNow());
    document.getElementById('wcc-btn-export-json').addEventListener('click', () => exportData('json'));
    document.getElementById('wcc-btn-export-csv').addEventListener('click', () => exportData('csv'));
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
    const logEl = document.getElementById('wcc-log');
    if (!logEl) return;
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const line = document.createElement('div');
    line.className = 'wcc-log-line';
    line.textContent = `[${time}] ${msg}`;
    logEl.appendChild(line);
    logEl.scrollTop = logEl.scrollHeight;
    while (logEl.children.length > 50) logEl.removeChild(logEl.firstChild);
    console.log(`[Wellcee收集器] ${msg}`);
  }

  // ========== 统计 ==========
  async function updateStats(thisPageCount) {
    const total = await db.count();
    document.getElementById('wcc-count').textContent = total;
    document.getElementById('wcc-page').textContent = extractor.getCurrentPage() + '/' + extractor.getTotalPages();
    if (thisPageCount !== undefined) {
      document.getElementById('wcc-this-page').textContent = thisPageCount;
    }
  }

  // ========== 采集 ==========
  let lastCollectedCodes = new Set(); // 记录上次采集的code，避免重复日志

  async function collectNow() {
    const items = extractor.extractList();
    const page = extractor.getCurrentPage();

    if (items.length === 0) {
      log(`第${page}页: 未找到房源卡片`);
      await updateStats(0);
      return;
    }

    // 检查是否和上次完全一样（避免MutationObserver频繁触发时重复打日志）
    const currentCodes = new Set(items.map(i => i.house_code));
    const isSame = currentCodes.size === lastCollectedCodes.size &&
      [...currentCodes].every(c => lastCollectedCodes.has(c));

    if (isSame) return; // 跳过，内容没变
    lastCollectedCodes = currentCodes;

    const { added, updated } = await db.save(items);
    log(`第${page}页: ${items.length}条 (新增${added}, 更新${updated})`);
    await updateStats(items.length);
  }

  // ========== 导出 ==========
  async function exportData(format) {
    const data = await db.getAll();
    if (data.length === 0) { log('暂无数据'); return; }

    // 清理内部字段
    const exportFields = [
      'house_code', 'title', 'detail_link', 'price', 'address',
      'tags', 'audit_tags', 'landlord', 'gender', 'language',
      'last_login', 'collected_at', 'platform'
    ];

    let blob, filename;
    const dateStr = new Date().toLocaleDateString('zh-CN').replace(/\//g, '-');

    if (format === 'json') {
      const cleaned = data.map(item => {
        const obj = {};
        exportFields.forEach(k => { if (item[k] !== undefined) obj[k] = item[k]; });
        return obj;
      });
      blob = new Blob([JSON.stringify(cleaned, null, 2)], { type: 'application/json' });
      filename = `Wellcee房源_${dateStr}.json`;
    } else {
      const headers = exportFields;
      const rows = [
        headers.join(','),
        ...data.map(item =>
          headers.map(h => {
            const v = String(item[h] ?? '').replace(/"/g, '""');
            return v.includes(',') || v.includes('"') || v.includes('\n') ? `"${v}"` : v;
          }).join(',')
        )
      ];
      blob = new Blob(['\ufeff' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
      filename = `Wellcee房源_${dateStr}.csv`;
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
    log(`已导出 ${data.length} 条 → ${filename}`);
  }

  // ========== 翻页检测 ==========
  function setupPageChangeObserver() {
    // 方案1: 监听 .main-left 容器的DOM变化（Vue替换卡片时触发）
    const container = document.querySelector('.main-left');
    if (container) {
      let debounceTimer = null;
      const observer = new MutationObserver(() => {
        // 防抖: Vue渲染可能触发多次mutation
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          const cards = document.querySelectorAll('.house-item');
          if (cards.length > 0) {
            log('检测到页面内容更新，自动采集...');
            collectNow();
          }
        }, 800);
      });

      observer.observe(container, {
        childList: true,
        subtree: true,
      });

      log('翻页监听已启动 (MutationObserver)');
    }

    // 方案2: 补充监听 hash 变化
    window.addEventListener('hashchange', () => {
      log('URL hash 变化，等待内容加载...');
      setTimeout(() => collectNow(), 1500);
    });
  }

  // ========== 初始化 ==========
  createPanel();
  await updateStats();

  log('Wellcee 收集器已加载');

  // 等待页面渲染完再首次采集
  setTimeout(async () => {
    await collectNow();
    setupPageChangeObserver();
  }, 2000);

})();
