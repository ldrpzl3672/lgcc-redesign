# LGCC Redesign (Proposal)

This is a lightweight, static site proposal for Lebanon Golf & Country Club.

## Quick start (local)
Open `index.html` in a browser, or run a tiny server:

```bash
python -m http.server 8000
```

Then visit http://localhost:8000

## Deploy options
### GitHub Pages
- Create a repo
- Upload these files to the repo root
- Settings → Pages → Deploy from branch → `main` / root

### Netlify
- Drag & drop the folder in Netlify “Deploy manually”
- Or connect GitHub repo

### Vercel
- Import the repo as a static site

## Before launch
Replace placeholder values in `index.html`:
- Phone
- Address
- Facebook URL
- Menu link / hours
Replace images in `/assets`:
- hero.jpg
- course-1.jpg
- dining-1.jpg
- og-image.jpg
- favicon.png

## LGCC interface design standard (approved December 2026)
- Design mobile-first before implementing; match approved visual concepts in the actual HTML.
- Dark charcoal administration, light member website, LGCC green accents, consistent outline icons and rounded cards.
- Compact department headers, obvious back navigation, no redundant banners.
- Full-width mobile search fields, comfortable touch targets, consistent spacing and clear empty states.
- One-tap highlighted status controls with immediate saves; use forms only for genuine data entry.
- Keep homepage calendar visible with minimal scrolling; preserve seasonal clubhouse photo framing.
- Verify mobile Safari and desktop layouts before calling a screen complete; distinguish mockups from tested deployments.

- Use dedicated full-page views for substantial data entry and editing (events, menus, notices, membership forms); reserve dialogs for quick confirmations and simple selections. Avoid automatic keyboard focus and unnecessary autofill.

## Mandatory interaction policy — supersedes earlier dialog guidance
Popups are exclusively for read-only notifications with dismissal only. Never use modal dialogs, browser confirm prompts, or popups for data entry, editing, selections, approvals, or confirmations. Use dedicated full-page views or inline controls instead. Apply this to all future website and app development. Existing interactive notification composers and confirmation dialogs must be migrated to this policy.

## Interaction policy clarification (latest, supersedes prior popup rules)
Popups may display notifications and simple checkbox-only inputs, with action/dismiss buttons. Never put text entry, textareas, search fields, password fields, numeric entry, or keyboard-dependent inputs in popups. Use dedicated pages for these. Keep checkbox dialogs compact and avoid automatic keyboard activation. Applies to all website and app development.
