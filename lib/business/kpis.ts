/**
 * KPIs of the Resumo geral and their targets. Exact: cents, cents per liter and milliliters.
 * Month amounts are compared with the target prorated to the days counted in the month, so a
 * month in progress is judged by the same yardstick as a closed one.
 */
import { formatCents, formatMilliLiters, moneyToCents } from "./fuel-domain";

export type KpiUnit = "cents" | "centsPerLiter" | "litersPerDay";
export type KpiDefinition = {
  key: string;
  label: string;
  unit: KpiUnit;
  /** "maior": higher is better (a goal). "menor": lower is better (a ceiling). */
  better: "maior" | "menor";
  /** Month amounts are prorated to the counted days; rates are not. */
  monthAmount: boolean;
  help: string;
};

export const KPIS: KpiDefinition[] = [
  { key: "lucro_total", label: "Lucro operacional total", unit: "cents", better: "maior", monthAmount: true, help: "Posto, conveniência, lubrificantes e Pit Stop, antes dos empréstimos." },
  { key: "resultado_total", label: "Resultado total", unit: "cents", better: "maior", monthAmount: true, help: "Lucro operacional total menos empréstimos e juros." },
  { key: "litros_dia", label: "Litros por dia", unit: "litersPerDay", better: "maior", monthAmount: false, help: "Média dos dias fechados do mês." },
  { key: "margem_litro", label: "Margem bruta por litro", unit: "centsPerLiter", better: "maior", monthAmount: false, help: "Venda menos custo do combustível, por litro." },
  { key: "lucro_litro", label: "Lucro do posto por litro", unit: "centsPerLiter", better: "maior", monthAmount: false, help: "Lucro operacional do posto dividido pelos litros vendidos." },
  { key: "despesas_posto", label: "Despesas do posto", unit: "cents", better: "menor", monthAmount: true, help: "Despesas fixas, avulsas e taxas do posto no mês (teto)." },
];

export function isKpiKey(key: string) {
  return KPIS.some((kpi) => kpi.key === key);
}

export function kpiDefinition(key: string) {
  const definition = KPIS.find((kpi) => kpi.key === key);
  if (!definition) throw new Error(`KPI desconhecido: ${key}`);
  return definition;
}

/** "4.800" or "4800" liters per day → milliliters; money as everywhere else → cents. */
export function parseKpiValue(key: string, raw: string): bigint {
  const definition = kpiDefinition(key);
  if (definition.unit === "litersPerDay") {
    const digits = raw.trim().replace(/\s|L/gi, "").replace(/\./g, "");
    if (!/^\d{1,7}$/.test(digits) || Number(digits) === 0) throw new Error("Informe os litros por dia em números inteiros (ex.: 4800).");
    return BigInt(digits) * 1000n;
  }
  const cents = BigInt(moneyToCents(raw));
  if (cents < 0n) throw new Error("A meta não pode ser negativa.");
  return cents;
}

export function formatKpiValue(key: string, value: bigint) {
  const unit = kpiDefinition(key).unit;
  if (unit === "cents") return formatCents(value);
  if (unit === "centsPerLiter") return `${formatCents(value)}/L`;
  return `${formatMilliLiters(((value + 500n) / 1000n) * 1000n)} L/dia`;
}

/** Value as the user types it back into the field. */
export function kpiInput(key: string, value: bigint) {
  if (kpiDefinition(key).unit === "litersPerDay") return ((value + 500n) / 1000n).toString();
  const negative = value < 0n;
  const abs = negative ? -value : value;
  return `${negative ? "-" : ""}${abs / 100n},${(abs % 100n).toString().padStart(2, "0")}`;
}

export type KpiTargetRow = { id: number; kpi: string; value: bigint; effectiveMonth: string };

/** Target of each KPI in `month`: latest effectiveMonth ≤ month, newest entry first. */
export function targetsFor(rows: readonly KpiTargetRow[], month: string): Record<string, bigint | null> {
  const result: Record<string, bigint | null> = {};
  for (const kpi of KPIS) {
    const best = rows
      .filter((row) => row.kpi === kpi.key && row.effectiveMonth <= month)
      .sort((a, b) => (a.effectiveMonth === b.effectiveMonth ? b.id - a.id : a.effectiveMonth < b.effectiveMonth ? 1 : -1))[0];
    result[kpi.key] = best?.value ?? null;
  }
  return result;
}

export type KpiInput = {
  countedDays: number;
  daysInMonth: number;
  liters: bigint;
  grossMarginCents: bigint | null;
  postoProfitCents: bigint | null;
  postoCostsCents: bigint;
  totalProfitCents: bigint | null;
  totalResultCents: bigint | null;
};

export type KpiResult = {
  key: string;
  label: string;
  help: string;
  better: "maior" | "menor";
  actual: bigint | null;
  /** Target of the month; for month amounts, prorated to the counted days. */
  target: bigint | null;
  fullTarget: bigint | null;
  /** Actual as a share of the target, in tenths of a percent (1000 = 100%). */
  attainment: number | null;
  status: "atingida" | "perto" | "fora" | "sem-meta" | "sem-dados";
};

function actualOf(key: string, input: KpiInput): bigint | null {
  const perLiter = (cents: bigint | null) => (cents === null || input.liters <= 0n ? null : (cents * 1000n) / input.liters);
  switch (key) {
    case "lucro_total":
      return input.totalProfitCents;
    case "resultado_total":
      return input.totalResultCents;
    case "litros_dia":
      return input.countedDays > 0 ? input.liters / BigInt(input.countedDays) : null;
    case "margem_litro":
      return perLiter(input.grossMarginCents);
    case "lucro_litro":
      return perLiter(input.postoProfitCents);
    case "despesas_posto":
      return input.countedDays > 0 ? input.postoCostsCents : null;
    default:
      return null;
  }
}

export function kpiResults(input: KpiInput, targets: Record<string, bigint | null>): KpiResult[] {
  return KPIS.map((kpi) => {
    const fullTarget = targets[kpi.key] ?? null;
    const target =
      fullTarget === null || !kpi.monthAmount
        ? fullTarget
        : (fullTarget * BigInt(input.countedDays)) / BigInt(input.daysInMonth);
    const actual = input.countedDays > 0 ? actualOf(kpi.key, input) : null;
    let attainment: number | null = null;
    let status: KpiResult["status"] = "sem-meta";
    if (actual === null) status = "sem-dados";
    else if (target !== null && target > 0n) {
      attainment = Number((actual * 1000n) / target);
      if (kpi.better === "maior") status = attainment >= 1000 ? "atingida" : attainment >= 900 ? "perto" : "fora";
      else status = attainment <= 1000 ? "atingida" : attainment <= 1100 ? "perto" : "fora";
    } else if (target !== null) {
      status = kpi.better === "maior" ? (actual >= 0n ? "atingida" : "fora") : actual <= 0n ? "atingida" : "fora";
    }
    return { key: kpi.key, label: kpi.label, help: kpi.help, better: kpi.better, actual, target, fullTarget, attainment, status };
  });
}
