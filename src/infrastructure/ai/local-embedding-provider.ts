/**
 * Embeddings locales con transformers.js (sin API de pago, corre offline).
 *
 * Modelo por defecto: multilingual-e5-small. La familia E5 espera prefijos
 * "query:" / "passage:" segun el rol del texto, por eso el parametro `kind`.
 * El modelo se descarga una sola vez y queda cacheado.
 */
import { pipeline, type FeatureExtractionPipeline } from "@xenova/transformers";
import type { EmbeddingProvider } from "../../application/ports";

export class LocalEmbeddingProvider implements EmbeddingProvider {
  private extractor: FeatureExtractionPipeline | null = null;

  constructor(private readonly model: string) {}

  private async ensureReady(): Promise<FeatureExtractionPipeline> {
    if (!this.extractor) {
      this.extractor = await pipeline("feature-extraction", this.model);
    }
    return this.extractor;
  }

  async embed(texts: string[], kind: "query" | "passage"): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extractor = await this.ensureReady();
    const prefix = kind === "query" ? "query: " : "passage: ";
    const prefixed = texts.map((t) => prefix + t);

    const output = await extractor(prefixed, { pooling: "mean", normalize: true });
    return output.tolist() as number[][];
  }
}
