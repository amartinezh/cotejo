/**
 * CLI de la solucion. Comandos:
 *   seed      — carga las solicitudes (CSV) en la base
 *   process   — extrae una oferta (PDF/XLSX) y la concilia contra una solicitud
 *   evaluate  — procesa y compara el resultado contra reconciliation_guide.md
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { basename, join } from "node:path";
import { buildContainer, type Provider } from "./container";
import { seedScenario } from "../../infrastructure/seed";
import { MarkdownReportRenderer } from "../../infrastructure/rendering/markdown-renderer";
import { JsonReportRenderer } from "../../infrastructure/rendering/json-renderer";
import {
  evaluate,
  formatEvalReport,
  parseGuide,
} from "../../infrastructure/evaluation/guide-evaluator";

interface Args {
  _: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): Args {
  const _: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      _.push(a);
    }
  }
  return { _, flags };
}

function progress(msg: string): void {
  process.stderr.write(`  • ${msg}\n`);
}

function providerFlag(flags: Record<string, string | boolean>): Provider | undefined {
  const p = flags.provider;
  if (p === "mock" || p === "openai") return p;
  return undefined;
}

// --- seed -------------------------------------------------------------------

function cmdSeed(args: Args): void {
  const root = (args.flags.dir as string) ?? "data/scenarios";
  const container = buildContainer({ provider: "mock" }); // seed no usa AI

  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(root, d.name))
    .filter((p) => existsSync(join(p, "purchase_requests.csv")));

  if (dirs.length === 0) {
    console.error(`No se encontraron escenarios con purchase_requests.csv en ${root}`);
    process.exit(1);
  }

  console.log(`Seed desde ${root}:`);
  for (const dir of dirs) {
    const summaries = seedScenario(container.requests, dir);
    for (const s of summaries) {
      console.log(`  ✓ ${s.requestId} — "${s.title}" (${s.itemCount} items)`);
    }
  }
  container.db.close();
}

// --- process ----------------------------------------------------------------

async function cmdProcess(args: Args): Promise<void> {
  const requestId = args.flags.request as string;
  const offerPath = args.flags.offer as string;
  if (!requestId || !offerPath) {
    console.error("Uso: process --request <REQ-ID> --offer <archivo.pdf|xlsx> [--provider openai|mock] [--out <dir>]");
    process.exit(1);
  }
  const outDir = (args.flags.out as string) ?? "output";

  const container = buildContainer({ provider: providerFlag(args.flags), onProgress: progress });
  console.error(`Procesando ${basename(offerPath)} (provider: ${container.provider})…`);

  const result = await container.processOffer.execute({ requestId, offerFilePath: offerPath });

  mkdirSync(outDir, { recursive: true });
  const stem = basename(offerPath).replace(/\.[^.]+$/, "");
  const md = new MarkdownReportRenderer().render(result);
  const json = new JsonReportRenderer().render(result);
  const mdPath = join(outDir, `${stem}.md`);
  const jsonPath = join(outDir, `${stem}.json`);
  writeFileSync(mdPath, md);
  writeFileSync(jsonPath, json);

  const s = result.summary;
  console.log("");
  console.log(`Resumen: ${s.covered} cubiertos · ${s.missing} faltantes · ${s.extras} sobrantes`);
  console.log("Por relacion:", JSON.stringify(s.byStatus));
  console.log(`Markdown: ${mdPath}`);
  console.log(`JSON:     ${jsonPath}`);
  container.db.close();
}

// --- evaluate ---------------------------------------------------------------

async function cmdEvaluate(args: Args): Promise<void> {
  const requestId = args.flags.request as string;
  const offerPath = args.flags.offer as string;
  const guidePath = args.flags.guide as string;
  if (!requestId || !offerPath || !guidePath) {
    console.error("Uso: evaluate --request <REQ-ID> --offer <archivo> --guide <reconciliation_guide.md> [--provider openai|mock]");
    process.exit(1);
  }

  const container = buildContainer({ provider: providerFlag(args.flags), onProgress: progress });
  console.error(`Procesando ${basename(offerPath)} (provider: ${container.provider})…`);
  const result = await container.processOffer.execute({ requestId, offerFilePath: offerPath });

  const guide = parseGuide(readFileSync(guidePath, "utf8"));
  const report = evaluate(result, guide);
  console.log("");
  console.log(formatEvalReport(report));
  container.db.close();
}

// --- entry ------------------------------------------------------------------

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  switch (command) {
    case "seed":
      cmdSeed(args);
      break;
    case "process":
      await cmdProcess(args);
      break;
    case "evaluate":
      await cmdEvaluate(args);
      break;
    default:
      console.error("Comandos: seed | process | evaluate");
      process.exit(1);
  }
}

main().catch((err) => {
  console.error("\nError:", err instanceof Error ? err.message : err);
  process.exit(1);
});
