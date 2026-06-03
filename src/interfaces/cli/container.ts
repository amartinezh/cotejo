/**
 * Composition root: arma el grafo de dependencias en un solo lugar.
 * Es el unico modulo que conoce TODAS las implementaciones concretas; el resto
 * del codigo depende solo de los puertos.
 */
import type OpenAI from "openai";
import { loadConfig, requireApiKey, type AppConfig } from "../../config";
import { openDb, type Db } from "../../infrastructure/persistence/db";
import { SqliteRequestRepository } from "../../infrastructure/persistence/request-repository";
import { SqliteOfferRepository } from "../../infrastructure/persistence/offer-repository";
import { SqliteReconciliationRepository } from "../../infrastructure/persistence/reconciliation-repository";
import { ExtractionService } from "../../infrastructure/extraction/extraction-service";
import { XlsxOfferExtractor } from "../../infrastructure/extraction/xlsx-extractor";
import { OpenAiPdfExtractor } from "../../infrastructure/extraction/openai-pdf-extractor";
import { LocalEmbeddingProvider } from "../../infrastructure/ai/local-embedding-provider";
import { OpenAiAdjudicator } from "../../infrastructure/ai/openai-adjudicator";
import { MockAdjudicator } from "../../infrastructure/ai/mock-adjudicator";
import { createOpenAI } from "../../infrastructure/ai/openai";
import { ReconciliationEngine } from "../../application/pipeline/reconciliation-engine";
import { ProcessOfferUseCase } from "../../application/use-cases/process-offer";
import type { OfferExtractor } from "../../application/ports";

export type Provider = "openai" | "mock";

export interface Container {
  config: AppConfig;
  db: Db;
  requests: SqliteRequestRepository;
  offers: SqliteOfferRepository;
  reconciliations: SqliteReconciliationRepository;
  extraction: ExtractionService;
  engine: ReconciliationEngine;
  processOffer: ProcessOfferUseCase;
  provider: Provider;
}

export interface ContainerOptions {
  provider?: Provider;
  onProgress?: (msg: string) => void;
}

export function buildContainer(options: ContainerOptions = {}): Container {
  const config = loadConfig();
  const provider: Provider =
    options.provider ?? (config.openaiApiKey ? "openai" : "mock");

  const db = openDb(config.dbPath);
  const requests = new SqliteRequestRepository(db);
  const offers = new SqliteOfferRepository(db);
  const reconciliations = new SqliteReconciliationRepository(db);

  // AI generativa: cliente OpenAI solo si el provider es openai (PDF + adjudicacion).
  // Los embeddings son SIEMPRE locales (no usan API).
  let client: OpenAI | null = null;
  if (provider === "openai") client = createOpenAI(requireApiKey(config));

  const extractors: OfferExtractor[] = [new XlsxOfferExtractor()];
  if (client) extractors.push(new OpenAiPdfExtractor(client, config.openaiModel));
  else extractors.push(new PdfUnavailableExtractor());
  const extraction = new ExtractionService(extractors);

  const embeddings = new LocalEmbeddingProvider(config.embeddingModel);
  const adjudicator = client
    ? new OpenAiAdjudicator(client, config.openaiModel)
    : new MockAdjudicator();

  const engine = new ReconciliationEngine(embeddings, adjudicator, {
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
  });

  const processOffer = new ProcessOfferUseCase(
    extraction,
    requests,
    offers,
    reconciliations,
    engine
  );

  return {
    config,
    db,
    requests,
    offers,
    reconciliations,
    extraction,
    engine,
    processOffer,
    provider,
  };
}

/** Placeholder cuando no hay API key: explica como habilitar PDF. */
class PdfUnavailableExtractor implements OfferExtractor {
  readonly format = "pdf" as const;
  async extract(filePath: string): Promise<never> {
    throw new Error(
      `La extraccion de PDF (${filePath}) requiere OpenAI. Cargá OPENAI_API_KEY en .env, ` +
        `o usá una oferta XLSX que se procesa offline.`
    );
  }
}
