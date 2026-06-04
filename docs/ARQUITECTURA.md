# Arquitectura

> Documento técnico de la arquitectura de la solución de **procesamiento y
> conciliación de ofertas con IA**. Pensado para leerse de arriba a abajo:
> primero el panorama, después cada pieza en detalle, siempre con ejemplos.

---

## 1. El problema en una frase

Una empresa pide cosas (una **solicitud de compra**); un proveedor responde con
una **oferta** (PDF o XLSX). El proveedor **renombra todo** y **no usa los IDs**
de la solicitud. Hay que decir, ítem por ítem, **qué ofertó el proveedor para
qué se pidió**, y mostrarlo claro.

```
SOLICITUD (lo que se pidió)              OFERTA (lo que cotizó el proveedor)
  item 1: "Cable unipolar 1.5mm2 rojo"     línea 1: "Conductor flexible 1.5 mm2 rojo"
  item 12: "Canaleta PVC 20x10 blanca"     línea 12: "Ducto polipropileno pasacable 20x10 blanca"
  item 16: "Llave termomagnetica 10A"      línea 16: "Interruptor automatico 2 polos 10 A"
            │                                          │
            └──────────────  ¿son lo mismo?  ──────────┘
                     (no hay ID ni texto idéntico)
```

La dificultad real no es leer los archivos: es **decidir la equivalencia
semántica** sin claves compartidas, y hacerlo bien con **cientos de ítems**.

---

## 2. Vista de capas (arquitectura hexagonal *ligera*)

La idea central: el **dominio** (las reglas del negocio) no sabe nada de SQLite,
ni de OpenAI, ni de archivos. Todo lo externo entra por **puertos** (interfaces),
y cada puerto tiene una o más **implementaciones concretas** (adapters).

```mermaid
flowchart TB
    subgraph IN["interfaces/cli — punto de entrada + composición"]
        CLI["main.ts (seed · process · evaluate)"]
        CONT["container.ts (arma el grafo de dependencias)"]
    end

    subgraph APP["application — casos de uso + contratos"]
        UC["use-cases/ProcessOffer"]
        PIPE["pipeline/ReconciliationEngine"]
        PORTS["ports.ts (interfaces)"]
    end

    subgraph DOM["domain — PURO, sin dependencias externas"]
        MODEL["model.ts (entidades)"]
        TEXT["text.ts (normalización)"]
        MONEY["money.ts (es-AR)"]
        RECON["reconciliation.ts (reglas de etiquetado)"]
    end

    subgraph INFRA["infrastructure — adapters concretos"]
        EXTR["extraction/ (XLSX · PDF)"]
        AI["ai/ (embeddings · adjudicador)"]
        PERS["persistence/ (SQLite)"]
        REND["rendering/ (Markdown · JSON)"]
    end

    CLI --> CONT --> UC --> PIPE
    UC --> PORTS
    PIPE --> PORTS
    PORTS -. implementan .-> INFRA
    APP --> DOM
    INFRA --> DOM
```

**Regla de oro:** las flechas de dependencia siempre apuntan **hacia adentro**
(hacia el dominio). El dominio nunca importa de infraestructura.

### ¿Por qué "ligero" y no Clean Architecture completa?

El challenge pide explícitamente *"una solución simple que funcione bien… antes
que una arquitectura grande sin valor claro"*. Por eso solo hay **puertos donde
el problema tiene una costura real** (variabilidad genuina):

| Puerto | Costura real que justifica el puerto | Adapters |
|---|---|---|
| `OfferExtractor` | la oferta llega en **PDF o XLSX** | `XlsxOfferExtractor`, `OpenAiPdfExtractor` |
| `EmbeddingProvider` | la IA debe ser intercambiable/mockeable | `LocalEmbeddingProvider` |
| `LlmAdjudicator` | ídem; permite correr **offline** | `OpenAiAdjudicator`, `MockAdjudicator` |
| `*Repository` | no acoplar dominio/tests a SQLite | repos SQLite |

