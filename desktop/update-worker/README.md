# Outpost update server

A read-only Cloudflare Worker that serves Outpost's macOS auto-update feed from the `orbit-app-updates` R2 bucket. `electron-updater` in a release-configured packaged app polls `latest-mac.yml` (served `no-store`) and downloads the versioned `.zip`, `.dmg`, and `.blockmap` artifacts (served immutable, with HTTP Range support for differential updates).

`/download` is the stable link for a website's download button. It reads `latest-mac.yml` and redirects (302, `no-store`) to the `.dmg` that release names, and returns 404 until a release with a disk image exists.

There is no public write API. `npm run release:mac` uploads releases through R2's S3 API, using multipart uploads for large artifacts because Wrangler R2 puts stop at 300 MiB. Set `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` from an R2 API token with Object Read & Write on `orbit-app-updates`, plus `R2_ACCOUNT_ID` when `wrangler whoami` lists more than one account.

Provision or update the Worker with `npm run updates:deploy -- --domain updates.example.com` (or set `ORBIT_UPDATE_DOMAIN`). It validates the Worker, reuses or creates the bucket, deploys to your custom domain (or `workers.dev`), and verifies the live endpoint's security headers. Use `--dry-run` to validate without touching Cloudflare. When your Cloudflare sign-in covers several accounts, it deploys to `CLOUDFLARE_ACCOUNT_ID`, or to the account saved with the release upload credentials in the `orbit-release-r2` Keychain item.

Ship a release with `ORBIT_UPDATE_URL=https://updates.example.com npm run release:mac`: it builds `dist:mac` with that feed URL written into `app-update.yml`, verifies Developer ID signing and notarization, uploads every artifact referenced by `latest-mac.yml`, and uploads the feed file last so the feed never points at a missing file.
