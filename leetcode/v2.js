/**
 * CodeLedger LeetCode V2 API & DOM Integration
 * ----------------------------------------
 * Handles GraphQL queries, DOM parsing, and data extraction for the modern LeetCode UI (V2).
 * Provides methods for fetching problem and submission details, extracting code, stats, and tags.
 *
 * @module leetcode/v2
 */

import {
  getDifficulty,
  languages,
  CodeLedgerError,
  assert,
  getBrowser,
  isEmptyObject,
} from '../util.js';

/**
 * Map of LeetCode origins to GraphQL query names.
 * @constant {Object}
 */
const Q_ORIGIN_TO_QUERY = {
  'https://leetcode.com': 'question',
  'https://leetcode.cn': 'question',
};

/**
 * LeetCodeV2 class for modern LeetCode UI integration.
 * Provides methods for fetching and parsing problem and submission data.
 * @constructor
 */
export function LeetCodeV2() {}

/**
 * Constructs the GraphQL query for fetching problem details.
 * @param {string} titleSlug - The problem's title slug.
 * @returns {Object} The GraphQL query object.
 */
LeetCodeV2.prototype.getGraphqlQuery = function (titleSlug) {
  const origin = window.location.origin;
  assert(
    Object.prototype.hasOwnProperty.call(Q_ORIGIN_TO_QUERY, origin),
    `Unknown leetcode origin: ${origin}`,
  );
  const questionQuery = Q_ORIGIN_TO_QUERY[origin];
  return {
    operationName: 'questionData',
    query: `query questionData($titleSlug: String!) {
        ${questionQuery}(titleSlug: $titleSlug) {
            questionId
            questionFrontendId
            boundTopicId
            title
            titleSlug
            content
            translatedTitle
            translatedContent
            isPaidOnly
            difficulty
            likes
            dislikes
            isLiked
            similarQuestions
            contributors {
                username
                profileUrl
                avatarUrl
                __typename
            }
            langToValidPlayground
            topicTags {
                name
                slug
                translatedName
                __typename
            }
            companyTagStats
            codeSnippets {
                lang
                langSlug
                code
                __typename
            }
            stats
            hints
            solution {
                id
                canSeeDetail
                __typename
            }
            status
            sampleTestCase
            metaData
            judgerAvailable
            judgeType
            mysqlSchemas
            enableRunCode
            enableTestMode
            envInfo
            libraryUrl
            __typename
        }
    }`,
    variables: {
      titleSlug: titleSlug,
    },
  };
};

/**
 * Extracts the problem name (slug) from the current URL.
 * @returns {string} The problem slug.
 * @throws {CodeLedgerError} If the problem name cannot be extracted.
 */
LeetCodeV2.prototype.getProblemNameFromUrl = function () {
  const PROB_URL_REGEX = /leetcode\.com\/problems\/([^/]+)/;
  const result = window.location.href.match(PROB_URL_REGEX);
  if (result) {
    return result[1];
  }
  throw new CodeLedgerError('Could not extract problem name from url');
};

/**
 * Fetches problem details from LeetCode's GraphQL API.
 * @param {string} titleSlug - The problem's title slug.
 * @param {string} [token] - Optional auth token.
 * @returns {Promise<Object>} The problem detail object.
 * @throws {CodeLedgerError} If the problem details cannot be extracted.
 */
LeetCodeV2.prototype.getQuestionDetail = function (titleSlug, token) {
  const graphql = this.getGraphqlQuery(titleSlug);
  return fetch('https://leetcode.com/graphql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(!isEmptyObject(token) && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(graphql),
  })
    .then(res => res.json())
    .then(json => {
      const {
        data: { question },
      } = json;
      if (!question) {
    throw new CodeLedgerError('Could not extract problem details', json);
      }
      return question;
    });
};

/**
 * Fetches submission details — primary path: direct GraphQL from content-script
 * context (automatic auth), fallback: background service worker.
 * @param {string|number} submissionId
 * @returns {Promise<Object>} submission object
 */
