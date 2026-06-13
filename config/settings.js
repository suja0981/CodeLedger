/**
 * CodeLedger Settings & Storage Helpers
 * ------------------------------------
 * Central module for all storage keys, feature flags, and persistence helpers.
 * Every chrome.storage.local key used by the extension is defined here.
 */

// ── Storage Key Registry ──────────────────────────────────────────────────
export const STORAGE_KEYS = Object.freeze({
  // Auth
  GITHUB_TOKEN:    'codeledger_token',
  REPO_NAME:       'codeledger_hook',
  GITHUB_USERNAME: 'codeledger_username',
  AUTO_SYNC:       'auto_sync',

  // AI
  AI_ENABLED:      'ai_analysis_enabled',
  AI_PROVIDER:     'ai_provider',
  OPENAI_API_KEY:  'openai_api_key',
  OPENAI_MODEL:    'openai_model',
  GEMINI_API_KEY:  'gemini_api_key',
  GEMINI_MODEL:    'gemini_model',
  GROQ_API_KEY:    'groq_api_key',
  GROQ_MODEL:      'groq_model',
  OPENROUTER_API_KEY: 'openrouter_api_key',
  OPENROUTER_MODEL:   'openrouter_model',
  AI_LANGUAGE:     'ai_language',

  // New features
  SYNC_HISTORY:    'codeledger_history',   // Array of recent sync entries
  SOLVED_STATS:    'codeledger_stats',     // { easy, medium, hard, total }
  FOLDER_STRUCTURE:'folder_structure',   // 'by-problem' | 'by-difficulty' | 'by-topic' | 'by-date'
});

const MAX_HISTORY_ENTRIES = 25;

// ── Legacy Migration ──────────────────────────────────────────────────────
export async function migrateLegacyStorage() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.GITHUB_TOKEN,
    STORAGE_KEYS.REPO_NAME,
    STORAGE_KEYS.GITHUB_USERNAME,
    'github_token',
    'repo_name',
    'github_username',
  ]);

  const updates = {};
  if (!data[STORAGE_KEYS.GITHUB_TOKEN] && data.github_token) updates[STORAGE_KEYS.GITHUB_TOKEN] = data.github_token;
  if (!data[STORAGE_KEYS.REPO_NAME]    && data.repo_name)    updates[STORAGE_KEYS.REPO_NAME]    = data.repo_name;
  if (!data[STORAGE_KEYS.GITHUB_USERNAME] && data.github_username) updates[STORAGE_KEYS.GITHUB_USERNAME] = data.github_username;

  if (Object.keys(updates).length > 0) await chrome.storage.local.set(updates);
  return updates;
}

// ── AI Settings ───────────────────────────────────────────────────────────
export async function getAISettings() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.AI_ENABLED,
    STORAGE_KEYS.AI_PROVIDER,
    STORAGE_KEYS.OPENAI_API_KEY,
    STORAGE_KEYS.OPENAI_MODEL,
    STORAGE_KEYS.GEMINI_API_KEY,
    STORAGE_KEYS.GEMINI_MODEL,
    STORAGE_KEYS.GROQ_API_KEY,
    STORAGE_KEYS.GROQ_MODEL,
    STORAGE_KEYS.OPENROUTER_API_KEY,
    STORAGE_KEYS.OPENROUTER_MODEL,
  ]);

  const provider = data[STORAGE_KEYS.AI_PROVIDER] || 'openai';
  let apiKey = '';
  let model = '';

  if (provider === 'openai') {
    apiKey = data[STORAGE_KEYS.OPENAI_API_KEY] || '';
    model = data[STORAGE_KEYS.OPENAI_MODEL] || 'gpt-4o-mini';
  } else if (provider === 'gemini') {
    apiKey = data[STORAGE_KEYS.GEMINI_API_KEY] || '';
    model = data[STORAGE_KEYS.GEMINI_MODEL] || 'gemini-2.0-flash';
  } else if (provider === 'groq') {
    apiKey = data[STORAGE_KEYS.GROQ_API_KEY] || '';
    model = data[STORAGE_KEYS.GROQ_MODEL] || 'llama-3.3-70b-versatile';
  } else if (provider === 'openrouter') {
    apiKey = data[STORAGE_KEYS.OPENROUTER_API_KEY] || '';
    model = data[STORAGE_KEYS.OPENROUTER_MODEL] || 'google/gemma-3-27b-it:free';
  }

  return {
    enabled: !!data[STORAGE_KEYS.AI_ENABLED],
    provider,
    apiKey,
    model,
    openai_api_key: data[STORAGE_KEYS.OPENAI_API_KEY] || '',
    openai_model: data[STORAGE_KEYS.OPENAI_MODEL] || 'gpt-4o-mini',
    gemini_api_key: data[STORAGE_KEYS.GEMINI_API_KEY] || '',
    gemini_model: data[STORAGE_KEYS.GEMINI_MODEL] || 'gemini-2.0-flash',
    groq_api_key: data[STORAGE_KEYS.GROQ_API_KEY] || '',
    groq_model: data[STORAGE_KEYS.GROQ_MODEL] || 'llama-3.3-70b-versatile',
    openrouter_api_key: data[STORAGE_KEYS.OPENROUTER_API_KEY] || '',
    openrouter_model: data[STORAGE_KEYS.OPENROUTER_MODEL] || 'google/gemma-3-27b-it:free',
  };
}

