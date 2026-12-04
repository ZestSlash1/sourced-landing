# Sourced Admin Panel — "Obsidian Precision" Visual Overhaul Spec

**Date:** 2026-12-05
**Aesthetic:** Linear × Raycast Precision Dark (preserving Space Grotesk, Inter, JetBrains Mono, and Obsidian + Violet DNA)
**Constraints:** Zero Tailwind (vanilla CSS + CSS custom properties), preserve all `app/globals.css` public tokens (`tests/theme-tokens.test.ts`), preserve `BoardAnalyticsOverview` in `app/admin/analytics/page.tsx` and `TactileSwitch` + `AgentPromptComposer` in `app/admin/team/team-console.tsx` (`tests/uipeak-boardui.test.ts`), preserve all auth/API routes and contracts.

---

## 1. Design Token System (`app/admin/admin-v2.css`)

Imported by `app/admin/admin-shell.tsx` (and `app/admin/login/page.tsx`). Scoped under `.adm-root` and `.adm-*` utility/component classes so public pages are completely untouched.

### Surfaces & Borders
- `--adm-canvas: #08090E` (page background)
- `--adm-rail: #0B0C12` (sidebar + top utility bar)
- `--adm-surface: #0F1118` (cards, tables, panels)
- `--adm-elevated: #151822` (hover rows, popovers, active pills, drawer headers)
- `--adm-input: #0B0D14` (form inputs, search boxes)
- `--adm-border: rgba(255, 255, 255, 0.07)` (default 1px hairline)
- `--adm-border-strong: rgba(255, 255, 255, 0.13)` (hover/active hairline)
- `--adm-border-focus: rgba(167, 139, 250, 0.45)` (focus ring border)
- `--adm-specular: inset 0 1px 0 rgba(255, 255, 255, 0.04)` (subtle top edge highlight on cards)

### Text & Semantic Signals
- `--adm-text: #F4F5F8` (primary text)
- `--adm-text-2: #9EA4B8` (secondary text)
- `--adm-text-3: #636A80` (muted labels, timestamps, shortcuts)
- `--adm-violet: #7C3AED` (primary CTA fill, active rail indicator)
- `--adm-violet-soft: #A78BFA` (violet text/icons)
- `--adm-violet-bg: rgba(124, 58, 237, 0.12)` (active tint)
- `--adm-emerald: #10B981` (live, published, healthy)
- `--adm-amber: #F59E0B` (pending, warning)
- `--adm-rose: #F43F5E` (error, failed, destructive)
- `--adm-sky: #38BDF8` (info, telemetry)

### Geometry & Typography
- Radii: `--adm-r-sm: 6px` (buttons, inputs, badges), `--adm-r-md: 8px` (nav items, mini cards), `--adm-r-lg: 10px` (panels, tables, drawers), `--adm-r-xl: 12px` (modals, command palette)
- Fonts: `var(--font-space-grotesk)` for headings (`letter-spacing: -0.025em`), `var(--font-inter)` for UI body (`13px–14px`), `var(--font-jetbrains-mono)` (`tabular-nums`) for all metrics, IDs, timestamps, kbd hints.

---

## 2. Shared Component Classes in `app/admin/admin-v2.css`

All Wave 2 subagents MUST use these shared classes instead of ad-hoc inline styles or legacy `.admin-*` 20px-radius cards:
- **Layout:** `.adm-workspace` (flex full-height shell), `.adm-sidebar` (`236px` expanded / `60px` `.is-collapsed`), `.adm-topbar` (`48px` sticky), `.adm-content` (`max-width: 1440px`, `padding: 24px 32px`, responsive `16px` mobile)
- **Headers:** `.adm-page-header` (flex space-between, margin-bottom 20px), `.adm-page-title` (`22px` Space Grotesk 600), `.adm-page-sub` (`13px` muted)
- **Surfaces:** `.adm-card` (`#0F1118`, `1px solid var(--adm-border)`, `10px` radius, specular inset, `padding: 18px 20px`), `.adm-card-tight` (`padding: 14px 16px`), `.adm-panel-header` (flex space-between with `1px` bottom hairline)
- **KPI Strip:** `.adm-kpi-grid` (auto-fit grid, `gap: 12px`), `.adm-kpi-card` (compact `14px 16px` hairline card, mono label `11px` uppercase tracking `0.06em`, `24px` tabular-nums value, subtle status dot/delta)
- **Buttons:** `.adm-btn` (height `32px`, `6px` radius, `13px` medium, hairline border), `.adm-btn-primary` (violet `#7C3AED` fill, crisp white text, subtle top highlight), `.adm-btn-ghost`, `.adm-btn-danger`, `.adm-btn-sm` (`28px` height)
- **Inputs & Toolbar:** `.adm-toolbar` (flex wrap gap 8px, margin-bottom 14px), `.adm-input`, `.adm-select`, `.adm-segmented` (pill track with active `#151822` tab)
- **Badges & Pills:** `.adm-badge` (`20px` height, `5px` radius, `11px` mono), `.adm-badge-violet`, `.adm-badge-emerald`, `.adm-badge-amber`, `.adm-badge-rose`, `.adm-badge-neutral`, `.adm-dot` (`6px` pulsing status dot)
- **Tables:** `.adm-table-wrap` (bordered `10px` surface, overflow-x auto), `.adm-table` (full-width, `11px` mono uppercase thead `#0B0C12`, `13px` rows with `1px` bottom hairline, `#151822` row hover, `tabular-nums`)
- **Drawers & Modals:** `.adm-drawer-backdrop`, `.adm-drawer` (right slide-over `480px`–`620px` max-w 94vw, `#0B0C12` surface, `1px` left hairline), `.adm-modal` (`560px`, `12px` radius, deep shadow)
- **Keyboard Hint:** `.adm-kbd` (`18px` height, `4px` radius, `10px` mono, `#151822` bg, `1px` hairline)

