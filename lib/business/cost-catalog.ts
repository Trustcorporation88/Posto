/**
 * Chart of accounts of the station, following the owner's DRE. Stored in
 * business_expenses.category / business_fixed_costs.category by key.
 *
 *  - "receita":       other revenue (lubricants, bonuses) — adds to the operating result
 *  - "despesa":       operating cost — subtracted before the operating profit
 *  - "financiamento": loan and financing installments — subtracted after the operating profit
 *
 * Fuel purchases (Ipiranga) are NOT here: they enter through "Receber combustível" and become the
 * fuel cost of each sale, so listing them again would count them twice.
 */

export type CostKind = "receita" | "despesa" | "financiamento";

export type CostGroup = {
  id: string;
  label: string;
  kind: CostKind;
  items: { key: string; label: string }[];
};

export const COST_GROUPS: CostGroup[] = [
  {
    id: "receitas",
    label: "Outras receitas",
    kind: "receita",
    items: [
      { key: "receita.lubrificantes", label: "Vendas de lubrificantes e produtos automotivos" },
      { key: "receita.conveniencia", label: "Vendas da conveniência" },
      { key: "receita.bonificacao", label: "Bonificação de combustível" },
      { key: "receita.outras", label: "Outras receitas" },
    ],
  },
  {
    id: "pessoal",
    label: "Pessoal",
    kind: "despesa",
    items: [
      { key: "pessoal.funcionarios", label: "Funcionários (salários)" },
      { key: "pessoal.adiantamento", label: "Adiantamento salarial" },
      { key: "pessoal.horas_descanso", label: "Pagamento de horas de descanso" },
      { key: "pessoal.comissao_lubrificantes", label: "Comissão de lubrificantes" },
      { key: "pessoal.ferias", label: "Férias" },
      { key: "pessoal.rescisao", label: "Rescisão" },
      { key: "pessoal.avulsos", label: "Funcionários avulsos" },
      { key: "pessoal.vale_alimentacao", label: "Vale-alimentação" },
      { key: "pessoal.cesta_basica", label: "Cesta básica" },
      { key: "pessoal.vale_transporte", label: "Vale-transporte" },
    ],
  },
  {
    id: "fornecedores",
    label: "Fornecedores (exceto combustível)",
    kind: "despesa",
    items: [
      { key: "fornecedores.lubrificantes", label: "Compra de lubrificantes e produtos automotivos" },
      { key: "fornecedores.conveniencia", label: "Compra de mercadorias da conveniência" },
      { key: "fornecedores.palheta", label: "Palheta" },
      { key: "fornecedores.alicate_jet", label: "Alicate Jet" },
      { key: "fornecedores.outros", label: "Outros fornecedores" },
    ],
  },
  {
    id: "impostos",
    label: "Impostos",
    kind: "despesa",
    items: [
      { key: "impostos.fgts", label: "FGTS" },
      { key: "impostos.iss_taxa", label: "Prefeitura ISS / taxa de funcionamento" },
      { key: "impostos.gps", label: "GPS (INSS)" },
      { key: "impostos.pis_cofins_ir", label: "DARF PIS/COFINS/IR" },
      { key: "impostos.csll", label: "DARF CSLL" },
      { key: "impostos.gare", label: "GARE / DARE" },
      { key: "impostos.irpj", label: "DARF IRPJ" },
      { key: "impostos.ibama", label: "IBAMA" },
    ],
  },
  {
    id: "diversos",
    label: "Diversos",
    kind: "despesa",
    items: [
      { key: "diversos.emprestimo_loja", label: "Empréstimo para loja" },
      { key: "diversos.cartao_credito", label: "Cartão de crédito (fatura)" },
      { key: "diversos.seguranca", label: "Segurança" },
      { key: "diversos.limpeza", label: "Produtos de limpeza e faxineira" },
      { key: "diversos.agua", label: "Água" },
      { key: "diversos.analise_agua", label: "Análise de água mensal e semestral" },
      { key: "diversos.cbc_ambiental", label: "CBC Ambiental e resíduos" },
      { key: "diversos.telefone", label: "Telefone" },
      { key: "diversos.sistema", label: "Sistema" },
      { key: "diversos.energia", label: "Energia (CPFL)" },
      { key: "diversos.escritorio", label: "Escritório e contabilidade" },
      { key: "diversos.despesas_gerais", label: "Despesas gerais" },
      { key: "diversos.inmetro", label: "Inmetro" },
      { key: "diversos.sindicato", label: "Sindicato e associação" },
      { key: "diversos.farmacia", label: "Farmácia" },
      { key: "diversos.plano_saude", label: "Plano de saúde" },
      { key: "diversos.plano_odonto", label: "Plano odontológico" },
      { key: "diversos.seguro_predial", label: "Seguro predial" },
    ],
  },
  {
    id: "banco",
    label: "Banco (juros, taxas e seguros)",
    kind: "despesa",
    items: [
      { key: "banco.juros_bb", label: "Juros e taxas BB" },
      { key: "banco.juros_cef", label: "Juros e taxas CEF" },
      { key: "banco.juros_itau", label: "Juros e taxas Itaú" },
      { key: "banco.juros_sicredi", label: "Juros e taxas Sicredi" },
      { key: "banco.seguro_credito", label: "Seguro crédito" },
      { key: "banco.seguro_ouro", label: "Seguro Ouro" },
      { key: "banco.seguro_vida", label: "Seguro de vida" },
      { key: "banco.seguro_empresa", label: "Seguro BB Crédito Proteção Empresa" },
      { key: "banco.consorcio", label: "Consórcio" },
    ],
  },
  {
    id: "ipiranga",
    label: "Bandeira Ipiranga",
    kind: "despesa",
    items: [
      { key: "ipiranga.imobiliaria", label: "Ipiranga Imobiliária" },
      { key: "ipiranga.royalties", label: "Royalties" },
      { key: "ipiranga.marketing", label: "Parcela de marketing" },
      { key: "ipiranga.imagem", label: "Imagem" },
      { key: "ipiranga.fundo_publicidade", label: "Fundo de publicidade" },
      { key: "ipiranga.manutencao", label: "Manutenção / reforma Ipiranga" },
      { key: "ipiranga.manutencao_bombas", label: "Manutenção de bombas" },
      { key: "ipiranga.iptu", label: "IPTU" },
    ],
  },
  {
    id: "financiamentos",
    label: "Empréstimos e financiamentos",
    kind: "financiamento",
    items: [
      { key: "financ.ipiranga", label: "Financiamento Ipiranga / Nexoos" },
      { key: "financ.bndes", label: "Fatura BNDES" },
      { key: "financ.bb", label: "Empréstimos BB" },
      { key: "financ.sicredi", label: "Empréstimos Sicredi" },
      { key: "financ.itau", label: "Empréstimos Itaú" },
      { key: "financ.cef", label: "Empréstimos CEF" },
      { key: "financ.juros", label: "Juros de empréstimos" },
    ],
  },
];

const ITEM_INDEX = new Map(
  COST_GROUPS.flatMap((group) => group.items.map((item) => [item.key, { ...item, group }] as const)),
);

export const COST_CATEGORY_KEYS = [...ITEM_INDEX.keys()];

export function isCostCategory(key: string) {
  return ITEM_INDEX.has(key);
}

/** Kind of a category; unknown keys are treated as operating expenses. */
export function costKind(key: string): CostKind {
  return ITEM_INDEX.get(key)?.group.kind ?? "despesa";
}

export function costLabel(key: string) {
  return ITEM_INDEX.get(key)?.label ?? key;
}

export function costGroupOf(key: string) {
  return ITEM_INDEX.get(key)?.group ?? COST_GROUPS[COST_GROUPS.length - 1];
}
