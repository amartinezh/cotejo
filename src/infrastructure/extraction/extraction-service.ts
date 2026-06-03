/**
 * Selecciona el extractor segun la extension del archivo. Un solo punto de
 * entrada para la app: dale un path y devuelve la Offer extraida.
 */
import { extname } from "node:path";
import type { Offer, OfferFormat } from "../../domain/model";
import type { OfferExtractor } from "../../application/ports";

export class ExtractionService {
  private readonly byFormat = new Map<OfferFormat, OfferExtractor>();

  constructor(extractors: OfferExtractor[]) {
    for (const e of extractors) this.byFormat.set(e.format, e);
  }

  static formatOf(filePath: string): OfferFormat {
    const ext = extname(filePath).toLowerCase();
    if (ext === ".pdf") return "pdf";
    if (ext === ".xlsx" || ext === ".xls") return "xlsx";
    throw new Error(`Formato de oferta no soportado: ${ext} (${filePath})`);
  }

  async extract(filePath: string): Promise<Offer> {
    const format = ExtractionService.formatOf(filePath);
    const extractor = this.byFormat.get(format);
    if (!extractor) throw new Error(`No hay extractor registrado para ${format}`);
    return extractor.extract(filePath);
  }
}
