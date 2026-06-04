/**
 * Puertos (interfaces) de la capa de aplicacion.
 *
 * Cada puerto es una COSTURA real del problema, no una abstraccion gratuita:
 *  - OfferExtractor: la oferta llega en PDF o XLSX (dos adapters).
 *  - EmbeddingProvider / LlmAdjudicator: la parte de AI, intercambiable y mockeable.
 *  - *Repository: persistencia, para no acoplar el dominio a SQLite ni a los tests.
 *
 * El dominio no conoce ninguna implementacion; solo estos contratos.
 */
import type {
  Offer,
  OfferFormat,
  PurchaseRequest,
  ReconciliationResult,
  RequestItem,
} from "../domain/model";

// --- Extraccion ------------------------------------------------------------

export interface OfferExtractor {
  readonly format: OfferFormat;
  /** Extrae cabecera + items desde un archivo de oferta. */
  extract(filePath: string): Promise<Offer>;
}

// --- AI: embeddings --------------------------------------------------------

export interface EmbeddingProvider {
  /** Devuelve un vector por cada texto, en el mismo orden. */
  embed(texts: string[], kind: "query" | "passage"): Promise<number[][]>;
}

// --- AI: adjudicacion semantica del matching -------------------------------

export interface AdjudicationCandidate {
  requestItemId: number;
  description: string;
  quantity: number;
  unit: string;
  score: number; // similitud por embeddings (0..1)
}

export interface AdjudicationQuery {
  lineNo: number;
  offeredDescription: string;
  offeredQuantity: number | null;
  offeredUnit: string | null;
  offeredNotes: string | null;
  candidates: AdjudicationCandidate[];
}

export interface AdjudicationVerdict {
  lineNo: number;
  /** itemId solicitado elegido, o null si la linea no corresponde a ninguno. */
  requestItemId: number | null;
  confidence: number; // 0..1
  rationale: string;
}

export interface AdjudicationOptions {
  /**
   * Si la oferta es de cobertura PARCIAL (faltan items legitimamente), no hay
   * que presionar al modelo contra `null`: forzar matches genera corrimientos.
   * En cobertura total conviene lo contrario (preferir siempre el mejor candidato).
   */
  conservative?: boolean;
}

export interface LlmAdjudicator {
  /** Resuelve, para cada linea ambigua, cual candidato (si alguno) es el correcto. */
  adjudicate(
    queries: AdjudicationQuery[],
    options?: AdjudicationOptions
  ): Promise<AdjudicationVerdict[]>;
}

// --- Persistencia ----------------------------------------------------------

export interface RequestRepository {
  getRequest(requestId: string): PurchaseRequest | null;
  listRequests(): PurchaseRequest[];
  getItems(requestId: string): RequestItem[];
  upsertRequest(request: PurchaseRequest): void;
  upsertItems(items: RequestItem[]): void;
}

export interface OfferRepository {
  /** Guarda la oferta extraida y devuelve su id persistido. */
  save(offer: Offer): number;
}

export interface ReconciliationRepository {
  save(offerId: number, result: ReconciliationResult): number;
}

// --- Presentacion ----------------------------------------------------------

export interface ReportRenderer {
  render(result: ReconciliationResult): string;
}
