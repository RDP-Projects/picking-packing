# Ramadevi Foods picking and packing

Next.js app on Vercel. It uses the SAME Supabase project as the booking app (Fulfillment), because the logins, printed orders and manual bookings are there. Shopify is read only.

## First setup
1. Supabase (Fulfillment) > SQL Editor: run `supabase/7-picking.sql` once, after the booking app's files 1 to 6.
2. Shopify app scopes: `read_orders` and `read_products`. Without `read_products`, picking uses the SKU saved in the order on the day it was placed.
3. Vercel: add the six values named in `.env.example`, the same as in the booking app. Changing a value needs a redeploy.

After that, every push to `main` deploys by itself.

## Where things are
- `components/Warehouse.tsx`: picking and packing. `components/Scanner.tsx`: the camera, hand scanners and the pop-up. `components/Users.tsx`: logins, shared with the booking app.
- `lib/picking.ts`: `SAMPLE_RULES`, how many samples an order gets.
- `app/api/app/route.ts`, `lib/picking-server.ts`, `lib/shopify.ts`: the server.

Never commit real keys.