Cada puerto responde a la pregunta *"¿por qué existe?"* con un caso concreto. No
hay abstracciones "por las dudas".

---

## 3. Estructura de carpetas mapeada a las capas

```
src/
  domain/              ← PURO (no importa nada de afuera)
    model.ts             entidades: PurchaseRequest, RequestItem, Offer, OfferItem, MatchDecision
    text.ts              normalización de descripciones + detectores de notas
    money.ts             parsing de precios es-AR ("5.044,00" → 5044)
    reconciliation.ts    reglas puras: cómo se etiqueta una relación

  application/         ← orquesta el dominio vía puertos
    ports.ts             las 4 interfaces (las costuras)
    pipeline/
      reconciliation-engine.ts   EL MOTOR (3 carriles + cobertura)
      similarity.ts              coseno / top-k
    use-cases/
      process-offer.ts   extraer → persistir → conciliar → persistir

  infrastructure/      ← implementaciones concretas (adapters)
    extraction/        XLSX (determinista) · PDF (OpenAI) · selector por formato
    ai/                embeddings locales · adjudicador OpenAI · adjudicador mock
    persistence/       schema SQL · 3 repos · apertura DB
    rendering/         Markdown · JSON
    evaluation/        harness contra reconciliation_guide.md (solo validación)
    csv.ts · seed.ts   carga inicial (no es feature de la app)

  interfaces/cli/      ← composición + comandos
    container.ts       composition root (único lugar que conoce todo)
    main.ts            CLI: seed · process · evaluate
```

---

## 4. Flujo de datos de punta a punta

Qué pasa cuando corrés `process --request REQ-... --offer oferta.pdf`:

```mermaid
sequenceDiagram
    actor U as Usuario (CLI)
    participant UC as ProcessOffer (use-case)
    participant EX as ExtractionService
    participant OR as OfferRepository
    participant EN as ReconciliationEngine
    participant RR as ReconciliationRepository

    U->>UC: execute(requestId, offerPath)
    UC->>UC: requests.getItems(requestId)   (de la DB ya seedeada)
    UC->>EX: extract(offerPath)
    Note over EX: PDF → OpenAI · XLSX → parser determinista
    EX-->>UC: Offer { header, items[] }
    UC->>OR: save(offer)  →  offerId
    UC->>EN: reconcile(requestItems, offer)
    Note over EN: 3 carriles + cobertura (sección 5)
    EN-->>UC: MatchDecision[]
    UC->>UC: summarize(...)
    UC->>RR: save(offerId, result)
    UC-->>U: ReconciliationResult (→ Markdown + JSON)
```

El caso de uso solo **orquesta**; no tiene lógica de negocio (esa vive en el
dominio y en el motor).

---

## 5. El motor de conciliación (la pieza central)

Aquí está la innovación: **ruteo por confianza**. No mandamos los 220 ítems al
LLM (caro y lento) ni hacemos fuzzy-match ingenuo (falla con el vocabulario
distinto). Cada línea ofertada se resuelve por el **carril más barato que
alcance**.

```mermaid
flowchart TD
    START["Línea ofertada"] --> A{"Carril A — determinista<br/>¿descripción normalizada idéntica?"}
    A -- sí --> MATCH["Propuesta de match"]
    A -- no --> EMB["Embeddings (1 sola pasada batch)<br/>+ estimación de cobertura"]

    EMB --> B{"Carril B — semántico<br/>top-1 alto y despegado del 2º?"}
    B -- sí --> MATCH
    B -- no --> C["Carril C — LLM (OpenAI)<br/>elige candidato o null (en lotes de 20)"]

    C -- "elige candidato" --> MATCH
    C -- "null + similitud alta" --> FB["Red de seguridad (fallback)<br/>match por embeddings"]
    C -- "null + similitud baja" --> NONE["sin resolver"]
    FB --> MATCH

    MATCH --> ASSIGN["Asignación 1:1 greedy por confianza"]
    NONE --> COVER
    ASSIGN --> COVER["Cobertura bidireccional"]
    COVER --> OUT["MatchDecision[]:<br/>match · partial · faltante · sobrante"]
```

