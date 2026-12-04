---
name: marketing-cro
description: Sourced CRO & developer copywriting playbook adapted from coreyhaines31/marketingskills. Use when optimizing Sourced's Builder ₹399 / Studio ₹999 paywalls, landing pages, pricing cards, referral hooks, or launch copy.
metadata:
  author: sourced
  adapted_from: coreyhaines31/marketingskills
  version: "1.0"
---

# Marketing CRO — Sourced Playbook

Conversion optimization, developer-first copywriting, and launch hook rules tailored for `www.getsourced.dev`.

## 1. Paywall & Pricing CRO (Builder ₹399 / Studio ₹999)

- **Show the proof before the lock**: Always surface the real complaint count, cross-platform triangulation (`N signals across M platforms`), and quoted evidence *above* the paywall so visitors know the pain is real before paying.
- **Concrete tier contrast**:
  - **Free**: Monthly unlock quota + referral bonus unlocks (`+1` unlock per verified referral signup).
  - **Builder (₹399/mo)**: Unlimited brief unlocks, full MVP scope & explicitly-cut boundaries, matched free-tier APIs, and Cursor / Claude Code / Windsurf / v0 / Bolt prompts.
  - **Studio (₹999/mo)**: Full access + custom squad bundles (`.claude/agents/*`, `CLAUDE-SQUAD.md`) and priority pipeline drops.
- **Zero dead-end locks**: Never render a bare `/login` or `/#pricing` text link on `signed-out`, `tier-locked`, or `quota-locked` states. Present the inline upgrade path (`?upgrade=builder` after auth or direct Razorpay checkout) alongside the free referral-unlock option.

## 2. Developer Copywriting Rules

- **Lead with the sharpest pain quote or failure mode**, not an abstract benefit statement.
- **Use hard numbers**: Signal count, platform spread, estimated weekend build hours, and `0-100` demand/buildability score.
- **Ban AI-slop & hype words**: Never use *"revolutionary"*, *"game-changing"*, *"supercharge"*, *"unlock your potential"*, *"seamless"*, or *"10x"*.
- **Highlight what is explicitly cut**: Developers trust specs that state what NOT to build (e.g., *"Cut: team billing, RBAC, mobile app"*).

## 3. Launch Hooks & Distribution Hygiene

- **Hook structure (X / Bluesky / Dev.to)**:
  1. Specific complaint pattern observed across `N` developers (`HN + GitHub + StackExchange`).
  2. Why existing tools miss it (the exact gap).
  3. The weekend MVP loop (3 steps max) + link to `/feed/<slug>` with UTM params:
     `?utm_source=<channel>&utm_medium=social|email&utm_campaign=drop-<slug>`.
- **Dev.to teardowns**: Set `canonical_url` back to `https://www.getsourced.dev/feed/<slug>` so search equity accrues to Sourced.

## 4. CRO Pre-Ship Checklist

- [ ] Above-the-fold headline names the target builder and concrete artifact delivered.
- [ ] Primary CTA uses specific action copy (*"Unlock Full Brief (₹399/mo)"*, *"Copy Cursor Prompt"*) rather than *"Submit"* or *"Learn More"*.
- [ ] Pricing displays INR (`₹399` / `₹999`) clearly without claiming unactivated international checkout capabilities.
- [ ] All Dark Obsidian surfaces keep high text contrast (`#F4F4F6` / `#9496A6` on `#08090E` / `#10121A`) with Space Grotesk / JetBrains Mono / `#7C3AED` violet / `#10B981` emerald.
