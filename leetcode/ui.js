/**
 * CodeLedger UI Logic
 * -----------------
 * Handles DOM mutation observers, AI button injection, AI modal,
 * and discussion post integration for the CodeLedger extension on LeetCode pages.
 *
 * @module leetcode/ui
 */

import { getBrowser } from '../util.js';
import { discussionMsg, readmeFilename, getGitHubFile, uploadFile, decode } from './api.js';
import { LeetCodeV2 } from './v2.js';
import { getAIHint } from './ai.js';
import { getAISettings, saveAISettings, validateOpenAIKey, getAILanguage, STORAGE_KEYS } from '../config/settings.js';

const api = getBrowser();

// ── Note Modal (inject once) ─────────────────────────────────────────────
function injectNoteModal() {
  if (document.getElementById('codeledger-note-modal')) return;

  const noteStyle = document.createElement('style');
  noteStyle.id = 'codeledger-note-styles';
  noteStyle.textContent = `
    #codeledger-note-modal {
      position: fixed;
      right: 20px;
      top: 72px;
      width: 340px;
      background: #1c1c1c;
      color: #e6edf3;
      border-radius: 10px;
      z-index: 99998;
      box-shadow: 0 8px 32px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.07);
      display: none;
      flex-direction: column;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      border: 1px solid #333;
      overflow: hidden;
    }
    #codeledger-note-modal.visible { display: flex; }
    #codeledger-note-header {
      padding: 10px 13px;
      background: #252525;
      border-bottom: 1px solid #333;
      display: flex; align-items: center; gap: 8px;
      font-size: 13px; font-weight: 700; color: #f0f6fc;
      user-select: none;
    }
    #codeledger-note-header span { flex: 1; }
    #codeledger-note-close {
      background: transparent; border: none; color: #7d8590;
      cursor: pointer; font-size: 14px;
      width: 24px; height: 24px;
      display: flex; align-items: center; justify-content: center;
      border-radius: 4px; transition: background 0.15s;
    }
    #codeledger-note-close:hover { background: #333; color: #e6edf3; }
    #codeledger-note-body { padding: 12px 13px; display: flex; flex-direction: column; gap: 8px; }
    #codeledger-note-textarea {
      width: 100%; height: 110px;
      background: #0d1117; border: 1px solid #30363d;
      border-radius: 6px; color: #e6edf3;
      font-family: inherit; font-size: 12.5px;
      padding: 9px 11px; resize: vertical;
      line-height: 1.6; transition: border-color 0.15s;
    }
    #codeledger-note-textarea:focus { outline: none; border-color: #238636; box-shadow: 0 0 0 3px rgba(35,134,54,0.2); }
    #codeledger-note-textarea::placeholder { color: #484f58; }
    #codeledger-note-actions { display: flex; gap: 6px; }
    #codeledger-note-save {
      flex: 1; padding: 8px 0;
      background: linear-gradient(135deg, #238636, #2ea44f);
      border: none; border-radius: 6px;
      color: white; font-family: inherit; font-size: 12px; font-weight: 600;
      cursor: pointer; transition: opacity 0.15s;
    }
    #codeledger-note-save:hover { opacity: 0.88; }
    #codeledger-note-save:disabled { opacity: 0.45; cursor: not-allowed; }
    #codeledger-note-cancel {
      padding: 8px 12px;
      background: #252525; border: 1px solid #333;
      border-radius: 6px; color: #7d8590;
      font-family: inherit; font-size: 12px; font-weight: 600;
      cursor: pointer; transition: background 0.15s;
    }
    #codeledger-note-cancel:hover { background: #333; color: #e6edf3; }
    #codeledger-note-status { font-size: 11px; min-height: 14px; }
    #codeledger-note-status.ok  { color: #3fb950; }
    #codeledger-note-status.err { color: #f85149; }
  `;
  document.head.appendChild(noteStyle);

  const modal = document.createElement('div');
  modal.id = 'codeledger-note-modal';
  modal.innerHTML = `
    <div id="codeledger-note-header">
      <span>📝 Add Note to GitHub</span>
      <button id="codeledger-note-close" aria-label="Close">✕</button>
    </div>
    <div id="codeledger-note-body">
      <textarea id="codeledger-note-textarea" placeholder="Write your notes, observations, or alternative approaches here…"></textarea>
      <div id="codeledger-note-actions">
        <button id="codeledger-note-save">💾 Save to GitHub</button>
        <button id="codeledger-note-cancel">Cancel</button>
      </div>
      <div id="codeledger-note-status"></div>
    </div>
  `;
  document.body.appendChild(modal);

  document.getElementById('codeledger-note-close').addEventListener('click', () => modal.classList.remove('visible'));
  document.getElementById('codeledger-note-cancel').addEventListener('click', () => modal.classList.remove('visible'));
  document.getElementById('codeledger-note-save').addEventListener('click', handleNoteSave);
}

