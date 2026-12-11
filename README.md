# Mobile Village — Server

Express + Prisma API for the Mobile Village mobile phone shop. Cash on Delivery only — no online payment/EMI.

## Changelog
### v1.10.0 — 11 December 2026
- Admin sales chart din/mash onujayi: reports page-e Daily (last 30 days) / Monthly (last 12 months) toggle + Revenue/Orders toggle, lightweight bar chart (notun library na). Revenue sudhu DELIVERED order theke (COD collection, honest), orders cancelled bad diye; bucket Asia/Dhaka, order placed date onujayi, faka din/mash 0 dekhabe. Server GET /api/orders/admin/reports ekhon daily[] + monthly[] series dey (legacy 14-day field oporibortito).
- Coupon code share banner: admin coupons page theke featured banner banate parbe (existing active coupon bachai, banner text, expiry, active toggle) — coupon na thakle/inactive/expired hole banner banano jabe na. Home page-er upore banner, customer tap kore code copy korte parbe (discount/min order/expiry shoho). Banner ba coupon expire/inactive/usage sesh hole public GET /api/coupons/banner auto-hide kore (data: null), dead code dekhabe na. CouponBanner table lazy-create, db push lage na. NOT deployed yet — GitHub push [skip deploy], deploy user bolle hobe.
### v1.9.0 — 11 December 2026
- Full order status history log: proti status bodol (PENDING/PREORDER/CONFIRMED/PACKED/SHIPPED/DELIVERED/CANCELLED) record hoy ke (admin/customer/system), kokhon, karon/note shoho. OrderStatusHistory table lazy-create (db push lage na), order create/guest/admin status/customer cancel sob jayga theke record. API: GET /api/orders/:orderId/history (customer nijer), GET /api/orders/admin/:orderId/history, my-orders + admin list-e statusHistory, guest tracking timeline-e asol tarikh + history. UI: admin order History expand, customer timeline-e date + full history, track-order-e date. NOT deployed yet — GitHub push [skip deploy], deploy user bolle hobe.
### v1.8.0 — 11 December 2026
- Guest order tracking by phone + order code (login chara): POST /api/orders/track (BD 11-digit validation, +88 normalize, phone+code both match, generic 404, rate limit 10/10min, masked address/phone), /track-order page with status timeline/items/total/estimate, navbar/footer Track link, checkout success-e code save korar nirdesh. NOT deployed yet — GitHub push [skip deploy], deploy user bolle hobe.
### v1.7.1 — 10 December 2026
- Customer order cancellation: user dashboard orders list + detail-e Cancel Order button (confirm dialog, optional reason, spinner/toast), sudhu PENDING/PREORDER status-e; CONFIRMED hole dokan-e call korte bola hoy. Server PATCH /api/orders/:orderId/cancel (token + ownership check), stock + coupon use exactly-once restore (admin cancel-eo coupon restore ekhon), cancel audit log (ke/kokhon/karon), customer cancel-o 3-cancel auto-blacklist-e gonona hoy
### v1.7.0 — 10 December 2026
- Strict Bangladeshi phone validation everywhere (guest/logged-in order, repair, trade-in, profile): exactly 11 digits 01[3-9]XXXXXXXX, optional +88/88 prefix normalised; wrong length, foreign code, 010/011/012 prefix, landline or letters rejected with a Banglish message showing the 017XXXXXXXX format
- Fake-number blacklist: BlacklistedPhone table (created lazily, no manual db push needed; model also in schema.prisma), admin page /dashboard/admin/blacklist to add/remove, order/repair/trade-in blocked with a friendly message, auto-blacklist after 3 cancelled orders from the same number (admin can remove)
### v1.6.0 — 9 December 2026
- AI shop assistant: POST /api/ai/chat (public, rate-limited 30/10min per IP + daily cap, 5-min cache) — Bangla/Banglish/English, products matched from the real database first (budget/brand/category parsing, available only), Groq primary with Gemini fallback on limit/error, rule-based fallback listing real products when both fail; AI prices post-checked against DB rows, never invented; returns answer + product cards
- Admin AI (admin-only): POST /api/ai/admin/description (product copy from name/specs) and /api/ai/admin/review-summary, both with rule-based fallback
- Env: GROQ_API_KEY / GEMINI_API_KEY server-only (see .env.example); optional GROQ_MODEL / GEMINI_MODEL
### v1.5.0 — 9 December 2026
- Oversell/coupon races closed: order transaction now claims stock with a conditional decrement (stock >= quantity, still available) and coupon use with a conditional increment (active, unexpired, usedCount < usageLimit); losing a race aborts the whole order with a friendly message — applies to logged-in and guest orders
- A supplied coupon that is invalid/inactive/expired/exhausted/below its minimum now returns a friendly 400 instead of silently charging full price; coupon create/update validate discountPct 1–90 (integer), minOrderAmt >= 0, usageLimit >= 1 or null, expiresAt a valid future date, and isActive is honoured on create
- Product create/update validation: price > 0 finite, stock integer >= 0, discountPrice null or 0 < discount < price (cross-checked on update), images a non-empty array of http(s) URLs, name/category/descriptions non-empty with length caps; flash-sale only lists genuine live discounts (0 < discountPrice < price, sale not ended, stock > 0 or preorder); expired sale falls back to regular price in cart (discountPrice null + effectivePrice) and order totals via a shared pricing helper
- Repair/trade-in (and order) validation: Bangladeshi mobile ^01[3-9] + 8 digits with +880/880 prefix normalised, repair preferredDate valid and not past (Asia/Dhaka today allowed), trade-in expectedPrice > 0 finite, length caps on name/phone/address/model/condition/description; reviews require integer rating 1–5 and comment <= 1000 chars
- Public POST rate limits (in-memory per-IP, friendly 429 + Retry-After): guest order/repair/trade-in 20 per 10 min each, coupon validate 60 per 10 min; JSON body limit 100kb with friendly 413
- Categories via DB groupBy + distinct representative image (no loading all products); admin orders/customers accept ?page=&limit= (default/cap 500, additive total/page/limit/totalPages); sales report buckets days in Asia/Dhaka and adds deliveredRevenue/deliveredRevenueByDay/deliveredOrderCount (totalRevenue unchanged)
### v1.4.0 — 9 December 2026
- Role separation: customerMiddleware — admin accounts get a friendly 403 on cart, wishlist, order create/my-orders, reviews, repair/trade-in create+my, coupon validate and guest order (when a token is presented); profile /me stays open to both roles
- Product delete is now soft-delete: a product with past orders is archived (isAvailable=false, purged from carts/wishlists, `archived: true` in response) instead of failing on the order foreign key; no-order products still hard-delete; restore via PATCH { isAvailable: true }; archived products hidden from public list/detail/reviews/categories/flash-sale, admin sees them with GET /api/products?includeArchived=true
- Friendly errors everywhere: raw Prisma/DB error text is logged server-side only, clients get a plain message (P2025→404, P2003→409, P2002→409); JSON 404/error handlers
- Order fulfilment fix: cancelling a mixed PREORDER order now restores stock for its non-preorder items; concurrent status change returns friendly 409
- Products list pagination (?page=&limit=, cap 100, default limit 100, additive total/page/limit/totalPages, `data` array unchanged); Cache-Control s-maxage=60 on unauthenticated public product/category/flash-sale GETs (never on admin/includeArchived responses); single-query session+role auth; removed dead unauthenticated src/routes/oder.routes.ts
### v1.3.0 — 9 December 2026
- Typography: Inter + Hind Siliguri (Bangla) via next/font, readable sizes/line-height
- Light mode enforced app-wide (color-scheme: light, no dark media query) so phone dark mode cannot break layout
- Home page product discovery: Featured, Trending, New Arrivals and category-wise sections with consistent product cards (price/discount/stock/Add to Cart), skeletons and honest empty state
- Dynamic categories from real product data (GET /api/categories) on home + navbar, linking to filtered shop
- Navbar: all links functional (Home, Shop, Categories dropdown, Quick Links, About, search, wishlist, cart); dead /categories, /quick-links, /account/settings removed
- Profile management in hamburger menu + /dashboard/user/profile: view/edit name, photo, phone, address, change password, orders/wishlist links (GET/PATCH /api/users/me, token auth)
- Guest checkout and COD unchanged; [skip deploy] rule kept (only last push deploys)

### v1.2.0 — 9 December 2026
- Session token mandatory: 401 when x-session-token missing/invalid (no user-id-only fallback); optionalAuth for guest repair/trade-in forms
- Order status transitions enforced (PREORDER→PENDING→CONFIRMED→PACKED→SHIPPED→DELIVERED, or CANCELLED); stock restored on cancel, idempotent
- Reviews only with a DELIVERED order containing the product (403 otherwise); verifiedPurchase flag in review responses
- Delivery charge in order total: Inside Dhaka ৳60 / Outside Dhaka ৳120 via deliveryArea
- GET /api/health; vercel.json [skip deploy] rule (only last push deploys)

Run: `npm install && npx prisma generate && npm run dev` (needs .env — see .env.example).
