# Petition page (/petition)

`petition.html` is served at `/petition` (Vercel `cleanUrls`). `/sign` and `/take-action` redirect to it in `vercel.json`, and old `/#take-action` links are forwarded by a small script in `index.html`.

The form POSTs JSON to `api/petition.js`, a Vercel serverless function. Each signature sends one email through [Resend](https://resend.com), addressed to all 21 officials listed on the page (Mayor, 13 City Councilors, 6-member State House delegation, DCAMM). Everyone is in the To line so each office can see the message went to the whole group. Reply-To is the signer's email. Phone number and the updates opt-in are never sent to officials.

## Setup

1. Create a Resend account and add the domain `newcourthousefacts.com` (Domains > Add domain).
2. Add the DNS records Resend shows (SPF/MX on a `send` subdomain, DKIM TXT, optional DMARC) at the domain's DNS host, then click Verify.
3. Create an API key (Sending access only).
4. In Vercel > Project > Settings > Environment Variables (Production and Preview):
   - `RESEND_API_KEY` (required)
   - `PETITION_FROM` (required), for example `Hampden Courthouse Facts <petition@newcourthousefacts.com>`
   - `PETITION_ARCHIVE` (optional), a campaign inbox BCC'd on every signature; also receives a private record with phone and opt-in
   - `PETITION_TEST_TO` (optional), when set, emails go only to this address. Use it on a Preview deployment to test, then remove it.
5. Redeploy. Without the two required variables the API returns `503` and the form shows a friendly "not accepting signatures yet" error.

## Spam protection

Hidden honeypot field, a minimum time-to-fill check, input validation, and a per-instance limit (5 per IP per hour, 1 per email per hour). The limits live in memory, so they are best-effort; if the form is abused, add a durable store (for example Upstash Redis) or a CAPTCHA such as Cloudflare Turnstile.

Recipient addresses are hard-coded in `api/petition.js` and should be updated together with the directory on `petition.html`.
