# Vercel deployment

The storefront and API are separate applications. Deploy the Next.js storefront to Vercel and run the NestJS API as a Node.js service with a reachable PostgreSQL database.

## Storefront on Vercel

Set the Vercel project's **Root Directory** to `fontend` (spelled exactly like the repository folder), not `backend`. `fontend/vercel.json` selects the Next.js framework and uses the frontend's own lockfile and package manifest, so Vercel serves the storefront without installing or building the NestJS workspace.

Add this Vercel environment variable for Production (and Preview if previews should use an API):

- `API_INTERNAL_URL`: the API's public HTTPS origin, for example `https://api.example.com`. Enter only the origin, without `/api/v1` or a trailing slash.

The production Next.js build stops with a clear error if this is missing. The rewrite sends `/api/*` and `/uploads/*` requests from the storefront to that API origin.

## API service

Deploy the `@umber-collection/api` workspace to a Node.js host that runs a long-lived NestJS server; a successful Vercel `nest build` by itself does not start or expose this server. Configure the service with `NODE_ENV=production`, `DATABASE_URL` for PostgreSQL, and `STOREFRONT_ORIGIN` set to the exact storefront origin (for example `https://shop.example.com`). Apply checked-in migrations with `npm run db:deploy --workspace @umber-collection/api` before serving traffic.

The API listens on the platform's `PORT` when provided and binds to `0.0.0.0` in production. Verify it responds at `/api/v1/health`, then use its origin as `API_INTERNAL_URL` in Vercel.
