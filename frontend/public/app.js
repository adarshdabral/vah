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
    settingStrictGrounding: document.getElementById('setting-strictGrounding')
  };

  const state = {
    conversationId: sessionStorage.getItem(STORAGE_KEY) || null,
    streaming: false,
    controller: null,
    requestId: null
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
    elements.settingSimilarityThreshold.value = settings.similarityThreshold ?? 0.65;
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
    elements.settingSimilarityThreshold.value = settings.similarityThreshold ?? 0.65;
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

  async function uploadDocument(file) {
    setPanelStatus(elements.kbStatus, `Uploading ${file.name}...`);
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

    const response = await fetch(`${API_BASE}/documents/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: file.name, contentBase64 })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || 'Upload failed');
    setPanelStatus(elements.kbStatus, `Uploaded ${file.name}. Indexing/sync complete.`, 'success');
    await loadKnowledgeBase();
    await refreshStatus();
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
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      await uploadDocument(file);
    } catch (err) {
      setPanelStatus(elements.kbStatus, err.message || 'Upload failed', 'error');
    } finally {
      event.target.value = '';
    }
  });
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