### Por qué funciona a escala (criterio *Volumen*)

El LLM **solo ve la franja ambigua** (~10-20% de los ítems). El grueso lo
resuelven los embeddings (una sola llamada en batch) y las reglas. Resultado:
220 ítems en **minutos** y con pocas llamadas batched en vez de cientos.

### Separación clave: matching vs. etiquetado

- El **LLM decide el *matching*** (¿qué ítem pedido es este?) — el juicio difícil.
- Las **reglas puras deciden el *etiquetado*** (¿qué tipo de relación es?) — a
  partir de cantidad y notas del proveedor.

```
LLM:    línea "Conductor flexible 1.5 mm2 rojo"  →  item 1 "Cable unipolar 1.5mm2 rojo"
REGLAS: cantidad 1000 == 1000  →  "match"
        (si fuera 900 vs 1000  →  "partial_quantity")
        (si la nota dice "Equivalente tecnico"  →  "+semantic_match")
        (si la nota dice "marca a confirmar"    →  "needs_review")
```

Esto hace el resultado **más barato, más estable y auditable**: el LLM no inventa
estados, solo empareja.

### Ejemplo concreto del ruteo (caso simple)

```
Línea "Rotulador indeleble color negro"  (pedido: "Marcador permanente negro")
  Carril A: clave normalizada distinta        → no resuelve
  Carril B: top-1 = 0.88 (no llega a 0.92)     → va al LLM
  Carril C: LLM responde item 4, conf 0.95     → MATCH  ✅

Línea "Cartucho toner negro compatible"  (nadie pidió toner)
  Carril A: no                                  → no resuelve
  Carril B: top-1 = 0.41 (muy bajo)            → va al LLM
  Carril C: LLM responde null                   → sin resolver
  Cobertura: ningún pedido lo reclama           → "extra"  ✅
```

### Detección de cobertura (total vs. parcial)

Antes de adjudicar, el motor estima —**sin mirar la guía**— qué fracción de
ítems pedidos tiene *alguna* oferta similar:

- **Cobertura total** (≈ todos cubiertos) → modo **agresivo**: preferir match.
- **Cobertura parcial** (faltan ítems) → modo **conservador**: no presionar
  contra `null`, umbral de fallback más alto (no forzar matches que arrastren
  corrimientos).

