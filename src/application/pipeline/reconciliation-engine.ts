/**
 * Motor de conciliacion con RUTEO POR CONFIANZA (3 carriles de costo creciente).
 *
 *   Carril A · determinista (sin AI)     -> descripciones normalizadas identicas
 *   Carril B · recuperacion semantica    -> embeddings; top-1 alto y despegado
 *   Carril C · adjudicacion con LLM       -> solo lo ambiguo, en lotes
 *
 * Idea clave: el LLM se reserva para el juicio dificil (decidir cual item
 * solicitado describe el mismo producto que la linea ofertada). Una vez fijado
 * el emparejamiento, la ETIQUETA de la relacion se deriva con reglas puras
 * (cantidad + notas del proveedor). Esto escala a cientos de items: el grueso
 * se resuelve barato y solo la franja dudosa llega al modelo.
 *
 * Tras el matching, una pasada de COBERTURA bidireccional cierra el cuadro:
 * items pedidos sin asociar -> missing_from_offer; lineas ofertadas sin pedido
 * -> extra.
 */
import type { MatchDecision, Offer, OfferItem, RequestItem } from "../../domain/model";
import type {
  AdjudicationQuery,
  EmbeddingProvider,
  LlmAdjudicator,
} from "../ports";
import {
  isTechnicalEquivalent,
  normalizeDescription,
  requiresReview,
  strictKey,
} from "../../domain/text";
import {
  compareQuantity,
  deriveLabel,
  extraDecision,
  missingDecision,
} from "../../domain/reconciliation";
import { dot, topK, type Ranked } from "./similarity";

export interface EngineOptions {
  topK: number;
  /** Similitud del top-1 para auto-aceptar en el carril B sin LLM. */
  autoAcceptScore: number;
  /** Margen minimo entre top-1 y top-2 para auto-aceptar. */
  autoAcceptMargin: number;
  /** Por debajo de esto, ni vale la pena consultar al LLM (probable extra). */
  floorScore: number;
  /**
   * Red de seguridad: si el LLM responde "ningun match" pero la similitud
   * top-1 alcanza este umbral, se propone igual el match por embeddings (solo
   * se acepta si el item pedido queda libre tras la asignacion). Corrige el
   * sesgo del LLM a devolver null en renombres de vocabulario muy distinto.
   * Se usa el valor `...Full` en cobertura total y `...Partial` (mas exigente)
   * en cobertura parcial, donde forzar matches genera corrimientos.
   */
  fallbackAcceptScoreFull: number;
  fallbackAcceptScorePartial: number;
  /** Similitud minima para considerar que un item pedido "tiene" oferta. */
  coverageSimThreshold: number;
  /** Si la fraccion de pedidos cubiertos cae por debajo, la oferta es parcial. */
  fullCoverageThreshold: number;
  onProgress?: (msg: string) => void;
}

export const DEFAULT_OPTIONS: EngineOptions = {
  topK: 5,
  autoAcceptScore: 0.92,
  autoAcceptMargin: 0.05,
  floorScore: 0.6,
  fallbackAcceptScoreFull: 0.85,
  fallbackAcceptScorePartial: 0.93,
  coverageSimThreshold: 0.78,
  fullCoverageThreshold: 0.88,
};

type Lane = "deterministic" | "semantic" | "llm" | "fallback";

interface Proposal {
  offerIdx: number;
  requestIdx: number;
  confidence: number;
  lane: Lane;
  rationale: string;
  candidates: Ranked[];
}

export class ReconciliationEngine {
  private readonly opts: EngineOptions;

  constructor(
    private readonly embeddings: EmbeddingProvider,
    private readonly adjudicator: LlmAdjudicator,
    options: Partial<EngineOptions> = {}
  ) {
    this.opts = { ...DEFAULT_OPTIONS, ...options };
  }

