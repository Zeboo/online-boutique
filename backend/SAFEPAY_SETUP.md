# Safepay setup

The storefront uses Safepay Hosted Checkout. Safepay credentials stay on the API server.

1. Create a Safepay sandbox merchant and add these values to `backend/.env`:

   ```dotenv
   SAFEPAY_ENV=sandbox
   SAFEPAY_API_KEY=sec_...
   SAFEPAY_SECRET_KEY=...
   SAFEPAY_WEBHOOK_SECRET=...
   ```

2. Apply the database migration and regenerate Prisma:

   ```powershell
   npm run db:deploy --workspace @umber-collection/api
   npm run db:generate
   ```

3. Expose the API over HTTPS and register `https://<api-host>/api/v1/payments/safepay/webhook` in the Safepay dashboard. Subscribe to `payment.succeeded` and use the endpoint's shared webhook secret as `SAFEPAY_WEBHOOK_SECRET`.

4. Restart the API. At checkout choose **Safepay**. The API creates an order and payment tracker, then redirects to Safepay. The order is marked paid only after a valid HMAC signed webhook confirms the tracker, amount, currency, and order metadata.

Use the sandbox test cards in Safepay's dashboard/docs before switching `SAFEPAY_ENV` to `production`. Production credentials and a Safepay approved production merchant are required to accept real payments. The API's `STOREFRONT_ORIGIN` must be the exact browser origin so Safepay can return shoppers to the right site.
