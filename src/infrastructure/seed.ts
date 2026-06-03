/**
 * Carga inicial de la base con las solicitudes y sus items desde los CSV
 * provistos. Idempotente: se puede correr varias veces (usa upsert).
 *
 * Nota: el challenge aclara que la importacion de CSV NO es una feature de la
 * app; es solo el seed de datos iniciales. Por eso vive aca y no en un caso de
 * uso de negocio.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PurchaseRequest, RequestItem } from "../domain/model";
import type { RequestRepository } from "../application/ports";
import { parseCsvObjects } from "./csv";

export interface SeedSummary {
  requestId: string;
  title: string;
  itemCount: number;
}

export function seedScenario(repo: RequestRepository, scenarioDir: string): SeedSummary[] {
  const requestsCsv = readFileSync(join(scenarioDir, "purchase_requests.csv"), "utf8");
  const itemsCsv = readFileSync(join(scenarioDir, "purchase_request_items.csv"), "utf8");

  const requests: PurchaseRequest[] = parseCsvObjects(requestsCsv).map((r) => ({
    requestId: r.request_id!,
    title: r.title!,
  }));

  const items: RequestItem[] = parseCsvObjects(itemsCsv).map((r) => ({
    requestId: r.request_id!,
    itemId: Number(r.item_id),
    description: r.description!,
    quantity: Number(r.quantity),
    unit: r.unit!,
  }));

  for (const req of requests) repo.upsertRequest(req);
  repo.upsertItems(items);

  return requests.map((req) => ({
    requestId: req.requestId,
    title: req.title,
    itemCount: items.filter((it) => it.requestId === req.requestId).length,
  }));
}
