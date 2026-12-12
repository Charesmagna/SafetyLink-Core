# Vhembe Digital — Isolated Client Showcase

This folder is a completely standalone temporary client showcase for **Vhembe Digital (Made in Venda Producer Portal)**. It shares **zero code, zero UI references, zero build artifacts, and zero production routes** with SafetyLink Core (`safetylink.online` / `api.safetylink.online`).

## Hosting at `https://vhembedigital.safetylink.online`

1. Push to GitHub (or run **Deploy Vhembe Digital Showcase (Isolated)** in GitHub Actions).
2. The workflow `.github/workflows/deploy-vhembe-showcase.yml` builds only `showcase/vhembe-digital/`, deploys it to a separate Cloudflare Pages project (`vhembe-digital-showcase`), binds `vhembedigital.safetylink.online`, and upserts the CNAME record pointing only that subdomain to `vhembe-digital-showcase.pages.dev`.
3. `safetylink.online`, `api.safetylink.online`, and all SafetyLink apps remain completely untouched and contain zero mentions of Vhembe Digital.

## Clean Removal After the Client Buys Their Own Domain

1. Delete the `vhembe-digital-showcase` project in Cloudflare Pages and delete the `vhembedigital` CNAME record in Cloudflare DNS.
2. Delete this folder (`showcase/vhembe-digital/`) and `.github/workflows/deploy-vhembe-showcase.yml`.
