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

function buildPrompt(batch: AdjudicationQuery[]): string {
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
contra una solicitud de compra. El proveedor usa OTRO vocabulario para el mismo
producto (ej.: "Conductor flexible 1.5 mm2 rojo" es lo mismo que el pedido
"Cable unipolar 1.5mm2 rojo"; "Ducto polipropileno pasacable" == "Canaleta PVC").

Para cada LINEA ofertada, elegí cual de los items solicitados candidatos describe
el MISMO producto. Si ninguno corresponde realmente, devolvé request_item_id null
(probablemente sea un item adicional que nadie pidio).

No te dejes engañar por diferencias de cantidad ni por notas comerciales: lo que
importa es si es el mismo producto. Ignorá prefijos como "Equivalente tecnico" y
sufijos como "linea alternativa" para decidir la identidad.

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

  async adjudicate(queries: AdjudicationQuery[]): Promise<AdjudicationVerdict[]> {
    const verdicts: AdjudicationVerdict[] = [];
    for (let i = 0; i < queries.length; i += BATCH_SIZE) {
      const batch = queries.slice(i, i + BATCH_SIZE);
      const completion = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: buildPrompt(batch) }],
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
