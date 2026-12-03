/**
 * Daily operating profit of the station and the improvement suggestions built from it.
 * Pure and exact: milliliters and cents as bigint, no database or UI imports.
 *
 *   gross margin   = fuel revenue − fuel cost (moving average cost at the time of sale)
 *   − card/Pix fees  (rate of the day × amounts received in the cash register by method)
 *   − expenses       (one-off expenses dated that day)
 *   − fixed share    (each monthly fixed cost spread evenly over the days of the month)
 *   = operating profit
 */
import { litersToMilli, localDateKey, milliToLiters, trailingDates } from "./dashboard";
import { daysInMonth, monthKey, shiftMonth } from "./fuel-analytics";
import { costKind } from "./cost-catalog";

export type FeeMethod = "pix" | "debito" | "credito";
export const FEE_METHODS: FeeMethod[] = ["pix", "debito", "credito"];

export type ProfitFuelRow = {
  measuredAt: Date;
  productId: number;
  quantityLiters: string;
  revenueCents: bigint | null;
  costCents: bigint | null;
};
export type ReceiptRow = { date: string; method: "dinheiro" | FeeMethod; amountCents: bigint };
export type FeeRate = { method: FeeMethod; basisPoints: number; effectiveFrom: string };
export type ExpenseRow = { date: string; category: string; amountCents: bigint };
export type FixedCostRow = { category: string; monthlyAmountCents: bigint; startMonth: string; endMonth: string | null };

export type DayResult = {
  date: string;
  liters: string;
  revenueCents: bigint;
  fuelCostCents: bigint;
  costKnown: boolean;
  grossMarginCents: bigint | null;
  feesCents: bigint;
  expensesCents: bigint;
  fixedCents: bigint;
  /** Other revenue (lubricants, bonuses), dated and fixed share. */
  otherRevenueCents: bigint;
  /** Operating profit; null when some sale of the day has an unknown fuel cost. */
  profitCents: bigint | null;
  /** Loan and financing installments, dated and fixed share. */
  financingCents: bigint;
  /** Result after loans and financing (the DRE "resultado do exercício"). */
  resultCents: bigint | null;
  readingCount: number;
  cardReceiptsCents: bigint;
  litersByProduct: Record<number, string>;
};

const ZERO_FEES = (): Record<FeeMethod, bigint> => ({ pix: 0n, debito: 0n, credito: 0n });

/** Rate in force on `date` for a method: latest effectiveFrom ≤ date. */
export function rateOn(rates: readonly FeeRate[], method: FeeMethod, date: string): number {
  let best: FeeRate | null = null;
  for (const rate of rates) {
    if (rate.method !== method || rate.effectiveFrom > date) continue;
    if (!best || rate.effectiveFrom >= best.effectiveFrom) best = rate;
  }
  return best?.basisPoints ?? 0;
}

/** Fee in cents, rounded half up. */
export function feeCents(amountCents: bigint, basisPoints: number): bigint {
  return (amountCents * BigInt(basisPoints) * 2n + 10_000n) / 20_000n;
}

/** Share of a monthly amount for day `day` (1-based); the shares of a month add up exactly. */
export function fixedShare(monthlyCents: bigint, day: number, monthDays: number): bigint {
  const n = BigInt(monthDays);
  return (monthlyCents * BigInt(day)) / n - (monthlyCents * BigInt(day - 1)) / n;
}

export function fixedCostActive(cost: FixedCostRow, month: string) {
  return cost.startMonth <= month && (cost.endMonth === null || cost.endMonth >= month);
}

/** Monthly fixed total of `month`. */
export function fixedMonthTotal(costs: readonly FixedCostRow[], month: string) {
  return costs.filter((cost) => fixedCostActive(cost, month)).reduce((sum, cost) => sum + cost.monthlyAmountCents, 0n);
}

