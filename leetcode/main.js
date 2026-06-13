/**
 * CodeLedger Main Entry Point
 * ------------------------
 * Initializes the CodeLedger extension's content script logic.
 * Sets up UI event listeners, message listeners for LeetCode submission events,
 * and synchronizes extension storage between sync and local.
 *
 * @module leetcode/main
 */

// All imports are now dynamic

/**
 * Initializes the CodeLedger content script.
 * Sets up UI listeners and message listeners for submission events.
 */
export async function main() {
  // Dynamically import all dependencies
  const { getBrowser, CodeLedgerError } = await import(chrome.runtime.getURL('../util.js'));
  const versions = await import(chrome.runtime.getURL('../versions.js'));
  const { loader } = await import(chrome.runtime.getURL('leetcode/core.js'));
  const { init: initUI } = await import(chrome.runtime.getURL('leetcode/ui.js'));

  const api = getBrowser();

  // Initialize UI event listeners (e.g., button clicks)
  initUI();

  // Listen for messages from content script (e.g., submission parsing)
  window.addEventListener('message', (event) => {
    if (event.data.source === 'leetsync-extension' && event.data.type === 'PARSE_SUBMISSION') {
      import('./v2.js').then(module => {
        const LeetCodeV2 = module.LeetCodeV2;
        const leetcode = new LeetCodeV2();
        
        leetcode.getSubmissionFromContentScript(event.data.submissionId)
          .then(result => {
            window.postMessage({
              type: 'PARSE_SUBMISSION_RESPONSE',
              response: result,
              source: 'leetsync-main'
            }, '*');
          })
          .catch(error => {
            window.postMessage({
              type: 'PARSE_SUBMISSION_RESPONSE',
              response: { error: error.message },
              source: 'leetsync-main'
            }, '*');
          });
      }).catch(error => {
        window.postMessage({
          type: 'PARSE_SUBMISSION_RESPONSE',
          response: { error: 'Failed to load LeetCode parser' },
          source: 'leetsync-main'
        }, '*');
      });
    }
    
    if (event.data.source === 'leetsync-extension' && event.data.type === 'LEETCODE_SUBMISSION_SUCCESS') {
      try {
        loader(event.data.submissionId);
      } catch (error) {
      }
    }
  });

  /* One-time migration: promote old sync-storage keys to local storage */
  api.storage.local.get('isSync', data => {
    if (!data || !data.isSync) {
      const keys = ['codeledger_token', 'codeledger_username', 'codeledger_hook'];
      keys.forEach(key => {
        api.storage.sync.get([key], syncData => {
          if (syncData && syncData[key] !== undefined) {
            api.storage.local.set({ [key]: syncData[key] });
          }
        });
      });
      api.storage.local.set({ isSync: true });
    }
  });
}

