# Mobile Village — Server

Express + Prisma API for the Mobile Village mobile phone shop. Cash on Delivery only — no online payment/EMI.

## Changelog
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
