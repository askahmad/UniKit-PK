# UniKit PK

**One modular, open-source, privacy-first Chrome Extension (Manifest V3) for Pakistani university LMS & CMS portals (`*.edu.pk`).**

[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-10b981?style=flat-square&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/)
[![Privacy First](https://img.shields.io/badge/Privacy-100%25%20Local-0ea5e9?style=flat-square)](#privacy--security-pledge)
[![No Build Step](https://img.shields.io/badge/Stack-Vanilla%20JS%20%2B%20ESM-f59e0b?style=flat-square)](#architecture)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-34d399?style=flat-square)](CONTRIBUTING.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](#license)

---

## Why UniKit PK?

Every semester, Pakistani university students waste hours filling out repetitive QEC/course surveys, manually calculating whether they can miss a lecture without dropping below the **HEC 75% attendance threshold**, and fighting broken portal layouts when saving transcripts to PDF.

Instead of dozens of sketchy, closed-source single-university extensions, **UniKit PK** provides **one clean plugin/adapter architecture** where students from any `*.edu.pk` university can contribute a tiny standalone adapter via a Pull Request.

---

## Features

- **Plugin / Adapter Architecture** — Hostname detection via `registry.json` dynamically loads only the matching university adapter.
- **Safe Survey Auto-Completion** — Supports React, Angular, Vue, jQuery, ASP.NET, and legacy PHP forms with proper native value setters and `input`/`change`/`click` events.
- **Inverted-Question Safety Guard** — Automatically detects negatively worded questions (e.g., *"frequently absent"*, *"irrelevant topics"*) and highlights them in amber for manual review.
- **Manual-Submit Safeguard** — Never auto-clicks final **Submit** by default. You always stay in control.
- **HEC 75% Attendance Calculator** — Computes exact "safe to miss" vs. "must attend next X classes" counts inside a Shadow-DOM-isolated modal.
- **Clean Print / PDF Export** — Strips sidebars, headers, and clutter before printing transcripts or results.
- **Draggable Floating Badge** — Non-intrusive, Shadow-DOM-isolated quick-action pill inside supported portals (position remembered locally per hostname).
- **Portal Dark Mode Toggle** — Optional soft dark filter for late-night studying without distorting images or videos.
- **Zero Build Step** — Pure Manifest V3, ES modules, and vanilla CSS. Clone and load in 10 seconds.

---

## Supported Universities

| University | Domain | Auto Survey | Attendance Summary | Clean Print / PDF | Status |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **KFUEIT** (Rahim Yar Khan) | `kfueit.edu.pk` | ✅ (Single + Batch) | ✅ (Safe-Bunk + Sync) | ✅ | Active |
| **IUB** (Bahawalpur) | `iub.edu.pk` | ✅ | — | ✅ | Starter Adapter |
| *Your University Next!* | `*.edu.pk` | — | — | — | [Add Adapter →](CONTRIBUTING.md) |

> **Want NUST, FAST, COMSATS, UET, PU, BZU, VU, GIKI, or LUMS supported?**
> - **No coding (1 min):** [Open the "Add My University" issue form](https://github.com/askahmad/UniKit-PK/issues/new?template=add-university.yml)
> - **1-command wizard (2 min):** Run `node scripts/add-university.mjs`
> - **Custom adapter:** See [CONTRIBUTING.md](CONTRIBUTING.md)

---

## Architecture

```text
unikit-pk/
├── manifest.json            # Manifest V3, minimal permissions (storage, activeTab, scripting)
├── registry.json            # Strict domain-to-adapter mapping and feature flags
├── core/
│   ├── badge-worker.js      # MV3 toolbar badge worker (active run / at-risk alert count)
│   ├── loader.js            # Hostname detection, dynamic ES module import, message bridge
│   ├── dom-helpers.js       # MutationObserver, framework-safe events, inverted-question guard
│   ├── survey-engine.js     # 5 rating profiles, semantic Likert scorer, context comments
│   ├── attendance-engine.js # Exact integer Safe-Bunk math, What-If sim, priority parsers
│   ├── storage.js           # Settings, attendance cache, and Batch Mode state
│   └── ui-injector.js       # Shadow-DOM badge, countdown progress bar, modals, theme sync
├── scripts/
│   ├── add-university.mjs   # Interactive wizard to scaffold & register a new university
│   └── package.ps1          # Version check, syntax check, tests, and CWS zip builder
├── tests/
│   └── kfueit-engines.test.mjs # Unit tests (node --test)
├── .github/
│   ├── ISSUE_TEMPLATE/add-university.yml # Zero-code university request form
│   └── workflows/validate.yml            # Automatic PR validation CI
├── adapters/
│   ├── template-adapter.js  # Copy-paste boilerplate for student contributors
│   ├── kfueit.js            # KFUEIT starter adapter (survey + attendance + print)
│   └── iub.js               # IUB starter adapter (survey + print)
├── popup/
│   ├── popup.html           # High-contrast dark-mode popup UI
│   ├── popup.css            # Vanilla CSS (zero external fonts or CDNs)
│   └── popup.js             # Live status, toggles, and action triggers
├── CONTRIBUTING.md          # 3-step contributor guide
└── README.md
```

---

## Installation (Unpacked Developer Mode)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/askahmad/UniKit-PK.git
   ```
2. Open Google Chrome and navigate to:
   ```text
   chrome://extensions
   ```
3. Toggle **Developer mode** ON (top-right corner).
4. Click **Load unpacked** and select the project folder containing `manifest.json`.
5. Pin **UniKit PK** to your toolbar and open any supported `*.edu.pk` portal!

---

## Privacy & Security Pledge

- **100% Local Execution:** Every action runs purely inside your browser's isolated extension context.
- **Zero External Servers:** No analytics, telemetry, crash reporting, or remote APIs.
- **Zero Credential Harvesting:** Never reads passwords, CNICs, cookies, or auth tokens.
- **Strict Domain Matching:** Uses exact domain/subdomain matching (`host === domain || host.endsWith('.' + domain)`) so lookalike domains cannot spoof a registered university.
- **Shadow DOM & XSS Protection:** Portal UI uses isolated Shadow DOM and strictly avoids unsafe `innerHTML`.

---

## Roadmap

- **v1.1:** GitHub Actions PR validator (`registry.json` schema + adapter interface checks), custom keyboard shortcuts, per-university dark mode overrides.
- **v2.0:** Firefox (WebExtensions MV3) compatibility, dedicated PDF transcript/DMC exporter, GPA/CGPA what-if simulator, optional community-verified selector updates.

---

## Contributors

Huge thanks to the Pakistani student open-source community helping build this toolkit!

- Add your university adapter via [CONTRIBUTING.md](CONTRIBUTING.md) and get listed here.

---

## License

Released under the [MIT License](https://opensource.org/licenses/MIT). Built by students, for students across Pakistan.