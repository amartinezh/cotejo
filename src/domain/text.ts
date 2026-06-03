/**
 * Normalizacion de texto para comparar descripciones.
 *
 * Objetivo: acercar la descripcion SOLICITADA y la OFERTADA cuando expresan
 * la misma necesidad con palabras distintas, sin "resolver" el matching aca
 * (eso es trabajo de embeddings + LLM). Esto solo limpia ruido superficial.
 */

/** Frases que el proveedor agrega y que no aportan a la identidad del item. */
const PROVIDER_NOISE = [
  /\bequivalente tecnico\b/gi,
  /\blinea alternativa\b/gi,
  /\bmarca a confirmar\b/gi,
  /\bstock parcial\b/gi,
  /\bbulto minimo de venta\b/gi,
];

/** Sinonimos de unidad/medida frecuentes, para canonicalizar tokens. */
const TOKEN_SYNONYMS: Record<string, string> = {
  pulgada: '"',
  pulgadas: '"',
  in: '"',
  mm2: "mm2",
  mm: "mm",
};

export function stripAccents(input: string): string {
  return input.normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

/**
 * Normaliza una descripcion a una forma canonica comparable:
 * minusculas, sin acentos, sin ruido del proveedor, espacios colapsados,
 * sinonimos de unidad unificados.
 */
export function normalizeDescription(input: string): string {
  let s = stripAccents(input.toLowerCase());
  for (const re of PROVIDER_NOISE) s = s.replace(re, " ");
  // Separar letras de numeros pegados: "10a" -> "10 a", "1.5mm2" se respeta.
  s = s.replace(/\s+/g, " ").trim();

  const tokens = s.split(" ").map((t) => TOKEN_SYNONYMS[t] ?? t);
  return tokens.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Clave estricta para el match determinista (carril A): normaliza y elimina
 * todo lo que no sea alfanumerico para tolerar diferencias de puntuacion.
 */
export function strictKey(input: string): string {
  return normalizeDescription(input).replace(/[^a-z0-9]/g, "");
}

// ---------------------------------------------------------------------------
// Detectores de marcadores del proveedor (alimentan la clasificacion de
// relacion, no el matching).
// ---------------------------------------------------------------------------

/** El proveedor declara el item como equivalente tecnico => semantic_match. */
export function isTechnicalEquivalent(description: string, notes: string | null): boolean {
  const hay = `${description} ${notes ?? ""}`;
  return /\bequivalente tecnico\b/i.test(stripAccents(hay));
}

/** Nota que exige confirmacion (p.ej. "marca a confirmar") => needs_review. */
export function requiresReview(notes: string | null): boolean {
  if (!notes) return false;
  return /\bmarca a confirmar\b/i.test(stripAccents(notes));
}

/** Sub-tipo de los sobrantes: sugerido vs no pedido (a partir de la nota). */
export function classifyExtra(notes: string | null): "sugerido" | "no_pedido" | "otro" {
  if (!notes) return "otro";
  const n = stripAccents(notes.toLowerCase());
  if (/sugerid|alternativ/.test(n)) return "sugerido";
  if (/no pedido/.test(n)) return "no_pedido";
  return "otro";
}
