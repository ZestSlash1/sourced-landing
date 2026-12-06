# Security Policy

## Reporting a vulnerability

Please report security issues privately using GitHub's **Report a vulnerability** button on the repository's Security tab (private vulnerability reporting). Do not open a public issue.

Include what you found, how to reproduce it, and the impact you think it has. We aim to acknowledge reports within a few days.

## Scope

In scope: this repository's code, including auth, payments and webhooks, admin routes, cron endpoints, and database policies (`supabase/migrations`).

Out of scope: third-party services we depend on (Supabase, Vercel, Razorpay) and social engineering.

## Secrets

Never commit real credentials. `.env.example` lists the variables the app reads, all empty. If you find a committed secret, report it privately so it can be rotated.
