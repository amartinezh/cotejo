/**
 * Parsing de numeros en formato es-AR (punto de miles, coma decimal).
 *
 * Las ofertas en PDF traen precios como "5.044,00" o "129.010,00".
 * `parseFloat("5.044,00")` daria 5.044 (mil veces menos), de ahi este helper.
 * Los XLSX en cambio traen numeros crudos (5044), que tambien se aceptan.
 */
export function parseEsArNumber(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;

  const trimmed = raw.trim();
  if (trimmed === "") return null;

  // Quitar simbolos de moneda y espacios; conservar digitos, signos y separadores.
  const cleaned = trimmed.replace(/[^\d.,-]/g, "");
  if (cleaned === "" || cleaned === "-") return null;

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");

  let normalized: string;
  if (lastComma > lastDot) {
    // Coma es el separador decimal (es-AR): "5.044,00" -> "5044.00"
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma) {
    // Punto es el separador decimal (en-US): "5,044.00" -> "5044.00"
    normalized = cleaned.replace(/,/g, "");
  } else {
    // Sin separadores: entero plano.
    normalized = cleaned;
  }

  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** Formatea un monto ARS para mostrar (es-AR). */
export function formatArs(value: number | null): string {
  if (value === null) return "—";
  return value.toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