  async reconcile(request: RequestItem[], offer: Offer): Promise<MatchDecision[]> {
    const offerItems = offer.items;
    const log = this.opts.onProgress ?? (() => {});

    // --- Carril A: match determinista por clave normalizada -----------------
    const requestKey = request.map((r) => strictKey(r.description));
    const keyToRequestIdx = new Map<string, number>();
    requestKey.forEach((k, i) => {
      if (!keyToRequestIdx.has(k)) keyToRequestIdx.set(k, i);
    });

    const proposals: Proposal[] = [];
    const resolvedOffer = new Set<number>();

    offerItems.forEach((o, oIdx) => {
      const hit = keyToRequestIdx.get(strictKey(o.description));
      if (hit !== undefined) {
        proposals.push({
          offerIdx: oIdx,
          requestIdx: hit,
          confidence: 1,
          lane: "deterministic",
          rationale: "Descripcion normalizada identica a la solicitada.",
          candidates: [{ index: hit, score: 1 }],
        });
        resolvedOffer.add(oIdx);
      }
    });
    log(`Carril A (determinista): ${resolvedOffer.size}/${offerItems.length} resueltos.`);

    // --- Embeddings (una sola pasada para todo lo no resuelto) --------------
    const pending = offerItems
      .map((o, oIdx) => ({ o, oIdx }))
      .filter(({ oIdx }) => !resolvedOffer.has(oIdx));

    if (pending.length > 0) {
      const reqVecs = await this.embeddings.embed(
        request.map((r) => normalizeDescription(r.description)),
        "passage"
      );
      const offVecs = await this.embeddings.embed(
        pending.map(({ o }) => normalizeDescription(o.description)),
        "query"
      );
      log(`Embeddings: ${request.length} solicitados + ${pending.length} ofertados.`);

      // --- Estimacion de cobertura (sin mirar la guia) ----------------------
      // Que fraccion de items pedidos tiene ALGUNA linea ofertada suficientemente
      // similar. Alta => oferta de cobertura total (conviene ser agresivo en el
      // matching); baja => oferta parcial (hay faltantes legitimos, hay que ser
      // conservador para no forzar matches y arrastrar corrimientos).
      const deterministicReq = new Set(
        proposals.filter((p) => p.lane === "deterministic").map((p) => p.requestIdx)
      );
      let coveredReq = deterministicReq.size;
      reqVecs.forEach((rv, idx) => {
        if (deterministicReq.has(idx)) return;
        let best = 0;
        for (const ov of offVecs) {
          const s = dot(rv, ov);
          if (s > best) best = s;
        }
        if (best >= this.opts.coverageSimThreshold) coveredReq++;
      });
      const coverageRatio = request.length > 0 ? coveredReq / request.length : 1;
      const partial = coverageRatio < this.opts.fullCoverageThreshold;
      const fallbackScore = partial
        ? this.opts.fallbackAcceptScorePartial
        : this.opts.fallbackAcceptScoreFull;
      log(
        `Cobertura estimada: ${(coverageRatio * 100).toFixed(0)}% -> modo ${partial ? "PARCIAL (conservador)" : "TOTAL (agresivo)"}.`
      );

      // --- Carril B + cola para Carril C ------------------------------------
      const llmQueue: { oIdx: number; o: OfferItem; ranked: Ranked[] }[] = [];

      pending.forEach(({ o, oIdx }, i) => {
        const ranked = topK(offVecs[i]!, reqVecs, this.opts.topK);
        const top1 = ranked[0];
        const top2 = ranked[1];
        if (!top1 || top1.score < this.opts.floorScore) {
          // Demasiado lejos de todo: probable extra. Igual lo confirma el LLM
          // salvo que ni siquiera haya señal.
          if (!top1) {
            resolvedOffer.add(oIdx); // sin candidatos -> extra en cobertura
            return;
          }
          llmQueue.push({ oIdx, o, ranked });
          return;
        }
        const margin = top1.score - (top2?.score ?? 0);
        if (top1.score >= this.opts.autoAcceptScore && margin >= this.opts.autoAcceptMargin) {
          proposals.push({
            offerIdx: oIdx,
            requestIdx: top1.index,
            confidence: top1.score,
            lane: "semantic",
            rationale: `Similitud alta (${top1.score.toFixed(2)}) y despegada del 2do (Δ${margin.toFixed(2)}).`,
            candidates: ranked,
          });
        } else {
          llmQueue.push({ oIdx, o, ranked });
        }
      });
      log(`Carril B (semantico): auto-aceptados ${proposals.filter((p) => p.lane === "semantic").length}; a LLM ${llmQueue.length}.`);

      // --- Carril C: adjudicacion con LLM -----------------------------------
      if (llmQueue.length > 0) {
        const queries: AdjudicationQuery[] = llmQueue.map(({ o, ranked }) => ({
          lineNo: o.lineNo,
          offeredDescription: o.description,
          offeredQuantity: o.quantity,
          offeredUnit: o.unit,
          offeredNotes: o.notes,
          candidates: ranked.map((r) => ({
            requestItemId: request[r.index]!.itemId,
            description: request[r.index]!.description,
            quantity: request[r.index]!.quantity,
            unit: request[r.index]!.unit,
            score: r.score,
          })),
        }));

        const verdicts = await this.adjudicator.adjudicate(queries, { conservative: partial });
        const verdictByLine = new Map(verdicts.map((v) => [v.lineNo, v]));
        const requestIdxById = new Map(request.map((r, i) => [r.itemId, i]));

        let fallbacks = 0;
        for (const { oIdx, o, ranked } of llmQueue) {
          const v = verdictByLine.get(o.lineNo);
          if (v && v.requestItemId !== null && requestIdxById.has(v.requestItemId)) {
            proposals.push({
              offerIdx: oIdx,
              requestIdx: requestIdxById.get(v.requestItemId)!,
              confidence: v.confidence,
              lane: "llm",
              rationale: v.rationale,
              candidates: ranked,
            });
            continue;
          }
          // El LLM no emparejó. Red de seguridad: si la similitud top-1 es alta,
          // proponemos el match por embeddings (la asignacion greedy solo lo
          // tomará si ese item pedido queda libre; un sobrante real no robará el
          // lugar de un match verdadero porque entra con menor confianza).
          const top1 = ranked[0];
          if (top1 && top1.score >= fallbackScore) {
            proposals.push({
              offerIdx: oIdx,
              requestIdx: top1.index,
              confidence: top1.score * 0.9,
              lane: "fallback",
              rationale: `Red de seguridad: el LLM no emparejó, pero la similitud top-1 es alta (${top1.score.toFixed(2)}).`,
              candidates: ranked,
            });
            fallbacks++;
          }
          // si no supera el umbral -> queda sin resolver -> extra en cobertura
        }
        log(
          `Carril C (LLM): ${verdicts.filter((v) => v.requestItemId !== null).length}/${llmQueue.length} emparejados; red de seguridad: ${fallbacks}.`
        );
      }
    }

    // --- Asignacion 1:1 (resuelve conflictos por confianza) ----------------
    const decisions = this.assignAndLabel(request, offerItems, proposals);
    return decisions;
  }

