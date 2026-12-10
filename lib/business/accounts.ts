/**
 * Separate accounts of the same station. The posto's own result stays fuel-only; each other
 * account brings its sales and the cost of the products it sold, from its own monthly report.
 *
 *   lucro operacional total = lucro operacional do posto + Σ (vendas − custo do produto)
 *   resultado total         = lucro operacional total − empréstimos e financiamentos
 */
export const ACCOUNTS = [
  { key: "conveniencia", label: "Conveniência" },
  { key: "lubrificantes", label: "Lubrificantes" },
  { key: "pitstop", label: "Pit Stop" },
] as const;

export type AccountKey = (typeof ACCOUNTS)[number]["key"];

export function isAccountKey(key: string): key is AccountKey {
  return ACCOUNTS.some((account) => account.key === key);
}

export function accountLabel(key: string) {
  return ACCOUNTS.find((account) => account.key === key)?.label ?? key;
}

export type AccountMonthRow = { id: number; account: string; month: string; salesCents: bigint; costCents: bigint };

export type AccountResult = {
  account: AccountKey;
  label: string;
  /** Null while the month of that account has not been entered. */
  salesCents: bigint | null;
  costCents: bigint | null;
  profitCents: bigint | null;
};

/** Latest entry of each account in `month` (a correction is a newer row). */
export function accountResults(rows: readonly AccountMonthRow[], month: string): AccountResult[] {
  return ACCOUNTS.map(({ key, label }) => {
    const latest = rows
      .filter((row) => row.account === key && row.month === month)
      .reduce<AccountMonthRow | null>((best, row) => (!best || row.id > best.id ? row : best), null);
    return {
      account: key,
      label,
      salesCents: latest?.salesCents ?? null,
      costCents: latest?.costCents ?? null,
      profitCents: latest ? latest.salesCents - latest.costCents : null,
    };
  });
}

/** Operating profit and result of all accounts together; null when the posto's profit is unknown. */
export function totalResult(input: { postoProfitCents: bigint | null; financingCents: bigint; accounts: readonly AccountResult[] }) {
  if (input.postoProfitCents === null) return { operatingProfitCents: null, resultCents: null };
  const others = input.accounts.reduce((sum, account) => sum + (account.profitCents ?? 0n), 0n);
  const operatingProfitCents = input.postoProfitCents + others;
  return { operatingProfitCents, resultCents: operatingProfitCents - input.financingCents };
}
/**
 * Months of the Resumo geral month list: every month with fuel sales, dated expenses, a separate
 * account entry or an active fixed line, up to the current month, newest first.
 */
export function monthsWithData(input: {
  current: string;
  fuelMonths: readonly string[];
  expenseMonths: readonly string[];
  accountMonths: readonly string[];
  fixedRanges: readonly { startMonth: string; endMonth: string | null }[];
  limit?: number;
}): string[] {
  const months = new Set<string>();
  const add = (month: string) => {
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month <= input.current) months.add(month);
  };
  [...input.fuelMonths, ...input.expenseMonths, ...input.accountMonths].forEach(add);
  for (const range of input.fixedRanges) {
    const last = range.endMonth === null || range.endMonth > input.current ? input.current : range.endMonth;
    let month = range.startMonth;
    for (let guard = 0; month <= last && guard < 240; guard += 1) {
      add(month);
      const [year, value] = month.split("-").map(Number);
      month = new Date(Date.UTC(year, value, 1)).toISOString().slice(0, 7);
    }
  }
  return [...months].sort().reverse().slice(0, input.limit ?? 36);
}
