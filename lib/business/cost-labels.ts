export const FEE_METHOD_LABELS = { pix: "Pix", debito: "Débito", credito: "Crédito" } as const;

/** 199 basis points → "1,99%". */
export function formatBasisPoints(basisPoints: number) {
  return `${(basisPoints / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}