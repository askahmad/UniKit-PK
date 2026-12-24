# Contributing to UniKit PK

Assalam-o-Alaikum, fellow student developer!
UniKit PK makes it **super easy** to attach your Pakistani university (`*.edu.pk`) — pick whichever path fits you best:

---

## Pick Your Easiest Path

### Path 1: Zero Coding (1 minute) — Best for Beginners
Don't know JavaScript? No problem!
1. Open [**Add My University** Issue Form](https://github.com/askahmad/UniKit-PK/issues/new?template=add-university.yml).
2. Enter your university name, city, and portal link (e.g., `qalam.nust.edu.pk`).
3. Optional: paste 1 survey row HTML (`Right-click -> Inspect -> Copy outerHTML` — **blur/remove roll numbers & names!**).
4. Submit the issue — a maintainer or student contributor will attach your university adapter!

---

### Path 2: One-Command Wizard (2 minutes) — Recommended for Developers
Let our built-in wizard generate everything automatically (no boilerplate copy-pasting!):

```bash
node scripts/add-university.mjs
```

It asks 6 quick questions and automatically:
- Creates `adapters/<your-uni>.js` pre-wired to the shared `survey`, `attendance`, and `dom` engines (semantic Likert scoring, inverted-question safety, HEC 75% math included!).
- Registers your university inside [`registry.json`](registry.json).

Then just reload UniKit PK in `chrome://extensions`, test on your portal, and open a PR:

```bash
git checkout -b feat/adapter-nust
git add adapters/nust.js registry.json
git commit -m "feat(nust): add university adapter"
git push -u origin feat/adapter-nust
```

---

### Path 3: Manual Adapter Setup (Full Custom Control)
Need custom multi-page Batch Mode or special DOM parsers (like [adapters/kfueit.js](adapters/kfueit.js))?
1. Copy [`adapters/template-adapter.js`](adapters/template-adapter.js) to `adapters/<uni-slug>.js`.
2. Fill in `id`, `name`, `domains`, `features`, and `SELECTORS`.
3. Add your entry to [`registry.json`](registry.json).
4. Run our local validation & tests before opening a PR:
   ```bash
   node --test tests/kfueit-engines.test.mjs
   ```

---

## Automatic PR Checks & Safety Rules

Every Pull Request is automatically checked by GitHub Actions (`.github/workflows/validate.yml`)! Make sure your adapter passes:

- [ ] **Zero external requests:** No `fetch()` to third-party APIs, no `XMLHttpRequest`, no analytics.
- [ ] **Zero credential access:** Never read password inputs, CNICs, cookies, or tokens.
- [ ] **No auto-submit by default:** Leave final submission to the student for review.
- [ ] **Inverted-question safety:** Call `dom.isInvertedQuestion(promptText)` when `options.invertedSafety` is enabled.
- [ ] **No unsafe `innerHTML` or `eval()`:** Use `createElement` + `textContent` (or `context.ui.*` helpers).
- [ ] **Standardized contract:** Default export must include `id`, `name`, `domains`, `features`, `detectPage()`, and `run()`.

Shukriya for helping Pakistani students save time safely!