/**
 * Options page logic for CodeLedger extension.
 * Handles authentication, repository creation/linking, AI settings, and UI state.
 *
 * @module config/options
 */

import { startAuthFlow } from './oauth.js';
import { createRepo, getUserInfo } from '../leetcode/api.js';
import {
  STORAGE_KEYS,
  getAISettings,
  migrateLegacyStorage,
  saveAISettings,
  validateOpenAIKey,
  validateGeminiKey,
  validateGroqKey,
  validateOpenRouterKey,
} from './settings.js';

const REPO_NAME_REGEX = /^[a-zA-Z0-9._-]+$/;
const MAX_REPO_NAME_LENGTH = 100;

// ── DOM Helper ───────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

class OptionsManager {
  constructor() {
    this.elements = {};
    this.isInitialized = false;
    this.messageListener = null;
    this.activeTab = 'create'; // 'create' | 'link'
    this.activeAIProvider = 'openai';
    this.credentialsCache = {
      openai: { key: '', model: 'gpt-4o-mini' },
      gemini: { key: '', model: 'gemini-2.0-flash' },
      groq: { key: '', model: 'llama-3.3-70b-versatile' },
      openrouter: { key: '', model: 'google/gemma-3-27b-it:free' },
    };
    this.setupMessageListener();
  }

  setupMessageListener() {
    this.messageListener = request => {
      if (request.type === 'DEVICE_CODE_RECEIVED') {
        this.handleDeviceCodeReceived(request.payload);
      }
      return false;
    };
    chrome.runtime.onMessage.addListener(this.messageListener);
  }

  cleanup() {
    if (this.messageListener) {
      chrome.runtime.onMessage.removeListener(this.messageListener);
    }
  }

  async init() {
    if (this.isInitialized) return;
    await migrateLegacyStorage();
    this.cacheElements();
    this.setupEventListeners();
    await this.loadInitialState();
    await this.loadAISettings();
    this.isInitialized = true;
  }

