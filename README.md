# Esolbay — Procesamiento y conciliación de ofertas con AI

Aplicación CLI que procesa una **oferta de proveedor** (PDF o XLSX), la modela
internamente y la **concilia** contra una **solicitud de compra** ya cargada en
base de datos — aunque la oferta no comparta IDs ni descripciones exactas con la
solicitud. Produce: oferta procesada, tabla conciliada con motivo por ítem,
resumen en Markdown y traza completa, todo persistido en SQLite.

> Solución al challenge técnico de Esolbay. El foco está puesto en **decisiones
> claras y discutibles** por sobre arquitectura ceremoniosa, siguiendo el
> criterio general del enunciado.

---

## TL;DR — cómo correr

Requiere Node ≥ 20.

```bash
npm install
cp .env.example .env          # opcional: cargá OPENAI_API_KEY para PDF + adjudicación con OpenAI
npm run seed                  # carga las solicitudes (CSV) en SQLite

# Procesar una oferta XLSX SIN API key (offline: embeddings locales + heurística)
npm run process -- \
  --request REQ-OFI-2026-001 \
  --offer data/scenarios/case-simple/offers/oferta_oficenter_norte.xlsx \
  --provider mock

# Medir contra la guía (ground truth de validación)
npm run evaluate -- \
  --request REQ-MOP-2026-001 \
  --offer data/scenarios/case-complex/offers/oferta_suministros_industriales.xlsx \
  --guide data/scenarios/case-complex/reconciliation_guide.md \
  --provider mock

# Procesar una oferta PDF (requiere OPENAI_API_KEY) y conciliar con OpenAI
npm run process -- \
  --request REQ-OFI-2026-001 \
  --offer data/scenarios/case-simple/offers/oferta_comercial_oficinas.pdf
```

La salida se escribe en `output/<oferta>.md` y `output/<oferta>.json`, y se
guarda en la base `data/esolbay.db`.

`npm test` corre los tests del dominio.

---

## Resultados de evaluación

Medido con el harness contra `reconciliation_guide.md` (la guía **no** se usa en
runtime; solo para validar):

| Escenario | Provider | Matching de línea | Etiqueta de relación | Faltantes | Sobrantes |
|---|---|---:|---:|---:|---:|
| case-simple (XLSX, 6) | mock (offline) | 6/6 (100%) | 6/6 (100%) | — | 1/1 |
| case-simple (PDF, 6) | openai | 5/5 (100%) | 5/5 (100%) | 1/1 | 1/1 |
| case-complex (XLSX, 220) | mock (offline) | 203/220 (92%) | 205/220 (93%) | — | 5/5 |
| case-complex (XLSX, 220) | openai | 207/220 (94%) | 208/220 (95%) | — | 5/5 |
| case-complex (PDF, 177) | openai | 162/172 (94%) | 163/172 (95%) | 48/48 | 5/5 |