type Bucket = { milli: bigint; revenue: bigint; cost: bigint; costKnown: boolean; count: number };
const bucket = (): Bucket => ({ milli: 0n, revenue: 0n, cost: 0n, costKnown: true, count: 0 });

export type ProductDay = {
  productId: number;
  liters: string;
  revenueCents: bigint;
  marginCents: bigint | null;
  marginPerLiterCents: bigint | null;
  monthMarginPerLiterCents: bigint | null;
  average12MarginPerLiterCents: bigint | null;
  /** Totals of the days counted in the month result (closed days of the current month). */
  monthLiters: string;
  monthRevenueCents: bigint;
  /** Null when some sale counted in the month has an unknown fuel cost. */
  monthCostCents: bigint | null;
};

export type ProfitSummary = {
  date: string;
  today: string;
  isToday: boolean;
  day: DayResult;
  feesByMethod: Record<FeeMethod, bigint>;
  feeRates: Record<FeeMethod, number>;
  products: ProductDay[];
  month: {
    month: string;
    daysInMonth: number;
    completedDays: number;
    closed: boolean;
    days: DayResult[];
    totals: Omit<DayResult, "date" | "readingCount" | "cardReceiptsCents" | "litersByProduct"> & { readingCount: number };
    fixedMonthCents: bigint;
    fixedFinancingMonthCents: bigint;
    fixedRevenueMonthCents: bigint;
    expensesByCategory: Record<string, bigint>;
    /** Amount of each DRE line counted in `totals` (dated amounts + fixed shares of those days). */
    lines: Record<string, bigint>;
    /** Card and Pix fees counted in `totals`, by method. */
    feesByMethod: Record<FeeMethod, bigint>;
    projectedLiters: string | null;
    projectedRevenueCents: bigint | null;
    projectedProfitCents: bigint | null;
    projectedResultCents: bigint | null;
    breakEvenLitersPerDay: string | null;
    breakEvenWithFinancingLitersPerDay: string | null;
    averageLitersPerDay: string | null;
  };
  /** Margin per liter of each product in the last 12 closed months. */
  marginHistory: { month: string; byProduct: Record<number, bigint | null>; liters: string }[];
  /** Liters by local date for the last 56 days (weekday analysis). */
  recentDailyLiters: { date: string; liters: string }[];
};

function perLiter(cents: bigint | null, milli: bigint) {
  if (cents === null || milli <= 0n) return null;
  return (cents * 1000n) / milli;
}