LeetCodeV2.prototype.getSubmission = async function (submissionId) {
  if (submissionId == null) {
    throw new CodeLedgerError('Submission ID is null');
  }

  // ── Primary: fetch GraphQL directly from content-script isolated world ──
  // Content scripts share LeetCode's cookie jar, so credentials: 'include'
  // sends the session cookie automatically. CSRF token is read from document.cookie.
  try {
    console.log('[CodeLedger] Fetching submission via direct GraphQL:', submissionId);
    return await this._fetchSubmissionDirect(submissionId);
  } catch (directErr) {
    console.warn('[CodeLedger] Direct GraphQL fetch failed, trying background:', directErr.message);
  }

  // ── Fallback: ask background service worker ──
  try {
    const result = await this.getSubmissionFromBackground(submissionId);
    if (result && result.submissionDetail && !result.error) {
      return result;
    }
    throw new Error(result?.error || 'Empty response from background');
  } catch (bgErr) {
    console.error('[CodeLedger] All fetch methods failed:', bgErr.message);
    // Return a "skip" sentinel — core.js will see status_display !== 'Accepted' and skip
    return {
      submissionDetail: {
        code: '// Submission data could not be retrieved.',
        lang: 'unknown',
        status_display: 'Unknown',
        questionId: '',
        submissionId: String(submissionId),
      },
    };
  }
};

/**
 * Direct GraphQL fetch for submission details using the content-script's
 * access to LeetCode cookies and CSRF token.
 * @param {string|number} submissionId
 * @returns {Promise<Object>}
 */
LeetCodeV2.prototype._fetchSubmissionDirect = async function (submissionId) {
  // Read CSRF token — LeetCode's csrftoken cookie is NOT HttpOnly, so accessible here
  const csrfToken =
    document.cookie
      .split(';')
      .map((c) => c.trim())
      .find((c) => c.startsWith('csrftoken='))
      ?.slice('csrftoken='.length) || '';

  const body = JSON.stringify({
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

  const headers = { 'Content-Type': 'application/json' };
  if (csrfToken) headers['x-csrftoken'] = csrfToken;

  const res = await fetch('https://leetcode.com/graphql/', {
    method: 'POST',
    headers,
    credentials: 'include',
    body,
  });

  if (!res.ok) {
    throw new Error(`GraphQL HTTP ${res.status}`);
  }

  const json = await res.json();

  if (json.errors && json.errors.length > 0) {
    throw new Error('GraphQL error: ' + (json.errors[0]?.message || 'unknown'));
  }

  const detail = json?.data?.submissionDetails;
  if (!detail) {
    // Happens when submission is still pending — caller will retry on next check event
    throw new Error('submissionDetails is null (pending submission?)');
  }

  const sc = detail.statusCode;
  const status_display =
    sc === 10 ? 'Accepted'
    : sc === 11 ? 'Wrong Answer'
    : sc === 12 ? 'Memory Limit Exceeded'
    : sc === 13 ? 'Output Limit Exceeded'
    : sc === 14 ? 'Time Limit Exceeded'
    : sc === 15 ? 'Runtime Error'
    : sc === 20 ? 'Compile Error'
    : `Status ${sc}`;

  console.log('[CodeLedger] Submission fetched:', status_display, 'lang:', detail.lang?.name);

  return {
    submissionDetail: {
      code:               detail.code || '',
      lang:               detail.lang?.name || 'unknown',
      status_display,
      questionId:         detail.question?.questionId || '',
      submissionId:       String(submissionId),
      runtime:            detail.runtimeDisplay || detail.runtime   || null,
      memory:             detail.memoryDisplay  || detail.memory    || null,
      runtime_percentile: detail.runtimePercentile || null,
      memory_percentile:  detail.memoryPercentile  || null,
    },
  };
};

/**
 * Fetches submission details via the background service worker (fallback).
 * @param {string|number} submissionId
 * @returns {Promise<Object>}
 */
LeetCodeV2.prototype.getSubmissionFromBackground = function (submissionId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('Background script request timed out after 20s'));
    }, 20000);

    chrome.runtime.sendMessage(
      { type: 'LEETCODE_SUBMISSION', payload: { submissionId } },
      (response) => {
        clearTimeout(timeout);
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else if (!response) {
          reject(new Error('No response from background script'));
        } else if (response.error) {
          reject(new Error(response.error));
        } else {
          resolve(response);
        }
      }
    );
  });
};


/**
 * Fetches submission details directly from the page (for Firefox compatibility).
 * @param {string|number} submissionId - The submission ID.
 * @param {string} [token] - Optional auth token.
 * @returns {Promise<Object>} The submission detail object.
 * @throws {CodeLedgerError} If the submission data cannot be found.
 */
