/**
 * Numbers that shape the demonstration database. The default is fictitious. A station can
 * provide its own averages (e.g. a past DRE corrected by inflation) through DEMO_PROFILE_B64
 * on the demo environment only, so real figures never enter the public repository.
 */
import { isCostCategory } from "../lib/business/cost-catalog";
import { isAccountKey } from "../lib/business/accounts";

export type DemoCostLine = { category: string; description: string; monthlyCents: number };

export type DemoProfile = {
  source: string;
  products: { code: string; name: string; litersMonth: number; priceCents: number; marginCents: number }[];
  otherRevenue: DemoCostLine[];
  /** Recurring lines: registered as monthly fixed amounts. */
  fixed: DemoCostLine[];
  /** Occasional lines: registered once a month with their monthly average. */
  occasional: DemoCostLine[];
  /** Share of each shift's fuel revenue by payment method; aPrazo is settled later. */
  cashMix: { dinheiro: number; pix: number; debito: number; credito: number; aPrazo: number };
  feeBasisPoints: { pix: number; debito: number; credito: number };
  /**
   * A past month reproduced exactly from the station's sales report: per fuel, the liters
   * ("12345.678"), the sales and the cost of what was sold. Other months follow the averages.
   */
  closedMonth?: { month: string; products: DemoClosedProduct[] };
  /** Monthly sales and product cost of the separate accounts (convenience, lubricants, Pit Stop). */
  accounts?: DemoAccount[];
};
export type DemoAccount = { account: string; salesCents: number; costCents: number };
export type DemoClosedProduct = { code: string; liters: string; revenueCents: number; costCents: number };

export const DEFAULT_DEMO_PROFILE: DemoProfile = {
  source: "perfil fictício padrão",
  products: [
    { code: "GC", name: "Gasolina", litersMonth: 60_000, priceCents: 629, marginCents: 78 },
    { code: "ET", name: "Etanol hidratado", litersMonth: 35_000, priceCents: 449, marginCents: 58 },
    { code: "S10", name: "Diesel S10", litersMonth: 40_000, priceCents: 619, marginCents: 72 },
  ],
  otherRevenue: [{ category: "receita.lubrificantes", description: "Vendas de lubrificantes", monthlyCents: 600_000 }],
  fixed: [
    { category: "pessoal.funcionarios", description: "Salários dos funcionários", monthlyCents: 2_800_000 },
    { category: "pessoal.vale_alimentacao", description: "Vale-alimentação", monthlyCents: 450_000 },
    { category: "impostos.gps", description: "GPS", monthlyCents: 900_000 },
    { category: "impostos.fgts", description: "FGTS", monthlyCents: 220_000 },
    { category: "diversos.energia", description: "Energia (CPFL)", monthlyCents: 380_000 },
    { category: "diversos.agua", description: "Água", monthlyCents: 110_000 },
    { category: "diversos.escritorio", description: "Escritório e contabilidade", monthlyCents: 200_000 },
    { category: "diversos.sistema", description: "Sistema", monthlyCents: 60_000 },
    { category: "ipiranga.imobiliaria", description: "Aluguel da bandeira", monthlyCents: 1_400_000 },
    { category: "fornecedores.lubrificantes", description: "Compra de lubrificantes", monthlyCents: 380_000 },
    { category: "financ.bb", description: "Empréstimo bancário", monthlyCents: 1_500_000 },
  ],
  occasional: [
    { category: "pessoal.ferias", description: "Férias", monthlyCents: 200_000 },
    { category: "impostos.ibama", description: "IBAMA", monthlyCents: 45_000 },
  ],
  cashMix: { dinheiro: 0.18, pix: 0.32, debito: 0.22, credito: 0.28, aPrazo: 0 },
  feeBasisPoints: { pix: 49, debito: 119, credito: 259 },
};

function validClosedMonth(profile: DemoProfile) {
  const closed = profile.closedMonth;
  if (closed === undefined) return true;
  const codes = new Set(profile.products.map((product) => product.code));
  return (
    /^\d{4}-(0[1-9]|1[0-2])$/.test(closed.month) &&
    Array.isArray(closed.products) &&
    closed.products.length > 0 &&
    new Set(closed.products.map((product) => product.code)).size === closed.products.length &&
    closed.products.every(
      (product) =>
        codes.has(product.code) &&
        /^\d{1,9}\.\d{3}$/.test(product.liters) &&
        BigInt(product.liters.replace(".", "")) > 0n &&
        Number.isSafeInteger(product.revenueCents) &&
        Number.isSafeInteger(product.costCents) &&
        product.revenueCents > 0 &&
        product.costCents > 0,
    )
  );
}
function validLine(line: DemoCostLine) {
  return isCostCategory(line.category) && Number.isSafeInteger(line.monthlyCents) && line.monthlyCents >= 0;
}

export function loadDemoProfile(raw = process.env.DEMO_PROFILE_B64): DemoProfile {
  if (!raw) return DEFAULT_DEMO_PROFILE;
  const profile = JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as DemoProfile;
  const lines = [...profile.otherRevenue, ...profile.fixed, ...profile.occasional];
  if (
    !Array.isArray(profile.products) ||
    profile.products.length === 0 ||
    profile.products.some((p) => !(p.litersMonth > 0 && p.priceCents > p.marginCents && p.marginCents > 0)) ||
    lines.some((line) => !validLine(line)) ||
    !validClosedMonth(profile) ||
    (profile.accounts ?? []).some(
      (a) => !isAccountKey(a.account) || !Number.isSafeInteger(a.salesCents) || !Number.isSafeInteger(a.costCents) || a.salesCents < 0 || a.costCents < 0,
    )
  ) {
    throw new Error("DEMO_PROFILE_B64 inválido: confira produtos e categorias.");
  }
  return profile;
}
