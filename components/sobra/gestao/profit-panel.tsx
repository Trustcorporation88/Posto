import React, { useState } from "react";
import { ActivityIndicator, Pressable, Text, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers";
import { Body, Button, C, Card, F, Icon, Label, Notice, SectionTitle } from "@/components/sobra/ui";
import { LineChart, Metric, SERIES_COLORS, ShareBars, SignedBarChart, StackedBarChart } from "@/components/sobra/gestao/dashboard-charts";
import { formatCents, formatMilliLiters } from "@/lib/business/fuel-domain";
import { litersToMilli } from "@/lib/business/dashboard";
import { FEE_METHOD_LABELS, formatBasisPoints } from "@/lib/business/cost-labels";
import { costGroupOf, costKind } from "@/lib/business/cost-catalog";
import { trpc } from "@/lib/trpc";

type Summary = inferRouterOutputs<AppRouter>["profit"]["summary"];

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const monthName = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1];
const monthShort = (month: string) => `${MONTHS_SHORT[Number(month.slice(5, 7)) - 1]}/${month.slice(2, 4)}`;
const longDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const shiftDate = (date: string, days: number) => {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const wholeLiters = (value: string | null) =>
  value === null ? "—" : `${formatMilliLiters(((litersToMilli(value) + 500n) / 1000n) * 1000n)} L`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const cents = (value: bigint | null) => (value === null ? "Indisponível" : formatCents(value));
const perLiter = (value: bigint | null) => (value === null ? "—" : `${formatCents(value)}/L`);
const toBig = (value: number | bigint | null) => (value === null ? null : BigInt(value));

export function ProfitPanel() {
  const [date, setDate] = useState<string | undefined>(undefined);
  const query = trpc.profit.summary.useQuery({ date }, { refetchInterval: 120_000, refetchOnWindowFocus: true });
  const data = query.data;

  return (
    <View style={{ gap: 24 }}>
      {data ? <DayPicker data={data} onChange={setDate} /> : null}
      {query.isLoading ? (
        <Card style={{ alignItems: "center", gap: 10 }}>
          <ActivityIndicator color={C.green} />
          <Body>Calculando o resultado…</Body>
        </Card>
      ) : query.error || !data ? (
        <Notice warning>Não foi possível calcular o resultado. Verifique a conexão e tente de novo.</Notice>
      ) : data.products.length === 0 ? (
        <Notice>Cadastre os combustíveis e registre as leituras de encerrante para ver o resultado.</Notice>
      ) : (
        <>
          <DayResultCard data={data} />
          <Insights data={data} />
          <ProductsOfDay data={data} />
          <MonthCard data={data} />
          <Charts data={data} />
          <CostsOfMonth data={data} />
        </>
      )}
    </View>
  );
}

function DayPicker({ data, onChange }: { data: Summary; onChange: (date: string | undefined) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <Button compact variant="secondary" icon="chevron-left" onPress={() => onChange(shiftDate(data.date, -1))}>
        Dia anterior
      </Button>
      <View style={{ flexGrow: 1, alignItems: "center" }}>
        <Text style={{ color: C.ink, fontFamily: F.heading, fontSize: 17 }}>{capitalize(longDate(data.date))}</Text>
        {data.isToday ? <Body size={11}>Dia em andamento: valores parciais até a última leitura</Body> : null}
      </View>
      {data.isToday ? null : (
        <>
          <Button compact variant="secondary" onPress={() => onChange(shiftDate(data.date, 1) >= data.today ? undefined : shiftDate(data.date, 1))}>
            Próximo dia
          </Button>
          <Button compact variant="ghost" onPress={() => onChange(undefined)}>
            Hoje
          </Button>
        </>
      )}
    </View>
  );
}

function Row({ label, value, minus, strong, detail }: { label: string; value: string; minus?: boolean; strong?: boolean; detail?: string }) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: 12,
        paddingVertical: strong ? 10 : 7,
        borderTopWidth: strong ? 1 : 0,
        borderTopColor: C.line,
      }}
    >
      <View style={{ flexShrink: 1, gap: 1 }}>
        <Text style={{ color: C.ink, fontFamily: strong ? F.bold : F.regular, fontSize: strong ? 15 : 14 }}>
          {minus ? "− " : ""}
          {label}
        </Text>
        {detail ? <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 11 }}>{detail}</Text> : null}
      </View>
      <Text style={{ color: minus ? C.orange : C.ink, fontFamily: strong ? F.bold : F.medium, fontSize: strong ? 15 : 14 }}>{value}</Text>
    </View>
  );
}

