/**
 * Renderiza el resultado completo a JSON legible (incluye toda la traza:
 * candidatos considerados, carril, confianza y motivo por decision).
 */
import type { ReconciliationResult } from "../../domain/model";
import type { ReportRenderer } from "../../application/ports";

export class JsonReportRenderer implements ReportRenderer {
  render(result: ReconciliationResult): string {
    return JSON.stringify(result, null, 2);
  }
}
