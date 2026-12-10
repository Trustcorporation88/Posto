import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gte, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import {
  businessAccountMonths,
  businessAudit,
  businessCashClosings,
  businessCashMovements,
  businessCashOpenings,
  businessExpenses,
  businessFixedCosts,
  businessFuelReadings,
  businessKpiTargets,
  businessPaymentFeeRates,
  businessUsers,
} from "../../drizzle/schema";
import { isCostCategory } from "../../lib/business/cost-catalog";
import { accountResults, isAccountKey, monthsWithData, totalResult } from "../../lib/business/accounts";
import { isKpiKey, kpiResults, parseKpiValue, targetsFor } from "../../lib/business/kpis";
import { localDateKey, litersToMilli, milliToLiters, trailingDates } from "../../lib/business/dashboard";
import { coverageDays, daysInMonth, monthKey, shiftMonth } from "../../lib/business/fuel-analytics";
import { FuelDomainError, moneyToCents } from "../../lib/business/fuel-domain";
import { FEE_METHODS, profitInsights, profitSummary, type FeeMethod } from "../../lib/business/profit";
import { businessProcedure, router } from "../_core/trpc";
import type { TrpcContext } from "../_core/context";
import { getDb } from "../db";
import { FuelServiceError, getFuelDashboard } from "./fuel-service";

/** Profit and costs are management information: not for cashiers or attendants. */
const READERS = ["owner", "manager", "finance_viewer"];
const WRITERS = ["owner", "manager"];
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const CATEGORY = z.string().max(48).refine(isCostCategory, "Categoria inválida.");

function scope(ctx: TrpcContext) {
  if (!ctx.businessUser || !ctx.businessMembership || !ctx.businessLocation) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sessão comercial inválida." });
  }
  return {
    organizationId: ctx.businessMembership.organizationId,
    locationId: ctx.businessMembership.locationId,
    actorId: ctx.businessUser.id,
    role: ctx.businessMembership.role,
    timeZone: ctx.businessLocation.timezone,
  };
}

