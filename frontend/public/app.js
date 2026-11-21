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
    bannerRetry: document.getElementById('banner-retry')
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
    }
  }

  function resetConversation() {
    if (state.controller) state.controller.abort();
    state.conversationId = null;
    state.requestId = null;
    sessionStorage.removeItem(STORAGE_KEY);

    for (const node of [...elements.messages.children]) {
      if (node !== elements.emptyState) node.remove();
    }
    elements.emptyState.hidden = false;
    elements.input.value = '';
    autoResize();
    elements.input.focus();
    scrollToBottom();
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

  refreshStatus().catch(() => {
    setStatus('error', 'Backend offline');
    showBanner('Cannot reach the backend. Start the backend service on port 4000.');
  });
  window.setInterval(() => refreshStatus().catch(() => {}), 30000);
  autoResize();
  elements.input.focus();
})();
