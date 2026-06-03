/**
 * Extractor de ofertas en PDF usando OpenAI.
 *
 * El PDF es el formato "sucio" (texto sin esquema, precios en formato es-AR
 * "5.044,00", prefijos como "Equivalente tecnico" mezclados en la descripcion).
 * En vez de pelear con un parser fragil, le pasamos el PDF nativo al modelo
 * (content part `file`) y le pedimos JSON estructurado. La normalizacion
 * numerica la hacemos nosotros (deterministica) para no depender del modelo.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type OpenAI from "openai";
import { parseEsArNumber } from "../../domain/money";
import type { Offer, OfferItem } from "../../domain/model";
import type { OfferExtractor } from "../../application/ports";
import { chatText, extractJson } from "../ai/openai";

interface RawItem {
  line_no?: number | string | null;
  supplier_code?: string | null;
  description?: string | null;
  quantity?: number | string | null;
  unit?: string | null;
  unit_price?: number | string | null;
  notes?: string | null;
}
interface RawOffer {
  supplier_name?: string | null;
  quotation_code?: string | null;
  date?: string | null;
  conditions?: string | null;
  items?: RawItem[];
}

const PROMPT = `Sos un extractor de datos de cotizaciones de proveedores.
Te paso una cotizacion en PDF. Devolvé EXCLUSIVAMENTE un JSON con esta forma:

{
  "supplier_name": string|null,
  "quotation_code": string|null,
  "date": string|null,
  "conditions": string|null,
  "items": [
    {
      "line_no": number,
      "supplier_code": string|null,
      "description": string,
      "quantity": number|null,
      "unit": string|null,
      "unit_price": string|null,
      "notes": string|null
    }
  ]
}

Reglas:
- Una entrada por cada fila de la tabla de items, en orden.
- "description": copiá el texto tal cual aparece, incluyendo prefijos como
  "Equivalente tecnico" o sufijos como "linea alternativa" si estan presentes.
- "unit_price": devolvelo como STRING tal cual figura en el PDF (ej "5.044,00"),
  sin reformatear. No conviertas el numero.
- "quantity": numero entero.
- "notes": el contenido de la columna Notas, o null si esta vacia.
- No inventes filas ni totales.`;

export class OpenAiPdfExtractor implements OfferExtractor {
  readonly format = "pdf" as const;

  constructor(
    private readonly client: OpenAI,
    private readonly model: string
  ) {}

  async extract(filePath: string): Promise<Offer> {
    const base64 = readFileSync(filePath).toString("base64");

    // El content part `file` (PDF nativo) es soportado por la API; los tipos del
    // SDK pueden ir por detras segun version, de ahi el cast acotado al content.
    const content = [
      { type: "text", text: PROMPT },
      {
        type: "file",
        file: {
          filename: basename(filePath),
          file_data: `data:application/pdf;base64,${base64}`,
        },
      },
    ] as unknown as OpenAI.Chat.Completions.ChatCompletionContentPart[];

    const completion = await this.client.chat.completions.create({
      model: this.model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content }],
    });

    const raw = extractJson<RawOffer>(chatText(completion));
    const items: OfferItem[] = (raw.items ?? []).map((it, idx) => ({
      lineNo: Number(parseEsArNumber(it.line_no ?? null) ?? idx + 1),
      supplierCode: it.supplier_code?.trim() || null,
      description: (it.description ?? "").trim(),
      quantity: parseEsArNumber(it.quantity ?? null),
      unit: it.unit?.trim() || null,
      unitPrice: parseEsArNumber(it.unit_price ?? null),
      notes: it.notes?.trim() || null,
    }));

    return {
      header: {
        supplierName: raw.supplier_name?.trim() || null,
        quotationCode: raw.quotation_code?.trim() || null,
        date: raw.date?.trim() || null,
        conditions: raw.conditions?.trim() || null,
      },
      items: items.filter((it) => it.description !== ""),
      sourceFile: filePath,
      format: this.format,
    };
  }
}