> Limitación honesta: la señal es por embeddings, así que si los faltantes tienen
> *sustitutos parecidos* (falta "Escoba exterior" pero está "Escoba interior"),
> la cobertura se sobreestima. El mecanismo protege ofertas *claramente*
> parciales; el refinamiento natural es una señal **post-adjudicación**. Ver
> [SOLUCION.md](SOLUCION.md#limitaciones-honestas).

---

## 6. Modelo de datos (SQLite)

Las **solicitudes** (seed) y las **ofertas** (extraídas) viven separadas y **no
comparten claves**. El puente lo construye el sistema en
`reconciliation_decisions` — esa tabla *es* la trazabilidad.

```mermaid
erDiagram
    purchase_requests ||--o{ request_items : tiene
    offers ||--o{ offer_items : tiene
    offers ||--o{ reconciliations : genera
    purchase_requests ||--o{ reconciliations : contra
    reconciliations ||--o{ reconciliation_decisions : detalla

    purchase_requests {
        text request_id PK
        text title
    }
    request_items {
        text request_id FK
        int  item_id
        text description
        real quantity
        text unit
    }
    offers {
        int  id PK
        text supplier_name
        text quotation_code
        text date
        text conditions
        text source_file
        text format
    }
    offer_items {
        int  offer_id FK
        int  line_no
        text supplier_code
        text description
        real quantity
        text unit
        real unit_price
        text notes
    }
    reconciliation_decisions {
        int  reconciliation_id FK
        int  offer_line_no
        int  request_item_id
        text status
        text label
        text lane
        real confidence
        text rationale
        text candidates_json
    }
```

Cada fila de `reconciliation_decisions` guarda **el vínculo + el carril que lo
decidió + la confianza + los candidatos considerados + el motivo**. Con eso se
responde *"¿por qué este ítem se emparejó así?"* sin reprocesar.

---

## 7. Modelo de dominio (las entidades clave)

```
SOLICITUD                          OFERTA
PurchaseRequest                    Offer
 ├─ requestId                       ├─ header: OfferHeader
 └─ title                           │   ├─ supplierName
RequestItem                         │   ├─ quotationCode
 ├─ requestId                       │   ├─ date
 ├─ itemId                          │   └─ conditions
 ├─ description                     ├─ items: OfferItem[]
 ├─ quantity                        │   ├─ lineNo · supplierCode
 └─ unit                            │   ├─ description · quantity
                                    │   ├─ unit · unitPrice
                                    │   └─ notes
                                    ├─ sourceFile
                                    └─ format (pdf | xlsx)

RESULTADO
MatchDecision (una por cada relación encontrada)
 ├─ offerLineNo / requestItemId          (el vínculo; uno puede ser null)
 ├─ descriptionRelation / quantityRelation / needsReview   (ejes ortogonales)
 ├─ status / label                       ("partial_quantity+semantic_match", etc.)
 ├─ confidence · lane · candidates[]      (TRAZABILIDAD)
 └─ rationale                            (motivo)
```

La **taxonomía de relaciones** usa el mismo vocabulario que la guía a propósito
(permite medir contra ella): `match`, `semantic_match`, `partial_quantity`,
`needs_review`, `missing_from_offer`, `extra`, y combinaciones con `+`.

---

## 8. Decisiones de diseño y trade-offs

| Decisión | Por qué |
|---|---|
| **Hexagonal ligero** (3-4 puertos, no más) | el challenge premia simplicidad; abstraer solo lo que tiene 2 implementaciones reales |
| **LLM para matching, reglas para etiquetado** | más barato, estable y auditable que pedirle todo al modelo |
| **Embeddings locales** (transformers.js) | sin segunda API de pago, corre offline, provider-agnóstico |
| **XLSX determinista, PDF con IA** | usar IA donde aporta (formato sucio), parser donde el formato es limpio |
| **better-sqlite3 directo** (sin ORM) | transparente, cero setup; 4 tablas no justifican Prisma |
| **La guía nunca es input de runtime** | solo la lee el harness de evaluación |
| **Ruteo por confianza (3 carriles)** | escala a cientos de ítems sin cientos de llamadas al LLM |

---

## 9. Manejo de errores y robustez

- Mensajes accionables: si falta el seed (`No existe la solicitud …`), si falta
  la API key, si el formato no se soporta.
- Modo **offline** (`--provider mock`): el pipeline completo corre sin API real
  para ofertas XLSX (sirve para demo y tests).
- Parsing numérico **determinista** del lado nuestro (es-AR), no delegado al LLM.
- Transacciones SQLite para escrituras atómicas de oferta + decisiones.

> Pendiente para producción (documentado en *Mejoras futuras* del README):
> reintentos/backoff en las llamadas a OpenAI y asignación óptima (Hungarian).

---

## 10. Mapa rápido archivo → responsabilidad

| Quiero entender… | Mirá… |
|---|---|
| El motor de conciliación | `src/application/pipeline/reconciliation-engine.ts` |
| Cómo se etiquetan las relaciones | `src/domain/reconciliation.ts` |
| Extracción de PDF con IA | `src/infrastructure/extraction/openai-pdf-extractor.ts` |
| Extracción de XLSX | `src/infrastructure/extraction/xlsx-extractor.ts` |
| El adjudicador (matching con LLM) | `src/infrastructure/ai/openai-adjudicator.ts` |
| El esquema de la base | `src/infrastructure/persistence/schema.ts` |
| La salida Markdown | `src/infrastructure/rendering/markdown-renderer.ts` |
| Cómo se arma todo | `src/interfaces/cli/container.ts` |
