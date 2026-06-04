# La solución, explicada paso a paso

> Documento para entender **qué hace la solución, cómo, y cómo cumple cada punto
> del challenge** — con ejemplos reales de los datos. Si solo vas a leer un
> archivo, que sea este. La parte técnica de cajas y flechas está en
> [ARQUITECTURA.md](ARQUITECTURA.md).

---

## 1. Qué resuelve, en palabras simples

Una empresa arma una **lista de compras anual** (la *solicitud*). Le pide
cotización a un proveedor. El proveedor manda una **oferta** (un PDF o un Excel)
donde:

- usa **otras palabras** para los mismos productos,
- **no incluye los números de ítem** de la solicitud,
- a veces **no cotiza todo** (faltan cosas),
- a veces **agrega cosas** que nadie pidió,
- a veces ofrece **otra cantidad** (más o menos).

El comprador tendría que cruzar las dos listas **a mano**. Esta app lo hace
automáticamente y entrega un informe claro: *qué ofertó para qué, qué falta, qué
sobra, y por qué*.

**Ejemplo de la vida real (datos del escenario):**

| La empresa pidió | El proveedor ofertó | La app dice |
|---|---|---|
| Cable unipolar 1.5mm2 rojo (1000) | Conductor flexible 1.5 mm2 rojo (1000) | ✅ **match** |
| Canaleta PVC 20x10 blanca (300) | Ducto polipropileno pasacable 20x10 blanca (300) | ✅ **match** |
| Precinto plastico 200mm (200) | Brida plastica 200 mm (**220**) | ⚠️ **partial_quantity** (ofrece de más, bulto mínimo) |
| Terminal ojal aislado rojo (1000) | *Equivalente tecnico* Terminal anillo aislado rojo (1000) | ✅ **semantic_match** |
| Escoba exterior dura (120) | *(no está en la oferta)* | ❌ **missing_from_offer** |
| *(nadie lo pidió)* | Cartucho toner negro compatible (12) | ➕ **extra** |

---

## 2. Cómo se usa (3 comandos)

```bash
npm install
cp .env.example .env          # cargá tu OPENAI_API_KEY
npm run seed                  # carga las solicitudes en la base
npm run process -- --request REQ-OFI-2026-001 \
  --offer data/scenarios/case-simple/offers/oferta_comercial_oficinas.pdf
```

La salida queda en `output/<oferta>.md` (informe legible) y `output/<oferta>.json`
(con toda la traza), y se persiste en SQLite.

> Para una demo guiada con pausa en cada paso: `./scripts/demo.sh`. El paso a
> paso completo está en [../DEMO.md](../DEMO.md).

---

## 3. Recorrido completo de un ejemplo

Tomemos el caso simple (6 ítems pedidos, oferta en PDF). Lo que pasa por dentro:

### Paso A — Cargar la solicitud (seed)

Los CSV provistos se cargan a la base **una sola vez**:

```
REQ-OFI-2026-001 "Compra puntual de insumos administrativos"
  1  Resma papel A4 75g                 100  unidad
  2  Boligrafo azul                     500  unidad
  3  Carpeta plastica A4                200  unidad
  4  Marcador permanente negro           50  unidad
  5  Cinta adhesiva transparente 48mm   100  rollo
  6  Cuaderno tapa dura A4               40  unidad
```

### Paso B — Extraer la oferta (IA para PDF)

Se le pasa el **PDF nativo a OpenAI** (gpt-4o-mini) y devuelve datos
estructurados. La app **normaliza los números** (es-AR) de su lado:

```
Proveedor: Comercial Oficinas del Sur   ·   Cotización: COT-COS-2026-119
  línea 1  COS-00110  Paquete de papel blanco tamanio A4 75 gramos   90  unidad  $5.044,00  "stock parcial"
  línea 2  COS-00117  Lapicera azul trazo medio economica           450  unidad   $187,20  "cantidad menor"
  línea 3  COS-00131  Rotulador indeleble color negro                50  unidad   $988,00
  línea 4  COS-00138  Rollo cinta transparente de embalaje 48 mm    100  rollo  $1.261,00
  línea 5  COS-00145  Cuaderno A4 con tapa rigida                    40  unidad  $4.368,00
  línea 6  COS-77015  Cartucho toner negro compatible                12  unidad $34.800,00  "no pedido"
```

