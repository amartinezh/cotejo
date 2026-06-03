/**
 * Renderiza el resultado de conciliacion a Markdown legible para un comprador:
 * oferta procesada + tabla conciliada + resumen + trazabilidad. La idea es
 * poder revisar la oferta SIN abrir el archivo original.
 */
import type {
  MatchDecision,
  ReconciliationResult,
} from "../../domain/model";
import type { ReportRenderer } from "../../application/ports";
import { formatArs } from "../../domain/money";

function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return String(value).replace(/\|/g, "\\|").replace(/\n/g, " ").trim();
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

/** Orden de lectura: por item pedido asc, y los sobrantes (extra) al final. */
function sortDecisions(decisions: MatchDecision[]): MatchDecision[] {
  return [...decisions].sort((a, b) => {
    const ra = a.requestItemId;
    const rb = b.requestItemId;
    if (ra !== null && rb !== null) return ra - rb;
    if (ra !== null) return -1;
    if (rb !== null) return 1;
    return (a.offerLineNo ?? 0) - (b.offerLineNo ?? 0);
  });
}

export class MarkdownReportRenderer implements ReportRenderer {
  render(result: ReconciliationResult): string {
    const { request, offer, summary } = result;
    const out: string[] = [];

    out.push(`# Conciliacion — ${request.requestId}`);
    out.push("");
    out.push(`**Solicitud:** ${request.title}`);
    out.push(`**Generado:** ${result.generatedAt}`);
    out.push("");

    // --- Oferta procesada --------------------------------------------------
    out.push("## Oferta procesada");
    out.push("");
    out.push(`- **Proveedor:** ${cell(offer.header.supplierName)}`);
    out.push(`- **Cotizacion:** ${cell(offer.header.quotationCode)}`);
    out.push(`- **Fecha:** ${cell(offer.header.date)}`);
    out.push(`- **Condiciones:** ${cell(offer.header.conditions)}`);
    out.push(`- **Archivo:** ${cell(offer.sourceFile)} (${offer.format.toUpperCase()})`);
    out.push(`- **Items ofertados:** ${offer.items.length}`);
    out.push("");
    out.push("| Linea | Codigo | Descripcion ofertada | Cant. | Unidad | Precio unit. | Notas |");
    out.push("|---:|---|---|---:|---|---:|---|");
    for (const it of offer.items) {
      out.push(
        `| ${it.lineNo} | ${cell(it.supplierCode)} | ${cell(it.description)} | ${cell(it.quantity)} | ${cell(it.unit)} | ${formatArs(it.unitPrice)} | ${cell(it.notes)} |`
      );
    }
    out.push("");

    // --- Resumen -----------------------------------------------------------
    out.push("## Resumen");
    out.push("");
    out.push(`- **Items solicitados:** ${summary.totalRequested}`);
    out.push(`- **Items ofertados:** ${summary.totalOffered}`);
    out.push(`- **Cubiertos:** ${summary.covered}`);
    out.push(`- **Faltantes:** ${summary.missing}`);
    out.push(`- **Sobrantes:** ${summary.extras}`);
    out.push("");
    out.push("| Relacion | Cantidad |");
    out.push("|---|---:|");
    for (const [status, count] of Object.entries(summary.byStatus)) {
      out.push(`| ${status} | ${count} |`);
    }
    out.push("");

    // --- Tabla conciliada --------------------------------------------------
    out.push("## Items conciliados");
    out.push("");
    out.push(
      "| Pedido | Descripcion solicitada | Cant. ped. | Linea of. | Descripcion ofertada | Cant. of. | Relacion | Carril | Conf. | Motivo |"
    );
    out.push("|---:|---|---:|---:|---|---:|---|---|---:|---|");
    for (const d of sortDecisions(result.decisions)) {
      out.push(
        `| ${cell(d.requestItemId)} | ${cell(d.requestDescription)} | ${cell(d.requestedQuantity)} | ${cell(d.offerLineNo)} | ${cell(d.offerDescription)} | ${cell(d.offeredQuantity)} | ${d.label} | ${d.lane} | ${pct(d.confidence)} | ${cell(d.rationale)} |`
      );
    }
    out.push("");

    out.push("---");
    out.push(
      "_Trazabilidad: cada fila indica el carril que tomo la decision " +
        "(determinista / semantico / llm / cobertura), la confianza y el motivo. " +
        "La etiqueta de relacion se deriva con reglas a partir de cantidad y notas " +
        "del proveedor una vez fijado el emparejamiento._"
    );
    out.push("");

    return out.join("\n");
  }
}
