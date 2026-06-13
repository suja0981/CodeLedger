/**
 * CodeLedger Popup — Full state rendering.
 * Shows profile, stats, 14-day streak heatmap, recent syncs, AI toggle, queue.
 */

const STORAGE_KEYS = {
  GITHUB_TOKEN:        'codeledger_token',
  REPO_NAME:           'codeledger_hook',
  GITHUB_USERNAME:     'codeledger_username',
  AI_ENABLED:          'ai_analysis_enabled',
  AI_PROVIDER:         'ai_provider',
  OPENAI_API_KEY:      'openai_api_key',
  OPENAI_MODEL:        'openai_model',
  GEMINI_API_KEY:      'gemini_api_key',
  GEMINI_MODEL:        'gemini_model',
  GROQ_API_KEY:        'groq_api_key',
  GROQ_MODEL:          'groq_model',
  OPENROUTER_API_KEY:  'openrouter_api_key',
  OPENROUTER_MODEL:    'openrouter_model',
  REQUEST_QUEUE:       'requestQueue',
  SYNC_HISTORY:        'codeledger_history',
  SOLVED_STATS:        'codeledger_stats',
};

// ── Provider label helpers ────────────────────────────────────────────────
const PROVIDER_LABELS = {
  openai:      'OpenAI',
  gemini:      'Gemini',
  groq:        'Groq',
  openrouter:  'OpenRouter',
};

/** Resolves the active provider's apiKey and model from a full storage dump. */
function resolveActiveAI(data) {
  const provider = data[STORAGE_KEYS.AI_PROVIDER] || 'openai';
  let apiKey = '';
  let model  = '';
  if (provider === 'openai') {
    apiKey = data[STORAGE_KEYS.OPENAI_API_KEY] || '';
    model  = data[STORAGE_KEYS.OPENAI_MODEL]   || 'gpt-4o-mini';
  } else if (provider === 'gemini') {
    apiKey = data[STORAGE_KEYS.GEMINI_API_KEY] || '';
    model  = data[STORAGE_KEYS.GEMINI_MODEL]   || 'gemini-2.0-flash';
  } else if (provider === 'groq') {
    apiKey = data[STORAGE_KEYS.GROQ_API_KEY] || '';
    model  = data[STORAGE_KEYS.GROQ_MODEL]   || 'llama-3.3-70b-versatile';
  } else if (provider === 'openrouter') {
    apiKey = data[STORAGE_KEYS.OPENROUTER_API_KEY] || '';
    model  = data[STORAGE_KEYS.OPENROUTER_MODEL]   || 'google/gemma-3-27b-it:free';
  }
  return { provider, apiKey, model };
}

// ── DOM refs ──────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const els = {
  loadingState:    $('loading-state'),
  connectedState:  $('connected-state'),
  setupState:      $('setup-state'),
  badge:           $('connection-badge'),
  avatarContainer: $('avatar-container'),
  avatarInitials:  $('avatar-initials'),
  usernameDisplay: $('username-display'),
  repoDisplay:     $('repo-display'),
  statEasy:        $('stat-easy'),
  statMedium:      $('stat-medium'),
  statHard:        $('stat-hard'),
  streakGrid:      $('streak-grid'),
  aiToggle:        $('ai-toggle'),
  aiModelLabel:    $('ai-model-label'),
  queueDot:        $('queue-dot'),
  queueText:       $('queue-text'),
  historyList:     $('history-list'),
  historyCount:    $('history-count'),
  settingsBtn:     $('settings-btn'),
  logoutBtn:       $('logout-btn'),
  setupBtn:        $('setup-btn'),
  feedbackLink:    $('feedback-link'),
};

// ── Helpers ───────────────────────────────────────────────────────────────
function getInitials(name) {
  return (name || '?').split(/[\s_-]/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('');
}

function timeAgo(timestamp) {
  const diff = Date.now() - timestamp;
  const mins = Math.floor(diff / 60000);
  if (mins < 1)  return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)  return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function diffClass(difficulty) {
  const d = (difficulty || '').toLowerCase();
  if (d === 'easy')   return 'diff-easy';
  if (d === 'medium') return 'diff-medium';
  if (d === 'hard')   return 'diff-hard';
  return 'diff-unknown';
}

async function migrateStorageKeys() {
  // No legacy keys to migrate.
}

// ── State Transitions ─────────────────────────────────────────────────────
function showLoading() {
  els.loadingState.classList.remove('hidden');
  els.connectedState.classList.add('hidden');
  els.setupState.classList.add('hidden');
}
function showConnected() {
  els.loadingState.classList.add('hidden');
  els.connectedState.classList.remove('hidden');
  els.setupState.classList.add('hidden');
}
function showSetup() {
  els.loadingState.classList.add('hidden');
  els.connectedState.classList.add('hidden');
  els.setupState.classList.remove('hidden');
}

// ── Renderers ─────────────────────────────────────────────────────────────
function renderProfile(username, repoName) {
  els.badge.textContent = '● Online';
  els.badge.className = 'header-badge badge-connected';

  els.avatarInitials.textContent = getInitials(username);
  const img = new Image();
  img.onload = () => {
    els.avatarContainer.innerHTML = '';
    const imgEl = document.createElement('img');
    imgEl.src = img.src;
    els.avatarContainer.appendChild(imgEl);
  };
  img.src = `https://github.com/${username}.png?size=72`;

  els.usernameDisplay.textContent = username;
  els.repoDisplay.textContent = `${username}/${repoName}`;
  els.repoDisplay.href = `https://github.com/${username}/${repoName}`;
}

function renderStats(stats) {
  els.statEasy.textContent   = stats?.easy   ?? '—';
  els.statMedium.textContent = stats?.medium ?? '—';
  els.statHard.textContent   = stats?.hard   ?? '—';
}

/**
 * Renders a 14-day activity strip using sync history timestamps.
 */
function renderStreak(history) {
  const grid = els.streakGrid;
  if (!grid) return;
  grid.innerHTML = '';

  // Build a map of date-string → count
  const counts = {};
  const now = new Date();
  (history || []).forEach(entry => {
    if (!entry.timestamp) return;
    const d = new Date(entry.timestamp);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    counts[key] = (counts[key] || 0) + 1;
  });

  // Render 14 days (oldest → newest, left → right)
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const count = counts[key] || 0;

    const day = document.createElement('div');
    day.className = 'streak-day';
    day.dataset.count = Math.min(count, 3); // cap at 3 for colour scale
    if (i === 0) day.classList.add('streak-today');

    const dateStr = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    day.title = count > 0 ? `${dateStr}: ${count} sync${count > 1 ? 's' : ''}` : dateStr;

    grid.appendChild(day);
  }
}