const readProcedure = businessProcedure.use(({ ctx, next }) => {
  if (!READERS.includes(ctx.businessMembership.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Seu perfil não pode consultar lucro e despesas." });
  }
  return next();
});
const writeProcedure = businessProcedure.use(({ ctx, next }) => {
  if (!WRITERS.includes(ctx.businessMembership.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Somente proprietário ou gerente registram despesas." });
  }
  return next();
});

async function db() {
  const database = await getDb();
  if (!database) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
  return database;
}

function money(raw: string) {
  try {
    return BigInt(moneyToCents(raw));
  } catch (error) {
    if (error instanceof FuelDomainError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
    throw error;
  }
}

/** "1,99" or "1.99" percent → 199 basis points (0 to 20%). */
export function percentToBasisPoints(raw: string) {
  const value = raw.trim().replace("%", "").replace(",", ".");
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Informe a taxa em %, com até duas casas (ex.: 1,99)." });
  }
  const [whole, fraction = ""] = value.split(".");
  const bp = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (bp > 2_000) throw new TRPCError({ code: "BAD_REQUEST", message: "A taxa deve ficar entre 0% e 20%." });
  return bp;
}

async function audit(s: ReturnType<typeof scope>, event: string, targetId: number) {
  await (await db()).insert(businessAudit).values({
    organizationId: s.organizationId,
    locationId: s.locationId,
    actorUserId: s.actorId,
    event,
    targetId,
  });
}

const where = (s: ReturnType<typeof scope>, table: { organizationId: never; locationId: never } | any) =>
  and(eq(table.organizationId, s.organizationId), eq(table.locationId, s.locationId));

export const profitRouter = router({
  /** Profit of a day, its month, projection and improvement suggestions. */
  summary: readProcedure.input(z.object({ date: DATE.optional() })).query(async ({ ctx, input }) => {
    const s = scope(ctx);
    const today = localDateKey(new Date(), s.timeZone);
    const date = input.date && input.date <= today ? input.date : today;
    const month = monthKey(date);
    const database = await db();

    const historyStart = new Date(`${shiftMonth(month, -12)}-01T00:00:00Z`);
    historyStart.setUTCHours(historyStart.getUTCHours() - 36);
    const recentStart = new Date(`${trailingDates(today, 57)[0]}T00:00:00Z`);
    recentStart.setUTCHours(recentStart.getUTCHours() - 36);
    const fuelFrom = historyStart < recentStart ? historyStart : recentStart;
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
    const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);

    const [snapshot, fuelRows, receipts, feeRates, expenses, fixedCosts, differences, accountRows, kpiRows] = await Promise.all([
      getFuelDashboard(s, { fromDate: today, toDate: today }, s.timeZone).catch((error: unknown) => {
        if (error instanceof FuelServiceError) throw new TRPCError({ code: error.code, message: error.message });
        throw error;
      }),
      database
        .select({
          measuredAt: businessFuelReadings.measuredAt,
          productId: businessFuelReadings.productId,
          quantityLiters: businessFuelReadings.quantityLiters,
          revenueCents: businessFuelReadings.revenueCents,
          costCents: businessFuelReadings.costCents,
        })
        .from(businessFuelReadings)
        .where(and(where(s, businessFuelReadings), eq(businessFuelReadings.kind, "interval"), gte(businessFuelReadings.measuredAt, fuelFrom))),
      database
        .select({
          date: businessCashOpenings.operationDate,
          method: businessCashMovements.paymentMethod,
          amountCents: businessCashMovements.amountCents,
        })
        .from(businessCashMovements)
        .innerJoin(
          businessCashOpenings,
          and(
            eq(businessCashOpenings.id, businessCashMovements.openingId),
            eq(businessCashOpenings.organizationId, businessCashMovements.organizationId),
            eq(businessCashOpenings.locationId, businessCashMovements.locationId),
          ),
        )
        .where(
          and(
            where(s, businessCashMovements),
            eq(businessCashMovements.type, "recebimento"),
            gte(businessCashOpenings.operationDate, monthStart),
            lte(businessCashOpenings.operationDate, monthEnd),
          ),
        ),
      database.select().from(businessPaymentFeeRates).where(where(s, businessPaymentFeeRates)),
      database
        .select({ date: businessExpenses.expenseDate, category: businessExpenses.category, amountCents: businessExpenses.amountCents })
        .from(businessExpenses)
        .where(
          and(
            where(s, businessExpenses),
            isNull(businessExpenses.canceledAt),
            gte(businessExpenses.expenseDate, monthStart),
            lte(businessExpenses.expenseDate, monthEnd),
          ),
        ),
      database.select().from(businessFixedCosts).where(where(s, businessFixedCosts)),
      database
        .select({ id: businessCashClosings.id })
        .from(businessCashClosings)
        .where(
          and(
            where(s, businessCashClosings),
            eq(businessCashClosings.status, "diferenca-pendente"),
            gte(businessCashClosings.closedAt, sevenDaysAgo),
          ),
        ),
      database
        .select({
          id: businessAccountMonths.id,
          account: businessAccountMonths.account,
          month: businessAccountMonths.month,
          salesCents: businessAccountMonths.salesCents,
          costCents: businessAccountMonths.costCents,
        })
        .from(businessAccountMonths)
        .where(and(where(s, businessAccountMonths), eq(businessAccountMonths.month, month))),
      database
        .select({ id: businessKpiTargets.id, kpi: businessKpiTargets.kpi, value: businessKpiTargets.value, effectiveMonth: businessKpiTargets.effectiveMonth })
        .from(businessKpiTargets)
        .where(and(where(s, businessKpiTargets), lte(businessKpiTargets.effectiveMonth, month))),
    ]);

    const products = snapshot.products.map((product) => ({
      productId: product.productId,
      productName: product.productName,
      currentPriceCentsPerLiter: product.currentPriceCentsPerLiter,
      currentAverageCostCentsPerLiter: product.currentAverageCostCentsPerLiter,
    }));
    const summary = profitSummary({
      date,
      today,
      timeZone: s.timeZone,
      productIds: products.map((product) => product.productId),
      fuelRows,
      receipts,
      feeRates: feeRates.map((rate) => ({ method: rate.paymentMethod, basisPoints: rate.basisPoints, effectiveFrom: rate.effectiveFrom })),
      expenses,
      fixedCosts,
    });

    // Stock coverage: theoretical stock ÷ average daily liters of the last 30 closed days.
    const last30 = new Set(trailingDates(today, 31).slice(0, 30));
    const last30ByProduct = new Map<number, bigint>();
    for (const row of fuelRows) {
      if (!last30.has(localDateKey(row.measuredAt, s.timeZone))) continue;
      last30ByProduct.set(row.productId, (last30ByProduct.get(row.productId) ?? 0n) + litersToMilli(row.quantityLiters));
    }
    const coverage = products.map((product) => {
      const stock = snapshot.tanks
        .filter((tank) => tank.productId === product.productId)
        .reduce((sum, tank) => sum + litersToMilli(tank.theoreticalLiters), 0n);
      const daily = milliToLiters((last30ByProduct.get(product.productId) ?? 0n) / 30n);
      return {
        productId: product.productId,
        stockLiters: milliToLiters(stock),
        dailyLiters: daily,
        days: coverageDays(milliToLiters(stock), daily),
      };
    });

    const insights = profitInsights({
      summary,
      productNames: Object.fromEntries(products.map((product) => [product.productId, product.productName])),
      coverage,
      hasFeeRates: feeRates.length > 0,
      hasFixedCosts: fixedCosts.length > 0,
      cashDifferencesLast7: differences.length,
    });
    const accounts = accountResults(accountRows, month);
    const total = totalResult({
      postoProfitCents: summary.month.totals.profitCents,
      financingCents: summary.month.totals.financingCents,
      accounts,
    });
    const t = summary.month.totals;
    const kpis = kpiResults(
      {
        countedDays: summary.month.completedDays,
        daysInMonth: summary.month.daysInMonth,
        liters: litersToMilli(t.liters),
        grossMarginCents: t.grossMarginCents,
        postoProfitCents: t.profitCents,
        postoCostsCents: t.fixedCents + t.expensesCents + t.feesCents,
        totalProfitCents: total.operatingProfitCents,
        totalResultCents: total.resultCents,
      },
      targetsFor(kpiRows, month),
    );
    return {
      ...summary,
      products: summary.products.map((p, i) => ({ ...p, ...products[i] })),
      coverage,
      insights,
      accounts,
      total,
      kpis,
      canEdit: WRITERS.includes(s.role),
    };
  }),
});

export const costsRouter = router({
  /** Months that have data, newest first, for the month list of the Resumo geral. */
  months: readProcedure.query(async ({ ctx }) => {
    const s = scope(ctx);
    const database = await db();
    const current = monthKey(localDateKey(new Date(), s.timeZone));
    const [fuel, expenses, accounts, fixed] = await Promise.all([
      database
        .select({ first: sql<Date | null>`min(${businessFuelReadings.measuredAt})`, last: sql<Date | null>`max(${businessFuelReadings.measuredAt})` })
        .from(businessFuelReadings)
        .where(and(where(s, businessFuelReadings), eq(businessFuelReadings.kind, "interval"))),
      database
        .selectDistinct({ month: sql<string>`date_format(${businessExpenses.expenseDate}, '%Y-%m')` })
        .from(businessExpenses)
        .where(and(where(s, businessExpenses), isNull(businessExpenses.canceledAt))),
      database.selectDistinct({ month: businessAccountMonths.month }).from(businessAccountMonths).where(where(s, businessAccountMonths)),
      database
        .select({ startMonth: businessFixedCosts.startMonth, endMonth: businessFixedCosts.endMonth })
        .from(businessFixedCosts)
        .where(where(s, businessFixedCosts)),
    ]);
    // Fuel: every month between the first and the last sale (readings happen every shift).
    const fuelMonths: string[] = [];
    const first = fuel[0]?.first ? monthKey(localDateKey(new Date(fuel[0].first), s.timeZone)) : null;
    const last = fuel[0]?.last ? monthKey(localDateKey(new Date(fuel[0].last), s.timeZone)) : null;
    for (let month = first; month && last && month <= last && fuelMonths.length < 240; month = shiftMonth(month, 1)) fuelMonths.push(month);
    const months = monthsWithData({
      current,
      fuelMonths,
      expenseMonths: expenses.map((row) => row.month),
      accountMonths: accounts.map((row) => row.month),
      fixedRanges: fixed.filter((row) => row.endMonth === null || row.endMonth >= row.startMonth),
    });
    return { current, months };
  }),

  /** Everything the Despesas screen shows for a month. */
  overview: readProcedure.input(z.object({ month: MONTH })).query(async ({ ctx, input }) => {
    const s = scope(ctx);
    const database = await db();
    const monthStart = `${input.month}-01`;
    const nextMonth = `${shiftMonth(input.month, 1)}-01`;
    const [rates, fixed, expenses, users] = await Promise.all([
      database
        .select()
        .from(businessPaymentFeeRates)
        .where(where(s, businessPaymentFeeRates))
        .orderBy(desc(businessPaymentFeeRates.effectiveFrom), desc(businessPaymentFeeRates.id)),
      database.select().from(businessFixedCosts).where(where(s, businessFixedCosts)).orderBy(asc(businessFixedCosts.category), asc(businessFixedCosts.id)),
      database
        .select()
        .from(businessExpenses)
        .where(and(where(s, businessExpenses), gte(businessExpenses.expenseDate, monthStart), lt(businessExpenses.expenseDate, nextMonth)))
        .orderBy(desc(businessExpenses.expenseDate), desc(businessExpenses.id)),
      database.select({ id: businessUsers.id, name: businessUsers.name }).from(businessUsers),
    ]);
    const nameOf = new Map(users.map((user) => [user.id, user.name]));
    const currentRates = Object.fromEntries(
      FEE_METHODS.map((method) => {
        const rate = rates.find((row) => row.paymentMethod === method);
        return [method, rate ? { basisPoints: rate.basisPoints, effectiveFrom: rate.effectiveFrom } : null];
      }),
    ) as Record<FeeMethod, { basisPoints: number; effectiveFrom: string } | null>;
    return {
      month: input.month,
      canEdit: WRITERS.includes(s.role),
      feeRates: currentRates,
      fixedCosts: fixed.map((cost) => ({
        id: cost.id,
        category: cost.category,
        description: cost.description,
        monthlyAmountCents: cost.monthlyAmountCents,
        startMonth: cost.startMonth,
        endMonth: cost.endMonth,
        activeInMonth: cost.startMonth <= input.month && (cost.endMonth === null || cost.endMonth >= input.month),
      })),
      expenses: expenses.map((expense) => ({
        id: expense.id,
        date: expense.expenseDate,
        category: expense.category,
        description: expense.description,
        amountCents: expense.amountCents,
        author: nameOf.get(expense.createdBy) ?? "Conta não disponível",
        canceled: expense.canceledAt !== null,
        cancelReason: expense.cancelReason,
      })),
    };
  }),

  setFeeRate: writeProcedure
    .input(z.object({ method: z.enum(["pix", "debito", "credito"]), percent: z.string().max(10), effectiveFrom: DATE }))
    .mutation(async ({ ctx, input }) => {
      const s = scope(ctx);
      const [row] = await (await db())
        .insert(businessPaymentFeeRates)
        .values({
          organizationId: s.organizationId,
          locationId: s.locationId,
          paymentMethod: input.method,
          basisPoints: percentToBasisPoints(input.percent),
          effectiveFrom: input.effectiveFrom,
          createdBy: s.actorId,
        })
        .$returningId();
      await audit(s, "costs.fee_rate.set", row.id);
      return { id: row.id };
    }),

  addFixedCost: writeProcedure
    .input(
      z.object({
        category: CATEGORY,
        description: z.string().trim().min(3).max(200),
        monthlyAmount: z.string().max(32),
        startMonth: MONTH,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const s = scope(ctx);
      const [row] = await (await db())
        .insert(businessFixedCosts)
        .values({
          organizationId: s.organizationId,
          locationId: s.locationId,
          category: input.category,
          description: input.description,
          monthlyAmountCents: money(input.monthlyAmount),
          startMonth: input.startMonth,
          createdBy: s.actorId,
        })
        .$returningId();
      await audit(s, "costs.fixed.created", row.id);
      return { id: row.id };
    }),

  /**
   * New monthly amount from `fromMonth` on. The current line stops the month before (a line that
   * would only start in `fromMonth` stops before its start, so it never counts) and a new line with
   * the same category and description starts in `fromMonth`. Both stay in the history.
   */
  changeFixedCost: writeProcedure
    .input(z.object({ id: z.number().int().positive(), monthlyAmount: z.string().max(32), fromMonth: MONTH }))
    .mutation(async ({ ctx, input }) => {
      const s = scope(ctx);
      const amount = money(input.monthlyAmount);
      const database = await db();
      return database.transaction(async (tx) => {
        const [cost] = await tx
          .select()
          .from(businessFixedCosts)
          .where(and(where(s, businessFixedCosts), eq(businessFixedCosts.id, input.id)))
          .limit(1);
        if (!cost) throw new TRPCError({ code: "NOT_FOUND", message: "Custo fixo não encontrado." });
        if (cost.endMonth !== null) throw new TRPCError({ code: "CONFLICT", message: "Este custo fixo já foi encerrado." });
        if (input.fromMonth < cost.startMonth) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "O novo valor não pode valer antes do início desta linha." });
        }
        if (amount === cost.monthlyAmountCents) throw new TRPCError({ code: "BAD_REQUEST", message: "O valor informado é igual ao atual." });
        const ended = await tx
          .update(businessFixedCosts)
          .set({ endMonth: shiftMonth(input.fromMonth, -1), endedBy: s.actorId })
          .where(and(where(s, businessFixedCosts), eq(businessFixedCosts.id, input.id), isNull(businessFixedCosts.endMonth)));
        if ((ended[0] as { affectedRows?: number }).affectedRows !== 1) {
          throw new TRPCError({ code: "CONFLICT", message: "Esta linha foi alterada por outra pessoa. Atualize a tela." });
        }
        const [row] = await tx
          .insert(businessFixedCosts)
          .values({
            organizationId: s.organizationId,
            locationId: s.locationId,
            category: cost.category,
            description: cost.description,
            monthlyAmountCents: amount,
            startMonth: input.fromMonth,
            createdBy: s.actorId,
          })
          .$returningId();
        await tx.insert(businessAudit).values([
          { organizationId: s.organizationId, locationId: s.locationId, actorUserId: s.actorId, event: "costs.fixed.ended", targetId: cost.id },
          { organizationId: s.organizationId, locationId: s.locationId, actorUserId: s.actorId, event: "costs.fixed.changed", targetId: row.id },
        ]);
        return { id: row.id };
      });
    }),

  /** Target of a KPI from `fromMonth` on; earlier months keep their target. */
  setKpiTarget: writeProcedure
    .input(z.object({ kpi: z.string().max(32).refine(isKpiKey, "Indicador inválido."), value: z.string().max(32), fromMonth: MONTH }))
    .mutation(async ({ ctx, input }) => {
      const s = scope(ctx);
      let value: bigint;
      try {
        value = parseKpiValue(input.kpi, input.value);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Meta inválida." });
      }
      const [row] = await (await db())
        .insert(businessKpiTargets)
        .values({ organizationId: s.organizationId, locationId: s.locationId, kpi: input.kpi, value, effectiveMonth: input.fromMonth, createdBy: s.actorId })
        .$returningId();
      await audit(s, "kpi.target.set", row.id);
      return { id: row.id };
    }),

  /** Sales and product cost of a separate account for a closed month (a correction is a new entry). */
  recordAccountMonth: writeProcedure
    .input(
      z.object({
        account: z.string().max(32).refine(isAccountKey, "Conta inválida."),
        month: MONTH,
        sales: z.string().max(32),
        cost: z.string().max(32),
        note: z.string().trim().max(200).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const s = scope(ctx);
      if (input.month > monthKey(localDateKey(new Date(), s.timeZone))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "O mês não pode ser futuro." });
      }
      const [row] = await (await db())
        .insert(businessAccountMonths)
        .values({
          organizationId: s.organizationId,
          locationId: s.locationId,
          account: input.account,
          month: input.month,
          salesCents: money(input.sales),
          costCents: money(input.cost),
          note: input.note || null,
          createdBy: s.actorId,
        })
        .$returningId();
      await audit(s, "accounts.month.recorded", row.id);
      return { id: row.id };
    }),

  /** Stops a fixed cost after `endMonth`; past months keep it. */
  endFixedCost: writeProcedure
    .input(z.object({ id: z.number().int().positive(), endMonth: MONTH }))
    .mutation(async ({ ctx, input }) => {
      const s = scope(ctx);
      const database = await db();
      const [cost] = await database
        .select()
        .from(businessFixedCosts)
        .where(and(where(s, businessFixedCosts), eq(businessFixedCosts.id, input.id)))
        .limit(1);
      if (!cost) throw new TRPCError({ code: "NOT_FOUND", message: "Custo fixo não encontrado." });
      if (cost.endMonth !== null) throw new TRPCError({ code: "CONFLICT", message: "Este custo fixo já foi encerrado." });
      if (input.endMonth < cost.startMonth) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "O último mês não pode ser anterior ao início." });
      }
      await database
        .update(businessFixedCosts)
        .set({ endMonth: input.endMonth, endedBy: s.actorId })
        .where(and(where(s, businessFixedCosts), eq(businessFixedCosts.id, input.id), isNull(businessFixedCosts.endMonth)));
      await audit(s, "costs.fixed.ended", input.id);
      return { id: input.id };
    }),

  addExpense: writeProcedure
    .input(
      z.object({
        date: DATE,
        category: CATEGORY,
        description: z.string().trim().min(3).max(200),
        amount: z.string().max(32),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const s = scope(ctx);
      if (input.date > localDateKey(new Date(), s.timeZone)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A despesa não pode ter data futura." });
      }
      const [row] = await (await db())
        .insert(businessExpenses)
        .values({
          organizationId: s.organizationId,
          locationId: s.locationId,
          expenseDate: input.date,
          category: input.category,
          description: input.description,
          amountCents: money(input.amount),
          createdBy: s.actorId,
        })
        .$returningId();
      await audit(s, "costs.expense.created", row.id);
      return { id: row.id };
    }),

  /** Cancels an expense registered by mistake; the record stays in the history. */
  cancelExpense: writeProcedure
    .input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(3).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const s = scope(ctx);
      const database = await db();
      const [result] = await database
        .update(businessExpenses)
        .set({ canceledAt: new Date(), canceledBy: s.actorId, cancelReason: input.reason })
        .where(and(where(s, businessExpenses), eq(businessExpenses.id, input.id), isNull(businessExpenses.canceledAt)));
      if (!(result as { affectedRows?: number }).affectedRows) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Despesa não encontrada ou já cancelada." });
      }
      await audit(s, "costs.expense.canceled", input.id);
      return { id: input.id };
    }),
});
