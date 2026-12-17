/**
 * The sale receipt, for an 80 mm till printer (and the PDF the apps open).
 * One receipt covers the whole sale: every item, the totals, every payment
 * taken so far and, while some is still owed, the balance. A gift receipt
 * is the same with the prices left off.
 *
 * Data: PaymentReceiptService.getSaleReceiptViewModel.
 */
export function saleReceiptTemplate() {
  return `
  <div class="rct">
    <div class="center">
      {{#if branding.logoUrl}}
        <img class="logo" src="{{branding.logoUrl}}" alt="" />
      {{/if}}
      <div class="title">{{supplier.name}}</div>
      {{#each supplier.addressLines}}<div class="muted">{{this}}</div>{{/each}}
      {{#if supplier.contact}}<div class="muted">{{supplier.contact}}</div>{{/if}}
      {{#if supplier.taxId}}<div class="muted">TIN {{supplier.taxId}}</div>{{/if}}
    </div>

    <div class="hr"></div>
    <div class="center strong caps">{{receipt.title}}</div>
    <div class="hr"></div>

    <div class="row"><span class="muted">Receipt</span><span class="strong">{{receipt.receiptNumber}}</span></div>
    {{#if receipt.orderNumber}}<div class="row"><span class="muted">Order</span><span>{{receipt.orderNumber}}</span></div>{{/if}}
    {{#unless gift}}{{#if receipt.invoiceNumber}}<div class="row"><span class="muted">Invoice</span><span>{{receipt.invoiceNumber}}</span></div>{{/if}}{{/unless}}
    <div class="row"><span class="muted">Date</span><span>{{receipt.date}}</span></div>
    {{#if receipt.place}}<div class="row"><span class="muted">{{receipt.placeLabel}}</span><span>{{receipt.place}}</span></div>{{/if}}
    {{#unless gift}}
      {{#if receipt.servedBy}}<div class="row"><span class="muted">Served by</span><span>{{receipt.servedBy}}</span></div>{{/if}}
      {{#if receipt.customer}}<div class="row"><span class="muted">Customer</span><span>{{receipt.customer}}</span></div>{{/if}}
    {{/unless}}

    {{#if items.length}}
      <div class="hr"></div>
      {{#each items}}
        <div class="item">
          {{#if ../gift}}
            <div class="row"><span>{{title}}</span><span>× {{quantity}}</span></div>
            {{#if variant}}<div class="muted">{{variant}}</div>{{/if}}
          {{else}}
            <div>{{title}}</div>
            {{#if variant}}<div class="muted">{{variant}}</div>{{/if}}
            <div class="row sub"><span class="muted">{{quantity}} × {{unitPrice}}</span><span>{{lineTotal}}</span></div>
          {{/if}}
        </div>
      {{/each}}
    {{/if}}

    {{#unless gift}}
      <div class="hr"></div>
      <div class="row"><span class="muted">Items</span><span>{{totals.itemCount}}</span></div>
      <div class="row"><span class="muted">Subtotal</span><span>{{totals.subtotal}}</span></div>
      {{#if totals.discount}}<div class="row"><span class="muted">Discounts</span><span>-{{totals.discount}}</span></div>{{/if}}
      {{#if totals.shipping}}<div class="row"><span class="muted">Delivery</span><span>{{totals.shipping}}</span></div>{{/if}}
      {{#each totals.taxesAdded}}<div class="row"><span class="muted">{{label}}</span><span>{{amount}}</span></div>{{/each}}
      <div class="row total"><span>TOTAL</span><span>{{totals.total}}</span></div>
      {{#each totals.taxesIncluded}}<div class="row"><span class="muted">{{label}}</span><span>{{amount}}</span></div>{{/each}}

      {{#if payments.length}}
        <div class="hr"></div>
        {{#each payments}}
          <div class="row"><span>{{#if day}}{{day}} · {{/if}}{{label}}</span><span>{{amount}}</span></div>
          {{#if reference}}<div class="muted sub">Ref {{reference}}</div>{{/if}}
          {{#if cashTendered}}
            <div class="row sub"><span class="muted">Cash tendered</span><span>{{cashTendered}}</span></div>
            <div class="row sub"><span class="muted">Change</span><span>{{change}}</span></div>
          {{/if}}
        {{/each}}
        <div class="row strong"><span>{{#if balance}}Paid so far{{else}}Paid{{/if}}</span><span>{{paidSoFar}}</span></div>
      {{/if}}

      {{#if balance}}
        <div class="row total"><span>BALANCE DUE</span><span>{{balance}}</span></div>
      {{/if}}
    {{/unless}}

    <div class="hr"></div>
    {{#if gift}}
      <div class="center muted small">A gift for you. Prices are left off.</div>
    {{/if}}
    {{#if footerNote}}<div class="center muted small note">{{footerNote}}</div>{{/if}}
    <div class="center strong thanks">Thank you for shopping with us</div>
    <div class="center muted tiny">Powered by SalesCenta</div>
  </div>
  `;
}

export function saleReceiptCss() {
  return `
  @page { size: 80mm auto; margin: 4mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Courier New', ui-monospace, monospace; font-size: 11.5px; line-height: 1.45; color: #000; margin: 0; padding: 0; }
  .rct { width: 72mm; }
  .center { text-align: center; }
  .logo { max-width: 36mm; max-height: 16mm; margin: 0 auto 4px auto; display: block; }
  .title { font-weight: 700; font-size: 15px; letter-spacing: 0.04em; }
  .muted { color: #333; }
  .strong { font-weight: 700; }
  .caps { letter-spacing: 0.08em; }
  .hr { border-top: 1px dashed #000; margin: 7px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; }
  .row > span:last-child { text-align: right; white-space: nowrap; }
  .row > span:first-child { min-width: 0; overflow-wrap: anywhere; }
  .item { margin: 0 0 5px 0; }
  .sub { padding-left: 2ch; }
  .total { font-weight: 700; font-size: 13.5px; margin: 3px 0; }
  .small { font-size: 10.5px; }
  .tiny { font-size: 9.5px; margin-top: 6px; }
  .note { margin-bottom: 4px; }
  .note p { margin: 0 0 3px 0; }
  .note ul, .note ol { text-align: left; margin: 2px 0; }
  .thanks { margin-top: 6px; }
  `;
}
