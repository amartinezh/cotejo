/**
 * Modelo de dominio. Puro: sin dependencias de SQLite, del LLM ni de I/O.
 *
 * Representa los dos lados del problema (solicitud y oferta) y el resultado
 * de la conciliacion entre ambos.
 */

// ----------------------------------------------------------------------------
// Lado SOLICITUD (lo que la empresa pidio; vive en la base desde el seed)
// ----------------------------------------------------------------------------

export interface PurchaseRequest {
  requestId: string; // p.ej. "REQ-MOP-2026-001"
  title: string;
}

export interface RequestItem {
  requestId: string;
  itemId: number; // numero de linea dentro de la solicitud (1..N)
  description: string;
  quantity: number;
  unit: string;
}

// ----------------------------------------------------------------------------
// Lado OFERTA (lo que el proveedor cotizo; se extrae de PDF/XLSX)
// ----------------------------------------------------------------------------

export type OfferFormat = "pdf" | "xlsx";

export interface OfferHeader {
  supplierName: string | null;
  quotationCode: string | null;
  date: string | null; // ISO o tal cual viene; no se interpreta
  conditions: string | null;
}

export interface OfferItem {
  lineNo: number; // numero de linea en la oferta del proveedor
  supplierCode: string | null;
  description: string;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null; // en ARS, ya normalizado desde formato es-AR
  notes: string | null;
}

export interface Offer {
  header: OfferHeader;
  items: OfferItem[];
  sourceFile: string;
  format: OfferFormat;
}

// ----------------------------------------------------------------------------
// CONCILIACION
// ----------------------------------------------------------------------------

/**
 * Categoria gruesa de cada decision, usada para los conteos del resumen.
 * El detalle fino vive en `label` (que reproduce el vocabulario de la guia,
 * incluyendo combinaciones como "partial_quantity+semantic_match").
 */
export type MatchStatus =
  | "match" // misma necesidad, descripcion con otro vocabulario
  | "semantic_match" // equivalente tecnico declarado por el proveedor
  | "partial_quantity" // emparejado pero la cantidad difiere
  | "needs_review" // emparejado pero hay una nota que exige confirmacion
  | "missing_from_offer" // item pedido que la oferta no cubre
  | "extra"; // linea ofertada que nadie pidio

/** Carril del pipeline que tomo la decision (trazabilidad de costo). */
export type Lane = "deterministic" | "semantic" | "llm" | "fallback" | "coverage";

/** Como se relaciona la descripcion ofertada con la solicitada. */
export type DescriptionRelation = "exact" | "semantic" | "none";

/** Como se relaciona la cantidad ofertada con la pedida. */
export type QuantityRelation = "equal" | "short" | "over" | "na";

/** Un candidato considerado durante el matching (para la traza). */
export interface Candidate {
  requestItemId: number;
  description: string;
  score: number; // 0..1 (similitud)
}

/**
 * Una decision de conciliacion. Es la unidad de trazabilidad: queda claro
 * que se emparejo, por que carril, contra que candidatos y con que motivo.
 */
export interface MatchDecision {
  // Vinculo (uno de los dos lados puede ser null en missing/extra)
  offerLineNo: number | null;
  requestItemId: number | null;

  // Ejes ortogonales de la relacion
  descriptionRelation: DescriptionRelation;
  quantityRelation: QuantityRelation;
  needsReview: boolean;

  // Resultado
  status: MatchStatus; // bucket grueso
  label: string; // etiqueta compuesta estilo guia

  // Cantidades (cuando hay emparejamiento)
  requestedQuantity: number | null;
  offeredQuantity: number | null;

  // Trazabilidad
  confidence: number; // 0..1
  lane: Lane;
  candidates: Candidate[];
  rationale: string;

  // Snapshots de texto para que la salida sea legible sin joins
  requestDescription: string | null;
  offerDescription: string | null;
  offerNotes: string | null;
}

export interface ReconciliationSummary {
  requestId: string;
  totalRequested: number;
  totalOffered: number;
  covered: number; // items pedidos con algun emparejamiento
  missing: number; // items pedidos sin emparejar
  extras: number; // lineas ofertadas sin pedido
  byStatus: Record<MatchStatus, number>;
}

export interface ReconciliationResult {
  request: PurchaseRequest;
  offer: Offer;
  decisions: MatchDecision[];
  summary: ReconciliationSummary;
  generatedAt: string;
}