---

## 3. Shell, `⌘K` Command Palette & Pipeline Drawer (Wave 1)

1. **`app/admin/admin-shell.tsx`**:
   - Collapsible Left Sidebar (`236px` / `60px` icon rail, persisted in `localStorage`, mobile slide-over drawer `<900px`).
   - Nav groups:
     - `WORKSPACE`: **Drops** (`/admin`), **Pending** (`/admin/pending`)
     - `INTELLIGENCE`: **Analytics** (`/admin/analytics`), **Agent Crew** (`/admin/team`)
     - `INFRASTRUCTURE`: **Oracle Host** (`/admin/oracle`)
   - Sidebar footer: Compact live Pipeline status button (opens Pipeline Drawer), external links (`Live Feed ↗`, `Landing ↗`), Sign Out.
   - Sticky `48px` Top Utility Bar: Mobile hamburger + dynamic Breadcrumb + `⌘K` search trigger button + right-aligned live Pipeline Status Pill (opens Pipeline Drawer) + optional `actions` slot.
   - Renders `<CommandPalette />` and `<PipelineBanner mode="drawer" />` (or integrated drawer).
2. **`app/admin/command-palette.tsx`**:
   - Global `⌘K` / `Ctrl+K` modal with fuzzy search across all 5 admin routes, pipeline triggers (Poll, Cluster, Draft), external links, and sidebar collapse toggle. Full keyboard nav (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`).
3. **`app/admin/pipeline-banner.tsx`**:
   - Refactored to render a **compact status trigger pill** (for the topbar/sidebar) + a **slide-over Pipeline Command Drawer** (`540px` wide) containing the full stage buttons (`Poll`, `Cluster`, `Draft`, `Full Run`, `Cancel`), live job progress, Falcon worker status, and the lazy-loaded `<PipelineFlow />` DAG. Auto-indicates pulsing activity on the pill when a job is running. (Exports kept backward-compatible so any existing import works.)
4. **`components/uipeak/tactile-controls.tsx` & `components/boardui/*`**:
   - Replace hardcoded `#A3E635` chartreuse default accents with `#7C3AED` / `#10B981` Obsidian Precision tokens while keeping all props/exports/tests 100% intact.

---

## 4. Route Upgrades & 3D Globe Integration (Wave 2)

- **Wave 2A (`/admin` + `/admin/login`)**:
  - `app/admin/page.tsx` + `app/admin/live-globe-mini.tsx` + `app/admin/ideas-list.tsx`:
    - Top Bento Overview: 8-col 4-KPI Linear metric grid + 4-col **Live Global Pulse** card rendering a lazy-loaded (`next/dynamic(..., { ssr: false })`) interactive compact 3D Visitor Globe (`LiveAnalyticsView` or lightweight compact globe wrapper) with live active visitor count + `"Open Live Map →"` link to `/admin/analytics`.
    - Upgraded `IdeasList` using `.adm-toolbar`, `.adm-table-wrap`, `.adm-table`, demand score micro-bars, and inline hover actions.
  - `app/admin/login/page.tsx`: Crisp Linear/Vercel obsidian auth card using `admin-v2.css` tokens, subtle radial violet ambient glow, clean hairline inputs.
- **Wave 2B (`/admin/pending` + `/admin/ideas/[id]`)**:
  - `app/admin/pending/*`: Compact KPI strip, unified emerald/amber/rose `.adm-badge-*` tokens (zero hardcoded `#047857`/`#F59E0B`), hairline triage cards, expandable dossier drawer, clean inline Quick-Edit and competitor panel.
  - `app/admin/ideas/[id]/idea-edit-form.tsx`: Sticky studio header bar + 2-column workspace (`200px` sticky vertical section rail + spacious right editor canvas) using `.adm-card`, `.adm-input`, `.adm-btn`, `.adm-segmented`.
- **Wave 2C (`/admin/analytics` + `/admin/team` + `/admin/oracle`)**:
  - `app/admin/analytics/*`: **Hero Globe Theater** (full-bleed obsidian card pairing the 3D Visitor Globe with a clean dark-only session/country telemetry rail; harmonize `live.module.css` to `#08090E`/`#0F1118` obsidian precision), re-skinned `stat-card.tsx` & `board-overview.tsx` (keep `BoardAnalyticsOverview` wired in `analytics/page.tsx`), clean 7-col Pipeline Runs table + slide-over Run Telemetry Drawer.
  - `app/admin/team/team-console.tsx`: Harmonized obsidian agent roster grid, preserved `TactileSwitch` + `AgentPromptComposer`, clean activity log & ROI bars.
  - `app/admin/oracle/oracle-console.tsx`: Harmonized obsidian telemetry gauges, crisp PM2/systemd/Docker/Ollama hairline tables, clean command dispatch bar.
