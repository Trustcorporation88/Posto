import React, { useState } from "react";
import { ActivityIndicator, Pressable, Text, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers";
import { Body, Button, C, Card, Chip, F, Field, Icon, Label, Notice, SectionTitle } from "@/components/sobra/ui";
import { GestaoShell, useMe } from "@/components/sobra/gestao/gestao-shell";
import { Metric, SERIES_COLORS } from "@/components/sobra/gestao/dashboard-charts";
import { formatCents, formatMilliLiters } from "@/lib/business/fuel-domain";
import { litersToMilli } from "@/lib/business/dashboard";
import { FEE_METHOD_LABELS } from "@/lib/business/cost-labels";
import { COST_GROUPS, costLabel } from "@/lib/business/cost-catalog";
import { formatKpiValue, kpiInput } from "@/lib/business/kpis";
import { trpc } from "@/lib/trpc";

type Summary = inferRouterOutputs<AppRouter>["profit"]["summary"];
type FixedCost = inferRouterOutputs<AppRouter>["costs"]["overview"]["fixedCosts"][number];

const PROFIT_ROLES = ["owner", "manager", "finance_viewer"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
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
const toBig = (value: bigint | number | string | null) => (value === null ? null : BigInt(value));
/** Cents as the user types them: 1234567 → "12345,67". */
const centsInput = (value: bigint) => `${value / 100n},${(value % 100n).toString().padStart(2, "0")}`;
const shortMonth = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1].slice(0, 3)}/${month.slice(0, 4)}`;

export default function Resumo() {
  const session = useMe();
  const role = (session.data as { role?: string } | null | undefined)?.role ?? "";
  const allowed = PROFIT_ROLES.includes(role);
  const now = currentMonth();
  const wide = useWindowDimensions().width >= 1180;
  const months = trpc.costs.months.useQuery(undefined, { enabled: allowed });
  const [chosen, setChosen] = useState<string | null>(null);
  // Until the user picks one: the current month when it has data, else the latest month with data.
  const list = months.data?.months ?? [];
  const month = chosen ?? (list.length === 0 || list.includes(now) ? now : list[0]);
  const query = trpc.profit.summary.useQuery(
    { date: month === now ? undefined : lastDayOf(month) },
    { enabled: allowed && !months.isLoading, refetchInterval: 120_000, refetchOnWindowFocus: true },
  );
  const data = query.data;
  const fixed = trpc.costs.overview.useQuery({ month }, { enabled: allowed && !months.isLoading });
  const content =
    query.isLoading || months.isLoading ? (
      <Card style={{ alignItems: "center", gap: 10 }}>
        <ActivityIndicator color={C.green} />
        <Body>Montando o resumo…</Body>
      </Card>
    ) : query.error || !data ? (
      <Notice warning>Não foi possível montar o resumo. Verifique a conexão e tente de novo.</Notice>
    ) : (
      <>
        <MonthTitle month={month} data={data} />
        {data.products.length === 0 ? (
          <Notice>
            Ainda não há combustíveis cadastrados: a parte do combustível aparece depois do cadastro e das leituras de encerrante, em
            Combustíveis. As contas, as metas e as rubricas já podem ser lançadas aqui.
          </Notice>
        ) : null}
        <Headline data={data} />
        <Kpis data={data} month={month} />
        <Accounts data={data} month={month} />
        {data.products.length > 0 ? <Fuels data={data} /> : null}
        <Statement data={data} month={month} fixedCosts={fixed.data?.fixedCosts ?? []} />
        <Indicators data={data} />
        <Body size={11}>
          Valores gerenciais: venda e custo do combustível pelas leituras de encerrante e pelo custo médio das cargas; demais linhas como
          lançadas em Despesas. Não substitui o DRE contábil.
        </Body>
      </>
    );
  return (
    <GestaoShell title="Resumo geral" subtitle="Escolha o mês na lista para ver o resultado dele: contas, KPIs, rubricas do DRE e resultado.">
      {!session.data ? null : !allowed ? (
        <Notice>O resumo financeiro é visto pelo proprietário, pelo gerente e pela consulta financeira.</Notice>
      ) : wide ? (
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 20 }}>
          <MonthList months={list} now={now} selected={month} onSelect={setChosen} vertical />
          <View style={{ flex: 1, minWidth: 0, gap: 24 }}>{content}</View>
        </View>
      ) : (
        <View style={{ gap: 24 }}>
          <MonthList months={list} now={now} selected={month} onSelect={setChosen} />
          {content}
        </View>
      )}
    </GestaoShell>
  );
}

/** Months with data, newest first. Beside the summary on wide screens, a row on top otherwise. */
function MonthList({ months, now, selected, onSelect, vertical }: { months: string[]; now: string; selected: string; onSelect: (month: string) => void; vertical?: boolean }) {
  const items = months.length ? months : [now];
  const years = [...new Set(items.map((month) => month.slice(0, 4)))];
  const item = (month: string) => {
    const active = month === selected;
    return (
      <Pressable
        key={month}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        onPress={() => onSelect(month)}
        style={{
          paddingVertical: vertical ? 10 : 8,
          paddingHorizontal: 14,
          borderRadius: 12,
          backgroundColor: active ? C.green : C.white,
          borderWidth: 1,
          borderColor: active ? C.green : C.line,
          gap: 1,
        }}
      >
        <Text style={{ color: active ? C.white : C.ink, fontFamily: F.bold, fontSize: 14 }}>
          {capitalize(MONTHS[Number(month.slice(5, 7)) - 1])}
          {vertical ? "" : ` ${month.slice(0, 4)}`}
        </Text>
        <Text style={{ color: active ? C.white : C.muted, fontFamily: F.regular, fontSize: 11 }}>{month === now ? "Em andamento" : "Fechado"}</Text>
      </Pressable>
    );
  };
  if (!vertical) {
    return (
      <View style={{ gap: 8 }}>
        <Label>MESES</Label>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{items.map(item)}</View>
      </View>
    );
  }
  return (
    <Card style={{ width: 190, gap: 8, padding: 14 }}>
      <Label>MESES</Label>
      {years.map((year) => (
        <View key={year} style={{ gap: 6 }}>
          <Text style={{ color: C.muted, fontFamily: F.bold, fontSize: 12 }}>{year}</Text>
          {items.filter((month) => month.startsWith(year)).map(item)}
        </View>
      ))}
      <Body size={11}>Toque no mês para ver o resultado dele.</Body>
    </Card>
  );
}

function MonthTitle({ month, data }: { month: string; data: Summary }) {
  const status = data.month.closed
    ? "Mês fechado"
    : data.month.completedDays === 0
      ? "Mês começando: nenhum dia fechado ainda"
      : `Parcial: ${data.month.completedDays} de ${data.month.daysInMonth} dias fechados (até ontem)`;
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ color: C.ink, fontFamily: F.heading, fontSize: 22 }}>{capitalize(monthLabel(month))}</Text>
      <Body size={12}>{status}</Body>
    </View>
  );
}

/** Revenue and cost lines of a month, from the amounts counted in the result. */
function linesOf(data: Summary) {
  return Object.entries(data.month.lines).map(([category, value]) => ({ category, value: BigInt(value) }));
}

function Headline({ data }: { data: Summary }) {
  const { month, total } = data;
  const t = month.totals;
  const milli = litersToMilli(t.liters);
  const entered = data.accounts.filter((account) => account.profitCents !== null).length;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
      <Metric
        label="Lucro operacional total"
        value={cents(toBig(total.operatingProfitCents))}
        tone={negative(toBig(total.operatingProfitCents)) ? "warning" : "good"}
        detail={entered === data.accounts.length ? "Posto, conveniência, lubrificantes e Pit Stop" : `Posto e ${entered} de ${data.accounts.length} contas lançadas`}
      />
      <Metric
        label={month.closed ? "Resultado total do mês" : "Resultado total até ontem"}
        value={cents(toBig(total.resultCents))}
        tone={negative(toBig(total.resultCents)) ? "warning" : "good"}
        detail="Depois dos empréstimos e juros"
      />
      <Metric
        label="Lucro operacional do posto"
        value={cents(t.profitCents)}
        tone={negative(t.profitCents) ? "warning" : "good"}
        detail={`${pct(t.profitCents, t.revenueCents)} da venda de combustível`}
      />
      <Metric label="Litros vendidos" value={wholeLiters(milli)} detail={month.averageLitersPerDay ? `Média ${wholeLiters(litersToMilli(month.averageLitersPerDay))}/dia` : undefined} />
      {month.closed || month.projectedResultCents === null ? null : (
        <Metric
          label="Resultado projetado do posto"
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

const STATUS = {
  atingida: { label: "Meta atingida", color: C.green, background: C.lime },
  perto: { label: "Perto da meta", color: "#9A6A12", background: "#FBF3E2" },
  fora: { label: "Fora da meta", color: C.orange, background: C.orangeBg },
  "sem-meta": { label: "Sem meta", color: C.muted, background: C.light },
  "sem-dados": { label: "Sem dados no mês", color: C.muted, background: C.light },
} as const;

function Kpis({ data, month }: { data: Summary; month: string }) {
  const [editing, setEditing] = useState<string | null>(null);
  const prorated = !data.month.closed && data.month.completedDays > 0;
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="KPIs e metas" eyebrow={prorated ? `METAS DO MÊS PROPORCIONAIS A ${data.month.completedDays} DE ${data.month.daysInMonth} DIAS` : "REALIZADO CONTRA A META"} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {data.kpis.map((kpi) => {
          const status = STATUS[kpi.status];
          const actual = toBig(kpi.actual);
          const target = toBig(kpi.target);
          const full = toBig(kpi.fullTarget);
          return (
            <View key={kpi.key} style={{ flexGrow: 1, flexBasis: 260, backgroundColor: status.background, borderRadius: 16, padding: 16, gap: 6 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ color: C.muted, fontFamily: F.bold, fontSize: 10, letterSpacing: 0.6 }}>{kpi.label.toUpperCase()}</Text>
                <Text style={{ color: status.color, fontFamily: F.bold, fontSize: 10 }}>{status.label.toUpperCase()}</Text>
              </View>
              <Text style={{ color: C.ink, fontFamily: F.heading, fontSize: 22 }}>{actual === null ? "—" : formatKpiValue(kpi.key, actual)}</Text>
              <Text style={{ color: C.ink, fontFamily: F.regular, fontSize: 12 }}>
                {target === null
                  ? "Nenhuma meta definida"
                  : `${kpi.better === "menor" ? "Teto" : "Meta"} ${formatKpiValue(kpi.key, target)}${full !== null && full !== target ? ` (mês: ${formatKpiValue(kpi.key, full)})` : ""}${kpi.attainment !== null ? ` · ${(kpi.attainment / 10).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : ""}`}
              </Text>
              {kpi.attainment !== null ? (
                <View style={{ height: 6, borderRadius: 3, backgroundColor: "rgba(0,0,0,0.08)", overflow: "hidden" }}>
                  <View style={{ width: `${Math.max(0, Math.min(100, kpi.attainment / 10))}%`, height: 6, backgroundColor: status.color }} />
                </View>
              ) : null}
              <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 11 }}>{kpi.help}</Text>
              {data.canEdit && editing !== kpi.key ? (
                <Pressable accessibilityRole="button" onPress={() => setEditing(kpi.key)}>
                  <Text style={{ color: C.green, fontFamily: F.bold, fontSize: 12, textDecorationLine: "underline" }}>{full === null ? "Definir meta" : "Alterar meta"}</Text>
                </Pressable>
              ) : null}
              {editing === kpi.key ? <KpiEditor kpi={kpi.key} label={kpi.label} current={full} month={month} onDone={() => setEditing(null)} /> : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

function KpiEditor(props: { kpi: string; label: string; current: bigint | null; month: string; onDone: () => void }) {
  const refresh = useRefresh();
  const [value, setValue] = useState(props.current === null ? "" : kpiInput(props.kpi, props.current));
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const save = trpc.costs.setKpiTarget.useMutation({
    onSuccess: async () => {
      await refresh();
      props.onDone();
    },
    onError: (e) => setError(e.message),
  });
  const unit = props.kpi === "litros_dia" ? "litros por dia" : props.kpi.endsWith("_litro") ? "R$ por litro" : "R$ no mês";
  return (
    <View style={{ gap: 8, paddingTop: 4 }}>
      {review ? (
        <Review
          text={`${props.label}: meta de ${value} (${unit}) a partir de ${shortMonth(props.month)}.`}
          pending={save.isPending}
          error={error}
          onConfirm={() => save.mutate({ kpi: props.kpi, value, fromMonth: props.month })}
          onBack={() => setReview(false)}
        />
      ) : (
        <>
          <Field label={`Meta (${unit}), a partir de ${shortMonth(props.month)}`} value={value} onChangeText={setValue} keyboardType="decimal-pad" />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button compact disabled={!value.trim()} onPress={() => { setError(""); setReview(true); }}>
              Revisar
            </Button>
            <Button compact variant="ghost" onPress={props.onDone}>
              Cancelar
            </Button>
          </View>
        </>
      )}
    </View>
  );
}

/** Two-step save, as everywhere in the system: review first, then "Confirmar e registrar". */
function Review({ text, pending, error, onConfirm, onBack }: { text: string; pending: boolean; error: string; onConfirm: () => void; onBack: () => void }) {
  return (
    <View style={{ gap: 10, backgroundColor: C.light, borderRadius: 12, padding: 14 }}>
      <Label>CONFERÊNCIA</Label>
      <Text style={{ color: C.ink, fontFamily: F.medium, fontSize: 14 }}>{text}</Text>
      {error ? <Notice warning>{error}</Notice> : null}
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Button compact disabled={pending} onPress={onConfirm}>
          {pending ? "Registrando…" : "Confirmar e registrar"}
        </Button>
        <Button compact variant="ghost" disabled={pending} onPress={onBack}>
          Voltar e corrigir
        </Button>
      </View>
    </View>
  );
}

function useRefresh() {
  const utils = trpc.useUtils();
  return async () => {
    await Promise.all([utils.profit.summary.invalidate(), utils.costs.overview.invalidate()]);
  };
}

/** Posto plus the separate accounts: the operating profit of the whole business. */
function Accounts({ data, month }: { data: Summary; month: string }) {
  const t = data.month.totals;
  const [editing, setEditing] = useState<string | null>(null);
  const total = data.total;
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Lucro operacional total" eyebrow="POSTO E CONTAS SEPARADAS" />
      <Card style={{ gap: 0 }}>
        <AccountLine
          name="Posto (combustível)"
          detail="Lucro operacional: margem do combustível menos todas as despesas do posto"
          sales={t.revenueCents}
          cost={null}
          profit={t.profitCents}
        />
        {data.accounts.map((account) => (
          <React.Fragment key={account.account}>
            <AccountLine
              name={account.label}
              detail="Vendas menos o custo dos produtos vendidos"
              sales={toBig(account.salesCents)}
              cost={toBig(account.costCents)}
              profit={toBig(account.profitCents)}
              action={data.canEdit && editing !== account.account ? (account.salesCents === null ? "Lançar" : "Alterar") : undefined}
              onAction={() => setEditing(account.account)}
            />
            {editing === account.account ? (
              <AccountEditor
                account={account.account}
                label={account.label}
                month={month}
                sales={toBig(account.salesCents)}
                cost={toBig(account.costCents)}
                onDone={() => setEditing(null)}
              />
            ) : null}
          </React.Fragment>
        ))}
        <Row label="Lucro operacional total" value={cents(toBig(total.operatingProfitCents))} strong />
        <Row label="Empréstimos e juros (todos os bancos)" value={formatCents(t.financingCents)} minus />
        <Row label={data.month.closed ? "Resultado total do mês" : "Resultado total até ontem"} value={cents(toBig(total.resultCents))} strong />
      </Card>
      <Body size={11}>
        Conveniência, lubrificantes e Pit Stop são contas separadas: lance as vendas e o custo dos produtos de cada uma pelo relatório do
        mês. O posto fica só com o combustível e as despesas dele.
      </Body>
    </View>
  );
}

