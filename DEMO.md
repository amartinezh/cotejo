# Demo — cómo probar que funciona

Guía para demostrar el proyecto de punta a punta y verificar cada requisito del
challenge. Hay dos formas: el **script guiado** (recomendado) o los **pasos
manuales**.

---

## Opción recomendada: script guiado con pausas

```bash
./scripts/demo.sh
```

Ejecuta todo el flujo y **pausa esperando una tecla entre cada paso**, para poder
explicar qué pasó. Detecta solo si hay `OPENAI_API_KEY` (para los pasos con IA) y
si tenés `sqlite3` (para inspeccionar la base).

```bash
NONINTERACTIVE=1 ./scripts/demo.sh   # sin pausas, corre todo de corrido
RESET_DB=1 ./scripts/demo.sh         # arranca con la base limpia (conteos solo de esta corrida)
```

> Requisitos previos: `npm install` y un `.env` con `OPENAI_API_KEY` (copialo de
> `.env.example`). Sin key, el script corre igual los pasos offline (XLSX) y
> avisa cuáles salta.

---

## Pasos manuales

Parado en la raíz del proyecto:

### 0. Requisitos
- Node ≥ 20.
- `npm install`.
- Opcional para los pasos con IA: `cp .env.example .env` y cargá `OPENAI_API_KEY`.

### 1. Calidad estática
```bash
npm run typecheck     # sin salida = OK
npm test              # 9/9 en verde
```

### 2. Inicializar la base (requisito: Datos)
```bash
npm run seed
# ✓ REQ-MOP-2026-001 (220 items) · ✓ REQ-OFI-2026-001 (6 items)
```

### 3. Flujo completo OFFLINE — XLSX (sin gastar API)
```bash
npm run process -- \
  --request REQ-OFI-2026-001 \
  --offer data/scenarios/case-simple/offers/oferta_oficenter_norte.xlsx \
  --provider mock
cat output/oferta_oficenter_norte.md
```
Esperado: `6 cubiertos · 0 faltantes · 1 sobrantes`.

### 4. Validación contra la guía — XLSX simple
```bash
npm run evaluate -- \
  --request REQ-OFI-2026-001 \
  --offer data/scenarios/case-simple/offers/oferta_oficenter_norte.xlsx \
  --guide data/scenarios/case-simple/reconciliation_guide.md \
  --provider mock
```
Esperado: `100%` y `Sin discrepancias`.

### 5. Extracción de PDF con IA — caso simple (OpenAI)
```bash
npm run evaluate -- \
  --request REQ-OFI-2026-001 \
  --offer data/scenarios/case-simple/offers/oferta_comercial_oficinas.pdf \
  --guide data/scenarios/case-simple/reconciliation_guide.md \
  --provider openai
```
Esperado (~15-30 s): `100%`, detecta 1 faltante y 1 sobrante.

### 6. Volumen con IA — caso complejo (220 / 177 ítems)
```bash
# XLSX 220 ítems (~2-3 min) — esperado ~96-98%
npm run evaluate -- \
  --request REQ-MOP-2026-001 \
  --offer data/scenarios/case-complex/offers/oferta_suministros_industriales.xlsx \
  --guide data/scenarios/case-complex/reconciliation_guide.md \
  --provider openai

# PDF 177 ítems con 48 faltantes reales (~3-5 min)
npm run evaluate -- \
  --request REQ-MOP-2026-001 \
  --offer data/scenarios/case-complex/offers/oferta_mantenimiento_integral.pdf \
  --guide data/scenarios/case-complex/reconciliation_guide.md \
  --provider openai
```
Esperado: XLSX `~96-98%`, `5/5` sobrantes. PDF `~90-97%` (varía run-to-run por la
extracción del LLM), `48/48` faltantes, `5/5` sobrantes.

### 7. Persistencia (requisito: Persistencia)
```bash
sqlite3 -header -column data/esolbay.db \
  "SELECT (SELECT COUNT(*) FROM offers) AS ofertas, \
          (SELECT COUNT(*) FROM reconciliation_decisions) AS decisiones;"
```

### 8. Trazabilidad (requisito: Trazabilidad)
```bash
sqlite3 -header -column data/esolbay.db \
  "SELECT request_item_id AS pedido, label, lane AS carril, \
          round(confidence,2) AS conf, rationale AS motivo \
   FROM reconciliation_decisions \
   WHERE reconciliation_id = (SELECT MAX(id) FROM reconciliations) \
     AND request_item_id IS NOT NULL AND offer_line_no IS NOT NULL \
   ORDER BY pedido LIMIT 10;"
```
> El filtro `request_item_id IS NOT NULL AND offer_line_no IS NOT NULL` muestra
> solo las decisiones **conciliadas** (sin el filtro, los `extra`/`missing` —que
> tienen un lado en NULL— aparecen primero y tapan la vista). Cada fila trae el
> **carril** que la decidió, la **confianza** y el **motivo**.

---

## Checklist de cumplimiento

| Requisito | Paso | Resultado |
|---|---|---|
| DB con solicitudes e ítems | 2 | 220 + 6 |
| Soporta PDF y XLSX | 3/4 (XLSX), 5/6 (PDF) | ambos |
| Extracción estructurada con IA | 5 | PDF→JSON |
| Conciliación sin IDs compartidos | 4, 6 | 98-100% |
| Exactos/parciales/faltantes/sobrantes | 6 (PDF) | 48/48, 5/5 |
| Persistencia | 7 | ✓ |
| Salida Markdown + resumen | 3 | `output/*.md` |
| Trazabilidad | 8 | carril+conf+motivo |
| Volumen | 6 | minutos, no cientos de llamadas |
| Calidad técnica | 1 | 9/9 |

---

## Costo / tiempo
- Pasos 1-4, 7-8: **gratis** (offline, sin API).
- Pasos 5-6: usan OpenAI (`gpt-4o-mini`, centavos). El PDF complejo es el más
  lento (~3-5 min) por extraer 177 líneas + adjudicar por lotes.

## Troubleshooting
- `No existe la solicitud …` → corré el paso 2 (`npm run seed`).
- `La extraccion de PDF requiere OpenAI` → falta `OPENAI_API_KEY`, o usá XLSX con
  `--provider mock`.
- Estado limpio: `rm -f data/esolbay.db* && npm run seed`.
