/** Display names of the cost categories stored in business_expenses / business_fixed_costs. */
export const COST_CATEGORY_LABELS: Record<string, string> = {
  folha: "Folha e encargos",
  aluguel: "Aluguel",
  energia: "Energia",
  agua: "Água",
  manutencao: "Manutenção",
  impostos: "Impostos e taxas",
  sistemas: "Sistemas e serviços",
  outros: "Outros",
};

export const COST_CATEGORIES = Object.keys(COST_CATEGORY_LABELS) as (
  | "folha"
  | "aluguel"
  | "energia"
  | "agua"
  | "manutencao"
  | "impostos"
  | "sistemas"
  | "outros"
)[];

export const FEE_METHOD_LABELS = { pix: "Pix", debito: "Débito", credito: "Crédito" } as const;

/** 199 basis points → "1,99%". */
export function formatBasisPoints(basisPoints: number) {
  return `${(basisPoints / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}
