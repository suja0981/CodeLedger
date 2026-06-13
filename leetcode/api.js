/**
 * CodeLedger GitHub & LeetCode API Abstraction
 * -----------------------------------------
 * Provides functions to interact with GitHub (file upload, repo creation, user info)
 * and utility functions for encoding/decoding, commit messages, and file path construction.
 * Handles error cases, including GitHub 409 conflicts, and wraps all API calls for the extension.
 *
 * @module leetcode/api
 */

import { getBrowser, CodeLedgerError } from '../util.js';

const api = getBrowser();

/**
 * Commit message for creating a README file.
 * @type {string}
 */
export const readmeMsg    = 'Create README - CodeLedger';
export const updateReadmeMsg = 'Update README - Topic Tags';
export const discussionMsg   = 'Prepend discussion post - CodeLedger';
export const createNotesMsg  = 'Attach NOTES - CodeLedger';
export const defaultRepoReadme =
  'A collection of LeetCode questions to ace the coding interview! - Created using [CodeLedger](https://github.com/suja0981/CodeLedger)';
export const readmeFilename = 'README.md';

/**
 * Wait time (ms) before retrying after a GitHub 409 error.
 * @constant {number}
 */
const WAIT_FOR_GITHUB_API_TO_NOT_THROW_409_MS = 500;

/**
 * Constructs a file path by appending the given filename to the problem directory.
 * If no filename is provided, it returns the problem name as the path.
 * @param {string} problem - Problem directory name.
 * @param {string} [filename] - Optional filename.
 * @returns {string} The constructed file path.
 */
const getPath = (problem, filename) => {
  return filename ? `${problem}/${filename}` : problem;
};

/**
 * Decodes a base64 encoded string into UTF-8 format using URI encoding.
 * @param {string} data - Base64 encoded data.
 * @returns {string} Decoded UTF-8 string.
 */
export const decode = data => decodeURIComponent(escape(atob(data)));
/**
 * Encodes a given string into base64 format.
 * @param {string} data - UTF-8 string to encode.
 * @returns {string} Base64 encoded string.
 */
export const encode = data => {
  try {
    // Loop-based approach is safe for large strings (avoids call stack overflow with spread)
    const encoder = new TextEncoder();
    const bytes = encoder.encode(data);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  } catch (error) {
    // Fallback for environments without TextEncoder
    return btoa(unescape(encodeURIComponent(data)));
  }
};

/**
 * Uploads code to a specific GitHub repository and handles 409 errors (conflict).
 * Returns the new SHA, and the caller is responsible for updating stats.
 *
 * @param {string} code - The code/content to upload.
 * @param {string} problemName - The problem directory name.
 * @param {string} filename - The filename to upload.
 * @param {string} commitMsg - The commit message.
 * @param {Object} optionals - Optional parameters (e.g., sha).
 * @param {number} retryCount - Current retry count.
 * @returns {Promise<Object>} The GitHub API response.
 * @throws {CodeLedgerError|Error} If upload fails or required data is missing.
 */
export async function uploadFile(code, problemName, filename, commitMsg, optionals, retryCount = 0) {
  if (retryCount > 2) {
    console.warn('[CodeLedger] Too many retries, skipping upload');
    return { skipped: true, reason: 'Too many retries' };
  }

  const storageData = await api.storage.local.get(['codeledger_token', 'codeledger_hook']);
  const token = storageData.codeledger_token;
  const hook  = storageData.codeledger_hook;

  if (!token || !hook) {
    throw new CodeLedgerError('Missing token or repository name. Please authenticate and link a repository.');
  }

  // Only pass sha when we actually have one — empty string causes GitHub 422
  const sha = optionals?.sha || undefined;
  const encodedContent = encode(code);
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        type: 'UPLOAD_FILE',
        payload: {
          token,
          hook,
          content: encodedContent,
          problemName,
          filename,
          sha,
          commitMsg,
        },
      },
      response => {
        if (chrome.runtime.lastError) {
          return reject(new Error(chrome.runtime.lastError.message));
        }
        if (response.error) {
          if (response.status === 409) {
            setTimeout(() => {
              getGitHubFile(token, hook, problemName, filename)
              .then(file => {
                  const updateCommitMsg = commitMsg.includes('Update') ? commitMsg : `Update ${filename} - CodeLedger`;
                  return uploadFile(code, problemName, filename, updateCommitMsg, { sha: file.sha }, retryCount + 1);
              })
              .then(resolve)
                .catch(() => {
                resolve({ skipped: true, reason: 'Could not get file SHA' });
              });
            }, 1000);
            return;
          }
          return reject(new Error(response.error));
        }
        resolve(response);
      },
    );
  });
}

/**
 * Returns GitHub data for the file specified by `${directory}/${filename}` path.
 * @param {string} token - GitHub access token.
 * @param {string} hook - Repository name.
 * @param {string} directory - Directory name.
 * @param {string} filename - Filename.
 * @returns {Promise<Object>} GitHub file data.
 */
export function getGitHubFile(token, hook, directory, filename) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        type: 'GET_GITHUB_FILE',
        payload: { token, hook, directory, filename },
      },
      response => {
        if (chrome.runtime.lastError) {
          return reject(new Error(chrome.runtime.lastError.message));
        }
        if (response.error) {
          return reject(new Error(response.error));
        }
        resolve(response);
      },
    );
  });
}

/**
 * Creates a new repository on GitHub.
 * @param {string} token - GitHub access token.
 * @param {string} repoName - Repository name to create.
 * @returns {Promise<Object>} GitHub API response.
 */
export function createRepo(token, repoName) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'CREATE_REPO', token, repoName }, response => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (response.error) return reject(new Error(response.error));
      resolve(response);
    });
  });
}

/**
 * Gets user information from GitHub.
 * @param {string} token - GitHub access token.
 * @returns {Promise<Object>} GitHub user info.
 */
export function getUserInfo(token) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'GET_USER_INFO', token }, response => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (response.error) return reject(new Error(response.error));
      resolve(response);
    });
  });
}

// (Internal) Example for future: getRepoSha (not currently used)
// async function getRepoSha(token, owner, repo, branch = 'main') {
//   const URL = `https://api.github.com/repos/${owner}/${repo}/branches/${branch}`;
//   // ... existing code ...
// } 