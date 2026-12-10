import { describe, expect, it } from "vitest";
import { accountResults, isAccountKey, monthsWithData, totalResult } from "../lib/business/accounts";

describe("separate accounts", () => {
  const rows = [
    { id: 1, account: "conveniencia", month: "2026-11", salesCents: 8_000_000n, costCents: 5_000_000n },
    { id: 4, account: "conveniencia", month: "2026-11", salesCents: 8_362_146n, costCents: 5_341_803n },
    { id: 2, account: "lubrificantes", month: "2026-11", salesCents: 3_487_362n, costCents: 2_039_670n },
    { id: 3, account: "pitstop", month: "2026-10", salesCents: 1_000_000n, costCents: 900_000n },
  ];

  it("uses the latest entry of each account in the month", () => {
    const result = accountResults(rows, "2026-11");
    expect(result.map((account) => account.profitCents)).toEqual([3_020_343n, 1_447_692n, null]);
    expect(isAccountKey("pitstop")).toBe(true);
    expect(isAccountKey("posto")).toBe(false);
  });

  it("adds the accounts to the posto's operating profit, then subtracts loans", () => {
    const accounts = accountResults(rows, "2026-11");
    expect(totalResult({ postoProfitCents: 3_426_850n, financingCents: 2_000_000n, accounts })).toEqual({
      operatingProfitCents: 7_894_885n,
      resultCents: 5_894_885n,
    });
    expect(totalResult({ postoProfitCents: null, financingCents: 0n, accounts })).toEqual({ operatingProfitCents: null, resultCents: null });
  });
});

describe("Resumo geral month list", () => {
  it("lists months with data up to the current month, newest first", () => {
    expect(
      monthsWithData({
        current: "2026-12",
        fuelMonths: ["2026-11"],
        expenseMonths: ["2026-11"],
        accountMonths: ["2026-10", "2027-01"],
        fixedRanges: [{ startMonth: "2026-11", endMonth: "2026-11" }, { startMonth: "2026-12", endMonth: null }],
      }),
    ).toEqual(["2026-12", "2026-11", "2026-10"]);
    expect(monthsWithData({ current: "2026-12", fuelMonths: [], expenseMonths: [], accountMonths: [], fixedRanges: [] })).toEqual([]);
  });
});
