/**
 * Demonstration data for the separate DEMO deployment (DEMO_MODE=true). Never runs against
 * a database that already has an organization, so it cannot touch real station data.
 *
 * Every record goes through the same services the screens use, in chronological order, so
 * ledgers, average costs, cash revisions and audit trails stay consistent. Cash services get
 * a simulated clock; fuel services accept past event timestamps by design.
 */
import { randomUUID } from "node:crypto";
import { like } from "drizzle-orm";
import { businessAccountMonths, businessExpenses, businessKpiTargets, businessFixedCosts, businessPaymentFeeRates, businessUsers } from "../drizzle/schema";
import { loadDemoProfile } from "./demo-profile";
import { applyMovingAverageDelta, litersAtPriceToCents, type MovingAverageState } from "../lib/business/fuel-domain";
import { DEMO_ACCOUNTS, DEMO_EMAIL_DOMAIN, DEMO_PASSWORD } from "../shared/demo";
import { hashPassword } from "./auth/security";
import { getDb } from "./db";
import { getScheduleForDate } from "../lib/station-calendar";
import { acceptInvitation, bootstrap, createInvitation, issueSession, organizationExists, resolveSession } from "./auth/service";
import { serviceWithDatabase as cashOpenService } from "./modules/cash-service";
import { serviceWithDatabase as cashMovementService } from "./modules/cash-movement-service";
import { serviceWithDatabase as cashClosingService } from "./modules/cash-closing-service";
import {
  createFuelNozzle,
  createFuelPrice,
  createFuelProduct,
  createFuelPump,
  createFuelReceipt,
  createFuelTank,
  recordFuelBaseline,
  recordFuelInterval,
  recordFuelTankMeasurement,
} from "./modules/fuel-service";

const FUEL_DAYS = 365;
/** Monthly demand profile (January first): weaker February, stronger December. */
const SEASON = [0.94, 0.88, 0.97, 0.98, 1.0, 0.97, 1.04, 1.02, 0.99, 1.01, 1.03, 1.12];
/** Average day factor over a week (Fri 1,08 · Sat 1,05 · Sun 0,65) and over the year. */
const WEEK_MEAN = (4 + 1.08 + 1.05 + 0.65) / 7;
const SEASON_MEAN = SEASON.reduce((a, b) => a + b, 0) / SEASON.length;
const DAYS_PER_MONTH = 365.25 / 12;
const CASH_DAYS = 45;
const DOMAIN = DEMO_EMAIL_DOMAIN;

/** Deterministic PRNG so every demo database looks the same. */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = rng(20261115);
const between = (min: number, max: number) => min + (max - min) * random();
const int = (min: number, max: number) => Math.round(between(min, max));

