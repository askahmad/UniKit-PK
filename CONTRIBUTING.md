# Contributing to UniKit PK

Assalam-o-Alaikum, fellow student developer!
UniKit PK is built so **any student from any Pakistani university** (NUST, FAST, COMSATS, UET, PU, BZU, VU, GIKI, LUMS, AIR, Bahria, KU, MUET, UCP, UMT, and more) can add support for their LMS/CMS in **under 15 minutes** — with zero build step and zero backend setup.

---

## 3-Step Guide to Add Your University

### Step 1: Inspect Your Portal & Capture Selectors

1. Open your university LMS/CMS survey or attendance page in Chrome.
2. Right-click a survey question row (or attendance table) → **Inspect** (`Ctrl+Shift+I` / `Cmd+Option+I`).
3. Note down the CSS selectors for:
   - The **question row container** (e.g., `tr.eval-row`, `.question-card`).
   - The **question text element** inside each row (so inverted-question safety can read it!).
   - The **radio buttons** (`input[type="radio"]`) or **dropdowns** (`select`).
   - Which side has the highest rating: is **"Strongly Agree"** on the **left** (`leftIsHighest: true`) or **right** (`leftIsHighest: false`)?
   - Optional: the **attendance table** and column order (`course`, `attended`, `total`).
4. Double-check the base domain (e.g., `nust.edu.pk`, `nu.edu.pk`, `comsats.edu.pk`). Subdomains like `qalam.nust.edu.pk` or `cuonline.comsats.edu.pk` match automatically!

> **Privacy check:** Never copy real student roll numbers, names, emails, or session cookies into your PR or screenshots.

---

### Step 2: Copy the Template & Register Your University

1. Copy [`adapters/template-adapter.js`](adapters/template-adapter.js) to:
   ```text
   adapters/<your-uni-slug>.js
   ```
   Example: `adapters/nust.js`, `adapters/fast.js`, `adapters/uet.js`.

2. Update the adapter object inside your new file:
   - `id`: lowercase slug matching the filename (e.g., `'nust'`).
   - `name`: full official university name.
   - `domains`: array of base `.edu.pk` domains (e.g., `['nust.edu.pk']`).
   - `features`: set `true` only for features you actually implemented and tested (`autoSurvey`, `attendanceCalculator`, `cleanExport`).
   - `SELECTORS`: paste the selectors you inspected in Step 1.
   - `detectPage()` and `run(featureName, options, context)`: use the injected `context.dom` helpers (`setChecked`, `setNativeValue`, `selectOption`, `randomDelay`, `isInvertedQuestion`, `flagForReview`, `calculateAttendance`, `cleanPrint`).

3. Add your entry to [`registry.json`](registry.json):
   ```json
   {
     "id": "nust",
     "name": "National University of Sciences & Technology",
     "shortName": "NUST",
     "city": "Islamabad",
     "domains": ["nust.edu.pk"],
     "adapter": "adapters/nust.js",
     "status": "community",
     "features": {
       "autoSurvey": true,
       "attendanceCalculator": false,
       "cleanExport": true
     }
   }
   ```

---

### Step 3: Test Locally & Open a Pull Request

1. Open `chrome://extensions` → enable **Developer mode** → click **Load unpacked** → select the UniKit PK folder (or click the **Reload** icon if already loaded).
2. Open your university portal and verify:
   - The popup detects your university name and hostname correctly.
   - The floating draggable pill badge appears in the bottom-right corner.
   - `autoSurvey` fills ratings smoothly and **highlights negatively worded questions** instead of blindly clicking them.
   - Final **Submit** is **never** clicked automatically.
   - Zero errors appear in DevTools Console (`Ctrl+Shift+J`).
3. Fork the repo, create a branch like `feat/adapter-nust`, commit your changes, and open a Pull Request using this summary:
   - University name & portal hostname tested (e.g., `qalam.nust.edu.pk`)
   - Features tested (`autoSurvey`, `attendanceCalculator`, `cleanExport`)
   - Screenshot of the extension popup showing your detected university (blur personal details!)

---

## Mandatory Safety & Quality Checklist

Before submitting your PR, make sure your adapter passes every rule:

- [ ] **No external requests:** Zero `fetch()`, `XMLHttpRequest`, analytics, or remote scripts.
- [ ] **No credential access:** Never read password inputs, session tokens, or cookies.
- [ ] **No auto-submit:** Leave final submission to the student for review.
- [ ] **Inverted-question safety:** Always check `dom.isInvertedQuestion(questionText)` when `options.invertedSafety` is enabled.
- [ ] **No unsafe `innerHTML`:** Use `createElement` + `textContent` or `context.ui.toast()` / `context.ui.showAttendanceModal()`.
- [ ] **Strict JSDoc comments:** Document exported properties and helper functions.
- [ ] **No relative imports inside adapters:** Use the injected `context` argument (`{ dom, storage, ui, settings }`) for compatibility across Chrome MV3 builds.

Thank you for helping students across Pakistan save time safely!