function AccountLine(props: { name: string; detail: string; sales: bigint | null; cost: bigint | null; profit: bigint | null; action?: string; onAction?: () => void }) {
  const narrow = useWindowDimensions().width < 760;
  const figures: [string, string][] = [
    ["Vendas", props.sales === null ? "Não lançado" : formatCents(props.sales)],
    ["Custo do produto", props.cost === null ? "—" : formatCents(props.cost)],
    ["Lucro", props.profit === null ? "—" : formatCents(props.profit)],
  ];
  return (
    <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.line, gap: 6, flexDirection: narrow ? "column" : "row", alignItems: narrow ? "stretch" : "center" }}>
      <View style={{ flex: narrow ? undefined : 1.4, gap: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ color: C.ink, fontFamily: F.bold, fontSize: 14 }}>{props.name}</Text>
          {props.action ? (
            <Pressable accessibilityRole="button" onPress={props.onAction}>
              <Text style={{ color: C.green, fontFamily: F.bold, fontSize: 12, textDecorationLine: "underline" }}>{props.action}</Text>
            </Pressable>
          ) : null}
        </View>
        <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 11 }}>{props.detail}</Text>
      </View>
      <View style={{ flex: narrow ? undefined : 2, flexDirection: "row" }}>
        {figures.map(([label, value]) => (
          <View key={label} style={{ flex: 1, alignItems: narrow ? "flex-start" : "flex-end", gap: 1 }}>
            <Text style={{ color: C.muted, fontFamily: F.bold, fontSize: 10 }}>{label.toUpperCase()}</Text>
            <Text style={{ color: label === "Lucro" && negative(props.profit) ? C.orange : C.ink, fontFamily: label === "Lucro" ? F.bold : F.regular, fontSize: 13 }}>
              {value}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function AccountEditor(props: { account: string; label: string; month: string; sales: bigint | null; cost: bigint | null; onDone: () => void }) {
  const refresh = useRefresh();
  const [sales, setSales] = useState(props.sales === null ? "" : centsInput(props.sales));
  const [cost, setCost] = useState(props.cost === null ? "" : centsInput(props.cost));
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const save = trpc.costs.recordAccountMonth.useMutation({
    onSuccess: async () => {
      await refresh();
      props.onDone();
    },
    onError: (e) => setError(e.message),
  });
  return (
    <View style={{ gap: 10, paddingBottom: 12 }}>
      {review ? (
        <Review
          text={`${props.label}, ${monthLabel(props.month)}: vendas R$ ${sales}, custo dos produtos R$ ${cost}.`}
          pending={save.isPending}
          error={error}
          onConfirm={() => save.mutate({ account: props.account, month: props.month, sales, cost })}
          onBack={() => setReview(false)}
        />
      ) : (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            <View style={{ flexGrow: 1, minWidth: 160 }}>
              <Field label="Vendas do mês (R$)" value={sales} onChangeText={setSales} keyboardType="decimal-pad" placeholder="Ex.: 34873,62" />
            </View>
            <View style={{ flexGrow: 1, minWidth: 160 }}>
              <Field label="Custo dos produtos vendidos (R$)" value={cost} onChangeText={setCost} keyboardType="decimal-pad" placeholder="Ex.: 20396,70" />
            </View>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button compact disabled={!sales.trim() || !cost.trim()} onPress={() => { setError(""); setReview(true); }}>
              Revisar
            </Button>
            <Button compact variant="ghost" onPress={props.onDone}>
              Cancelar
            </Button>
          </View>
        </>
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

/** The month as a DRE: each group closed with its total; open it to see and change its lines. */
function Statement({ data, month, fixedCosts }: { data: Summary; month: string; fixedCosts: FixedCost[] }) {
  const router = useRouter();
  const t = data.month.totals;
  const lines = linesOf(data);
  const known = new Set(COST_GROUPS.flatMap((group) => group.items.map((item) => item.key)));
  const active = fixedCosts.filter((cost) => cost.activeInMonth);
  const groups = COST_GROUPS.map((group) => {
    const items = group.items
      .map((item) => ({
        key: item.key,
        label: item.label,
        value: lines.find((line) => line.category === item.key)?.value ?? 0n,
        fixed: active.filter((cost) => cost.category === item.key),
      }))
      .filter((item) => item.value > 0n || item.fixed.length > 0);
    return { ...group, catalog: group.items, items, total: items.reduce((sum, item) => sum + item.value, 0n) };
  });
  const unknown = lines.filter((line) => !known.has(line.category) && line.value > 0n);
  const fees = (Object.keys(FEE_METHOD_LABELS) as (keyof typeof FEE_METHOD_LABELS)[]).filter((method) => BigInt(data.month.feesByMethod[method]) > 0n);
  const shown = (kind: string) => groups.filter((group) => group.kind === kind && (group.items.length > 0 || data.canEdit));
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Demonstrativo do posto" eyebrow="RUBRICAS DO DRE · TOQUE PARA ABRIR" />
      <Card style={{ gap: 0 }}>
        <Row label="Venda de combustível" value={formatCents(t.revenueCents)} detail="Litros dos encerrantes × preço vigente" />
        <Row label="Custo do combustível vendido" value={cents(t.costKnown ? t.fuelCostCents : null)} minus detail="Custo médio das cargas recebidas" />
        <Row label="Margem bruta do combustível" value={cents(t.grossMarginCents)} strong />
        {shown("receita").map((group) => (
          <Group key={group.id} label={`+ ${group.label}`} total={group.total} items={group.items} catalog={group.catalog} month={month} canEdit={data.canEdit} />
        ))}
        {t.feesCents > 0n ? (
          <>
            <Row label="Taxas de Pix e cartão" value={formatCents(t.feesCents)} minus />
            {fees.map((method) => (
              <Row key={method} label={FEE_METHOD_LABELS[method]} value={formatCents(BigInt(data.month.feesByMethod[method]))} indent />
            ))}
          </>
        ) : null}
        {shown("despesa").map((group) => (
          <Group key={group.id} label={group.label} total={group.total} items={group.items} catalog={group.catalog} month={month} canEdit={data.canEdit} minus share={pct(group.total, t.revenueCents)} />
        ))}
        {unknown.map((line) => (
          <Row key={line.category} label={costLabel(line.category)} value={formatCents(line.value)} minus />
        ))}
        <Row label="Lucro operacional do posto" value={cents(t.profitCents)} strong />
        {shown("financiamento").map((group) => (
          <Group key={group.id} label="Empréstimos e juros (todos os bancos)" total={group.total} items={group.items} catalog={group.catalog} month={month} canEdit={data.canEdit} minus />
        ))}
        <Row label={data.month.closed ? "Resultado do posto no mês" : "Resultado do posto até ontem"} value={cents(t.resultCents)} strong />
      </Card>
      <Body size={11}>
        {data.month.closed ? "" : "Mês em andamento: as linhas fixas entram pela parcela dos dias já fechados. "}
        Alterar muda o valor mensal a partir de {monthLabel(month)}; o valor anterior continua no histórico. Despesas avulsas (férias, IRPJ,
        IBAMA…) são corrigidas em Despesas.
      </Body>
      <Pressable accessibilityRole="link" onPress={() => router.push("/gestao/despesas" as never)}>
        <Text style={{ color: C.green, fontFamily: F.bold, fontSize: 12 }}>Abrir Despesas para lançar uma linha nova →</Text>
      </Pressable>
    </View>
  );
}

type GroupItem = { key: string; label: string; value: bigint; fixed: FixedCost[] };

function Group(props: {
  label: string;
  total: bigint;
  items: GroupItem[];
  catalog: readonly { key: string; label: string }[];
  month: string;
  canEdit: boolean;
  minus?: boolean;
  share?: string;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: C.line }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 }}
      >
        <Icon name={open ? "chevron-down" : "chevron-right"} size={16} color={C.muted} />
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={{ color: C.ink, fontFamily: F.medium, fontSize: 14 }}>
            {props.minus ? "− " : ""}
            {props.label}
          </Text>
          <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 11 }}>
            {props.items.length} {props.items.length === 1 ? "linha" : "linhas"}
            {props.share ? ` · ${props.share} da venda de combustível` : ""}
          </Text>
        </View>
        <Text style={{ flexShrink: 0, color: props.minus ? C.orange : C.ink, fontFamily: F.medium, fontSize: 14 }}>{formatCents(props.total)}</Text>
      </Pressable>
      {open ? (
        <View style={{ paddingLeft: 26, paddingBottom: 8 }}>
          {props.items.map((item) => (
            <GroupLine key={item.key} item={item} month={props.month} canEdit={props.canEdit} />
          ))}
          {props.items.length === 0 ? <Body size={12}>Nenhuma linha neste mês.</Body> : null}
          {props.canEdit && !adding ? (
            <Pressable accessibilityRole="button" onPress={() => setAdding(true)} style={{ paddingVertical: 6 }}>
              <Text style={{ color: C.green, fontFamily: F.bold, fontSize: 12 }}>+ Adicionar linha</Text>
            </Pressable>
          ) : null}
          {adding ? <AddLine catalog={props.catalog} month={props.month} onDone={() => setAdding(false)} /> : null}
        </View>
      ) : null}
    </View>
  );
}

function GroupLine({ item, month, canEdit }: { item: GroupItem; month: string; canEdit: boolean }) {
  const [editing, setEditing] = useState<number | null>(null);
  const single = item.fixed.length === 1 ? item.fixed[0] : null;
  return (
    <View style={{ paddingVertical: 5, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Text style={{ color: C.ink, fontFamily: F.regular, fontSize: 13 }}>{item.label}</Text>
          {canEdit && single && editing === null ? (
            <Pressable accessibilityRole="button" onPress={() => setEditing(single.id)}>
              <Text style={{ color: C.green, fontFamily: F.bold, fontSize: 12, textDecorationLine: "underline" }}>Alterar</Text>
            </Pressable>
          ) : null}
        </View>
        <Text style={{ flexShrink: 0, color: C.ink, fontFamily: F.regular, fontSize: 13 }}>{formatCents(item.value)}</Text>
      </View>
      {item.fixed.length > 1
        ? item.fixed.map((cost) => (
            <View key={cost.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 12 }}>
              <Text style={{ flex: 1, color: C.muted, fontFamily: F.regular, fontSize: 12 }}>
                {cost.description} · {formatCents(BigInt(cost.monthlyAmountCents))}/mês
              </Text>
              {canEdit && editing === null ? (
                <Pressable accessibilityRole="button" onPress={() => setEditing(cost.id)}>
                  <Text style={{ color: C.green, fontFamily: F.bold, fontSize: 12, textDecorationLine: "underline" }}>Alterar</Text>
                </Pressable>
              ) : null}
            </View>
          ))
        : null}
      {editing !== null ? (
        <FixedEditor cost={item.fixed.find((cost) => cost.id === editing)!} month={month} onDone={() => setEditing(null)} />
      ) : null}
    </View>
  );
}

function AddLine({ catalog, month, onDone }: { catalog: readonly { key: string; label: string }[]; month: string; onDone: () => void }) {
  const refresh = useRefresh();
  const [category, setCategory] = useState(catalog[0]?.key ?? "");
  const [description, setDescription] = useState(catalog[0]?.label ?? "");
  const [amount, setAmount] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const save = trpc.costs.addFixedCost.useMutation({
    onSuccess: async () => {
      await refresh();
      onDone();
    },
    onError: (e) => setError(e.message),
  });
  return (
    <View style={{ gap: 10, paddingVertical: 8 }}>
      {review ? (
        <Review
          text={`Nova linha mensal: ${description}, R$ ${amount} por mês a partir de ${shortMonth(month)}.`}
          pending={save.isPending}
          error={error}
          onConfirm={() => save.mutate({ category, description, monthlyAmount: amount, startMonth: month })}
          onBack={() => setReview(false)}
        />
      ) : (
        <>
          <Label>LINHA</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {catalog.map((item) => (
              <Chip
                key={item.key}
                selected={category === item.key}
                onPress={() => {
                  setCategory(item.key);
                  setDescription(item.label);
                }}
              >
                {item.label}
              </Chip>
            ))}
          </View>
          <Field label="Descrição" value={description} onChangeText={setDescription} />
          <Field label={`Valor mensal (R$), a partir de ${shortMonth(month)}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Ex.: 12710,44" />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button compact disabled={!amount.trim() || description.trim().length < 3} onPress={() => { setError(""); setReview(true); }}>
              Revisar
            </Button>
            <Button compact variant="ghost" onPress={onDone}>
              Cancelar
            </Button>
          </View>
        </>
      )}
    </View>
  );
}

function FixedEditor({ cost, month, onDone }: { cost: FixedCost; month: string; onDone: () => void }) {
  const refresh = useRefresh();
  const current = BigInt(cost.monthlyAmountCents);
  const [amount, setAmount] = useState(centsInput(current));
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const save = trpc.costs.changeFixedCost.useMutation({
    onSuccess: async () => {
      await refresh();
      onDone();
    },
    onError: (e) => setError(e.message),
  });
  return (
    <View style={{ gap: 10, paddingVertical: 8 }}>
      {review ? (
        <Review
          text={`${cost.description}: R$ ${amount} por mês a partir de ${shortMonth(month)}, no lugar de ${formatCents(current)}.`}
          pending={save.isPending}
          error={error}
          onConfirm={() => save.mutate({ id: cost.id, monthlyAmount: amount, fromMonth: month })}
          onBack={() => setReview(false)}
        />
      ) : (
        <>
          <Field label={`Novo valor mensal (R$), a partir de ${shortMonth(month)}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button compact disabled={!amount.trim()} onPress={() => { setError(""); setReview(true); }}>
              Revisar
            </Button>
            <Button compact variant="ghost" onPress={onDone}>
              Cancelar
            </Button>
          </View>
        </>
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
