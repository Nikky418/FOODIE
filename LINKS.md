# Foodie – the two links

| Purpose | URL | Notes |
|---|---|---|
| **Main website** | `https://<your-domain>/` | Landing page with 3 panel buttons: Order food (customer), Partner with Foodie (seller), Ride with us (rider). Admin is NOT linked here. |
| **Admin panel** | `https://<your-domain>/admin/` | Separate private link. Admin emails can't be reused for customer/seller/rider signup. |

Panel entry points (each has its own unique login page):
- Customer: `/customer/` (login `/customer/login.html`)
- Seller: `/seller/seller-account.html`
- Rider: `/rider/login.html`

Rider bonus: every 5 deliveries -> 5th: Rs 50, 10th: Rs 80, 15th: Rs 110, then the cycle restarts (20th: Rs 50 ...).
Forgot password on every panel emails a 6-digit code (configure MAIL_* env vars, see SUPPORT_FEATURE.md / config.py).
Location detection needs HTTPS (Vercel/Render are fine).