function DayResultCard({ data }: { data: Summary }) {
  const { day } = data;
  const profit = day.profitCents;
  const negative = profit !== null && profit < 0n;
  const milli = litersToMilli(day.liters);
  const profitPerLiter = profit !== null && milli > 0n ? (profit * 1000n) / milli : null;
  const feeDetail = (Object.keys(FEE_METHOD_LABELS) as (keyof typeof FEE_METHOD_LABELS)[])
    .filter((method) => data.feesByMethod[method] > 0n)
    .map((method) => `${FEE_METHOD_LABELS[method]} ${formatBasisPoints(data.feeRates[method])}`)
    .join(" · ");
  return (
    <Card style={{ gap: 14, borderWidth: 2, borderColor: negative ? C.orange : C.lime }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12 }}>
        <View style={{ gap: 4 }}>
          <Label>{data.isToday ? "LUCRO OPERACIONAL ATÉ AGORA" : "LUCRO OPERACIONAL DO DIA"}</Label>
          <Text style={{ color: negative ? C.orange : C.green, fontFamily: F.heading, fontSize: 38, letterSpacing: -1 }}>
            {cents(profit)}
          </Text>
          <Body size={12}>
            {wholeLiters(day.liters)} vendidos
            {profitPerLiter !== null ? ` · ${formatCents(profitPerLiter)} de lucro por litro` : ""}
          </Body>
          {day.financingCents > 0n ? (
            <Text style={{ color: day.resultCents !== null && day.resultCents < 0n ? C.orange : C.ink, fontFamily: F.bold, fontSize: 14 }}>
              Resultado após empréstimos: {cents(day.resultCents)}
            </Text>
          ) : null}
        </View>
        {day.readingCount === 0 ? (
          <Notice warning>Nenhuma leitura de encerrante neste dia. O resultado aparece após o fechamento do turno.</Notice>
        ) : null}
      </View>
      <View>
        <Row label="Venda de combustível" value={formatCents(day.revenueCents)} detail="Litros dos encerrantes × preço vigente" />
        <Row label="Custo do combustível vendido" value={day.costKnown ? formatCents(day.fuelCostCents) : "Indisponível"} minus detail="Custo médio de compra" />
        <Row label="Margem bruta" value={cents(day.grossMarginCents)} strong />
        {day.otherRevenueCents > 0n ? (
          <Row label="+ Outras receitas" value={formatCents(day.otherRevenueCents)} detail="Lubrificantes e demais receitas lançadas" />
        ) : null}
        <Row label="Taxas de Pix e cartão" value={formatCents(day.feesCents)} minus detail={feeDetail || "Sobre os recebimentos eletrônicos do caixa"} />
        <Row label="Despesas avulsas do dia" value={formatCents(day.expensesCents)} minus detail="Férias, impostos trimestrais, manutenções…" />
        <Row label="Despesas fixas (parcela do dia)" value={formatCents(day.fixedCents)} minus detail={`${formatCents(data.month.fixedMonthCents)} no mês ÷ ${data.month.daysInMonth} dias`} />
        <Row label="Lucro operacional" value={cents(profit)} strong />
        <Row label="Empréstimos e financiamentos" value={formatCents(day.financingCents)} minus detail={`${formatCents(data.month.fixedFinancingMonthCents)} de parcelas fixas no mês`} />
        <Row label="Resultado do dia" value={cents(day.resultCents)} strong />
      </View>
    </Card>
  );
}

const TONE = {
  alerta: { icon: "alert-triangle", color: C.orange, background: C.orangeBg, label: "Atenção" },
  oportunidade: { icon: "trending-up", color: "#9A6A12", background: "#FBF3E2", label: "Oportunidade" },
  positivo: { icon: "check-circle", color: C.green, background: C.light, label: "Bom sinal" },
} as const;

