// content.js — CodeLedger bridge between background service worker and injected page scripts

// ── Step 1: Inject the page-world interceptor IMMEDIATELY ────────────────────
// This must happen before any LeetCode JS runs so we can intercept fetch/XHR.
// The script runs in the PAGE's main world (not the isolated content-script world).
(function injectInterceptor() {
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('interceptor.js');
  (document.head || document.documentElement).prepend(script);
  script.onload = () => script.remove();
})();

// ── Step 2: Listen for the 'accepted' event fired by the interceptor ─────────
// The page-world script dispatches CustomEvents on window; content scripts can
// listen to them because they share the same DOM.
window.addEventListener('codeledger:accepted', (event) => {
  const { submissionId } = event.detail;
  console.log('[CodeLedger] Submission accepted detected via interceptor, id:', submissionId);

  // Notify the main.js module running in our isolated world
  window.postMessage(
    {
      type: 'LEETCODE_SUBMISSION_SUCCESS',
      submissionId,
      source: 'codeledger-extension',
    },
    '*'
  );
});

// ── Step 3: Load extension modules ───────────────────────────────────────────
let util, leetcodeMain, leetcodeCore;

async function loadModules() {
  try {
    const utilUrl = chrome.runtime.getURL('util.js');
    const utilModule = await import(utilUrl);
    util = utilModule;

    const mainUrl = chrome.runtime.getURL('leetcode/main.js');
    const mainModule = await import(mainUrl);
    leetcodeMain = mainModule;

    const coreUrl = chrome.runtime.getURL('leetcode/core.js');
    const coreModule = await import(coreUrl);
    leetcodeCore = coreModule;

    // Run storage key migration after modules are loaded
    if (util.migrateStorageKeys) {
      try {
        await util.migrateStorageKeys();
      } catch (_migrationError) {
        // Non-fatal
      }
    }

    // Initialize the main functionality (UI launcher, etc.)
    if (leetcodeMain.main) {
      try {
        await leetcodeMain.main();
      } catch (_mainError) {
        // Non-fatal
      }
    }
  } catch (_error) {
    // Don't throw — let the extension continue working in a degraded state
  }
}

// Wait for the page to be fully loaded before starting modules
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', loadModules);
} else {
  loadModules();
}

// ── Step 4: Background → Page message bridge ─────────────────────────────────
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'LEETCODE_SUBMISSION_SUCCESS') {
    // Also handle the webRequest-based trigger as a fallback
    console.log('[CodeLedger] Submission detected via webRequest fallback, id:', request.submissionId);
    window.postMessage(
      {
        type: 'LEETCODE_SUBMISSION_SUCCESS',
        submissionId: request.submissionId,
        source: 'codeledger-extension',
      },
      '*'
    );
    sendResponse({ success: true });
  }

  if (request.type === 'DEVICE_CODE_RECEIVED') {
    window.postMessage(
      {
        type: 'DEVICE_CODE_RECEIVED',
        payload: request.payload,
        source: 'codeledger-extension',
      },
      '*'
    );
    sendResponse({ success: true });
  }

  if (request.type === 'PARSE_SUBMISSION') {
    window.postMessage(
      {
        type: 'PARSE_SUBMISSION',
        submissionId: request.submissionId,
        source: 'codeledger-extension',
      },
      '*'
    );

    // Listen for response from injected script
    const responseHandler = (event) => {
      if (
        event.data.source === 'codeledger-main' &&
        event.data.type === 'PARSE_SUBMISSION_RESPONSE'
      ) {
        window.removeEventListener('message', responseHandler);
        sendResponse(event.data.response);
      }
    };
    window.addEventListener('message', responseHandler);

    const isSubmissionPage = window.location.href.includes('/submissions/');

    // Timeout after 30 seconds
    setTimeout(() => {
      window.removeEventListener('message', responseHandler);
      sendResponse({
        error:
          'Submission parsing timeout after 30 seconds. ' +
          (!isSubmissionPage
            ? 'Not on a submission page.'
            : 'The page may be slow to load. Please try submitting again.'),
        submissionId: request.submissionId,
        timeout: true,
        isSubmissionPage,
      });
    }, 30000);

    return true; // Keep channel open for async response
  }

  return true; // Keep the message channel open
});

// ── Step 5: Page → Background message bridge ─────────────────────────────────
window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  if (event.data.source !== 'codeledger-main') return;

  chrome.runtime.sendMessage(event.data, (response) => {
    if (chrome.runtime.lastError) {
      // Usually fine — background may not always be listening
      return;
    }

    window.postMessage(
      {
        type: event.data.type + '_RESPONSE',
        response,
        source: 'codeledger-extension',
      },
      '*'
    );
  });
});
