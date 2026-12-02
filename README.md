# Rubie Nails website + salon CRM

Website, booking requests, Rubie Club sign-ups, deposits and card payments for Rubie Nails, 125 High Street, Porthmadog.
Built by AiEngineered. Plain HTML/CSS/JS (no build step), hosted on Vercel, data in Supabase, payments by Stripe.

## What's where

| Path | What it is |
| --- | --- |
| `/` | Public site: services, foot spa, gallery, booking request form, Rubie Club, hours and map |
| `/pay/` | Counter payments (`/pay/`), deposit links (`/pay/?r=<request id>`) and the Stripe return page |
| `/admin/` | Salon dashboard: requests, clients, payments, offers, deposits per service |
| `/privacy/` | Privacy notice for the forms |
| `assets/js/config.js` | Salon details, opening hours, deposit policy, preview switch |
| `supabase/` | Database migration and the `rubie-pay` edge function (not deployed to Vercel) |

## How it works

- Booking and club forms call `rubie_capture` (a locked-down database function). It de-duplicates clients by phone or email, so each person has one record.
- Visitors can only submit. They can't read any client data. Only users listed in `rubie_admins` can see the dashboard data.
- Deposits per service are set in the dashboard (Settings). A booking with a deposit gets a link to pay it. The salon can also send that link by WhatsApp from the dashboard.
- `rubie-pay` creates Stripe Checkout sessions and confirms payments. Card details never touch this site.

## Card payments

The edge function needs one secret, `STRIPE_SECRET_KEY`, in Supabase → Edge Functions → Secrets.

- No key: preview mode. Deposits are simulated and nothing is charged.
- `sk_test_...` key: Stripe test mode, for demos. Use card 4242 4242 4242 4242.
- The salon's own `sk_live_...` (or a restricted key with Checkout Sessions write access): live. Money goes straight to the salon's Stripe account.

UK card fees on Stripe are roughly 1.5% + 20p per payment. There's no monthly fee and no card machine to buy.

## Going live checklist

1. Owner signs off on the copy, deposit amounts and deposit policy (`assets/js/config.js`).
2. Swap the screenshot photos in `assets/img/` for the salon's original photos.
3. Add the salon's Stripe key (see above).
4. Give the owner a dashboard login: create the user in Supabase Auth, then add them to `rubie_admins` (see the bottom of the migration).
5. Remove the sample data (dashboard → Settings).
6. Set `preview: false` in `config.js`, remove the `X-Robots-Tag` header in `vercel.json`, remove the `<meta name="robots">` lines and change `robots.txt` to allow crawling.
7. Point a domain at the Vercel project and add the salon to Google Business Profile with the new link.
