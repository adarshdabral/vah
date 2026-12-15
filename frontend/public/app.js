(() => {
  'use strict';

  const API_BASE = '/api';
  const STORAGE_KEY = 'knowledge-ai.conversationId';

  const elements = {
    messages: document.getElementById('messages'),
    emptyState: document.getElementById('empty-state'),
    form: document.getElementById('composer'),
    input: document.getElementById('message-input'),
    send: document.getElementById('send-button'),
    sendLabel: document.getElementById('send-label'),
    stop: document.getElementById('stop-button'),
    newChat: document.getElementById('new-chat'),
    status: document.getElementById('status'),
    statusText: document.getElementById('status-text'),
    documentCount: document.getElementById('document-count'),
    banner: document.getElementById('banner'),
    bannerText: document.getElementById('banner-text'),
    bannerRetry: document.getElementById('banner-retry'),
    historyList: document.getElementById('history-list'),
    historyEmpty: document.getElementById('history-empty'),
    openSettings: document.getElementById('open-settings'),
    settingsModal: document.getElementById('settings-modal'),
    settingsBackdrop: document.getElementById('settings-backdrop'),
    closeSettings: document.getElementById('close-settings'),
    kbUpload: document.getElementById('kb-upload'),
    kbSync: document.getElementById('kb-sync'),
    kbList: document.getElementById('kb-list'),
    kbStatus: document.getElementById('kb-status'),
    settingsStatus: document.getElementById('settings-status'),
    settingsSave: document.getElementById('settings-save'),
    settingsReset: document.getElementById('settings-reset'),
    settingTemperature: document.getElementById('setting-temperature'),
    settingTopP: document.getElementById('setting-topP'),
    settingNumPredict: document.getElementById('setting-numPredict'),
    settingRetrievalTopK: document.getElementById('setting-retrievalTopK'),
    settingSimilarityThreshold: document.getElementById('setting-similarityThreshold'),
    settingStrictGrounding: document.getElementById('setting-strictGrounding'),
    kbDrop: document.getElementById('kb-drop'),
    composerWrap: document.getElementById('composer-wrap'),
    navButtons: [...document.querySelectorAll('.nav-button')],
    viewPanels: {
      chat: document.getElementById('view-chat'),
      dashboard: document.getElementById('view-dashboard'),
      analytics: document.getElementById('view-analytics'),
      business: document.getElementById('view-business'),
      memories: document.getElementById('view-memories'),
      strategies: document.getElementById('view-strategies')
    },
    dashboardRefresh: document.getElementById('dashboard-refresh'),
    dashboardStatus: document.getElementById('dashboard-status'),
    dashboardGrid: document.getElementById('dashboard-grid'),
    kpiGrid: document.getElementById('kpi-grid'),
    performanceEmpty: document.getElementById('performance-empty'),
    performanceCharts: document.getElementById('performance-charts'),
    categoryChart: document.getElementById('category-chart'),
    productChart: document.getElementById('product-chart'),
    trendChart: document.getElementById('trend-chart'),
    insightGrid: document.getElementById('insight-grid'),
    focusGrid: document.getElementById('focus-grid'),
    folderGrid: document.getElementById('folder-grid'),
    analyticsRefresh: document.getElementById('analytics-refresh'),
    analyticsStatus: document.getElementById('analytics-status'),
    analyticsGrid: document.getElementById('analytics-grid'),
    businessSave: document.getElementById('business-save'),
    businessDelete: document.getElementById('business-delete'),
    businessStatus: document.getElementById('business-status'),
    businessForm: document.getElementById('business-form'),
    businessProgressBar: document.getElementById('business-progress-bar'),
    businessProgressLabel: document.getElementById('business-progress-label'),
    businessMissing: document.getElementById('business-missing'),
    memoryRefresh: document.getElementById('memory-refresh'),
    memoryStatusFilter: document.getElementById('memory-status-filter'),
    memoryCategoryFilter: document.getElementById('memory-category-filter'),
    memoryStatus: document.getElementById('memory-status'),
    memoryList: document.getElementById('memory-list'),
    strategyRefresh: document.getElementById('strategy-refresh'),
    strategyCategory: document.getElementById('strategy-category'),
    strategyFocus: document.getElementById('strategy-focus'),
    strategyGenerate: document.getElementById('strategy-generate'),
    strategyStatus: document.getElementById('strategy-status'),
    strategyList: document.getElementById('strategy-list'),
    profileInputs: {}
  };

  const PROFILE_FIELDS = [
    ['businessName', 'Business name'],
    ['overview', 'Business overview'],
    ['category', 'Business category'],
    ['productsServices', 'Products and services'],
    ['targetAudience', 'Target audience'],
    ['objectives', 'Business objectives'],
    ['challenges', 'Current challenges'],
    ['competitors', 'Competitors'],
    ['pricingPositioning', 'Pricing and positioning'],
    ['additionalInformation', 'Additional information']
  ];

  for (const [field] of PROFILE_FIELDS) {
    const input = document.getElementById(`profile-${field}`);
    if (input) elements.profileInputs[field] = input;
  }

  const STRATEGY_LABELS = {
    sales_growth: 'Sales Growth',
    product_strategy: 'Product Strategy',
    customer_retention: 'Customer Retention',
    inventory_optimization: 'Inventory Optimization',
    marketing_strategy: 'Marketing Strategy'
  };

  const state = {
    conversationId: sessionStorage.getItem(STORAGE_KEY) || null,
    streaming: false,
    controller: null,
    requestId: null,
    view: 'chat',
    memoryCategoriesLoaded: false,
    strategyCategoriesLoaded: false
  };

  function setStatus(level, text) {
    elements.status.className = `status status--${level}`;
    elements.statusText.textContent = text;
  }

  function showBanner(text) {
    elements.bannerText.textContent = text;
    elements.banner.hidden = false;
  }

  function hideBanner() {
    elements.banner.hidden = true;
  }

  async function apiJson(path, options = {}) {
    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload?.error?.message || `Request failed (${response.status})`);
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload?.data ?? {};
  }

  function makeElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  const VIEW_LOADERS = {
    dashboard: () => loadDashboard(),
    analytics: () => loadAnalytics(),
    business: () => loadBusinessProfile(),
    memories: () => loadMemories(),
    strategies: () => loadStrategies()
  };

  function setView(view) {
    if (!elements.viewPanels[view]) return;
    state.view = view;
    for (const button of elements.navButtons) {
      button.classList.toggle('is-active', button.dataset.view === view);
    }
    for (const [name, panel] of Object.entries(elements.viewPanels)) {
      if (panel) panel.hidden = name !== view;
    }
    if (elements.composerWrap) elements.composerWrap.hidden = view !== 'chat';
    if (view === 'chat') {
      elements.input.focus();
    }
    const loader = VIEW_LOADERS[view];
    if (loader) loader().catch((error) => {
      const status = {
        dashboard: elements.dashboardStatus,
        analytics: elements.analyticsStatus,
        business: elements.businessStatus,
        memories: elements.memoryStatus,
        strategies: elements.strategyStatus
      }[view];
      setPanelStatus(status, error.message || 'Failed to load section', 'error');
    });
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function clearMessages() {
    for (const node of [...elements.messages.children]) {
      if (node !== elements.emptyState) node.remove();
    }
  }

  function closeHistoryMenus(except = null) {
    for (const menu of elements.historyList.querySelectorAll('.history-menu.open')) {
      if (menu !== except) menu.classList.remove('open');
    }
  }

  async function renameConversation(conversation) {
    const next = window.prompt('Rename chat', conversation.title || 'Chat');
    if (next === null) return;
    const title = next.trim();
    if (!title) return;
    const response = await fetch(`${API_BASE}/conversations/${encodeURIComponent(conversation.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error?.message || 'Failed to rename chat');
    await loadHistory();
  }

  async function deleteConversation(conversation) {
    if (!window.confirm(`Delete "${conversation.title || 'this chat'}"?`)) return;
    const response = await fetch(`${API_BASE}/conversations/${encodeURIComponent(conversation.id)}`, { method: 'DELETE' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error?.message || 'Failed to delete chat');
    if (state.conversationId === conversation.id) {
      state.conversationId = null;
      sessionStorage.removeItem(STORAGE_KEY);
      clearMessages();
      elements.emptyState.hidden = false;
    }
    await loadHistory();
  }

  function renderHistory(conversations) {
    const items = Array.isArray(conversations) ? conversations : [];
    elements.historyList.replaceChildren();

    if (items.length === 0) {
      elements.historyEmpty.hidden = false;
      elements.historyList.append(elements.historyEmpty);
      return;
    }

    elements.historyEmpty.hidden = true;
    for (const conversation of items) {
      const row = document.createElement('div');
      row.className = `history-item${conversation.id === state.conversationId ? ' is-active' : ''}`;
      row.dataset.conversationId = conversation.id;

      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'history-item-main';
      main.addEventListener('click', () => {
        closeHistoryMenus();
        loadConversation(conversation.id).catch(() => {
          showBanner('Could not load that conversation.');
        });
      });

      const title = document.createElement('span');
      title.className = 'history-item-title';
      title.textContent = conversation.title || 'Chat';

      const meta = document.createElement('span');
      meta.className = 'history-item-meta';
      meta.textContent = formatDate(conversation.updatedAt || conversation.createdAt);
      main.append(title, meta);

      const menuWrap = document.createElement('div');
      menuWrap.className = 'history-menu-wrap';

      const menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'history-menu-btn';
      menuBtn.setAttribute('aria-label', 'Chat options');
      menuBtn.textContent = '⋯';
      menuBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        const willOpen = !menu.classList.contains('open');
        closeHistoryMenus();
        if (willOpen) {
          menu.classList.add('open');
          const rect = menuBtn.getBoundingClientRect();
          menu.style.top = `${rect.bottom + 4}px`;
          menu.style.left = `${Math.min(rect.left, window.innerWidth - 150)}px`;
        }
      });

      const menu = document.createElement('div');
      menu.className = 'history-menu';

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'history-menu-item';
      renameBtn.textContent = 'Rename';
      renameBtn.addEventListener('click', async (event) => {
        event.stopPropagation();
        closeHistoryMenus();
        try { await renameConversation(conversation); } catch (err) { showBanner(err.message || 'Failed to rename chat'); }
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'history-menu-item danger';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', async (event) => {
        event.stopPropagation();
        closeHistoryMenus();
        try { await deleteConversation(conversation); } catch (err) { showBanner(err.message || 'Failed to delete chat'); }
      });

      menu.append(renameBtn, deleteBtn);
      menuWrap.append(menuBtn, menu);
      row.append(main, menuWrap);
      elements.historyList.append(row);
    }
  }

  async function loadHistory() {
    try {
      const response = await fetch(`${API_BASE}/conversations`);
      if (!response.ok) return;
      const payload = await response.json();
      renderHistory(payload?.data?.conversations ?? []);
    } catch {
      // Keep UI usable if history fails to load.
    }
  }

  function renderStoredAssistantMessage(message) {
    const view = addAssistantMessage();
    view.raw = typeof message.content === 'string' ? message.content : '';
    view.sourceList = Array.isArray(message.sources) ? message.sources : [];
    renderContent(view, false);
    renderSources(view);
    if (view.sourceList.length > 0) {
      setMeta(view, `Sources: ${view.sourceList.length}`);
    } else {
      setMeta(view, 'Response complete');
    }
  }

  async function loadConversation(conversationId) {
    if (state.streaming || !conversationId) return;
    const response = await fetch(`${API_BASE}/conversations/${encodeURIComponent(conversationId)}/messages`);
    if (!response.ok) throw new Error('Failed to load conversation');
    const payload = await response.json();
    const messages = payload?.data?.messages ?? [];

    state.conversationId = conversationId;
    sessionStorage.setItem(STORAGE_KEY, conversationId);
    clearMessages();
    elements.emptyState.hidden = messages.length > 0;

    for (const message of messages) {
      if (message.role === 'user') {
        addUserMessage(message.content || '');
      } else if (message.role === 'assistant') {
        renderStoredAssistantMessage(message);
      }
    }

    scrollToBottom();
    hideBanner();
    await loadHistory();
  }

  function setPanelStatus(el, text, kind = '') {
    if (!el) return;
    el.textContent = text || '';
    el.className = `settings-status${kind ? ' ' + kind : ''}`;
  }

  function openSettings() {
    elements.settingsModal.hidden = false;
    loadSettings().catch((err) => setPanelStatus(elements.settingsStatus, err.message || 'Failed to load settings', 'error'));
    loadKnowledgeBase().catch((err) => setPanelStatus(elements.kbStatus, err.message || 'Failed to load documents', 'error'));
  }

  function closeSettings() {
    elements.settingsModal.hidden = true;
  }

  async function loadSettings() {
    const response = await fetch(`${API_BASE}/settings`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || 'Failed to load settings');
    const settings = payload?.data?.settings || {};
    elements.settingTemperature.value = settings.temperature ?? 0.2;
    elements.settingTopP.value = settings.topP ?? 0.9;
    elements.settingNumPredict.value = settings.numPredict ?? 2048;
    elements.settingRetrievalTopK.value = settings.retrievalTopK ?? 8;
    elements.settingSimilarityThreshold.value = settings.similarityThreshold ?? 0.5;
    elements.settingStrictGrounding.checked = settings.strictGrounding !== false;
    setPanelStatus(elements.settingsStatus, 'Settings loaded.');
  }

  function readSettingsForm() {
    return {
      temperature: Number(elements.settingTemperature.value),
      topP: Number(elements.settingTopP.value),
      numPredict: Number(elements.settingNumPredict.value),
      retrievalTopK: Number(elements.settingRetrievalTopK.value),
      similarityThreshold: Number(elements.settingSimilarityThreshold.value),
      strictGrounding: elements.settingStrictGrounding.checked
    };
  }

  async function saveSettings() {
    setPanelStatus(elements.settingsStatus, 'Saving...');
    const response = await fetch(`${API_BASE}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(readSettingsForm())
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || 'Failed to save settings');
    const settings = payload?.data?.settings || readSettingsForm();
    elements.settingTemperature.value = settings.temperature;
    elements.settingTopP.value = settings.topP;
    elements.settingNumPredict.value = settings.numPredict;
    elements.settingRetrievalTopK.value = settings.retrievalTopK;
    elements.settingSimilarityThreshold.value = settings.similarityThreshold;
    elements.settingStrictGrounding.checked = settings.strictGrounding !== false;
    setPanelStatus(elements.settingsStatus, 'Settings saved.', 'success');
  }

  async function resetSettings() {
    setPanelStatus(elements.settingsStatus, 'Resetting...');
    const response = await fetch(`${API_BASE}/settings/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || 'Failed to reset settings');
    const settings = payload?.data?.settings || {};
    elements.settingTemperature.value = settings.temperature ?? 0.2;
    elements.settingTopP.value = settings.topP ?? 0.9;
    elements.settingNumPredict.value = settings.numPredict ?? 2048;
    elements.settingRetrievalTopK.value = settings.retrievalTopK ?? 8;
    elements.settingSimilarityThreshold.value = settings.similarityThreshold ?? 0.5;
    elements.settingStrictGrounding.checked = settings.strictGrounding !== false;
    setPanelStatus(elements.settingsStatus, 'Defaults restored.', 'success');
  }

  function renderKnowledgeBase(documents) {
    elements.kbList.replaceChildren();
    if (!documents.length) {
      const empty = document.createElement('div');
      empty.className = 'kb-item-meta';
      empty.textContent = 'No documents found.';
      elements.kbList.append(empty);
      return;
    }
    for (const doc of documents) {
      const item = document.createElement('div');
      item.className = 'kb-item';

      const main = document.createElement('div');
      main.className = 'kb-item-main';
      const name = document.createElement('div');
      name.className = 'kb-item-name';
      name.textContent = doc.name || doc.relativePath || doc.id;
      const meta = document.createElement('div');
      meta.className = 'kb-item-meta';
      const badge = document.createElement('span');
      badge.className = `kb-badge ${doc.status || ''}`;
      badge.textContent = doc.status || 'unknown';
      meta.append(badge, document.createTextNode(` · ${doc.fileType || 'file'} · ${doc.chunkCount ?? 0} chunks`));
      if (doc.error) meta.append(document.createTextNode(` · ${doc.error}`));
      main.append(name, meta);

      const actions = document.createElement('div');
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'button button--ghost';
      del.textContent = 'Delete';
      del.addEventListener('click', () => {
        deleteDocument(doc.id, doc.name).catch((err) => setPanelStatus(elements.kbStatus, err.message || 'Delete failed', 'error'));
      });
      actions.append(del);

      item.append(main, actions);
      elements.kbList.append(item);
    }
  }

  async function loadKnowledgeBase() {
    const response = await fetch(`${API_BASE}/documents`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || 'Failed to load documents');
    const docs = payload?.data?.documents || [];
    renderKnowledgeBase(docs);
    setPanelStatus(elements.kbStatus, `${docs.length} document(s).`);
  }

  async function uploadDocument(file, replace = false) {
    const contentBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });

    return apiJson('/documents/upload', {
      method: 'POST',
      body: JSON.stringify({
        fileName: file.name,
        contentBase64,
        ...(replace ? { replace: true } : {})
      })
    });
  }

  async function uploadFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;

    let uploaded = 0;
    const issues = [];
    for (const [index, file] of files.entries()) {
      setPanelStatus(elements.kbStatus, `Uploading ${index + 1}/${files.length}: ${file.name}…`);
      try {
        try {
          await uploadDocument(file, false);
        } catch (error) {
          if (error.status === 409) {
            const existing = error.payload?.error?.details?.existingDocument;
            const existingName = existing?.name || 'an existing document';
            const replace = window.confirm(
              `"${file.name}" has identical content to "${existingName}". Replace the existing copy?`
            );
            if (!replace) {
              issues.push(`${file.name}: skipped duplicate`);
              continue;
            }
            await uploadDocument(file, true);
          } else {
            throw error;
          }
        }
        uploaded += 1;
      } catch (error) {
        issues.push(`${file.name}: ${error.message || 'upload failed'}`);
      }
    }

    const message = `Uploaded ${uploaded} of ${files.length} file(s).${issues.length ? ` Issues: ${issues.join('; ')}` : ''}`;
    setPanelStatus(elements.kbStatus, message, issues.length ? 'error' : 'success');
    await loadKnowledgeBase().catch(() => {});
    await refreshStatus().catch(() => {});
  }

  async function deleteDocument(id, name) {
    if (!window.confirm(`Delete "${name}" from the knowledge base? This removes the file and its indexed vectors.`)) return;
    setPanelStatus(elements.kbStatus, `Deleting ${name}...`);
    const response = await fetch(`${API_BASE}/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || 'Delete failed');
    setPanelStatus(elements.kbStatus, `Deleted ${name}.`, 'success');
    await loadKnowledgeBase();
    await refreshStatus();
  }

  async function syncKnowledgeBase() {
    setPanelStatus(elements.kbStatus, 'Syncing documents...');
    const response = await fetch(`${API_BASE}/documents/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || 'Sync failed');
    const summary = payload?.data || {};
    setPanelStatus(elements.kbStatus, `Sync complete. Added ${summary.added ?? 0}, updated ${summary.updated ?? 0}, unchanged ${summary.unchanged ?? 0}, failed ${summary.failed ?? 0}.`, 'success');
    await loadKnowledgeBase();
    await refreshStatus();
  }

  async function refreshStatus() {
    const results = await Promise.allSettled([
      fetch('/health').then((response) => response.json()),
      fetch(`${API_BASE}/documents`).then((response) => response.json())
    ]);

    const health = results[0].status === 'fulfilled' ? results[0].value : null;
    const documents = results[1].status === 'fulfilled' ? results[1].value : null;

    if (!health?.data) {
      setStatus('error', 'Backend offline');
      showBanner('Cannot reach the backend. Start the backend service on port 4000.');
      return;
    }

    if (health.data.aiEngine !== 'ok') {
      setStatus('error', 'AI Engine offline');
      showBanner('The backend is online, but the AI Engine is unreachable. Start the AI Engine on port 5000.');
      elements.documentCount.textContent = '';
      return;
    }

    setStatus('ok', 'Services online');
    hideBanner();
    const indexed = (documents?.data?.documents ?? []).filter((document) => document.status === 'indexed').length;
    elements.documentCount.textContent = `${indexed} indexed document${indexed === 1 ? '' : 's'}`;
  }

  function stratLabel(category) {
    return STRATEGY_LABELS[category] || String(category || '').replaceAll('_', ' ');
  }

  function statusPill(status) {
    const kind = ['active'].includes(status)
      ? 'pill--ok'
      : ['conflict', 'failed'].includes(status)
        ? 'pill--danger'
        : ['candidate', 'insufficient'].includes(status)
          ? 'pill--warn'
          : 'pill--muted';
    return makeElement('span', `pill ${kind}`, String(status || 'unknown').replaceAll('_', ' '));
  }

  function dashboardCard(title, badge) {
    const card = makeElement('div', 'card');
    const head = makeElement('div', 'card-head');
    head.append(makeElement('h3', null, title));
    if (badge) head.append(badge);
    card.append(head);
    return card;
  }

  function statRow(label, value) {
    const row = makeElement('div', 'stat-row');
    row.append(makeElement('span', 'stat-label', label), makeElement('strong', 'stat-value', value));
    return row;
  }

  function cardButton(label, onClick, kind = 'button--ghost') {
    const button = makeElement('button', `button ${kind}`, label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
  }

  async function loadDashboard() {
    setPanelStatus(elements.dashboardStatus, 'Loading dashboard…');
    const [dashboardResult, insightsResult] = await Promise.allSettled([
      apiJson('/dashboard'),
      apiJson('/insights')
    ]);
    if (dashboardResult.status === 'rejected') throw dashboardResult.reason;
    const data = dashboardResult.value;
    const analytics = insightsResult.status === 'fulfilled' ? insightsResult.value : null;
    const knowledge = data.knowledge || {};
    const profile = knowledge.profile || {};
    const docs = knowledge.documents || {};
    const memories = knowledge.memories || {};
    const strategies = knowledge.strategies || {};
    const conversations = data.conversations || {};

    elements.dashboardGrid.replaceChildren();

    const profileBadge = makeElement('span', `pill ${profile.configured ? 'pill--ok' : 'pill--warn'}`,
      profile.configured ? `${profile.completeness}% complete` : 'Not set up');
    const profileCard = dashboardCard('Business profile', profileBadge);
    profileCard.append(
      statRow('Sections completed', `${profile.completedSections ?? 0}/${profile.totalSections ?? 10}`),
      statRow('Indexed as knowledge', profile.indexed ? 'Yes' : 'No')
    );
    if (!profile.configured) {
      profileCard.append(makeElement('p', 'card-copy', 'Add business context so answers reflect your actual business.'));
      profileCard.append(cardButton('Set up profile', () => setView('business'), 'button--primary'));
    } else if (Array.isArray(profile.missingSections) && profile.missingSections.length) {
      profileCard.append(makeElement('p', 'card-copy', `Missing: ${profile.missingSections.map((item) => item.label).join(', ')}`));
      profileCard.append(cardButton('Update profile', () => setView('business')));
    } else {
      profileCard.append(makeElement('p', 'card-copy', 'Profile is complete.'));
    }

    const docBadge = makeElement('span', `pill ${(docs.failed ?? 0) > 0 ? 'pill--danger' : 'pill--ok'}`, `${docs.indexed ?? 0} indexed`);
    const docCard = dashboardCard('Documents', docBadge);
    docCard.append(
      statRow('Total files', docs.total ?? 0),
      statRow('Indexed', docs.indexed ?? 0),
      statRow('Failed', docs.failed ?? 0),
      statRow('Chunks', docs.chunks ?? 0)
    );
    if ((docs.total ?? 0) === 0) {
      docCard.append(makeElement('p', 'card-copy', 'No files uploaded yet. CSV and XLSX files work well for business data.'));
      docCard.append(cardButton('Add documents', openSettings, 'button--primary'));
    }

    const memBadge = makeElement('span', `pill ${(memories.needsReview ?? 0) > 0 ? 'pill--warn' : 'pill--ok'}`, `${memories.needsReview ?? 0} need review`);
    const memCard = dashboardCard('Business memories', memBadge);
    memCard.append(
      statRow('Total', memories.total ?? 0),
      statRow('Active', memories.active ?? 0),
      statRow('Needs review', memories.needsReview ?? 0)
    );
    memCard.append(cardButton('Review memories', () => setView('memories')));

    const stratBadge = makeElement('span', 'pill pill--ok', `${strategies.total ?? 0} generated`);
    const stratCard = dashboardCard('Strategies', stratBadge);
    stratCard.append(
      statRow('Evidence sufficient', strategies.sufficient ?? 0),
      statRow('Insufficient data', strategies.insufficient ?? 0)
    );
    const latest = Array.isArray(strategies.latestByCategory) ? strategies.latestByCategory : [];
    for (const item of latest) {
      if (!item) continue;
      const row = makeElement('div', 'stat-row');
      row.append(
        makeElement('span', 'stat-label', stratLabel(item.category)),
        makeElement('span', `pill ${item.evidenceStatus === 'sufficient' ? 'pill--ok' : 'pill--warn'}`, item.evidenceStatus)
      );
      stratCard.append(row);
    }
    stratCard.append(cardButton('Generate strategy', () => setView('strategies'), 'button--primary'));

    const convCard = dashboardCard('Conversations');
    convCard.append(
      statRow('Conversations', conversations.conversations ?? 0),
      statRow('Messages', conversations.messages ?? 0),
      statRow('Last activity', conversations.latestConversationAt ? formatDate(conversations.latestConversationAt) : '—')
    );

    elements.dashboardGrid.append(profileCard, docCard, memCard, stratCard, convCard);
    renderBusinessPerformance(analytics);
    renderDashboardFolders(Array.isArray(knowledge.folders) ? knowledge.folders : []);
    setPanelStatus(elements.dashboardStatus, `Updated ${new Date().toLocaleTimeString()}.`, 'success');
  }

  function renderBusinessPerformance(analytics) {
    if (!elements.kpiGrid) return;
    const summary = analytics?.summary || null;
    const hasData = Boolean(summary);

    elements.kpiGrid.replaceChildren();
    if (elements.insightGrid) elements.insightGrid.replaceChildren();
    if (elements.focusGrid) elements.focusGrid.replaceChildren();
    if (elements.categoryChart) elements.categoryChart.replaceChildren();
    if (elements.productChart) elements.productChart.replaceChildren();
    if (elements.trendChart) elements.trendChart.replaceChildren();

    if (elements.performanceEmpty) elements.performanceEmpty.hidden = hasData;
    if (elements.performanceCharts) elements.performanceCharts.hidden = !hasData;

    if (!hasData) {
      if (elements.trendChart) elements.trendChart.append(makeElement('p', 'card-copy', 'No trend data yet.'));
      if (elements.insightGrid) {
        elements.insightGrid.append(makeElement('p', 'card-copy', 'Detected insights appear after structured data is ingested.'));
      }
      if (elements.focusGrid) {
        elements.focusGrid.append(makeElement('p', 'card-copy', 'Suggested focus areas appear after structured data is ingested.'));
      }
      return;
    }

    const kpis = [
      ['Revenue', formatMetric(summary.revenue)],
      ['Profit', formatMetric(summary.profit)],
      ['Orders', formatMetric(summary.orders)],
      ['Average order value', formatMetric(summary.averageOrderValue)],
      ['Profit margin', summary.marginPercent === null || summary.marginPercent === undefined ? '—' : `${formatMetric(summary.marginPercent)}%`],
      ['Products', formatMetric(summary.products)],
      ['Customers', formatMetric(summary.customers)],
      ['Categories', formatMetric(summary.categories)]
    ];
    for (const [label, value] of kpis) {
      elements.kpiGrid.append(kpiCard(label, value, summary.datasetName));
    }

    renderBreakdownChart(elements.categoryChart, analytics.topCategories, 'No category column detected in this dataset.');
    renderBreakdownChart(elements.productChart, analytics.topProducts, 'No product column detected in this dataset.');
    renderTrendChart(elements.trendChart, Array.isArray(analytics.trends) ? analytics.trends : []);
    renderInsightCards(Array.isArray(analytics.insights) ? analytics.insights : []);
    renderFocusCards(Array.isArray(analytics.suggestedFocus) ? analytics.suggestedFocus : []);
  }

  function formatMetric(value) {
    if (value === null || value === undefined) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return number.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }

  function kpiCard(label, value, hint) {
    const card = makeElement('div', 'kpi-card');
    card.append(
      makeElement('span', 'kpi-label', label),
      makeElement('strong', 'kpi-value', value)
    );
    if (hint) card.append(makeElement('span', 'kpi-hint', hint));
    return card;
  }

  function renderBreakdownChart(container, result, emptyMessage) {
    if (!container) return;
    container.replaceChildren();
    const rows = Array.isArray(result?.rows) ? result.rows : [];
    if (!rows.length) {
      container.append(makeElement('p', 'card-copy', emptyMessage));
      return;
    }
    const groupKey = result.groupBy || result.columns?.[0];
    const valueKey = ['revenue', 'profit', 'orders', 'quantity', 'rows', 'discount']
      .find((key) => Array.isArray(result.columns) && result.columns.includes(key))
      || result.columns?.[result.columns.length - 1];
    if (!groupKey || !valueKey) {
      container.append(makeElement('p', 'card-copy', emptyMessage));
      return;
    }
    const max = Math.max(1, ...rows.map((row) => Number(row[valueKey]) || 0));
    for (const row of rows) {
      const meta = [];
      if (valueKey !== 'profit' && row.profit !== undefined && row.profit !== null) {
        meta.push(`Profit ${formatMetric(row.profit)}`);
      }
      if (valueKey !== 'orders' && row.orders !== undefined && row.orders !== null) {
        meta.push(`Orders ${formatMetric(row.orders)}`);
      }
      container.append(chartRow(String(row[groupKey] ?? 'Unknown'), Number(row[valueKey]) || 0, max, meta.join(' · ')));
    }
  }

  function renderTrendChart(container, trends) {
    if (!container) return;
    container.replaceChildren();
    if (!trends.length) {
      container.append(makeElement('p', 'card-copy', 'No date column detected, so monthly trends are unavailable.'));
      return;
    }
    const max = Math.max(1, ...trends.map((point) => Number(point.revenue) || 0));
    for (const point of trends) {
      const value = Number(point.revenue) || 0;
      const column = makeElement('div', 'trend-column');
      column.title = `${point.period}: revenue ${formatMetric(point.revenue)}, profit ${formatMetric(point.profit)}, orders ${formatMetric(point.orders)}`;
      const barWrap = makeElement('div', 'trend-bar-wrap');
      const bar = makeElement('div', 'trend-bar');
      bar.style.height = `${Math.max(2, Math.round((value / max) * 100))}%`;
      barWrap.append(bar);
      column.append(
        makeElement('span', 'trend-value', formatMetric(point.revenue)),
        barWrap,
        makeElement('span', 'trend-label', point.period)
      );
      container.append(column);
    }
  }

  function renderInsightCards(insights) {
    if (!elements.insightGrid) return;
    elements.insightGrid.replaceChildren();
    if (!insights.length) {
      elements.insightGrid.append(makeElement('p', 'card-copy', 'No verified insights were detected in the current dataset.'));
      return;
    }
    for (const insight of insights) {
      const card = makeElement('div', 'card insight-card');
      const head = makeElement('div', 'card-head');
      head.append(
        makeElement('h3', null, insight.title),
        makeElement('span', 'pill pill--ok', 'Verified')
      );
      card.append(head);
      card.append(makeElement('p', 'card-copy', insight.detail));
      card.append(makeElement(
        'span',
        `pill ${insight.severity === 'warning' ? 'pill--warn' : insight.severity === 'positive' ? 'pill--ok' : 'pill--muted'}`,
        String(insight.kind || 'finding').replaceAll('_', ' ')
      ));
      if (insight.datasetName) card.append(makeElement('span', 'chart-meta', insight.datasetName));
      elements.insightGrid.append(card);
    }
  }

  function renderFocusCards(focusItems) {
    if (!elements.focusGrid) return;
    elements.focusGrid.replaceChildren();
    if (!focusItems.length) {
      elements.focusGrid.append(makeElement('p', 'card-copy', 'No suggestions yet.'));
      return;
    }
    for (const item of focusItems) {
      const card = makeElement('div', 'card focus-card');
      const head = makeElement('div', 'card-head');
      head.append(
        makeElement('h3', null, item.title),
        makeElement('span', 'pill pill--muted', 'Suggestion')
      );
      card.append(head);
      card.append(makeElement('p', 'card-copy', item.detail));
      if (Array.isArray(item.basedOn) && item.basedOn.length) {
        card.append(makeElement('span', 'chart-meta', `Based on verified finding${item.basedOn.length === 1 ? '' : 's'}: ${item.basedOn.join(', ')}`));
      }
      elements.focusGrid.append(card);
    }
  }

  function renderDashboardFolders(folders) {
    if (!elements.folderGrid) return;
    elements.folderGrid.replaceChildren();
    if (!folders.length) {
      elements.folderGrid.append(makeElement('p', 'card-copy', 'No uploaded files yet. Upload CSV, XLSX, PDF, DOCX or TXT files to create folders.'));
      return;
    }

    for (const folder of folders) {
      const card = dashboardCard(folder.name);
      const head = card.querySelector('.card-head');
      if (head) {
        head.append(makeElement(
          'span',
          `pill ${folder.indexedCount === folder.fileCount ? 'pill--ok' : 'pill--warn'}`,
          `${formatNumber(folder.fileCount)} files`
        ));
      }
      if (folder.description) card.append(makeElement('p', 'card-copy', folder.description));
      card.append(
        statRow('Indexed', `${formatNumber(folder.indexedCount)} / ${formatNumber(folder.fileCount)}`),
        statRow('Indexed chunks', formatNumber(folder.chunks)),
        statRow('Total size', formatBytes(folder.bytes))
      );

      const files = Array.isArray(folder.files) ? folder.files : [];
      const maxChunks = Math.max(1, ...files.map((file) => file.chunks || 0));
      for (const file of files) {
        const status = String(file.status || 'unknown');
        card.append(chartRow(
          file.name,
          file.chunks || 0,
          maxChunks,
          `${String(file.fileType || '').toUpperCase()} · ${status} · ${formatBytes(file.bytes)} · ${Math.round((file.shareOfFolder || 0) * 100)}% of folder`
        ));
      }
      elements.folderGrid.append(card);
    }
  }

  function formatNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString() : '0';
  }

  function formatBytes(value) {
    const bytes = Number(value);
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function chartRow(label, value, max, meta) {
    const row = makeElement('div', 'chart-row');
    const top = makeElement('div', 'chart-row-top');
    top.append(
      makeElement('span', 'chart-label', label),
      makeElement('strong', 'chart-value', formatNumber(value))
    );
    const track = makeElement('div', 'chart-track');
    const fill = makeElement('div', 'chart-fill');
    const width = max > 0 ? Math.max(2, Math.round((Number(value) / max) * 100)) : 0;
    fill.style.width = `${Math.min(100, width)}%`;
    track.append(fill);
    row.append(top, track);
    if (meta) row.append(makeElement('span', 'chart-meta', meta));
    return row;
  }

  function analyticsCard(title, subtitle) {
    const card = makeElement('section', 'card analytics-card');
    card.append(makeElement('h3', null, title));
    if (subtitle) card.append(makeElement('p', 'card-copy', subtitle));
    return card;
  }

  async function loadAnalytics() {
    setPanelStatus(elements.analyticsStatus, 'Loading analytics…');
    const data = await apiJson('/analytics');
    const totals = data.totals || {};
    const pinecone = data.pinecone || {};
    const categories = data.categories || {};

    elements.analyticsGrid.replaceChildren();

    const indexCard = analyticsCard('Pinecone index', 'Live record counts from the configured vector index.');
    indexCard.append(
      statRow('Index', pinecone.indexName || '—'),
      statRow('Indexed vectors', formatNumber(pinecone.totalRecordCount)),
      statRow('Dimensions', pinecone.dimension ?? '—'),
      statRow('Indexed knowledge chunks', formatNumber(totals.indexedKnowledgeChunks))
    );
    const namespaces = Array.isArray(pinecone.namespaces) ? pinecone.namespaces : [];
    if (namespaces.length) {
      for (const namespace of namespaces) {
        indexCard.append(statRow(`Namespace: ${namespace.name}`, formatNumber(namespace.recordCount)));
      }
    } else {
      indexCard.append(makeElement('p', 'card-copy', 'The index is empty; no vectors have been written yet.'));
    }

    const coverageCard = analyticsCard('Knowledge coverage', 'What is indexed and available to the assistant.');
    coverageCard.append(
      statRow('Uploaded files', `${formatNumber(totals.indexedFiles)} / ${formatNumber(totals.uploadedFiles)} indexed`),
      statRow('Business profile', totals.profileConfigured ? `${totals.profileCompleteness}% complete` : 'Not set up'),
      statRow('Active memories', `${formatNumber(totals.activeMemories)} / ${formatNumber(totals.memories)}`),
      statRow('Strategies generated', formatNumber(totals.strategies))
    );
    const reviewRow = makeElement('div', 'stat-row');
    reviewRow.append(
      makeElement('span', 'stat-label', 'Review queue'),
      makeElement('span', 'pill pill--warn', `${formatNumber(
        (categories.memoryStatus || []).find((item) => item.category === 'candidate')?.count
        + (categories.memoryStatus || []).find((item) => item.category === 'conflict')?.count
      )} memories`)
    );
    coverageCard.append(reviewRow);

    const sourceTypes = Array.isArray(categories.sourceType) ? categories.sourceType : [];
    const sourceMax = Math.max(1, ...sourceTypes.map((item) => item.chunks || 0));
    const sourceCard = analyticsCard('Knowledge by source', 'Indexed chunks per knowledge category.');
    for (const item of sourceTypes) {
      sourceCard.append(chartRow(
        item.category,
        item.chunks || 0,
        sourceMax,
        `${formatNumber(item.indexed)} of ${formatNumber(item.documents)} documented sources indexed`
      ));
    }

    const fileTypes = Array.isArray(categories.fileType) ? categories.fileType : [];
    const fileMax = Math.max(1, ...fileTypes.map((item) => item.chunks || 0));
    const fileTypeCard = analyticsCard('Uploaded files by type', 'Chunks indexed from each supported file format.');
    for (const item of fileTypes) {
      fileTypeCard.append(chartRow(
        item.category,
        item.chunks || 0,
        fileMax,
        `${formatNumber(item.documents)} files · ${formatNumber(item.indexed)} indexed`
      ));
    }

    const documentStatus = Array.isArray(categories.documentStatus) ? categories.documentStatus : [];
    const statusMax = Math.max(1, ...documentStatus.map((item) => item.count || 0));
    const statusCard = analyticsCard('Document status', 'Uploaded file lifecycle.');
    for (const item of documentStatus) {
      statusCard.append(chartRow(item.category, item.count || 0, statusMax));
    }

    const memoryCategories = Array.isArray(categories.memoryCategory) ? categories.memoryCategory : [];
    const memoryMax = Math.max(1, ...memoryCategories.map((item) => item.total || 0));
    const memoryCategoryCard = analyticsCard('Memories by category', 'Approved and pending business memories.');
    for (const item of memoryCategories) {
      memoryCategoryCard.append(chartRow(
        item.label || item.category,
        item.total || 0,
        memoryMax,
        `${formatNumber(item.active)} active · ${formatNumber(item.pending)} pending review`
      ));
    }

    const memoryStatuses = Array.isArray(categories.memoryStatus) ? categories.memoryStatus : [];
    const memoryStatusMax = Math.max(1, ...memoryStatuses.map((item) => item.count || 0));
    const memoryStatusCard = analyticsCard('Memory review state', 'Only active memories are retrievable.');
    for (const item of memoryStatuses) {
      memoryStatusCard.append(chartRow(
        String(item.category).replaceAll('_', ' '),
        item.count || 0,
        memoryStatusMax
      ));
    }

    const strategyCategories = Array.isArray(categories.strategyCategory) ? categories.strategyCategory : [];
    const strategyMax = Math.max(1, ...strategyCategories.map((item) => item.total || 0));
    const strategyCard = analyticsCard('Strategies by category', 'Evidence-backed recommendations produced so far.');
    for (const item of strategyCategories) {
      strategyCard.append(chartRow(
        item.label || item.category,
        item.total || 0,
        strategyMax,
        `${formatNumber(item.sufficient)} sufficient · ${formatNumber(item.insufficient)} insufficient`
      ));
    }

    const topDocuments = Array.isArray(data.topDocuments) ? data.topDocuments : [];
    const topMax = Math.max(1, ...topDocuments.map((item) => item.chunkCount || 0));
    const topCard = analyticsCard('Top indexed documents', 'Files contributing the most retrieval chunks.');
    if (!topDocuments.length) {
      topCard.append(makeElement('p', 'card-copy', 'No indexed files yet. Upload CSV or XLSX business data to populate this view.'));
    } else {
      for (const item of topDocuments) {
        topCard.append(chartRow(
          item.name,
          item.chunkCount || 0,
          topMax,
          `${String(item.fileType || '').toUpperCase()} · updated ${formatDate(item.updatedAt) || '—'}`
        ));
      }
    }

    elements.analyticsGrid.append(
      indexCard,
      coverageCard,
      sourceCard,
      fileTypeCard,
      statusCard,
      memoryCategoryCard,
      memoryStatusCard,
      strategyCard,
      topCard
    );
    setPanelStatus(elements.analyticsStatus,
      `Categories updated ${new Date().toLocaleTimeString()} from Pinecone and indexed records.`, 'success');
  }

  function fillProfileForm(data) {
    for (const [field] of PROFILE_FIELDS) {
      const input = elements.profileInputs[field];
      if (input) input.value = typeof data[field] === 'string' ? data[field] : '';
    }
  }

  function collectProfileForm() {
    const payload = {};
    for (const [field] of PROFILE_FIELDS) {
      payload[field] = elements.profileInputs[field]?.value ?? '';
    }
    return payload;
  }

  function renderProfileCompleteness(completeness) {
    const percent = Math.max(0, Math.min(100, completeness?.percentage ?? 0));
    elements.businessProgressBar.style.width = `${percent}%`;
    elements.businessProgressLabel.textContent = `${percent}% complete`;
    const missing = Array.isArray(completeness?.missingSections) ? completeness.missingSections : [];
    elements.businessMissing.textContent = missing.length
      ? `Missing: ${missing.map((item) => item.label).join(', ')}`
      : 'All sections completed.';
  }

  async function loadBusinessProfile() {
    setPanelStatus(elements.businessStatus, 'Loading profile…');
    const data = await apiJson('/business/profile');
    fillProfileForm(data.profile?.data || {});
    renderProfileCompleteness(data.completeness);
    setPanelStatus(
      elements.businessStatus,
      data.profile?.updatedAt ? `Last saved ${formatDate(data.profile.updatedAt)}.` : 'Profile not saved yet.'
    );
  }

  async function saveBusinessProfile() {
    setPanelStatus(elements.businessStatus, 'Saving profile…');
    const data = await apiJson('/business/profile', {
      method: 'PUT',
      body: JSON.stringify(collectProfileForm())
    });
    fillProfileForm(data.profile?.data || {});
    renderProfileCompleteness(data.completeness);
    const indexing = data.indexing || {};
    if (indexing.indexed) {
      setPanelStatus(elements.businessStatus, 'Profile saved and indexed as business knowledge.', 'success');
    } else {
      setPanelStatus(
        elements.businessStatus,
        `Profile saved, but indexing failed: ${indexing.error || 'unknown error'}`,
        'error'
      );
    }
    refreshStatus().catch(() => {});
  }

  async function deleteBusinessProfile() {
    if (!window.confirm('Delete the business profile and remove it from retrieval?')) return;
    setPanelStatus(elements.businessStatus, 'Deleting profile…');
    const data = await apiJson('/business/profile', { method: 'DELETE' });
    fillProfileForm(data.profile?.data || {});
    renderProfileCompleteness(data.completeness);
    setPanelStatus(elements.businessStatus, 'Profile deleted.', 'success');
    refreshStatus().catch(() => {});
  }

  function renderMemoryList(memories) {
    elements.memoryList.replaceChildren();
    if (!memories.length) {
      elements.memoryList.append(makeElement('p', 'card-copy', 'No memories match this filter.'));
      return;
    }

    for (const memory of memories) {
      const card = makeElement('article', 'card memory-card');
      const head = makeElement('div', 'card-head');
      const titleWrap = makeElement('div');
      titleWrap.append(
        makeElement('h3', null, memory.categoryLabel || stratLabel(memory.category)),
        makeElement('p', 'card-copy', memory.statement)
      );
      head.append(titleWrap, statusPill(memory.status));
      card.append(head);

      const meta = makeElement('div', 'card-meta');
      meta.append(
        makeElement('span', 'pill pill--muted', `confidence ${Math.round((memory.confidence ?? 0) * 100)}%`),
        makeElement('span', 'card-copy', `Updated ${formatDate(memory.updatedAt)}`)
      );
      if (memory.sourceConversationId) {
        meta.append(makeElement('span', 'card-copy', `Conversation ${memory.sourceConversationId.slice(0, 8)}`));
      }
      card.append(meta);

      const quotes = Array.isArray(memory.evidence)
        ? memory.evidence.filter((item) => item && (item.quote || item.conflictingMemoryId))
        : [];
      if (quotes.length) {
        const quoteList = makeElement('ul', 'quote-list');
        for (const item of quotes) {
          quoteList.append(makeElement('li', null,
            item.quote ? `“${item.quote}”` : `Conflicts with memory ${String(item.conflictingMemoryId).slice(0, 8)}`));
        }
        card.append(quoteList);
      }

      const actions = makeElement('div', 'card-actions');
      if (memory.status !== 'active') {
        actions.append(cardButton('Approve', () => memoryAction(memory, { status: 'active' }), 'button--primary'));
      }
      if (memory.status !== 'rejected') {
        actions.append(cardButton('Reject', () => memoryAction(memory, { status: 'rejected' })));
      }
      actions.append(cardButton('Edit', () => editMemory(memory)));
      actions.append(cardButton('Delete', () => deleteMemory(memory), 'button--danger'));
      card.append(actions);

      elements.memoryList.append(card);
    }
  }

  async function loadMemories() {
    const params = new URLSearchParams();
    const status = elements.memoryStatusFilter.value;
    if (status && status !== 'all') params.set('status', status);
    const category = elements.memoryCategoryFilter.value;
    if (category) params.set('category', category);

    setPanelStatus(elements.memoryStatus, 'Loading memories…');
    const data = await apiJson(`/memory${params.size ? `?${params.toString()}` : ''}`);

    if (!state.memoryCategoriesLoaded && Array.isArray(data.categories)) {
      for (const category of data.categories) {
        const option = makeElement('option', null, category.label);
        option.value = category.value;
        elements.memoryCategoryFilter.append(option);
      }
      state.memoryCategoriesLoaded = true;
    }

    const memories = Array.isArray(data.memories) ? data.memories : [];
    renderMemoryList(memories);
    setPanelStatus(elements.memoryStatus, `${memories.length} memor${memories.length === 1 ? 'y' : 'ies'}.`);
  }

  async function memoryAction(memory, patch) {
    setPanelStatus(elements.memoryStatus, 'Updating memory…');
    await apiJson(`/memory/${encodeURIComponent(memory.id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
    await loadMemories();
  }

  async function editMemory(memory) {
    const next = window.prompt('Edit memory statement', memory.statement || '');
    if (next === null) return;
    const statement = next.trim();
    if (!statement || statement === memory.statement) return;
    await memoryAction(memory, { statement });
  }

  async function deleteMemory(memory) {
    if (!window.confirm('Delete this memory and remove it from retrieval?')) return;
    setPanelStatus(elements.memoryStatus, 'Deleting memory…');
    await apiJson(`/memory/${encodeURIComponent(memory.id)}`, { method: 'DELETE' });
    await loadMemories();
  }

  function appendTextBlock(parent, title, value) {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      const items = value.filter((item) => item !== null && item !== undefined && String(item).trim());
      if (!items.length) return;
      parent.append(makeElement('h4', 'card-subtitle', title));
      const list = makeElement('ul', 'card-list-items');
      for (const item of items) {
        list.append(makeElement('li', null, typeof item === 'string' ? item : JSON.stringify(item)));
      }
      parent.append(list);
      return;
    }
    if (!String(value).trim()) return;
    parent.append(makeElement('h4', 'card-subtitle', title), makeElement('p', 'card-copy', value));
  }

  function renderStrategyCard(strategy) {
    const card = makeElement('article', 'card strategy-card');
    const head = makeElement('div', 'card-head');
    const titleWrap = makeElement('div');
    titleWrap.append(
      makeElement('h3', null, strategy.title),
      makeElement('p', 'card-copy', `${stratLabel(strategy.category)} · priority ${strategy.priority || '—'} · ${formatDate(strategy.createdAt)}`)
    );
    head.append(titleWrap, statusPill(strategy.evidenceStatus));
    card.append(head);

    if (strategy.evidenceStatus !== 'sufficient') {
      card.append(makeElement('p', 'card-copy', strategy.reasoning || 'Not enough evidence to generate a reliable strategy.'));
      appendTextBlock(card, 'Missing information', strategy.missingInformation);
      const insufficientActions = makeElement('div', 'card-actions');
      insufficientActions.append(cardButton('Delete', () => deleteStrategy(strategy), 'button--danger'));
      card.append(insufficientActions);
      return card;
    }

    appendTextBlock(card, 'Problem / opportunity', strategy.problemOpportunity);

    const evidence = Array.isArray(strategy.evidence) ? strategy.evidence : [];
    if (evidence.length) {
      card.append(makeElement('h4', 'card-subtitle', 'Evidence'));
      const list = makeElement('ul', 'card-list-items');
      for (const item of evidence) {
        const li = makeElement('li');
        li.append(makeElement('span', 'pill pill--muted', item.sourceId || 'source'));
        li.append(document.createTextNode(` ${item.claim || ''} `));
        if (item.documentName) li.append(makeElement('em', 'card-copy', `(${item.documentName})`));
        list.append(li);
      }
      card.append(list);
    }

    appendTextBlock(card, 'Reasoning', strategy.reasoning);

    const actions = Array.isArray(strategy.actions) ? strategy.actions : [];
    if (actions.length) {
      card.append(makeElement('h4', 'card-subtitle', 'Recommended actions'));
      const list = makeElement('ul', 'card-list-items');
      for (const action of actions) {
        if (typeof action === 'string') {
          list.append(makeElement('li', null, action));
        } else {
          const li = makeElement('li');
          li.append(makeElement('strong', null, action.title || 'Action'));
          if (action.description) li.append(document.createTextNode(` — ${action.description}`));
          if (action.priority) li.append(document.createTextNode(` [${action.priority}]`));
          list.append(li);
        }
      }
      card.append(list);
    }

    appendTextBlock(card, 'Expected outcome', strategy.expectedOutcome);
    appendTextBlock(card, 'Success metrics', strategy.successMetrics);
    appendTextBlock(card, 'Assumptions', strategy.assumptions);
    appendTextBlock(card, 'Risks', strategy.risks);
    appendTextBlock(card, 'Further information to strengthen this strategy', strategy.missingInformation);

    const actionsRow = makeElement('div', 'card-actions');
    actionsRow.append(cardButton('Delete', () => deleteStrategy(strategy), 'button--danger'));
    card.append(actionsRow);

    return card;
  }

  function renderStrategyList(strategies) {
    elements.strategyList.replaceChildren();
    if (!strategies.length) {
      elements.strategyList.append(makeElement('p', 'card-copy', 'No strategies generated yet. Choose a category and generate one.'));
      return;
    }
    for (const strategy of strategies) {
      elements.strategyList.append(renderStrategyCard(strategy));
    }
  }

  async function loadStrategies() {
    setPanelStatus(elements.strategyStatus, 'Loading strategies…');
    const data = await apiJson('/strategies');

    if (!state.strategyCategoriesLoaded && Array.isArray(data.categories)) {
      elements.strategyCategory.replaceChildren();
      for (const category of data.categories) {
        const option = makeElement('option', null, category.label);
        option.value = category.value;
        option.title = category.description || '';
        elements.strategyCategory.append(option);
      }
      state.strategyCategoriesLoaded = true;
    }

    const strategies = Array.isArray(data.strategies) ? data.strategies : [];
    renderStrategyList(strategies);
    setPanelStatus(elements.strategyStatus, `${strategies.length} saved strateg${strategies.length === 1 ? 'y' : 'ies'}.`);
  }

  async function generateStrategy() {
    const category = elements.strategyCategory.value;
    if (!category) return;
    const focus = elements.strategyFocus.value.trim();

    elements.strategyGenerate.disabled = true;
    setPanelStatus(elements.strategyStatus, 'Generating strategy… this can take up to a minute.');
    try {
      const data = await apiJson('/strategies/generate', {
        method: 'POST',
        body: JSON.stringify({ category, ...(focus ? { focus } : {}) })
      });
      const strategy = data.strategy || {};
      elements.strategyFocus.value = '';
      await loadStrategies();
      if (strategy.evidenceStatus === 'sufficient') {
        setPanelStatus(elements.strategyStatus, 'Strategy generated from grounded evidence.', 'success');
      } else {
        setPanelStatus(
          elements.strategyStatus,
          'Insufficient evidence. No recommendation was fabricated — see the missing information list.',
          'error'
        );
      }
      loadDashboard().catch(() => {});
    } finally {
      elements.strategyGenerate.disabled = false;
    }
  }

  async function deleteStrategy(strategy) {
    if (!window.confirm(`Delete strategy "${strategy.title}"?`)) return;
    await apiJson(`/strategies/${encodeURIComponent(strategy.id)}`, { method: 'DELETE' });
    await loadStrategies();
    loadDashboard().catch(() => {});
  }

  function scrollToBottom() {
    elements.messages.scrollTop = elements.messages.scrollHeight;
  }

  function createMessage(role) {
    const wrapper = document.createElement('article');
    wrapper.className = `message message--${role}`;

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = role === 'user' ? 'You' : 'K';

    const bubble = document.createElement('div');
    bubble.className = 'bubble';

    wrapper.append(avatar, bubble);
    elements.messages.append(wrapper);
    scrollToBottom();

    return { wrapper, bubble };
  }

  function addUserMessage(text) {
    const { bubble } = createMessage('user');
    bubble.textContent = text;
  }

  function cursorNode() {
    const cursor = document.createElement('span');
    cursor.className = 'cursor';
    cursor.setAttribute('aria-hidden', 'true');
    return cursor;
  }

  function addAssistantMessage() {
    const { wrapper, bubble } = createMessage('assistant');

    const content = document.createElement('div');
    content.className = 'message-content';

    const meta = document.createElement('div');
    meta.className = 'message-meta';
    meta.textContent = 'Thinking…';

    const sources = document.createElement('div');
    sources.className = 'sources';
    sources.hidden = true;

    bubble.append(content, meta, sources);

    return {
      wrapper,
      bubble,
      content,
      meta,
      sources,
      raw: '',
      sourceList: [],
      status: null,
      renderScheduled: false
    };
  }

  function renderMarkdown(raw) {
    const html = window.DOMPurify.sanitize(
      window.marked.parse(raw || '', { gfm: true, breaks: true })
    );
    const template = document.createElement('template');
    template.innerHTML = html;

    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);

    for (const node of textNodes) {
      const text = node.nodeValue || '';
      if (!/\[S\d+\]/.test(text)) continue;

      const fragment = document.createDocumentFragment();
      let lastIndex = 0;
      for (const match of text.matchAll(/\[S(\d+)\]/g)) {
        fragment.append(document.createTextNode(text.slice(lastIndex, match.index)));
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'citation';
        chip.dataset.source = match[1];
        chip.textContent = match[0];
        chip.setAttribute('aria-label', `Show source ${match[1]}`);
        fragment.append(chip);
        lastIndex = match.index + match[0].length;
      }
      fragment.append(document.createTextNode(text.slice(lastIndex)));
      node.parentNode.replaceChild(fragment, node);
    }

    return template.content;
  }

  function renderContent(view, streaming) {
    view.content.replaceChildren(renderMarkdown(view.raw));
    if (streaming) view.content.append(cursorNode());
    scrollToBottom();
  }

  function scheduleRender(view) {
    if (view.renderScheduled) return;
    view.renderScheduled = true;
    window.requestAnimationFrame(() => {
      view.renderScheduled = false;
      renderContent(view, true);
    });
  }

  function renderSources(view) {
    view.sources.replaceChildren();
    if (!view.sourceList.length) {
      view.sources.hidden = true;
      return;
    }

    const title = document.createElement('div');
    title.className = 'sources-title';
    title.textContent = 'Sources';
    view.sources.append(title);

    view.sourceList.forEach((source, index) => {
      const details = document.createElement('details');
      details.className = 'source';
      details.dataset.source = String(index + 1);

      const summary = document.createElement('summary');
      summary.textContent = `[S${index + 1}] ${source.documentName || 'Document'}`;
      if (source.pageNumber !== null && source.pageNumber !== undefined && source.pageNumber >= 0) {
        summary.append(document.createTextNode(` · page ${source.pageNumber}`));
      }
      if (typeof source.score === 'number') {
        const score = document.createElement('span');
        score.className = 'source-score';
        score.textContent = ` · ${Math.round(source.score * 100)}% match`;
        summary.append(score);
      }

      const excerpt = document.createElement('p');
      excerpt.className = 'source-excerpt';
      excerpt.textContent = source.excerpt || '';

      details.append(summary, excerpt);
      view.sources.append(details);
    });

    view.sources.hidden = false;
    scrollToBottom();
  }

  function setMeta(view, text, isError = false) {
    view.meta.textContent = text;
    view.meta.className = isError ? 'message-meta message-meta--error' : 'message-meta';
  }

  function metaForResult(data) {
    if (!data) return null;
    const intent = String(data.intent || 'RESPONSE').replaceAll('_', ' ').toLowerCase();
    if (data.abstained) {
      const reason = data.reason ? ` · ${String(data.reason).replaceAll('_', ' ').toLowerCase()}` : '';
      return `${intent} · no supported answer${reason}`;
    }
    const grounded = data.validation?.grounded ? 'grounded' : 'unverified';
    const conflicts = data.validation?.conflictDetected ? ' · conflict reported' : '';
    return `${intent} · ${grounded}${conflicts}`;
  }

  function handleEvent(event, view) {
    switch (event.type) {
      case 'start':
        state.requestId = event.requestId || null;
        break;
      case 'status':
        view.status = event.message || event.stage || '';
        setMeta(view, view.status);
        break;
      case 'token':
        view.raw += event.content || '';
        scheduleRender(view);
        break;
      case 'sources':
        view.sourceList = Array.isArray(event.sources) ? event.sources : [];
        renderSources(view);
        break;
      case 'complete': {
        const data = event.data || {};
        if (typeof data.answer === 'string' && data.answer) {
          view.raw = data.answer;
        }
        renderContent(view, false);
        setMeta(view, metaForResult(data) || 'Response complete');
        if (Array.isArray(data.sources) && !view.sourceList.length) {
          view.sourceList = data.sources;
          renderSources(view);
        }
        break;
      }
      case 'error': {
        const message = event.error?.message || 'The AI Engine reported an error.';
        view.raw += `\n\n⚠ ${message}`;
        renderContent(view, false);
        setMeta(view, 'Error', true);
        break;
      }
      default:
        break;
    }
  }

  async function consumeStream(body, view) {
    if (!body) throw new Error('The server returned no response stream.');

    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let sawEvent = false;

    function processLine(line) {
      const trimmed = line.trim();
      if (!trimmed) return;
      sawEvent = true;
      try {
        handleEvent(JSON.parse(trimmed), view);
      } catch {
        setMeta(view, 'Received an invalid streaming event', true);
      }
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) processLine(line);
    }
    processLine(buffer);

    if (!sawEvent) {
      setMeta(view, 'The server returned an empty response', true);
      view.raw = 'The server returned an empty response. Please try again.';
      renderContent(view, false);
    }
  }

  function setStreaming(streaming) {
    state.streaming = streaming;
    elements.input.disabled = streaming;
    elements.send.disabled = streaming;
    elements.stop.hidden = !streaming;
    elements.sendLabel.textContent = streaming ? 'Streaming…' : 'Send';
    if (!streaming) elements.input.focus();
  }

  async function sendMessage(text) {
    const message = text.trim();
    if (!message || state.streaming) return;

    setStreaming(true);
    elements.emptyState.hidden = true;
    state.requestId = null;
    state.controller = new AbortController();
    addUserMessage(message);
    const view = addAssistantMessage();

    try {
      const response = await fetch(`${API_BASE}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          ...(state.conversationId ? { conversationId: state.conversationId } : {})
        }),
        signal: state.controller.signal
      });

      const conversationId = response.headers.get('X-Conversation-ID');
      if (conversationId) {
        state.conversationId = conversationId;
        sessionStorage.setItem(STORAGE_KEY, conversationId);
      }

      if (!response.ok) {
        let detail = `Request failed with status ${response.status}`;
        try {
          const payload = await response.json();
          detail = payload.error?.message || detail;
        } catch {
          // Keep the generic error message when the body is not JSON.
        }
        view.raw = `⚠ ${detail}`;
        renderContent(view, false);
        setMeta(view, 'Error', true);
        return;
      }

      await consumeStream(response.body, view);
    } catch (error) {
      const aborted = error?.name === 'AbortError';
      const messageText = aborted
        ? 'Response stopped.'
        : `⚠ ${error?.message || 'The request could not be completed.'}`;
      if (aborted) {
        setMeta(view, 'Stopped', true);
        if (!view.raw) view.raw = messageText;
        renderContent(view, false);
      } else {
        view.raw += (view.raw ? '\n\n' : '') + messageText;
        renderContent(view, false);
        setMeta(view, 'Connection error', true);
      }
    } finally {
      state.controller = null;
      setStreaming(false);
      refreshStatus().catch(() => {});
      loadHistory().catch(() => {});
    }
  }

  function resetConversation() {
    if (state.controller) state.controller.abort();
    state.conversationId = null;
    state.requestId = null;
    sessionStorage.removeItem(STORAGE_KEY);

    clearMessages();
    elements.emptyState.hidden = false;
    elements.input.value = '';
    autoResize();
    elements.input.focus();
    scrollToBottom();
    loadHistory().catch(() => {});
  }

  function autoResize() {
    elements.input.style.height = 'auto';
    elements.input.style.height = `${Math.min(elements.input.scrollHeight, 160)}px`;
  }

  elements.form.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage(elements.input.value);
    elements.input.value = '';
    autoResize();
  });

  elements.input.addEventListener('input', autoResize);
  elements.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage(elements.input.value);
      elements.input.value = '';
      autoResize();
    }
  });

  elements.stop.addEventListener('click', () => {
    state.controller?.abort();
  });

  elements.newChat.addEventListener('click', resetConversation);
  elements.bannerRetry.addEventListener('click', () => refreshStatus().catch(() => {}));

  elements.emptyState.addEventListener('click', (event) => {
    const button = event.target.closest('[data-suggestion]');
    if (!button) return;
    sendMessage(button.dataset.suggestion);
  });

  elements.messages.addEventListener('click', (event) => {
    const chip = event.target.closest('.citation');
    if (!chip) return;
    const source = elements.messages.querySelector(`.source[data-source="${chip.dataset.source}"]`);
    if (!source) return;
    source.open = true;
    source.classList.add('source--highlight');
    source.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    window.setTimeout(() => source.classList.remove('source--highlight'), 1800);
  });

  if (elements.openSettings) elements.openSettings.addEventListener('click', openSettings);
  if (elements.closeSettings) elements.closeSettings.addEventListener('click', closeSettings);
  if (elements.settingsBackdrop) elements.settingsBackdrop.addEventListener('click', closeSettings);
  if (elements.settingsSave) elements.settingsSave.addEventListener('click', () => {
    saveSettings().catch((err) => setPanelStatus(elements.settingsStatus, err.message || 'Failed to save settings', 'error'));
  });
  if (elements.settingsReset) elements.settingsReset.addEventListener('click', () => {
    resetSettings().catch((err) => setPanelStatus(elements.settingsStatus, err.message || 'Failed to reset settings', 'error'));
  });
  if (elements.kbSync) elements.kbSync.addEventListener('click', () => {
    syncKnowledgeBase().catch((err) => setPanelStatus(elements.kbStatus, err.message || 'Sync failed', 'error'));
  });
  if (elements.kbUpload) elements.kbUpload.addEventListener('change', async (event) => {
    const files = event.target.files ? [...event.target.files] : [];
    if (!files.length) return;
    try {
      await uploadFiles(files);
    } catch (err) {
      setPanelStatus(elements.kbStatus, err.message || 'Upload failed', 'error');
    } finally {
      event.target.value = '';
    }
  });

  if (elements.kbDrop) {
    const setDropActive = (active) => elements.kbDrop.classList.toggle('dropzone--active', active);
    for (const type of ['dragenter', 'dragover']) {
      elements.kbDrop.addEventListener(type, (event) => {
        event.preventDefault();
        setDropActive(true);
      });
    }
    for (const type of ['dragleave', 'dragend']) {
      elements.kbDrop.addEventListener(type, () => setDropActive(false));
    }
    elements.kbDrop.addEventListener('drop', async (event) => {
      event.preventDefault();
      setDropActive(false);
      const files = event.dataTransfer?.files ? [...event.dataTransfer.files] : [];
      if (!files.length) return;
      try {
        await uploadFiles(files);
      } catch (err) {
        setPanelStatus(elements.kbStatus, err.message || 'Upload failed', 'error');
      }
    });
  }

  for (const button of elements.navButtons) {
    button.addEventListener('click', () => setView(button.dataset.view));
  }

  if (elements.dashboardRefresh) {
    elements.dashboardRefresh.addEventListener('click', () => {
      loadDashboard().catch((err) => setPanelStatus(elements.dashboardStatus, err.message || 'Failed to load dashboard', 'error'));
    });
  }

  if (elements.analyticsRefresh) {
    elements.analyticsRefresh.addEventListener('click', () => {
      loadAnalytics().catch((err) => setPanelStatus(elements.analyticsStatus, err.message || 'Failed to load analytics', 'error'));
    });
  }

  if (elements.businessSave) {
    elements.businessSave.addEventListener('click', () => {
      saveBusinessProfile().catch((err) => setPanelStatus(elements.businessStatus, err.message || 'Failed to save profile', 'error'));
    });
  }
  if (elements.businessDelete) {
    elements.businessDelete.addEventListener('click', () => {
      deleteBusinessProfile().catch((err) => setPanelStatus(elements.businessStatus, err.message || 'Failed to delete profile', 'error'));
    });
  }
  if (elements.businessForm) {
    elements.businessForm.addEventListener('submit', (event) => event.preventDefault());
  }

  if (elements.memoryRefresh) {
    elements.memoryRefresh.addEventListener('click', () => {
      loadMemories().catch((err) => setPanelStatus(elements.memoryStatus, err.message || 'Failed to load memories', 'error'));
    });
  }
  if (elements.memoryStatusFilter) {
    elements.memoryStatusFilter.addEventListener('change', () => {
      loadMemories().catch((err) => setPanelStatus(elements.memoryStatus, err.message || 'Failed to load memories', 'error'));
    });
  }
  if (elements.memoryCategoryFilter) {
    elements.memoryCategoryFilter.addEventListener('change', () => {
      loadMemories().catch((err) => setPanelStatus(elements.memoryStatus, err.message || 'Failed to load memories', 'error'));
    });
  }

  if (elements.strategyRefresh) {
    elements.strategyRefresh.addEventListener('click', () => {
      loadStrategies().catch((err) => setPanelStatus(elements.strategyStatus, err.message || 'Failed to load strategies', 'error'));
    });
  }
  if (elements.strategyGenerate) {
    elements.strategyGenerate.addEventListener('click', () => {
      generateStrategy().catch((err) => {
        setPanelStatus(elements.strategyStatus, err.message || 'Failed to generate strategy', 'error');
        elements.strategyGenerate.disabled = false;
      });
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && elements.settingsModal && !elements.settingsModal.hidden) closeSettings();
    if (event.key === 'Escape') closeHistoryMenus();
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.history-menu-wrap')) closeHistoryMenus();
  });
  elements.historyList.addEventListener('scroll', () => closeHistoryMenus());

  refreshStatus().catch(() => {
    setStatus('error', 'Backend offline');
    showBanner('Cannot reach the backend. Start the backend service on port 4000.');
  });
  loadHistory().catch(() => {});
  if (state.conversationId) {
    loadConversation(state.conversationId).catch(() => {
      // If the stored conversation no longer exists, start fresh.
      state.conversationId = null;
      sessionStorage.removeItem(STORAGE_KEY);
      clearMessages();
      elements.emptyState.hidden = false;
      loadHistory().catch(() => {});
    });
  }
  window.setInterval(() => refreshStatus().catch(() => {}), 30000);
  autoResize();
  elements.input.focus();
})();
