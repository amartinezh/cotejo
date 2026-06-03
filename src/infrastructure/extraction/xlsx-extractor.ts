/**
 * Extractor de ofertas en XLSX. Determinista: el XLSX trae un esquema
 * machine-readable (line_no, supplier_code, offered_description, ...), asi que
 * NO hace falta el LLM aca. Usar AI para esto seria caro y menos confiable.
 */
import XLSX from "xlsx";
import { stripAccents } from "../../domain/text";
import { parseEsArNumber } from "../../domain/money";
import type { Offer, OfferHeader, OfferItem } from "../../domain/model";
import type { OfferExtractor } from "../../application/ports";

type Cell = string | number | null;

const COLUMN_ALIASES: Record<string, keyof RawItem> = {
  line_no: "lineNo",
  linea: "lineNo",
  supplier_code: "supplierCode",
  codigo_proveedor: "supplierCode",
  offered_description: "description",
  descripcion: "description",
  offered_quantity: "quantity",
  cantidad: "quantity",
  unit: "unit",
  unidad: "unit",
  unit_price: "unitPrice",
  precio_unit: "unitPrice",
  notes: "notes",
  notas: "notes",
};

interface RawItem {
  lineNo: Cell;
  supplierCode: Cell;
  description: Cell;
  quantity: Cell;
  unit: Cell;
  unitPrice: Cell;
  notes: Cell;
}

function asString(c: Cell | undefined): string | null {
  if (c === null || c === undefined) return null;
  const s = String(c).trim();
  return s === "" ? null : s;
}

function headerKey(c: Cell | undefined): string {
  return stripAccents(String(c ?? "").toLowerCase().trim()).replace(/\s+/g, "_");
}

export class XlsxOfferExtractor implements OfferExtractor {
  readonly format = "xlsx" as const;

  async extract(filePath: string): Promise<Offer> {
    const wb = XLSX.readFile(filePath, { cellDates: false });
    const sheetName = wb.SheetNames[0];
    if (!sheetName) throw new Error(`XLSX sin hojas: ${filePath}`);
    const ws = wb.Sheets[sheetName]!;
    const rows = XLSX.utils.sheet_to_json<Cell[]>(ws, {
      header: 1,
      raw: true,
      defval: null,
    });

    const headerRowIdx = rows.findIndex((r) => headerKey(r?.[0]) === "line_no");
    if (headerRowIdx === -1) {
      throw new Error(`No se encontro la fila de encabezado (line_no) en ${filePath}`);
    }

    const header = this.parseHeader(rows.slice(0, headerRowIdx));
    const columnMap = this.mapColumns(rows[headerRowIdx]!);
    const items = this.parseItems(rows.slice(headerRowIdx + 1), columnMap);

    return { header, items, sourceFile: filePath, format: this.format };
  }

  /** Filas previas al encabezado: titulo de cotizacion + pares clave/valor. */
  private parseHeader(metaRows: Cell[][]): OfferHeader {
    const header: OfferHeader = {
      supplierName: null,
      quotationCode: null,
      date: null,
      conditions: null,
    };
    for (const row of metaRows) {
      const k = headerKey(row?.[0]);
      const first = asString(row?.[0]);
      const second = asString(row?.[1]);
      if (first && /^cotizacion/i.test(stripAccents(first))) {
        header.quotationCode = first.replace(/^cotizacion\s*/i, "").trim() || null;
      } else if (k === "proveedor") {
        header.supplierName = second;
      } else if (k === "fecha") {
        header.date = second;
      } else if (k === "condiciones") {
        header.conditions = second;
      }
    }
    return header;
  }

  private mapColumns(headerRow: Cell[]): Map<number, keyof RawItem> {
    const map = new Map<number, keyof RawItem>();
    headerRow.forEach((cell, idx) => {
      const field = COLUMN_ALIASES[headerKey(cell)];
      if (field) map.set(idx, field);
    });
    return map;
  }

  private parseItems(dataRows: Cell[][], columnMap: Map<number, keyof RawItem>): OfferItem[] {
    const items: OfferItem[] = [];
    for (const row of dataRows) {
      const raw: RawItem = {
        lineNo: null,
        supplierCode: null,
        description: null,
        quantity: null,
        unit: null,
        unitPrice: null,
        notes: null,
      };
      for (const [idx, field] of columnMap) raw[field] = row[idx] ?? null;

      const description = asString(raw.description);
      if (!description) continue; // fila vacia o de relleno

      items.push({
        lineNo: Number(parseEsArNumber(raw.lineNo) ?? items.length + 1),
        supplierCode: asString(raw.supplierCode),
        description,
        quantity: parseEsArNumber(raw.quantity),
        unit: asString(raw.unit),
        unitPrice: parseEsArNumber(raw.unitPrice),
        notes: asString(raw.notes),
      });
    }
    return items;
  }
}
