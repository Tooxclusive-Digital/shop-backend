/**
 * An invoice that went out (it has its number) and has been paid something.
 * Such an invoice is never a draft: a draft that looks like this was reset
 * by an order edit and should go back out.
 */
export function hasMoneyOnIt(invoice: {
  status: string;
  number?: string | null;
  paidMinor?: number | null;
}): boolean {
  return (
    invoice.status !== 'void' &&
    !!invoice.number &&
    Number(invoice.paidMinor ?? 0) > 0
  );
}
