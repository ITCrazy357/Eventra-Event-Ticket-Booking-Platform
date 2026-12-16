const {
  readVnpayAmount,
  readVnpayOutcome,
} = require('../dist/modules/payments/vnpay/vnpay-notification');

function fields(overrides = {}) {
  return new Map(Object.entries({
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: '12345',
    vnp_PayDate: '20261217120000',
    ...overrides,
  }));
}

test.each(['-1', '1.5', '1e3', '1000000000000', ''])('rejects malformed payment amount %p', (amount) => {
  expect(readVnpayAmount(fields({ vnp_Amount: amount }))).toBeUndefined();
});

test('preserves the largest supported callback amount as bigint', () => {
  expect(readVnpayAmount(fields({ vnp_Amount: '999999999999' }))).toBe(999999999999n);
});

test('maps a successful receipt to the correct UTC time', () => {
  expect(readVnpayOutcome(fields())).toEqual({
    kind: 'success',
    receipt: {
      responseCode: '00',
      transactionStatus: '00',
      providerPaymentId: '12345',
      paidAt: new Date('2026-12-17T05:00:00Z'),
    },
  });
});

test.each([{ vnp_PayDate: '20260229120000' }, { vnp_TransactionNo: '0' }])(
  'rejects an incomplete success receipt %p',
  (override) => expect(readVnpayOutcome(fields(override))).toBeUndefined(),
);

test.each([
  ['24', '02', 'failure'],
  ['07', '00', 'review'],
  ['24', '01', undefined],
])('distinguishes callback codes %s/%s', (response, status, outcome) => {
  expect(readVnpayOutcome(fields({ vnp_ResponseCode: response, vnp_TransactionStatus: status }))?.kind).toBe(outcome);
});
