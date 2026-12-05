import { describe, expect, it } from "vitest";
import { formatKpiValue, kpiInput, kpiResults, parseKpiValue, targetsFor } from "../lib/business/kpis";

describe("KPIs and targets", () => {
  it("picks the latest target in force in the month", () => {
    const rows = [
      { id: 1, kpi: "litros_dia", value: 4_500_000n, effectiveMonth: "2026-10" },
      { id: 2, kpi: "litros_dia", value: 4_800_000n, effectiveMonth: "2026-11" },
      { id: 3, kpi: "litros_dia", value: 5_000_000n, effectiveMonth: "2026-11" },
      { id: 4, kpi: "litros_dia", value: 9_000_000n, effectiveMonth: "2026-12" },
    ];
    expect(targetsFor(rows, "2026-11").litros_dia).toBe(5_000_000n);
    expect(targetsFor(rows, "2026-09").litros_dia).toBeNull();
  });

  it("parses and formats each unit exactly", () => {
    expect(parseKpiValue("litros_dia", "4.800")).toBe(4_800_000n);
    expect(parseKpiValue("margem_litro", "0,90")).toBe(90n);
    expect(parseKpiValue("lucro_total", "80.000,00")).toBe(8_000_000n);
    expect(() => parseKpiValue("litros_dia", "abc")).toThrow();
    expect(formatKpiValue("litros_dia", 4_747_065n)).toBe("4.747 L/dia");
    expect(kpiInput("lucro_total", 8_000_050n)).toBe("80000,50");
  });

  it("prorates month amounts and judges ceilings the other way", () => {
    const results = kpiResults(
      {
        countedDays: 15,
        daysInMonth: 30,
        liters: 75_000_000n,
        grossMarginCents: 6_500_000n,
        postoProfitCents: 1_500_000n,
        postoCostsCents: 4_900_000n,
        totalProfitCents: 3_000_000n,
        totalResultCents: 2_000_000n,
      },
      { lucro_total: 8_000_000n, litros_dia: 4_800_000n, despesas_posto: 9_000_000n, margem_litro: null },
    );
    const by = Object.fromEntries(results.map((r) => [r.key, r]));
    expect(by.lucro_total.target).toBe(4_000_000n);
    expect(by.lucro_total.status).toBe("fora");
    expect(by.litros_dia.actual).toBe(5_000_000n);
    expect(by.litros_dia.status).toBe("atingida");
    expect(by.despesas_posto.target).toBe(4_500_000n);
    expect(by.despesas_posto.status).toBe("perto");
    expect(by.margem_litro.status).toBe("sem-meta");
    expect(by.margem_litro.actual).toBe(86n);
  });
});
