import React, { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Body, Button, C, Card, Chip, F, Field, Label, Notice, SectionTitle } from "@/components/sobra/ui";
import { GestaoShell, useBusinessCsrf, useMe } from "@/components/sobra/gestao/gestao-shell";
import { formatCents } from "@/lib/business/fuel-domain";
import { FEE_METHOD_LABELS, formatBasisPoints } from "@/lib/business/cost-labels";
import { COST_GROUPS, costGroupOf, costKind, costLabel } from "@/lib/business/cost-catalog";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers";

type Category = string;
type FeeMethod = keyof typeof FEE_METHOD_LABELS;

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;
const shiftMonth = (month: string, delta: number) => {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year, value - 1 + delta, 1)).toISOString().slice(0, 7);
};
const todayLocal = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const brDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

/** Two-step save: the form shows a review line, and only "Confirmar e registrar" writes. */
function ReviewBar({
  summary,
  pending,
  error,
  onConfirm,
  onBack,
}: {
  summary: string;
  pending: boolean;
  error: string;
  onConfirm: () => void;
  onBack: () => void;
}) {
  return (
    <View style={{ gap: 10, backgroundColor: C.light, borderRadius: 12, padding: 14 }}>
      <Label>CONFERÊNCIA</Label>
      <Text style={{ color: C.ink, fontFamily: F.medium, fontSize: 14 }}>{summary}</Text>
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

/** Two steps, as in the DRE: first the group (Pessoal, Impostos…), then the line. */
function CategoryChoice({ value, onChange }: { value: Category; onChange: (value: Category) => void }) {
  const group = costGroupOf(value);
  return (
    <View style={{ gap: 8 }}>
      <Label>GRUPO DO DRE</Label>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {COST_GROUPS.map((item) => (
          <Chip key={item.id} selected={group.id === item.id} onPress={() => onChange(item.items[0].key)}>
            {item.label}
          </Chip>
        ))}
      </View>
      <Label>LINHA</Label>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {group.items.map((item) => (
          <Chip key={item.key} selected={value === item.key} onPress={() => onChange(item.key)}>
            {item.label}
          </Chip>
        ))}
      </View>
      {group.kind === "receita" ? (
        <Body size={11}>Receitas somam no resultado. Combustível não entra aqui: é calculado pelas leituras dos bicos.</Body>
      ) : group.kind === "financiamento" ? (
        <Body size={11}>Parcelas de empréstimos e financiamentos saem depois do lucro operacional, como no DRE.</Body>
      ) : null}
    </View>
  );
}

const kindLabel = (category: string) =>
  costKind(category) === "receita" ? "Receita" : costKind(category) === "financiamento" ? "Empréstimo/financiamento" : "Despesa";

export default function Despesas() {
  const session = useMe();
  const csrf = useBusinessCsrf(Boolean(session.data));
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const overview = trpc.costs.overview.useQuery({ month }, { enabled: Boolean(session.data) });
  const data = overview.data;
  const ready = Boolean(csrf.data?.token);

  return (
    <GestaoShell title="Despesas e receitas" subtitle="As linhas do seu DRE: pessoal, impostos, diversos, banco, Ipiranga, empréstimos e outras receitas.">
      {overview.isLoading ? (
        <Card style={{ alignItems: "center", gap: 10 }}>
          <ActivityIndicator color={C.green} />
          <Body>Carregando os custos…</Body>
        </Card>
      ) : overview.error || !data ? (
        <Notice warning>{overview.error?.message ?? "Não foi possível carregar as despesas."}</Notice>
      ) : (
        <>
          {!data.canEdit ? <Notice>Seu perfil consulta os custos. Somente proprietário ou gerente registram.</Notice> : null}
          <FeeRates data={data} canEdit={data.canEdit && ready} onSaved={() => overview.refetch()} />
          <FixedCosts data={data} canEdit={data.canEdit && ready} onSaved={() => overview.refetch()} />
          <MonthExpenses
            data={data}
            month={month}
            setMonth={setMonth}
            canEdit={data.canEdit && ready}
            onSaved={() => overview.refetch()}
          />
        </>
      )}
    </GestaoShell>
  );
}

type Overview = inferRouterOutputs<AppRouter>["costs"]["overview"];

function FeeRates({ data, canEdit, onSaved }: { data: Overview; canEdit: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState<FeeMethod | null>(null);
  const [percent, setPercent] = useState("");
  const [from, setFrom] = useState(todayLocal());
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const save = trpc.costs.setFeeRate.useMutation({
    onSuccess: () => {
      setEditing(null);
      setReview(false);
      setPercent("");
      onSaved();
    },
    onError: (e) => setError(e.message),
  });
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Taxas das maquininhas" eyebrow="APLICADAS SOBRE OS RECEBIMENTOS DO CAIXA" />
      <Card style={{ gap: 12 }}>
        {(Object.keys(FEE_METHOD_LABELS) as FeeMethod[]).map((method) => {
          const rate = data.feeRates[method];
          return (
            <View key={method} style={{ gap: 10, paddingVertical: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <View>
                  <Text style={{ color: C.ink, fontFamily: F.bold, fontSize: 14 }}>{FEE_METHOD_LABELS[method]}</Text>
                  <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 12 }}>
                    {rate ? `desde ${brDate(rate.effectiveFrom)}` : "não informada: entra como 0%"}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Text style={{ color: rate ? C.ink : C.orange, fontFamily: F.heading, fontSize: 18 }}>
                    {rate ? formatBasisPoints(rate.basisPoints) : "—"}
                  </Text>
                  {canEdit && editing !== method ? (
                    <Button
                      compact
                      variant="secondary"
                      onPress={() => {
                        setEditing(method);
                        setReview(false);
                        setError("");
                        setPercent(rate ? (rate.basisPoints / 100).toFixed(2).replace(".", ",") : "");
                      }}
                    >
                      {rate ? "Alterar" : "Informar"}
                    </Button>
                  ) : null}
                </View>
              </View>
              {editing === method ? (
                review ? (
                  <ReviewBar
                    summary={`Taxa de ${FEE_METHOD_LABELS[method]}: ${percent}% a partir de ${brDate(from)}. As taxas anteriores continuam valendo para os dias antes dessa data.`}
                    pending={save.isPending}
                    error={error}
                    onBack={() => setReview(false)}
                    onConfirm={() => save.mutate({ method, percent, effectiveFrom: from })}
                  />
                ) : (
                  <View style={{ gap: 10 }}>
                    <Field label="Taxa (%)" value={percent} onChangeText={setPercent} keyboardType="decimal-pad" placeholder="Ex.: 1,99" />
                    <Field label="Vale a partir de (AAAA-MM-DD)" value={from} onChangeText={setFrom} autoCapitalize="none" />
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Button compact disabled={!percent.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(from)} onPress={() => setReview(true)}>
                        Revisar
                      </Button>
                      <Button compact variant="ghost" onPress={() => setEditing(null)}>
                        Cancelar
                      </Button>
                    </View>
                  </View>
                )
              ) : null}
            </View>
          );
        })}
        <Body size={11}>Dinheiro não tem taxa. Use a taxa efetiva do seu contrato com a credenciadora.</Body>
      </Card>
    </View>
  );
}

function FixedCosts({ data, canEdit, onSaved }: { data: Overview; canEdit: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>("pessoal.funcionarios");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [start, setStart] = useState(data.month);
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [ending, setEnding] = useState<number | null>(null);
  const reset = () => {
    setOpen(false);
    setReview(false);
    setDescription("");
    setAmount("");
    setError("");
  };
  const add = trpc.costs.addFixedCost.useMutation({ onSuccess: () => { reset(); onSaved(); }, onError: (e) => setError(e.message) });
  const end = trpc.costs.endFixedCost.useMutation({ onSuccess: () => { setEnding(null); onSaved(); }, onError: (e) => setError(e.message) });
  const active = data.fixedCosts.filter((cost) => cost.activeInMonth);
  // Revenue lines are entered here too, so they are totalled apart from the costs.
  const sumOf = (revenue: boolean) =>
    active
      .filter((cost) => (costKind(cost.category) === "receita") === revenue)
      .reduce((sum, cost) => sum + BigInt(cost.monthlyAmountCents), 0n);
  const costTotal = sumOf(false);
  const revenueTotal = sumOf(true);
  const eyebrow = `${formatCents(costTotal)} DE CUSTOS${revenueTotal > 0n ? ` E ${formatCents(revenueTotal)} DE RECEITAS` : ""} EM ${monthLabel(data.month).toUpperCase()} · REPARTIDOS POR DIA`;
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Lançamentos mensais fixos" eyebrow={eyebrow} />
      <Card style={{ gap: 10 }}>
        {data.fixedCosts.length === 0 ? (
          <Body>Nenhum lançamento fixo. Cadastre as linhas que se repetem todo mês no seu DRE: salários, GPS, FGTS, CPFL, Ipiranga Imobiliária, parcelas de empréstimos.</Body>
        ) : (
          data.fixedCosts.map((cost) => (
            <View key={cost.id} style={{ gap: 6, paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line, opacity: cost.activeInMonth ? 1 : 0.55 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                <View style={{ flexShrink: 1 }}>
                  <Text style={{ color: C.ink, fontFamily: F.bold, fontSize: 14 }}>{cost.description}</Text>
                  <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 12 }}>
                    {costGroupOf(cost.category).label} · {costLabel(cost.category)} · desde {cost.startMonth.slice(5)}/{cost.startMonth.slice(0, 4)}
                    {cost.endMonth ? ` · até ${cost.endMonth.slice(5)}/${cost.endMonth.slice(0, 4)}` : ""}
                  </Text>
                </View>
                <Text style={{ color: C.ink, fontFamily: F.bold, fontSize: 14 }}>{formatCents(BigInt(cost.monthlyAmountCents))}/mês</Text>
              </View>
              {canEdit && !cost.endMonth ? (
                ending === cost.id ? (
                  <ReviewBar
                    summary={`Encerrar "${cost.description}" após ${monthLabel(data.month)}. Os meses até lá continuam com este custo.`}
                    pending={end.isPending}
                    error={error}
                    onBack={() => setEnding(null)}
                    onConfirm={() => end.mutate({ id: cost.id, endMonth: data.month })}
                  />
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { setError(""); setEnding(cost.id); }}
                    style={{ alignSelf: "flex-start" }}
                  >
                    <Text style={{ color: C.muted, fontFamily: F.medium, fontSize: 12, textDecorationLine: "underline" }}>
                      Encerrar este custo
                    </Text>
                  </Pressable>
                )
              ) : null}
            </View>
          ))
        )}
        {canEdit ? (
          open ? (
            <View style={{ gap: 10, paddingTop: 6 }}>
              <CategoryChoice value={category} onChange={setCategory} />
              <Field label="Descrição" value={description} onChangeText={setDescription} placeholder="Ex.: Salários e encargos da equipe" />
              <Field label="Valor mensal (R$)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Ex.: 12.500,00" />
              <Field label="A partir do mês (AAAA-MM)" value={start} onChangeText={setStart} autoCapitalize="none" />
              {review ? (
                <ReviewBar
                  summary={`${kindLabel(category)} · ${costLabel(category)}: ${description.trim()} · R$ ${amount} por mês a partir de ${start}.`}
                  pending={add.isPending}
                  error={error}
                  onBack={() => setReview(false)}
                  onConfirm={() => add.mutate({ category, description, monthlyAmount: amount, startMonth: start })}
                />
              ) : (
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button compact disabled={description.trim().length < 3 || !amount.trim() || !/^\d{4}-\d{2}$/.test(start)} onPress={() => setReview(true)}>
                    Revisar
                  </Button>
                  <Button compact variant="ghost" onPress={reset}>
                    Cancelar
                  </Button>
                </View>
              )}
            </View>
          ) : (
            <Button compact variant="secondary" icon="plus" onPress={() => { setStart(data.month); setOpen(true); }}>
              Adicionar lançamento fixo
            </Button>
          )
        ) : null}
      </Card>
    </View>
  );
}

function MonthExpenses({
  data,
  month,
  setMonth,
  canEdit,
  onSaved,
}: {
  data: Overview;
  month: string;
  setMonth: (month: string) => void;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>("diversos.despesas_gerais");
  const [date, setDate] = useState(todayLocal());
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [canceling, setCanceling] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const reset = () => {
    setOpen(false);
    setReview(false);
    setDescription("");
    setAmount("");
    setError("");
  };
  const add = trpc.costs.addExpense.useMutation({ onSuccess: () => { reset(); onSaved(); }, onError: (e) => setError(e.message) });
  const cancel = trpc.costs.cancelExpense.useMutation({
    onSuccess: () => { setCanceling(null); setReason(""); onSaved(); },
    onError: (e) => setError(e.message),
  });
  const valid = data.expenses.filter((expense) => !expense.canceled);
  const total = valid.reduce((sum, expense) => sum + BigInt(expense.amountCents), 0n);
  const thisMonth = todayLocal().slice(0, 7);
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Lançamentos avulsos do mês" eyebrow={`${formatCents(total)} EM ${valid.length} LANÇAMENTO(S)`} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Button compact variant="secondary" icon="chevron-left" onPress={() => setMonth(shiftMonth(month, -1))}>
          Mês anterior
        </Button>
        <Text style={{ flex: 1, textAlign: "center", color: C.ink, fontFamily: F.heading, fontSize: 16 }}>
          {monthLabel(month).charAt(0).toUpperCase() + monthLabel(month).slice(1)}
        </Text>
        <Button compact variant="secondary" disabled={month >= thisMonth} onPress={() => setMonth(shiftMonth(month, 1))}>
          Próximo mês
        </Button>
      </View>
      <Card style={{ gap: 10 }}>
        {canEdit ? (
          open ? (
            <View style={{ gap: 10 }}>
              <CategoryChoice value={category} onChange={setCategory} />
              <Field label="Data (AAAA-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
              <Field label="Descrição" value={description} onChangeText={setDescription} placeholder="Ex.: Troca do filtro da bomba 2" />
              <Field label="Valor (R$)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Ex.: 380,00" />
              {review ? (
                <ReviewBar
                  summary={`${brDate(date)} · ${kindLabel(category)} · ${costLabel(category)}: ${description.trim()} · R$ ${amount}. Entra no resultado desse dia.`}
                  pending={add.isPending}
                  error={error}
                  onBack={() => setReview(false)}
                  onConfirm={() => add.mutate({ date, category, description, amount })}
                />
              ) : (
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button compact disabled={description.trim().length < 3 || !amount.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date)} onPress={() => setReview(true)}>
                    Revisar
                  </Button>
                  <Button compact variant="ghost" onPress={reset}>
                    Cancelar
                  </Button>
                </View>
              )}
            </View>
          ) : (
            <Button compact variant="secondary" icon="plus" onPress={() => { setDate(todayLocal()); setOpen(true); }}>
              Lançar despesa ou receita
            </Button>
          )
        ) : null}
        {data.expenses.length === 0 ? (
          <Body>Nenhuma despesa lançada neste mês.</Body>
        ) : (
          data.expenses.map((expense) => (
            <View key={expense.id} style={{ gap: 6, paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line, opacity: expense.canceled ? 0.5 : 1 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                <View style={{ flexShrink: 1 }}>
                  <Text
                    style={{
                      color: C.ink,
                      fontFamily: F.bold,
                      fontSize: 14,
                      textDecorationLine: expense.canceled ? "line-through" : "none",
                    }}
                  >
                    {expense.description}
                  </Text>
                  <Text style={{ color: C.muted, fontFamily: F.regular, fontSize: 12 }}>
                    {brDate(expense.date)} · {costLabel(expense.category)} · {expense.author}
                    {expense.canceled ? ` · cancelada: ${expense.cancelReason}` : ""}
                  </Text>
                </View>
                <Text style={{ color: C.ink, fontFamily: F.bold, fontSize: 14 }}>{formatCents(BigInt(expense.amountCents))}</Text>
              </View>
              {canEdit && !expense.canceled ? (
                canceling === expense.id ? (
                  <View style={{ gap: 8 }}>
                    <Field label="Motivo do cancelamento" value={reason} onChangeText={setReason} placeholder="Ex.: lançada em duplicidade" />
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Button compact variant="danger" disabled={reason.trim().length < 3 || cancel.isPending} onPress={() => cancel.mutate({ id: expense.id, reason })}>
                        Confirmar cancelamento
                      </Button>
                      <Button compact variant="ghost" onPress={() => setCanceling(null)}>
                        Voltar
                      </Button>
                    </View>
                  </View>
                ) : (
                  <View style={{ flexDirection: "row" }}>
                    <Button compact variant="ghost" onPress={() => { setError(""); setReason(""); setCanceling(expense.id); }}>
                      Cancelar lançamento
                    </Button>
                  </View>
                )
              ) : null}
            </View>
          ))
        )}
        <Body size={11}>Lançamentos cancelados continuam no histórico e não entram no lucro.</Body>
      </Card>
    </View>
  );
}
