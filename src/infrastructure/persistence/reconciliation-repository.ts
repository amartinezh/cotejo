import type { ReconciliationResult } from "../../domain/model";
import type { ReconciliationRepository } from "../../application/ports";
import type { Db } from "./db";

export class SqliteReconciliationRepository implements ReconciliationRepository {
  constructor(private readonly db: Db) {}

  save(offerId: number, result: ReconciliationResult): number {
    const insertRecon = this.db.prepare(
      `INSERT INTO reconciliations (offer_id, request_id, generated_at, summary_json)
       VALUES (?, ?, ?, ?)`
    );
    const insertDecision = this.db.prepare(
      `INSERT INTO reconciliation_decisions (
         reconciliation_id, offer_line_no, request_item_id, status, label,
         description_relation, quantity_relation, needs_review,
         requested_quantity, offered_quantity, confidence, lane, rationale,
         candidates_json, request_description, offer_description, offer_notes
       ) VALUES (
         @reconciliationId, @offerLineNo, @requestItemId, @status, @label,
         @descriptionRelation, @quantityRelation, @needsReview,
         @requestedQuantity, @offeredQuantity, @confidence, @lane, @rationale,
         @candidatesJson, @requestDescription, @offerDescription, @offerNotes
       )`
    );

    const tx = this.db.transaction((): number => {
      const info = insertRecon.run(
        offerId,
        result.request.requestId,
        result.generatedAt,
        JSON.stringify(result.summary)
      );
      const reconciliationId = Number(info.lastInsertRowid);
      for (const d of result.decisions) {
        insertDecision.run({
          reconciliationId,
          offerLineNo: d.offerLineNo,
          requestItemId: d.requestItemId,
          status: d.status,
          label: d.label,
          descriptionRelation: d.descriptionRelation,
          quantityRelation: d.quantityRelation,
          needsReview: d.needsReview ? 1 : 0,
          requestedQuantity: d.requestedQuantity,
          offeredQuantity: d.offeredQuantity,
          confidence: d.confidence,
          lane: d.lane,
          rationale: d.rationale,
          candidatesJson: JSON.stringify(d.candidates),
          requestDescription: d.requestDescription,
          offerDescription: d.offerDescription,
          offerNotes: d.offerNotes,
        });
      }
      return reconciliationId;
    });

    return tx();
  }
}