El provider `openai` usa **gpt-4o-mini** para extraer el PDF y adjudicar el
matching ambiguo; los embeddings son **locales** (no usan API). El camino
offline (`mock`) ya alcanza 92-93% sin ninguna API; el LLM sube el matching a
94-95% y mantiene **100% en faltantes y sobrantes**. Las discrepancias restantes
son ítems casi idénticos entre sí (p.ej. "Rueda giratoria 50mm" vs "Rueda fija
50mm") donde el modelo intercambia líneas adyacentes.

---

## Arquitectura

Hexagonal **ligero**: límites limpios solo donde el problema tiene costuras
reales, no por ceremonia. El **dominio es puro** (no conoce SQLite, ni el LLM,
ni archivos); todo lo de afuera entra por **puertos**.

```
            interfaces/cli         (composición + comandos)
                  │
   ┌──────────────┼───────────────────────────────┐
   │         application                            │
   │   ports.ts  ·  use-cases  ·  pipeline (motor)  │
   └──────────────┬───────────────────────────────┘
                  │  (interfaces)
   ┌──────────────┴───────────────────────────────┐
   │       infrastructure (adapters)               │
   │  extraction/  ai/  persistence/  rendering/   │
   └───────────────────────────────────────────────┘
                  │
              domain/ (puro: model, text, money, reconciliation)
```

Hay **tres puertos**, uno por costura genuina del enunciado:

| Puerto | Por qué existe | Adapters |
|---|---|---|
| `OfferExtractor` | la oferta llega en PDF **o** XLSX | `XlsxOfferExtractor` (determinista), `OpenAiPdfExtractor` (OpenAI) |
| `EmbeddingProvider` / `LlmAdjudicator` | la parte de AI, intercambiable y mockeable | embeddings locales, adjudicador OpenAI / mock |
| `*Repository` | persistencia sin acoplar dominio/tests a SQLite | repos SQLite |

Ni una abstracción más: cada puerto tiene una respuesta concreta a "¿por qué
está acá?".

---

## El motor de conciliación (la pieza central)

`src/application/pipeline/reconciliation-engine.ts` — **ruteo por confianza** en
tres carriles de costo creciente. La idea: el LLM es caro y no hace falta para
los ítems obvios; reservalo para el juicio difícil.

```
Línea ofertada
  ├─ Carril A · determinista (sin AI)   → descripción normalizada idéntica
  ├─ Carril B · recuperación semántica  → embeddings; top-1 alto y despegado del 2º
  └─ Carril C · adjudicación con LLM     → solo lo ambiguo, en lotes de 20
```

Después, dos reglas **deterministas**:

- **Etiqueta de relación**: una vez fijado el emparejamiento, la etiqueta sale de
  reglas puras, no del LLM. `partial_quantity` se deriva comparando cantidades
  (incluyendo el caso en que **sube** por bulto mínimo); `semantic_match` del
  prefijo "Equivalente tecnico" del proveedor; `needs_review` de "marca a
  confirmar". Se combinan solo: `partial_quantity+semantic_match`.
- **Cobertura bidireccional**: ítem pedido sin asociar → `missing_from_offer`;
  línea ofertada sin asociar → `extra`.

**Separación clave:** el LLM resuelve el *matching* (¿qué ítem pedido es este?),
las reglas resuelven el *etiquetado* (¿qué tipo de relación es?). Esto hace el
resultado más barato, más estable y **auditable**.

### Taxonomía de relaciones

Se reutiliza el vocabulario de la guía a propósito (permite medir contra ella):
`match`, `semantic_match`, `partial_quantity`, `needs_review`,
`missing_from_offer`, `extra`, y combinaciones con `+`.

---

## Modelo de datos (SQLite)

`src/infrastructure/persistence/schema.ts`. Las solicitudes (seed) y las ofertas
(extraídas) viven separadas y **no comparten claves**; el puente lo construye el
sistema en `reconciliation_decisions`, con su traza.

- `purchase_requests` / `request_items` — la solicitud (seed desde CSV).
- `offers` / `offer_items` — la oferta extraída (cabecera + ítems + precio + notas).
- `reconciliations` — una corrida (resumen en JSON).
- `reconciliation_decisions` — **una fila por decisión**, con el vínculo
  pedido↔oferta, los ejes de la relación, el **carril**, la **confianza**, los
  **candidatos considerados** (JSON) y el **motivo**. Esta tabla *es* la
  trazabilidad.

---

## Procesamiento de PDF y XLSX

Estrategia: **determinista cuando el formato lo permite, AI cuando es sucio.**

- **XLSX** (`xlsx-extractor.ts`): trae un esquema machine-readable
  (`line_no, supplier_code, offered_description, ...`). Se parsea con SheetJS sin
  LLM — más barato y confiable. Usar AI acá sería desperdicio.
- **PDF** (`openai-pdf-extractor.ts`): texto sin esquema, precios en es-AR
  `5.044,00`, prefijos "Equivalente tecnico" mezclados. Se le pasa el **PDF
  nativo a OpenAI** (content part `file` en base64, modelo gpt-4o-mini) pidiendo
  JSON estructurado. La **normalización numérica la hacemos nosotros**
  (`parseEsArNumber`) para no depender del modelo en eso.

El formato es-AR es una trampa real: `parseFloat("5.044,00")` daría `5.044`. El
parser interpreta la coma como decimal y el punto como miles cuando hay coma.

---

## Estrategia de AI

- **Embeddings locales** (`@xenova/transformers`, modelo
  `multilingual-e5-small`): sin API de pago, corren offline, se descargan una
  vez. Se usan para generar candidatos (recuperación) y para auto-aceptar los
  emparejamientos muy claros. Son provider-agnósticos: no dependen de OpenAI.
- **OpenAI** (`openai`, `gpt-4o-mini`): dos usos — extracción de PDF y
  adjudicación del *matching* ambiguo. El adjudicador recibe la línea ofertada +
  los top-k candidatos y elige cuál (o ninguno), con motivo (JSON mode,
  `temperature: 0`). Se procesa en **lotes** para acotar el número de llamadas.
- **Provider `mock`**: adjudicador heurístico que permite correr todo offline
  (ofertas XLSX) y sirve de doble en tests.

---

## Manejo de volumen

220 ítems no deben ser 220 llamadas al LLM. El ruteo por confianza manda al
modelo **solo la franja ambigua**; el resto se resuelve con embeddings (una sola
pasada de batch) y reglas. Los embeddings se calculan en lote y la similitud es
producto punto sobre vectores normalizados. La adjudicación LLM se agrupa en
lotes de 20. Resultado: caso complejo en ~2.5 s offline; con OpenAI, unas pocas
llamadas batched en vez de cientos.

---

## Trazabilidad

Cada decisión persiste: carril que la tomó, confianza, candidatos considerados
con su score, y motivo (regla o justificación del LLM). El Markdown lo muestra
por fila y el JSON lo expone completo. Se puede responder "¿por qué este ítem se
emparejó así?" sin reprocesar.

---

## Estructura del proyecto

```
src/
  domain/              # puro: model, text (normalización), money (es-AR), reconciliation (reglas)
  application/
    ports.ts           # contratos (las 3 costuras)
    pipeline/          # motor de conciliación (3 carriles) + similitud
    use-cases/         # ProcessOffer (orquestación)
  infrastructure/
    extraction/        # XLSX (SheetJS) · PDF (OpenAI) · selector por formato
    ai/                # embeddings locales · adjudicador OpenAI · mock
    persistence/       # schema · repos · apertura DB
    rendering/         # Markdown · JSON
    evaluation/        # harness contra la guía
    csv.ts · seed.ts   # carga inicial (no es feature de la app)
  interfaces/cli/      # composition root + comandos
test/                  # tests del dominio
data/scenarios/        # CSV + offers/ provistos por el challenge
```

---

## Decisiones y trade-offs

- **Hexagonal ligero, no “enterprise”.** El challenge premia simplicidad; se
  abstrae solo lo que tiene dos implementaciones reales.
- **LLM para matching, reglas para etiquetado.** Más barato y auditable que
  pedirle todo al modelo.
- **Embeddings locales** para no atar la demo a una segunda API de pago y poder
  correr offline.
- **better-sqlite3 directo** (sin ORM) por transparencia y cero setup; 4 tablas
  no justifican Prisma/Drizzle.
- **La guía nunca es input de runtime**; solo la lee el harness de evaluación.

### Limitaciones conocidas

- La asignación es **greedy por confianza** (1:1). Suficiente para los datos; un
  caso patológico de muchos ítems casi idénticos podría beneficiarse de
  asignación óptima (Hungarian).
- El paquete `xlsx` de npm reporta vulnerabilidades (SheetJS publica la versión
  al día en su CDN, no en npm). Para producción conviene fijar la build oficial.
- Sin reintentos/backoff en las llamadas a OpenAI (se agregaría para producción).

## Mejoras futuras

- Reintentos + límite de concurrencia para la API; caché de embeddings por ítem.
- Asignación óptima en vez de greedy.
- Índice vectorial persistente (`sqlite-vec`) para reusar embeddings de la
  solicitud entre ofertas.
- API HTTP / UI mínima sobre el mismo núcleo (los puertos ya lo permiten).
- Normalización de unidades más rica (par vs unidad, caja vs paquete).
