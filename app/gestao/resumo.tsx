import React, { useState } from "react";
import { ActivityIndicator, Text, View, useWindowDimensions } from "react-native";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers";
import { Body, Button, C, Card, F, Label, Notice, SectionTitle } from "@/components/sobra/ui";
import { GestaoShell, useMe } from "@/components/sobra/gestao/gestao-shell";
import { Metric, SERIES_COLORS } from "@/components/sobra/gestao/dashboard-charts";
import { formatCents, formatMilliLiters } from "@/lib/business/fuel-domain";
import { litersToMilli } from "@/lib/business/dashboard";
import { FEE_METHOD_LABELS } from "@/lib/business/cost-labels";
import { COST_GROUPS, costKind, costLabel } from "@/lib/business/cost-catalog";
import { trpc } from "@/lib/trpc";

type Summary = inferRouterOutputs<AppRouter>["profit"]["summary"];

const PROFIT_ROLES = ["owner", "manager", "finance_viewer"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const shiftMonth = (month: string, delta: number) => {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year, value - 1 + delta, 1)).toISOString().slice(0, 7);
};
const lastDayOf = (month: string) => {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year, value, 0)).toISOString().slice(0, 10);
};
const currentMonth = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
const wholeLiters = (milli: bigint) => `${formatMilliLiters(((milli + 500n) / 1000n) * 1000n)} L`;
const cents = (value: bigint | null) => (value === null ? "Indisponível" : formatCents(value));
const perLiter = (value: bigint | null, milli: bigint) => (value === null || milli <= 0n ? "—" : `${formatCents((value * 1000n) / milli)}/L`);
const pct = (part: bigint | null, whole: bigint) =>
  part === null || whole <= 0n ? "—" : `${(Number((part * 1000n) / whole) / 10).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const negative = (value: bigint | null) => value !== null && value < 0n;

export default function Resumo() {
  const session = useMe();
  const role = (session.data as { role?: string } | null | undefined)?.role ?? "";
  const allowed = PROFIT_ROLES.includes(role);
  const now = currentMonth();
  const [month, setMonth] = useState(now);
  const query = trpc.profit.summary.useQuery(
    { date: month === now ? undefined : lastDayOf(month) },
    { enabled: allowed, refetchInterval: 120_000, refetchOnWindowFocus: true },
  );
  const data = query.data;
  return (
    <GestaoShell title="Resumo" subtitle="O mês inteiro em uma tela: combustíveis, outras vendas, custos, empréstimos e resultado">
      {!session.data ? null : !allowed ? (
        <Notice>O resumo financeiro é visto pelo proprietário, pelo gerente e pela consulta financeira.</Notice>
      ) : (
        <View style={{ gap: 24 }}>
          <MonthPicker month={month} now={now} data={data} onChange={setMonth} />
          {query.isLoading ? (
            <Card style={{ alignItems: "center", gap: 10 }}>
              <ActivityIndicator color={C.green} />
              <Body>Montando o resumo…</Body>
            </Card>
          ) : query.error || !data ? (
            <Notice warning>Não foi possível montar o resumo. Verifique a conexão e tente de novo.</Notice>
          ) : data.products.length === 0 ? (
            <Notice>Cadastre os combustíveis e registre as leituras de encerrante para ver o resumo.</Notice>
          ) : (
            <>
              <Headline data={data} />
              <Businesses data={data} />
              <Fuels data={data} />
              <Statement data={data} />
              <Indicators data={data} />
              <Body size={11}>
                Valores gerenciais: venda e custo do combustível pelas leituras de encerrante e pelo custo médio das cargas; demais linhas como
                lançadas em Despesas. Não substitui o DRE contábil.
              </Body>
            </>
          )}
        </View>
      )}
    </GestaoShell>
  );
}

function MonthPicker({ month, now, data, onChange }: { month: string; now: string; data?: Summary; onChange: (month: string) => void }) {
  const status = !data
    ? ""
    : data.month.closed
      ? "Mês fechado"
      : data.month.completedDays === 0
        ? "Mês começando: nenhum dia fechado ainda"
        : `Parcial: ${data.month.completedDays} de ${data.month.daysInMonth} dias fechados (até ontem)`;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <Button compact variant="secondary" icon="chevron-left" onPress={() => onChange(shiftMonth(month, -1))}>
        Mês anterior
      </Button>
      <View style={{ flexGrow: 1, alignItems: "center" }}>
        <Text style={{ color: C.ink, fontFamily: F.heading, fontSize: 18 }}>{capitalize(monthLabel(month))}</Text>
        {status ? <Body size={11}>{status}</Body> : null}
      </View>
      {month === now ? null : (
        <>
          <Button compact variant="secondary" onPress={() => onChange(shiftMonth(month, 1))}>
            Próximo mês
          </Button>
          <Button compact variant="ghost" onPress={() => onChange(now)}>
            Mês atual
          </Button>
        </>
      )}
    </View>
  );
}

/** Revenue and cost lines of a month, from the amounts counted in the result. */
function linesOf(data: Summary) {
  return Object.entries(data.month.lines).map(([category, value]) => ({ category, value: BigInt(value) }));
}

function Headline({ data }: { data: Summary }) {
  const { month } = data;
  const t = month.totals;
  const milli = litersToMilli(t.liters);
  const sales = t.revenueCents + t.otherRevenueCents;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
      <Metric
        label={month.closed ? "Resultado do mês" : "Resultado até ontem"}
        value={cents(t.resultCents)}
        tone={negative(t.resultCents) ? "warning" : "good"}
        detail="Depois de todos os custos e das parcelas de empréstimos"
      />
      <Metric
        label="Lucro operacional"
        value={cents(t.profitCents)}
        tone={negative(t.profitCents) ? "warning" : "good"}
        detail={`${pct(t.profitCents, sales)} das vendas · antes dos empréstimos`}
      />
      <Metric label="Vendas totais" value={formatCents(sales)} detail={`Combustível ${formatCents(t.revenueCents)} · outras ${formatCents(t.otherRevenueCents)}`} />
      <Metric label="Litros vendidos" value={wholeLiters(milli)} detail={month.averageLitersPerDay ? `Média ${wholeLiters(litersToMilli(month.averageLitersPerDay))}/dia` : undefined} />
      {month.closed || month.projectedResultCents === null ? null : (
        <Metric
          label="Resultado projetado do mês"
          value={cents(month.projectedResultCents)}
          tone={negative(month.projectedResultCents) ? "warning" : "good"}
          detail={`Lucro operacional projetado ${cents(month.projectedProfitCents)}`}
        />
      )}
      {month.closed || month.projectedLiters === null ? null : (
        <Metric
          label="Volume estimado do mês"
          value={wholeLiters(litersToMilli(month.projectedLiters))}
          detail={month.projectedRevenueCents === null ? undefined : `Faturamento estimado ${formatCents(month.projectedRevenueCents)}`}
        />
      )}
    </View>
  );
}

/** A table that turns into stacked label/value blocks on narrow screens. */
function Table({ head, rows, total }: { head: string[]; rows: { key: string; color?: string; cells: string[] }[]; total?: string[] }) {
  const narrow = useWindowDimensions().width < 760;
  if (narrow) {
    return (
      <View>
        {[...rows, ...(total ? [{ key: "total", cells: total, color: undefined }] : [])].map((row) => (
          <View key={row.key} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.line, gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {row.color ? <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: row.color }} /> : null}
              <Text style={{ color: C.ink, fontFamily: F.bold, fontSize: 14 }}>{row.cells[0]}</Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 6 }}>
              {row.cells.slice(1).map((cell, index) => (
                <View key={head[index + 1]} style={{ flexBasis: "33%", gap: 1 }}>
                  <Text style={{ color: C.muted, fontFamily: F.bold, fontSize: 10 }}>{head[index + 1].toUpperCase()}</Text>
                  <Text style={{ color: C.ink, fontFamily: row.key === "total" ? F.bold : F.regular, fontSize: 13 }}>{cell}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}
      </View>
    );
  }
  const line = (cells: string[], key: string, options: { header?: boolean; bold?: boolean; color?: string } = {}) => (
    <View key={key} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: options.header ? 6 : 9, borderTopWidth: options.header ? 0 : 1, borderTopColor: C.line }}>
      {cells.map((cell, index) => (
        <View key={index} style={{ flex: index === 0 ? 1.6 : 1, flexDirection: "row", alignItems: "center", gap: 8, justifyContent: index === 0 ? "flex-start" : "flex-end" }}>
          {index === 0 && options.color ? <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: options.color }} /> : null}
          <Text
            style={{
              color: options.header ? C.muted : C.ink,
              fontFamily: options.header || options.bold ? F.bold : F.regular,
              fontSize: options.header ? 10 : 13,
              textAlign: index === 0 ? "left" : "right",
            }}
          >
            {options.header ? cell.toUpperCase() : cell}
          </Text>
        </View>
      ))}
    </View>
  );
  return (
    <View>
      {line(head, "head", { header: true })}
      {rows.map((row) => line(row.cells, row.key, { color: row.color }))}
      {total ? line(total, "total", { bold: true }) : null}
    </View>
  );
}

/** Gross profit of each business: fuel, and every other revenue line with its supplier line. */
function Businesses({ data }: { data: Summary }) {
  const t = data.month.totals;
  const lines = new Map(linesOf(data).map((line) => [line.category, line.value]));
  const rows: { key: string; name: string; sales: bigint; cost: bigint | null }[] = [
    { key: "combustivel", name: "Combustíveis", sales: t.revenueCents, cost: t.costKnown ? t.fuelCostCents : null },
  ];
  for (const [category, value] of lines) {
    if (costKind(category) !== "receita") continue;
    const supplier = `fornecedores.${category.slice("receita.".length)}`;
    rows.push({ key: category, name: costLabel(category), sales: value, cost: lines.get(supplier) ?? 0n });
  }
  const sum = (pick: (row: (typeof rows)[number]) => bigint | null) =>
    rows.reduce<bigint | null>((total, row) => (total === null || pick(row) === null ? null : total + pick(row)!), 0n);
  const sales = sum((row) => row.sales)!;
  const cost = sum((row) => row.cost);
  const profit = (row: { sales: bigint; cost: bigint | null }) => (row.cost === null ? null : row.sales - row.cost);
  return (
    <Card style={{ gap: 8 }}>
      <Label>LUCRO BRUTO POR NEGÓCIO</Label>
      <Table
        head={["Negócio", "Vendas", "Custo da mercadoria", "Lucro bruto", "Margem"]}
        rows={rows.map((row) => ({
          key: row.key,
          cells: [row.name, formatCents(row.sales), cents(row.cost), cents(profit(row)), pct(profit(row), row.sales)],
        }))}
        total={["Total", formatCents(sales), cents(cost), cents(cost === null ? null : sales - cost), pct(cost === null ? null : sales - cost, sales)]}
      />
      <Body size={11}>Custo das outras vendas: a linha de Fornecedores com o mesmo nome (ex.: compra de lubrificantes).</Body>
    </Card>
  );
}

function Fuels({ data }: { data: Summary }) {
  const totalMilli = data.products.reduce((sum, product) => sum + litersToMilli(product.monthLiters), 0n);
  const rows = data.products.map((product, index) => {
    const milli = litersToMilli(product.monthLiters);
    const cost = product.monthCostCents === null ? null : BigInt(product.monthCostCents);
    const revenue = BigInt(product.monthRevenueCents);
    const margin = cost === null ? null : revenue - cost;
    return {
      key: String(product.productId),
      color: SERIES_COLORS[index % SERIES_COLORS.length],
      cells: [
        product.productName,
        wholeLiters(milli),
        pct(milli, totalMilli),
        perLiter(revenue, milli),
        formatCents(revenue),
        cents(cost),
        cents(margin),
        perLiter(margin, milli),
      ],
    };
  });
  const t = data.month.totals;
  const gross = t.grossMarginCents;
  return (
    <Card style={{ gap: 8 }}>
      <Label>COMBUSTÍVEIS NO MÊS</Label>
      <Table
        head={["Combustível", "Litros", "% do volume", "Preço médio", "Venda", "Custo", "Lucro bruto", "Margem/L"]}
        rows={rows}
        total={["Total", wholeLiters(totalMilli), "100%", perLiter(t.revenueCents, totalMilli), formatCents(t.revenueCents), cents(t.costKnown ? t.fuelCostCents : null), cents(gross), perLiter(gross, totalMilli)]}
      />
    </Card>
  );
}

function Row({ label, value, minus, strong, indent, detail }: { label: string; value: string; minus?: boolean; strong?: boolean; indent?: boolean; detail?: string }) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: 12,
        paddingVertical: strong ? 10 : indent ? 4 : 7,
        paddingLeft: indent ? 18 : 0,
        borderTopWidth: strong ? 1 : 0,
        borderTopColor: C.line,
      }}
    >
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ color: indent ? C.muted : C.ink, fontFamily: strong ? F.bold : indent ? F.regular : F.medium, fontSize: strong ? 15 : indent ? 12 : 14 }}>
          {minus && !indent ? "− " : ""}
          {label}
        </Text>
        {detail ? <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 11 }}>{detail}</Text> : null}
      </View>
      <Text
        style={{
          flexShrink: 0,
          color: indent ? C.muted : minus ? C.orange : C.ink,
          fontFamily: strong ? F.bold : indent ? F.regular : F.medium,
          fontSize: strong ? 15 : indent ? 12 : 14,
        }}
      >
        {value}
      </Text>
    </View>
  );
}

/** The month as a DRE: every line, grouped like the station's own statement. */
function Statement({ data }: { data: Summary }) {
  const t = data.month.totals;
  const lines = linesOf(data);
  const known = new Set(COST_GROUPS.flatMap((group) => group.items.map((item) => item.key)));
  const groups = COST_GROUPS.map((group) => {
    const items = group.items
      .map((item) => ({ key: item.key, label: item.label, value: lines.find((line) => line.category === item.key)?.value ?? 0n }))
      .filter((item) => item.value > 0n);
    return { ...group, items, total: items.reduce((sum, item) => sum + item.value, 0n) };
  });
  const unknown = lines.filter((line) => !known.has(line.category) && line.value > 0n);
  const revenue = groups.filter((group) => group.kind === "receita");
  const operating = groups.filter((group) => group.kind === "despesa" && group.total > 0n);
  const financing = groups.filter((group) => group.kind === "financiamento");
  const fees = (Object.keys(FEE_METHOD_LABELS) as (keyof typeof FEE_METHOD_LABELS)[]).filter((method) => BigInt(data.month.feesByMethod[method]) > 0n);
  const sales = t.revenueCents + t.otherRevenueCents;
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Demonstrativo do mês" eyebrow="TODAS AS LINHAS, COMO NO DRE" />
      <Card style={{ gap: 0 }}>
        <Row label="Venda de combustível" value={formatCents(t.revenueCents)} detail="Litros dos encerrantes × preço vigente" />
        <Row label="Custo do combustível vendido" value={cents(t.costKnown ? t.fuelCostCents : null)} minus detail="Custo médio das cargas recebidas" />
        <Row label="Margem bruta do combustível" value={cents(t.grossMarginCents)} strong />
        <Row label="+ Outras receitas" value={formatCents(t.otherRevenueCents)} />
        {revenue.flatMap((group) => group.items).map((item) => (
          <Row key={item.key} label={item.label} value={formatCents(item.value)} indent />
        ))}
        <Row label="Taxas de Pix e cartão" value={formatCents(t.feesCents)} minus />
        {fees.map((method) => (
          <Row key={method} label={FEE_METHOD_LABELS[method]} value={formatCents(BigInt(data.month.feesByMethod[method]))} indent />
        ))}
        {operating.map((group) => (
          <React.Fragment key={group.id}>
            <Row label={group.label} value={formatCents(group.total)} minus detail={pct(group.total, sales) + " das vendas"} />
            {group.items.map((item) => (
              <Row key={item.key} label={item.label} value={formatCents(item.value)} indent />
            ))}
          </React.Fragment>
        ))}
        {unknown.map((line) => (
          <Row key={line.category} label={costLabel(line.category)} value={formatCents(line.value)} minus />
        ))}
        <Row label="Lucro operacional" value={cents(t.profitCents)} strong />
        <Row label="Empréstimos e financiamentos" value={formatCents(t.financingCents)} minus />
        {financing.flatMap((group) => group.items).map((item) => (
          <Row key={item.key} label={item.label} value={formatCents(item.value)} indent />
        ))}
        <Row label={data.month.closed ? "Resultado do mês" : "Resultado até ontem"} value={cents(t.resultCents)} strong />
      </Card>
      {data.month.closed ? null : (
        <Body size={11}>Mês em andamento: as linhas fixas entram pela parcela dos dias já fechados; as avulsas, pelo que foi lançado até ontem.</Body>
      )}
    </View>
  );
}

function Indicators({ data }: { data: Summary }) {
  const { month } = data;
  const t = month.totals;
  const milli = litersToMilli(t.liters);
  // Supplier lines (goods sold in the store and lubricants) are cost of goods, not operating cost.
  const goods = linesOf(data).filter((line) => line.category.startsWith("fornecedores.")).reduce((sum, line) => sum + line.value, 0n);
  const operatingCosts = t.fixedCents + t.expensesCents + t.feesCents - goods;
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Indicadores" eyebrow="PARA COMPARAR MÊS A MÊS" />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Metric label="Lucro operacional por litro" value={perLiter(t.profitCents, milli)} detail="Lucro operacional ÷ litros vendidos" />
        <Metric label="Margem bruta média" value={perLiter(t.grossMarginCents, milli)} detail="Venda menos custo do combustível, por litro" />
        <Metric label="Custos operacionais" value={formatCents(operatingCosts)} detail={`${pct(operatingCosts, t.revenueCents + t.otherRevenueCents)} das vendas · sem mercadorias`} />
        <Metric
          label="Ponto de equilíbrio"
          value={month.breakEvenLitersPerDay ? `${wholeLiters(litersToMilli(month.breakEvenLitersPerDay))}/dia` : "—"}
          detail="Volume que paga as despesas fixas"
        />
        {month.breakEvenWithFinancingLitersPerDay ? (
          <Metric
            label="Equilíbrio com empréstimos"
            value={`${wholeLiters(litersToMilli(month.breakEvenWithFinancingLitersPerDay))}/dia`}
            detail="Volume que paga também as parcelas"
          />
        ) : null}
        <Metric label="Média de litros por dia" value={month.averageLitersPerDay ? wholeLiters(litersToMilli(month.averageLitersPerDay)) : "—"} detail={`${month.completedDays} dias fechados`} />
      </View>
    </View>
  );
}
