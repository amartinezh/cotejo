/**
 * Utilidades de similitud para la recuperacion de candidatos.
 * Los embeddings vienen L2-normalizados, asi que el coseno == producto punto.
 */
export function dot(a: number[], b: number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}

export interface Ranked {
  index: number; // indice en la lista de referencia (request items)
  score: number; // 0..1
}

/** Top-k indices de `refs` mas similares a `query`, ordenados desc. */
export function topK(query: number[], refs: number[][], k: number): Ranked[] {
  const scored: Ranked[] = refs.map((r, index) => ({ index, score: dot(query, r) }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}
