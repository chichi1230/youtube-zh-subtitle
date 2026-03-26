(async () => {
  'use strict';

  // ─── State ────────────────────────────────────────────────
  let videoId = null;
  let captions = [];   // [{start, end, text, zh}]
  let videoEl = null;
  let overlayEl = null;
  let textEl = null;
  let enabled = true;
  let status = 'idle'; // idle | loading | ready | error | no-captions
  let rafId = null;
  let currentAbort = null;  // AbortController for in-flight translation
  let navTimer = null;      // debounce timer

  // ─── Init ─────────────────────────────────────────────────
  const { enabled: saved = true } = await chrome.storage.local.get('enabled');
  enabled = saved;

  buildOverlay();
  listenMessages();

  // YouTube SPA 导航事件（防抖，避免广告切换时连续触发）
  document.addEventListener('yt-navigate-finish', debounceNavigate);
  setTimeout(debounceNavigate, 1500); // 初次加载

  // ─── Overlay ──────────────────────────────────────────────
  function buildOverlay() {
    overlayEl = document.createElement('div');
    overlayEl.id = 'ytzh-overlay';
    overlayEl.style.display = 'none';

    textEl = document.createElement('div');
    textEl.id = 'ytzh-text';
    overlayEl.appendChild(textEl);
    document.body.appendChild(overlayEl);
  }

  function showOverlay(text) {
    if (!text || !enabled) { hideOverlay(); return; }
    textEl.textContent = text;
    positionOverlay();
    overlayEl.style.display = 'block';
  }

  function hideOverlay() {
    if (overlayEl) overlayEl.style.display = 'none';
  }

  function positionOverlay() {
    const vid = videoEl || document.querySelector('video');
    if (!vid) return;
    const r = vid.getBoundingClientRect();
    if (r.width === 0) return;
    overlayEl.style.left = `${r.left + r.width / 2}px`;
    overlayEl.style.top  = `${r.bottom - 90}px`;
  }

  // ─── Messages from popup ───────────────────────────────────
  function listenMessages() {
    chrome.runtime.onMessage.addListener((msg, _, respond) => {
      if (msg.type === 'toggle') {
        enabled = msg.enabled;
        chrome.storage.local.set({ enabled });
        if (!enabled) hideOverlay();
      }
      if (msg.type === 'getStatus') {
        respond({ enabled, status });
      }
      return true;
    });
  }

  // ─── Navigation ───────────────────────────────────────────
  // 防抖：广告 → 跳过广告 会快速触发多次，延迟 800ms 只处理最后一次
  function debounceNavigate() {
    clearTimeout(navTimer);
    navTimer = setTimeout(onNavigate, 800);
  }

  async function onNavigate() {
    const vid = new URLSearchParams(location.search).get('v');
    if (!vid || vid === videoId) return;

    // 取消正在进行的翻译任务
    if (currentAbort) {
      currentAbort.abort();
      currentAbort = null;
    }

    videoId = vid;
    captions = [];
    videoEl  = null;
    setStatus('loading');
    showOverlay('正在加载字幕...');

    const abort = new AbortController();
    currentAbort = abort;

    try {
      await loadCaptions(vid, abort.signal);
      if (abort.signal.aborted) return; // 已被新导航取消
      setStatus('ready');
      startLoop();
    } catch (e) {
      if (e.name === 'AbortError') return; // 正常取消，不报错
      console.warn('[YT-ZH]', e.message);
      setStatus(e.message === 'NO_CAPTIONS' ? 'no-captions' : 'error');
      hideOverlay();
    }
  }

  function setStatus(s) { status = s; }

  // ─── Caption loading ───────────────────────────────────────
  async function loadCaptions(vid, signal) {
    const pr = await getPlayerResponse(vid, signal);
    const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!tracks?.length) throw new Error('NO_CAPTIONS');

    // 优先英文字幕，否则取第一条
    const track =
      tracks.find(t => t.languageCode === 'en') ||
      tracks.find(t => t.languageCode.startsWith('en')) ||
      tracks[0];

    const res = await fetch(`${track.baseUrl}&fmt=json3`, { signal });
    if (!res.ok) throw new Error(`Fetch captions failed: ${res.status}`);
    const data = await res.json();

    const raws = parseEvents(data.events || []);
    if (!raws.length) throw new Error('NO_CAPTIONS');

    captions = await translateAll(raws, signal);
  }

  // 轮询等待 ytInitialPlayerResponse 更新到当前视频
  async function getPlayerResponse(vid, signal) {
    for (let i = 0; i < 40; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      if (window.ytInitialPlayerResponse?.videoDetails?.videoId === vid) {
        return window.ytInitialPlayerResponse;
      }
      await sleep(500);
    }
    throw new Error('Player response timeout — please reload the page');
  }

  function parseEvents(events) {
    return events
      .filter(e => e.segs?.length)
      .map(e => ({
        start: e.tStartMs / 1000,
        end:   (e.tStartMs + (e.dDurationMs ?? 3000)) / 1000,
        text:  e.segs.map(s => s.utf8 ?? '').join('').replace(/\n/g, ' ').trim()
      }))
      .filter(c => c.text.length > 0);
  }

  // ─── Translation ───────────────────────────────────────────
  async function translateAll(raws, signal) {
    // 按字符数分批，每批不超过 2500 字符
    const MAX = 2500;
    const batches = [];
    let cur = [], len = 0;

    for (const r of raws) {
      if (len + r.text.length + 1 > MAX && cur.length) {
        batches.push(cur);
        cur = []; len = 0;
      }
      cur.push(r.text);
      len += r.text.length + 1;
    }
    if (cur.length) batches.push(cur);

    const all = [];
    for (const batch of batches) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const result = await translateBatch(batch, signal);
      all.push(...result);
      await sleep(300); // 增大间隔，降低触发限速的概率
    }

    return raws.map((r, i) => ({ ...r, zh: all[i] || r.text }));
  }

  // 使用 Google Translate 非官方 API（免费，无需 key）
  // 遇到 429 时指数退避重试，最多 4 次
  async function translateBatch(texts, signal, attempt = 0) {
    const q = texts.join('\n');
    const url =
      `https://translate.googleapis.com/translate_a/single` +
      `?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(q)}`;

    const res = await fetch(url, { signal });

    if (res.status === 429) {
      if (attempt >= 4) throw new Error('Translate rate limited (429)');
      const wait = Math.pow(2, attempt) * 1000; // 1s, 2s, 4s, 8s
      console.warn(`[YT-ZH] 429 限速，${wait / 1000}s 后重试 (第 ${attempt + 1} 次)`);
      await sleep(wait);
      return translateBatch(texts, signal, attempt + 1);
    }

    if (!res.ok) throw new Error(`Translate HTTP ${res.status}`);
    const data = await res.json();

    // data[0] 是翻译片段数组，拼接后按换行分割
    const translated = data[0].map(seg => seg[0]).join('');
    const parts = translated.split('\n');

    // 数量不匹配时补齐
    while (parts.length < texts.length) parts.push('');
    return parts.slice(0, texts.length);
  }

  // ─── Render loop ───────────────────────────────────────────
  function startLoop() {
    if (rafId) cancelAnimationFrame(rafId);

    const tick = () => {
      if (enabled && captions.length) {
        if (!videoEl) videoEl = document.querySelector('video');
        if (videoEl) {
          const t = videoEl.currentTime;
          const cap = captions.find(c => t >= c.start && t <= c.end);
          showOverlay(cap?.zh ?? null);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  }

  // ─── Utils ─────────────────────────────────────────────────
  const sleep = ms => new Promise(r => setTimeout(r, ms));
})();
