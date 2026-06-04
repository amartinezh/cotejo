/**
 * Adjudicador semantico con OpenAI. Su unico trabajo es el MATCHING ambiguo:
 * dada una linea ofertada y un puñado de candidatos solicitados (top-k por
 * embeddings), decidir cual es el correcto, o ninguno.
 *
 * La clasificacion de la relacion (match / semantic_match / partial_quantity /
 * needs_review) NO la hace el LLM: se deriva con reglas puras del dominio. Asi
 * el modelo se usa solo donde aporta (juicio semantico) y el resultado es mas
 * barato y mas auditable.
 */
import type OpenAI from "openai";
import type {
  AdjudicationOptions,
  AdjudicationQuery,
  AdjudicationVerdict,
  LlmAdjudicator,
} from "../../application/ports";
import { chatText, extractJson } from "./openai";

const BATCH_SIZE = 20;

interface RawVerdict {
  line_no: number;
  request_item_id: number | null;
  confidence: number;
  rationale: string;
}

/** Regla de decision sobre `null`, según cobertura estimada de la oferta. */
function nullRule(conservative: boolean): string {
  if (conservative) {
    return `- Esta oferta puede ser PARCIAL: es esperable que varias lineas no
  correspondan a ningun item solicitado y que algunos pedidos no esten. Devolvé
  request_item_id = null si ningun candidato es realmente el mismo producto.
  NO fuerces un match dudoso solo para no dejar null.`;
  }
  return `- Devolvé request_item_id = null SOLO si la linea ofertada es claramente
  otra categoria de producto que NINGUN candidato describe. Ante la duda entre
  candidatos, elegí el mas parecido; NO devuelvas null solo porque las palabras
  difieren.`;
}

function buildPrompt(batch: AdjudicationQuery[], conservative: boolean): string {
  const blocks = batch.map((q) => {
    const cands = q.candidates
      .map(
        (c) =>
          `    - id ${c.requestItemId}: "${c.description}" (pide ${c.quantity} ${c.unit}, similitud ${c.score.toFixed(2)})`
      )
      .join("\n");
    return [
      `LINEA ${q.lineNo}`,
      `  Ofertado: "${q.offeredDescription}" (ofrece ${q.offeredQuantity ?? "?"} ${q.offeredUnit ?? ""})`,
      q.offeredNotes ? `  Notas proveedor: "${q.offeredNotes}"` : null,
      `  Candidatos solicitados:`,
      cands || "    (sin candidatos)",
    ]
      .filter(Boolean)
      .join("\n");
  });

  return `Sos un especialista en abastecimiento. Conciliás ofertas de proveedores
contra una solicitud de compra. El proveedor SIEMPRE renombra: el mismo producto
fisico aparece con otras palabras, a veces sin compartir casi ninguna.

Para cada LINEA ofertada, elegí cual de los items solicitados candidatos describe
el MISMO producto fisico, aunque el vocabulario sea muy distinto.

Equivalencias tipicas (mismo producto, distinto nombre) — usalas de guia:
  • "Conductor flexible 1.5 mm2" = "Cable unipolar 1.5mm2"
  • "Ducto polipropileno pasacable" = "Canaleta PVC"
  • "Interruptor automatico 2 polos 10 A" = "Llave termomagnetica bipolar 10A"
  • "Rollo PTFE" = "Cinta teflon"
  • "IPA limpieza tecnica" = "Alcohol isopropilico"
  • "Grapa metalica 1/2" = "Abrazadera metalica 1/2"
  • "Tuberia PVC presion 1/2" = "Cano PVC agua 1/2"
  • "Detector de presencia" = "Sensor de movimiento"
  • "Cubeta pintura" = "Bandeja pintura"
  • "Esmeril angular" = "Amoladora angular"

Reglas de decision:
${nullRule(conservative)}
- Si dos candidatos son muy parecidos (p.ej. "cristal" vs "blanco", talle M vs L,
  1/2 vs 3/4), alineá por el atributo que los distingue.
- Ignorá diferencias de cantidad, notas comerciales, prefijos "Equivalente
  tecnico" y sufijos "linea alternativa": no cambian la identidad del producto.

Items a resolver:

${blocks.join("\n\n")}

Respondé en JSON con esta forma exacta:
{ "verdicts": [ { "line_no": number, "request_item_id": number|null, "confidence": number (0..1), "rationale": "motivo breve en español" } ] }
Un objeto por cada LINEA, en el mismo orden.`;
}

export class OpenAiAdjudicator implements LlmAdjudicator {
  constructor(
    private readonly client: OpenAI,
    private readonly model: string
  ) {}

  async adjudicate(
    queries: AdjudicationQuery[],
    options: AdjudicationOptions = {}
  ): Promise<AdjudicationVerdict[]> {
    const conservative = options.conservative ?? false;
    const verdicts: AdjudicationVerdict[] = [];
    for (let i = 0; i < queries.length; i += BATCH_SIZE) {
      const batch = queries.slice(i, i + BATCH_SIZE);
      const completion = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: buildPrompt(batch, conservative) }],
      });

      const raw = extractJson<{ verdicts?: RawVerdict[] }>(chatText(completion));
      const byLine = new Map((raw.verdicts ?? []).map((r) => [r.line_no, r]));

      for (const q of batch) {
        const r = byLine.get(q.lineNo);
        verdicts.push({
          lineNo: q.lineNo,
          requestItemId: r?.request_item_id ?? null,
          confidence: clamp01(r?.confidence ?? 0.5),
          rationale: r?.rationale ?? "Sin justificacion del modelo.",
        });
      }
    }
    return verdicts;
  }
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0, Math.min(1, n));
}
