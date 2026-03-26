'use strict';

const toggle   = document.getElementById('toggle');
const statusEl = document.getElementById('status');

const STATUS_MAP = {
  idle:         '等待视频加载',
  loading:      '⏳ 正在加载并翻译字幕…',
  ready:        '✅ 字幕已就绪',
  error:        '❌ 加载失败，请刷新页面重试',
  'no-captions':'⚠️ 该视频没有可用字幕',
};

// 读取已保存的开关状态
chrome.storage.local.get('enabled', ({ enabled = true }) => {
  toggle.checked = enabled;
});

// 查询当前 tab 状态
chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (!tab?.url?.includes('youtube.com/watch')) {
    statusEl.textContent = '请在 YouTube 视频页面使用';
    return;
  }
  chrome.tabs.sendMessage(tab.id, { type: 'getStatus' }, (res) => {
    if (chrome.runtime.lastError || !res) {
      statusEl.textContent = '请刷新 YouTube 页面后重试';
      return;
    }
    toggle.checked = res.enabled;
    statusEl.textContent = STATUS_MAP[res.status] || res.status;
  });
});

// 开关切换
toggle.addEventListener('change', () => {
  const enabled = toggle.checked;
  chrome.storage.local.set({ enabled });
  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    if (tab?.url?.includes('youtube.com')) {
      chrome.tabs.sendMessage(tab.id, { type: 'toggle', enabled });
    }
  });
});
