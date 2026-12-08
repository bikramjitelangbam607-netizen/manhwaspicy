# ManhwaSpicy Creator sign-in

The public navigation omits Creator. The editor is at /#creator and asks for
username MOLLYBK and the configured creator password. Drafts are browser-local.

1. Apply creator-schema.sql to the existing ManhwaSpicy D1 database.
2. Set CREATOR_PASSWORD as a Cloudflare Worker secret directly in Cloudflare.
3. Deploy worker.mjs and dist together using wrangler.jsonc.
4. Check that the public site loads and that /#creator requires sign-in.
