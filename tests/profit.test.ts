import { describe, expect, it } from "vitest";
import {
  feeCents,
  fixedMonthTotal,
  fixedShare,
  profitInsights,
  profitSummary,
  rateOn,
  type ProfitFuelRow,
} from "../lib/business/profit";

const TZ = "America/Sao_Paulo";
const sale = (date: string, productId: number, liters: string, revenue: bigint, cost: bigint | null): ProfitFuelRow => ({
  measuredAt: new Date(`${date}T17:00:00Z`),
  productId,
  quantityLiters: liters,
  revenueCents: revenue,
  costCents: cost,
});

describe("profit building blocks", () => {
  it("spreads a monthly amount exactly over the days", () => {
    const shares = Array.from({ length: 30 }, (_, i) => fixedShare(1_000_000n, i + 1, 30));
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(1_000_000n);
    expect(shares[0]).toBe(33_333n);
  });

  it("rounds fees half up and uses the rate in force on the day", () => {
    expect(feeCents(10_000n, 199)).toBe(199n);
    expect(feeCents(150n, 100)).toBe(2n); // 1.5 → 2
    const rates = [
      { method: "credito" as const, basisPoints: 300, effectiveFrom: "2026-01-01" },
      { method: "credito" as const, basisPoints: 250, effectiveFrom: "2026-11-10" },
    ];
    expect(rateOn(rates, "credito", "2026-11-09")).toBe(300);
    expect(rateOn(rates, "credito", "2026-11-10")).toBe(250);
    expect(rateOn(rates, "pix", "2026-11-10")).toBe(0);
  });

  it("counts fixed costs only in their active months", () => {
    const costs = [
      { category: "aluguel", monthlyAmountCents: 900_000n, startMonth: "2026-01", endMonth: null },
      { category: "folha", monthlyAmountCents: 3_000_000n, startMonth: "2026-01", endMonth: "2026-10" },
    ];
    expect(fixedMonthTotal(costs, "2026-10")).toBe(3_900_000n);
    expect(fixedMonthTotal(costs, "2026-11")).toBe(900_000n);
    expect(fixedMonthTotal(costs, "2025-12")).toBe(0n);
  });
});

describe("daily profit", () => {
  const fuelRows = [
    // Today is 2026-11-11 → 10 closed days, each 1.000 L with R$ 6.000 revenue and R$ 5.300 cost.
    ...Array.from({ length: 10 }, (_, i) =>
      sale(`2026-11-${String(i + 1).padStart(2, "0")}`, 1, "1000.000", 600_000n, 530_000n),
    ),
    sale("2026-11-11", 1, "200.000", 120_000n, 106_000n),
    // History for the margin per liter of the last 12 months: R$ 0,80/L.
    sale("2026-10-15", 1, "1000.000", 600_000n, 520_000n),
  ];
  const summary = profitSummary({
    date: "2026-11-05",
    today: "2026-11-11",
    timeZone: TZ,
    productIds: [1],
    fuelRows,
    receipts: [
      { date: "2026-11-05", method: "credito", amountCents: 200_000n },
      { date: "2026-11-05", method: "pix", amountCents: 100_000n },
      { date: "2026-11-05", method: "dinheiro", amountCents: 300_000n },
    ],
    feeRates: [
      { method: "credito", basisPoints: 300, effectiveFrom: "2026-01-01" },
      { method: "pix", basisPoints: 50, effectiveFrom: "2026-01-01" },
    ],
    expenses: [{ date: "2026-11-05", category: "manutencao", amountCents: 15_000n }],
    fixedCosts: [{ category: "aluguel", monthlyAmountCents: 900_000n, startMonth: "2026-01", endMonth: null }],
  });

  it("breaks down the selected day", () => {
    expect(summary.day).toMatchObject({
      date: "2026-11-05",
      revenueCents: 600_000n,
      grossMarginCents: 70_000n,
      feesCents: 6_500n, // 3% of 2.000 + 0,5% of 1.000
      expensesCents: 15_000n,
      fixedCents: 30_000n, // 9.000 / 30
      profitCents: 70_000n - 6_500n - 15_000n - 30_000n,
    });
    expect(summary.feesByMethod).toEqual({ pix: 500n, debito: 0n, credito: 6_000n });
    expect(summary.products[0]).toMatchObject({
      liters: "1000.000",
      marginPerLiterCents: 70n,
      average12MarginPerLiterCents: 80n,
    });
  });

  it("projects the month with variable costs by rhythm and fixed costs in full", () => {
    const { month } = summary;
    expect(month.completedDays).toBe(10);
    expect(month.days).toHaveLength(11);
    // Closed days: gross 700.000, fees 6.500, expenses 15.000 → ×30/10, minus 900.000 fixed.
    expect(month.projectedProfitCents).toBe(((700_000n - 6_500n - 15_000n) * 30n) / 10n - 900_000n);
    expect(month.projectedLiters).toBe("30000.000");
    expect(month.averageLitersPerDay).toBe("1000.000");
    expect(month.expensesByCategory).toEqual({ manutencao: 15_000n, aluguel: 900_000n });
  });

  it("finds the break-even volume", () => {
    // Net margin per liter on closed days: (700.000 − 6.500) / 10.000 L = 69 cents (floored).
    // 900.000 / 30 days / 0,69 = 434,782 L/day.
    expect(summary.month.breakEvenLitersPerDay).toBe("434.782");
  });

  it("leaves profit unknown when a sale has no fuel cost", () => {
    const unknown = profitSummary({
      date: "2026-11-02",
      today: "2026-11-03",
      timeZone: TZ,
      productIds: [1],
      fuelRows: [sale("2026-11-02", 1, "10.000", 6_000n, null)],
      receipts: [],
      feeRates: [],
      expenses: [],
      fixedCosts: [],
    });
    expect(unknown.day.profitCents).toBeNull();
    expect(unknown.month.projectedProfitCents).toBeNull();
  });

  it("suggests improvements only from real numbers", () => {
    const insights = profitInsights({
      summary,
      productNames: { 1: "Gasolina comum" },
      coverage: [{ productId: 1, days: 2.4 }],
      hasFeeRates: true,
      hasFixedCosts: true,
      cashDifferencesLast7: 3,
    });
    const ids = insights.map((insight) => insight.id);
    expect(ids).toContain("estoque-1");
    expect(ids).toContain("caixa");
    expect(ids).toContain("margem-1"); // 0,70 vs 0,80 = −12,5%
    expect(ids).toContain("equilibrio");
    expect(ids).toContain("taxas");
    expect(insights[0].tone).toBe("alerta");
    const missing = profitInsights({
      summary,
      productNames: { 1: "Gasolina comum" },
      coverage: [],
      hasFeeRates: false,
      hasFixedCosts: false,
      cashDifferencesLast7: 0,
    });
    expect(missing.map((insight) => insight.id)).toEqual(expect.arrayContaining(["sem-fixos", "sem-taxas"]));
  });
});
