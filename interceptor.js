/**
 * interceptor.js — Runs in the LeetCode PAGE's main world.
 * 1. Wraps window.fetch / XHR to detect accepted submissions.
 * 2. Responds to CODELEDGER_GET_CODE requests so ui.js can extract Monaco code
 *    without needing unsafe inline scripts (which LeetCode's CSP would block).
 */
(function () {
  if (window.__codeledger_interceptor__) return;
  window.__codeledger_interceptor__ = true;

  const _fetch = window.fetch.bind(window);

  window.fetch = async function (...args) {
    const response = await _fetch(...args);

    try {
      const url =
        typeof args[0] === 'string'
          ? args[0]
          : args[0] instanceof Request
          ? args[0].url
          : '';

      // Match both /submissions/detail/{id}/check and /submissions/{id}/check
      const isCheckUrl =
        url &&
        (url.includes('/submissions/detail/') || url.includes('/submissions/')) &&
        url.includes('/check');

      if (isCheckUrl) {
        const clone = response.clone();
        clone
          .json()
          .then((data) => {
            // LeetCode status_code 10 = Accepted, state = 'SUCCESS'
            const accepted =
              data &&
              (data.status_code === 10 ||
                data.status_msg === 'Accepted' ||
                (data.state === 'SUCCESS' && data.run_success === true));

            if (accepted) {
              // Extract submissionId from URL  e.g. /submissions/detail/1234567/check/
              const idMatch = url.match(/\/(\d{6,})\//g);
              const submissionId = idMatch
                ? idMatch[idMatch.length - 1].replace(/\//g, '')
                : null;

              if (submissionId) {
                window.dispatchEvent(
                  new CustomEvent('codeledger:accepted', {
                    detail: {
                      submissionId,
                      lang: data.lang || data.pretty_lang || '',
                      runtime: data.status_runtime || '',
                      memory: data.status_memory || '',
                      runtimePercentile: data.runtime_percentile || null,
                      memoryPercentile: data.memory_percentile || null,
                    },
                  })
                );
              }
            }
          })
          .catch(() => {});
      }
    } catch (_) {}

    return response;
  };

  // Also intercept XMLHttpRequest for older LeetCode code paths
  const OrigXHR = window.XMLHttpRequest;
  function PatchedXHR() {
    const xhr = new OrigXHR();
    let _url = '';

    const origOpen = xhr.open.bind(xhr);
    xhr.open = function (method, url, ...rest) {
      _url = url;
      return origOpen(method, url, ...rest);
    };

    xhr.addEventListener('load', function () {
      try {
        const isCheckUrl =
          _url &&
          ((_url.includes('/submissions/detail/') || _url.includes('/submissions/')) &&
            _url.includes('/check'));

        if (isCheckUrl && xhr.status === 200) {
          const data = JSON.parse(xhr.responseText);
          const accepted =
            data &&
            (data.status_code === 10 ||
              data.status_msg === 'Accepted' ||
              (data.state === 'SUCCESS' && data.run_success === true));

          if (accepted) {
            const idMatch = _url.match(/\/(\d{6,})\//g);
            const submissionId = idMatch
              ? idMatch[idMatch.length - 1].replace(/\//g, '')
              : null;

            if (submissionId) {
              window.dispatchEvent(
                new CustomEvent('codeledger:accepted', {
                  detail: {
                    submissionId,
                    lang: data.lang || data.pretty_lang || '',
                    runtime: data.status_runtime || '',
                    memory: data.status_memory || '',
                    runtimePercentile: data.runtime_percentile || null,
                    memoryPercentile: data.memory_percentile || null,
                  },
                })
              );
            }
          }
        }
      } catch (_) {}
    });

    return xhr;
  }
  PatchedXHR.prototype = OrigXHR.prototype;
  window.XMLHttpRequest = PatchedXHR;
  // ── Code extraction for AI Analysis ───────────────────────────────────────
  // ui.js (content-script isolated world) can't access window.monaco directly.
  // It sends a CODELEDGER_GET_CODE message; we reply with the code from Monaco
  // (or DOM fallback), keeping everything in the page's main world.
  window.addEventListener('message', (event) => {
    if (!event.data || event.data.type !== 'CODELEDGER_GET_CODE') return;

    let code = '';

    // Primary: Monaco editor API
    try {
      if (window.monaco && window.monaco.editor) {
        const models = window.monaco.editor.getModels();
        if (models.length > 0) {
          code = models[0].getValue();
        }
      }
    } catch (_) {}

    // Fallback: read visible lines from the editor DOM
    if (!code) {
      try {
        const lineEls = document.querySelectorAll('.view-lines .view-line');
        if (lineEls.length > 0) {
          code = Array.from(lineEls)
            .map((el) => el.innerText ?? el.textContent)
            .join('\n');
        }
      } catch (_) {}
    }

    // Fallback 2: CodeMirror (older LeetCode)
    if (!code) {
      try {
        const cm = document.querySelector('.CodeMirror');
        if (cm && cm.CodeMirror) {
          code = cm.CodeMirror.getValue();
        }
      } catch (_) {}
    }

    window.postMessage(
      { type: 'CODELEDGER_CODE_RESPONSE', requestId: event.data.requestId, code },
      '*'
    );
  });

})();