LeetCodeV2.prototype.getSubmissionFromContentScript = async function (submissionId, token) {
  return fetch(`https://leetcode.com/submissions/detail/${submissionId}/`, {
    method: 'GET',
    headers: {
      ...(!isEmptyObject(token) && { Authorization: `Bearer ${token}` }),
    },
  })
    .then(res => {
      if (!res.ok) {
    throw new CodeLedgerError(
          `Fetching submission ${submissionId} failed with status ${res.status}`,
        );
      }
      return res.text();
    })
    .then(html => {
      let doc;
      try {
        doc = new DOMParser().parseFromString(html, 'text/html');
      } catch (e) {
        console.error('DOMParser failed:', e);
    throw new CodeLedgerError('Failed to parse submission HTML');
      }
      const scripts = doc.getElementsByTagName('script');
      for (const script of scripts) {
        const text = script.textContent;
        if (text && text.includes('pageData')) {
          // Extract code
          const codeMatch = text.match(/submissionCode:\s*'([\s\S]*?)',/);
          // Extract language
          const langMatch = text.match(/getLangDisplay:\s*'([^']*)'/);
          // Extract status (Accepted = 10)
          const statusMatch = text.match(/status_code:\s*parseInt\('([^']*)'/);
          // Extract questionId
          const questionIdMatch = text.match(/questionId:\s*'([^']*)'/);
          // Extract submissionId
          const submissionIdMatch = text.match(/submissionId:\s*'([^']*)'/);
          
          // Extract runtime and memory stats (multiple patterns for different page formats)
          const runtimeMatch = text.match(/runtime:\s*'([^']*)'/) || text.match(/runtime:\s*"([^"]*)"/) || text.match(/runtime:\s*([^,\s}]+)/);
          const memoryMatch = text.match(/memory:\s*'([^']*)'/) || text.match(/memory:\s*"([^"]*)"/) || text.match(/memory:\s*([^,\s}]+)/);
          const runtimePercentileMatch = text.match(/runtime_percentile:\s*'([^']*)'/) || text.match(/runtime_percentile:\s*"([^"]*)"/) || text.match(/runtime_percentile:\s*([^,\s}]+)/);
          const memoryPercentileMatch = text.match(/memory_percentile:\s*'([^']*)'/) || text.match(/memory_percentile:\s*"([^"]*)"/) || text.match(/memory_percentile:\s*([^,\s}]+)/);
          
          // Also try to extract from pageData object
          const pageDataMatch = text.match(/pageData\s*=\s*({[\s\S]*?});/);
          let pageData = null;
          if (pageDataMatch) {
            try {
              pageData = JSON.parse(pageDataMatch[1]);
            } catch (e) {
              console.debug('Failed to parse pageData:', e);
            }
          }

          if (codeMatch && langMatch && statusMatch) {
            // Unescape unicode in code
            const code = codeMatch[1].replace(/\\u[\dA-F]{4}/gi, m => String.fromCharCode(parseInt(m.replace(/\\u/g, ''), 16)));
            const lang = langMatch[1];
            const status_display = statusMatch[1] === '10' ? 'Accepted' : statusMatch[1];
            const questionId = questionIdMatch ? questionIdMatch[1] : '';
            const submissionIdVal = submissionIdMatch ? submissionIdMatch[1] : '';
            
            // Extract stats
            let runtime = runtimeMatch ? runtimeMatch[1] : null;
            let memory = memoryMatch ? memoryMatch[1] : null;
            let runtime_percentile = runtimePercentileMatch ? runtimePercentileMatch[1] : null;
            let memory_percentile = memoryPercentileMatch ? memoryPercentileMatch[1] : null;
            
            // If we have pageData, try to extract stats from there as well
            if (pageData && pageData.submissionDetail) {
              const detail = pageData.submissionDetail;
              runtime = runtime || detail.runtime;
              memory = memory || detail.memory;
              runtime_percentile = runtime_percentile || detail.runtime_percentile;
              memory_percentile = memory_percentile || detail.memory_percentile;
            }
            
            const result = {
              submissionDetail: {
                code,
                lang,
                status_display,
                questionId,
                submissionId: submissionIdVal,
                runtime,
                memory,
                runtime_percentile,
                memory_percentile
              }
            };
            return result;
          }
        }
      }
      
      // If we couldn't find the data in scripts, try to extract from DOM elements
      const runtimeElement = doc.querySelector('[data-cy="runtime"]') || doc.querySelector('.text-green-s');
      const memoryElement = doc.querySelector('[data-cy="memory"]') || doc.querySelector('.text-blue-s');
      
      if (runtimeElement || memoryElement) {
        const runtime = runtimeElement ? runtimeElement.textContent.trim() : null;
        const memory = memoryElement ? memoryElement.textContent.trim() : null;
        
        return {
          submissionDetail: {
            code: '// Code extraction failed, but stats found',
            lang: 'unknown',
            status_display: 'Unknown',
            questionId: '',
            submissionId: submissionId.toString(),
            runtime,
            memory
          }
        };
      }
      
      throw new CodeLedgerError('Could not find submission data in submission page');
    });
};