const toLiters = (milli: bigint) => `${milli / 1000n}.${(milli % 1000n).toString().padStart(3, "0")}`;
const money = (cents: number) => `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
/** Bauru has no daylight saving time since 2019: local time is UTC-3. */
const at = (date: string, time: string) => new Date(`${date}T${time}:00-03:00`);
const addMinutes = (date: Date, minutes: number) => new Date(date.getTime() + minutes * 60_000);
function localDate(instant: Date) {
  return new Date(instant.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}
function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function lastDayOf(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}
/** Demand of a day relative to an average day: season, Friday/Saturday peaks, short Sundays. */
function dayFactorOf(date: string, kind: string) {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const weekdayFactor = weekday === 5 ? 1.08 : weekday === 6 ? 1.05 : 1;
  return (kind === "normal" ? 1 : 0.65) * SEASON[Number(date.slice(5, 7)) - 1] * weekdayFactor;
}

type Log = (line: string) => void;

/**
 * The verified Bauru calendar starts in 2026. Demo history older than that uses the same
 * weekday schedule without holidays (only fuel readings happen there, never cash turns).
 */
function scheduleFor(date: string) {
  if (Number(date.slice(0, 4)) >= 2026) return getScheduleForDate(date);
  const sunday = new Date(`${date}T12:00:00Z`).getUTCDay() === 0;
  const shifts = sunday
    ? [
        { id: "turno-1" as const, label: "Turno 1", start: "07:00", end: "13:00" },
        { id: "turno-2" as const, label: "Turno 2", start: "13:00", end: "19:00" },
      ]
    : [
        { id: "turno-1" as const, label: "Turno 1", start: "06:00", end: "14:00" },
        { id: "turno-2" as const, label: "Turno 2", start: "14:00", end: "22:00" },
      ];
  return { kind: sunday ? ("domingo" as const) : ("normal" as const), shifts };
}

export async function seedDemo(log: Log = console.log) {
  if (process.env.DEMO_MODE !== "true") {
    throw new Error("seed-demo só roda com DEMO_MODE=true (ambiente de demonstração).");
  }
  if (await organizationExists()) {
    throw new Error("Este banco já tem uma empresa. A demonstração só é criada em banco vazio.");
  }
  const password = DEMO_PASSWORD;
  const profile = loadDemoProfile();
  log(`Perfil: ${profile.source}`);
  const now = new Date();
  const today = localDate(now);

  // People ---------------------------------------------------------------------------------
  const owner = await bootstrap({
    organizationName: "Posto Exemplo Ltda (DEMO)",
    locationName: "Posto Exemplo · Bauru",
    ownerName: "Flávio Rinaldi",
    email: `proprietario@${DOMAIN}`,
    password,
  });
  const { organizationId, locationId } = owner;
  const people: Record<string, number> = { owner: owner.userId };
  for (const [key, role, name] of [
    ["manager", "manager", "Bruno Gerente"],
    ["cashier", "cashier", "Carla Caixa"],
    ["attendant", "attendant", "Diego Frentista"],
    ["finance", "finance_viewer", "Elisa Financeiro"],
  ] as const) {
    const token = await createInvitation(owner.userId, organizationId, locationId, `${key}@${DOMAIN}`, role);
    const userId = await acceptInvitation(token, name, password);
    if (!userId) throw new Error(`Falha ao criar ${name}.`);
    people[key] = userId;
  }
  const fuelScope = (actorId: number) => ({ organizationId, locationId, actorId });
  async function cashScope(actorId: number) {
    const issued = await issueSession(actorId);
    const resolved = issued ? await resolveSession(issued.token) : null;
    if (!resolved) throw new Error("Falha ao criar sessão de demonstração.");
    return { organizationId, locationId, actorId, sessionId: resolved.session.id };
  }
  log("Equipe criada.");

  // Station structure -----------------------------------------------------------------------
  const manager = fuelScope(people.manager);
  // Volumes, prices and margins come from the profile; prices and margins drift month to month
  // around those averages, so the yearly figures stay on the profile.
  const products = profile.products.map((product) => {
    const daily = product.litersMonth / DAYS_PER_MONTH;
    const capacity = Math.max(20_000, Math.ceil((daily * 9) / 5_000) * 5_000);
    return {
      code: product.code,
      name: product.name,
      price: product.priceCents,
      margin: product.marginCents,
      capacity,
      start: Math.round(capacity * 0.7),
      daily: daily / (WEEK_MEAN * SEASON_MEAN),
      load: Math.round((capacity * 0.5) / 1_000) * 1_000,
    };
  });
  const prices = products.map((product) => product.price);
  const costs = products.map((product) => product.price - product.margin);
  const tanks: { id: number; productIndex: number; theoretical: bigint }[] = [];
  const productIds: number[] = [];
  for (const [index, product] of products.entries()) {
    const { id } = await createFuelProduct(manager, { code: product.code, name: product.name });
    productIds.push(id);
    const tank = await createFuelTank(manager, {
      productId: id,
      code: `T${index + 1}`,
      name: `Tanque ${index + 1} · ${product.name}`,
      capacityLiters: `${product.capacity}.000`,
    });
    tanks.push({ id: tank.id, productIndex: index, theoretical: 0n });
  }
  const pumps = [
    (await createFuelPump(manager, { code: "B1", name: "Bomba 1" })).id,
    (await createFuelPump(manager, { code: "B2", name: "Bomba 2" })).id,
  ];
  // [pump, product index, share of the product's daily volume]
  const layout: [number, number, number][] = [
    [0, 0, 0.5],
    [0, 1, 0.5],
    [1, 0, 0.5],
    [1, 1, 0.5],
    [1, 2, 1],
  ];
  const nozzles: { id: number; productIndex: number; tankIndex: number; share: number; counter: bigint }[] = [];
  for (const [index, [pumpIndex, productIndex, share]] of layout.entries()) {
    const { id } = await createFuelNozzle(manager, {
      pumpId: pumps[pumpIndex],
      tankId: tanks[productIndex].id,
      productId: productIds[productIndex],
      code: `${index + 1}`,
      name: `Bico ${index + 1}`,
    });
    nozzles.push({ id, productIndex, tankIndex: productIndex, share, counter: BigInt(int(150_000, 900_000)) * 1000n });
  }
  log("Pista cadastrada: 3 combustíveis, 3 tanques, 2 bombas, 5 bicos.");
  // With a past closed month the demo holds that month only: the station opens the day before
  // (prices, loads, meter baselines) and sells from the 1st to the last day. Otherwise it holds
  // the last FUEL_DAYS days up to now.
  const closedStart = profile.closedMonth ? `${profile.closedMonth.month}-01` : null;
  const onlyClosed = closedStart !== null && lastDayOf(profile.closedMonth!.month) < today;
  const firstDay = onlyClosed ? shiftDate(closedStart!, -1) : shiftDate(today, -FUEL_DAYS);
  const lastDate = onlyClosed ? lastDayOf(profile.closedMonth!.month) : today;
  const salesFrom = onlyClosed ? closedStart! : firstDay;

  // Closed month: the station's own monthly report, reproduced to the milliliter and the cent.
  // Its readings are planned up front (random day-to-day shape, exact totals). Sales run at two
  // prices one cent apart, switching mid-month, so liters × price add up to the reported sales.
  // Deliveries are priced so the moving average cost of what is sold adds up to the reported
  // cost, and a last delivery before the final shift closes the remaining cents.
  type ClosedPlan = {
    liters: bigint;
    revenue: bigint;
    cost: bigint;
    lowPrice: number;
    costPerLiter: number;
    /** First slot sold at lowPrice + 1. */
    switchSlot: number;
    sold: bigint;
    revenueSoFar: bigint;
    costSoFar: bigint;
  };
  const closedSlots: string[] = [];
  const closedSlotIndex = new Map<string, number>();
  const closedMilli = new Map<string, bigint>();
  const closedPlans = new Map<number, ClosedPlan>();
  let beforeClosed = "";
  const closedMonth = profile.closedMonth;
  if (closedMonth) {
    const monthStart = `${closedMonth.month}-01`;
    const monthEnd = lastDayOf(closedMonth.month);
    if (monthStart <= firstDay || monthEnd >= today) {
      log(`  Mês fechado ${closedMonth.month} fora do período da demonstração: seguem as médias.`);
    } else {
      const previous = shiftDate(monthStart, -1);
      beforeClosed = `${previous}|${scheduleFor(previous).shifts.at(-1)!.id}`;
      const weights = new Map<number, { key: string; slot: number; weight: bigint }[]>();
      for (let date = monthStart; date <= monthEnd; date = shiftDate(date, 1)) {
        const schedule = scheduleFor(date);
        for (const shift of schedule.shifts) {
          const slot = closedSlots.length;
          const key = `${date}|${shift.id}`;
          closedSlots.push(key);
          closedSlotIndex.set(key, slot);
          for (const [index, [, productIndex, share]] of layout.entries()) {
            const liters = products[productIndex].daily * share * 0.5 * dayFactorOf(date, schedule.kind) * between(0.85, 1.15);
            const list = weights.get(productIndex) ?? [];
            weights.set(productIndex, list);
            list.push({ key: `${key}|${index}`, slot, weight: BigInt(Math.max(1, Math.round(liters * 1000))) });
          }
        }
      }
      for (const target of closedMonth.products) {
        const index = products.findIndex((product) => product.code === target.code);
        const list = weights.get(index) ?? [];
        const liters = BigInt(target.liters.replace(".", ""));
        const revenue = BigInt(target.revenueCents);
        const lowPrice = Number((revenue * 1000n) / liters);
        const highLiters = revenue * 1000n - BigInt(lowPrice) * liters;
        const total = list.reduce((sum, reading) => sum + reading.weight, 0n);
        let switchSlot = closedSlots.length;
        let bestGap = -1n;
        let tail = 0n;
        for (let slot = closedSlots.length - 1; slot >= 1 && highLiters > 0n; slot -= 1) {
          for (const reading of list) if (reading.slot === slot) tail += reading.weight;
          const diff = (tail * liters) / total - highLiters;
          const gap = diff < 0n ? -diff : diff;
          if (bestGap < 0n || gap < bestGap) {
            bestGap = gap;
            switchSlot = slot;
          }
        }
        const low = list.filter((reading) => reading.slot < switchSlot);
        const high = list.filter((reading) => reading.slot >= switchSlot);
        const spread = (group: typeof list, amount: bigint) => {
          const weight = group.reduce((sum, reading) => sum + reading.weight, 0n);
          let left = amount;
          group.forEach((reading, position) => {
            const milli = position === group.length - 1 ? left : (amount * reading.weight) / weight;
            left -= milli;
            closedMilli.set(reading.key, milli);
          });
        };
        spread(low, liters - highLiters);
        if (high.length) spread(high, highLiters);
        // Each reading rounds to the cent; moving a few milliliters between the last reading at
        // the low price and the first at the high price absorbs that rounding.
        const revenueOf = (reading: (typeof list)[number], milli: bigint) =>
          BigInt(litersAtPriceToCents(milli, reading.slot < switchSlot ? lowPrice : lowPrice + 1));
        const planned = list.reduce((sum, reading) => sum + revenueOf(reading, closedMilli.get(reading.key)!), 0n);
        if (planned !== revenue) {
          const a = low.at(-1);
          const b = high[0];
          if (!a || !b) throw new Error(`Não foi possível fechar a venda exata de ${target.code}.`);
          const ma = closedMilli.get(a.key)!;
          const mb = closedMilli.get(b.key)!;
          const rest = planned - revenueOf(a, ma) - revenueOf(b, mb);
          let found = false;
          for (let step = 1n; step <= 200_000n && !found; step += 1n) {
            for (const delta of [step, -step]) {
              const na = ma - delta;
              const nb = mb + delta;
              if (na <= 0n || nb <= 0n || rest + revenueOf(a, na) + revenueOf(b, nb) !== revenue) continue;
              closedMilli.set(a.key, na);
              closedMilli.set(b.key, nb);
              found = true;
              break;
            }
          }
          if (!found) throw new Error(`Não foi possível fechar a venda exata de ${target.code}.`);
        }
        closedPlans.set(index, {
          liters,
          revenue,
          cost: BigInt(target.costCents),
          lowPrice,
          costPerLiter: (target.costCents * 1000) / Number(liters),
          switchSlot,
          sold: 0n,
          revenueSoFar: 0n,
          costSoFar: 0n,
        });
      }
      log(`  Mês fechado ${closedMonth.month}: ${closedSlots.length} turnos com os totais do relatório do posto.`);
    }
  }

  // Opening day: prices, first loads and meter baselines --------------------------------------
  if (onlyClosed) {
    // No sales on the opening day, so the closed month's low price is the opening price.
    for (const [index, plan] of closedPlans) {
      prices[index] = plan.lowPrice;
      costs[index] = Math.round(plan.costPerLiter);
    }
  }
  const start = at(firstDay, "05:00");
  for (const [index, product] of products.entries()) {
    await createFuelPrice(manager, {
      productId: productIds[index],
      price: money(prices[index]),
      effectiveAt: start.toISOString(),
    });
  }
  const suppliers = ["Distribuidora Rota Paulista (DEMO)", "Combustíveis Interior SP (DEMO)"];
  let documentNumber = 48_210;
  /** Mirror of each product's moving average cost, checked against every service result. */
  const ledgers: MovingAverageState[] = products.map(() => ({ quantityMilliLiters: "0", inventoryValueCents: "0", costKnown: true }));
  async function receive(tankIndex: number, liters: number, when: Date, cost = Math.round(costs[tankIndex] * between(0.98, 1.02))) {
    const quantity = BigInt(liters) * 1000n;
    const result = await createFuelReceipt(manager, {
      productId: productIds[tankIndex],
      tankId: tanks[tankIndex].id,
      supplier: suppliers[tankIndex % 2],
      documentReference: `NF ${documentNumber++}`,
      quantityLiters: toLiters(quantity),
      unitCostPerLiter: money(cost),
      receivedAt: when.toISOString(),
    });
    tanks[tankIndex].theoretical += quantity;
    ledgers[tankIndex] = applyMovingAverageDelta(ledgers[tankIndex], quantity, result.totalCostCents).state;
  }
  /** Unit cost of a delivery that brings the average to what the rest of the closed month needs. */
  function steerCost(index: number, plan: ClosedPlan, liters: number) {
    const remaining = plan.liters - plan.sold;
    if (remaining <= 0n) return undefined;
    const stock = Number(ledgers[index].quantityMilliLiters);
    const value = Number(ledgers[index].inventoryValueCents ?? "0");
    const perMilli = Number(plan.cost - plan.costSoFar) / Number(remaining);
    const unit = Math.round((perMilli * (stock + liters * 1000) - value) / liters);
    return Math.min(Math.round(plan.costPerLiter * 1.15), Math.max(Math.round(plan.costPerLiter * 0.85), unit));
  }
  /**
   * Last delivery of the closed month, before its final shift. For each volume it finds the
   * inventory value whose final issues cost exactly what the month still needs, then writes that
   * value as one or two whole-liter invoices a few cents apart.
   */
  async function closeCost(index: number, plan: ClosedPlan, when: Date) {
    const lastSlot = closedSlots[closedSlots.length - 1];
    const finals = nozzles.flatMap((nozzle, n) => (nozzle.productIndex === index ? [closedMilli.get(`${lastSlot}|${n}`) ?? 0n] : [])).filter((milli) => milli > 0n);
    const sold = finals.reduce((sum, milli) => sum + milli, 0n);
    const need = plan.cost - plan.costSoFar;
    const ledger = ledgers[index];
    const stock = BigInt(ledger.quantityMilliLiters);
    const value = BigInt(ledger.inventoryValueCents ?? "0");
    const room = Number((BigInt(products[index].capacity) * 1000n - stock) / 1000n) - 500;
    const top = Math.min(room, products[index].load);
    const issuedFor = (quantity: bigint, worth: bigint) => {
      let state: MovingAverageState = { quantityMilliLiters: quantity.toString(), inventoryValueCents: worth.toString(), costKnown: true };
      let total = 0n;
      for (const milli of finals) {
        const issued = applyMovingAverageDelta(state, -milli, null);
        total += issued.issueCostCents ?? 0n;
        state = issued.state;
      }
      return total;
    };
    const lowest = BigInt(Math.round(plan.costPerLiter * 0.85));
    const highest = BigInt(Math.round(plan.costPerLiter * 1.15));
    for (let liters = top; liters >= 1_000 && sold > 0n; liters -= 1) {
      const volume = BigInt(liters);
      const quantity = stock + volume * 1000n;
      const center = (need * quantity) / sold;
      let low = center - 100_000n;
      let high = center + 100_000n;
      if (low < 0n || issuedFor(quantity, low) >= need || issuedFor(quantity, high) < need) continue;
      while (high - low > 1n) {
        const middle = (low + high) / 2n;
        if (issuedFor(quantity, middle) < need) low = middle;
        else high = middle;
      }
      if (issuedFor(quantity, high) !== need) continue;
      const extra = high - value;
      if (extra <= 0n) continue;
      const unit = extra / volume;
      const rest = extra % volume;
      // (volume − b) liters at base and b liters at base + d add up to exactly `extra`.
      for (const d of [1n, 2n, 3n]) {
        for (let k = 0n; k < d; k += 1n) {
          const share = k * volume + rest;
          if (share % d !== 0n) continue;
          const b = share / d;
          const base = unit - k;
          if (base < lowest || base + d > highest) continue;
          if (b !== 0n && (b < 500n || volume - b < 500n)) continue;
          await receive(index, Number(volume - b), when, Number(base));
          if (b > 0n) await receive(index, Number(b), addMinutes(when, 1), Number(base + d));
          return;
        }
      }
    }
    log(`  Aviso: não foi possível fechar o custo exato de ${products[index].code}; entrega comum.`);
    if (top > 1_000) await receive(index, top, when);
  }
  for (const [index, product] of products.entries()) {
    await receive(index, product.start, addMinutes(start, 5 + index));
  }
  const attendant = fuelScope(people.attendant);
  for (const nozzle of nozzles) {
    await recordFuelBaseline(attendant, {
      nozzleId: nozzle.id,
      counterLiters: toLiters(nozzle.counter),
      measuredAt: addMinutes(start, 20).toISOString(),
    });
  }
  log(`Abertura da demonstração em ${firstDay}: preços, cargas iniciais e encerrantes.`);

  // Day by day -------------------------------------------------------------------------------
  let readings = 0;
  let priceChanges = 0;
  /** Estimated fuel revenue per `date|shift`, so the demo cash register matches the pista. */
  const shiftRevenue = new Map<string, number>();
  for (let day = 0; shiftDate(firstDay, day) <= lastDate; day += 1) {
    const date = shiftDate(firstDay, day);
    const schedule = scheduleFor(date);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();

    // Weekly physical measurement on Mondays, before the station opens.
    if (weekday === 1 && day > 0) {
      for (const tank of tanks) {
        const differenceMilli = BigInt(int(-45, 12)) * 1000n;
        const measured = tank.theoretical + differenceMilli;
        await recordFuelTankMeasurement(attendant, {
          tankId: tank.id,
          expectedTheoreticalLiters: toLiters(tank.theoretical),
          measuredLiters: toLiters(measured),
          measuredAt: at(date, "05:40").toISOString(),
          reason:
            differenceMilli === 0n
              ? undefined
              : "Medição com régua antes da abertura; diferença registrada para análise (DEMO).",
        });
      }
    }

    for (const shift of schedule.shifts) {
      const end = at(date, shift.end);
      if (date < salesFrom || end.getTime() > now.getTime() - 60_000) continue;
      const dayFactor = dayFactorOf(date, schedule.kind);
      const slotKey = `${date}|${shift.id}`;
      const slot = closedSlotIndex.get(slotKey);

      // Monthly repricing on the 1st. The change takes effect exactly at this shift-end reading,
      // which is the boundary of every nozzle, so no interval crosses two prices.
      if (day > 0 && date.endsWith("-01") && shift.id === "turno-1") {
        for (const index of products.keys()) {
          if (slot !== undefined && closedPlans.has(index)) continue;
          prices[index] = Math.round(products[index].price * between(0.975, 1.025));
          costs[index] = prices[index] - Math.round(products[index].margin * between(0.9, 1.1));
          await createFuelPrice(manager, {
            productId: productIds[index],
            price: money(prices[index]),
            effectiveAt: end.toISOString(),
          });
          priceChanges += 1;
        }
      }
      // Closed month prices: the low one from the last reading before the month, one cent more
      // from the end of the slot before switchSlot.
      for (const [index, plan] of closedPlans) {
        const next = slotKey === beforeClosed ? plan.lowPrice : slot === plan.switchSlot - 1 ? plan.lowPrice + 1 : null;
        if (next === null) continue;
        prices[index] = next;
        costs[index] = Math.round(plan.costPerLiter);
        await createFuelPrice(manager, { productId: productIds[index], price: money(next), effectiveAt: end.toISOString() });
        priceChanges += 1;
      }
      for (const [nozzleIndex, nozzle] of nozzles.entries()) {
        const product = products[nozzle.productIndex];
        const planned = closedMilli.get(`${slotKey}|${nozzleIndex}`);
        const milli = planned ?? BigInt(Math.round(Math.max(0, product.daily * nozzle.share * 0.5 * dayFactor * between(0.85, 1.15)) * 1000));
        const previous = nozzle.counter;
        nozzle.counter += milli;
        tanks[nozzle.tankIndex].theoretical -= milli;
        const result = await recordFuelInterval(attendant, {
          nozzleId: nozzle.id,
          previousCounterLiters: toLiters(previous),
          finalCounterLiters: toLiters(nozzle.counter),
          measuredAt: end.toISOString(),
        });
        readings += 1;
        if (milli > 0n) {
          const issued = applyMovingAverageDelta(ledgers[nozzle.tankIndex], -milli, null);
          if (issued.issueCostCents !== result.costCents) throw new Error("Custo médio da demonstração divergiu do serviço.");
          ledgers[nozzle.tankIndex] = issued.state;
        }
        const plan = planned === undefined ? undefined : closedPlans.get(nozzle.productIndex);
        if (plan) {
          plan.sold += milli;
          plan.revenueSoFar += result.revenueCents;
          plan.costSoFar += result.costCents ?? 0n;
        }
        shiftRevenue.set(slotKey, (shiftRevenue.get(slotKey) ?? 0) + Number(result.revenueCents));
      }
      // Refill a tank when it drops under 40% of its capacity, shortly after the shift.
      for (const [index, tank] of tanks.entries()) {
        const plan = closedPlans.get(index);
        if (plan && slot === closedSlots.length - 2) {
          await closeCost(index, plan, addMinutes(end, 20 + index));
          continue;
        }
        const capacity = BigInt(products[index].capacity) * 1000n;
        if (tank.theoretical * 10n < capacity * 4n) {
          const room = Number((capacity - tank.theoretical) / 1000n);
          const load = Math.min(room - 500, products[index].load);
          const steered = plan && (slot !== undefined || slotKey === beforeClosed) ? steerCost(index, plan, load) : undefined;
          if (load > 1_000) await receive(index, load, addMinutes(end, 20 + index), steered);
        }
      }
    }
  }
  log(`${readings} leituras de bico e ${priceChanges} reajustes de preço registrados.`);
  for (const [index, plan] of closedPlans) {
    const exact = plan.sold === plan.liters && plan.revenueSoFar === plan.revenue && plan.costSoFar === plan.cost;
    log(
      `  ${closedMonth!.month} · ${products[index].name}: ${toLiters(plan.sold)} L, venda R$ ${money(Number(plan.revenueSoFar))}, custo R$ ${money(Number(plan.costSoFar))}${exact ? " (igual ao relatório)" : " (DIFERENTE do relatório)"}`,
    );
  }

  // Operating costs: card fee rates, monthly fixed costs and one-off expenses -----------------
  const database = await getDb();
  if (!database) throw new Error("SERVICE_UNAVAILABLE");
  const scopeIds = { organizationId, locationId, createdBy: people.owner };
  await database.insert(businessPaymentFeeRates).values(
    (["pix", "debito", "credito"] as const).map((paymentMethod) => ({
      ...scopeIds,
      paymentMethod,
      basisPoints: profile.feeBasisPoints[paymentMethod],
      effectiveFrom: firstDay,
    })),
  );
  const startMonth = onlyClosed ? profile.closedMonth!.month : firstDay.slice(0, 7);
  const endMonth = onlyClosed ? profile.closedMonth!.month : null;
  // Recurring lines of the DRE (and other revenue) as monthly fixed amounts spread per day.
  const fixed = [...profile.otherRevenue, ...profile.fixed];
  await database.insert(businessFixedCosts).values(
    fixed.map((line) => ({
      ...scopeIds,
      category: line.category,
      description: line.description,
      monthlyAmountCents: BigInt(line.monthlyCents),
      startMonth,
      endMonth,
    })),
  );
  // Occasional lines (férias, IBAMA, CSLL, IRPJ, seguros…) as a dated expense on the 15th of each
  // month with the monthly average, so every month carries its share.
  const expenses: { expenseDate: string; category: string; description: string; amountCents: bigint }[] = [];
  for (let day = 0; shiftDate(firstDay, day) <= lastDate; day += 1) {
    const date = shiftDate(firstDay, day);
    if (date < `${startMonth}-01` || !date.endsWith("-15")) continue;
    for (const line of profile.occasional) {
      if (line.monthlyCents <= 0) continue;
      expenses.push({ expenseDate: date, category: line.category, description: line.description, amountCents: BigInt(line.monthlyCents) });
    }
  }
  if (expenses.length) await database.insert(businessExpenses).values(expenses.map((expense) => ({ ...scopeIds, ...expense })));
  log(`Custos: ${fixed.length} lançamentos mensais fixos e ${expenses.length} despesas avulsas.`);

  // Separate accounts: one entry per closed month from their own reports. The closed month uses the
  // reported figures; the other months vary a little around them.
  const accountMonths: (typeof businessAccountMonths.$inferInsert)[] = [];
  for (let month = startMonth; month < today.slice(0, 7); month = `${shiftDate(`${month}-28`, 7).slice(0, 7)}`) {
    if (`${month}-01` < firstDay) continue;
    for (const line of profile.accounts ?? []) {
      const exact = month === profile.closedMonth?.month;
      const factor = exact ? 1 : between(0.92, 1.08);
      const margin = exact ? 1 : between(0.97, 1.03);
      const sales = Math.round(line.salesCents * factor);
      const cost = Math.min(sales, Math.round(line.costCents * factor * margin));
      accountMonths.push({ ...scopeIds, account: line.account, month, salesCents: BigInt(sales), costCents: BigInt(cost), note: "Relatório do mês (DEMO)" });
    }
  }
  if (accountMonths.length) await database.insert(businessAccountMonths).values(accountMonths);
  log(`Contas separadas: ${accountMonths.length} meses lançados.`);

  // KPI targets from the profile's own averages, so the demo opens with every KPI judged.
  const litersMonth = profile.products.reduce((sum, product) => sum + product.litersMonth, 0);
  const grossMonth = profile.products.reduce((sum, product) => sum + product.litersMonth * product.marginCents, 0);
  const isFinancing = (line: { category: string }) => line.category.startsWith("financ.");
  const financingMonth = profile.fixed.filter(isFinancing).reduce((sum, line) => sum + line.monthlyCents, 0);
  const postoCosts =
    profile.fixed.filter((line) => !isFinancing(line)).reduce((sum, line) => sum + line.monthlyCents, 0) +
    profile.occasional.reduce((sum, line) => sum + line.monthlyCents, 0);
  const otherRevenue = profile.otherRevenue.reduce((sum, line) => sum + line.monthlyCents, 0);
  const accountsProfit = (profile.accounts ?? []).reduce((sum, line) => sum + line.salesCents - line.costCents, 0);
  const postoProfit = grossMonth + otherRevenue - postoCosts;
  const round = (value: number, step: number) => Math.round(value / step) * step;
  const targets: [string, number][] = [
    ["lucro_total", round((postoProfit + accountsProfit) * 1.05, 100_000)],
    ["resultado_total", round((postoProfit + accountsProfit) * 1.05 - financingMonth, 100_000)],
    ["litros_dia", round((litersMonth / DAYS_PER_MONTH) * 1.05, 100) * 1000],
    ["margem_litro", Math.round(grossMonth / litersMonth)],
    ["lucro_litro", Math.round((postoProfit * 1.05) / litersMonth)],
    ["despesas_posto", round(postoCosts, 100_000)],
  ];
  await database.insert(businessKpiTargets).values(
    targets.filter(([, value]) => value > 0).map(([kpi, value]) => ({ ...scopeIds, kpi, value: BigInt(value), effectiveMonth: startMonth })),
  );
  log(`Metas de KPI: ${targets.length} definidas.`);

  // Cash: the closed month (or the last CASH_DAYS days), every shift opened, moved and closed ---------------------------
  const cashier = await cashScope(people.cashier);
  const managerCash = await cashScope(people.manager);
  let turns = 0;
  let movementsTotal = 0;
  const cashDates = onlyClosed
    ? Array.from({ length: Number(lastDate.slice(8, 10)) }, (_, index) => shiftDate(closedStart!, index))
    : Array.from({ length: CASH_DAYS + 1 }, (_, index) => shiftDate(today, index - CASH_DAYS));
  for (const date of cashDates) {
    for (const shift of getScheduleForDate(date).shifts) {
      const shiftStart = at(date, shift.start);
      const shiftEnd = at(date, shift.end);
      if (shiftStart.getTime() > now.getTime() - 5 * 60_000) continue;
      const current = shiftEnd.getTime() > now.getTime();
      let clock = addMinutes(shiftStart, 4);
      const tick = () => new Date(clock.getTime());

      const open = await cashOpenService(tick);
      const position = await open.position(cashier);
      const opened = await open.open(cashier, {
        intentId: randomUUID(),
        expectedRevision: position.revision,
        operationDate: position.operationDate,
        shiftId: shift.id,
        openingFloat: [20_000, 25_000, 30_000][int(0, 2)],
      });
      let revision = opened.revision;
      const openingId = opened.opening.id;

      const movements = await cashMovementService(tick);
      const span = (current ? now.getTime() - 10 * 60_000 : shiftEnd.getTime()) - clock.getTime();
      // Receipts add up to the fuel revenue of the shift (for the open shift, a share of the
      // same shift yesterday), split by a typical payment mix.
      const key = `${date}|${shift.id}`;
      const elapsed = current ? Math.max(0, (now.getTime() - shiftStart.getTime()) / (shiftEnd.getTime() - shiftStart.getTime())) : 1;
      const base = shiftRevenue.get(key) ?? (shiftRevenue.get(`${shiftDate(date, -1)}|${shift.id}`) ?? 0) * elapsed;
      const share = profile.cashMix;
      const mix: ["dinheiro" | "pix" | "debito" | "credito", number, number][] = [
        ["dinheiro", share.dinheiro, 3],
        ["pix", share.pix, 1],
        ["debito", share.debito, 2],
        ["credito", share.credito, 2],
      ];
      const receipts: { method: "dinheiro" | "pix" | "debito" | "credito"; amount: number; previous: boolean }[] = [];
      for (const [method, share, parts] of mix) {
        const total = Math.round(base * share * between(0.95, 1.05));
        let left = total;
        for (let part = 0; part < parts; part += 1) {
          const amount = part === parts - 1 ? left : Math.round((total / parts) * between(0.8, 1.2));
          left -= amount;
          if (amount > 0) receipts.push({ method, amount, previous: false });
        }
      }
      // Sales "a prazo" are not received in the shift; customers settle older notes instead.
      const settled = Math.round(base * share.aPrazo * between(0.7, 1.3));
      if (settled > 0) receipts.push({ method: random() < 0.5 ? "pix" : "dinheiro", amount: settled, previous: true });
      for (let index = receipts.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        [receipts[index], receipts[swap]] = [receipts[swap], receipts[index]];
      }
      let nsu = int(100_000, 800_000);
      let cashSoFar = opened.opening.openingFloat;
      for (const [index, receipt] of receipts.entries()) {
        clock = new Date(clock.getTime() + Math.max(60_000, span / (receipts.length + 2)));
        if (current && clock.getTime() > now.getTime() - 60_000) break;
        const result = await movements.record(cashier, {
          intentId: randomUUID(),
          expectedRevision: revision,
          expectedActorId: cashier.actorId,
          openingId,
          operationDate: opened.opening.operationDate,
          shiftId: shift.id,
          type: "recebimento",
          paymentMethod: receipt.method,
          receiptNature: receipt.previous ? "conta-anterior" : "venda",
          amount: receipt.amount,
          description: receipt.previous
            ? "Quitação de conta de cliente (DEMO)"
            : `Vendas de combustível · lote ${index + 1} (DEMO)`,
          // Settling a previous account always needs the note number, even in cash.
          reference: receipt.previous ? `Nota ${int(1_000, 9_999)}` : receipt.method === "dinheiro" ? "" : `Lote NSU ${nsu++}`,
          counterparty: "",
        });
        revision = result.revision;
        if (receipt.method === "dinheiro") cashSoFar += receipt.amount;
        movementsTotal += 1;
        // Withdrawal to the safe whenever the drawer goes over R$ 1.500.
        if (!current && cashSoFar > 150_000) {
          clock = addMinutes(clock, 2);
          const withdrawal = cashSoFar - 30_000;
          const sangria = await movements.record(managerCash, {
            intentId: randomUUID(),
            expectedRevision: revision,
            expectedActorId: managerCash.actorId,
            openingId,
            operationDate: opened.opening.operationDate,
            shiftId: shift.id,
            type: "sangria",
            paymentMethod: "dinheiro",
            receiptNature: null,
            amount: withdrawal,
            description: "Sangria para o cofre (DEMO)",
            reference: "",
            counterparty: "Cofre da gerência",
          });
          revision = sangria.revision;
          cashSoFar -= withdrawal;
          movementsTotal += 1;
        }
      }
      if (current) {
        log(`Turno atual (${shift.label}) deixado aberto para teste.`);
        turns += 1;
        continue;
      }

      // Close right after the shift ends and before the next one opens (only one active turn).
      clock = addMinutes(shiftEnd, 2);
      const snapshot = await movements.turnSnapshot(cashier);
      const summary = snapshot.summary;
      if (!summary) throw new Error("Resumo do turno indisponível.");
      const withDifference = random() < 0.18;
      const cashDifference = withDifference ? [-750, -1_000, -250, 300][int(0, 3)] : 0;
      const closer = random() < 0.3 ? managerCash : cashier;
      const closing = await cashClosingService(tick);
      await closing.close(closer, {
        intentId: randomUUID(),
        expectedRevision: revision,
        expectedActorId: closer.actorId,
        openingId,
        operationDate: opened.opening.operationDate,
        shiftId: shift.id,
        countedByMethod: {
          dinheiro: summary.cashExpected + cashDifference,
          pix: summary.receiptsByMethod.pix,
          debito: summary.receiptsByMethod.debito,
          credito: summary.receiptsByMethod.credito,
        },
        varianceReason: withDifference ? "Diferença na contagem de moedas; conferir com a fita do PDV (DEMO)." : "",
      });
      turns += 1;
    }
  }
  log(`${turns} turnos de caixa e ${movementsTotal} movimentos registrados.`);

  return { password, accounts: DEMO_ACCOUNTS };
}

/** Sets the public demo password on every demo account (DEMO_MODE only). */
export async function resetDemoPasswords() {
  if (process.env.DEMO_MODE !== "true") {
    throw new Error("demo-password só roda com DEMO_MODE=true (ambiente de demonstração).");
  }
  const db = await getDb();
  if (!db) throw new Error("SERVICE_UNAVAILABLE");
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const [result] = await db
    .update(businessUsers)
    .set({ passwordHash })
    .where(like(businessUsers.email, `%@${DEMO_EMAIL_DOMAIN}`));
  return { password: DEMO_PASSWORD, updated: (result as { affectedRows?: number }).affectedRows ?? 0 };
}