function Insights({ data }: { data: Summary }) {
  if (data.insights.length === 0) return null;
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Estratégias de melhoria" eyebrow="CALCULADAS COM OS SEUS NÚMEROS" />
      <View style={{ gap: 10 }}>
        {data.insights.map((insight) => {
          const tone = TONE[insight.tone];
          return (
            <View key={insight.id} style={{ flexDirection: "row", gap: 12, backgroundColor: tone.background, borderRadius: 14, padding: 14 }}>
              <Icon name={tone.icon} size={18} color={tone.color} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ color: tone.color, fontFamily: F.bold, fontSize: 10, letterSpacing: 0.6 }}>{tone.label.toUpperCase()}</Text>
                <Text style={{ color: C.ink, fontFamily: F.bold, fontSize: 14 }}>{insight.title}</Text>
                <Text style={{ color: C.ink, fontFamily: F.regular, fontSize: 13, lineHeight: 19 }}>{insight.detail}</Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function ProductsOfDay({ data }: { data: Summary }) {
  const narrow = useWindowDimensions().width < 720;
  return (
    <Card style={{ gap: 4, padding: 0, overflow: "hidden" }}>
      <View style={{ padding: 18, paddingBottom: 8 }}>
        <Label>COMBUSTÍVEIS NO DIA</Label>
      </View>
      {data.products.map((product, index) => {
        const cells: [string, string, boolean][] = [
          ["Litros", wholeLiters(product.liters), false],
          ["Venda", formatCents(product.revenueCents), false],
          ["Margem/L no dia", perLiter(product.marginPerLiterCents), true],
          ["Média do mês", perLiter(product.monthMarginPerLiterCents), false],
          ["Média 12 meses", perLiter(product.average12MarginPerLiterCents), false],
        ];
        return (
          <View key={product.productId} style={{ paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderTopColor: C.line, gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: SERIES_COLORS[index % SERIES_COLORS.length] }} />
              <Text style={{ flex: 1, color: C.ink, fontFamily: F.bold, fontSize: 14 }}>{product.productName}</Text>
              <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 12 }}>
                Preço {perLiter(toBig(product.currentPriceCentsPerLiter))} · custo{" "}
                {perLiter(toBig(product.currentAverageCostCentsPerLiter))}
              </Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: narrow ? 10 : 0 }}>
              {cells.map(([label, value, strong]) => (
                <View key={label} style={{ flexBasis: narrow ? "30%" : undefined, flex: narrow ? undefined : 1, flexGrow: 1, gap: 2 }}>
                  <Text style={{ color: C.muted, fontFamily: F.bold, fontSize: 10 }}>{label.toUpperCase()}</Text>
                  <Text style={{ color: C.ink, fontFamily: strong ? F.bold : F.regular, fontSize: 13 }}>{value}</Text>
                </View>
              ))}
            </View>
          </View>
        );
      })}
    </Card>
  );
}

function MonthCard({ data }: { data: Summary }) {
  const { month } = data;
  const t = month.totals;
  const name = monthName(month.month);
  const breakEven = month.breakEvenLitersPerDay;
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle
        title={`Mês de ${name}`}
        eyebrow={month.closed ? "MÊS FECHADO" : `${month.completedDays} DE ${month.daysInMonth} DIAS FECHADOS`}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Metric
          label={month.closed ? "Lucro operacional do mês" : "Lucro operacional até ontem"}
          value={cents(t.profitCents)}
          tone={t.profitCents !== null && t.profitCents < 0n ? "warning" : "good"}
          detail={`Faturamento ${formatCents(t.revenueCents)} · resultado após empréstimos ${cents(t.resultCents)}`}
        />
        {month.closed ? null : (
          <Metric
            label="Lucro operacional projetado"
            value={cents(month.projectedProfitCents)}
            tone={month.projectedProfitCents !== null && month.projectedProfitCents < 0n ? "warning" : "good"}
            detail="Ritmo dos dias fechados, despesas fixas inteiras"
          />
        )}
        {month.closed ? null : (
          <Metric
            label="Resultado projetado (DRE)"
            value={cents(month.projectedResultCents)}
            tone={month.projectedResultCents !== null && month.projectedResultCents < 0n ? "warning" : "good"}
            detail="Depois das parcelas de empréstimos e financiamentos"
          />
        )}
        <Metric label={month.closed ? "Volume do mês" : "Volume até ontem"} value={wholeLiters(t.liters)} detail={`Média ${wholeLiters(month.averageLitersPerDay)}/dia`} />
        {month.closed ? null : (
          <Metric
            label="Volume estimado do mês"
            value={wholeLiters(month.projectedLiters)}
            detail={month.projectedRevenueCents === null ? "A partir do 2º dia" : `Faturamento estimado ${formatCents(month.projectedRevenueCents)}`}
          />
        )}
        <Metric
          label="Ponto de equilíbrio"
          value={breakEven ? `${wholeLiters(breakEven)}/dia` : "—"}
          detail={breakEven ? "Volume que paga as despesas fixas" : "Cadastre as despesas fixas"}
        />
        {month.breakEvenWithFinancingLitersPerDay ? (
          <Metric
            label="Equilíbrio com empréstimos"
            value={`${wholeLiters(month.breakEvenWithFinancingLitersPerDay)}/dia`}
            detail="Volume que paga também as parcelas"
          />
        ) : null}
      </View>
    </View>
  );
}

