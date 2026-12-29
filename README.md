# Ramadevi Foods picking and packing

Built on the booking app. It must use the same Supabase project as the booking app, because it reads the logins, printed orders and manual bookings from there.

Next.js app on Vercel, Supabase for logins and the printed list, Shopify for orders (read only).

## First setup
1. Supabase > SQL Editor: run `supabase/1-create-tables.sql`, then `2-clear-old-addresses.sql`, `4-manual-bookings.sql`, `5-override.sql`, `6-pin-codes.sql` and `7-picking.sql`.
2. Supabase > Authentication > Users: add yourself with a password. Edit and run `3-first-admin.sql`.
3. Supabase > Authentication: turn off new user sign-ups.
4. Vercel: import this repository and add the six values named in `.env.example`.

After that, every push to `main` deploys by itself. Changing an environment value needs a redeploy. Database changes are always run by hand in the SQL Editor.

## Where things are
- `components/`: the screens. `lib/labels.ts`: the 4 x 6 label and the FROM address.
- `app/api/booking/route.ts`: the server. `couriersFor` gives each paid order the 1st choice courier of its pin code.
- `lib/pins.ts`: reads the pin code sheet. An admin updates the list on the Pin codes page.
- `lib/states.ts`: `MANUAL_STATES`, the states that are booked by hand.
- `lib/orders.ts`: `OFF_COURIERS` switches Blue Dart and Delhivery off for booking. COD, payment pending and partially paid orders use only Blue Dart, then Delhivery.
- `components/Warehouse.tsx`, `components/Scanner.tsx`: picking, packing and the camera. `lib/picking.ts`: `SAMPLE_RULES`, how many samples an order gets. `lib/picking-server.ts`: the server side.
- The Shopify app needs the `read_orders` and `read_products` scopes. Without `read_products`, picking uses the SKU saved in the order on the day it was placed.
- `lib/shopify.ts`: reading orders from Shopify.

Never commit real keys.
