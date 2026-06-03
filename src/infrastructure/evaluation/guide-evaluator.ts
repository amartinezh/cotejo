/**
 * Harness de evaluacion: compara la salida del sistema contra
 * reconciliation_guide.md (ground truth de validacion).
 *
 * IMPORTANTE: esto NO es parte del runtime de la app. La guia se usa solo aca,
 * para medir que tan bien concilia el sistema. La app nunca la lee.
 */
import { basename } from "node:path";
import type { MatchDecision, ReconciliationResult } from "../../domain/model";

export interface ExpectedRow {
  itemPedido: number | null;
  lineaOferta: number | null;
  relacion: string;
}

/** Parsea la guia en secciones por nombre de archivo de oferta. */
export function parseGuide(guideText: string): Map<string, ExpectedRow[]> {
  const sections = new Map<string, ExpectedRow[]>();
  const lines = guideText.split(/\r?\n/);
  let current: string | null = null;

  for (const line of lines) {
    const header = line.match(/^##\s+(.+\.(?:pdf|xlsx))\s*$/i);
    if (header) {
      current = header[1]!.trim();
      sections.set(current, []);
      continue;
    }
    if (!current) continue;
    if (!line.trim().startsWith("|")) continue;
    if (line.includes("---")) continue; // separador

    const cells = line.split("|").map((c) => c.trim());
    // Por el pipe inicial/final, cells[0] y el ultimo quedan vacios.
    const c = cells.slice(1, -1);
    if (c.length < 8) continue;
    if (/item pedido/i.test(c[0] ?? "")) continue; // fila de encabezado

    const relacion = (c[7] ?? "").trim();
    if (!relacion) continue;

    sections.get(current)!.push({
      itemPedido: toNum(c[0]),
      lineaOferta: toNum(c[3]),
      relacion,
    });
  }
  return sections;
}

function toNum(s: string | undefined): number | null {
  if (!s) return null;
  const n = Number(s.trim());
  return Number.isFinite(n) ? n : null;
}

export interface EvalReport {
  offerFile: string;
  totalRequested: number;
  // matching: de los items que la guia da como cubiertos, ¿elegimos la misma linea?
  coverageExpected: number;
  coverageMatchedLine: number;
  // etiqueta de relacion exacta
  labelTotal: number;
  labelCorrect: number;
  // faltantes y sobrantes
  missingExpected: number;
  missingCorrect: number;
  extrasExpected: number;
  extrasCorrect: number;
  mismatches: string[];
}

export function evaluate(
  result: ReconciliationResult,
  guide: Map<string, ExpectedRow[]>
): EvalReport {
  const offerFile = basename(result.offer.sourceFile);
  const expected = guide.get(offerFile);
  if (!expected) {
    throw new Error(
      `La guia no tiene seccion para "${offerFile}". Secciones: ${[...guide.keys()].join(", ")}`
    );
  }

  const ourByReq = new Map<number, MatchDecision>();
  const ourExtraLines = new Set<number>();
  for (const d of result.decisions) {
    if (d.requestItemId !== null) ourByReq.set(d.requestItemId, d);
    if (d.status === "extra" && d.offerLineNo !== null) ourExtraLines.add(d.offerLineNo);
  }

  const report: EvalReport = {
    offerFile,
    totalRequested: result.summary.totalRequested,
    coverageExpected: 0,
    coverageMatchedLine: 0,
    labelTotal: 0,
    labelCorrect: 0,
    missingExpected: 0,
    missingCorrect: 0,
    extrasExpected: 0,
    extrasCorrect: 0,
    mismatches: [],
  };

  for (const row of expected) {
    if (row.itemPedido === null) {
      // fila de sobrante (extra)
      report.extrasExpected++;
      if (row.lineaOferta !== null && ourExtraLines.has(row.lineaOferta)) {
        report.extrasCorrect++;
      } else {
        report.mismatches.push(`extra linea ${row.lineaOferta}: no detectada como extra`);
      }
      continue;
    }

    const ours = ourByReq.get(row.itemPedido);
    const expectMissing = row.relacion === "missing_from_offer";

    if (expectMissing) {
      report.missingExpected++;
      if (ours && ours.status === "missing_from_offer") report.missingCorrect++;
      else
        report.mismatches.push(
          `pedido ${row.itemPedido}: esperado missing, obtenido ${ours?.label ?? "ausente"}`
        );
      continue;
    }

    // Item que la guia da como cubierto
    report.coverageExpected++;
    if (ours && ours.offerLineNo !== null && ours.offerLineNo === row.lineaOferta) {
      report.coverageMatchedLine++;
    } else {
      report.mismatches.push(
        `pedido ${row.itemPedido}: linea esperada ${row.lineaOferta}, obtenida ${ours?.offerLineNo ?? "ninguna"}`
      );
    }

    // Etiqueta de relacion
    report.labelTotal++;
    if (ours && normalizeRel(ours.label) === normalizeRel(row.relacion)) {
      report.labelCorrect++;
    } else {
      report.mismatches.push(
        `pedido ${row.itemPedido}: relacion esperada "${row.relacion}", obtenida "${ours?.label ?? "ausente"}"`
      );
    }
  }

  return report;
}

/** Normaliza una etiqueta compuesta: ordena los componentes para comparar. */
function normalizeRel(rel: string): string {
  return rel
    .split("+")
    .map((s) => s.trim())
    .sort()
    .join("+");
}

export function formatEvalReport(r: EvalReport, showMismatches = 15): string {
  const ratio = (a: number, b: number) => (b === 0 ? "n/a" : `${a}/${b} (${Math.round((100 * a) / b)}%)`);
  const out: string[] = [];
  out.push(`# Evaluacion vs guia — ${r.offerFile}`);
  out.push("");
  out.push(`- Matching de linea (sobre cubiertos): ${ratio(r.coverageMatchedLine, r.coverageExpected)}`);
  out.push(`- Etiqueta de relacion exacta:         ${ratio(r.labelCorrect, r.labelTotal)}`);
  out.push(`- Faltantes detectados:                ${ratio(r.missingCorrect, r.missingExpected)}`);
  out.push(`- Sobrantes detectados:                ${ratio(r.extrasCorrect, r.extrasExpected)}`);
  out.push("");
  if (r.mismatches.length > 0) {
    out.push(`## Discrepancias (${r.mismatches.length}, mostrando ${Math.min(showMismatches, r.mismatches.length)})`);
    for (const m of r.mismatches.slice(0, showMismatches)) out.push(`- ${m}`);
  } else {
    out.push("Sin discrepancias. 🎯");
  }
  out.push("");
  return out.join("\n");
}