> El XLSX, en cambio, trae columnas (`line_no, supplier_code, …`) y se extrae con
> un **parser determinista** (sin IA): más barato y confiable.

### Paso C — Conciliar (el corazón)

Para cada línea ofertada, el motor decide a qué ítem pedido corresponde (o a
ninguno) por el **carril más barato que alcance** (ver
[ARQUITECTURA.md §5](ARQUITECTURA.md#5-el-motor-de-conciliación-la-pieza-central)):

```
línea 1 "Paquete de papel blanco A4 75 gramos"  → item 1 "Resma papel A4 75g"   (cant 90<100 → partial_quantity)
línea 2 "Lapicera azul trazo medio"             → item 2 "Boligrafo azul"        (cant 450<500 → partial_quantity)
línea 3 "Rotulador indeleble color negro"       → item 4 "Marcador permanente negro"  (match)
línea 4 "Rollo cinta transparente 48 mm"        → item 5 "Cinta adhesiva 48mm"   (match)
línea 5 "Cuaderno A4 con tapa rigida"           → item 6 "Cuaderno tapa dura A4" (match)
línea 6 "Cartucho toner negro compatible"       → (ninguno)                       → extra
item 3  "Carpeta plastica A4"                    → (sin oferta)                    → missing_from_offer
```

### Paso D — Presentar (Markdown + JSON + traza)

Se genera un informe que permite **revisar la oferta sin abrir el archivo
original**: cabecera, tabla de ítems ofertados, resumen, y la **tabla conciliada**
con el motivo de cada decisión.

---

## 4. Las categorías de relación, con ejemplos

No inventamos estados arbitrarios: reusamos un vocabulario claro (el mismo de la
guía, para poder medirnos contra ella).

| Relación | Qué significa | Ejemplo real |
|---|---|---|
| **match** | mismo producto, otras palabras | "Cable unipolar" ↔ "Conductor flexible" |
| **semantic_match** | el proveedor lo declara *equivalente técnico* | "*Equivalente tecnico* Terminal anillo aislado rojo" |
| **partial_quantity** | mismo producto, **otra cantidad** (menos **o más**) | piden 200, ofrecen 220 (bulto mínimo) |
| **needs_review** | empareja pero hay una nota que exige confirmar | nota "marca a confirmar" |
| **missing_from_offer** | el pedido **no** está en la oferta | "Escoba exterior dura" no cotizada |
| **extra** | la oferta trae algo **no pedido** | "Cartucho toner" |
| **combinaciones** | se acumulan con `+` | "partial_quantity+semantic_match" |

**Cómo se decide la etiqueta** (reglas puras, no el LLM):

```
¿el LLM emparejó la línea con un ítem pedido?
   no  → missing/extra (según qué lado quedó suelto)
   sí  → empezar con []
         cantidad distinta?        → agregar "partial_quantity"
         nota "marca a confirmar"? → agregar "needs_review"
         "Equivalente tecnico"?    → agregar "semantic_match"
         lista vacía?              → "match"
         si no, unir con "+"       → p.ej. "partial_quantity+semantic_match"
```

---

## 5. La estrategia de IA (quién hace qué)

```
┌───────────────────────────────────────────────────────────────┐
│  DETERMINISTA (sin IA, gratis)                                 │
│   • Extracción de XLSX (tiene columnas claras)                │
│   • Normalización de precios es-AR ("5.044,00" → 5044)        │
│   • Etiquetado de la relación (cantidad + notas)              │
│   • Detección de faltantes y sobrantes                       │
├───────────────────────────────────────────────────────────────┤
│  EMBEDDINGS LOCALES (transformers.js, gratis, offline)        │
│   • Generar candidatos (qué ítems pedidos se parecen)        │
│   • Auto-aceptar los emparejamientos clarísimos              │
│   • Estimar cobertura total vs. parcial                      │
├───────────────────────────────────────────────────────────────┤
│  OpenAI gpt-4o-mini (pago, solo donde aporta)                │
│   • Extraer el PDF (formato sucio, sin columnas)             │
│   • Adjudicar el matching AMBIGUO (la franja difícil)        │
└───────────────────────────────────────────────────────────────┘
```

La consecuencia práctica: en 220 ítems, **el LLM solo toca ~10-20%** (lo
ambiguo). El resto sale gratis. Eso es lo que hace que escale.

---

## 6. Cobertura del challenge (punto por punto)

### 6.1 Requisitos mínimos (sección 3 del challenge)

| Requisito | Cómo se cumple | Dónde verlo |
|---|---|---|
| **Datos**: DB con solicitudes e ítems | `npm run seed` carga los CSV a SQLite (idempotente) | `infrastructure/seed.ts`, `persistence/schema.ts` |
| **Oferta**: modelar cabecera, ítems, campos | `OfferHeader` + `OfferItem` con todos los campos | `domain/model.ts` |
| **IA**: extraer info estructurada de PDF/XLSX | PDF → OpenAI; XLSX → parser | `extraction/` |
| **Persistencia**: guardar oferta + conciliación | 4 tablas; transacciones | `persistence/*-repository.ts` |
| **Conciliación**: relacionar sin IDs compartidos | motor de 3 carriles | `pipeline/reconciliation-engine.ts` |
| **Salida**: oferta procesada + tabla + resumen MD | renderer Markdown | `rendering/markdown-renderer.ts` |

### 6.2 Información a modelar (sección 4)

| Esperado | ¿Se modela? | Campo |
|---|---|---|
| Proveedor | ✅ | `header.supplierName` |
| Ítems ofrecidos | ✅ | `items[]` |
| Descripción | ✅ | `item.description` |
| Cantidad | ✅ | `item.quantity` |
| Precio | ✅ | `item.unitPrice` (es-AR normalizado) |
| Observaciones | ✅ | `item.notes` |

### 6.3 Conciliación esperada (sección 5)

| Esperado | Cómo |
|---|---|
| Asociar ítem ofertado ↔ solicitado | el motor produce el vínculo `offerLineNo ↔ requestItemId` |
| Detectar claras/parciales/faltantes/sobrantes | `match` / `partial_quantity` / `missing_from_offer` / `extra` |
| Mostrar diferencias relevantes | columnas Cant. pedida vs. ofertada + ambas descripciones |
| Explicar el motivo | campo `rationale` + `lane` + `confidence` por decisión |

### 6.4 Salida esperada (sección 6)

| Debe incluir | Dónde |
|---|---|
| Oferta procesada | sección "Oferta procesada" del Markdown |
| Tabla conciliada | sección "Items conciliados" (relación + diferencias + motivo) |
| Resumen Markdown | sección "Resumen" (conteos por estado) |
| **Trazabilidad** | carril + confianza + candidatos + motivo, persistidos y mostrados |

### 6.5 Entregables (sección 7)

| Entregable | Dónde |
|---|---|
| Código fuente | `src/` |
| Instrucciones para correr | [README.md](../README.md), [DEMO.md](../DEMO.md), `scripts/demo.sh` |
| Seed desde CSV | `npm run seed` |
| Documentación | [README.md](../README.md) + esta carpeta `docs/` |

### 6.6 Criterios de evaluación (sección 8)

| Criterio | Cómo lo cubrimos |
|---|---|
| **Modelado** | dominio puro, value objects es-AR, taxonomía ortogonal de relaciones |
| **Workflow con IA** | pipeline de 3 carriles; determinista donde conviene, IA donde aporta |
| **Conciliación** | resuelve exactas, parciales, ausentes y dudosas sin IDs compartidos |
| **Volumen** | 220 ítems en minutos; el LLM solo ve la franja ambigua |
| **Trazabilidad** | cada decisión guarda qué se extrajo, qué se decidió y por qué |
| **Calidad técnica** | hexagonal ligero, TypeScript estricto, 9 tests, pragmatismo |

---

## 7. Trazabilidad: un ejemplo de la base

Cada decisión es auditable. Consultando SQLite:

```sql
SELECT request_item_id AS pedido, label, lane AS carril,
       round(confidence,2) AS conf, rationale AS motivo
FROM reconciliation_decisions
WHERE reconciliation_id = (SELECT MAX(id) FROM reconciliations)
  AND request_item_id IS NOT NULL AND offer_line_no IS NOT NULL
ORDER BY pedido LIMIT 5;
```

```
pedido  label   carril   conf  motivo
------  ------  -------  ----  ----------------------------------------------------
1       match   llm      0.90  El ofertado y el solicitado son el mismo producto…
2       match   llm      0.91  …
3       match   semantic 0.94  Similitud alta (0.94) y despegada del 2do (Δ0.07)
```

Se lee directo: el ítem 3 se resolvió por **embeddings** (carril `semantic`) con
94% de confianza; el ítem 1 lo decidió el **LLM**. Sin reprocesar nada.

---

## 8. Resultados de evaluación

Medido con un **harness** que compara la salida contra `reconciliation_guide.md`
(que se usa **solo para validar**, nunca como input de la app):

| Escenario | Provider | Matching | Etiqueta | Faltantes | Sobrantes |
|---|---|---:|---:|---:|---:|
| simple (XLSX) | mock/offline | 100% | 100% | — | 1/1 |
| simple (PDF) | openai | 100% | 100% | 1/1 | 1/1 |
| complejo (XLSX, 220) | openai | ~96-98% | ~97-99% | — | 5/5 |
| complejo (PDF, 177) | openai | ~90-97% | ~90-97% | 48/48 | 5/5 |

> El XLSX es determinista en extracción; el PDF lo extrae el LLM y por eso tiene
> **varianza run-to-run** en el matching. La detección de **faltantes y sobrantes
> es estable** (48/48 y 5/5).

---

## 9. Limitaciones honestas

Mostrarlas es parte de la solución (el challenge valora discutir decisiones
reales):

1. **Varianza del PDF.** Como la extracción del PDF la hace el LLM, una corrida
   puede desalinear una fila y bajar el matching unos puntos. Mitigación futura:
   parser de tablas determinista como primer intento + LLM de respaldo.
2. **Detección de cobertura por embeddings.** No distingue "faltante con
   sustituto similar" de "cubierto" (es trabajo del LLM, no de los embeddings).
   Protege ofertas *claramente* parciales; el refinamiento es una señal
   **post-adjudicación**.
3. **Asignación greedy.** Suficiente para estos datos; un caso patológico de
   muchos ítems casi idénticos se beneficiaría de asignación óptima (Hungarian).
4. **Sin reintentos/backoff** en las llamadas a OpenAI (se agregaría para
   producción).

Todas están listadas en *Mejoras futuras* del [README](../README.md).

---

## 10. Glosario rápido

| Término | Significado |
|---|---|
| **Solicitud / pedido** | lo que la empresa quiere comprar (en la DB desde el seed) |
| **Oferta** | lo que el proveedor cotizó (PDF/XLSX que se procesa) |
| **Conciliación** | cruzar ambas listas e indicar qué corresponde a qué |
| **Carril** | etapa del pipeline que resolvió una línea (determinista / semántico / llm / fallback / cobertura) |
| **Embeddings** | vectores que miden "parecido de significado" entre textos |
| **Adjudicador** | el componente que usa el LLM para decidir el matching ambiguo |
| **Harness** | script que mide la calidad comparando contra la guía |
