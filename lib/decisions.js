/** Both backends take the same { model, state, questions } body and return answers.group */
const ENDPOINTS = {
  jev: 'https://api.typesafe.ai/v1/systemone',
  openrouter: 'https://openrouter.ai/api/v1/decisions',
};

/** HTTP 429. A sort stops calling the API after this and leaves the remaining tabs where they are. */
export class RateLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RateLimitError';
  }
}

/**
 * Ask a decision model (TypeSafe Jev, or an OpenRouter Decisions model) to pick a group among dynamic candidates.
 * @param {import('./settings.js').Provider} provider
 * @param {{
 *   url: string,
 *   title: string,
 *   criteria: Record<string, string>,
 *   slugToTitle: Record<string, string>,
 *   siblingTabs?: Array<{ url: string, title: string }>
 * }} args
 * @returns {Promise<{ category: string, confidence: number, model: string, usage: object }>}
 *          category is the human group title
 */
export async function classifyGroup(provider, {
  url,
  title,
  criteria,
  slugToTitle,
  siblingTabs = [],
}) {
  const endpoint = ENDPOINTS[provider.id];
  if (!endpoint) {
    throw new Error(`Unknown provider: ${provider.id}`);
  }
  if (!provider.apiKey) {
    throw new Error(`Missing ${provider.label} API key. Open extension Settings and paste it.`);
  }
  if (!criteria || !Object.keys(criteria).length) {
    throw new Error('No group candidates to choose from');
  }

  const body = {
    model: provider.model,
    state: {
      url,
      title: title || '',
      other_open_tabs: siblingTabs.slice(0, 30).map((t) => ({
        url: t.url,
        title: t.title || '',
      })),
      available_groups: Object.values(slugToTitle),
      hint: 'Pick the single best top-level tab group for this tab so related work sits together. Groups are broad (GitHub, Docs, CI / Deploy, AI, a site, or a user-defined group); finer subgroups are handled separately.',
    },
    questions: {
      group: {
        type: 'choice',
        instructions:
          'Which tab group should this browser tab join? Choose the most accurate group among the options; prefer a user-defined group when the tab clearly fits it. Use Unsorted only when nothing else fits.',
        criteria,
      },
    },
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${provider.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const detail = errorMessage(text).slice(0, 200);
    if (res.status === 429) {
      throw new RateLimitError(`${provider.label} rate limit reached: ${detail}`);
    }
    throw new Error(`${provider.label} API ${res.status}: ${detail}`);
  }

  const data = await res.json();
  const answer = data.answers?.group;
  if (answer?.type === 'refusal') {
    throw new Error(`${provider.label} declined to pick a group`);
  }
  if (!answer?.choice) {
    throw new Error(data.error?.message || `${provider.label} returned no group choice`);
  }

  const humanTitle = slugToTitle[answer.choice] || answer.choice;

  return {
    category: humanTitle,
    confidence: answerConfidence(answer),
    model: data.model || provider.model,
    usage: data.usage || {},
  };
}

/**
 * OpenRouter models may omit `confidence`: fall back to the winning choice's probability,
 * and trust the pick when the model reports neither.
 */
function answerConfidence(answer) {
  if (typeof answer.confidence === 'number') return answer.confidence;
  const p = answer.probabilities?.[answer.choice];
  return typeof p === 'number' ? p : 1;
}

/** OpenRouter errors are {"error":{"message"}}; anything else is shown as-is */
function errorMessage(text) {
  try {
    return JSON.parse(text)?.error?.message || text;
  } catch {
    return text;
  }
}
