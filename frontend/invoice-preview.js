async function openInvoicePreview(loadInvoice) {
  const preview = window.open("", "_blank", "popup,width=760,height=850");
  if (!preview) {
    throw new Error("Allow pop-ups for FOODIE to open the invoice.");
  }

  const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[character]));
  const money = (value) => "₹" + Number(value).toLocaleString("en-IN");

  preview.opener = null;
  preview.document.title = "Foodie invoice";
  preview.document.body.textContent = "Loading invoice…";

  try {
    const invoice = await loadInvoice();
    if (preview.closed) return;

    const packing = invoice.seller_print;
    const formatDate = (value) => new Date(value).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short"
    });
    const valueOrDash = (value) => escapeText(value || "—");

    preview.document.open();
    preview.document.write(`<!doctype html>
      <html lang="en">
      <head>
        <meta charset="utf-8">
        <title>${escapeText(invoice.number)}</title>
        <style>
          body { font: 15px/1.5 system-ui, sans-serif; margin: 2rem auto;
                 max-width: 42rem; padding: 0 1rem; color: #171717; }
          h1, h2, h3 { margin: 0; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .brand-id { display: flex; align-items: center; gap: .75rem; }
          .brand-id .logo { width: 3.25rem; height: 3.25rem; flex: none; }
          .brand-id p { color: #6b5a4e; }
          .brand { display: flex; justify-content: space-between; align-items: center;
                   gap: 1rem; border-bottom: 2px solid #e76a13; padding: .75rem 0; }
          .brand h1 { color: #b74500; font-size: 2rem; }
          .invoice-number { border: 1px solid #e76a13; border-radius: .5rem;
                            padding: .4rem .8rem; text-align: right; }
          .summary { display: flex; flex-wrap: wrap; justify-content: space-between;
                     gap: 1rem; padding: .75rem 0; border-bottom: 1px solid #ddd; }
          .details { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;
                     padding: .75rem 0; border-bottom: 1px solid #ddd; }
          .restaurant { padding-top: .75rem; }
          .delivery-address { white-space: pre-line; }
          .totals { margin: .65rem 0 0 auto; max-width: 18rem; }
          .totals div { display: flex; justify-content: space-between; gap: 1rem; }
          .totals dd { margin: 0; text-align: right; }
          .grand-total { font-weight: bold; border-top: 1px solid #ccc;
                         margin-top: .3rem; padding-top: .3rem; }
          footer { border-top: 1px solid #ddd; margin-top: 1rem; padding-top: .5rem; }
          p { margin: .25rem 0; overflow-wrap: anywhere; }
          table { border-collapse: collapse; margin-top: 1.5rem; width: 100%; }
          th, td { border-bottom: 1px solid #ccc; padding: .5rem; text-align: right; }
          th:first-child, td:first-child { text-align: left; }
          tfoot { font-weight: bold; }
          button { margin-top: 1rem; padding: .5rem 1rem; cursor: pointer; }
          @media print {
            body { margin: 0; padding: 0; max-width: none; }
            button { display: none; }
            tr { break-inside: avoid; }
          }
        </style>
      </head>
      <body>
        ${packing ? `
          <header class="brand">
            <div class="brand-id"><svg class="logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" role="img" aria-label="Foodie"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF8A3D"/><stop offset="1" stop-color="#F26A0F"/></linearGradient></defs><rect width="48" height="48" rx="14" fill="url(#lg)"/><g fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"><path d="M17.5 17c-2.2-2.4 2.2-4.2 0-7.4"/><path d="M24 17c-2.2-2.4 2.2-4.2 0-7.4"/><path d="M30.5 17c-2.2-2.4 2.2-4.2 0-7.4"/></g><rect x="9" y="22" width="30" height="3.4" rx="1.7" fill="#fff"/><path d="M11.5 27.2h25c0 7.4-5.6 12.3-12.5 12.3S11.5 34.6 11.5 27.2z" fill="#fff"/></svg><div><h1>FOODIE</h1><p>Good Food. Good Mood.</p></div></div>
            <div class="invoice-number"><strong>Invoice</strong><br>${escapeText(invoice.number)}</div>
          </header>
          <div class="summary">
            <div><strong>Order ${escapeText(invoice.order_code)}</strong><p>${escapeText(packing.status)}</p></div>
            <div><strong>Ordered on</strong><p>${escapeText(formatDate(packing.ordered_at))} IST</p>
              <p>Issued ${escapeText(formatDate(invoice.issued_at))} IST</p></div>
          </div>
          <div class="details">
            <section><h3>Customer details</h3><p>${valueOrDash(invoice.customer)}</p>
              <p>${valueOrDash(packing.customer_phone)}</p><p>${valueOrDash(packing.customer_city)}</p></section>
            <section><h3>Delivery address</h3><p class="delivery-address">${valueOrDash(packing.delivery_address)}</p></section>
          </div>
          <section class="restaurant"><h3>Restaurant</h3><p><strong>${escapeText(invoice.restaurant)}</strong></p>
            ${invoice.restaurant_address ? `<p>${escapeText(invoice.restaurant_address)}</p>` : ""}
            <p>${packing.rating_count ? `${Number(packing.rating).toFixed(1)} ★ (${Number(packing.rating_count)} ratings)` : "No ratings yet"}</p>
          </section>
        ` : `
        <div class="brand-id"><svg class="logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" role="img" aria-label="Foodie"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF8A3D"/><stop offset="1" stop-color="#F26A0F"/></linearGradient></defs><rect width="48" height="48" rx="14" fill="url(#lg)"/><g fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"><path d="M17.5 17c-2.2-2.4 2.2-4.2 0-7.4"/><path d="M24 17c-2.2-2.4 2.2-4.2 0-7.4"/><path d="M30.5 17c-2.2-2.4 2.2-4.2 0-7.4"/></g><rect x="9" y="22" width="30" height="3.4" rx="1.7" fill="#fff"/><path d="M11.5 27.2h25c0 7.4-5.6 12.3-12.5 12.3S11.5 34.6 11.5 27.2z" fill="#fff"/></svg><h1>FOODIE</h1></div>
        <h2>Invoice ${escapeText(invoice.number)}</h2>
        <p><strong>${escapeText(invoice.restaurant)}</strong></p>
        ${invoice.restaurant_address ? `<p>${escapeText(invoice.restaurant_address)}</p>` : ""}
        <p>Order ${escapeText(invoice.order_code)} · Issued ${escapeText(new Date(invoice.issued_at).toLocaleString("en-IN"))}</p>
        <p>Customer ${escapeText(invoice.customer)}</p>
        `}
        <table>
          <thead><tr><th>Item</th><th>Qty</th><th>${packing && invoice.discount > 0 ? "Discounted unit price" : "Unit price"}</th><th>Amount</th></tr></thead>
          <tbody>
            ${invoice.items.map((item) => `
              <tr>
                <td>${escapeText(item.name)}</td><td>${Number(item.qty)}</td>
                <td>${money(item.price)}</td><td>${money(item.price * item.qty)}</td>
              </tr>
            `).join("")}
          </tbody>
          ${packing ? "" : `<tfoot><tr><th colspan="3">Total</th><td>${money(invoice.total)}</td></tr></tfoot>`}
        </table>
        ${packing ? `
          <dl class="totals">
            <div><dt>${invoice.item_total == null ? "Recorded item total" : "Item total"}</dt>
              <dd>${money(invoice.item_total ?? invoice.total)}</dd></div>
            <div><dt>Delivery fee</dt><dd>${money(packing.delivery_fee)}</dd></div>
            <div><dt>Platform fee</dt><dd>${money(packing.platform_fee)}</dd></div>
            <div><dt>Discount</dt><dd>${invoice.discount == null ? "—" : invoice.discount > 0 ? "−" + money(invoice.discount) : money(0)}</dd></div>
            <div class="grand-total"><dt>Order total</dt><dd>${money(invoice.total)}</dd></div>
          </dl>
          <footer>Thank you for choosing FOODIE!</footer>
        ` : ""}
        <button type="button" id="print-invoice">Print Invoice</button>
      </body>
      </html>`);
    preview.document.close();
    preview.document.getElementById("print-invoice").onclick = () => preview.print();
    preview.focus();
  } catch (error) {
    preview.close();
    throw error;
  }
}
