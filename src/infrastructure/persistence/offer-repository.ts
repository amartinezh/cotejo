import type { Offer } from "../../domain/model";
import type { OfferRepository } from "../../application/ports";
import type { Db } from "./db";

export class SqliteOfferRepository implements OfferRepository {
  constructor(private readonly db: Db) {}

  save(offer: Offer): number {
    const insertOffer = this.db.prepare(
      `INSERT INTO offers (supplier_name, quotation_code, date, conditions, source_file, format, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const insertItem = this.db.prepare(
      `INSERT INTO offer_items (offer_id, line_no, supplier_code, description, quantity, unit, unit_price, notes)
       VALUES (@offerId, @lineNo, @supplierCode, @description, @quantity, @unit, @unitPrice, @notes)`
    );

    const tx = this.db.transaction((o: Offer): number => {
      const info = insertOffer.run(
        o.header.supplierName,
        o.header.quotationCode,
        o.header.date,
        o.header.conditions,
        o.sourceFile,
        o.format,
        new Date().toISOString()
      );
      const offerId = Number(info.lastInsertRowid);
      for (const it of o.items) {
        insertItem.run({
          offerId,
          lineNo: it.lineNo,
          supplierCode: it.supplierCode,
          description: it.description,
          quantity: it.quantity,
          unit: it.unit,
          unitPrice: it.unitPrice,
          notes: it.notes,
        });
      }
      return offerId;
    });

    return tx(offer);
  }
}
