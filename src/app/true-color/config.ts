// True Color's numbers, in one place. Edit and push to change the page.

export const TRUE_COLOR = {
  /** Founding-client spots still open. Lower it as they fill; at 0 the founding offer leaves the page. */
  foundingSpotsLeft: 3,
  foundingSpotsTotal: 3,
  foundingPrice: '$3,250',
  // Split like the full price: half, then a quarter and a quarter.
  foundingPayments: [
    { amount: '$1,625', when: 'To start' },
    { amount: '$812.50', when: 'At website launch' },
    { amount: '$812.50', when: '30 days after that' },
  ],

  price: '$3,550',
  payments: [
    { amount: '$1,775', when: 'To start' },
    { amount: '$887.50', when: 'At website launch' },
    { amount: '$887.50', when: '30 days after that' },
  ],
  paidInFull: '5% off when you pay in full.',
};