function renderAIStatus(enabled, apiKey, model, provider) {
  els.aiToggle.checked = !!enabled;
  const providerLabel = PROVIDER_LABELS[provider] || 'AI';
  const modelName = model || 'gpt-4o-mini';
  if (!enabled) {
    els.aiModelLabel.textContent = 'Disabled';
    els.aiModelLabel.style.color = '';
  } else if (!apiKey) {
    els.aiModelLabel.textContent = `No API key — configure in Settings`;
    els.aiModelLabel.style.color = '#f85149';
  } else {
    els.aiModelLabel.textContent = `${providerLabel}: ${modelName} · active`;
    els.aiModelLabel.style.color = '#3fb950';
  }
}

function renderQueue(queue) {
  const count = Array.isArray(queue) ? queue.length : 0;
  if (count === 0) {
    els.queueDot.className = 'queue-dot idle';
    els.queueText.innerHTML = 'Sync queue empty';
  } else {
    els.queueDot.className = 'queue-dot pending';
    els.queueText.innerHTML = `<span class="queue-count">${count}</span> submission${count > 1 ? 's' : ''} pending sync`;
  }
}

function renderHistory(history) {
  if (!history || history.length === 0) {
    els.historyList.innerHTML = '<div class="empty-history">No syncs yet — submit a solution on LeetCode!</div>';
    els.historyCount.textContent = '';
    return;
  }

  // Show only the most recent sync
  const latest = history[0];
  els.historyCount.textContent = `${history.length} total`;

  const diff  = latest.difficulty || 'Unknown';
  const title = latest.title || latest.problemName || '—';
  const lang  = latest.lang || '';
  const time  = latest.timestamp ? timeAgo(latest.timestamp) : '';

  els.historyList.innerHTML = `
    <div class="history-item">
      <span class="diff-badge ${diffClass(diff)}">${diff.charAt(0)}</span>
      <div class="history-meta">
        <div class="history-title" title="${title}">${title}</div>
        <div class="history-time">${time}</div>
      </div>
      <span class="history-lang">${lang}</span>
    </div>
  `;
}

// ── Main Init ─────────────────────────────────────────────────────────────
async function init() {
  showLoading();
  try {
    await migrateStorageKeys();
    const data = await chrome.storage.local.get(null);

    const token    = data[STORAGE_KEYS.GITHUB_TOKEN];
    const repoName = data[STORAGE_KEYS.REPO_NAME];
    const username = data[STORAGE_KEYS.GITHUB_USERNAME];
    const aiEnabled = !!data[STORAGE_KEYS.AI_ENABLED];
    const { provider, apiKey, model } = resolveActiveAI(data);
    const queue     = data[STORAGE_KEYS.REQUEST_QUEUE]  || [];
    const history   = data[STORAGE_KEYS.SYNC_HISTORY]   || [];
    const stats     = data[STORAGE_KEYS.SOLVED_STATS]   || null;

    if (token && repoName && username) {
      renderProfile(username, repoName);
      renderStats(stats);
      renderStreak(history);
      renderAIStatus(aiEnabled, apiKey, model, provider);
      renderQueue(queue);
      renderHistory(history);
      showConnected();
    } else {
      els.badge.textContent = '● Offline';
      els.badge.className = 'header-badge badge-disconnected';
      showSetup();
    }
  } catch (err) {
    els.badge.textContent = '● Error';
    els.badge.className = 'header-badge badge-disconnected';
    showSetup();
  }
}

// ── Event Listeners ───────────────────────────────────────────────────────
els.settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
els.setupBtn.addEventListener('click',    () => chrome.runtime.openOptionsPage());
els.feedbackLink.addEventListener('click', () => chrome.tabs.create({ url: 'https://github.com/suja0981/CodeLedger' }));

els.logoutBtn.addEventListener('click', async () => {
  if (!confirm('Sign out and unlink your GitHub account?')) return;
  await chrome.storage.local.remove([
    STORAGE_KEYS.GITHUB_TOKEN, STORAGE_KEYS.REPO_NAME, STORAGE_KEYS.GITHUB_USERNAME,
  ]);
  els.badge.textContent = '● Offline';
  els.badge.className = 'header-badge badge-disconnected';
  showSetup();
});

els.aiToggle.addEventListener('change', async () => {
  const enabled = els.aiToggle.checked;
  await chrome.storage.local.set({ [STORAGE_KEYS.AI_ENABLED]: enabled });
  const data = await chrome.storage.local.get(null);
  const { provider, apiKey, model } = resolveActiveAI(data);
  renderAIStatus(enabled, apiKey, model, provider);
});

document.addEventListener('DOMContentLoaded', init);