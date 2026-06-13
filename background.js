// --- LeetCode Submission Detection ---
chrome.webRequest.onCompleted.addListener(
  details => {
    // Match both URL patterns used by LeetCode:
    // - Old: /submissions/detail/{id}/check/
    // - New: /api/submissions/{id}/check/ or /submissions/{id}/check/
    const submissionIdMatch =
      details.url.match(/\/submissions\/detail\/(\d+)\/check\/?/) ||
      details.url.match(/\/submissions\/(\d+)\/check\/?/);

    if (submissionIdMatch && submissionIdMatch[1]) {
      const submissionId = submissionIdMatch[1];
      // Find the LeetCode tab by its URL, not just the active tab
      chrome.tabs.query({ url: '*://leetcode.com/*' }, tabs => {
        const tab = tabs.find(t => t.active) || tabs[0];
        if (tab) {
          chrome.tabs.sendMessage(tab.id, {
            type: 'LEETCODE_SUBMISSION_SUCCESS',
            submissionId: submissionId,
          }, response => {
            if (chrome.runtime.lastError) {
              console.warn('[CodeLedger] Failed to notify tab of submission:', chrome.runtime.lastError.message);
            }
          });
        }
      });
    }
  },
  {
    urls: [
      'https://leetcode.com/submissions/detail/*/check/',
      'https://leetcode.com/submissions/detail/*/check',
      'https://leetcode.com/submissions/*/check/',
      'https://leetcode.com/submissions/*/check',
      'https://leetcode.com/api/submissions/*/check/',
      'https://leetcode.com/api/submissions/*/check',
    ],
  }
);

// --- GitHub API & Authentication Logic ---
const CLIENT_ID = 'Ov23lim8aatM7uUzH60W';
const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';

// --- Advanced Feature: Retry, Rate-Limiting, and Offline Queue ---
const MAX_RETRIES = 3;
const INITIAL_BACKOFF_MS = 1000; // 1 second
let requestQueue = [];

// Load queue from storage on startup
chrome.storage.local.get('requestQueue', data => {
  if (data.requestQueue) {
    requestQueue = data.requestQueue;
    // Try to process the queue on startup if online
    if (navigator.onLine) {
      processQueue();
    }
  }
});
  
async function githubApiRequest(endpoint, token, options = {}, retries = 0) {
  try {
    const response = await fetch(`https://api.github.com/${endpoint}`, {
      ...options,
      headers: {
        ...options.headers,
        Authorization: `token ${token}`,
        Accept: 'application/vnd.github.v3+json',
      },
    });

    if (!response.ok) {
      // Not a network error, but an API error (4xx, 5xx)
      if (retries < MAX_RETRIES && response.status >= 500) {
        // Retry on server errors (5xx)
        const backoffDelay = INITIAL_BACKOFF_MS * 2 ** retries + Math.random() * 1000;
        await new Promise(resolve => setTimeout(resolve, backoffDelay));
        return githubApiRequest(endpoint, token, options, retries + 1);
      }
      const errorBody = await response.text();
      throw new Error(`GitHub API request failed: ${response.status} ${errorBody}`);
    }

    return response.json();
  } catch (error) {
    // This is likely a network error
    if (retries < MAX_RETRIES) {
      const backoffDelay = INITIAL_BACKOFF_MS * 2 ** retries + Math.random() * 1000;
      await new Promise(resolve => setTimeout(resolve, backoffDelay));
      return githubApiRequest(endpoint, token, options, retries + 1);
    }
    // If it still fails after max retries, queue it
    queueRequest({ endpoint, token, options });
    throw error; // Let the caller know it failed initially
  }
}

function queueRequest(request) {
  requestQueue.push(request);
  chrome.storage.local.set({ requestQueue });
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon.png',
    title: 'CodeLedger — Submission Queued',
    message: 'Could not connect to GitHub. Your submission is queued and will be uploaded when you are back online.',
  });
}