export async function isAIAnalysisEnabled() {
  const { enabled } = await getAISettings();
  return enabled;
}

export async function saveAISettings({ enabled, apiKey, provider }) {
  const updates = {
    [STORAGE_KEYS.AI_ENABLED]: !!enabled,
  };

  const activeProvider = provider || (await chrome.storage.local.get([STORAGE_KEYS.AI_PROVIDER]))[STORAGE_KEYS.AI_PROVIDER] || 'openai';

  if (activeProvider === 'openai') updates[STORAGE_KEYS.OPENAI_API_KEY] = apiKey || '';
  else if (activeProvider === 'gemini') updates[STORAGE_KEYS.GEMINI_API_KEY] = apiKey || '';
  else if (activeProvider === 'groq') updates[STORAGE_KEYS.GROQ_API_KEY] = apiKey || '';
  else if (activeProvider === 'openrouter') updates[STORAGE_KEYS.OPENROUTER_API_KEY] = apiKey || '';

  await chrome.storage.local.set(updates);
}

export async function validateOpenAIKey(apiKey) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) throw new Error('OpenAI API key is required.');

  const response = await fetch('https://api.openai.com/v1/models', {
    headers: { Authorization: `Bearer ${trimmedKey}` },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `OpenAI API key validation failed (${response.status}). ${errorText || 'Please verify the key and try again.'}`,
    );
  }
  return trimmedKey;
}

export async function validateGeminiKey(apiKey) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) throw new Error('Gemini API key is required.');

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${trimmedKey}`);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Gemini API key validation failed (${response.status}). ${errorText || 'Please verify the key and try again.'}`,
    );
  }
  return trimmedKey;
}

export async function validateGroqKey(apiKey) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) throw new Error('Groq API key is required.');

  const response = await fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${trimmedKey}` },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Groq API key validation failed (${response.status}). ${errorText || 'Please verify the key and try again.'}`,
    );
  }
  return trimmedKey;
}

export async function validateOpenRouterKey(apiKey) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) throw new Error('OpenRouter API key is required.');

  const response = await fetch('https://openrouter.ai/api/v1/auth/key', {
    headers: { Authorization: `Bearer ${trimmedKey}` },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `OpenRouter API key validation failed (${response.status}). ${errorText || 'Please verify the key and try again.'}`,
    );
  }
  return trimmedKey;
}

/** Returns the user's preferred AI response language (default: 'English'). */
export async function getAILanguage() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.AI_LANGUAGE]);
  return data[STORAGE_KEYS.AI_LANGUAGE] || 'English';
}

// ── Folder Structure ──────────────────────────────────────────────────────
/**
 * Returns the user's chosen folder organisation strategy.
 * @returns {'by-problem'|'by-difficulty'|'by-topic'|'by-date'}
 */
export async function getFolderStructure() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.FOLDER_STRUCTURE]);
  return data[STORAGE_KEYS.FOLDER_STRUCTURE] || 'by-problem';
}

// ── Sync History ──────────────────────────────────────────────────────────
/**
 * Returns the array of recent sync entries (newest first).
 * Each entry: { problemName, title, difficulty, lang, timestamp, directory }
 * @returns {Promise<Array>}
 */
export async function getSyncHistory() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.SYNC_HISTORY]);
  return data[STORAGE_KEYS.SYNC_HISTORY] || [];
}

/**
 * Prepends a new sync entry to history and trims to MAX_HISTORY_ENTRIES.
 * @param {{ problemName: string, title: string, difficulty: string, lang: string, timestamp: number, directory: string }} entry
 */
export async function addToSyncHistory(entry) {
  const history = await getSyncHistory();
  history.unshift(entry);
  const trimmed = history.slice(0, MAX_HISTORY_ENTRIES);
  await chrome.storage.local.set({ [STORAGE_KEYS.SYNC_HISTORY]: trimmed });
  return trimmed;
}

// ── Solved Stats ──────────────────────────────────────────────────────────
/**
 * Returns the cumulative solved counts: { easy, medium, hard, total }.
 */
export async function getSolvedStats() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.SOLVED_STATS]);
  return data[STORAGE_KEYS.SOLVED_STATS] || { easy: 0, medium: 0, hard: 0, total: 0 };
}

/**
 * Increments the counter for the given difficulty level.
 * @param {'Easy'|'Medium'|'Hard'|string} difficulty
 */
export async function updateSolvedStats(difficulty) {
  const stats = await getSolvedStats();
  const key = (difficulty || '').toLowerCase();
  if (key === 'easy' || key === 'medium' || key === 'hard') {
    stats[key]  = (stats[key]  || 0) + 1;
    stats.total = (stats.total || 0) + 1;
    await chrome.storage.local.set({ [STORAGE_KEYS.SOLVED_STATS]: stats });
  }
  return stats;
}
