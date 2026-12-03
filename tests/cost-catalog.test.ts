import { describe, expect, it } from "vitest";
import { COST_CATEGORY_KEYS, COST_GROUPS, costKind, costLabel, isCostCategory } from "../lib/business/cost-catalog";
import { profitInsights, profitSummary } from "../lib/business/profit";
import { DEFAULT_DEMO_PROFILE, loadDemoProfile } from "../server/demo-profile";

describe("DRE chart of accounts", () => {
  it("has unique keys and no fuel purchase line", () => {
    expect(new Set(COST_CATEGORY_KEYS).size).toBe(COST_CATEGORY_KEYS.length);
    expect(COST_CATEGORY_KEYS.some((key) => key.includes("combustivel") || key === "fornecedores.ipiranga")).toBe(false);
    expect(COST_GROUPS.map((group) => group.id)).toEqual([
      "receitas", "pessoal", "fornecedores", "impostos", "diversos", "banco", "ipiranga", "financiamentos",
    ]);
  });
  it("classifies lines like the DRE", () => {
    expect(costKind("receita.lubrificantes")).toBe("receita");
    expect(costKind("financ.bb")).toBe("financiamento");
    expect(costKind("financ.juros")).toBe("financiamento");
    expect(costKind("banco.juros_bb")).toBe("despesa");
    expect(costLabel("diversos.energia")).toBe("Energia (CPFL)");
    expect(isCostCategory("folha")).toBe(false);
  });
});

describe("result after loans", () => {
  const sale = (date: string) => ({
    measuredAt: new Date(`${date}T17:00:00Z`),
    productId: 1,
    quantityLiters: "1000.000",
    revenueCents: 600_000n,
    costCents: 520_000n,
  });
  const summary = profitSummary({
    date: "2026-11-05",
    today: "2026-11-11",
    timeZone: "America/Sao_Paulo",
    productIds: [1],
    fuelRows: Array.from({ length: 10 }, (_, i) => sale(`2026-11-${String(i + 1).padStart(2, "0")}`)),
    receipts: [],
    feeRates: [],
    expenses: [
      { date: "2026-11-05", category: "receita.lubrificantes", amountCents: 9_000n },
      { date: "2026-11-05", category: "pessoal.ferias", amountCents: 3_000n },
      { date: "2026-11-05", category: "financ.ipiranga", amountCents: 12_000n },
    ],
    fixedCosts: [
      { category: "ipiranga.imobiliaria", monthlyAmountCents: 300_000n, startMonth: "2026-01", endMonth: null },
      { category: "financ.bb", monthlyAmountCents: 1_500_000n, startMonth: "2026-01", endMonth: null },
    ],
  });

  it("adds other revenue and keeps loans after the operating profit", () => {
    expect(summary.day).toMatchObject({
      grossMarginCents: 80_000n,
      otherRevenueCents: 9_000n,
      expensesCents: 3_000n,
      fixedCents: 10_000n,
      profitCents: 80_000n + 9_000n - 3_000n - 10_000n,
      financingCents: 12_000n + 50_000n,
      resultCents: 76_000n - 62_000n,
    });
  });

  it("projects the operating profit and the result separately", () => {
    const { month } = summary;
    // Closed days: gross 800.000 + revenue 9.000 − expenses 3.000, ×30/10, minus fixed 300.000.
    expect(month.projectedProfitCents).toBe(((800_000n + 9_000n - 3_000n) * 30n) / 10n - 300_000n);
    expect(month.projectedResultCents).toBe(month.projectedProfitCents! - (12_000n * 30n) / 10n - 1_500_000n);
    expect(month.fixedFinancingMonthCents).toBe(1_500_000n);
    // 80 cents/L net; 300.000/30/0,80 = 125 L/day; with loans (1.800.000)/30/0,80 = 750 L/day.
    expect(month.breakEvenLitersPerDay).toBe("125.000");
    expect(month.breakEvenWithFinancingLitersPerDay).toBe("750.000");
  });

  it("explains the weight of the loans", () => {
    const insights = profitInsights({
      summary,
      productNames: { 1: "Gasolina" },
      coverage: [],
      hasFeeRates: true,
      hasFixedCosts: true,
      cashDifferencesLast7: 0,
    });
    const debt = insights.find((insight) => insight.id === "financiamentos");
    // Projected result stays positive here: R$ 5.820,00 after R$ 15.360,00 of installments.
    expect(debt?.tone).toBe("oportunidade");
    expect(debt?.title).toContain("R$ 5.820,00");
    expect(debt?.detail).toContain("750 L");
  });
});

describe("demo profile", () => {
  it("defaults to fictitious data and validates a provided profile", () => {
    expect(loadDemoProfile(undefined)).toBe(DEFAULT_DEMO_PROFILE);
    const encoded = Buffer.from(JSON.stringify(DEFAULT_DEMO_PROFILE)).toString("base64");
    expect(loadDemoProfile(encoded).products).toHaveLength(3);
    const bad = Buffer.from(JSON.stringify({ ...DEFAULT_DEMO_PROFILE, fixed: [{ category: "folha", description: "x", monthlyCents: 1 }] })).toString("base64");
    expect(() => loadDemoProfile(bad)).toThrow("DEMO_PROFILE_B64");
  });

  it("accepts a closed month only with known fuels and exact liters", () => {
    const encode = (closedMonth: unknown) => Buffer.from(JSON.stringify({ ...DEFAULT_DEMO_PROFILE, closedMonth })).toString("base64");
    const product = { code: "ET", liters: "78492.030", revenueCents: 32_768_129, costCents: 28_004_123 };
    expect(loadDemoProfile(encode({ month: "2026-11", products: [product] })).closedMonth?.products[0].liters).toBe("78492.030");
    expect(() => loadDemoProfile(encode({ month: "2026-13", products: [product] }))).toThrow("DEMO_PROFILE_B64");
    expect(() => loadDemoProfile(encode({ month: "2026-11", products: [{ ...product, code: "XX" }] }))).toThrow("DEMO_PROFILE_B64");
    expect(() => loadDemoProfile(encode({ month: "2026-11", products: [{ ...product, liters: "78492.03" }] }))).toThrow("DEMO_PROFILE_B64");
    expect(() => loadDemoProfile(encode({ month: "2026-11", products: [product, product] }))).toThrow("DEMO_PROFILE_B64");
  });
});