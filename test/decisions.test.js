import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { classifyGroup, RateLimitError } from '../lib/decisions.js';
import { activeProvider, DEFAULT_OPENROUTER_MODEL } from '../lib/settings.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Stub fetch with one response and record the request */
function stubFetch(status, payload) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
  };
  return calls;
}

const ARGS = {
  url: 'https://github.com/dodo/backend/pull/1',
  title: 'Fix payouts',
  criteria: { github: 'GitHub repos', docs: 'Docs', unsorted: 'Nothing else fits' },
  slugToTitle: { github: 'GitHub', docs: 'Docs', unsorted: 'Unsorted' },
  siblingTabs: [{ url: 'https://docs.stripe.com/x', title: 'Stripe' }],
};

const openrouter = activeProvider({ provider: 'openrouter', openrouterApiKey: 'sk-or-test' });

test('activeProvider picks the backend, key and model from settings', () => {
  assert.deepEqual(activeProvider({ apiKey: 'apikey_x' }), {
    id: 'jev',
    label: 'TypeSafe Jev',
    apiKey: 'apikey_x',
    model: 'jev-latest',
  });
  assert.equal(openrouter.id, 'openrouter');
  assert.equal(openrouter.apiKey, 'sk-or-test');
  assert.equal(openrouter.model, 'nvidia/nemotron-3.5-decision-8b:free');
  assert.equal(DEFAULT_OPENROUTER_MODEL, 'nvidia/nemotron-3.5-decision-8b:free');
  assert.equal(activeProvider({ provider: 'openrouter', openrouterModel: '  liquid/d1.3 ' }).model, 'liquid/d1.3');
  assert.equal(activeProvider({ provider: 'openrouter', openrouterModel: ' ' }).model, DEFAULT_OPENROUTER_MODEL);
});

test('OpenRouter: posts a choice question to /api/v1/decisions and maps the slug back', async () => {
  const calls = stubFetch(200, {
    model: 'nvidia/nemotron-3.5-decision-8b-20261208',
    answers: { group: { type: 'choice', choice: 'github', confidence: 0.91 } },
    usage: { input_tokens: 300 },
  });
  const res = await classifyGroup(openrouter, ARGS);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/decisions');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer sk-or-test');
  assert.equal(calls[0].body.model, 'nvidia/nemotron-3.5-decision-8b:free');
  assert.equal(calls[0].body.questions.group.type, 'choice');
  assert.deepEqual(calls[0].body.questions.group.criteria, ARGS.criteria);
  assert.equal(calls[0].body.state.url, ARGS.url);
  assert.deepEqual(calls[0].body.state.available_groups, ['GitHub', 'Docs', 'Unsorted']);
  assert.deepEqual(res, {
    category: 'GitHub',
    confidence: 0.91,
    model: 'nvidia/nemotron-3.5-decision-8b-20261208',
    usage: { input_tokens: 300 },
  });
});

test('Jev: same request shape, TypeSafe endpoint, jev-latest model', async () => {
  const calls = stubFetch(200, { answers: { group: { choice: 'docs', confidence: 0.7 } } });
  const res = await classifyGroup(activeProvider({ apiKey: 'apikey_x' }), ARGS);
  assert.equal(calls[0].url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(calls[0].body.model, 'jev-latest');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer apikey_x');
  assert.equal(res.category, 'Docs');
  assert.equal(res.confidence, 0.7);
});

test('confidence falls back to the winning probability, then to 1', async () => {
  stubFetch(200, { answers: { group: { type: 'choice', choice: 'docs', probabilities: { docs: 0.62, github: 0.38 } } } });
  assert.equal((await classifyGroup(openrouter, ARGS)).confidence, 0.62);

  stubFetch(200, { answers: { group: { type: 'choice', choice: 'docs' } } });
  assert.equal((await classifyGroup(openrouter, ARGS)).confidence, 1);
});

test('429 throws RateLimitError with the API message', async () => {
  stubFetch(429, { error: { code: 429, message: 'Rate limit exceeded: free-models-per-min.' } });
  await assert.rejects(classifyGroup(openrouter, ARGS), (err) => {
    assert.ok(err instanceof RateLimitError);
    assert.match(err.message, /OpenRouter rate limit reached: Rate limit exceeded: free-models-per-min/);
    return true;
  });
});

test('other HTTP errors show the API message; refusals and missing keys throw', async () => {
  stubFetch(401, { error: { code: 401, message: 'User not found.' } });
  await assert.rejects(classifyGroup(openrouter, ARGS), (err) => {
    assert.ok(!(err instanceof RateLimitError));
    assert.equal(err.message, 'OpenRouter API 401: User not found.');
    return true;
  });

  stubFetch(502, 'Bad gateway');
  await assert.rejects(classifyGroup(openrouter, ARGS), /OpenRouter API 502: Bad gateway/);

  stubFetch(200, { answers: { group: { type: 'refusal' } } });
  await assert.rejects(classifyGroup(openrouter, ARGS), /declined to pick a group/);

  const calls = stubFetch(200, {});
  await assert.rejects(
    classifyGroup(activeProvider({ provider: 'openrouter' }), ARGS),
    /Missing OpenRouter API key/,
  );
  assert.equal(calls.length, 0);
});
