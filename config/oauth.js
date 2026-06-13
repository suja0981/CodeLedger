/**
 * GitHub OAuth Device Flow constants and logic for CodeLedger extension.
 * Handles device code retrieval and polling for access tokens.
 * @module config/oauth
 */

/**
 * GitHub OAuth App Client ID
 * @constant {string}
 */
const CLIENT_ID = 'Ov23lim8aatM7uUzH60W';

/**
 * GitHub Device Code endpoint
 * @constant {string}
 */
const DEVICE_CODE_URL = 'https://github.com/login/device/code';

/**
 * GitHub Access Token endpoint
 * @constant {string}
 */
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';

/**
 * Proxy endpoint for exchanging device code for access token (to avoid CORS issues)
 * @constant {string}
 */
const TOKEN_PROXY_URL = 'https://github-oauth-token-1.fly.dev/token';

/**
 * Maximum polling attempts before timeout (10 minutes with 5-second intervals)
 * @constant {number}
 */
const MAX_POLLING_ATTEMPTS = 120;

/**
 * Default polling interval in seconds
 * @constant {number}
 */
const DEFAULT_POLLING_INTERVAL = 5;

/**
 * Step 1: Get the device and user codes from GitHub for device flow authentication.
 * @returns {Promise<Object>} Device code response from GitHub (device_code, user_code, verification_uri, etc.)
 * @throws {Error} If the request fails or the response is invalid.
 */
export async function getDeviceCode() {
  try {
    const response = await fetch(DEVICE_CODE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_id: CLIENT_ID,
        scope: 'repo',
      }),
    });

    if (!response.ok) {
      throw new Error(`Could not contact GitHub. (Status: ${response.status} ${response.statusText}) Please check your network connection and try again.`);
    }

    const data = await response.json();
    // Validate response structure
    if (!data.device_code || !data.user_code || !data.verification_uri) {
      throw new Error('Unexpected response from GitHub. Please try again later.');
    }
    return data;
  } catch (error) {
    console.error('Failed to get device code:', error);
    throw new Error(`Failed to start GitHub authentication: ${error.message}`);
  }
}

/**
 * Step 2: Poll for the access token using the device code.
 * @param {string} deviceCode - The device code received from GitHub.
 * @param {number} [interval=DEFAULT_POLLING_INTERVAL] - Polling interval in seconds.
 * @returns {Promise<string>} The GitHub access token.
 * @throws {Error} If polling fails, times out, or is denied by the user.
 */
export function pollForToken(deviceCode, interval = DEFAULT_POLLING_INTERVAL) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    let currentInterval = interval;
    let intervalId;

    const cleanup = () => {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const poll = async () => {
      attempts++;
      // Timeout after max attempts
      if (attempts > MAX_POLLING_ATTEMPTS) {
        cleanup();
        reject(new Error('Authorization timed out. Please try authenticating again.'));
        return;
      }
      try {
        const response = await fetch(TOKEN_PROXY_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            device_code: deviceCode,
          }),
        });

        // Handle rate limiting
        if (response.status === 429) {
          cleanup();
          currentInterval += 5;
          intervalId = setInterval(poll, currentInterval * 1000);
          return;
        }

        if (!response.ok) {
          // Log and continue polling for non-fatal errors
          console.warn(`Polling attempt ${attempts} failed: ${response.status}`);
          return;
        }

        const data = await response.json();
        if (data.error) {
          switch (data.error) {
            case 'authorization_pending':
              // User has not yet authorized, continue polling
              break;
            case 'slow_down':
              // Increase polling interval
              cleanup();
              currentInterval += 5;
              intervalId = setInterval(poll, currentInterval * 1000);
              break;
            case 'expired_token':
            case 'access_denied':
              // Terminal errors
              cleanup();
              reject(new Error(`Authorization failed: ${data.error_description || data.error}`));
              break;
            default:
              // Unknown error, log and continue
              console.warn(`Unknown error during polling: ${data.error}`);
              break;
          }
        } else if (data.access_token) {
          // Success!
          cleanup();
          resolve(data.access_token);
        } else {
          // Unexpected response
          console.warn('Unexpected response format:', data);
        }
      } catch (error) {
        console.error(`Polling attempt ${attempts} failed:`, error);
        // Continue polling for network errors
        if (error.name === 'TypeError' && error.message.includes('fetch')) {
          return;
        }
        // For other errors, fail after a few attempts
        if (attempts % 10 === 0) {
          cleanup();
          reject(new Error(`Polling failed after ${attempts} attempts: ${error.message}`));
        }
      }
    };

    // Start polling
    intervalId = setInterval(poll, currentInterval * 1000);
    // Initial poll
    poll();
  });
}

/**
 * Starts the authentication flow by sending a message to the background script.
 * @returns {Promise<string>} The GitHub access token.
 * @throws {Error} If the authentication flow fails or no token is received.
 */
export function startAuthFlow() {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'START_AUTH' }, response => {
      if (chrome.runtime.lastError) {
        return reject(new Error(`Extension error: ${chrome.runtime.lastError.message}`));
      }
      if (response?.error) {
        return reject(new Error(response.error));
      }
      if (!response?.token) {
        return reject(new Error('No token received from authentication flow.'));
      }
      resolve(response.token);
    });
  });
}