async function handleNoteClick(event) {
  event.preventDefault();
  injectNoteModal();
  const modal    = document.getElementById('codeledger-note-modal');
  const textarea = document.getElementById('codeledger-note-textarea');
  const status   = document.getElementById('codeledger-note-status');
  modal.classList.add('visible');
  if (status) { status.textContent = ''; status.className = ''; }
  setTimeout(() => textarea?.focus(), 50);
}

async function handleNoteSave() {
  const textarea = document.getElementById('codeledger-note-textarea');
  const saveBtn  = document.getElementById('codeledger-note-save');
  const status   = document.getElementById('codeledger-note-status');
  const note = textarea?.value.trim();

  if (!note) {
    if (status) { status.textContent = 'Note is empty!'; status.className = 'err'; }
    return;
  }

  try {
    if (saveBtn) saveBtn.disabled = true;
    if (status) { status.textContent = 'Saving…'; status.className = ''; }

    // Get auth info
    const storage = await chrome.storage.local.get(['codeledger_token', 'codeledger_hook', 'codeledger_username', 'folder_structure']);
    const token    = storage.codeledger_token;
    const hook     = storage.codeledger_hook;
    const username = storage.codeledger_username;

    if (!token || !hook) throw new Error('Not authenticated. Please configure CodeLedger first.');

    const leetcode = new LeetCodeV2();
    let slug;
    try { slug = leetcode.getProblemNameFromUrl(); } catch { throw new Error('Navigate to a LeetCode problem page first.'); }

    const sanitizedSlug = slug.replace(/[^a-zA-Z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();

    const structure = storage.folder_structure || 'by-problem';
    let directory = sanitizedSlug;
    if (structure === 'by-date') {
      const now = new Date();
      directory = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}/${sanitizedSlug}`;
    }

    const timestamp = new Date().toISOString();
    const noteContent = `# Notes — ${slug}\n\n> Saved on ${timestamp}\n\n${note}\n`;
    const encoded = btoa(unescape(encodeURIComponent(noteContent)));

    // Try to get existing SHA first (so we can update if NOTE.md already exists)
    let sha = '';
    try {
      const existing = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { type: 'GET_GITHUB_FILE', payload: { token, hook, directory, filename: 'NOTE.md' } },
          response => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else if (response?.error) reject(new Error(response.error));
            else resolve(response);
          }
        );
      });
      sha = existing?.sha || '';
    } catch { /* file doesn't exist yet — that's fine */ }

    await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          type: 'UPLOAD_FILE',
          payload: {
            token, hook,
            content: encoded,
            problemName: directory,
            filename: 'NOTE.md',
            sha,
            commitMsg: `Add/update notes for ${slug} - CodeLedger`,
          },
        },
        response => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else if (response?.error) reject(new Error(response.error));
          else resolve(response);
        }
      );
    });

    if (status) { status.textContent = '✓ Note saved to GitHub!'; status.className = 'ok'; }
    setTimeout(() => {
      const modal = document.getElementById('codeledger-note-modal');
      modal?.classList.remove('visible');
      if (status) { status.textContent = ''; status.className = ''; }
    }, 1800);
  } catch (error) {
    if (status) { status.textContent = `Error: ${error.message}`; status.className = 'err'; }
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

// ── Simple markdown → HTML renderer (no external dependencies) ─────────────
function renderMarkdown(md) {
  if (!md) return '';
  let html = md
    // Escape HTML entities first
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    // Fenced code blocks  ```lang\n...\n```
    .replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const langClass = lang ? ` class="lang-${lang}"` : '';
      return `<pre${langClass}><code>${code.trimEnd()}</code></pre>`;
    })
    // Inline code
    .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
    // Headings
    .replace(/^#### (.+)$/gm, '<h4>$1</h4>')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    // Bold + italic
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    // Horizontal rules
    .replace(/^---+$/gm, '<hr>')
    // Bullet lists
    .replace(/^[\s]*[-*] (.+)$/gm, '<li>$1</li>')
    // Numbered lists
    .replace(/^[\s]*\d+\. (.+)$/gm, '<li>$1</li>')
    // Blockquote
    .replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>')
    // Paragraphs: wrap double-newline-separated chunks
    .replace(/\n{2,}/g, '\n</p>\n<p>')
    // Single newlines inside paragraphs
    .replace(/\n(?!<\/?(pre|h[1-6]|li|blockquote|hr|p))/g, '<br>');

  // Wrap list items
  html = html.replace(/(<li>[\s\S]+?<\/li>)+/g, match => `<ul>${match}</ul>`);

  return `<p>${html}</p>`;
}

