const assert = require('node:assert/strict');
const test = require('node:test');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function orderLines(price) {
  return [
    { id: 1, name: 'Rice', hsn: '1006', price, qty: 1 },
    { id: 2, name: 'Tea', hsn: '0902', price, qty: 1 }
  ];
}

function figures({ subtotal, discount, tax, cgst, sgst, total }) {
  return { subtotal, discount, tax, cgst, sgst, total };
}

test('checkout applies capped coupon before line GST and splits the odd tax cent', () => {
  const billed = pricing.computeTotals(orderLines(1000), 'SAVE10');
  assert.deepEqual(figures(billed), {
    subtotal: 2000, discount: 150, tax: 212.75,
    cgst: 106.38, sgst: 106.37, total: 2062.75
  });
  assert.deepEqual(billed.lines.map(({ discount, taxable, gstPercent, tax }) =>
    [discount, taxable, gstPercent, tax]), [
    [75, 925, 5, 46.25],
    [75, 925, 18, 166.5]
  ]);
});

test('invoice uses each line’s HSN GST rate and matches checkout', () => {
  const items = orderLines(100);
  const billed = pricing.computeTotals(items);
  const printed = invoice.computeInvoiceFigures({ items });

  assert.deepEqual(figures(billed), {
    subtotal: 200, discount: 0, tax: 23, cgst: 11.5, sgst: 11.5, total: 223
  });
  assert.deepEqual(figures(printed), figures(billed));
  assert.deepEqual(printed.rows.map(({ hsn, gstPercent, lineTax }) =>
    [hsn, gstPercent, lineTax]), [['1006', 5, 5], ['0902', 18, 18]]);
});

test('invoice applies the capped coupon before GST and reconciles with the ledger', () => {
  const items = orderLines(1000);
  const coupon = 'SAVE10';
  const { subtotal, discount, tax, total } = pricing.computeTotals(items, coupon);
  const order = { id: 1, items, coupon, subtotal, discount, tax, total };

  assert.deepEqual(figures(invoice.computeInvoiceFigures(order)), {
    subtotal: 2000, discount: 150, tax: 212.75, cgst: 106.38, sgst: 106.37, total: 2062.75
  });
  const html = invoice.render(order);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td>.*212\.75/);
  assert.match(html, /Invoice Total<\/td>.*2062\.75/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);

  const reconciliation = reports.getGstReconciliation({ orders: [order] });
  assert.equal(reconciliation.mismatchCount, 0);
  assert.equal(reconciliation.totalDelta, 0);
  const [row] = reconciliation.rows;
  assert.deepEqual([row.ledgerTax, row.invoiceTax, row.delta, row.matched],
    [212.75, 212.75, 0, true]);
});
