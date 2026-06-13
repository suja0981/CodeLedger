/**
 * CodeLedger Core Logic
 * -------------------
 * Handles the main workflow for uploading LeetCode submissions to GitHub.
 */

import { uploadFile, getGitHubFile } from './api.js';
import { LeetCodeV2 } from './v2.js';
import { CodeLedgerError, getBrowser } from '../util.js';
import {
  isAIAnalysisEnabled,
  STORAGE_KEYS,
  getFolderStructure,
  addToSyncHistory,
  updateSolvedStats,
  getAILanguage,
  getAISettings,
} from '../config/settings.js';
import { getAIAnalysis, DEFAULT_AI_MODEL } from './ai.js';

const api = getBrowser();

const TRIES = 2;
const RETRY_DELAY = 2000;

const github = {
  upload: (...args) => uploadFile(...args),
};

// ── Loader ────────────────────────────────────────────────────────────────
async function loader(submissionId) {
  try {
    const leetcode = new LeetCodeV2();
    await main(leetcode, submissionId);
  } catch (err) {
    console.error('[CodeLedger] Error in loader:', err);
    chrome.runtime.sendMessage({
      type: 'SHOW_NOTIFICATION',
      title: 'CodeLedger Error',
      message: 'Failed to process submission. Check the browser console for details.',
    });
  }
}

async function main(leetcode, submissionId) {
  let outcome = 'failed';

  for (let i = 0; i < TRIES; i++) {
    try {
      outcome = await syncSubmission(leetcode, submissionId);
      break;
    } catch (err) {
      console.error(`[CodeLedger] Attempt ${i + 1} failed:`, err);
      if (i < TRIES - 1) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY));
      }
    }
  }

  if (outcome === 'synced') {
    chrome.runtime.sendMessage({
      type: 'SHOW_NOTIFICATION',
      title: 'CodeLedger ✅ Synced',
      message: 'Submission pushed to GitHub successfully!',
    });
  } else if (outcome === 'failed') {
    chrome.runtime.sendMessage({
      type: 'SHOW_NOTIFICATION',
      title: 'CodeLedger Error',
      message: 'Failed to sync submission to GitHub after retries.',
    });
  }
}

// ── GitHub File Upsert ────────────────────────────────────────────────────
async function upsertGithubFile(content, directory, filename, createCommitMsg, updateCommitMsg) {
  try {
    // Omit sha entirely for new file creation — passing sha: '' causes GitHub to return 422
    // instead of 409, breaking the upsert retry logic.
    await github.upload(content, directory, filename, createCommitMsg, {});
    return;
  } catch (error) {
    if (!error.message || !error.message.includes('409')) throw error;
  }

  const storage = await api.storage.local.get([STORAGE_KEYS.GITHUB_TOKEN, STORAGE_KEYS.REPO_NAME]);
  const token = storage[STORAGE_KEYS.GITHUB_TOKEN];
  const hook  = storage[STORAGE_KEYS.REPO_NAME];

  if (!token || !hook) {
    throw new CodeLedgerError('Missing token or repository name. Please authenticate and link a repository.');
  }

  const existingFile = await getGitHubFile(token, hook, directory, filename);
  await github.upload(content, directory, filename, updateCommitMsg, { sha: existingFile.sha });
}

// ── Folder Structure ──────────────────────────────────────────────────────
/**
 * Computes the GitHub directory path for a problem based on the user's chosen
 * folder organisation strategy.
 */
async function computeDirectory(sanitizedSlug, questionDetail) {
  const structure  = await getFolderStructure();
  const difficulty = (questionDetail?.difficulty || 'unknown').toLowerCase();
  const topicTags  = questionDetail?.topicTags || [];
  const firstTopic = topicTags.length > 0
    ? topicTags[0].name.toLowerCase().replace(/[\s/\\]+/g, '-')
    : 'uncategorized';

  switch (structure) {
    case 'by-difficulty':
      return `${difficulty}/${sanitizedSlug}`;
    case 'by-topic':
      return `${firstTopic}/${sanitizedSlug}`;
    case 'by-date': {
      const now   = new Date();
      const year  = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, '0');
      return `${year}-${month}/${sanitizedSlug}`;
    }
    case 'by-problem':
    default:
      return sanitizedSlug;
  }
}