export function profitSummary(input: {
  date: string;
  today: string;
  timeZone: string;
  productIds: readonly number[];
  fuelRows: readonly ProfitFuelRow[];
  receipts: readonly ReceiptRow[];
  feeRates: readonly FeeRate[];
  expenses: readonly ExpenseRow[];
  fixedCosts: readonly FixedCostRow[];
}): ProfitSummary {
  const { date, today, timeZone, productIds } = input;
  const month = monthKey(date);
  const monthDays = daysInMonth(month);
  const isCurrentMonth = month === monthKey(today);
  const closed = !isCurrentMonth && month < monthKey(today);
  const lastDay = isCurrentMonth ? Number(today.slice(8, 10)) : monthDays;
  const completedDays = isCurrentMonth ? lastDay - 1 : closed ? monthDays : 0;
  const monthDates = Array.from({ length: lastDay }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const historyMonths = Array.from({ length: 12 }, (_, i) => shiftMonth(month, i - 12));
  const recentDates = new Set(trailingDates(today, 57).slice(0, 56));
  // Days that enter the month result: the closed days of the current month, or the whole month.
  const countedDays = isCurrentMonth ? completedDays : monthDates.length;
  const countedDates = new Set(monthDates.slice(0, countedDays));

  const dayFuel = new Map<string, Bucket>();
  const dayProductLiters = new Map<string, Map<number, bigint>>();
  const dayProduct = new Map<number, Bucket>();
  const monthProduct = new Map<number, Bucket>();
  const countedProduct = new Map<number, Bucket>();
  const historyProduct = new Map<string, Map<number, Bucket>>();
  const history12Product = new Map<number, Bucket>();
  const recent = new Map<string, bigint>();
  const add = (target: Bucket, row: ProfitFuelRow) => {
    target.milli += litersToMilli(row.quantityLiters);
    target.revenue += row.revenueCents ?? 0n;
    if (row.costCents === null) target.costKnown = false;
    else target.cost += row.costCents;
    target.count += 1;
  };
  for (const row of input.fuelRows) {
    const local = localDateKey(row.measuredAt, timeZone);
    if (recentDates.has(local)) recent.set(local, (recent.get(local) ?? 0n) + litersToMilli(row.quantityLiters));
    const rowMonth = monthKey(local);
    if (rowMonth === month && local <= monthDates[monthDates.length - 1]) {
      const day = dayFuel.get(local) ?? bucket();
      add(day, row);
      dayFuel.set(local, day);
      const perProduct = dayProductLiters.get(local) ?? new Map<number, bigint>();
      perProduct.set(row.productId, (perProduct.get(row.productId) ?? 0n) + litersToMilli(row.quantityLiters));
      dayProductLiters.set(local, perProduct);
      const product = monthProduct.get(row.productId) ?? bucket();
      add(product, row);
      monthProduct.set(row.productId, product);
      if (countedDates.has(local)) {
        const counted = countedProduct.get(row.productId) ?? bucket();
        add(counted, row);
        countedProduct.set(row.productId, counted);
      }
      if (local === date) {
        const selected = dayProduct.get(row.productId) ?? bucket();
        add(selected, row);
        dayProduct.set(row.productId, selected);
      }
    } else if (historyMonths.includes(rowMonth)) {
      const byProduct = historyProduct.get(rowMonth) ?? new Map<number, Bucket>();
      const product = byProduct.get(row.productId) ?? bucket();
      add(product, row);
      byProduct.set(row.productId, product);
      historyProduct.set(rowMonth, byProduct);
      const all = history12Product.get(row.productId) ?? bucket();
      add(all, row);
      history12Product.set(row.productId, all);
    }
  }

  const cardByDay = new Map<string, Record<FeeMethod, bigint>>();
  for (const receipt of input.receipts) {
    if (receipt.method === "dinheiro") continue;
    const day = cardByDay.get(receipt.date) ?? ZERO_FEES();
    day[receipt.method] += receipt.amountCents;
    cardByDay.set(receipt.date, day);
  }
  const byDay = { despesa: new Map<string, bigint>(), receita: new Map<string, bigint>(), financiamento: new Map<string, bigint>() };
  const expensesByCategory: Record<string, bigint> = {};
  const lines: Record<string, bigint> = {};
  for (const expense of input.expenses) {
    if (monthKey(expense.date) !== month || expense.date > monthDates[monthDates.length - 1]) continue;
    const target = byDay[costKind(expense.category)];
    target.set(expense.date, (target.get(expense.date) ?? 0n) + expense.amountCents);
    expensesByCategory[expense.category] = (expensesByCategory[expense.category] ?? 0n) + expense.amountCents;
    if (countedDates.has(expense.date)) lines[expense.category] = (lines[expense.category] ?? 0n) + expense.amountCents;
  }
  const activeFixed = input.fixedCosts.filter((cost) => fixedCostActive(cost, month));
  for (const cost of activeFixed) {
    expensesByCategory[cost.category] = (expensesByCategory[cost.category] ?? 0n) + cost.monthlyAmountCents;
    // The daily shares of days 1…n add up to ⌊monthly × n ÷ days⌋.
    const share = (cost.monthlyAmountCents * BigInt(countedDays)) / BigInt(monthDays);
    if (share > 0n) lines[cost.category] = (lines[cost.category] ?? 0n) + share;
  }
  const fixedOf = (kind: "despesa" | "receita" | "financiamento") => activeFixed.filter((cost) => costKind(cost.category) === kind);
  const fixedOperating = fixedOf("despesa");
  const fixedRevenue = fixedOf("receita");
  const fixedFinancing = fixedOf("financiamento");
  const total = (list: FixedCostRow[]) => list.reduce((sum, cost) => sum + cost.monthlyAmountCents, 0n);
  const fixedMonthCents = total(fixedOperating);
  const fixedRevenueMonthCents = total(fixedRevenue);
  const fixedFinancingMonthCents = total(fixedFinancing);
  const shareOf = (list: FixedCostRow[], day: number) =>
    list.reduce((sum, cost) => sum + fixedShare(cost.monthlyAmountCents, day, monthDays), 0n);

  const feesByDay = new Map<string, Record<FeeMethod, bigint>>();
  const days: DayResult[] = monthDates.map((day, index) => {
    const fuel = dayFuel.get(day) ?? bucket();
    const card = cardByDay.get(day) ?? ZERO_FEES();
    const fees = ZERO_FEES();
    for (const method of FEE_METHODS) fees[method] = feeCents(card[method], rateOn(input.feeRates, method, day));
    feesByDay.set(day, fees);
    const feesCents = fees.pix + fees.debito + fees.credito;
    const expensesCents = byDay.despesa.get(day) ?? 0n;
    const fixedCents = shareOf(fixedOperating, index + 1);
    const otherRevenueCents = (byDay.receita.get(day) ?? 0n) + shareOf(fixedRevenue, index + 1);
    const financingCents = (byDay.financiamento.get(day) ?? 0n) + shareOf(fixedFinancing, index + 1);
    const gross = fuel.costKnown ? fuel.revenue - fuel.cost : null;
    const profit = gross === null ? null : gross + otherRevenueCents - feesCents - expensesCents - fixedCents;
    return {
      date: day,
      liters: milliToLiters(fuel.milli),
      revenueCents: fuel.revenue,
      fuelCostCents: fuel.cost,
      costKnown: fuel.costKnown,
      grossMarginCents: gross,
      feesCents,
      expensesCents,
      fixedCents,
      otherRevenueCents,
      profitCents: profit,
      financingCents,
      resultCents: profit === null ? null : profit - financingCents,
      readingCount: fuel.count,
      cardReceiptsCents: card.pix + card.debito + card.credito,
      litersByProduct: Object.fromEntries(
        productIds.map((productId) => [productId, milliToLiters(dayProductLiters.get(day)?.get(productId) ?? 0n)]),
      ),
    };
  });

  const sum = (list: DayResult[]) => {
    let milli = 0n;
    const totals = {
      revenueCents: 0n,
      fuelCostCents: 0n,
      feesCents: 0n,
      expensesCents: 0n,
      fixedCents: 0n,
      otherRevenueCents: 0n,
      financingCents: 0n,
      readingCount: 0,
    };
    let costKnown = true;
    for (const day of list) {
      milli += litersToMilli(day.liters);
      totals.revenueCents += day.revenueCents;
      totals.fuelCostCents += day.fuelCostCents;
      totals.feesCents += day.feesCents;
      totals.expensesCents += day.expensesCents;
      totals.fixedCents += day.fixedCents;
      totals.otherRevenueCents += day.otherRevenueCents;
      totals.financingCents += day.financingCents;
      totals.readingCount += day.readingCount;
      costKnown &&= day.costKnown;
    }
    const gross = costKnown ? totals.revenueCents - totals.fuelCostCents : null;
    const profit =
      gross === null ? null : gross + totals.otherRevenueCents - totals.feesCents - totals.expensesCents - totals.fixedCents;
    return {
      ...totals,
      liters: milliToLiters(milli),
      milli,
      costKnown,
      grossMarginCents: gross,
      profitCents: profit,
      resultCents: profit === null ? null : profit - totals.financingCents,
    };
  };
  const completed = sum(days.slice(0, completedDays));
  // In the current month only closed days count: today is still in progress (its fixed share
  // is already charged while the sales arrive at each shift end).
  const monthTotals = isCurrentMonth ? completed : sum(days);

  let projectedLiters: string | null = null;
  let projectedRevenueCents: bigint | null = null;
  let projectedProfitCents: bigint | null = null;
  let projectedResultCents: bigint | null = null;
  if (completedDays > 0) {
    const n = BigInt(monthDays);
    const c = BigInt(completedDays);
    const closed = monthDates.slice(0, completedDays);
    const datedOf = (map: Map<string, bigint>) => closed.reduce((sum, day) => sum + (map.get(day) ?? 0n), 0n);
    projectedLiters = milliToLiters((completed.milli * n) / c);
    projectedRevenueCents = (completed.revenueCents * n) / c;
    // Variable part follows the rhythm of the closed days; fixed amounts count in full.
    if (completed.grossMarginCents !== null) {
      const variable = completed.grossMarginCents + datedOf(byDay.receita) - completed.feesCents - completed.expensesCents;
      projectedProfitCents = (variable * n) / c + fixedRevenueMonthCents - fixedMonthCents;
      projectedResultCents = projectedProfitCents - (datedOf(byDay.financiamento) * n) / c - fixedFinancingMonthCents;
    }
  }
  const averageMilliPerDay = completedDays > 0 ? completed.milli / BigInt(completedDays) : null;
  const netPerLiter =
    completed.grossMarginCents !== null && completed.milli > 0n
      ? ((completed.grossMarginCents - completed.feesCents) * 1000n) / completed.milli
      : null;
  const breakEven = (monthlyCents: bigint) =>
    netPerLiter !== null && netPerLiter > 0n && monthlyCents > 0n
      ? milliToLiters((monthlyCents * 1000n) / (netPerLiter * BigInt(monthDays)))
      : null;
  // Liters per day whose fuel margin pays the fixed costs (net of fixed other revenue)…
  const breakEvenLitersPerDay = breakEven(fixedMonthCents - fixedRevenueMonthCents);
  // …and also the monthly loan and financing installments.
  const breakEvenWithFinancingLitersPerDay = breakEven(fixedMonthCents - fixedRevenueMonthCents + fixedFinancingMonthCents);

  const feesMonth = ZERO_FEES();
  for (const day of monthDates.slice(0, countedDays)) {
    const fees = feesByDay.get(day);
    if (fees) for (const method of FEE_METHODS) feesMonth[method] += fees[method];
  }

  const selected = days.find((day) => day.date === date) ?? days[days.length - 1];
  const products: ProductDay[] = productIds.map((productId) => {
    const day = dayProduct.get(productId) ?? bucket();
    const monthBucket = monthProduct.get(productId) ?? bucket();
    const history = history12Product.get(productId) ?? bucket();
    const counted = countedProduct.get(productId) ?? bucket();
    const margin = day.count === 0 ? 0n : day.costKnown ? day.revenue - day.cost : null;
    return {
      productId,
      liters: milliToLiters(day.milli),
      revenueCents: day.revenue,
      marginCents: margin,
      marginPerLiterCents: perLiter(margin, day.milli),
      monthMarginPerLiterCents: perLiter(monthBucket.costKnown ? monthBucket.revenue - monthBucket.cost : null, monthBucket.milli),
      average12MarginPerLiterCents: perLiter(history.costKnown ? history.revenue - history.cost : null, history.milli),
      monthLiters: milliToLiters(counted.milli),
      monthRevenueCents: counted.revenue,
      monthCostCents: counted.costKnown ? counted.cost : null,
    };
  });

  const { milli: _ignored, ...totalsWithoutMilli } = monthTotals;
  void _ignored;
  return {
    date,
    today,
    isToday: date === today,
    day: selected,
    feesByMethod: feesByDay.get(selected.date) ?? ZERO_FEES(),
    feeRates: {
      pix: rateOn(input.feeRates, "pix", date),
      debito: rateOn(input.feeRates, "debito", date),
      credito: rateOn(input.feeRates, "credito", date),
    },
    products,
    month: {
      month,
      daysInMonth: monthDays,
      completedDays,
      closed,
      days,
      totals: totalsWithoutMilli,
      fixedMonthCents,
      fixedFinancingMonthCents,
      fixedRevenueMonthCents,
      expensesByCategory,
      lines,
      feesByMethod: feesMonth,
      projectedLiters,
      projectedRevenueCents,
      projectedProfitCents,
      projectedResultCents,
      breakEvenLitersPerDay,
      breakEvenWithFinancingLitersPerDay,
      averageLitersPerDay: averageMilliPerDay === null ? null : milliToLiters(averageMilliPerDay),
    },
    marginHistory: historyMonths.map((historyMonth) => {
      const byProductBuckets = historyProduct.get(historyMonth) ?? new Map<number, Bucket>();
      const byProduct: Record<number, bigint | null> = {};
      let milli = 0n;
      for (const productId of productIds) {
        const b = byProductBuckets.get(productId) ?? bucket();
        milli += b.milli;
        byProduct[productId] = perLiter(b.costKnown ? b.revenue - b.cost : null, b.milli);
      }
      return { month: historyMonth, byProduct, liters: milliToLiters(milli) };
    }),
    recentDailyLiters: trailingDates(today, 57)
      .slice(0, 56)
      .map((day) => ({ date: day, liters: milliToLiters(recent.get(day) ?? 0n) })),
  };
}

// ---------------------------------------------------------------------------------------------
// Improvement suggestions. Every message is built from the station's own numbers; nothing is
// shown when the data needed for it does not exist yet.
// ---------------------------------------------------------------------------------------------

export type Insight = {
  id: string;
  tone: "alerta" | "oportunidade" | "positivo";
  title: string;
  detail: string;
};

const WEEKDAYS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

function brl(cents: bigint) {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negative ? "-" : ""}R$ ${whole},${(abs % 100n).toString().padStart(2, "0")}`;
}
function litersText(value: string) {
  const whole = (litersToMilli(value) + 500n) / 1000n;
  return `${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")} L`;
}
function pct(value: number) {
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

export function profitInsights(input: {
  summary: ProfitSummary;
  productNames: Record<number, string>;
  coverage: { productId: number; days: number | null }[];
  hasFeeRates: boolean;
  hasFixedCosts: boolean;
  cashDifferencesLast7: number;
}): Insight[] {
  const { summary, productNames } = input;
  const { month } = summary;
  const insights: Insight[] = [];

  if (!input.hasFixedCosts) {
    insights.push({
      id: "sem-fixos",
      tone: "alerta",
      title: "Cadastre as despesas fixas",
      detail: "Sem folha, aluguel, energia e demais custos fixos, o lucro mostrado fica maior do que o real. Cadastre em Despesas.",
    });
  }
  if (!input.hasFeeRates) {
    insights.push({
      id: "sem-taxas",
      tone: "alerta",
      title: "Informe as taxas das maquininhas",
      detail: "Sem as taxas de Pix, débito e crédito, o custo dos recebimentos eletrônicos não entra no lucro. Informe em Despesas.",
    });
  }

  if (month.projectedProfitCents !== null && month.projectedRevenueCents && month.projectedRevenueCents > 0n) {
    const marginPct = Number((month.projectedProfitCents * 1000n) / month.projectedRevenueCents) / 10;
    insights.push(
      month.projectedProfitCents < 0n
        ? {
            id: "projecao",
            tone: "alerta",
            title: `No ritmo atual a operação fecha o mês com prejuízo de ${brl(-month.projectedProfitCents)}`,
            detail: "A margem dos combustíveis não cobre os custos do mês. Veja abaixo as margens por produto e o ponto de equilíbrio.",
          }
        : {
            id: "projecao",
            tone: "positivo",
            title: `No ritmo atual a operação fecha o mês com lucro de ${brl(month.projectedProfitCents)}`,
            detail: `Lucro operacional: ${pct(marginPct)} do faturamento projetado, já descontados combustível, taxas, despesas e custos fixos, antes das parcelas de empréstimos.`,
          },
    );
  }

  const financingMonth =
    month.projectedResultCents !== null && month.projectedProfitCents !== null
      ? month.projectedProfitCents - month.projectedResultCents
      : 0n;
  if (financingMonth > 0n && month.projectedProfitCents !== null && month.projectedResultCents !== null) {
    const result = month.projectedResultCents;
    const share = month.projectedProfitCents > 0n ? Number((financingMonth * 1000n) / month.projectedProfitCents) / 10 : null;
    insights.push({
      id: "financiamentos",
      tone: result < 0n ? "alerta" : "oportunidade",
      title:
        result < 0n
          ? `Empréstimos e financiamentos deixam o mês negativo em ${brl(-result)}`
          : `Depois dos empréstimos, o mês fecha com ${brl(result)}`,
      detail: `As parcelas somam ${brl(financingMonth)} no mês${share !== null ? `, ${pct(share)} do lucro operacional projetado` : ""}. ${
        month.breakEvenWithFinancingLitersPerDay
          ? `Para pagar também as parcelas com a margem atual, o posto precisa vender ${litersText(month.breakEvenWithFinancingLitersPerDay)} por dia. `
          : ""
      }Renegociar prazo ou taxa das dívidas tem efeito direto no resultado.`,
    });
  }

  if (month.breakEvenLitersPerDay && month.averageLitersPerDay) {
    const breakEven = litersToMilli(month.breakEvenLitersPerDay);
    const average = litersToMilli(month.averageLitersPerDay);
    const gap = breakEven > 0n ? Number(((average - breakEven) * 1000n) / breakEven) / 10 : 0;
    insights.push({
      id: "equilibrio",
      tone: average >= breakEven ? "positivo" : "alerta",
      title: `Ponto de equilíbrio: ${litersText(month.breakEvenLitersPerDay)} por dia`,
      detail:
        average >= breakEven
          ? `É o volume que paga os custos fixos com a margem atual. A média do mês é ${litersText(month.averageLitersPerDay)}/dia, ${pct(gap)} acima.`
          : `A média do mês é ${litersText(month.averageLitersPerDay)}/dia, ${pct(-gap)} abaixo. Faltam vendas ou margem para cobrir os custos fixos.`,
    });
  }

  for (const product of summary.products) {
    const current = product.monthMarginPerLiterCents;
    const base = product.average12MarginPerLiterCents;
    if (current === null || base === null || base <= 0n) continue;
    const change = Number(((current - base) * 1000n) / base) / 10;
    const name = productNames[product.productId] ?? "Produto";
    if (change <= -8) {
      insights.push({
        id: `margem-${product.productId}`,
        tone: "alerta",
        title: `Margem de ${name} caiu para ${brl(current)}/L`,
        detail: `${pct(change)} em relação à média de 12 meses (${brl(base)}/L). Revise o preço de venda ou negocie o custo da próxima carga.`,
      });
    } else if (change >= 8) {
      insights.push({
        id: `margem-${product.productId}`,
        tone: "positivo",
        title: `Margem de ${name} subiu para ${brl(current)}/L`,
        detail: `+${pct(change)} em relação à média de 12 meses (${brl(base)}/L). Acompanhe se o volume se mantém com esse preço.`,
      });
    }
  }

  const ranked = summary.products
    .filter((product) => product.monthMarginPerLiterCents !== null)
    .sort((a, b) => Number((b.monthMarginPerLiterCents ?? 0n) - (a.monthMarginPerLiterCents ?? 0n)));
  if (ranked.length >= 2) {
    const best = ranked[0];
    const worst = ranked[ranked.length - 1];
    if ((best.monthMarginPerLiterCents ?? 0n) - (worst.monthMarginPerLiterCents ?? 0n) >= 5n) {
      insights.push({
        id: "mix",
        tone: "oportunidade",
        title: `${productNames[best.productId]} rende mais por litro`,
        detail: `No mês, ${productNames[best.productId]} deixa ${brl(best.monthMarginPerLiterCents!)}/L e ${productNames[worst.productId]} ${brl(worst.monthMarginPerLiterCents!)}/L. Ações que aumentem a venda do primeiro trazem mais lucro por litro.`,
      });
    }
  }

  const weekdayTotals = Array.from({ length: 7 }, () => ({ milli: 0n, days: 0 }));
  for (const day of summary.recentDailyLiters) {
    const milli = litersToMilli(day.liters);
    if (milli <= 0n) continue;
    const weekday = new Date(`${day.date}T12:00:00Z`).getUTCDay();
    weekdayTotals[weekday].milli += milli;
    weekdayTotals[weekday].days += 1;
  }
  const averages = weekdayTotals.map((w) => (w.days >= 3 ? w.milli / BigInt(w.days) : null));
  const known = averages.filter((value): value is bigint => value !== null);
  if (known.length === 7) {
    const mean = known.reduce((a, b) => a + b, 0n) / 7n;
    const weakest = averages.indexOf(known.reduce((a, b) => (b < a ? b : a)));
    const strongest = averages.indexOf(known.reduce((a, b) => (b > a ? b : a)));
    const weakGap = Number(((averages[weakest]! - mean) * 1000n) / mean) / 10;
    if (weakGap <= -15) {
      insights.push({
        id: "dia-fraco",
        tone: "oportunidade",
        title: `${WEEKDAYS[weakest][0].toUpperCase()}${WEEKDAYS[weakest].slice(1)} vende ${pct(-weakGap)} menos que a média`,
        detail: `Nas últimas 8 semanas, ${WEEKDAYS[weakest]} vendeu ${litersText(milliToLiters(averages[weakest]!))} e ${WEEKDAYS[strongest]} ${litersText(milliToLiters(averages[strongest]!))}. Avalie promoção nesse dia ou ajuste da escala da equipe.`,
      });
    }
  }

  const cardMonth = month.days.reduce((total, day) => total + day.cardReceiptsCents, 0n);
  if (month.totals.feesCents > 0n && month.totals.revenueCents > 0n && cardMonth > 0n) {
    const share = Number((month.totals.feesCents * 1000n) / month.totals.revenueCents) / 10;
    const tenBp = feeCents(cardMonth, 10);
    insights.push({
      id: "taxas",
      tone: "oportunidade",
      title: `Taxas de Pix e cartão: ${brl(month.totals.feesCents)} no mês`,
      detail: `${pct(share)} do faturamento. Cada 0,10 ponto percentual negociado com a credenciadora economiza cerca de ${brl(tenBp)} neste mês.`,
    });
  }

  for (const item of input.coverage) {
    if (item.days === null || item.days >= 3) continue;
    insights.push({
      id: `estoque-${item.productId}`,
      tone: "alerta",
      title: `${productNames[item.productId]}: estoque para ${item.days.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias`,
      detail: "Pelo consumo médio dos últimos 30 dias. Programe a próxima compra para não faltar produto na bomba.",
    });
  }

  if (input.cashDifferencesLast7 >= 2) {
    insights.push({
      id: "caixa",
      tone: "alerta",
      title: `${input.cashDifferencesLast7} fechamentos de caixa com diferença em 7 dias`,
      detail: "Confira as justificativas em Relatórios e reforce a conferência de troco e dos comprovantes das maquininhas.",
    });
  }

  const order = { alerta: 0, oportunidade: 1, positivo: 2 } as const;
  return insights.sort((a, b) => order[a.tone] - order[b.tone]);
}
