# Help & Support (new)

Customer, Seller and Rider panels now have a **Help & Support** page. Every request becomes a ticket
and appears in **Admin → Support Requests** (with a bell notification + sidebar badge).
Admin can reply, change status (Open / In Progress / Resolved / Closed) and priority; the user gets the
reply in their Help & Support page and in their Notifications.

New/changed files
- backend: `routes/support.py` (new), `models.py` (SupportTicket, SupportMessage), `app.py` (registers routes)
- frontend: `panel-support.js`, `panel-support.css` (shared widget), plus small edits in
  customer/home.*, seller/seller-dashboard.*, rider/dashboard.*, admin/script.js + style.css
- tests: `tests/test_support.py`
Tables are created automatically on start (`db.create_all()`), no manual migration needed.
Run the app from the `backend/` folder: `python app.py`.

---
# Accounts, email and location (added)
- **Forgot password** (all four panels): `/forgot-password?role=customer|seller|rider|admin` emails a 6-digit code
  (valid 10 min, 5 tries, single use). Configure mail in `.env` (see `.env.example`). Admin reset signs out old sessions.
- **Email rules**: an Admin's email can't be used to register as customer/seller/rider; sign-up forms check this live
  (`GET /api/auth/email-check`) and the server enforces it.
- **Guest browsing**: `/customer/` is public (`/api/public/restaurants|offers|restaurants/<id>/menu`). Sign-in is requested only at checkout; the cart is kept.
- **Location**: `foodie-location.js` (browser permission -> `/api/geo/reverse`, OpenStreetMap). Chip in the customer, seller, rider and admin top bars; "Use my location" on customer/seller/rider sign-up and the checkout address.
- Tests: `python -m pytest tests -q`