function Charts({ data }: { data: Summary }) {
  const days = data.month.days;
  const names = data.products.map((product) => product.productName);
  const ids = data.products.map((product) => product.productId);
  const history = [...data.marginHistory, { month: data.month.month, byProduct: Object.fromEntries(data.products.map((p) => [p.productId, p.monthMarginPerLiterCents])), liters: "0" }];
  return (
    <View style={{ gap: 12 }}>
      <Card style={{ gap: 12 }}>
        <Label>{`LUCRO OPERACIONAL POR DIA · ${monthName(data.month.month).toUpperCase()}`}</Label>
        <SignedBarChart
          points={days.map((day) => ({
            key: day.date,
            label: day.date.slice(8, 10),
            // Today is in progress: leave it out instead of showing a misleading loss.
            value: day.date === data.today || day.profitCents === null ? null : Number(day.profitCents),
            display: day.date === data.today ? "dia em andamento" : day.profitCents === null ? "indisponível" : formatCents(day.profitCents),
          }))}
        />
        <Body size={11}>Barras verdes: lucro. Laranja: prejuízo. O dia de hoje entra depois de encerrado.</Body>
      </Card>
      <Card style={{ gap: 12 }}>
        <Label>VOLUME DIÁRIO POR COMBUSTÍVEL</Label>
        <StackedBarChart
          points={days.map((day) => ({
            key: day.date,
            label: Number(day.date.slice(8, 10)) % 5 === 1 ? day.date.slice(8, 10) : "",
            values: ids.map((id) => Number(litersToMilli(day.litersByProduct[id] ?? "0")) / 1000),
            display: wholeLiters(day.liters),
          }))}
          series={names}
          highlightLast
        />
      </Card>
      <Card style={{ gap: 12 }}>
        <Label>MARGEM POR LITRO · ÚLTIMOS 12 MESES</Label>
        <LineChart
          labels={history.map((point) => monthShort(point.month))}
          series={data.products.map((product) => ({
            name: product.productName,
            values: history.map((point) => {
              const value = point.byProduct[product.productId];
              return value === null || value === undefined ? null : Number(value);
            }),
          }))}
          format={(value) => `${formatCents(BigInt(Math.round(value)))}/L`}
        />
        <Body size={11}>Venda menos custo do combustível, por litro. O último ponto é o mês atual.</Body>
      </Card>
    </View>
  );
}

function CostsOfMonth({ data }: { data: Summary }) {
  const router = useRouter();
  const grouped = new Map<string, { label: string; value: bigint }>();
  for (const [category, value] of Object.entries(data.month.expensesByCategory)) {
    if (costKind(category) === "receita") continue;
    const group = costGroupOf(category);
    const current = grouped.get(group.id) ?? { label: group.label, value: 0n };
    current.value += BigInt(value);
    grouped.set(group.id, current);
  }
  const rows = [...grouped.entries()]
    .map(([key, group]) => ({ key, label: group.label, value: Number(group.value), display: formatCents(group.value) }))
    .concat(
      data.month.totals.feesCents > 0n
        ? [{ key: "taxas", label: "Taxas de Pix e cartão (até hoje)", value: Number(data.month.totals.feesCents), display: formatCents(data.month.totals.feesCents) }]
        : [],
    )
    .sort((a, b) => b.value - a.value);
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <Label>{`CUSTOS DE ${monthName(data.month.month).toUpperCase()}`}</Label>
        <Pressable accessibilityRole="link" onPress={() => router.push("/gestao/despesas" as never)}>
          <Text style={{ color: C.green, fontFamily: F.bold, fontSize: 12 }}>Lançar despesas →</Text>
        </Pressable>
      </View>
      {rows.length ? (
        <ShareBars rows={rows} />
      ) : (
        <Body>Nenhum custo cadastrado. Lance as despesas fixas e as taxas das maquininhas para o lucro ficar completo.</Body>
      )}
      <Body size={11}>Custos fixos pelo valor mensal inteiro; despesas variáveis lançadas até hoje.</Body>
    </Card>
  );
}
