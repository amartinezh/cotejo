/**
 * Adjudicador heuristico sin AI. Elige el mejor candidato por similitud si
 * supera un umbral; si no, devuelve null. Permite correr el pipeline completo
 * offline (ofertas XLSX + embeddings locales) y sirve como doble en los tests.
 */
import type {
  AdjudicationOptions,
  AdjudicationQuery,
  AdjudicationVerdict,
  LlmAdjudicator,
} from "../../application/ports";

export class MockAdjudicator implements LlmAdjudicator {
  constructor(private readonly threshold = 0.82) {}

  async adjudicate(
    queries: AdjudicationQuery[],
    _options: AdjudicationOptions = {}
  ): Promise<AdjudicationVerdict[]> {
    return queries.map((q) => {
      const best = q.candidates[0];
      if (best && best.score >= this.threshold) {
        return {
          lineNo: q.lineNo,
          requestItemId: best.requestItemId,
          confidence: best.score,
          rationale: `Heuristica: mejor similitud ${best.score.toFixed(2)} >= ${this.threshold}.`,
        };
      }
      return {
        lineNo: q.lineNo,
        requestItemId: null,
        confidence: best ? 1 - best.score : 1,
        rationale: "Heuristica: ningun candidato supero el umbral de similitud.",
      };
    });
  }
}