  /**
   * Asignacion greedy por confianza (cada item solicitado y cada linea ofertada
   * se usan a lo sumo una vez), seguida del etiquetado con reglas puras y la
   * pasada de cobertura bidireccional.
   */
  private assignAndLabel(
    request: RequestItem[],
    offerItems: OfferItem[],
    proposals: Proposal[]
  ): MatchDecision[] {
    const sorted = [...proposals].sort((a, b) => b.confidence - a.confidence);
    const usedRequest = new Set<number>();
    const usedOffer = new Set<number>();
    const decisions: MatchDecision[] = [];

    for (const p of sorted) {
      if (usedRequest.has(p.requestIdx) || usedOffer.has(p.offerIdx)) continue;
      usedRequest.add(p.requestIdx);
      usedOffer.add(p.offerIdx);

      const r = request[p.requestIdx]!;
      const o = offerItems[p.offerIdx]!;
      const descriptionRelation = isTechnicalEquivalent(o.description, o.notes)
        ? "semantic"
        : "exact";
      const quantityRelation = compareQuantity(r.quantity, o.quantity);
      const needsReview = requiresReview(o.notes);
      const { status, label } = deriveLabel({
        matched: true,
        isExtra: false,
        descriptionRelation,
        quantityRelation,
        needsReview,
      });

      decisions.push({
        offerLineNo: o.lineNo,
        requestItemId: r.itemId,
        descriptionRelation,
        quantityRelation,
        needsReview,
        status,
        label,
        requestedQuantity: r.quantity,
        offeredQuantity: o.quantity,
        confidence: p.confidence,
        lane: p.lane,
        candidates: p.candidates.map((c) => ({
          requestItemId: request[c.index]!.itemId,
          description: request[c.index]!.description,
          score: c.score,
        })),
        rationale: p.rationale,
        requestDescription: r.description,
        offerDescription: o.description,
        offerNotes: o.notes,
      });
    }

    // Cobertura: pedidos sin asociar -> missing
    request.forEach((r, idx) => {
      if (!usedRequest.has(idx)) decisions.push(missingDecision(r));
    });
    // Cobertura: lineas ofertadas sin asociar -> extra
    offerItems.forEach((o, idx) => {
      if (!usedOffer.has(idx)) decisions.push(extraDecision(o));
    });

    return decisions;
  }
}
