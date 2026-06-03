/**
 * Configuracion de la app desde variables de entorno (.env).
 */
import "dotenv/config";

export interface AppConfig {
  openaiApiKey: string | null;
  openaiModel: string;
  embeddingModel: string;
  dbPath: string;
}

export function loadConfig(): AppConfig {
  return {
    openaiApiKey: process.env.OPENAI_API_KEY ?? null,
    // gpt-4o-mini soporta entrada de PDF (file), vision y JSON mode; barato.
    openaiModel: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    // Embeddings LOCALES (transformers.js): no usan API ni key, corren offline.
    embeddingModel: process.env.EMBEDDING_MODEL ?? "Xenova/multilingual-e5-small",
    dbPath: process.env.DB_PATH ?? "data/esolbay.db",
  };
}

export function requireApiKey(config: AppConfig): string {
  if (!config.openaiApiKey) {
    throw new Error(
      "Falta OPENAI_API_KEY. Copia .env.example a .env y cargá tu clave, " +
        "o usá --provider mock para correr sin AI real (solo ofertas XLSX)."
    );
  }
  return config.openaiApiKey;
}
