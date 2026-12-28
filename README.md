# Moneybox Tracker

A lightweight, dependency-free savings tracker that turns any target amount into a countable grid of bill or coin drops. Everything runs locally in your browser with automatic `localStorage` persistence.

## Features

- **First-run onboarding** — New users start on the **Goal setup** screen (target starting at `0`, navigation hidden) until they save a goal.
- **Custom goal generator** — Set any currency (`₱`, `$`, `€`, `£`), target amount (with round presets from `10,000` to `100,000`), and drop value. Uneven remainders are tracked on a dashed final square so totals always match.
- **Home dashboard** — View saved total, remaining amount, drops logged, blocks done, a ruled progress bar with 25% / 50% / 75% milestone ticks, quick entry buttons, and the latest 8 activity entries.
- **Interactive checklist** — 100-drop ledger blocks grouped into 5×5 quadrants with monospace tally counters, fill/clear block actions, status filters, and a jump menu.
- **Quick adjustments** — Add `+1`, `+5`, or `+10` drops, deduct `−1` drop, and undo recent actions.
- **Navigation & themes** — Top bar with a slide-out hamburger drawer (`Home`, `Checklist`, `Goal setup`, `Settings`) and a persistent light/dark theme toggle.
- **Backup & print** — Export and import JSON backups, print clean paper blocks, or reset progress.
- **Offline PWA support** — Installable as a standalone web app on mobile and desktop with a web app manifest, app icons, and a service worker that caches the entire app shell for offline use.

## Project Structure

```text
moneybox-tracker/
├── index.html            # Semantic markup, PWA meta tags, and page views
├── manifest.webmanifest  # Web app manifest for home-screen installation
├── sw.js                 # Service worker for offline caching
├── css/
│   └── styles.css        # Light/dark themes, layout, and print styles
├── js/
│   └── app.js            # State management, goal generator, and UI logic
├── icons/                # Standard, maskable, Apple touch, and SVG icons
├── README.md
└── .gitignore
```

## Getting Started

No build step or package installation is required.

### Option 1: Open locally
Unzip the archive and double-click `index.html` to run in any modern browser. (Note: Service worker installation requires `http://localhost` or `https://`.)

### Option 2: Run as an installable offline web app (PWA)
Serve over `localhost` for testing:
```bash
python3 -m http.server 8000
```
Then visit `http://localhost:8000`, or deploy to HTTPS (such as **GitHub Pages** from `main` / `/ (root)`). After visiting once online, you can install **Moneybox** to your home screen or desktop and use it completely offline.

> **Updating cached assets:** When editing `index.html`, `css/styles.css`, `js/app.js`, or icons, bump `CACHE_NAME` in `sw.js` (for example, `moneybox-v2`) so browsers pick up the new version.

## Credits

Interface design pass inspired by **unslop** by Damir Sokolovsky (`@heydamir`), licensed under CC BY 4.0.