/**
 * Extracts the language from a submission object.
 * @param {Object} submission - The submission detail object.
 * @returns {string} The language name.
 */
LeetCodeV2.prototype.getLanguageFromSubmission = function (submission) {
  if (!submission || !submission.submissionDetail) {
    console.warn('getLanguageFromSubmission: submission or submissionDetail is missing!');
    return null;
  }
  const lang = submission.submissionDetail.lang;
  return lang;
};

/**
 * Extracts the code from a submission object.
 * @param {Object} submission - The submission detail object.
 * @returns {string} The code.
 */
LeetCodeV2.prototype.getCodeFromSubmission = function (submission) {
  return submission.submissionDetail.code;
};

/**
 * Checks if a submission was accepted.
 * @param {Object} submission - The submission detail object.
 * @returns {boolean} True if accepted, false otherwise.
 */
LeetCodeV2.prototype.getSuccessStateFromSubmission = function (submission) {
  if (!submission || !submission.submissionDetail) {
    console.warn('getSuccessStateFromSubmission: submission or submissionDetail is missing!');
    return false;
  }
  
  const status = submission.submissionDetail.status_display;
  
  // Check for various accepted status formats
  const acceptedStatuses = ['Accepted', '10', 'ACCEPTED', 'accepted'];
  const isAccepted = acceptedStatuses.includes(status);
  
  return isAccepted;
};

/**
 * Formats the question HTML from the problem detail object.
 * @param {Object} questionDetail - The problem detail object.
 * @returns {string} The formatted question HTML.
 */
LeetCodeV2.prototype.getQuestionFromDetail = function (questionDetail) {
  let questionUrl = window.location.href;
  if (questionUrl.endsWith('/submissions/')) {
    questionUrl = questionUrl.substring(0, questionUrl.lastIndexOf('/submissions/') + 1);
  }
  const difficulty = getDifficulty(questionDetail.difficulty);
  const qn = `<h2><a href="${questionUrl}">${questionDetail.questionFrontendId}. ${questionDetail.title}</a></h2><h3>${difficulty}</h3><hr>${questionDetail.content}`;
  return qn;
};

/**
 * Extracts company tags from the problem detail object.
 * @param {Object} questionDetail - The problem detail object.
 * @returns {string[]} Array of company tag names.
 */
LeetCodeV2.prototype.getCompanyTagsFromDetail = function (questionDetail) {
  if (questionDetail.companyTagStats == null) {
    return [];
  }
  return JSON.parse(questionDetail.companyTagStats)
    .map(tag => tag.name)
    .filter(tag => tag != null);
};

/**
 * Extracts topic tags from the problem detail object.
 * @param {Object} questionDetail - The problem detail object.
 * @returns {string[]} Array of topic tag names.
 */
LeetCodeV2.prototype.getTopicTagsFromDetail = function (questionDetail) {
  return questionDetail.topicTags.map(tag => tag.name).filter(tag => tag != null);
};

/**
 * Formats the problem name from the problem detail object.
 * @param {Object} questionDetail - The problem detail object.
 * @returns {string} The formatted problem name.
 */
LeetCodeV2.prototype.getProblemNameFromDetail = function (questionDetail) {
  // Return only the titleSlug to avoid malformed paths
  return questionDetail.titleSlug;
};

/**
 * Extracts stats from a submission object.
 * @param {Object} submission - The submission detail object.
 * @returns {string|null} The formatted stats string, or null if not found.
 */
