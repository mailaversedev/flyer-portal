# KPay Online integration

The Express backend implements KPay's fully managed checkout flow:

1. An authenticated company user creates a payment order.
2. The backend signs and sends the order to KPay.
3. The client redirects to the returned KPay checkout URL.
4. KPay sends a signed payment result to the public webhook.
5. The backend verifies the exact request body, checks the order and amount, then credits the company's HKD wallet exactly once.

## Deployment configuration

Set the variables shown in [.env.example](../.env.example) in the web server's environment. Do not commit either PEM key or KPay test card data.

- `KPAY_MERCHANT_CODE`, `KPAY_PRIVATE_KEY`, and `KPAY_PLATFORM_PUBLIC_KEY` come from KPay's Online Integration email. Set only the base64-encoded DER body of the keys—exclude PEM `-----BEGIN/END-----` lines. `KPAY_PRIVATE_KEY` must be PKCS#8 DER; `KPAY_PLATFORM_PUBLIC_KEY` must be SPKI DER. PEM-wrapped values are not accepted.
- `KPAY_APP_ID` is required only for KPay service-provider mode. Leave it blank for merchant mode.
- UAT defaults to `https://payment.uat.kpay-group.com`; set `KPAY_API_BASE_URL=https://payment.kpay-group.com` only for the KPay production environment.
- The app's public HTTPS origin is required. Set `KPAY_PUBLIC_BASE_URL=https://<your-app-domain>`, or enable Heroku runtime dyno metadata to provide `HEROKU_APP_DEFAULT_DOMAIN_NAME`. The webhook is `/api/payment/kpay/notify` on that host. Checkout returns to the supplied portal path (by default `/wallet`).
- Give KPay the web server's outbound IP for their UAT/production allow list.
- For WeChat H5 testing, KPay may require the return URL domain to match the order URL domain; use the domain KPay directs for that test case.

The production process must preserve the default system clock accuracy because KPay rejects stale signed requests. The webhook accepts signed requests only within five minutes of their timestamp.

## API

All authenticated endpoints require the application's Bearer token and a token containing a `companyId`.

### Create a checkout order

`POST /api/payment/kpay/orders`

Request body:

```json
{
  "amount": 100.0,
  "idempotencyKey": "a-unique-key-per-payment-attempt",
  "description": "Optional receipt description",
  "language": "zh-HK"
}
```

`amount` is HKD and must have no more than two decimal places. Re-use the same `idempotencyKey` with the same amount, purpose and return path after a client retry; while the order is pending the endpoint returns the same KPay order with a freshly signed checkout URL. A different payload with the same key is rejected.

Successful response:

```json
{
  "success": true,
  "data": {
    "paymentId": "<opaque-payment-id>",
    "status": "PENDING",
    "managedOrderNo": "<kpay-managed-order-number>",
    "checkoutUrl": "https://payment.uat.kpay-group.com/v1/web/managed/order?..."
  }
}
```

Redirect the browser to `checkoutUrl`. The URL contains a short-lived KPay signature and must not be modified.

If creation is still in progress or its outcome is uncertain, the server responds with HTTP `202` and the existing payment ID, without a checkout URL. Do not submit a new payment merely because this response or the client request timed out. A company can have only one unresolved order per payment purpose, including across tabs and devices. A different attempt receives HTTP `409`, code `KPAY_UNRESOLVED`, and the earlier payment reference.

**Flyer and wallet top-ups:** Wallet is the only customer-facing KPay screen. The flyer **Top up** button warns about losing unsaved edits and opens Wallet; no payment-linked flyer drafts are saved or restored. If a flyer cannot be posted for lack of credit, the user can submit a bank transfer or FPS receipt in the manual credit request form. New customer KPay orders return to Wallet; legacy flyer payment links are forwarded to Wallet. A browser return alone is not confirmation.

After a manual credit request is approved, the user can return to **Target Budget** and select **Refresh balance** to see the latest HKD credit without leaving or resetting the flyer. Refreshing does not submit the flyer.

### List and resume Wallet payments

`GET /api/payment/kpay/orders?cursor=<nextCursor>` lists the authenticated company's customer KPay orders, newest first, including prior flyer payments. Pass the returned `nextCursor` to load older orders. UAT orders and manual credit requests are not part of this list.

