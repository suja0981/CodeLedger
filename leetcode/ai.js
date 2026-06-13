// leetcode/ai.js

/**
 * Default AI model. gpt-4o-mini is fast, cheap, and accessible to all OpenAI API users.
 * The user can override this via settings.
 */
export const DEFAULT_AI_MODEL = 'gpt-4o-mini';

// ── Error parser: turns raw API errors into human-readable messages ──────────
function parseAIError(status, errorText, provider) {
  let retrySeconds = null;
  let message = '';

  try {
    const json = JSON.parse(errorText);
    const err  = json?.error;
    message = err?.message || errorText;

    // Extract retry delay from RetryInfo details
    if (Array.isArray(err?.details)) {
      for (const d of err.details) {
        const delay = d?.retryDelay;
        if (delay) {
          retrySeconds = Math.ceil(parseFloat(delay.replace('s', '')));
          break;
        }
      }
    }
  } catch (_) {
    message = errorText;
  }

  if (status === 429) {
    const retryMsg = retrySeconds ? ` Please retry in ${retrySeconds}s.` : '';
    const limitZero = message.includes('limit: 0');
    if (limitZero) {
      return `⚠️ **Rate limit hit (quota exhausted).**${retryMsg}\n\nYour API key's free-tier daily quota for **${provider}** is 0 or exhausted.\n**Options:**\n- Wait until tomorrow (quotas reset daily)\n- Upgrade to a paid plan at [Google AI Studio](https://aistudio.google.com)\n- Switch to **Groq** (very generous free tier — 100 req/day, no billing needed)`;
    }
    return `⚠️ **Rate limited (429).**${retryMsg}\n\nYou've sent too many requests in a short time. ${retryMsg || 'Please wait a minute and try again.'}`;
  }

  if (status === 401 || status === 403) {
    return `🔑 **Invalid API key (${status}).** Please check your ${provider} API key in Settings → AI Provider.`;
  }

  if (status === 404) {
    return `🚫 **Model not found (404).** The model name may be incorrect or deprecated. Open Settings → AI Provider and select a different model.`;
  }

  return `❌ **${provider} request failed (${status}):** ${message.substring(0, 200)}`;
}

async function callAIAPI({ prompt, apiKey, model, provider }) {
  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(parseAIError(response.status, errorText, 'Gemini'));
    }

    const data = await response.json();
    if (!data.candidates?.[0]?.content?.parts?.[0]) {
      throw new Error('Invalid response from Gemini API');
    }
    return data.candidates[0].content.parts[0].text;
  }

  // OpenAI-compatible (OpenAI, Groq, OpenRouter)
  let url = 'https://api.openai.com/v1/chat/completions';
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };

  if (provider === 'groq') {
    url = 'https://api.groq.com/openai/v1/chat/completions';
  } else if (provider === 'openrouter') {
    url = 'https://openrouter.ai/api/v1/chat/completions';
    headers['HTTP-Referer'] = 'https://github.com/codeledger';
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(parseAIError(response.status, errorText, provider.toUpperCase()));
  }

  const data = await response.json();
  if (!data.choices?.[0]?.message) {
    throw new Error(`Invalid response from ${provider.toUpperCase()} API`);
  }
  return data.choices[0].message.content;
}


/**
 * Problem-solving analysis: hints, patterns, and complexity.
 * Called when the user clicks the ✨ button on a problem page.
 *
 * @param {Object} params
 * @param {string} params.code     - The user's current code (may be starter template or WIP)
 * @param {string} params.problem  - The problem HTML/text
 * @param {string} params.apiKey   - Active API key
 * @param {string} [params.model]    - Model to use
 * @param {string} [params.provider] - AI provider
 * @param {string} [params.language] - Response language
 * @returns {Promise<string>} Markdown content
 */
export async function getAIHint({ code, problem, apiKey, model = DEFAULT_AI_MODEL, provider = 'openai', language = 'English' }) {
  const langLine = language && language !== 'English' ? `Respond entirely in ${language}.\n\n` : '';

  const prompt = `${langLine}You are a world-class competitive programming coach. A student is working on the following LeetCode problem. Analyse it and give a structured, educational breakdown. Do NOT write or reveal the full solution code.

---

## Problem
${problem}

## Student's Current Code
\`\`\`
${code}
\`\`\`

---

Provide your response in **exactly** these sections using markdown:

### 🧩 Problem Pattern
Identify the core algorithmic pattern(s) needed (e.g. Two Pointers, Sliding Window, BFS/DFS, Dynamic Programming, Monotonic Stack, Binary Search, etc.). Explain in 1–2 sentences WHY this pattern fits.

### 💡 Key Insight
The single most important observation or "aha moment" that unlocks the solution. Keep it to 2–3 sentences — hint, don't spoil.

### 📋 Step-by-Step Approach
A numbered list of 4–6 high-level algorithmic steps the student should implement. No code — describe the logic in plain English.

### ⏱️ Complexity
- **Optimal Time:** O(?) — brief justification
- **Optimal Space:** O(?) — brief justification
- **Student's Current:** Time O(?), Space O(?) — is it optimal? If not, what's the bottleneck?

### ⚠️ Edge Cases to Watch
A bullet list of 3–5 tricky edge cases specific to this problem.

### 🔄 Approaches Comparison
| Approach | Time | Space | Notes |
|---|---|---|---|
| Brute Force | O(?) | O(?) | brief note |
| Better | O(?) | O(?) | brief note |
| Optimal | O(?) | O(?) | brief note |
`;

  return callAIAPI({ prompt, apiKey, model, provider });
}

/**
 * Post-submission deep-dive: full code review and optimizations.
 * Used for detailed analysis after a successful submission.
 *
 * @param {Object} params
 * @returns {Promise<string>} Markdown content
 */
export async function getAIAnalysis({ code, problem, apiKey, model = DEFAULT_AI_MODEL, provider = 'openai', language = 'English' }) {
  const langLine = language && language !== 'English' ? `Respond entirely in ${language}.\n\n` : '';

  const prompt = `${langLine}You are an expert coding mentor reviewing a submitted LeetCode solution. Give a thorough but concise code review.

## Problem
${problem}

## Submitted Code
\`\`\`
${code}
\`\`\`

---

Respond in **exactly** these sections:

### ✅ What's Working Well
2–3 bullet points praising good choices in the code.

### 🔍 Code Walkthrough
A step-by-step explanation of exactly what the code does — one sentence per major step.

### ⏱️ Complexity Analysis
- **Time:** O(?) — justify
- **Space:** O(?) — justify
- Is this the optimal complexity for this problem? If not, explain what prevents it.

### 🚀 Optimization Suggestions
Concrete, actionable improvements (performance, readability, or elegance). Show a small before/after snippet for each if helpful.

### 🏆 Optimal Solution Pattern
If the submitted solution is not already optimal, describe the optimal approach and why it's better.
`;

  return callAIAPI({ prompt, apiKey, model, provider });
}
