# Dev Tab Autopilot

Chrome extension that sorts your tabs into **Chrome tab groups** using a decision model: [TypeSafe Jev](https://console.typesafe.ai), or any [OpenRouter](https://openrouter.ai) decision model such as the free [NVIDIA Nemotron 3.5 Decision 8B](https://openrouter.ai/nvidia/nemotron-3.5-decision-8b:free).

## How grouping works

Chrome can't nest tab groups, so each Chrome group is a **parent** and its tabs are kept together by **subgroup** inside it:

```
▼ GitHub · backend, hyperswitch, jev-ultrafast
▼ Docs · stripe, hyperswitch
▼ CI / Deploy · Argo CD, CircleCI
▼ typesafe.ai · blog, console
```

Decision models cannot invent free-text labels — they only pick among options. So for each Sort:

1. **Propose parent candidates** from your open tabs (and existing/custom group names) — `GitHub`, `Docs`, `CI / Deploy`, `AI`, `Local`, `Chat`, `Tracker`, `Cloud`, `Media`, or the site's domain (e.g. `typesafe.ai`)
2. **The model chooses** the best parent for each tab among those candidates (one request per tab not yet cached)
3. **Subgroup comes from the URL** (no extra model call) — GitHub repo, docs site, CI tool, localhost port, subdomain
4. **Find-or-create** the parent's Chrome group, order tabs by subgroup (largest first), and title it `Parent · sub1, sub2, sub3 +N`. Colors are fixed for well-known parents, hashed otherwise

Custom groups are parents with no subgroups. Groups from older versions (`GitHub PRs · backend`, `app.circleci.com`, …) are merged into the new parents on the next sort.

## Features

- **Manual mode** (default): click the extension → **Sort this window**, or press `⌘⇧G` / `Ctrl⇧G`
- **Automatic mode**: new tabs are classified shortly after they finish loading
- Parent groups with URL-derived subgroups + find-or-create
- **Custom groups** — add your own labels in the popup or Settings; always offered to the model
- **Close groups** — the popup lists this window's groups; tick some and **Close selected**, or **Close all**. This closes the groups' tabs (click twice to confirm). If that would leave the window empty, a new tab is opened so the window stays.
- Classification cache (7 days, `chrome.storage.local`) when the cached group is still a candidate
- Exclude URL patterns + confidence floor → **Unsorted**

## Decision models

Pick one in **Settings → Decision model**:

- **TypeSafe Jev** — key from [console.typesafe.ai/settings/keys](https://console.typesafe.ai/settings/keys)
- **OpenRouter** — key from [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys). The model defaults to `nvidia/nemotron-3.5-decision-8b:free`; any model served by OpenRouter's [Decisions API](https://openrouter.ai/docs/guides/features/decisions) works (e.g. the paid `nvidia/nemotron-3.5-decision-8b`, or `~typesafe/jev-latest`).

`:free` OpenRouter models are limited to **20 requests a minute and 50 a day** (1000 a day once you've bought $10 of credits). Each tab not yet cached costs one request. If a sort hits the limit it stops asking, sorts what it can from the cache, leaves the other tabs where they are, and tells you; sort again later to finish.

## Install (Chrome)

1. Clone this repo (or use your local folder)
2. Open `chrome://extensions`
3. Enable **Developer mode**
4. **Load unpacked** → select this folder (or click **Reload** if already loaded)
5. Open **Settings**, choose a decision model and paste its API key
6. Open some tabs → **Sort this window**

## Development

```sh
npm test   # unit tests for grouping heuristics, the decision APIs, and closing groups (Node 20+)
```

## Privacy

- Sends **URL + title** (and a short list of sibling tabs) to the decision model you picked (TypeSafe, or OpenRouter and its provider)
- API keys stored in `chrome.storage.sync`
- No analytics

## Permissions

- `tabs`, `tabGroups`, `storage`
- `https://api.typesafe.ai/*`, `https://openrouter.ai/*`

## License

MIT