// ── Main Sync Logic ───────────────────────────────────────────────────────
async function syncSubmission(leetcode, submissionId) {
  const submission = await leetcode.getSubmission(submissionId);
  if (!submission || !submission.submissionDetail) {
    throw new CodeLedgerError('Invalid submission data received');
  }

  if (!leetcode.getSuccessStateFromSubmission(submission)) {
    return 'skipped';
  }

  // ── Fetch problem details ──
  const titleSlug     = leetcode.getProblemNameFromUrl();
  const questionDetail = await leetcode.getQuestionDetail(titleSlug);
  const problemNumber  = questionDetail?.questionFrontendId || questionDetail?.questionId || '';
  const problemName    = leetcode.getProblemNameFromDetail(questionDetail);
  const problemTitle   = problemNumber ? `${problemNumber}. ${problemName}` : problemName;
  const difficulty     = questionDetail?.difficulty || 'Unknown';
  const code           = leetcode.getCodeFromSubmission(submission);
  const question       = leetcode.getQuestionFromDetail(questionDetail);
  const stats          = leetcode.getStatsFromSubmission(submission);
  const languageExt    = leetcode.getLanguageExtension(submission) || '.txt';
  const lang           = submission.submissionDetail?.lang || 'unknown';

  if (!code)        throw new CodeLedgerError('No code found in submission');
  if (!problemName) throw new CodeLedgerError('No problem name found');

  // ── Sanitize & compute directory ──
  const sanitizedSlug = problemName
    .replace(/[^a-zA-Z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

  const directory = await computeDirectory(sanitizedSlug, questionDetail);
  const filename  = `Solution${languageExt}`;
  const commitMsg = stats && !stats.includes('Solution submitted successfully')
    ? stats
    : `Add solution for ${problemTitle} - CodeLedger`;

  // ── Upload solution ──
  await upsertGithubFile(code, directory, filename, commitMsg, 'Update solution - CodeLedger');

  // ── Upload README ──
  let readmeContent = question;
  if (!readmeContent) {
    const title = questionDetail.title || problemTitle;
    readmeContent = `# ${problemNumber ? `${problemNumber}. ` : ''}${title}\n\n**Difficulty:** ${difficulty}\n\nProblem details not available.`;
  } else if (problemNumber && !readmeContent.startsWith(`# ${problemNumber}`)) {
    readmeContent = `# ${problemNumber}. ${questionDetail.title}\n\n${readmeContent}`;
  }
  await upsertGithubFile(readmeContent, directory, 'README.md', 'Add README - CodeLedger', 'Update README - CodeLedger');

  // ── AI Analysis ──
  if (await isAIAnalysisEnabled()) {
    try {
      const settings = await getAISettings();
      const { apiKey, model, provider } = settings;
      const language = await getAILanguage();

      if (!apiKey) throw new Error(`${provider.toUpperCase()} API key not set. Please configure it in extension settings.`);

      const aiAnalysis = await getAIAnalysis({ code, problem: question, apiKey, model, provider, language });
      await upsertGithubFile(
        aiAnalysis,
        directory,
        'AI_ANALYSIS.md',
        'Add AI analysis - CodeLedger',
        'Update AI analysis - CodeLedger',
      );
    } catch (aiError) {
      console.error('[CodeLedger] AI analysis failed:', aiError);
    }
  }

  // ── Track sync history & stats ──
  try {
    await addToSyncHistory({
      problemName: sanitizedSlug,
      title:       problemTitle,
      difficulty,
      lang,
      timestamp:   Date.now(),
      directory,
    });
    await updateSolvedStats(difficulty);
  } catch (trackErr) {
    // Non-fatal — don't let tracking failure break the sync
    console.warn('[CodeLedger] Failed to update history/stats:', trackErr);
  }

  return 'synced';
}

export { loader };
export default loader;