// ── AI Modal ────────────────────────────────────────────────────────────────
function injectAIModal() {
  if (document.getElementById('codeledger-ai-modal')) return;

  const style = document.createElement('style');
  style.id = 'codeledger-ai-styles';
  style.textContent = `
    #codeledger-ai-modal {
      position: fixed;
      right: 20px;
      top: 72px;
      width: 420px;
      max-height: 82vh;
      background: #1c1c1c;
      color: #e6edf3;
      border-radius: 10px;
      z-index: 99999;
      box-shadow: 0 8px 32px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.07);
      display: none;
      flex-direction: column;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      border: 1px solid #333;
      overflow: hidden;
      resize: both;
    }
    #codeledger-ai-modal.visible { display: flex; }

    /* Header */
    #codeledger-ai-header {
      padding: 11px 14px;
      background: #252525;
      border-bottom: 1px solid #333;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
      user-select: none;
      cursor: grab;
    }
    #codeledger-ai-header:active { cursor: grabbing; }
    #codeledger-ai-title {
      font-size: 13px;
      font-weight: 700;
      color: #f0f6fc;
      flex: 1;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    #codeledger-ai-title::before { content: '🤖'; font-size: 14px; }
    .ls-model-badge {
      font-size: 10px;
      font-weight: 500;
      padding: 2px 6px;
      background: rgba(88,166,255,0.1);
      border: 1px solid rgba(88,166,255,0.2);
      border-radius: 4px;
      color: #58a6ff;
    }
    .ls-header-btn {
      background: transparent;
      border: none;
      color: #7d8590;
      cursor: pointer;
      font-size: 14px;
      width: 24px;
      height: 24px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 4px;
      transition: background 0.15s, color 0.15s;
      flex-shrink: 0;
    }
    .ls-header-btn:hover { background: #333; color: #e6edf3; }

    /* Content area */
    #codeledger-ai-content {
      padding: 16px;
      overflow-y: auto;
      flex: 1;
      font-size: 13px;
      line-height: 1.65;
      color: #c9d1d9;
    }
    #codeledger-ai-content::-webkit-scrollbar { width: 5px; }
    #codeledger-ai-content::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }

    /* Skeleton loader */
    .ls-skeleton-line {
      height: 12px;
      background: linear-gradient(90deg, #2a2a2a 25%, #333 50%, #2a2a2a 75%);
      background-size: 200% 100%;
      animation: ls-shimmer 1.5s infinite;
      border-radius: 6px;
      margin-bottom: 10px;
    }
    @keyframes ls-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

    /* Markdown styles */
    #codeledger-ai-content h1, #codeledger-ai-content h2, #codeledger-ai-content h3, #codeledger-ai-content h4 {
      color: #f0f6fc;
      font-weight: 700;
      margin: 14px 0 6px;
      line-height: 1.3;
    }
    #codeledger-ai-content h1 { font-size: 16px; border-bottom: 1px solid #333; padding-bottom: 6px; }
    #codeledger-ai-content h2 { font-size: 14px; color: #e6edf3; }
    #codeledger-ai-content h3 { font-size: 13px; color: #d2a8ff; }
    #codeledger-ai-content h4 { font-size: 12px; color: #7d8590; text-transform: uppercase; letter-spacing: 0.5px; }
    #codeledger-ai-content p { margin-bottom: 10px; }
    #codeledger-ai-content strong { color: #f0f6fc; font-weight: 600; }
    #codeledger-ai-content em { color: #b3d1ff; font-style: italic; }
    #codeledger-ai-content ul, #codeledger-ai-content ol { padding-left: 18px; margin-bottom: 10px; }
    #codeledger-ai-content li { margin-bottom: 4px; }
    #codeledger-ai-content pre {
      background: #0d1117;
      border: 1px solid #30363d;
      border-radius: 6px;
      padding: 12px;
      overflow-x: auto;
      margin: 10px 0;
    }
    #codeledger-ai-content pre code {
      font-family: 'Fira Code', 'Monaco', 'Menlo', 'Courier New', monospace;
      font-size: 12px;
      color: #e6edf3;
      background: none;
      padding: 0;
      border: none;
    }
    #codeledger-ai-content .inline-code {
      background: rgba(110,118,129,0.2);
      border: 1px solid #30363d;
      border-radius: 4px;
      padding: 1px 5px;
      font-family: 'Fira Code', 'Monaco', monospace;
      font-size: 12px;
      color: #ff7b72;
    }
    #codeledger-ai-content hr { border: none; border-top: 1px solid #30363d; margin: 14px 0; }
    #codeledger-ai-content blockquote {
      border-left: 3px solid #f97316;
      background: rgba(249,115,22,0.07);
      padding: 8px 12px;
      border-radius: 0 6px 6px 0;
      margin: 10px 0;
      color: #e6b87a;
    }

    /* Footer */
    #codeledger-ai-footer {
      padding: 8px 14px;
      background: #1a1a1a;
      border-top: 1px solid #2a2a2a;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-shrink: 0;
    }
    .ls-footer-hint { font-size: 10px; color: #484f58; }
    .ls-copy-btn {
      font-size: 11px;
      font-weight: 500;
      padding: 4px 10px;
      background: #252525;
      border: 1px solid #333;
      border-radius: 5px;
      color: #7d8590;
      cursor: pointer;
      transition: all 0.15s;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .ls-copy-btn:hover { background: #333; color: #e6edf3; border-color: #444; }
    .ls-copy-btn.copied { color: #3fb950; border-color: rgba(63,185,80,0.3); }

    /* API key prompt styles */
    .ls-api-prompt { display: flex; flex-direction: column; gap: 12px; }
    .ls-api-prompt label { font-size: 12px; font-weight: 600; color: #c9d1d9; }
    .ls-api-input {
      width: 100%;
      padding: 9px 12px;
      background: #0d1117;
      border: 1px solid #30363d;
      border-radius: 6px;
      color: #e6edf3;
      font-size: 13px;
      font-family: inherit;
      transition: border-color 0.15s;
    }
    .ls-api-input:focus { outline: none; border-color: #238636; box-shadow: 0 0 0 3px rgba(35,134,54,0.2); }
    .ls-api-input::placeholder { color: #484f58; }
    .ls-api-actions { display: flex; gap: 8px; }
    .ls-btn {
      flex: 1;
      padding: 8px 12px;
      border: none;
      border-radius: 6px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s;
    }
    .ls-btn-primary { background: #238636; color: white; }
    .ls-btn-primary:hover { background: #2ea44f; }
    .ls-btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }
    .ls-btn-ghost { background: #252525; color: #7d8590; border: 1px solid #333; }
    .ls-btn-ghost:hover { background: #333; color: #e6edf3; }
    .ls-status-text { font-size: 11px; min-height: 16px; }
    .ls-error { color: #f85149; }
    .ls-success { color: #3fb950; }
  `;
  document.head.appendChild(style);

  const modal = document.createElement('div');
  modal.id = 'codeledger-ai-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-label', 'CodeLedger AI Analysis');
  modal.innerHTML = `
    <div id="codeledger-ai-header">
      <span id="codeledger-ai-title">AI Analysis</span>
      <button class="ls-header-btn" id="codeledger-ai-close" title="Close" aria-label="Close AI panel">✕</button>
    </div>
    <div id="codeledger-ai-content"></div>
    <div id="codeledger-ai-footer">
      <span class="ls-footer-hint">Powered by OpenAI</span>
      <button class="ls-copy-btn" id="codeledger-ai-copy" title="Copy analysis to clipboard">📋 Copy</button>
    </div>
  `;
  document.body.appendChild(modal);

  // Close button
  document.getElementById('codeledger-ai-close').addEventListener('click', () => {
    modal.classList.remove('visible');
  });

  // Copy button
  document.getElementById('codeledger-ai-copy').addEventListener('click', () => {
    const content = document.getElementById('codeledger-ai-content');
    const text = content?.innerText || '';
    if (!text.trim()) return;
    navigator.clipboard.writeText(text).then(() => {
      const btn = document.getElementById('codeledger-ai-copy');
      btn.textContent = '✓ Copied!';
      btn.classList.add('copied');
      setTimeout(() => { btn.textContent = '📋 Copy'; btn.classList.remove('copied'); }, 2000);
    }).catch(() => {});
  });

  // Drag to reposition
  makeDraggable(modal, document.getElementById('codeledger-ai-header'));

  // Update model badge with active provider
  chrome.storage.local.get(null).then(data => {
    const provider = data['ai_provider'] || 'openai';
    const providerLabels = { openai: 'OpenAI', gemini: 'Gemini', groq: 'Groq', openrouter: 'OpenRouter' };
    const modelKeys = { openai: 'openai_model', gemini: 'gemini_model', groq: 'groq_model', openrouter: 'openrouter_model' };
    const defaultModels = { openai: 'gpt-4o-mini', gemini: 'gemini-2.0-flash', groq: 'llama-3.3-70b-versatile', openrouter: 'google/gemma-3-27b-it:free' };
    const model = data[modelKeys[provider]] || defaultModels[provider] || 'unknown';
    const label = providerLabels[provider] || provider;

    const title = document.getElementById('codeledger-ai-title');
    const badge = document.createElement('span');
    badge.className = 'ls-model-badge';
    badge.id = 'codeledger-model-badge';
    badge.textContent = `${label}: ${model}`;
    title.appendChild(badge);

    // Update footer hint
    const footerHint = document.querySelector('#codeledger-ai-footer .ls-footer-hint');
    if (footerHint) footerHint.textContent = `Powered by ${label}`;
  }).catch(() => {});
}

