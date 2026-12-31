// Amounts are stored as FLOAT, so sums and shares can carry stray decimals.
// Round to cents before returning them.
export const roundMoney = (value: unknown): number => {
  const amount = Number(value) || 0;
  const cents = Math.round(Math.abs(amount) * 100 * (1 + Number.EPSILON));
  return cents === 0 ? 0 : (Math.sign(amount) * cents) / 100;
};
