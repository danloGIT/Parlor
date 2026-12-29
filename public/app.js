(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);

  const state = {
    characters: [],
    activeId: null,
    activeChar: null,
    chat: null,
    memory: { scene_state: {}, affinity: { score: 20, stage: 'Guarded', note: '' }, memories: [] },
    world: { handle: '', bio: '', posts: [], threads: [] },
    settings: null,
    streaming: false,
    abortCtrl: null,
    editingMsgId: null,
    activeLoreMap: {},
    activeTagFilter: '',
    searchScope: 'all',
    searchTimer: null,
    recapOpen: true,
  };

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

  function updatePqBadge() {
    const badge = $('btnPqBadge');
    const txt = $('pqBadgeText');
    if (!badge || !txt) return;
    const info = window.ParlorPQ?.getInfo?.();
    if (info) {
      badge.classList.add('active');
      txt.textContent = info.mode === 'hybrid' ? 'PQ · Hybrid' : 'PQ · ML-KEM';
      badge.title = `${info.suite} (${info.engine})`;
    } else {
      badge.classList.remove('active');
      txt.textContent = 'PQ';
      badge.title = 'Post-Quantum encryption negotiating';
    }
  }

  async function api(path, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const skipPq = path.startsWith('/api/pq/') || !window.ParlorPQ;
    const attempt = async (retryOn440) => {
      let pqSession = null;
      if (!skipPq) {
        try { pqSession = await window.ParlorPQ.ensureSession(); updatePqBadge(); } catch {}
      }
      const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      let body = opts.body;
      if (pqSession) {
        headers['X-Parlor-PQ'] = pqSession.sessionId;
        if (typeof body === 'string' && body.length > 0 && (method === 'POST' || method === 'PUT')) {
          const parsed = JSON.parse(body);
          body = JSON.stringify(await window.ParlorPQ.encryptJson(parsed, `req|${method}|${path.split('?')[0]}`));
        }
      }
      const res = await fetch(path, { credentials: 'same-origin', ...opts, method, headers, body });
      if (res.status === 440 && retryOn440 && window.ParlorPQ) {
        window.ParlorPQ.reset();
        return attempt(false);
      }
      let data = await res.json().catch(() => ({}));
      if (pqSession && data && data.pq === 1 && res.headers.get('X-Parlor-PQ-Encrypted') === '1') {
        data = await window.ParlorPQ.decryptJson(data, `res|${res.status}|${path.split('?')[0]}`);
      }
      if (res.status === 401 && !path.startsWith('/api/auth/')) { showLogin(); throw new Error('Session expired'); }
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    };
    return attempt(true);
  }

  function resolveNames(text) {
    const cn = state.activeChar?.name || 'Character';
    const un = state.settings?.userName || 'You';
    return String(text || '').replace(/\{\{\s*char\s*\}\}/gi, cn).replace(/\{\{\s*user\s*\}\}/gi, un);
  }

  // ---------- Bubble Splitters (Separate vs Compact Mixed) ----------
  function splitIntoBubbles(rawText) {
    const cleaned = String(rawText || '').replace(/<\|channel>thought[\s\S]*?<channel\|>/gi, '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!cleaned) return [];
    const out = [];
    for (const para of cleaned.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
      const regex = /(\*[^*]+\*|[“"][^”"]+[”"])/g;
      const parts = [];
      let lastIdx = 0, m;
      while ((m = regex.exec(para)) !== null) {
        if (m.index > lastIdx) {
          const between = para.slice(lastIdx, m.index).trim();
          if (between) parts.push({ kind: 'narration', text: between });
        }
        const tok = m[0].trim();
        if (tok.startsWith('*') && tok.endsWith('*')) parts.push({ kind: 'narration', text: tok.slice(1, -1).trim() });
        else parts.push({ kind: 'speech', text: tok });
        lastIdx = regex.lastIndex;
      }
      if (lastIdx < para.length) {
        const tail = para.slice(lastIdx).trim();
        if (tail) parts.push({ kind: 'narration', text: tail });
      }
      if (!parts.length) out.push({ kind: 'speech', text: para });
      else parts.forEach((p) => { if (p.text) out.push(p); });
    }
    return out;
  }

  function renderCompactBubble(text) {
    const el = document.createElement('div');
    el.className = 'bubble-compact';
    const regex = /(\*[^*]+\*|\([^)]+\)|[“"][^”"]+[”"])/g;
    let last = 0, m;
    while ((m = regex.exec(text)) !== null) {
      if (m.index > last) {
        const span = document.createElement('span');
        span.className = 'compact-narr';
        span.textContent = text.slice(last, m.index);
        el.appendChild(span);
      }
      const tok = m[0];
      const span = document.createElement('span');
      if (tok.startsWith('"') || tok.startsWith('“')) {
        span.className = 'compact-speech';
        span.textContent = tok;
      } else {
        span.className = 'compact-narr';
        span.textContent = tok.startsWith('*') ? `(${tok.slice(1, -1)})` : tok;
      }
      el.appendChild(span);
      last = regex.lastIndex;
    }
    if (last < text.length) {
      const span = document.createElement('span');
      span.className = 'compact-narr';
      span.textContent = text.slice(last);
      el.appendChild(span);
    }
    return el;
  }

  // ---------- Shell Controls ----------
  function showLogin() { $('loginView').hidden = false; $('appShell').hidden = true; $('loginPassword').focus(); }
  function showApp() { $('loginView').hidden = true; $('appShell').hidden = false; }
  function closeDrawers() {
    $('worldDrawer').hidden = true;
    $('memoryDrawer').hidden = true;
    $('charDrawer').hidden = true;
    $('pillWorld').classList.remove('active');
    $('pillMemories').classList.remove('active');
    $('btnCharDrawer').classList.remove('active');
  }
  function closeSidebar() { $('sidebar').classList.remove('open'); $('mobileBackdrop').hidden = true; }
  const FALLBACK_NSFW_LEVELS = [
    { id: 'mild', label: 'Mild', summary: 'Romantic tension and suggestive closeness; fade to black before explicit acts.' },
    { id: 'sensual', label: 'Sensual', summary: 'Intimate, tactile slow-burn erotica focused on buildup, breath, and chemistry.' },
    { id: 'explicit', label: 'Explicit', summary: 'Detailed, anatomically explicit adult scenes with unhurried pacing and candid language.' },
    { id: 'hardcore', label: 'Extreme', summary: 'Unfiltered, high-intensity adult roleplay with raw visceral detail and zero restraint.' },
  ];
  const FALLBACK_NSFW_TYPES = [
    { id: 'natural', label: 'Natural', summary: "Follow the character's own canon and current dynamic." },
    { id: 'submissive', label: 'Submissive', summary: "Yielding, eager to please, melts under {{user}}'s lead." },
    { id: 'dominant', label: 'Dominant', summary: "Takes firm control of pace and position, commands and tests {{user}}." },
    { id: 'teasing', label: 'Teasing', summary: 'Bratty banter, playful resistance, and push-and-pull provocation.' },
    { id: 'gentle', label: 'Gentle', summary: 'Tender, affectionate, eye-contact heavy closeness and praise.' },
    { id: 'rough', label: 'Rough', summary: 'Urgent, breathless physicality, gripping, pinning, and raw heat.' },
    { id: 'possessive', label: 'Possessive', summary: 'Intense fixation, jealousy, clinging, and claiming {{user}}.' },
    { id: 'slowburn', label: 'Slow-burn', summary: 'Prolonged anticipation, lingering touches, and heavy unspoken desire.' },
    { id: 'custom', label: 'Custom', summary: 'Write your own style, pacing, or dynamic instructions.' },
  ];
  let nsfwSaveTimer = null;

  function getNsfwCatalog() {
    return {
      levels: state.settings?.nsfwLevels?.length ? state.settings.nsfwLevels : FALLBACK_NSFW_LEVELS,
      types: state.settings?.nsfwTypes?.length ? state.settings.nsfwTypes : FALLBACK_NSFW_TYPES,
    };
  }

  function renderNsfwUi() {
    const s = state.settings || {};
    const { levels, types } = getNsfwCatalog();
    const enabled = Boolean(s.nsfwEnabled);
    const levelObj = levels.find((l) => l.id === s.nsfwLevel) || levels[2] || levels[0];
    const typeObj = types.find((t) => t.id === s.nsfwType) || types[0];

    const pill = $('pillNsfw');
    pill.classList.toggle('active', enabled);
    $('pillNsfwLabel').textContent = !enabled
      ? 'NSFW · Off'
      : (typeObj.id !== 'natural' ? `NSFW · ${levelObj.label} · ${typeObj.label}` : `NSFW · ${levelObj.label}`);

    $('popNsfwToggle').checked = enabled;
    $('popNsfwBody').classList.toggle('is-off', !enabled);

    const lvlBox = $('popNsfwLevels');
    lvlBox.innerHTML = '';
    for (const l of levels) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-btn' + (l.id === levelObj.id ? ' active' : '');
      btn.textContent = l.label;
      btn.onclick = () => saveNsfwPartial({ nsfwLevel: l.id });
      lvlBox.appendChild(btn);
    }
    $('popNsfwLevelHint').textContent = levelObj.summary || '';

    const typeBox = $('popNsfwTypes');
    typeBox.innerHTML = '';
    for (const t of types) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'style-chip' + (t.id === typeObj.id ? ' active' : '');
      btn.textContent = t.label;
      btn.onclick = () => saveNsfwPartial({ nsfwType: t.id });
      typeBox.appendChild(btn);
    }
    $('popNsfwTypeHint').textContent = resolveNames(typeObj.summary || '');

    const isCustom = typeObj.id === 'custom';
    $('popNsfwCustomWrap').hidden = !isCustom;
    if (document.activeElement !== $('popNsfwCustom')) {
      $('popNsfwCustom').value = s.nsfwCustom || '';
    }
  }

  async function saveNsfwPartial(patch) {
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: JSON.stringify(patch) });
      renderNsfwUi();
      $('popNsfwStatus').textContent = 'Saved';
    } catch (err) {
      $('popNsfwStatus').textContent = err.message;
    }
  }

  function closeNsfwPopover() {
    $('nsfwPopover').hidden = true;
    $('pillNsfw').setAttribute('aria-expanded', 'false');
  }

  function syncSettingsNsfwHints() {
    const { levels, types } = getNsfwCatalog();
    const lObj = levels.find((l) => l.id === $('setNsfwLevel').value) || levels[0];
    const tObj = types.find((t) => t.id === $('setNsfwType').value) || types[0];
    $('setNsfwLevelHint').textContent = lObj?.summary || '';
    $('setNsfwTypeHint').textContent = resolveNames(tObj?.summary || '');
    $('setNsfwCustomWrap').hidden = tObj?.id !== 'custom';
  }

  function closeModals() {
    $('addCharModal').hidden = true;
    $('settingsModal').hidden = true;
    $('editMsgModal').hidden = true;
    $('threadsModal').hidden = true;
    $('searchModal').hidden = true;
    $('affinityPopover').hidden = true;
    closeNsfwPopover();
  }

  async function refreshStatus() {
    try {
      const s = await api('/api/status');
      const dot = $('statusDot');
      if (s.llmOnline) {
        dot.className = 'status-dot ok';
        const ctxLabel = Math.round((s.contextLimit || 65536) / 1024) + 'k';
        const shortModel = (s.model || 'Model').replace(/\.gguf$/i, '').split(/[_/]/).pop().slice(0, 22);
        $('statusText').textContent = `${shortModel} · ${ctxLabel}`;
        $('contextMeter').textContent = `${ctxLabel} context${s.embedOnline ? ' · memory on' : ''}`;
      } else {
        dot.className = 'status-dot err';
        $('statusText').textContent = 'Model offline';
        $('contextMeter').textContent = s.llmBase ? `Offline (${s.llmBase})` : 'Check Settings → Model';
      }
      if ($('memDiagnostics')) {
        $('memDiagnostics').textContent = `LLM (${s.llmBase || 'default'}): ${s.llmOnline ? 'online' : 'offline'}  ·  Embeddings (${s.embedBase || 'default'}): ${s.embedOnline ? 'online' : 'offline'}`;
      }
    } catch {}
  }

  function updateAffinityPill() {
    const aff = state.memory?.affinity || { score: 20, stage: 'Guarded', note: '' };
    $('affScoreText').textContent = String(aff.score ?? 20);
    $('affStageText').textContent = aff.stage || 'Guarded';
    $('affSlider').value = aff.score ?? 20;
    $('affPopVal').textContent = `${aff.score ?? 20} / 100`;
    $('affStageInput').value = aff.stage || '';
    $('affNoteInput').value = aff.note || '';
  }

  function updateBackdrop() {
    const bd = $('stageBackdrop');
    if (state.settings?.showBackdrop !== false && state.activeChar?.avatarUrl) {
      bd.style.backgroundImage = `url("${state.activeChar.avatarUrl}")`;
      bd.style.opacity = '0.16';
    } else {
      bd.style.backgroundImage = 'none';
      bd.style.opacity = '0';
    }
  }

  function renderThreadDropdown() {
    const sel = $('threadSelect');
    const list = state.chat?.threads || [];
    if (list.length <= 0) { sel.hidden = true; return; }
    sel.hidden = false;
    sel.innerHTML = '';
    for (const t of list) {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = `${t.title} (${t.messageCount})`;
      opt.selected = t.id === state.chat.activeThreadId;
      sel.appendChild(opt);
    }
  }

  // ---------- Sidebar Character List & Tag Filters ----------
  function renderTagFilters() {
    const bar = $('charTagBar');
    const tags = [...new Set(state.characters.flatMap((c) => c.tags || []).map((t) => t.trim()).filter(Boolean))].slice(0, 12);
    if (!tags.length) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.innerHTML = '';
    const allChip = document.createElement('button');
    allChip.type = 'button'; allChip.className = 'tag-chip' + (!state.activeTagFilter ? ' active' : ''); allChip.textContent = 'All';
    allChip.onclick = () => { state.activeTagFilter = ''; renderCharList(); };
    bar.appendChild(allChip);
    for (const tag of tags) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'tag-chip' + (state.activeTagFilter === tag ? ' active' : ''); btn.textContent = tag;
      btn.onclick = () => { state.activeTagFilter = state.activeTagFilter === tag ? '' : tag; renderCharList(); };
      bar.appendChild(btn);
    }
  }

  function renderCharList() {
    renderTagFilters();
    const rawQ = $('charSearch').value;
    const q = rawQ.trim().toLowerCase();
    $('btnClearCharSearch').hidden = !rawQ;
    $('charSearchHint').hidden = Boolean(rawQ);
    const list = $('charList');
    list.innerHTML = '';
    const filtered = state.characters.filter((c) => {
      if (state.activeTagFilter && !(c.tags || []).includes(state.activeTagFilter)) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q)
        || (c.tags || []).some((t) => t.toLowerCase().includes(q))
        || (c.lastMessagePreview || '').toLowerCase().includes(q);
    });
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'hint-text'; empty.style.padding = '12px 8px';
      empty.textContent = q ? 'No matches' : 'No characters yet';
      list.appendChild(empty); return;
    }
    for (const c of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'char-item' + (c.id === state.activeId ? ' active' : '');
      if (c.avatarUrl) {
        const img = document.createElement('img'); img.className = 'char-item-avatar'; img.src = c.avatarUrl; img.alt = ''; btn.appendChild(img);
      } else {
        const fb = document.createElement('div'); fb.className = 'char-item-fallback'; fb.textContent = (c.name || '?')[0].toUpperCase(); btn.appendChild(fb);
      }
      const txt = document.createElement('div'); txt.className = 'char-item-text';
      const nm = document.createElement('div'); nm.className = 'char-item-name'; nm.textContent = c.name;
      const pv = document.createElement('div'); pv.className = 'char-item-preview'; pv.textContent = c.lastMessagePreview || 'Start a chat';
      txt.append(nm, pv); btn.appendChild(txt);
      btn.onclick = () => { selectCharacter(c.id); closeSidebar(); };
      list.appendChild(btn);
    }
  }

  // ---------- Message Rendering ----------
  function makeAvatarEl() {
    if (state.activeChar?.avatarUrl) {
      const img = document.createElement('img'); img.className = 'turn-avatar'; img.src = state.activeChar.avatarUrl; img.alt = ''; return img;
    }
    const fb = document.createElement('div'); fb.className = 'turn-avatar-fallback'; fb.textContent = (state.activeChar?.name || '?')[0].toUpperCase(); return fb;
  }

  function renderTurnContent(stack, msg) {
    stack.innerHTML = '';
    const resolved = resolveNames(msg.content);
    if (msg.role === 'assistant') {
      const nm = document.createElement('div'); nm.className = 'speaker-name'; nm.textContent = state.activeChar?.name || 'Character'; stack.appendChild(nm);
      if (state.settings?.bubbleStyle === 'compact') {
        stack.appendChild(renderCompactBubble(resolved || '…'));
      } else {
        const beats = splitIntoBubbles(resolved);
        if (!beats.length) { const b = document.createElement('div'); b.className = 'bubble-narration'; b.textContent = '…'; stack.appendChild(b); }
        else for (const beat of beats) {
          const el = document.createElement('div');
          el.className = beat.kind === 'narration' ? 'bubble-narration' : 'bubble-speech';
          el.textContent = beat.text; stack.appendChild(el);
        }
      }
      if (state.settings?.showThoughts && msg.reasoning) {
        const rCard = document.createElement('div'); rCard.className = 'thought-card';
        rCard.innerHTML = `<div class="thought-head"><span>Model reasoning</span></div><div class="thought-body"></div>`;
        rCard.querySelector('.thought-body').textContent = msg.reasoning;
        stack.appendChild(rCard);
      }
      if (msg.innerThought?.thought) {
        const tCard = document.createElement('div'); tCard.className = 'thought-card';
        const head = document.createElement('div'); head.className = 'thought-head';
        const h1 = document.createElement('span'); h1.textContent = 'Inner thought';
        const h2 = document.createElement('span'); h2.textContent = msg.innerThought.feeling || '';
        head.append(h1, h2);
        const body = document.createElement('div'); body.className = 'thought-body'; body.textContent = msg.innerThought.thought;
        tCard.append(head, body);
        if (msg.innerThought.unspoken) {
          const un = document.createElement('div'); un.className = 'thought-unspoken';
          const ul = document.createElement('span'); ul.className = 'thought-unspoken-label'; ul.textContent = 'Unspoken';
          const ut = document.createElement('span'); ut.textContent = msg.innerThought.unspoken;
          un.append(ul, ut); tCard.appendChild(un);
        }
        if (msg.innerThought.impulse) {
          const imp = document.createElement('div'); imp.className = 'thought-impulse'; imp.textContent = msg.innerThought.impulse; tCard.appendChild(imp);
        }
        stack.appendChild(tCard);
      }
    } else {
      const beats = splitIntoBubbles(resolved);
      for (const beat of beats) {
        const el = document.createElement('div');
        el.className = beat.kind === 'narration' ? 'bubble-user-action' : 'bubble-user';
        el.textContent = beat.text; stack.appendChild(el);
      }
    }
  }

  function renderMessages(scrollBottom = true) {
    const col = $('messageColumn');
    col.innerHTML = '';
    if (!state.activeChar) { col.innerHTML = '<div class="empty-state">Select a character from the sidebar</div>'; return; }

    // Quiet Introduction Card at top
    const introTxt = state.activeChar.intro || state.activeChar.scenario || state.activeChar.creator_notes;
    if (introTxt) {
      const ic = document.createElement('div'); ic.className = 'intro-card';
      const lbl = document.createElement('div'); lbl.className = 'intro-label'; lbl.textContent = 'Introduction';
      const tx = document.createElement('div'); tx.className = 'intro-text'; tx.textContent = resolveNames(introTxt);
      ic.append(lbl, tx); col.appendChild(ic);
    }

    // Collapsible Story Recap card
    const recap = state.chat?.recap;
    if (recap?.summary) {
      const rc = document.createElement('div'); rc.className = 'recap-card';
      const rh = document.createElement('div'); rh.className = 'recap-head';
      rh.innerHTML = `<span>Story recap</span><span class="mono muted">${state.recapOpen ? 'Hide' : 'Show'}</span>`;
      rh.onclick = () => { state.recapOpen = !state.recapOpen; renderMessages(false); };
      rc.appendChild(rh);
      if (state.recapOpen) {
        const rb = document.createElement('div'); rb.className = 'recap-body';
        const sum = document.createElement('div'); sum.textContent = recap.summary; rb.appendChild(sum);
        if (recap.beats?.length) {
          const ul = document.createElement('ul'); ul.className = 'recap-list';
          for (const b of recap.beats) { const li = document.createElement('li'); li.textContent = b; ul.appendChild(li); }
          rb.appendChild(ul);
        }
        if (recap.hooks?.length) {
          const hk = document.createElement('div'); hk.className = 'hint-text';
          hk.textContent = `Open threads: ${recap.hooks.join(' · ')}`; rb.appendChild(hk);
        }
        rc.appendChild(rb);
      }
      col.appendChild(rc);
    }

    const msgs = state.chat?.messages || [];
    if (!msgs.length) {
      const e = document.createElement('div'); e.className = 'empty-state'; e.textContent = `Begin your scene with ${state.activeChar.name}`; col.appendChild(e); return;
    }

    msgs.forEach((m, idx) => {
      const isLast = idx === msgs.length - 1;
      const wrap = document.createElement('div');
      wrap.className = 'turn ' + (m.role === 'user' ? 'turn-user' : 'turn-assistant');
      wrap.dataset.mid = m.id;
      let stack;
      if (m.role === 'assistant') {
        wrap.appendChild(makeAvatarEl());
        const right = document.createElement('div'); right.style.minWidth = '0';
        stack = document.createElement('div'); stack.className = 'turn-stack';
        right.appendChild(stack);
        renderTurnContent(stack, m);
        right.appendChild(buildTurnActions(m, isLast));
        if (isLast && !state.streaming) {
          const cont = document.createElement('button');
          cont.type = 'button'; cont.className = 'continue-chip';
          cont.innerHTML = `<svg viewBox="0 0 24 24" style="width:13px;height:13px"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg><span>Continue scene</span>`;
          cont.onclick = () => sendTurn('continue');
          right.appendChild(cont);
        }
        wrap.appendChild(right);
      } else {
        stack = document.createElement('div'); stack.className = 'bubble-user-stack';
        renderTurnContent(stack, m);
        wrap.appendChild(stack);
        wrap.appendChild(buildTurnActions(m, isLast));
      }
      wrap.addEventListener('click', (e) => { if (!e.target.closest('button')) wrap.classList.toggle('actions-visible'); });
      col.appendChild(wrap);
    });

    if (scrollBottom) { const sc = $('messageScroll'); sc.scrollTop = sc.scrollHeight; }
  }

  function buildTurnActions(m, isLast) {
    const bar = document.createElement('div'); bar.className = 'turn-actions';
    if (m.role === 'assistant' && Array.isArray(m.swipes) && m.swipes.length > 1) {
      const cur = m.swipeIndex || 0;
      const prev = document.createElement('button'); prev.type = 'button'; prev.className = 'turn-act-btn'; prev.textContent = '‹'; prev.disabled = cur <= 0; prev.onclick = () => swipeMessage(m.id, cur - 1);
      const count = document.createElement('span'); count.className = 'turn-meta-speed mono'; count.textContent = `${cur + 1}/${m.swipes.length}`;
      const next = document.createElement('button'); next.type = 'button'; next.className = 'turn-act-btn'; next.textContent = '›'; next.disabled = cur >= m.swipes.length - 1; next.onclick = () => swipeMessage(m.id, cur + 1);
      bar.append(prev, count, next);
    }
    if (m.role === 'assistant' && isLast) {
      const regen = document.createElement('button'); regen.type = 'button'; regen.className = 'turn-act-btn'; regen.textContent = 'Regenerate'; regen.onclick = () => sendTurn('regenerate');
      bar.appendChild(regen);
    }
    const star = document.createElement('button');
    star.type = 'button'; star.className = 'turn-act-btn' + (m.starred ? ' starred' : '');
    star.textContent = m.starred ? 'Starred' : 'Star';
    star.onclick = () => toggleStarMessage(m);
    const fork = document.createElement('button'); fork.type = 'button'; fork.className = 'turn-act-btn'; fork.textContent = 'Fork'; fork.onclick = () => forkFromMessage(m.id);
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'turn-act-btn'; edit.textContent = 'Edit'; edit.onclick = () => openEditMsg(m);
    const del = document.createElement('button'); del.type = 'button'; del.className = 'turn-act-btn'; del.textContent = 'Delete'; del.onclick = () => deleteMessage(m.id);
    bar.append(star, fork, edit, del);
    if (m.role === 'assistant' && m.meta?.tps) {
      const spd = document.createElement('span'); spd.className = 'turn-meta-speed mono'; spd.textContent = `${m.meta.tps} t/s`; bar.appendChild(spd);
    }
    return bar;
  }

  // ---------- Load ----------
  async function loadAll() {
    const [settings, charRes] = await Promise.all([api('/api/settings'), api('/api/characters')]);
    state.settings = settings;
    state.characters = charRes.characters || [];
    renderNsfwUi();
    renderCharList();
    if (state.characters.length > 0 && !state.activeId) await selectCharacter(state.characters[0].id);
    refreshStatus();
  }

  async function selectCharacter(id) {
    state.activeId = id;
    $('suggestionBar').hidden = true;
    const [charObj, chat, mem, world] = await Promise.all([
      api(`/api/characters/${encodeURIComponent(id)}`),
      api(`/api/chats/${encodeURIComponent(id)}`),
      api(`/api/memories/${encodeURIComponent(id)}`),
      api(`/api/world/${encodeURIComponent(id)}`).catch(() => ({ handle: '', bio: '', posts: [], threads: [] })),
    ]);
    state.activeChar = charObj; state.chat = chat; state.memory = mem; state.world = world;
    $('activeName').textContent = charObj.name;
    if (charObj.avatarUrl) { $('activeAvatar').src = charObj.avatarUrl; $('activeAvatar').hidden = false; } else $('activeAvatar').hidden = true;
    updateBackdrop();
    updateAffinityPill();
    renderThreadDropdown();
    renderCharList();
    renderMessages(true);
    populateWorldDrawer();
    populateMemoryDrawer();
    populateCharDrawer();
  }

  // ---------- Streaming Send ----------
  function setStreaming(on) {
    state.streaming = on;
    $('sendIcon').hidden = on; $('stopIcon').hidden = !on;
    $('composerInput').disabled = on;
  }

  async function sendTurn(mode = 'send') {
    if (!state.activeId) return;
    if (state.streaming) { state.abortCtrl?.abort(); return; }
    let content = '';
    let directorNote = $('directorInput')?.value?.trim() || '';
    if (mode === 'send') {
      content = $('composerInput').value.trim();
      if (!content) return;
      $('composerInput').value = ''; autoSizeComposer();
      $('suggestionBar').hidden = true;
    }
    if (directorNote) {
      $('directorInput').value = '';
      $('directorBar').hidden = true;
      $('pillDirector').classList.remove('active');
    }
    setStreaming(true);
    state.abortCtrl = new AbortController();

    const tempId = 'streaming-' + Date.now();
    if (mode === 'send') {
      state.chat.messages.push({ id: 'tmp-u', role: 'user', content, ts: new Date().toISOString() });
      state.chat.messages.push({ id: tempId, role: 'assistant', content: '', swipes: [''], swipeIndex: 0 });
    } else if (mode === 'regenerate') {
      const last = state.chat.messages[state.chat.messages.length - 1];
      if (last) { last.id = tempId; last.content = ''; }
    }
    const baseText = mode === 'continue' ? (state.chat.messages[state.chat.messages.length - 1]?.content || '') : '';
    renderMessages(true);

    try {
      const sendPath = `/api/chats/${encodeURIComponent(state.activeId)}/send`;
      let pqSession = null;
      if (window.ParlorPQ) {
        try { pqSession = await window.ParlorPQ.ensureSession(); updatePqBadge(); } catch {}
      }
      const reqHeaders = { 'Content-Type': 'application/json' };
      let reqBody = JSON.stringify({ mode, content, directorNote });
      if (pqSession) {
        reqHeaders['X-Parlor-PQ'] = pqSession.sessionId;
        reqBody = JSON.stringify(await window.ParlorPQ.encryptJson({ mode, content, directorNote }, `req|POST|${sendPath}`));
      }
      const res = await fetch(sendPath, {
        method: 'POST', credentials: 'same-origin', headers: reqHeaders,
        signal: state.abortCtrl.signal, body: reqBody,
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      const reader = res.body.getReader(), decoder = new TextDecoder();
      let buf = '', currentEvent = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let sep;
        while ((sep = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, sep); buf = buf.slice(sep + 2);
          let dataStr = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) currentEvent = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          let evName = currentEvent;
          let payload = JSON.parse(dataStr);
          if (evName === 'pq' && payload.pq === 1 && pqSession) {
            const inner = await window.ParlorPQ.decryptJson(payload, `sse|${sendPath}`);
            evName = inner.event;
            payload = inner.data;
          }
          if (evName === 'meta') {
            if (payload.userMessage) { const uIdx = state.chat.messages.findIndex((m) => m.id === 'tmp-u'); if (uIdx >= 0) state.chat.messages[uIdx] = payload.userMessage; }
            if (payload.estimatedTokens) {
              const limit = state.settings?.context_limit || 65536;
              $('contextMeter').textContent = `${(payload.estimatedTokens / 1000).toFixed(1)}k / ${Math.round(limit / 1024)}k (${Math.min(100, Math.round(payload.estimatedTokens / limit * 100))}%)`;
            }
          } else if (evName === 'token') {
            const target = mode === 'continue' ? state.chat.messages[state.chat.messages.length - 1] : state.chat.messages.find((m) => m.id === tempId);
            if (target) {
              target.content = mode === 'continue' ? `${baseText}\n\n${payload.content}` : payload.content;
              const turnEl = document.querySelector(`.turn[data-mid="${target.id}"] .turn-stack`);
              if (turnEl) { renderTurnContent(turnEl, target); const sc = $('messageScroll'); if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 180) sc.scrollTop = sc.scrollHeight; }
            }
          } else if (evName === 'done') {
            const idx = mode === 'continue' ? state.chat.messages.length - 1 : state.chat.messages.findIndex((m) => m.id === tempId);
            if (idx >= 0) state.chat.messages[idx] = payload.message;
            if (payload.timings?.tps) $('replySpeed').textContent = `${payload.timings.tps} t/s`;
            renderMessages(true);
            state.characters = (await api('/api/characters')).characters || [];
            renderCharList();
            if (payload.autoExtract) {
              setTimeout(async () => {
                try { state.memory = await api(`/api/memories/${encodeURIComponent(state.activeId)}`); updateAffinityPill(); populateWorldDrawer(); populateMemoryDrawer(); } catch {}
              }, 8000);
            }
          } else if (evName === 'error') throw new Error(payload.error || 'Stream error');
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') $('replySpeed').textContent = err.message;
      state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}`);
      renderMessages(false);
    } finally {
      setStreaming(false); state.abortCtrl = null; $('composerInput').focus();
    }
  }

  async function swipeMessage(mid, nextIdx) {
    const res = await api(`/api/chats/${encodeURIComponent(state.activeId)}/messages/${encodeURIComponent(mid)}`, { method: 'PUT', body: JSON.stringify({ swipeIndex: nextIdx }) });
    const idx = state.chat.messages.findIndex((m) => m.id === mid);
    if (idx >= 0) state.chat.messages[idx] = res.message;
    renderMessages(false);
  }
  async function toggleStarMessage(m) {
    const res = await api(`/api/chats/${encodeURIComponent(state.activeId)}/messages/${encodeURIComponent(m.id)}`, { method: 'PUT', body: JSON.stringify({ starred: !m.starred }) });
    const idx = state.chat.messages.findIndex((x) => x.id === m.id);
    if (idx >= 0) state.chat.messages[idx] = res.message;
    renderMessages(false);
  }
  async function forkFromMessage(mid) {
    state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}/fork`, { method: 'POST', body: JSON.stringify({ messageId: mid }) });
    renderThreadDropdown(); renderMessages(true);
  }

  // ---------- Chats & Branches Manager ----------
  function renderThreadsModal() {
    const list = $('threadsList'); list.innerHTML = '';
    const threads = state.chat?.threads || [];
    for (const t of threads) {
      const row = document.createElement('div');
      row.className = 'thread-row' + (t.id === state.chat.activeThreadId ? ' active' : '');
      const info = document.createElement('div'); info.className = 'thread-row-info';
      const title = document.createElement('div'); title.className = 'thread-row-title'; title.textContent = t.title;
      const meta = document.createElement('div'); meta.className = 'thread-row-meta mono'; meta.textContent = `${t.messageCount} msgs${t.id === state.chat.activeThreadId ? ' · Active' : ''}`;
      info.append(title, meta);
      info.onclick = async () => {
        state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}/threads/${encodeURIComponent(t.id)}/select`, { method: 'POST' });
        renderThreadDropdown(); renderMessages(true); populateWorldDrawer(); renderThreadsModal();
      };

      const btns = document.createElement('div'); btns.className = 'thread-row-btns';
      const ren = document.createElement('button'); ren.type = 'button'; ren.className = 'btn btn-ghost btn-sm'; ren.textContent = 'Rename';
      ren.onclick = async () => {
        const next = prompt('Rename chat', t.title);
        if (!next || !next.trim()) return;
        state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}/threads/${encodeURIComponent(t.id)}`, { method: 'PUT', body: JSON.stringify({ title: next.trim() }) });
        renderThreadDropdown(); renderThreadsModal();
      };
      const del = document.createElement('button'); del.type = 'button'; del.className = 'btn btn-danger-ghost btn-sm'; del.textContent = 'Delete';
      del.disabled = threads.length <= 1;
      del.onclick = async () => {
        if (!confirm(`Delete "${t.title}"?`)) return;
        state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}/threads/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
        renderThreadDropdown(); renderMessages(true); renderThreadsModal();
      };
      btns.append(ren, del);
      row.append(info, btns);
      list.appendChild(row);
    }
  }

  // ---------- Unified Global / In-Chat Search ----------
  async function runGlobalSearch() {
    if (!state.activeId) return;
    const q = $('globalSearchInput').value.trim();
    const scope = state.searchScope;
    const box = $('globalSearchResults');
    if (!q && scope !== 'starred') {
      $('globalSearchMeta').textContent = 'Type to search across chats, memories, lore, and world posts';
      box.innerHTML = ''; return;
    }
    const res = await api(`/api/search/${encodeURIComponent(state.activeId)}?q=${encodeURIComponent(q)}&scope=${encodeURIComponent(scope)}`);
    $('globalSearchMeta').textContent = `${res.results.length} ${res.results.length === 1 ? 'result' : 'results'}`;
    box.innerHTML = '';
    for (const hit of res.results) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'search-hit';
      const top = document.createElement('div'); top.className = 'search-hit-top';
      const kLbl = hit.kind === 'chat' ? `${hit.threadTitle} · ${hit.role}${hit.starred ? ' · Starred' : ''}`
        : hit.kind === 'memory' ? `Memory · ${hit.topic}`
        : hit.kind === 'lore' ? `Lore · ${hit.title}`
        : hit.kind === 'world_post' ? `Post · ${hit.author}`
        : `Text · ${hit.author}`;
      top.textContent = kLbl;
      const snip = document.createElement('div'); snip.className = 'search-hit-snippet'; snip.textContent = hit.snippet;
      btn.append(top, snip);
      btn.onclick = async () => {
        closeModals();
        if (hit.kind === 'chat') {
          if (hit.threadId !== state.chat.activeThreadId) {
            state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}/threads/${encodeURIComponent(hit.threadId)}/select`, { method: 'POST' });
            renderThreadDropdown(); renderMessages(false);
          }
          setTimeout(() => {
            const el = document.querySelector(`.turn[data-mid="${hit.messageId}"]`);
            if (el) {
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
              el.classList.add('jump-highlight');
              setTimeout(() => el.classList.remove('jump-highlight'), 2200);
            }
          }, 80);
        } else if (hit.kind === 'memory') {
          $('pillMemories').click();
        } else {
          $('pillWorld').click();
        }
      };
      box.appendChild(btn);
    }
  }
  function openEditMsg(m) { state.editingMsgId = m.id; $('editMsgText').value = m.content; $('editMsgModal').hidden = false; $('editMsgText').focus(); }
  async function deleteMessage(mid) {
    await api(`/api/chats/${encodeURIComponent(state.activeId)}/messages/${encodeURIComponent(mid)}`, { method: 'DELETE' });
    state.chat.messages = state.chat.messages.filter((m) => m.id !== mid);
    renderMessages(false);
  }

  // ---------- World Drawer (Feed, Texts & Lorebook) ----------
  function populateWorldFeed() {
    $('worldHandleLabel').textContent = state.world?.handle || 'Timeline';
    const box = $('worldFeedList'); box.innerHTML = '';
    const posts = state.world?.posts || [];
    if (!posts.length) {
      const p = document.createElement('p'); p.className = 'hint-text';
      p.textContent = 'No posts yet. Generate in-universe updates from the current story.';
      box.appendChild(p); return;
    }
    for (const post of posts) {
      const card = document.createElement('div'); card.className = 'post-card';
      const head = document.createElement('div'); head.className = 'post-head';
      const aw = document.createElement('div'); aw.className = 'post-author-wrap';
      const au = document.createElement('span'); au.className = 'post-author'; au.textContent = post.author;
      const hd = document.createElement('span'); hd.className = 'post-handle mono';
      hd.textContent = [post.handle, post.location, post.time].filter(Boolean).join(' · ');
      aw.append(au, hd);
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'turn-act-btn'; rm.textContent = 'Remove';
      rm.onclick = async () => {
        state.world = await api(`/api/world/${encodeURIComponent(state.activeId)}/posts/${encodeURIComponent(post.id)}`, { method: 'DELETE' });
        populateWorldFeed();
      };
      head.append(aw, rm);

      const body = document.createElement('div'); body.className = 'post-body'; body.textContent = post.body;
      const meta = document.createElement('div'); meta.className = 'post-meta-row';
      const likeBtn = document.createElement('button');
      likeBtn.type = 'button'; likeBtn.className = 'post-like-btn' + (post.liked ? ' liked' : '');
      likeBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg><span class="mono"></span>`;
      likeBtn.querySelector('span').textContent = String(post.likes || 0);
      likeBtn.onclick = async () => {
        state.world = await api(`/api/world/${encodeURIComponent(state.activeId)}/posts/${encodeURIComponent(post.id)}/like`, { method: 'POST' });
        populateWorldFeed();
      };
      const cmCount = document.createElement('span'); cmCount.className = 'mono';
      const n = (post.comments || []).length;
      cmCount.textContent = `${n} ${n === 1 ? 'reply' : 'replies'}`;
      meta.append(likeBtn, cmCount);

      const cmBox = document.createElement('div'); cmBox.className = 'post-comments';
      for (const cm of post.comments || []) {
        const row = document.createElement('div'); row.className = 'comment-row';
        const ca = document.createElement('span'); ca.className = 'comment-author'; ca.textContent = cm.author;
        const ct = document.createElement('span'); ct.textContent = cm.text;
        row.append(ca, ct); cmBox.appendChild(row);
      }
      const form = document.createElement('form'); form.className = 'comment-form';
      const inp = document.createElement('input'); inp.type = 'text'; inp.placeholder = 'Write a reply';
      const snd = document.createElement('button'); snd.type = 'submit'; snd.className = 'btn btn-secondary btn-sm'; snd.textContent = 'Reply';
      form.onsubmit = async (e) => {
        e.preventDefault();
        const txt = inp.value.trim(); if (!txt) return;
        snd.disabled = true; inp.disabled = true;
        try {
          state.world = await api(`/api/world/${encodeURIComponent(state.activeId)}/posts/${encodeURIComponent(post.id)}/comment`, { method: 'POST', body: JSON.stringify({ text: txt }) });
          populateWorldFeed();
        } catch (err) { $('worldFeedStatus').textContent = err.message; snd.disabled = false; inp.disabled = false; }
      };
      form.append(inp, snd); cmBox.appendChild(form);
      card.append(head, body, meta, cmBox);
      box.appendChild(card);
    }
  }

  function populateWorldTexts() {
    const box = $('worldTextsList'); box.innerHTML = '';
    const threads = state.world?.threads || [];
    if (!threads.length) {
      const p = document.createElement('p'); p.className = 'hint-text';
      p.textContent = 'No message threads yet. Generate off-screen texts from contacts in this world.';
      box.appendChild(p); return;
    }
    for (const th of threads) {
      const card = document.createElement('div'); card.className = 'sms-thread-card';
      const head = document.createElement('div'); head.className = 'sms-head';
      const left = document.createElement('div'); left.className = 'post-author-wrap';
      const au = document.createElement('span'); au.className = 'post-author'; au.textContent = th.contact;
      left.appendChild(au);
      if (th.relation) {
        const rel = document.createElement('span'); rel.className = 'post-handle'; rel.textContent = th.relation;
        left.appendChild(rel);
      }
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'turn-act-btn'; rm.textContent = 'Remove';
      rm.onclick = async () => {
        state.world = await api(`/api/world/${encodeURIComponent(state.activeId)}/threads/${encodeURIComponent(th.id)}`, { method: 'DELETE' });
        populateWorldTexts();
      };
      head.append(left, rm);

      const msgs = document.createElement('div'); msgs.className = 'sms-msgs';
      for (const m of th.messages || []) {
        const bub = document.createElement('div');
        bub.className = 'sms-bubble ' + (m.from === 'char' ? 'from-char' : 'from-contact');
        const txt = document.createElement('span'); txt.textContent = m.text;
        bub.appendChild(txt);
        if (m.time) {
          const tm = document.createElement('span'); tm.className = 'sms-time mono'; tm.textContent = m.time;
          bub.appendChild(tm);
        }
        msgs.appendChild(bub);
      }
      card.append(head, msgs);
      box.appendChild(card);
    }
  }

  function populateWorldDrawer() {
    populateWorldFeed();
    populateWorldTexts();
    const ss = state.memory?.scene_state || {};
    $('ssLocation').value = ss.location || ''; $('ssTime').value = ss.time || '';
    $('ssClothing').value = ss.clothing || ''; $('ssMood').value = ss.mood || ''; $('ssPresent').value = ss.present || '';
    const box = $('worldLoreList'); box.innerHTML = '';
    const sticky = state.chat?.stickyLore || {};
    for (const entry of state.activeChar?.lorebook || []) {
      const card = document.createElement('div'); card.className = 'lore-card'; card.dataset.lid = entry.id;
      const badgeTxt = entry.constant ? '<span class="badge accent">Constant</span>' : (sticky[entry.id] > 0 ? `<span class="badge ok">Latched ${sticky[entry.id]}</span>` : '<span class="badge">Idle</span>');
      card.innerHTML = `
        <div class="mem-card-top">
          <input type="text" class="lc-title" placeholder="Title" style="flex:1" />
          ${badgeTxt}
          <button type="button" class="turn-act-btn lc-rm">Remove</button>
        </div>
        <input type="text" class="lc-keys" placeholder="Keywords (comma separated)" />
        <textarea class="lc-content" rows="2" placeholder="World fact"></textarea>
        <div class="row-2" style="font-size:12px;color:var(--text-2);align-items:center;">
          <label class="check-inline"><input type="checkbox" class="lc-const" /> Constant</label>
          <label style="display:flex;align-items:center;gap:6px;">Sticky <input type="number" class="lc-sticky" min="0" max="20" style="width:60px;" /></label>
        </div>`;
      card.querySelector('.lc-title').value = entry.title || '';
      card.querySelector('.lc-keys').value = (entry.keywords || []).join(', ');
      card.querySelector('.lc-content').value = entry.content || '';
      card.querySelector('.lc-const').checked = Boolean(entry.constant);
      card.querySelector('.lc-sticky').value = entry.sticky ?? 6;
      card.querySelector('.lc-rm').onclick = () => card.remove();
      box.appendChild(card);
    }
  }

  // ---------- Memory Drawer (CharMemory + Search + Prompt Inspector) ----------
  function populateMemoryDrawer() {
    const list = $('memList'); list.innerHTML = '';
    const mems = state.memory?.memories || [];
    $('memCountLabel').textContent = `${mems.length} ${mems.length === 1 ? 'memory' : 'memories'}`;
    if (!mems.length) {
      const p = document.createElement('p'); p.className = 'hint-text'; p.textContent = 'No stored memories yet'; list.appendChild(p); return;
    }
    const sorted = [...mems].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
    for (const m of sorted) {
      const card = document.createElement('div'); card.className = 'mem-card' + (m.pinned ? ' pinned' : '');
      const top = document.createElement('div'); top.className = 'mem-card-top';
      const topic = document.createElement('span'); topic.className = 'mem-topic'; topic.textContent = m.topic || 'Event';
      const btns = document.createElement('div'); btns.style.display = 'flex'; btns.style.gap = '2px';
      const pinBtn = document.createElement('button'); pinBtn.type = 'button'; pinBtn.className = 'turn-act-btn'; pinBtn.textContent = m.pinned ? 'Unpin' : 'Pin';
      pinBtn.onclick = async () => { state.memory = await api(`/api/memories/${encodeURIComponent(state.activeId)}/${encodeURIComponent(m.id)}`, { method: 'PUT', body: JSON.stringify({ pinned: !m.pinned }) }); populateMemoryDrawer(); };
      const delBtn = document.createElement('button'); delBtn.type = 'button'; delBtn.className = 'turn-act-btn'; delBtn.textContent = 'Remove';
      delBtn.onclick = async () => { await api(`/api/memories/${encodeURIComponent(state.activeId)}/${encodeURIComponent(m.id)}`, { method: 'DELETE' }); state.memory.memories = state.memory.memories.filter((x) => x.id !== m.id); populateMemoryDrawer(); };
      btns.append(pinBtn, delBtn); top.append(topic, btns);
      const fact = document.createElement('div'); fact.className = 'mem-fact'; fact.textContent = m.fact;
      card.append(top, fact); list.appendChild(card);
    }
  }

  async function refreshPromptInspector() {
    if (!state.activeId) return;
    const box = $('promptBreakdown');
    box.innerHTML = '<p class="hint-text">Inspecting prompt…</p>';
    try {
      const d = await api(`/api/chats/${encodeURIComponent(state.activeId)}/inspect-prompt`);
      const L = d.layers;
      const pct = Math.min(100, Math.round((L.totalTokens / L.contextLimit) * 100));
      const nsfw = d.nsfw || {};
      const nsfwLabel = nsfw.enabled ? `NSFW · ${nsfw.level || 'explicit'}${nsfw.type && nsfw.type !== 'natural' ? ` · ${nsfw.type}` : ''}` : 'SFW';
      box.innerHTML = `
        <div class="layer-bar"><div class="layer-bar-fill" style="width:${pct}%"></div></div>
        <div class="layer-row"><span>Total used</span><span class="mono">${L.totalTokens} / ${L.contextLimit} (${pct}%)</span></div>
        <div class="layer-row"><span>Static prefix (card + persona)</span><span class="mono">${L.staticTokens}</span></div>
        <div class="layer-row"><span>Active lore (${d.activeLore.length})</span><span class="mono">${L.loreTokens}</span></div>
        <div class="layer-row"><span>Chat history (${L.messagesIncluded}/${L.messagesTotal} msgs)</span><span class="mono">${L.chatTokens}</span></div>
        <div class="layer-row"><span>Volatile tail (scene + ${d.recalledMemories.length} mems)</span><span class="mono">${L.tailTokens}</span></div>
        <div class="layer-row"><span>Content mode</span><span class="mono">${nsfwLabel}</span></div>
        ${nsfw.directive ? `<div class="prompt-pre" id="nsfwDirectivePre"></div>` : ''}
        ${d.activeLore.length ? `<div class="hint-text" style="margin-top:8px;">Active lore: ${d.activeLore.map((a) => `${a.title}${a.stickyLeft != null ? ` (${a.stickyLeft})` : ' (const)'}`).join(', ')}</div>` : ''}
        ${d.recalledMemories.length ? `<div class="hint-text" style="margin-top:4px;">Injected memories:</div>${d.recalledMemories.map((r) => `<div class="mem-card"><div class="mem-card-top"><span class="mem-topic">${r.topic}</span><span class="badge ${r.pinned ? 'accent' : 'ok'} mono">${r.pinned ? 'Pinned' : r.score}</span></div><div class="mem-fact">${r.fact}</div></div>`).join('')}` : ''}
        <div class="hint-text" style="margin-top:8px;">System prefix preview</div>
        <div class="prompt-pre" id="promptPre"></div>`;
      if (nsfw.directive && $('nsfwDirectivePre')) $('nsfwDirectivePre').textContent = nsfw.directive;
      $('promptPre').textContent = d.systemPreview || '';
    } catch (err) {
      box.innerHTML = `<p class="form-error">${err.message}</p>`;
    }
  }

  function populateCharDrawer() {
    const c = state.activeChar; if (!c) return;
    $('edName').value = c.name || ''; $('edIntro').value = c.intro || ''; $('edTags').value = (c.tags || []).join(', ');
    $('edDesc').value = c.description || ''; $('edPers').value = c.personality || ''; $('edScen').value = c.scenario || '';
    $('edFirst').value = c.first_mes || ''; $('edEx').value = c.mes_example || '';
    $('btnExportPng').href = `/api/characters/${encodeURIComponent(c.id)}/export-png`;
    $('edStatus').textContent = '';
  }

  function autoSizeComposer() { const el = $('composerInput'); el.style.height = 'auto'; el.style.height = Math.min(160, el.scrollHeight) + 'px'; }

  // ---------- Event Wiring ----------
  $('loginForm').onsubmit = async (e) => {
    e.preventDefault(); $('loginError').hidden = true;
    try { await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: $('loginPassword').value }) }); $('loginPassword').value = ''; showApp(); await loadAll(); }
    catch (err) { $('loginError').textContent = err.message; $('loginError').hidden = false; }
  };
  $('btnLogout').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); showLogin(); };
  $('charSearch').oninput = renderCharList;
  $('btnClearCharSearch').onclick = () => { $('charSearch').value = ''; renderCharList(); $('charSearch').focus(); };
  $('btnOpenSidebar').onclick = () => { $('sidebar').classList.add('open'); $('mobileBackdrop').hidden = false; };
  $('btnCloseSidebar').onclick = closeSidebar;
  $('mobileBackdrop').onclick = () => { closeSidebar(); closeDrawers(); $('affinityPopover').hidden = true; };

  // Keyboard shortcuts (/ focuses sidebar search, Ctrl+K opens global search)
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (state.activeId) { $('searchModal').hidden = false; $('globalSearchInput').focus(); runGlobalSearch(); }
    } else if (e.key === '/' && !e.target.closest('input, textarea, select') && !$('appShell').hidden) {
      e.preventDefault();
      $('charSearch').focus();
    } else if (e.key === 'Escape') {
      if (!$('searchModal').hidden || !$('threadsModal').hidden) closeModals();
    }
  });

  // Search Modal
  $('btnOpenSearch').onclick = () => { if (!state.activeId) return; $('searchModal').hidden = false; $('globalSearchInput').focus(); runGlobalSearch(); };
  $('globalSearchInput').oninput = () => { clearTimeout(state.searchTimer); state.searchTimer = setTimeout(runGlobalSearch, 180); };
  document.querySelectorAll('[data-srchscope]').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('[data-srchscope]').forEach((t) => t.classList.remove('active')); tab.classList.add('active');
      state.searchScope = tab.dataset.srchscope; runGlobalSearch();
    };
  });

  // Chats & Branches Modal
  $('btnOpenThreads').onclick = () => { if (!state.activeId) return; $('threadsStatus').textContent = ''; renderThreadsModal(); $('threadsModal').hidden = false; };
  $('btnCreateChat').onclick = async () => {
    if (!state.activeId) return;
    const title = $('newThreadTitle').value.trim();
    state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}/threads`, { method: 'POST', body: JSON.stringify({ title: title || undefined }) });
    $('newThreadTitle').value = '';
    renderThreadDropdown(); renderMessages(true); renderThreadsModal();
  };
  $('btnGenRecap').onclick = async () => {
    if (!state.activeId) return;
    $('btnGenRecap').disabled = true; $('threadsStatus').textContent = 'Generating recap…';
    try {
      const res = await api(`/api/chats/${encodeURIComponent(state.activeId)}/recap`, { method: 'POST' });
      state.chat.recap = res.recap; state.recapOpen = true;
      renderMessages(false); $('threadsStatus').textContent = 'Recap updated';
    } catch (err) { $('threadsStatus').textContent = err.message; }
    finally { $('btnGenRecap').disabled = false; }
  };
  $('btnExportMd').onclick = async () => {
    if (!state.activeId) return;
    try {
      const data = await api(`/api/chats/${encodeURIComponent(state.activeId)}/export-md`);
      if (data.markdown) {
        const blob = new Blob([data.markdown], { type: 'text/markdown;charset=utf-8' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = data.filename || 'chat.md'; a.click(); URL.revokeObjectURL(a.href);
        $('threadsStatus').textContent = 'Exported';
      }
    } catch {
      window.open(`/api/chats/${encodeURIComponent(state.activeId)}/export-md`, '_blank');
    }
  };
  $('btnResetThread').onclick = async () => {
    if (!state.activeId || !confirm('Reset this chat back to the opening message?')) return;
    state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}/reset`, { method: 'POST' });
    renderThreadDropdown(); renderMessages(true); renderThreadsModal(); $('threadsStatus').textContent = 'Chat reset';
  };

  // One-Turn Scene Director
  $('pillDirector').onclick = () => {
    const open = $('directorBar').hidden;
    $('directorBar').hidden = !open;
    $('pillDirector').classList.toggle('active', open);
    if (open) $('directorInput').focus();
  };
  document.querySelectorAll('.dir-chip').forEach((btn) => {
    btn.onclick = () => { $('directorInput').value = btn.dataset.dir || ''; $('directorInput').focus(); };
  });
  $('btnClearDirector').onclick = () => { $('directorInput').value = ''; $('directorBar').hidden = true; $('pillDirector').classList.remove('active'); };

  // PQ badge click shows current cipher suite
  $('btnPqBadge').onclick = () => {
    const info = window.ParlorPQ?.getInfo?.();
    $('replySpeed').textContent = info ? `${info.mode === 'hybrid' ? 'X25519+ML-KEM-768' : 'ML-KEM-768'} · ${info.engine}` : 'PQ pending';
  };

  // Affinity popover
  $('btnAffinity').onclick = () => { $('affinityPopover').hidden = !$('affinityPopover').hidden; };
  $('affSlider').oninput = () => { $('affPopVal').textContent = `${$('affSlider').value} / 100`; };
  $('btnSaveAffinity').onclick = async () => {
    state.memory = await api(`/api/memories/${encodeURIComponent(state.activeId)}`, {
      method: 'PUT',
      body: JSON.stringify({ affinity: { score: Number($('affSlider').value), stage: $('affStageInput').value.trim(), note: $('affNoteInput').value.trim() } }),
    });
    updateAffinityPill(); $('affinityPopover').hidden = true;
  };

  // Thread selector
  $('threadSelect').onchange = async (e) => {
    state.chat = await api(`/api/chats/${encodeURIComponent(state.activeId)}/threads/${encodeURIComponent(e.target.value)}/select`, { method: 'POST' });
    renderThreadDropdown(); renderMessages(true); populateWorldDrawer();
  };

  // Three MiraiMind Pills
  $('pillThought').onclick = async () => {
    if (!state.activeId) return;
    $('pillThought').disabled = true;
    try {
      const res = await api(`/api/chats/${encodeURIComponent(state.activeId)}/inner-thought`, { method: 'POST' });
      const msg = state.chat.messages.find((m) => m.id === res.messageId);
      if (msg) { msg.innerThought = res.innerThought; renderMessages(true); }
    } catch (err) { $('replySpeed').textContent = err.message; }
    finally { $('pillThought').disabled = false; }
  };
  $('pillWorld').onclick = () => {
    const open = $('worldDrawer').hidden; closeDrawers();
    if (open) { $('worldDrawer').hidden = false; $('pillWorld').classList.add('active'); populateWorldDrawer(); }
  };
  $('pillMemories').onclick = () => {
    const open = $('memoryDrawer').hidden; closeDrawers(); closeNsfwPopover();
    if (open) { $('memoryDrawer').hidden = false; $('pillMemories').classList.add('active'); populateMemoryDrawer(); }
  };
  $('pillNsfw').onclick = (e) => {
    e.stopPropagation();
    const open = $('nsfwPopover').hidden;
    $('affinityPopover').hidden = true;
    closeDrawers();
    if (open) {
      $('popNsfwStatus').textContent = '';
      renderNsfwUi();
      $('nsfwPopover').hidden = false;
      $('pillNsfw').setAttribute('aria-expanded', 'true');
    } else {
      closeNsfwPopover();
    }
  };
  $('btnCloseNsfwPop').onclick = closeNsfwPopover;
  $('popNsfwToggle').onchange = () => saveNsfwPartial({ nsfwEnabled: $('popNsfwToggle').checked });
  $('popNsfwCustom').oninput = () => {
    $('popNsfwStatus').textContent = 'Saving…';
    clearTimeout(nsfwSaveTimer);
    nsfwSaveTimer = setTimeout(() => saveNsfwPartial({ nsfwCustom: $('popNsfwCustom').value }), 450);
  };
  $('popNsfwCustom').onblur = () => {
    if (nsfwSaveTimer) { clearTimeout(nsfwSaveTimer); nsfwSaveTimer = null; saveNsfwPartial({ nsfwCustom: $('popNsfwCustom').value }); }
  };
  document.addEventListener('click', (e) => {
    if (!$('nsfwPopover').hidden && !e.target.closest('#nsfwPopover') && !e.target.closest('#pillNsfw')) closeNsfwPopover();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('nsfwPopover').hidden) closeNsfwPopover();
  });
  $('btnCharDrawer').onclick = () => {
    const open = $('charDrawer').hidden; closeDrawers();
    if (open) { $('charDrawer').hidden = false; $('btnCharDrawer').classList.add('active'); populateCharDrawer(); }
  };

  // Lightbulb Reply Suggestions
  $('btnSuggest').onclick = async () => {
    if (!state.activeId) return;
    $('btnSuggest').disabled = true;
    const bar = $('suggestionBar'); bar.hidden = false; bar.innerHTML = '<span class="hint-text">Thinking of replies…</span>';
    try {
      const res = await api(`/api/chats/${encodeURIComponent(state.activeId)}/suggest-replies`, { method: 'POST' });
      bar.innerHTML = '';
      for (const s of res.suggestions || []) {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'sug-chip';
        btn.innerHTML = `<strong></strong><span></span>`;
        btn.querySelector('strong').textContent = s.label;
        btn.querySelector('span').textContent = s.text;
        btn.onclick = () => { $('composerInput').value = s.text; autoSizeComposer(); $('composerInput').focus(); bar.hidden = true; };
        bar.appendChild(btn);
      }
    } catch (err) { bar.innerHTML = `<span class="form-error">${err.message}</span>`; }
    finally { $('btnSuggest').disabled = false; }
  };

  // Drawer tabs & controls
  document.querySelectorAll('[data-close-drawer]').forEach((b) => b.onclick = closeDrawers);
  document.querySelectorAll('[data-close-modal]').forEach((b) => b.onclick = closeModals);
  document.querySelectorAll('.modal-backdrop').forEach((bg) => bg.addEventListener('click', (e) => { if (e.target === bg) closeModals(); }));

  document.querySelectorAll('[data-worldtab]').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('[data-worldtab]').forEach((t) => t.classList.remove('active')); tab.classList.add('active');
      $('worldTabFeed').hidden = tab.dataset.worldtab !== 'feed';
      $('worldTabTexts').hidden = tab.dataset.worldtab !== 'texts';
      $('worldTabLore').hidden = tab.dataset.worldtab !== 'lore';
    };
  });
  $('btnGenFeed').onclick = async () => {
    if (!state.activeId) return;
    $('btnGenFeed').disabled = true; $('worldFeedStatus').textContent = 'Generating posts…';
    try {
      state.world = await api(`/api/world/${encodeURIComponent(state.activeId)}/generate-feed`, { method: 'POST' });
      populateWorldFeed(); $('worldFeedStatus').textContent = '';
    } catch (err) { $('worldFeedStatus').textContent = err.message; }
    finally { $('btnGenFeed').disabled = false; }
  };
  $('btnGenTexts').onclick = async () => {
    if (!state.activeId) return;
    $('btnGenTexts').disabled = true; $('worldTextsStatus').textContent = 'Generating texts…';
    try {
      state.world = await api(`/api/world/${encodeURIComponent(state.activeId)}/generate-texts`, { method: 'POST' });
      populateWorldTexts(); $('worldTextsStatus').textContent = '';
    } catch (err) { $('worldTextsStatus').textContent = err.message; }
    finally { $('btnGenTexts').disabled = false; }
  };

  document.querySelectorAll('[data-memtab]').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('[data-memtab]').forEach((t) => t.classList.remove('active')); tab.classList.add('active');
      $('memTabStored').hidden = tab.dataset.memtab !== 'stored';
      $('memTabSearch').hidden = tab.dataset.memtab !== 'search';
      $('memTabPrompt').hidden = tab.dataset.memtab !== 'prompt';
      if (tab.dataset.memtab === 'prompt') refreshPromptInspector();
    };
  });
  $('btnRefreshPrompt').onclick = refreshPromptInspector;

  $('btnSaveScene').onclick = async () => {
    state.memory = await api(`/api/memories/${encodeURIComponent(state.activeId)}`, {
      method: 'PUT',
      body: JSON.stringify({ scene_state: { location: $('ssLocation').value.trim(), time: $('ssTime').value.trim(), clothing: $('ssClothing').value.trim(), mood: $('ssMood').value.trim(), present: $('ssPresent').value.trim() } }),
    });
    $('worldStatus').textContent = 'Scene saved';
  };
  $('btnWorldAddLore').onclick = () => {
    if (!state.activeChar) return;
    state.activeChar.lorebook = state.activeChar.lorebook || [];
    state.activeChar.lorebook.push({ id: 'lore-' + Date.now().toString(36), title: '', keywords: [], content: '', constant: false, sticky: 6, enabled: true });
    populateWorldDrawer();
  };
  $('btnSaveWorldLore').onclick = async () => {
    const lorebook = Array.from(document.querySelectorAll('#worldLoreList .lore-card')).map((el) => ({
      id: el.dataset.lid, title: el.querySelector('.lc-title').value.trim(),
      keywords: el.querySelector('.lc-keys').value.split(',').map((s) => s.trim()).filter(Boolean),
      content: el.querySelector('.lc-content').value.trim(), constant: el.querySelector('.lc-const').checked,
      sticky: Number(el.querySelector('.lc-sticky').value) || 6, enabled: true,
    })).filter((e) => e.title || e.content);
    const res = await api(`/api/characters/${encodeURIComponent(state.activeId)}`, { method: 'PUT', body: JSON.stringify({ lorebook }) });
    state.activeChar = res.character; populateWorldDrawer(); $('worldStatus').textContent = 'Lorebook saved';
  };
  $('btnGenLore').onclick = async () => {
    $('btnGenLore').disabled = true; $('worldStatus').textContent = 'Extracting lore…';
    try {
      const res = await api(`/api/chats/${encodeURIComponent(state.activeId)}/generate-lore`, { method: 'POST' });
      state.activeChar.lorebook = res.lorebook; populateWorldDrawer();
      $('worldStatus').textContent = res.added.length ? `Added ${res.added.length} entries` : 'No new lore found';
    } catch (err) { $('worldStatus').textContent = err.message; }
    finally { $('btnGenLore').disabled = false; }
  };

  $('btnAddMem').onclick = async () => {
    const fact = $('newMemFact').value.trim(); if (!fact) return;
    state.memory = await api(`/api/memories/${encodeURIComponent(state.activeId)}/add`, {
      method: 'POST', body: JSON.stringify({ topic: $('newMemTopic').value.trim() || 'Note', fact, pinned: $('newMemPin').checked }),
    });
    $('newMemTopic').value = ''; $('newMemFact').value = ''; $('newMemPin').checked = false;
    populateMemoryDrawer(); $('memStatus').textContent = 'Memory added';
  };
  $('btnExtractMem').onclick = async () => {
    $('btnExtractMem').disabled = true; $('memStatus').textContent = 'Extracting…';
    try { state.memory = await api(`/api/chats/${encodeURIComponent(state.activeId)}/extract-memory`, { method: 'POST' }); updateAffinityPill(); populateWorldDrawer(); populateMemoryDrawer(); $('memStatus').textContent = 'Memories updated'; }
    catch (err) { $('memStatus').textContent = err.message; }
    finally { $('btnExtractMem').disabled = false; }
  };
  $('btnConsolidateMem').onclick = async () => {
    $('btnConsolidateMem').disabled = true; $('memStatus').textContent = 'Merging duplicates…';
    try { const res = await api(`/api/memories/${encodeURIComponent(state.activeId)}/consolidate`, { method: 'POST' }); state.memory = res; populateMemoryDrawer(); $('memStatus').textContent = `Merged ${res.merged || 0} duplicates`; }
    catch (err) { $('memStatus').textContent = err.message; }
    finally { $('btnConsolidateMem').disabled = false; }
  };
  $('btnRunMemSearch').onclick = async () => {
    const q = $('memSearchQuery').value.trim(); if (!q) return;
    const res = await api(`/api/memories/${encodeURIComponent(state.activeId)}/search`, { method: 'POST', body: JSON.stringify({ query: q }) });
    $('memSearchMeta').textContent = `${res.usedEmbeddings ? 'Embedding cosine' : 'Keyword fallback'} · min ${res.threshold}`;
    const box = $('memSearchResults'); box.innerHTML = '';
    for (const r of res.results || []) {
      const card = document.createElement('div'); card.className = 'mem-card' + (r.passes ? ' pinned' : '');
      card.innerHTML = `<div class="mem-card-top"><span class="mem-topic"></span><span class="badge ${r.passes ? 'ok' : ''} mono">${r.pinned ? 'Pinned' : r.score}</span></div><div class="mem-fact"></div>`;
      card.querySelector('.mem-topic').textContent = r.topic;
      card.querySelector('.mem-fact').textContent = r.fact;
      box.appendChild(card);
    }
  };

  $('btnSaveChar').onclick = async () => {
    const res = await api(`/api/characters/${encodeURIComponent(state.activeId)}`, {
      method: 'PUT',
      body: JSON.stringify({ name: $('edName').value.trim(), intro: $('edIntro').value.trim(), tags: $('edTags').value.split(',').map((s) => s.trim()).filter(Boolean), description: $('edDesc').value, personality: $('edPers').value, scenario: $('edScen').value, first_mes: $('edFirst').value, mes_example: $('edEx').value }),
    });
    state.activeChar = res.character; $('activeName').textContent = res.character.name;
    state.characters = (await api('/api/characters')).characters; renderCharList(); renderMessages(false); $('edStatus').textContent = 'Saved';
  };
  $('btnDeleteChar').onclick = async () => {
    if (!state.activeId || !confirm(`Delete ${state.activeChar?.name} and all chat history?`)) return;
    await api(`/api/characters/${encodeURIComponent(state.activeId)}`, { method: 'DELETE' });
    state.activeId = null; state.activeChar = null; state.chat = null; closeDrawers(); await loadAll();
  };

  // Composer
  $('composerInput').oninput = autoSizeComposer;
  $('composerInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 860) { e.preventDefault(); sendTurn('send'); } };
  $('btnSend').onclick = () => sendTurn('send');
  $('btnSaveMsgEdit').onclick = async () => {
    const mid = state.editingMsgId; if (!mid) return;
    const res = await api(`/api/chats/${encodeURIComponent(state.activeId)}/messages/${encodeURIComponent(mid)}`, { method: 'PUT', body: JSON.stringify({ content: $('editMsgText').value }) });
    const idx = state.chat.messages.findIndex((m) => m.id === mid); if (idx >= 0) state.chat.messages[idx] = res.message;
    closeModals(); renderMessages(false);
  };

  // Add Character Modal
  $('btnAddChar').onclick = () => { $('importError').hidden = true; $('crError').hidden = true; $('mmError').hidden = true; $('addCharModal').hidden = false; };
  document.querySelectorAll('[data-addtab]').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('[data-addtab]').forEach((t) => t.classList.remove('active')); tab.classList.add('active');
      $('tabImport').hidden = tab.dataset.addtab !== 'import';
      $('tabCreate').hidden = tab.dataset.addtab !== 'create';
      $('tabMiraimind').hidden = tab.dataset.addtab !== 'miraimind';
    };
  });
  $('btnCreateBlank').onclick = async () => {
    $('crError').hidden = true; $('btnCreateBlank').disabled = true; $('btnCreateBlank').textContent = 'Creating…';
    try {
      let avatarDataUrl = null;
      if ($('crAvatar').files[0]) avatarDataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL($('crAvatar').files[0]); });
      const res = await api('/api/characters', {
        method: 'POST',
        body: JSON.stringify({
          name: $('crName').value.trim(), tags: $('crTags').value.trim(), intro: $('crIntro').value.trim(),
          description: $('crDesc').value.trim(), personality: $('crPers').value.trim(),
          scenario: $('crScen').value.trim(), first_mes: $('crFirst').value.trim(), avatarDataUrl,
        }),
      });
      state.characters = (await api('/api/characters')).characters;
      closeModals(); await selectCharacter(res.character.id);
    } catch (err) { $('crError').textContent = err.message; $('crError').hidden = false; }
    finally { $('btnCreateBlank').disabled = false; $('btnCreateBlank').textContent = 'Create character'; }
  };
  async function importFileObj(file) {
    if (!file) return;
    $('importLabel').textContent = `Importing ${file.name}…`;
    const r = new FileReader();
    r.onload = async () => {
      try {
        const res = await api('/api/characters/import-png', { method: 'POST', body: JSON.stringify({ filename: file.name, dataUrl: r.result }) });
        state.characters = (await api('/api/characters')).characters; closeModals(); await selectCharacter(res.character.id);
      } catch (err) { $('importError').textContent = err.message; $('importError').hidden = false; }
      finally { $('importLabel').textContent = 'Choose PNG or JSON file'; }
    };
    r.readAsDataURL(file);
  }
  $('importFile').onchange = (e) => importFileObj(e.target.files[0]);
  $('importDropzone').ondragover = (e) => { e.preventDefault(); $('importDropzone').classList.add('drag'); };
  $('importDropzone').ondragleave = () => $('importDropzone').classList.remove('drag');
  $('importDropzone').ondrop = (e) => { e.preventDefault(); $('importDropzone').classList.remove('drag'); importFileObj(e.dataTransfer.files[0]); };

  $('btnCreateMM').onclick = async () => {
    $('mmError').hidden = true; $('btnCreateMM').disabled = true; $('btnCreateMM').textContent = 'Generating…';
    try {
      let avatarDataUrl = null;
      if ($('mmAvatar').files[0]) avatarDataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL($('mmAvatar').files[0]); });
      const res = await api('/api/characters/from-miraimind', {
        method: 'POST',
        body: JSON.stringify({ nameHint: $('mmName').value.trim(), tone: $('mmTone').value, oneLineIntro: $('mmIntro').value.trim(), backgroundSetting: $('mmBg').value.trim(), characterNotes: $('mmChar').value.trim(), greetingChats: $('mmGreet').value.trim(), avatarDataUrl }),
      });
      state.characters = (await api('/api/characters')).characters; closeModals(); await selectCharacter(res.character.id);
    } catch (err) { $('mmError').textContent = err.message; $('mmError').hidden = false; }
    finally { $('btnCreateMM').disabled = false; $('btnCreateMM').textContent = 'Generate character'; }
  };

  // 4-Tab Settings Modal
  document.querySelectorAll('[data-settab]').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('[data-settab]').forEach((t) => t.classList.remove('active')); tab.classList.add('active');
      $('setTabPersona').hidden = tab.dataset.settab !== 'persona';
      $('setTabContent').hidden = tab.dataset.settab !== 'content';
      $('setTabModel').hidden = tab.dataset.settab !== 'model';
      $('setTabMemory').hidden = tab.dataset.settab !== 'memory';
      if (tab.dataset.settab === 'memory') refreshStatus();
    };
  });
  $('setNsfwLevel').onchange = syncSettingsNsfwHints;
  $('setNsfwType').onchange = syncSettingsNsfwHints;
  $('btnOpenSettings').onclick = () => {
    const s = state.settings || {};
    const { levels, types } = getNsfwCatalog();
    $('setNsfwLevel').innerHTML = '';
    for (const l of levels) {
      const opt = document.createElement('option'); opt.value = l.id; opt.textContent = l.label; $('setNsfwLevel').appendChild(opt);
    }
    $('setNsfwType').innerHTML = '';
    for (const t of types) {
      const opt = document.createElement('option'); opt.value = t.id; opt.textContent = t.label; $('setNsfwType').appendChild(opt);
    }
    $('setNsfwEnabled').checked = Boolean(s.nsfwEnabled);
    $('setNsfwLevel').value = s.nsfwLevel || 'explicit';
    $('setNsfwType').value = s.nsfwType || 'natural';
    $('setNsfwCustom').value = s.nsfwCustom || '';
    syncSettingsNsfwHints();

    $('setUserName').value = s.userName || 'You'; $('setUserDesc').value = s.userDescription || '';
    $('setAuthorsNote').value = s.authorsNote || ''; $('setAuthorsDepth').value = s.authorsNoteDepth ?? 2;
    $('setBubbleStyle').value = s.bubbleStyle || 'separate';
    $('setShowBackdrop').checked = s.showBackdrop !== false; $('setShowThoughts').checked = Boolean(s.showThoughts);
    $('setLlmBase').value = s.llmBaseUrl || ''; $('setLlmModel').value = s.llmModel || '';
    $('setCtx').value = s.context_limit || 65536; $('setMaxTok').value = s.max_tokens || 1024;
    $('setTemp').value = s.temperature ?? 1.0; $('setTopP').value = s.top_p ?? 0.95; $('setTopK').value = s.top_k ?? 64; $('setMinP').value = s.min_p ?? 0.05;
    $('setRepPen').value = s.repetition_penalty ?? 1.0; $('setGlobalSys').value = s.globalSystemPrompt || '';
    $('setEmbedBase').value = s.embedBaseUrl || ''; $('setEmbedModel').value = s.embedModel || '';
    $('setMemEnabled').checked = s.memoryEnabled !== false; $('setMemInt').value = s.memoryInterval || 10;
    $('setRecallK').value = s.recallTopK || 4; $('setRecallThresh').value = s.recallThreshold ?? 0.18;
    $('setExtractPrompt').value = s.extractionPrompt || '';
    if (s.defaultExtractionPrompt) $('setExtractPrompt').placeholder = s.defaultExtractionPrompt;
    $('setStatus').textContent = ''; $('settingsModal').hidden = false; refreshStatus();
  };
  $('btnSaveSettings').onclick = async () => {
    state.settings = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        userName: $('setUserName').value.trim(), userDescription: $('setUserDesc').value.trim(),
        authorsNote: $('setAuthorsNote').value.trim(), authorsNoteDepth: Number($('setAuthorsDepth').value),
        bubbleStyle: $('setBubbleStyle').value, showBackdrop: $('setShowBackdrop').checked, showThoughts: $('setShowThoughts').checked,
        nsfwEnabled: $('setNsfwEnabled').checked, nsfwLevel: $('setNsfwLevel').value,
        nsfwType: $('setNsfwType').value, nsfwCustom: $('setNsfwCustom').value.trim(),
        llmBaseUrl: $('setLlmBase').value.trim(), llmModel: $('setLlmModel').value.trim(),
        embedBaseUrl: $('setEmbedBase').value.trim(), embedModel: $('setEmbedModel').value.trim(),
        context_limit: Number($('setCtx').value), max_tokens: Number($('setMaxTok').value),
        temperature: Number($('setTemp').value), top_p: Number($('setTopP').value), top_k: Number($('setTopK').value), min_p: Number($('setMinP').value),
        repetition_penalty: Number($('setRepPen').value), globalSystemPrompt: $('setGlobalSys').value.trim(),
        memoryEnabled: $('setMemEnabled').checked, memoryInterval: Number($('setMemInt').value),
        recallTopK: Number($('setRecallK').value), recallThreshold: Number($('setRecallThresh').value),
        extractionPrompt: $('setExtractPrompt').value.trim(),
      }),
    });
    renderNsfwUi(); updateBackdrop(); renderMessages(false); refreshStatus(); $('setStatus').textContent = 'Saved';
  };

  // Boot
  (async () => {
    try {
      const auth = await api('/api/auth/status');
      if (auth.authenticated) { showApp(); await loadAll(); } else showLogin();
      setInterval(() => { if (!$('appShell').hidden) refreshStatus(); }, 15000);
    } catch { showLogin(); }
  })();
})();
