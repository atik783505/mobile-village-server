# Mobile Village — Server

Express + Prisma API for the Mobile Village mobile phone shop. Cash on Delivery only — no online payment/EMI.

## Changelog
### v1.2.0 — 9 December 2026
- Session token mandatory: 401 when x-session-token missing/invalid (no user-id-only fallback); optionalAuth for guest repair/trade-in forms
- Order status transitions enforced (PREORDER→PENDING→CONFIRMED→PACKED→SHIPPED→DELIVERED, or CANCELLED); stock restored on cancel, idempotent
- Reviews only with a DELIVERED order containing the product (403 otherwise); verifiedPurchase flag in review responses
- Delivery charge in order total: Inside Dhaka ৳60 / Outside Dhaka ৳120 via deliveryArea
- GET /api/health; vercel.json [skip deploy] rule (only last push deploys)

Run: `npm install && npx prisma generate && npm run dev` (needs .env — see .env.example).