`POST /api/payment/kpay/orders/:paymentId/resume` verifies the existing order with KPay before offering a fresh checkout URL for the **same order and amount**. It does not create another order. Check status on Wallet if an order cannot be resumed. To pay a different amount, wait for the original order to be verified paid, expired, or closed. Closing checkout does not cancel the order.

### Read locally processed payment status

`GET /api/payment/kpay/orders/:paymentId`

The response status includes `CREATING`, `PENDING`, `CREATION_UNKNOWN`, `RECONCILIATION_REQUIRED`, `EXPIRED`, `CANCELLED`, or `PAID`. Older records may also have `FAILED` or `CREATION_FAILED`; these are treated as unresolved because they do not prove the KPay order is final. `PAID` means a signed KPay webhook or authenticated KPay order query confirmed payment and the wallet credit transaction was committed.

`POST /api/payment/kpay/orders/:paymentId/reconcile` queries KPay by merchant order number, validates the merchant, order, amount and currency, and processes a paid result transactionally. A confirmed expired or closed managed order releases its matching lock only if any returned payment orders have a documented unsuccessful, revoked or closed result. Wallet checks on return from checkout and when the user chooses **Check status**. Query errors and inconsistent results remain unresolved and never release the lock.

Both **Check status** and **Resume same payment** return `409` if KPay reports that it cannot find the order (`KPAY_ORDER_NOT_FOUND`) or if a payment attempt cannot be verified (`KPAY_ATTEMPT_UNVERIFIED`). Neither response changes the stored payment status or releases its lock. Check again later; if the issue persists, use the payment reference to investigate with support and confirm the merchant and environment with KPay. The server logs the managed order state and attempt states for unverified attempts.

Paid, expired and closed orders have no row actions. If Wallet cannot refresh its balance after confirming payment, use the separate **Refresh wallet balance** action; it does not contact KPay.

### KPay webhook

`POST /api/payment/kpay/notify`

This endpoint is public by design, but it verifies KPay's `K-Signature`, merchant code, app ID, timestamp, managed order number, currency, and amount before accepting a payment. Do not place authentication middleware, a redirect, or a body-rewriting proxy in front of it. It returns an empty HTTP `200` only after processing a valid callback.

The webhook and reconciliation are idempotent: duplicate notifications or queries do not create more than one wallet credit. Non-success callbacks are marked `RECONCILIATION_REQUIRED` until the managed-order result is checked. KPay's managed-order documentation describes pending (1), paid (2), expired (3), refunded (4), and closed (5); one managed order can contain multiple payment orders. Lock release for expired or closed results relies on the merchant's confirmation that KPay cannot subsequently complete an in-flight payment after either state, even when the optional payment-order list is absent. Verify this guarantee with KPay before deployment.

Unrecognized states, refunded orders, missing or mismatched amounts, provider errors, and inconsistent payment-order lists remain unresolved and may block another checkout of the same purpose; contact KPay and engineering to investigate. Never remove a lock or create another order solely because a client timed out or closed the modal.

## UAT checklist

Super admins can create an isolated HK$5 test checkout from the platform admin
page. The server permits this only when the configured KPay API origin is
`https://payment.uat.kpay-group.com`; it records verified callbacks without
crediting any company wallet. After returning, refresh the displayed status and
record the merchant order number and callback result in the test workbook.
Use only KPay-provided test cards. The configured public HTTPS URL must point
to the deployment receiving the webhook; deploying only the frontend is not
sufficient. A pending status does not establish that a callback was received.

The integration does not currently implement a KPay refund API or refund
callbacks, so the two refund cases cannot be completed through this button.
Do not mark them as passed without implementing and verifying that flow.

1. Configure UAT credentials and public URLs, deploy, and provide the outbound IP to KPay for allow listing.
2. Create an order with the API and open the returned checkout URL in the KPay sandbox flow.
3. Complete a KPay-provided test case.
4. Confirm the webhook reaches the service and that `GET /api/payment/kpay/orders/:paymentId` returns `PAID`.
5. Confirm the company wallet's HKD credit increased by exactly the paid amount and its transaction metadata has `source: "kpay_online"`.