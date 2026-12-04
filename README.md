# Penny

A quiet, distraction-free place to write. © Sethy Ferreira

Penny is one sheet of paper: the controls fade away while you type and come back
when you move the mouse. Markdown styles itself as you go, and everything is kept
on your own machine.

## Get it

- **Windows:** download `Penny-Setup.exe` (installs, adds Start menu and desktop
  shortcuts; right-click the taskbar icon → *Pin to taskbar*) or `Penny-Portable.exe`
  (runs without installing) from [Releases](https://github.com/ilovemygirlsmind/penny/releases/latest).
- **In a browser:** open `index.html`.

## What it does

- Live Markdown: `#` headings, **bold**, *italic*, ~~strike~~, `code`, [links](https://example.com), lists, quotes
- Focus mode (dims all but the current paragraph) and typewriter scrolling
- Optional typing sounds
- Several documents, autosaved as you type
- Find and replace
- Open `.md` / `.txt`; save as Markdown or plain text; export HTML; print
- Light, sepia, dark or automatic theme; serif, sans or mono type; adjustable size and line width

## Keys

| | |
|---|---|
| Ctrl/⌘ B · I · K | bold · italic · link |
| Ctrl/⌘ 1 · 2 · 3 · 0 | heading levels · plain text |
| Ctrl/⌘ F | find and replace |
| Ctrl/⌘ Shift F | focus mode |
| Ctrl/⌘ S · O · P | save Markdown · open · print |
| Ctrl/⌘ , | settings |
| F11 | full screen (desktop app) |

## Updates

The desktop app updates itself: it reads `version.json` from the `penny/updates`
folder in Dropbox (if there is one) and from this repo, takes the newest, checks
every file against its SHA-256 and uses it after a restart. A new installer is
only needed when `desktop/` changes (`SHELL` in `desktop/main.js`).

After changing `index.html`, bump `APP_VERSION` and run `python3 tools/make_version.py`.

## Build

```
npm install
npm run dist
```
