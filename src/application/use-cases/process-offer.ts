/**
 * Caso de uso central: procesar una oferta contra una solicitud.
 *
 *   extraer (PDF/XLSX) -> persistir oferta -> conciliar -> persistir resultado
 *
 * Orquesta los puertos; no contiene logica de negocio (esa vive en el dominio
 * y en el motor de conciliacion).
 */
import type { ReconciliationResult } from "../../domain/model";
import { summarize } from "../../domain/reconciliation";
import type {
  OfferRepository,
  ReconciliationRepository,
  RequestRepository,
} from "../ports";
import type { ExtractionService } from "../../infrastructure/extraction/extraction-service";
import type { ReconciliationEngine } from "../pipeline/reconciliation-engine";

export interface ProcessOfferInput {
  requestId: string;
  offerFilePath: string;
}

export class ProcessOfferUseCase {
  constructor(
    private readonly extraction: ExtractionService,
    private readonly requests: RequestRepository,
    private readonly offers: OfferRepository,
    private readonly reconciliations: ReconciliationRepository,
    private readonly engine: ReconciliationEngine
  ) {}

  async execute(input: ProcessOfferInput): Promise<ReconciliationResult> {
    const request = this.requests.getRequest(input.requestId);
    if (!request) {
      throw new Error(
        `No existe la solicitud ${input.requestId}. ¿Corriste el seed? (npm run seed)`
      );
    }
    const items = this.requests.getItems(input.requestId);
    if (items.length === 0) {
      throw new Error(`La solicitud ${input.requestId} no tiene items cargados.`);
    }

    const offer = await this.extraction.extract(input.offerFilePath);
    const offerId = this.offers.save(offer);

    const decisions = await this.engine.reconcile(items, offer);
    const summary = summarize(request.requestId, items, offer, decisions);

    const result: ReconciliationResult = {
      request,
      offer,
      decisions,
      summary,
      generatedAt: new Date().toISOString(),
    };

    this.reconciliations.save(offerId, result);
    return result;
  }
}