async function processQueue() {
  const processingQueue = [...requestQueue];
  requestQueue = []; // Clear the queue optimistically
  await chrome.storage.local.set({ requestQueue });

  for (const request of processingQueue) {
    try {
      await githubApiRequest(request.endpoint, request.token, request.options);
    } catch (error) {
      // If it fails again, put it back in the queue
      requestQueue.push(request);
      await chrome.storage.local.set({ requestQueue });
    }
  }
}

// Listen for network online event to process the queue
self.addEventListener('online', processQueue);

async function pollForToken(deviceCode, interval, sendResponse) {
  try {
    const response = await fetch(ACCESS_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: CLIENT_ID,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    });
    const data = await response.json();
    if (data.error) {
      if (data.error === 'authorization_pending') {
        setTimeout(() => pollForToken(deviceCode, interval, sendResponse), interval * 1000);
      } else {
        sendResponse({ error: `Authorization failed: ${data.error_description}` });
      }
    } else if (data.access_token) {
      sendResponse({ token: data.access_token });
    }
  } catch (error) {
    sendResponse({ error: `Polling for token failed: ${error.message}` });
  }
}

const getPath = (problem, filename) => {
  return filename ? `${problem}/${filename}` : problem;
};

// --- Single Message Listener for All Extension Communication ---
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'START_AUTH') {
    (async () => {
      try {
        const response = await fetch(DEVICE_CODE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ client_id: CLIENT_ID, scope: 'repo' }),
        });
        if (!response.ok) throw new Error('Failed to get device code from GitHub.');
        const data = await response.json();

        chrome.runtime.sendMessage({
          type: 'DEVICE_CODE_RECEIVED',
          payload: {
            user_code: data.user_code,
            verification_uri: data.verification_uri,
          },
        }, () => {
          if (chrome.runtime.lastError) {
            console.warn('[CodeLedger] Could not forward device code to options page:', chrome.runtime.lastError.message);
          }
        });
        
        pollForToken(data.device_code, data.interval, sendResponse);
      } catch (error) {
        sendResponse({ error: `Initial device code request failed: ${error.message}` });
      }
    })();
    return true; // Keep channel open for async response
  }

  if (request.type === 'GET_USER_INFO') {
    githubApiRequest('user', request.token)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message }));
    return true; // Keep channel open
  }

  if (request.type === 'UPLOAD_FILE') {
    const { token, hook, content, problemName, filename, filepath, sha, commitMsg } = request.payload;
    
    // Get the GitHub username from storage
    chrome.storage.local.get(['codeledger_username'], (data) => {
      const username = data.codeledger_username;
      if (!username) {
        sendResponse({ error: 'GitHub username not found. Please re-authenticate.' });
        return;
      }
      
      // Construct the full repository name: username/repository-name
      const fullRepoName = `${username}/${hook}`;
      const path = filepath || (problemName && filename ? `${problemName}/${filename}` : undefined);
      
      const endpoint = `repos/${fullRepoName}/contents/${path}`;
      const options = {
        method: 'PUT',
        body: JSON.stringify({
          message: commitMsg,
          content: content,
          // Only include sha when updating an existing file.
          // Passing sha: '' for new files causes GitHub to return 422.
          ...(sha ? { sha } : {}),
        }),
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `token ${token}`,
          'Accept': 'application/vnd.github.v3+json',
        },
      };
      
      fetch(`https://api.github.com/${endpoint}`, options)
        .then(async response => {
          const responseBody = await response.text();
          if (!response.ok) {
            const errorResponse = {
              error: `GitHub API request failed: ${response.status} ${responseBody}`,
              status: response.status,
              body: responseBody
            };
            throw errorResponse;
          }
          const json = JSON.parse(responseBody);
          sendResponse({ sha: json.content?.sha });
        })
        .catch(error => {
          if (error.status) {
            sendResponse(error);
          } else {
            sendResponse({ error: error.message });
          }
        });
    });
    return true;
  }

  if (request.type === 'GET_GITHUB_FILE') {
    const { token, hook, directory, filename } = request.payload;
    
    // Get the GitHub username from storage
    chrome.storage.local.get(['codeledger_username'], (data) => {
      const username = data.codeledger_username;
      if (!username) {
        sendResponse({ error: 'GitHub username not found. Please re-authenticate.' });
        return;
      }
      
      // Construct the full repository name: username/repository-name
      const fullRepoName = `${username}/${hook}`;
      const path = getPath(directory, filename);
      const endpoint = `repos/${fullRepoName}/contents/${path}`;
      
      githubApiRequest(endpoint, token)
        .then(sendResponse)
        .catch(error => sendResponse({ error: error.message }));
    });
    return true;
  }

  if (request.type === 'CREATE_REPO') {
    const repoOptions = {
      method: 'POST',
      body: JSON.stringify({ name: request.repoName, description: 'My LeetCode solutions, managed by CodeLedger.' }),
    };
    githubApiRequest('user/repos', request.token, repoOptions)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message }));
    return true; // Keep channel open
  }

  if (request.type === 'SHOW_NOTIFICATION') {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon.png',
      title: request.title || 'CodeLedger',
      message: request.message || ''
    });
    sendResponse({ success: true });
    return true;
  }

  // ── Fetch LeetCode submission details via GraphQL (fallback for background path) ──
  if (request.type === 'LEETCODE_SUBMISSION') {
    const { submissionId } = request.payload;
    (async () => {
      try {
        // Read CSRF token from the LeetCode cookie (requires 'cookies' permission)
        let csrfToken = '';
        try {
          const cookie = await chrome.cookies.get({
            url: 'https://leetcode.com',
            name: 'csrftoken',
          });
          csrfToken = cookie?.value || '';
        } catch (_) { /* cookies permission might not be granted yet */ }

        const graphqlBody = JSON.stringify({
          operationName: 'submissionDetails',
          query: `query submissionDetails($submissionId: Int!) {
            submissionDetails(submissionId: $submissionId) {
              runtime
              runtimeDisplay
              runtimePercentile
              memory
              memoryDisplay
              memoryPercentile
              code
              timestamp
              statusCode
              lang { name verboseName }
              question { questionId titleSlug }
              runtimeError
              compileError
            }
          }`,
          variables: { submissionId: parseInt(submissionId, 10) },
        });

        const headers = {
          'Content-Type': 'application/json',
          'Origin':   'https://leetcode.com',
          'Referer':  'https://leetcode.com/',
        };
        if (csrfToken) headers['x-csrftoken'] = csrfToken;

        const res = await fetch('https://leetcode.com/graphql/', {
          method: 'POST',
          headers,
          credentials: 'include',
          body: graphqlBody,
        });

        if (!res.ok) {
          throw new Error(`LeetCode GraphQL request failed: ${res.status}`);
        }

        const json = await res.json();
        const detail = json?.data?.submissionDetails;

        if (!detail) {
          throw new Error('No submissionDetails in GraphQL response (submission may still be pending)');
        }

        const sc = detail.statusCode;
        const status_display =
          sc === 10 ? 'Accepted'
          : sc === 11 ? 'Wrong Answer'
          : sc === 12 ? 'Memory Limit Exceeded'
          : sc === 14 ? 'Time Limit Exceeded'
          : sc === 15 ? 'Runtime Error'
          : sc === 20 ? 'Compile Error'
          : String(sc);

        sendResponse({
          submissionDetail: {
            code:               detail.code || '',
            lang:               detail.lang?.name || 'unknown',
            status_display,
            questionId:         detail.question?.questionId || '',
            submissionId:       String(submissionId),
            runtime:            detail.runtimeDisplay || detail.runtime || null,
            memory:             detail.memoryDisplay  || detail.memory  || null,
            runtime_percentile: detail.runtimePercentile || null,
            memory_percentile:  detail.memoryPercentile  || null,
          },
        });
      } catch (err) {
        console.error('[CodeLedger] LEETCODE_SUBMISSION handler error:', err.message);
        sendResponse({ error: err.message });
      }
    })();
    return true; // Keep channel open for async response
  }

  // Keep channel open for any other async messages
  return true;
});
