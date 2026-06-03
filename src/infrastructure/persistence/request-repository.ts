import type { PurchaseRequest, RequestItem } from "../../domain/model";
import type { RequestRepository } from "../../application/ports";
import type { Db } from "./db";

interface RequestRow {
  request_id: string;
  title: string;
}
interface ItemRow {
  request_id: string;
  item_id: number;
  description: string;
  quantity: number;
  unit: string;
}

export class SqliteRequestRepository implements RequestRepository {
  constructor(private readonly db: Db) {}

  getRequest(requestId: string): PurchaseRequest | null {
    const row = this.db
      .prepare("SELECT request_id, title FROM purchase_requests WHERE request_id = ?")
      .get(requestId) as RequestRow | undefined;
    return row ? { requestId: row.request_id, title: row.title } : null;
  }

  listRequests(): PurchaseRequest[] {
    const rows = this.db
      .prepare("SELECT request_id, title FROM purchase_requests ORDER BY request_id")
      .all() as RequestRow[];
    return rows.map((r) => ({ requestId: r.request_id, title: r.title }));
  }

  getItems(requestId: string): RequestItem[] {
    const rows = this.db
      .prepare(
        "SELECT request_id, item_id, description, quantity, unit FROM request_items WHERE request_id = ? ORDER BY item_id"
      )
      .all(requestId) as ItemRow[];
    return rows.map((r) => ({
      requestId: r.request_id,
      itemId: r.item_id,
      description: r.description,
      quantity: r.quantity,
      unit: r.unit,
    }));
  }

  upsertRequest(request: PurchaseRequest): void {
    this.db
      .prepare(
        `INSERT INTO purchase_requests (request_id, title) VALUES (?, ?)
         ON CONFLICT(request_id) DO UPDATE SET title = excluded.title`
      )
      .run(request.requestId, request.title);
  }

  upsertItems(items: RequestItem[]): void {
    const stmt = this.db.prepare(
      `INSERT INTO request_items (request_id, item_id, description, quantity, unit)
       VALUES (@requestId, @itemId, @description, @quantity, @unit)
       ON CONFLICT(request_id, item_id) DO UPDATE SET
         description = excluded.description,
         quantity    = excluded.quantity,
         unit        = excluded.unit`
    );
    const tx = this.db.transaction((rows: RequestItem[]) => {
      for (const r of rows) stmt.run(r);
    });
    tx(items);
  }
}
