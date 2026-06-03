/**
 * Reglas puras de conciliacion. NO deciden el emparejamiento (eso lo hace el
 * pipeline con embeddings + LLM); deciden COMO se etiqueta una relacion una vez
 * que el item ofertado ya fue asociado (o no) a un item solicitado.
 *
 * El vocabulario de etiquetas reproduce el de reconciliation_guide.md a
 * proposito, para poder medir la solucion contra esa guia (ground truth).
 */
import type {
  DescriptionRelation,
  MatchDecision,
  MatchStatus,
  Offer,
  OfferItem,
  QuantityRelation,
  ReconciliationSummary,
  RequestItem,
} from "./model";

export function compareQuantity(
  requested: number | null,
  offered: number | null
): QuantityRelation {
  if (requested === null || offered === null) return "na";
  if (offered === requested) return "equal";
  return offered < requested ? "short" : "over";
}

interface LabelInput {
  matched: boolean; // ambos lados presentes
  isExtra: boolean; // linea ofertada sin pedido
  descriptionRelation: DescriptionRelation;
  quantityRelation: QuantityRelation;
  needsReview: boolean;
}

/**
 * Deriva la etiqueta compuesta (estilo guia) y el bucket grueso.
 * Ej.: cantidad corta + equivalente => "partial_quantity+semantic_match".
 */
export function deriveLabel(input: LabelInput): { status: MatchStatus; label: string } {
  if (input.isExtra) return { status: "extra", label: "extra" };
  if (!input.matched) return { status: "missing_from_offer", label: "missing_from_offer" };

  const components: string[] = [];
  if (input.quantityRelation === "short" || input.quantityRelation === "over") {
    components.push("partial_quantity");
  }
  if (input.needsReview) components.push("needs_review");
  if (input.descriptionRelation === "semantic") components.push("semantic_match");

  if (components.length === 0) return { status: "match", label: "match" };

  // Bucket grueso por prioridad de accionabilidad para el comprador.
  const priority: MatchStatus[] = ["needs_review", "partial_quantity", "semantic_match"];
  const status = priority.find((p) => components.includes(p)) ?? "match";
  return { status, label: components.join("+") };
}

const STATUS_KEYS: MatchStatus[] = [
  "match",
  "semantic_match",
  "partial_quantity",
  "needs_review",
  "missing_from_offer",
  "extra",
];

export function summarize(
  requestId: string,
  request: RequestItem[],
  offer: Offer,
  decisions: MatchDecision[]
): ReconciliationSummary {
  const byStatus = Object.fromEntries(STATUS_KEYS.map((k) => [k, 0])) as Record<
    MatchStatus,
    number
  >;
  for (const d of decisions) byStatus[d.status] += 1;

  const covered = decisions.filter(
    (d) => d.requestItemId !== null && d.offerLineNo !== null
  ).length;
  const missing = decisions.filter((d) => d.status === "missing_from_offer").length;
  const extras = decisions.filter((d) => d.status === "extra").length;

  return {
    requestId,
    totalRequested: request.length,
    totalOffered: offer.items.length,
    covered,
    missing,
    extras,
    byStatus,
  };
}

/** Helper para construir una decision de item solicitado no cubierto. */
export function missingDecision(item: RequestItem): MatchDecision {
  return {
    offerLineNo: null,
    requestItemId: item.itemId,
    descriptionRelation: "none",
    quantityRelation: "na",
    needsReview: false,
    status: "missing_from_offer",
    label: "missing_from_offer",
    requestedQuantity: item.quantity,
    offeredQuantity: null,
    confidence: 1,
    lane: "coverage",
    candidates: [],
    rationale: "Ningun item de la oferta se asocio a esta necesidad.",
    requestDescription: item.description,
    offerDescription: null,
    offerNotes: null,
  };
}

/** Helper para construir una decision de linea ofertada sobrante. */
export function extraDecision(item: OfferItem): MatchDecision {
  return {
    offerLineNo: item.lineNo,
    requestItemId: null,
    descriptionRelation: "none",
    quantityRelation: "na",
    needsReview: false,
    status: "extra",
    label: "extra",
    requestedQuantity: null,
    offeredQuantity: item.quantity,
    confidence: 1,
    lane: "coverage",
    candidates: [],
    rationale: "Linea ofertada que no corresponde a ningun item solicitado.",
    requestDescription: null,
    offerDescription: item.description,
    offerNotes: item.notes,
  };
}