LeetCodeV2.prototype.getStatsFromSubmission = function (submission) {
  const { submissionDetail: sub } = submission;
  
  if (!sub) {
    return 'Solution submitted successfully - CodeLedger';
  }
  
  // Check if we have runtime and memory directly
  if (sub.runtime && sub.memory) {
    const runtimePercentile = sub.runtime_percentile || 'N/A';
    const memoryPercentile = sub.memory_percentile || 'N/A';
    const stats = `Time: ${sub.runtime} (${runtimePercentile}%), Space: ${sub.memory} (${memoryPercentile}%) - CodeLedger`;
    return stats;
  }
  
  // Check if we have percentiles that need parsing
  if (sub.runtime_percentile && sub.memory_percentile) {
    let runtimePercentile, memoryPercentile;
    try {
      runtimePercentile = JSON.parse(sub.runtime_percentile);
      memoryPercentile = JSON.parse(sub.memory_percentile);
    } catch (e) {
      return `Time: ${sub.runtime || 'N/A'}, Space: ${sub.memory || 'N/A'} - CodeLedger`;
    }
    if (runtimePercentile != null && memoryPercentile != null && !isNaN(runtimePercentile) && !isNaN(memoryPercentile)) {
      const stats = `Time: ${sub.runtime || 'N/A'} (${runtimePercentile.toFixed(2)}%), Space: ${sub.memory || 'N/A'} (${memoryPercentile.toFixed(2)}%) - CodeLedger`;
      return stats;
    }
  }
  
  // Check if we have a stats object
  if (sub.stats) {
    try {
      const statsObj = typeof sub.stats === 'string' ? JSON.parse(sub.stats) : sub.stats;
      if (statsObj && statsObj.runtime && statsObj.memory) {
        const stats = `Time: ${statsObj.runtime}, Space: ${statsObj.memory} - CodeLedger`;
        return stats;
      }
    } catch (e) {
      console.debug('[CodeLedger] Failed to parse stats object:', e);
    }
  }
  
  // Check if we have HTML content to parse
  if (sub.html) {
    const runtimeMatch = sub.html.match(/Runtime:\s*<span[^>]*>([^<]+)<\/span>/);
    const memoryMatch = sub.html.match(/Memory:\s*<span[^>]*>([^<]+)<\/span>/);
    if (runtimeMatch && memoryMatch) {
      const stats = `Time: ${runtimeMatch[1]}, Space: ${memoryMatch[1]} - CodeLedger`;
      return stats;
    }
  }
  
  // Check if we have at least one stat
  if (sub.runtime || sub.memory) {
    const stats = `Time: ${sub.runtime || 'N/A'}, Space: ${sub.memory || 'N/A'} - CodeLedger`;
    return stats;
  }
  
  return 'Solution submitted successfully - CodeLedger';
};

/**
 * Extracts notes from the problem detail object.
 * @param {Object} questionDetail - The problem detail object.
 * @returns {string} The notes content, or empty string if not found.
 */
LeetCodeV2.prototype.getNotesFromDetail = function (questionDetail) {
  return questionDetail.solution?.content ?? '';
};

/**
 * Gets the file extension for the submission's language.
 * Handles both legacy PascalCase names and modern LC GraphQL slug names (e.g. 'cpp', 'golang').
 * @param {Object} submission - The submission detail object.
 * @returns {string} The file extension (e.g., .java), defaults to .txt.
 */
LeetCodeV2.prototype.getLanguageExtension = function (submission) {
  let lang = this.getLanguageFromSubmission(submission);
  if (!lang) return '.txt';

  // Direct slug → extension map for modern LC GraphQL responses
  const slugMap = {
    'c':           '.c',
    'cpp':         '.cpp',
    'csharp':      '.cs',
    'dart':        '.dart',
    'elixir':      '.ex',
    'erlang':      '.erl',
    'golang':      '.go',
    'java':        '.java',
    'javascript':  '.js',
    'kotlin':      '.kt',
    'mysql':       '.sql',
    'mssql':       '.sql',
    'oraclesql':   '.sql',
    'pandas':      '.py',
    'php':         '.php',
    'python':      '.py',
    'python3':     '.py',
    'racket':      '.rkt',
    'ruby':        '.rb',
    'rust':        '.rs',
    'scala':       '.scala',
    'swift':       '.swift',
    'typescript':  '.ts',
  };

  const slug = lang.toLowerCase().replace(/\s+/g, '');
  if (slugMap[slug]) return slugMap[slug];

  // Fallback: legacy PascalCase lookup (for older code paths)
  const pascal = lang.charAt(0).toUpperCase() + lang.slice(1);
  if (languages[pascal]) return languages[pascal];
  if (languages[lang])   return languages[lang];

  return '.txt';
};