function makeDraggable(el, handle) {
  let startX, startY, startRight, startTop;
  handle.addEventListener('mousedown', e => {
    startX = e.clientX;
    startY = e.clientY;
    const rect = el.getBoundingClientRect();
    startRight = window.innerWidth - rect.right;
    startTop = rect.top;
    e.preventDefault();

    const onMove = e => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      el.style.right = Math.max(0, startRight - dx) + 'px';
      el.style.top = Math.max(0, startTop + dy) + 'px';
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

function showSkeleton(container) {
  container.innerHTML = `
    <div class="ls-skeleton-line" style="width:60%"></div>
    <div class="ls-skeleton-line" style="width:90%"></div>
    <div class="ls-skeleton-line" style="width:75%"></div>
    <div class="ls-skeleton-line" style="width:85%"></div>
    <div class="ls-skeleton-line" style="width:50%;margin-top:16px"></div>
    <div class="ls-skeleton-line" style="width:95%"></div>
    <div class="ls-skeleton-line" style="width:80%"></div>
  `;
}

// ── API Key Prompt ──────────────────────────────────────────────────────────
function renderAPIKeyPrompt(container) {
  return new Promise(resolve => {
    container.innerHTML = `
      <div class="ls-api-prompt">
        <div style="font-size:12px;color:#8b949e;line-height:1.5;">
          Enter your OpenAI API key to enable AI analysis. It will be saved locally and never sent to any third-party server.
        </div>
        <div>
          <label for="codeledger-api-key-input">OpenAI API Key</label>
          <input
            id="codeledger-api-key-input"
            type="password"
            class="ls-api-input"
            placeholder="sk-..."
          />
        </div>
        <div class="ls-api-actions">
          <button id="codeledger-save-api-key" class="ls-btn ls-btn-primary">Save &amp; Continue</button>
          <button id="codeledger-open-options" class="ls-btn ls-btn-ghost">Open Settings</button>
        </div>
        <div id="codeledger-api-key-status" class="ls-status-text"></div>
      </div>
    `;

    const input  = document.getElementById('codeledger-api-key-input');
    const saveBtn = document.getElementById('codeledger-save-api-key');
    const optBtn  = document.getElementById('codeledger-open-options');
    const statusEl = document.getElementById('codeledger-api-key-status');

    input?.focus();

    const save = async () => {
      const apiKey = input?.value.trim();
      if (!apiKey) { if (statusEl) { statusEl.textContent = 'Please enter your API key.'; statusEl.className = 'ls-status-text ls-error'; } return; }
      if (saveBtn) saveBtn.disabled = true;
      if (statusEl) { statusEl.textContent = 'Validating key…'; statusEl.className = 'ls-status-text'; }
      try {
        const validatedKey = await validateOpenAIKey(apiKey);
        await saveAISettings({ enabled: true, apiKey: validatedKey });
        await chrome.storage.local.set({ [STORAGE_KEYS.AI_PROVIDER]: 'openai' });
        if (statusEl) { statusEl.textContent = 'Saved! Loading analysis…'; statusEl.className = 'ls-status-text ls-success'; }
        resolve({
          apiKey: validatedKey,
          model: 'gpt-4o-mini',
          provider: 'openai',
          enabled: true
        });
      } catch (error) {
        if (saveBtn) saveBtn.disabled = false;
        if (statusEl) { statusEl.textContent = error.message; statusEl.className = 'ls-status-text ls-error'; }
      }
    };

    saveBtn?.addEventListener('click', save);
    optBtn?.addEventListener('click', () => { chrome.runtime.openOptionsPage(); resolve(null); });
    input?.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
  });
}

async function ensureAIConfiguration(container) {
  const settings = await getAISettings();
  if (settings.apiKey) {
    if (!settings.enabled) {
      await chrome.storage.local.set({ [STORAGE_KEYS.AI_ENABLED]: true });
      settings.enabled = true;
    }
    return settings;
  }
  return renderAPIKeyPrompt(container);
}

// ── Monaco Code Extraction ──────────────────────────────────────────────────
/**
 * Gets the code from the LeetCode Monaco editor.
 *
 * Strategy:
 *  1. Ask interceptor.js (page main world) via postMessage → it has full
 *     access to window.monaco and responds with the code.
 *  2. If no response within 2 s, fall back to reading .view-line DOM nodes
 *     directly (works when Monaco renders text to the DOM even without API).
 *
 * NOTE: We can NOT inject inline <script> tags here because LeetCode's
 * Content-Security-Policy blocks 'unsafe-inline' scripts.
 */
function getMonacoCode() {
  return new Promise((resolve) => {
    const requestId = 'cl_' + Date.now();
    let settled = false;

    const settle = (code) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      resolve(code || '');
    };

    // Listen for the response from interceptor.js
    const onMessage = (event) => {
      if (
        event.data?.type === 'CODELEDGER_CODE_RESPONSE' &&
        event.data?.requestId === requestId
      ) {
        settle(event.data.code || '');
      }
    };
    window.addEventListener('message', onMessage);

    // Ask the page-world script for Monaco code
    window.postMessage({ type: 'CODELEDGER_GET_CODE', requestId }, '*');

    // Fallback: if interceptor doesn't respond in 2 s, read DOM directly
    setTimeout(() => {
      if (settled) return;
      let code = '';
      try {
        // Try all known LeetCode editor selectors
        const selectors = [
          '.view-lines .view-line',
          '[class*="view-line"]',
          '.CodeMirror-line',
        ];
        for (const sel of selectors) {
          const els = document.querySelectorAll(sel);
          if (els.length > 0) {
            code = Array.from(els)
              .map((el) => el.innerText ?? el.textContent)
              .join('\n');
            if (code.trim()) break;
          }
        }
      } catch (_) {}
      settle(code);
    }, 2000);
  });
}


// ── AI Button Click Handler ─────────────────────────────────────────────────
async function handleAIClick(event) {
  event.preventDefault();
  injectAIModal();

  const modal   = document.getElementById('codeledger-ai-modal');
  const content = document.getElementById('codeledger-ai-content');
  const badge   = document.getElementById('codeledger-model-badge');

  modal.classList.add('visible');
  showSkeleton(content);

  try {
    const settings = await ensureAIConfiguration(content);
    if (!settings || !settings.apiKey) return;

    const { apiKey, model, provider } = settings;

    // Update model badge
    if (badge) badge.textContent = `${provider.toUpperCase()}: ${model}`;

    showSkeleton(content);

    const leetcode = new LeetCodeV2();
    const slug     = leetcode.getProblemNameFromUrl();
    const detail   = await leetcode.getQuestionDetail(slug);
    const problem  = leetcode.getQuestionFromDetail(detail);
    const code     = await getMonacoCode();
    const language = await getAILanguage().catch(() => 'English');

    if (!code || code.trim() === '') {
      content.innerHTML = '<p style="color:#f85149">⚠️ Could not extract code from editor. Make sure the editor is visible and try again.</p>';
      return;
    }

    const explanation = await getAIHint({ code, problem, apiKey, model, provider, language });
    content.innerHTML = renderMarkdown(explanation);
  } catch (error) {
    content.innerHTML = `<p style="color:#f85149">⚠️ <strong>Error:</strong> ${error.message}</p>`;
  }
}

// ── Floating Launcher (replaces brittle toolbar injection) ─────────────────
/**
 * Creates a self-contained floating launcher docked to the right edge.
 * - Completely independent of LeetCode's DOM — never inserts into their toolbar.
 * - Draggable vertically so the user can reposition it freely.
 * - Collapses to a slim tab when not hovered.
 * - Auto-shown only on /problems/* pages.
 */
function injectFloatingLauncher() {
  if (document.getElementById('codeledger-launcher')) return;

  const style = document.createElement('style');
  style.id = 'codeledger-launcher-styles';
  style.textContent = `
    #codeledger-launcher {
      position: fixed;
      right: 0;
      top: 42%;
      z-index: 99990;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 2px;
      user-select: none;
      touch-action: none;
    }

    /* ── Individual button row ── */
    .ls-btn-row {
      display: flex;
      align-items: center;
      justify-content: flex-end;
    }

    /* ── The pill button ── */
    .ls-pill {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 0 10px 0 8px;
      height: 30px;
      border: none;
      border-radius: 6px 0 0 6px;
      cursor: pointer;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.2px;
      white-space: nowrap;
      overflow: hidden;
      max-width: 30px;          /* icon-only by default */
      transition: max-width 0.22s cubic-bezier(0.4,0,0.2,1),
                  opacity 0.15s,
                  box-shadow 0.15s;
      box-shadow: -2px 1px 8px rgba(0,0,0,0.32);
      position: relative;
    }
    .ls-pill:hover {
      max-width: 130px;         /* expand to show label */
      box-shadow: -3px 2px 12px rgba(0,0,0,0.45);
    }
    .ls-pill .ls-icon {
      font-size: 13px;
      flex-shrink: 0;
      line-height: 1;
    }
    .ls-pill .ls-label {
      opacity: 0;
      max-width: 0;
      overflow: hidden;
      transition: opacity 0.18s 0.04s, max-width 0.22s;
      color: rgba(255,255,255,0.92);
      font-size: 10.5px;
    }
    .ls-pill:hover .ls-label {
      opacity: 1;
      max-width: 90px;
    }

    /* ── AI button — indigo/blue ── */
    #ls-ai-btn {
      background: linear-gradient(135deg, #1e40af 0%, #0369a1 100%);
      color: #eff6ff;
      margin-bottom: 1px;
    }
    #ls-ai-btn:hover { background: linear-gradient(135deg, #2563eb 0%, #0284c7 100%); }

    /* ── Note button — emerald ── */
    #ls-note-btn {
      background: linear-gradient(135deg, #065f46 0%, #047857 100%);
      color: #ecfdf5;
    }
    #ls-note-btn:hover { background: linear-gradient(135deg, #059669 0%, #10b981 100%); }

    /* ── Drag grip ── */
    #ls-grip {
      width: 20px;
      height: 40px;
      cursor: ns-resize;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 3px;
      opacity: 0.35;
      transition: opacity 0.15s;
      margin-right: 2px;
      padding-top: 2px;
    }
    #ls-grip:hover { opacity: 0.7; }
    #ls-grip span {
      display: block;
      width: 12px;
      height: 1.5px;
      background: #e6edf3;
      border-radius: 2px;
    }

    /* ── Hidden on non-problem pages ── */
    #codeledger-launcher.ls-hidden { display: none !important; }
  `;
  document.head.appendChild(style);

  const launcher = document.createElement('div');
  launcher.id = 'codeledger-launcher';
  launcher.innerHTML = `
    <div id="ls-grip">
      <span></span><span></span><span></span>
    </div>
    <div class="ls-btn-row">
      <button id="ls-ai-btn" class="ls-pill" title="AI Problem Analysis" aria-label="AI Analysis">
        <span class="ls-icon">✦</span>
        <span class="ls-label">AI Analysis</span>
      </button>
    </div>
    <div class="ls-btn-row">
      <button id="ls-note-btn" class="ls-pill" title="Add Note to GitHub" aria-label="Add Note">
        <span class="ls-icon">✎</span>
        <span class="ls-label">Add Note</span>
      </button>
    </div>
  `;
  document.body.appendChild(launcher);


  // ── Button events ──
  document.getElementById('ls-ai-btn').addEventListener('click', handleAIClick);
  document.getElementById('ls-note-btn').addEventListener('click', handleNoteClick);




  // ── Vertical drag via grip ──
  const grip = document.getElementById('ls-grip');
  let startY, startTop;
  grip.addEventListener('mousedown', e => {
    startY   = e.clientY;
    startTop = launcher.getBoundingClientRect().top;
    e.preventDefault();

    const onMove = e => {
      const dy = e.clientY - startY;
      const newTop = Math.max(10, Math.min(window.innerHeight - 100, startTop + dy));
      launcher.style.top = newTop + 'px';
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  updateLauncherVisibility();
}

function updateLauncherVisibility() {
  const launcher = document.getElementById('codeledger-launcher');
  if (!launcher) return;
  const isProblemPage = /\/problems\/.+/.test(window.location.pathname);
  launcher.classList.toggle('ls-hidden', !isProblemPage);
}

function initAIButtonObserver() {
  setTimeout(injectFloatingLauncher, 600);

  // Watch for SPA navigation to show/hide the launcher
  let lastPath = window.location.pathname;
  new MutationObserver(() => {
    if (window.location.pathname !== lastPath) {
      lastPath = window.location.pathname;
      if (!document.getElementById('codeledger-launcher')) {
        injectFloatingLauncher();
      } else {
        updateLauncherVisibility();
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}

// ── Discussion Post Integration ─────────────────────────────────────────────
async function updateReadmeWithDiscussionPost(addition, directory, filename, commitMsg, shouldPrepend) {
  const { codeledger_token, codeledger_hook } = await api.storage.local.get([
    'codeledger_token',
    'codeledger_hook',
  ]);
  const data = await getGitHubFile(codeledger_token, codeledger_hook, directory, filename);
  const existingContent = decode(data.content);
  const newContent = shouldPrepend ? addition + existingContent : existingContent + addition;
  return uploadFile(newContent, directory, filename, commitMsg, { sha: data.sha });
}

let discussionPostListener = null;

function initDiscussionPostListener() {
  if (discussionPostListener) {
    document.removeEventListener('click', discussionPostListener);
  }

  discussionPostListener = event => {
    const element = event.target;
    const oldPath = window.location.pathname;

    if (
      element &&
      (element.classList.contains('icon__3Su4') ||
        element.parentElement?.classList.contains('icon__3Su4') ||
        element.parentElement?.classList.contains('btn-content-container__214G') ||
        element.parentElement?.classList.contains('header-right__2UzF'))
    ) {
      setTimeout(() => {
        if (
          oldPath !== window.location.pathname &&
          oldPath === window.location.pathname.substring(0, oldPath.length) &&
          !Number.isNaN(window.location.pathname.charAt(oldPath.length))
        ) {
          const date = new Date();
          const currentDate = `${date.getDate()}/${date.getMonth()}/${date.getFullYear()} at ${date.getHours()}:${date.getMinutes()}`;
          const addition = `[Discussion Post (created on ${currentDate})](${window.location})  \n`;
          const problemName = window.location.pathname.split('/')[2];
          updateReadmeWithDiscussionPost(addition, problemName, readmeFilename, discussionMsg, true);
        }
      }, 1000);
    }
  };

  document.addEventListener('click', discussionPostListener);
}

function cleanup() {
  if (discussionPostListener) {
    document.removeEventListener('click', discussionPostListener);
  }
}

export function init() {
  cleanup();
  initAIButtonObserver();
  initDiscussionPostListener();
}