  cacheElements() {
    const ids = [
      'auth-button',
      'create-repo-button',
      'link-repo-button',
      'logout-button',
      'repo-name',
      'existing-repo-name',
      'auth-section',
      'device-flow-section',
      'user-code',
      'user-code-text',
      'repo-section',
      'settings-section',
      'status-message',
      'repo-link',
      'auth-instructions',
      'auto-sync-checkbox',
      'ai-analysis-toggle',
      'ai-provider-select',
      'ai-api-key',
      'ai-api-key-label',
      'toggle-key-visibility',
      'ai-model-select',
      'ai-language-select',
      'folder-structure-select',
      'save-ai-settings',
      'ai-save-status',
      'ai-settings-body',
      'tab-create',
      'tab-link',
      'panel-create',
      'panel-link',
      'device-link',
    ];

    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) {
        console.warn(`[CodeLedger Options] Element not found: #${id}`);
        continue;
      }
      this.elements[id.replace(/-/g, '_')] = el;
    }
  }

  setupEventListeners() {
    this.elements.auth_button?.addEventListener('click', () => this.handleAuth());
    this.elements.create_repo_button?.addEventListener('click', () => this.handleCreateRepo());
    this.elements.link_repo_button?.addEventListener('click', () => this.handleLinkRepo());
    this.elements.logout_button?.addEventListener('click', () => this.handleLogout());
    this.elements.auto_sync_checkbox?.addEventListener('change', () => this.handleAutoSyncChange());
    this.elements.save_ai_settings?.addEventListener('click', () => this.handleSaveAISettings());
    this.elements.folder_structure_select?.addEventListener('change', () => this.handleFolderStructureChange());

    // Repo name validation (create)
    this.elements.repo_name?.addEventListener('input', e => {
      const v = this.validateRepoName(e.target.value);
      if (!v.valid && e.target.value.trim()) this.setStatus(v.message, true);
      else if (v.valid) this.setStatus('');
    });
    this.elements.repo_name?.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.handleCreateRepo(); }
    });

    // Repo name validation (link)
    this.elements.existing_repo_name?.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.handleLinkRepo(); }
    });

    // Tab switcher
    this.elements.tab_create?.addEventListener('click', () => this.switchTab('create'));
    this.elements.tab_link?.addEventListener('click', () => this.switchTab('link'));

    // Device code copy-to-clipboard
    this.elements.user_code?.addEventListener('click', () => this.copyDeviceCode());
    this.elements.user_code?.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') this.copyDeviceCode();
    });

    // Toggle API key visibility
    this.elements.toggle_key_visibility?.addEventListener('click', () => {
      const input = this.elements.ai_api_key;
      if (!input) return;
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      this.elements.toggle_key_visibility.textContent = isPassword ? '🙈' : '👁';
    });

    // Provider select change listener
    this.elements.ai_provider_select?.addEventListener('change', e => {
      const newProvider = e.target.value;
      const prevProvider = this.activeAIProvider;
      if (prevProvider) {
        this.credentialsCache[prevProvider].key = this.elements.ai_api_key?.value.trim() || '';
        this.credentialsCache[prevProvider].model = this.elements.ai_model_select?.value || '';
      }
      this.activeAIProvider = newProvider;
      this.updateUIForProvider(newProvider);
    });

    // AI toggle: show/hide settings body
    this.elements.ai_analysis_toggle?.addEventListener('change', () => {
      this.updateAISettingsBodyVisibility();
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.refreshState();
    });
  }

  switchTab(tab) {
    this.activeTab = tab;
    const isCreate = tab === 'create';

    this.elements.tab_create?.classList.toggle('tab-active', isCreate);
    this.elements.tab_link?.classList.toggle('tab-active', !isCreate);
    this.elements.tab_create?.setAttribute('aria-selected', String(isCreate));
    this.elements.tab_link?.setAttribute('aria-selected', String(!isCreate));

    this.elements.panel_create?.classList.toggle('hidden', !isCreate);
    this.elements.panel_link?.classList.toggle('hidden', isCreate);

    this.setStatus('');
  }

  copyDeviceCode() {
    const code = this.elements.user_code_text?.textContent;
    if (!code) return;
    navigator.clipboard.writeText(code).then(() => {
      const box = this.elements.user_code;
      const hint = box?.querySelector('.copy-hint');
      if (hint) {
        const prev = hint.textContent;
        hint.textContent = '✓ Copied!';
        box.classList.add('copied');
        setTimeout(() => {
          hint.textContent = prev;
          box.classList.remove('copied');
        }, 2000);
      }
    }).catch(() => {});
  }

  updateAISettingsBodyVisibility() {
    const enabled = this.elements.ai_analysis_toggle?.checked;
    if (this.elements.ai_settings_body) {
      this.elements.ai_settings_body.style.display = enabled ? '' : 'none';
    }
  }

  // ── UI State ─────────────────────────────────────────────────────────
  uiState = {
    showAuth: () => {
      this.elements.auth_section?.classList.remove('hidden');
      this.elements.device_flow_section?.classList.add('hidden');
      this.elements.repo_section?.classList.add('hidden');
      this.elements.settings_section?.classList.add('hidden');
    },
    showDeviceFlow: userCode => {
      this.elements.auth_section?.classList.add('hidden');
      this.elements.device_flow_section?.classList.remove('hidden');
      this.elements.repo_section?.classList.add('hidden');
      this.elements.settings_section?.classList.add('hidden');
      if (this.elements.user_code_text) this.elements.user_code_text.textContent = userCode;
    },
    showRepoCreation: () => {
      this.elements.auth_section?.classList.add('hidden');
      this.elements.device_flow_section?.classList.add('hidden');
      this.elements.repo_section?.classList.remove('hidden');
      this.elements.settings_section?.classList.add('hidden');
    },
    showSettings: (repoName, userName) => {
      this.elements.auth_section?.classList.add('hidden');
      this.elements.device_flow_section?.classList.add('hidden');
      this.elements.repo_section?.classList.add('hidden');
      this.elements.settings_section?.classList.remove('hidden');
      if (this.elements.repo_link) {
        this.elements.repo_link.innerHTML = `<a href="https://github.com/${userName}/${repoName}" target="_blank" rel="noopener noreferrer">${userName}/${repoName}</a>`;
      }
    },
  };

  setStatus(message, isError = false) {
    const el = this.elements.status_message;
    if (!el) return;
    el.textContent = message;
    el.className = 'status-message' + (message ? (isError ? ' is-error' : ' is-success') : '');
    if (!isError && message) {
      setTimeout(() => {
        if (el.textContent === message) { el.textContent = ''; el.className = 'status-message'; }
      }, 5000);
    }
  }

  validateRepoName(repoName) {
    const name = repoName.trim();
    if (!name) return { valid: false, message: 'Repository name is required.' };
    if (name.length > MAX_REPO_NAME_LENGTH) return { valid: false, message: `Max ${MAX_REPO_NAME_LENGTH} characters.` };
    if (!REPO_NAME_REGEX.test(name)) return { valid: false, message: 'Only letters, numbers, hyphens, dots, and underscores.' };
    if (name.startsWith('.') || name.startsWith('-')) return { valid: false, message: 'Cannot start with a dot or hyphen.' };
    if (name.endsWith('.git')) return { valid: false, message: 'Cannot end with .git.' };
    return { valid: true };
  }

  // ── Initial state load ────────────────────────────────────────────────
  async loadInitialState() {
    this.setStatus('');
    try {
      const storage = await chrome.storage.local.get([
        STORAGE_KEYS.GITHUB_TOKEN,
        STORAGE_KEYS.REPO_NAME,
        STORAGE_KEYS.GITHUB_USERNAME,
        STORAGE_KEYS.AUTO_SYNC,
      ]);
      const token    = storage[STORAGE_KEYS.GITHUB_TOKEN];
      const repoName = storage[STORAGE_KEYS.REPO_NAME];
      const username = storage[STORAGE_KEYS.GITHUB_USERNAME];
      const autoSync = !!storage[STORAGE_KEYS.AUTO_SYNC];

      if (this.elements.auto_sync_checkbox) this.elements.auto_sync_checkbox.checked = autoSync;

      if (token && repoName && username) {
        await getUserInfo(token);
        this.uiState.showSettings(repoName, username);
        return;
      }
      if (token) { this.uiState.showRepoCreation(); return; }
      this.uiState.showAuth();
    } catch (error) {
      console.error('[CodeLedger] Error loading initial state:', error);
      this.setStatus('Error loading settings. Please refresh.', true);
      await this.clearStorage();
      this.uiState.showAuth();
    }
  }

  async refreshState() {
    try {
      const storage = await chrome.storage.local.get([
        STORAGE_KEYS.GITHUB_TOKEN, STORAGE_KEYS.REPO_NAME, STORAGE_KEYS.GITHUB_USERNAME,
      ]);
      const { codeledger_token: token, codeledger_hook: repoName, codeledger_username: username } = storage;
      if (token && repoName && username && !this.elements.settings_section?.classList.contains('hidden')) {
        await getUserInfo(token);
        this.uiState.showSettings(repoName, username);
      }
    } catch (error) {
      this.setStatus('Session expired. Please log in again.', true);
      await this.clearStorage();
      this.uiState.showAuth();
    }
  }

  // ── Auth handlers ─────────────────────────────────────────────────────
  handleDeviceCodeReceived(payload) {
    try {
      const { user_code, verification_uri } = payload;
      if (!user_code || !verification_uri) throw new Error('Invalid device code payload.');
      if (this.elements.device_link) {
        this.elements.device_link.href = verification_uri;
      }
      if (this.elements.auth_instructions) {
        this.elements.auth_instructions.innerHTML =
          `Go to <a href="${verification_uri}" target="_blank" rel="noopener noreferrer">${verification_uri}</a> and enter: <b>${user_code}</b>`;
      }
      this.uiState.showDeviceFlow(user_code);
      this.setStatus('Please complete authorization in the new tab.');
    } catch (error) {
      this.setStatus('Error setting up device authentication.', true);
    }
  }

  async handleAuth() {
    try {
      this.setStatus('Starting authentication…');
      if (this.elements.auth_button) this.elements.auth_button.disabled = true;
      const token = await startAuthFlow();
      if (!token) throw new Error('No token received from authentication flow.');
      await chrome.storage.local.set({ [STORAGE_KEYS.GITHUB_TOKEN]: token });
      this.setStatus('Authentication successful! Please link a repository.');
      this.uiState.showRepoCreation();
    } catch (error) {
      this.setStatus(`Authentication failed: ${error.message}`, true);
      this.uiState.showAuth();
    } finally {
      if (this.elements.auth_button) this.elements.auth_button.disabled = false;
    }
  }

  // ── Create new repo ───────────────────────────────────────────────────
  async handleCreateRepo() {
    const repoName = this.elements.repo_name?.value.trim() || '';
    const validation = this.validateRepoName(repoName);
    if (!validation.valid) { this.setStatus(validation.message, true); return; }

    try {
      this.setStatus(`Creating repository "${repoName}"…`);
      if (this.elements.create_repo_button) this.elements.create_repo_button.disabled = true;

      const storage = await chrome.storage.local.get([STORAGE_KEYS.GITHUB_TOKEN]);
      const token = storage[STORAGE_KEYS.GITHUB_TOKEN];
      if (!token) throw new Error('No authentication token found. Please log in first.');

      const repo = await createRepo(token, repoName);
      const userInfo = await getUserInfo(token);
      if (!repo?.name || !userInfo?.login) throw new Error('GitHub did not return repository details.');

      await chrome.storage.local.set({
        [STORAGE_KEYS.REPO_NAME]: repo.name,
        [STORAGE_KEYS.GITHUB_USERNAME]: userInfo.login,
      });
      this.setStatus('Repository created and linked!');
      this.uiState.showSettings(repo.name, userInfo.login);
    } catch (error) {
      if (error.message.includes('already exists') || error.message.includes('422')) {
        this.setStatus(`"${repoName}" already exists. Use the "Link Existing" tab instead.`, true);
      } else if (error.message.includes('401') || error.message.includes('403')) {
        this.setStatus('Authentication expired. Please sign out and sign in again.', true);
      } else if (error.message.includes('network') || error.message.includes('fetch')) {
        this.setStatus('Network error. Check your connection and try again.', true);
      } else {
        this.setStatus(`Error: ${error.message}`, true);
      }
    } finally {
      if (this.elements.create_repo_button) this.elements.create_repo_button.disabled = false;
    }
  }

  // ── Link existing repo ────────────────────────────────────────────────
  async handleLinkRepo() {
    const repoName = this.elements.existing_repo_name?.value.trim() || '';
    const validation = this.validateRepoName(repoName);
    if (!validation.valid) { this.setStatus(validation.message, true); return; }

    try {
      this.setStatus(`Verifying repository "${repoName}"…`);
      if (this.elements.link_repo_button) this.elements.link_repo_button.disabled = true;

      const storage = await chrome.storage.local.get([STORAGE_KEYS.GITHUB_TOKEN]);
      const token = storage[STORAGE_KEYS.GITHUB_TOKEN];
      if (!token) throw new Error('No authentication token found. Please log in first.');

      const userInfo = await getUserInfo(token);
      if (!userInfo?.login) throw new Error('Could not get GitHub user info.');

      // Verify the repo actually exists by calling the GitHub API
      const verifyResponse = await fetch(
        `https://api.github.com/repos/${userInfo.login}/${repoName}`,
        { headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github.v3+json' } }
      );
      if (verifyResponse.status === 404) {
        throw new Error(`Repository "${repoName}" not found on your GitHub account.`);
      }
      if (!verifyResponse.ok) {
        throw new Error(`GitHub API error: ${verifyResponse.status}`);
      }

      await chrome.storage.local.set({
        [STORAGE_KEYS.REPO_NAME]: repoName,
        [STORAGE_KEYS.GITHUB_USERNAME]: userInfo.login,
      });
      this.setStatus('Repository linked successfully!');
      this.uiState.showSettings(repoName, userInfo.login);
    } catch (error) {
      this.setStatus(`Error: ${error.message}`, true);
    } finally {
      if (this.elements.link_repo_button) this.elements.link_repo_button.disabled = false;
    }
  }

  // ── Logout ────────────────────────────────────────────────────────────
  async handleLogout() {
    try {
      this.setStatus('Signing out…');
      if (this.elements.logout_button) this.elements.logout_button.disabled = true;
      await this.clearStorage();
      if (this.elements.repo_name) this.elements.repo_name.value = '';
      if (this.elements.existing_repo_name) this.elements.existing_repo_name.value = '';
      this.setStatus('Signed out successfully.');
      this.uiState.showAuth();
    } catch (error) {
      this.setStatus('Error during sign out — local data cleared.', true);
      this.uiState.showAuth();
    } finally {
      if (this.elements.logout_button) this.elements.logout_button.disabled = false;
    }
  }

  // ── Auto Sync ─────────────────────────────────────────────────────────
  async handleAutoSyncChange() {
    try {
      const autoSync = this.elements.auto_sync_checkbox?.checked;
      await chrome.storage.local.set({ [STORAGE_KEYS.AUTO_SYNC]: autoSync });
      this.setStatus('Auto sync setting saved!');
    } catch (error) {
      this.setStatus('Error saving auto sync setting.', true);
    }
  }

  async handleFolderStructureChange() {
    try {
      const structure = this.elements.folder_structure_select?.value || 'by-problem';
      await chrome.storage.local.set({ folder_structure: structure });
      this.setStatus(`Folder structure set to "${structure}".`);
    } catch (error) {
      this.setStatus('Error saving folder structure.', true);
    }
  }

  // ── AI Settings ───────────────────────────────────────────────────────
  updateUIForProvider(provider) {
    const label = this.elements.ai_api_key_label;
    const input = this.elements.ai_api_key;
    const modelSelect = this.elements.ai_model_select;
    if (!input || !modelSelect) return;

    let labelText = 'OpenAI API Key';
    let placeholderText = 'sk-...';
    let optionsHtml = '';

    if (provider === 'openai') {
      labelText = 'OpenAI API Key';
      placeholderText = 'sk-...';
      optionsHtml = `
        <option value="gpt-4o-mini">gpt-4o-mini (Fast &amp; Affordable ⭐)</option>
        <option value="gpt-4o">gpt-4o (Most Capable)</option>
        <option value="gpt-4">gpt-4 (Legacy)</option>
      `;
    } else if (provider === 'gemini') {
      labelText = 'Google Gemini API Key';
      placeholderText = 'AIzaSy...';
      optionsHtml = `
        <option value="gemini-2.0-flash">gemini-2.0-flash (Recommended ⭐ Fast & Free)</option>
        <option value="gemini-2.0-flash-lite">gemini-2.0-flash-lite (Lightest & Cheapest)</option>
        <option value="gemini-2.5-flash-preview-05-20">gemini-2.5-flash-preview (Most Capable)</option>
        <option value="gemini-1.5-pro">gemini-1.5-pro (Legacy Pro)</option>
      `;
    } else if (provider === 'groq') {
      labelText = 'Groq API Key';
      placeholderText = 'gsk_...';
      optionsHtml = `
        <option value="llama-3.3-70b-versatile">llama-3.3-70b-versatile (Recommended ⭐)</option>
        <option value="llama-3.1-8b-instant">llama-3.1-8b-instant (Ultra Fast)</option>
        <option value="mixtral-8x7b-32768">mixtral-8x7b-32768 (Mixtral)</option>
      `;
    } else if (provider === 'openrouter') {
      labelText = 'OpenRouter API Key';
      placeholderText = 'sk-or-...';
      optionsHtml = `
        <option value="google/gemma-3-27b-it:free">google/gemma-3-27b-it:free (Gemma 3 Free ⭐)</option>
        <option value="meta-llama/llama-3.1-8b-instruct:free">meta-llama/llama-3.1-8b-instruct:free (Llama 3.1 Free)</option>
        <option value="qwen/qwen-2.5-72b-instruct:free">qwen/qwen-2.5-72b-instruct:free (Qwen 2.5 Free)</option>
        <option value="deepseek/deepseek-chat">deepseek/deepseek-chat (DeepSeek Chat - Cheap)</option>
      `;
    }

    if (label) label.textContent = labelText;
    input.placeholder = placeholderText;
    input.value = this.credentialsCache[provider].key;

    modelSelect.innerHTML = optionsHtml;
    modelSelect.value = this.credentialsCache[provider].model || modelSelect.options[0]?.value;
  }

  async loadAISettings() {
    const settings = await getAISettings();
    
    this.credentialsCache = {
      openai: { key: settings.openai_api_key, model: settings.openai_model },
      gemini: { key: settings.gemini_api_key, model: settings.gemini_model },
      groq: { key: settings.groq_api_key, model: settings.groq_model },
      openrouter: { key: settings.openrouter_api_key, model: settings.openrouter_model },
    };

    if (this.elements.ai_analysis_toggle) {
      this.elements.ai_analysis_toggle.checked = settings.enabled;
    }

    const activeProvider = settings.provider || 'openai';
    this.activeAIProvider = activeProvider;
    if (this.elements.ai_provider_select) {
      this.elements.ai_provider_select.value = activeProvider;
    }

    this.updateUIForProvider(activeProvider);

    const data = await chrome.storage.local.get(['ai_language', 'folder_structure']);
    if (this.elements.ai_language_select && data.ai_language) {
      this.elements.ai_language_select.value = data.ai_language;
    }
    if (this.elements.folder_structure_select && data.folder_structure) {
      this.elements.folder_structure_select.value = data.folder_structure;
    }

    this.updateAISettingsBodyVisibility();
  }

  async handleSaveAISettings() {
    const enabled = this.elements.ai_analysis_toggle?.checked ?? false;
    const provider = this.elements.ai_provider_select?.value || 'openai';
    const apiKey  = this.elements.ai_api_key?.value.trim() || '';
    const model   = this.elements.ai_model_select?.value || '';
    const statusEl = this.elements.ai_save_status;

    try {
      if (statusEl) { statusEl.textContent = ''; statusEl.className = 'status-inline'; }
      
      this.credentialsCache[provider].key = apiKey;
      this.credentialsCache[provider].model = model;

      if (enabled && apiKey) {
        if (statusEl) statusEl.textContent = 'Validating key…';
        if (provider === 'openai') {
          await validateOpenAIKey(apiKey);
        } else if (provider === 'gemini') {
          await validateGeminiKey(apiKey);
        } else if (provider === 'groq') {
          await validateGroqKey(apiKey);
        } else if (provider === 'openrouter') {
          await validateOpenRouterKey(apiKey);
        }
      }

      await chrome.storage.local.set({
        [STORAGE_KEYS.AI_ENABLED]: enabled,
        [STORAGE_KEYS.AI_PROVIDER]: provider,
        [STORAGE_KEYS.OPENAI_API_KEY]: this.credentialsCache.openai.key,
        [STORAGE_KEYS.OPENAI_MODEL]: this.credentialsCache.openai.model,
        [STORAGE_KEYS.GEMINI_API_KEY]: this.credentialsCache.gemini.key,
        [STORAGE_KEYS.GEMINI_MODEL]: this.credentialsCache.gemini.model,
        [STORAGE_KEYS.GROQ_API_KEY]: this.credentialsCache.groq.key,
        [STORAGE_KEYS.GROQ_MODEL]: this.credentialsCache.groq.model,
        [STORAGE_KEYS.OPENROUTER_API_KEY]: this.credentialsCache.openrouter.key,
        [STORAGE_KEYS.OPENROUTER_MODEL]: this.credentialsCache.openrouter.model,
        ai_language: this.elements.ai_language_select?.value || 'English',
      });

      if (statusEl) {
        statusEl.textContent = '✓ Settings saved!';
        statusEl.className = 'status-inline is-success';
        setTimeout(() => { if (statusEl.textContent.includes('saved')) { statusEl.textContent = ''; statusEl.className = 'status-inline'; } }, 2500);
      }
    } catch (error) {
      if (statusEl) {
        statusEl.textContent = error.message;
        statusEl.className = 'status-inline is-error';
      }
    }
  }

  // ── Storage ───────────────────────────────────────────────────────────
  async clearStorage() {
    await chrome.storage.local.remove([
      STORAGE_KEYS.GITHUB_TOKEN,
      STORAGE_KEYS.REPO_NAME,
      STORAGE_KEYS.GITHUB_USERNAME,
      STORAGE_KEYS.AUTO_SYNC,
      'github_token',
      'repo_name',
      'github_username',
    ]);
  }
}

// ── Boot ─────────────────────────────────────────────────────────────────
let optionsManager = null;

document.addEventListener('DOMContentLoaded', async () => {
  try {
    optionsManager = new OptionsManager();
    await optionsManager.init();
  } catch (error) {
    console.error('[CodeLedger] Failed to initialize options page:', error);
    const statusEl = $('status-message');
    if (statusEl) {
      statusEl.textContent = 'Failed to load options. Please refresh.';
      statusEl.className = 'status-message is-error';
    }
  }
});

window.addEventListener('beforeunload', () => {
  optionsManager?.cleanup();
});
