#!/usr/bin/env bash
#
# Demo guiada del proyecto: ejecuta cada paso del flujo y hace una PAUSA
# (presioná una tecla) entre pasos, para poder explicar qué pasó.
#
# Uso:
#   ./scripts/demo.sh                    # interactivo (pausa en cada paso)
#   NONINTERACTIVE=1 ./scripts/demo.sh   # sin pausas (corre todo de corrido)
#   RESET_DB=1 ./scripts/demo.sh         # arranca con la base limpia
#
# Los pasos con IA (PDF + caso complejo) usan OpenAI si hay OPENAI_API_KEY en
# .env; si no, se saltan y se avisa. Los pasos offline usan --provider mock.

set -uo pipefail
cd "$(dirname "$0")/.."   # raiz del proyecto

# Estado limpio opcional (RESET_DB=1): borra la base antes de empezar, para que
# los conteos de persistencia reflejen solo esta corrida.
[ "${RESET_DB:-0}" = "1" ] && rm -f data/esolbay.db data/esolbay.db-shm data/esolbay.db-wal

# --- estilo -----------------------------------------------------------------
BOLD=$'\033[1m'; DIM=$'\033[2m'; GREEN=$'\033[32m'; CYAN=$'\033[36m'; YEL=$'\033[33m'; RST=$'\033[0m'
STEP=0

pause() {
  [ "${NONINTERACTIVE:-0}" = "1" ] && return 0
  printf "\n${DIM}— Presioná una tecla para continuar (q para salir) —${RST}"
  read -rsn1 key
  printf "\n"
  [ "${key:-}" = "q" ] && { echo "Demo interrumpida."; exit 0; }
}

step() {
  STEP=$((STEP+1))
  printf "\n${BOLD}${CYAN}━━━ Paso %s · %s${RST}\n" "$STEP" "$1"
}

run() {
  printf "${DIM}\$ %s${RST}\n" "$*"
  "$@"
}

# --- deteccion de IA --------------------------------------------------------
HAVE_AI=0
if [ -n "${OPENAI_API_KEY:-}" ] || { [ -f .env ] && grep -q '^OPENAI_API_KEY=' .env; }; then
  HAVE_AI=1
fi
HAVE_SQLITE=0; command -v sqlite3 >/dev/null 2>&1 && HAVE_SQLITE=1

printf "${BOLD}Demo — Conciliacion semantica de ofertas${RST}\n"
printf "IA (OpenAI): %s   ·   sqlite3: %s\n" \
  "$([ $HAVE_AI = 1 ] && echo "${GREEN}disponible${RST}" || echo "${YEL}no (se saltan los pasos PDF/complejo)${RST}")" \
  "$([ $HAVE_SQLITE = 1 ] && echo "${GREEN}sí${RST}" || echo "${YEL}no (se usa el JSON)${RST}")"
pause

# 1 — Calidad estatica
step "Typecheck + tests (calidad tecnica)"
run npm run typecheck && echo "${GREEN}✓ TypeScript sin errores${RST}"
run npm test 2>&1 | grep -E "^(ℹ|#) (tests|pass|fail)" || true
pause

# 2 — Seed
step "Inicializar la base de datos (requisito: Datos)"
run npm run seed
pause

# 3 — XLSX offline
step "Flujo completo OFFLINE — XLSX simple (sin gastar API)"
run npm run process -- --request REQ-OFI-2026-001 \
  --offer data/scenarios/case-simple/offers/oferta_oficenter_norte.xlsx \
  --provider mock
echo "${DIM}--- reporte Markdown: cabecera + tabla de items ---${RST}"
head -24 output/oferta_oficenter_norte.md
pause

# 4 — Validacion vs guia (offline)
step "Validacion contra la guia — XLSX simple (offline, esperado 100%)"
run npm run evaluate -- --request REQ-OFI-2026-001 \
  --offer data/scenarios/case-simple/offers/oferta_oficenter_norte.xlsx \
  --guide data/scenarios/case-simple/reconciliation_guide.md \
  --provider mock
pause

# 5 — PDF con IA
step "Extraccion de PDF con IA — caso simple (OpenAI)"
if [ $HAVE_AI = 1 ]; then
  run npm run evaluate -- --request REQ-OFI-2026-001 \
    --offer data/scenarios/case-simple/offers/oferta_comercial_oficinas.pdf \
    --guide data/scenarios/case-simple/reconciliation_guide.md \
    --provider openai
else
  echo "${YEL}Saltado: requiere OPENAI_API_KEY en .env${RST}"
fi
pause

# 6 — Volumen con IA
step "VOLUMEN — caso complejo XLSX 220 items (OpenAI, ~2-3 min)"
if [ $HAVE_AI = 1 ]; then
  run npm run evaluate -- --request REQ-MOP-2026-001 \
    --offer data/scenarios/case-complex/offers/oferta_suministros_industriales.xlsx \
    --guide data/scenarios/case-complex/reconciliation_guide.md \
    --provider openai
else
  echo "${YEL}Saltado: requiere OPENAI_API_KEY. Alternativa offline:${RST}"
  run npm run evaluate -- --request REQ-MOP-2026-001 \
    --offer data/scenarios/case-complex/offers/oferta_suministros_industriales.xlsx \
    --guide data/scenarios/case-complex/reconciliation_guide.md \
    --provider mock
fi
pause

# 7 — Persistencia
step "Persistencia — oferta + conciliacion en SQLite"
if [ $HAVE_SQLITE = 1 ]; then
  run sqlite3 -header -column data/esolbay.db \
    "SELECT (SELECT COUNT(*) FROM offers) AS ofertas, (SELECT COUNT(*) FROM reconciliation_decisions) AS decisiones;"
else
  echo "${DIM}(sqlite3 no instalado; la misma info esta en output/*.json)${RST}"
fi
pause

# 8 — Trazabilidad
step "Trazabilidad — carril, confianza y motivo por decision conciliada"
if [ $HAVE_SQLITE = 1 ]; then
  run sqlite3 -header -column data/esolbay.db \
    "SELECT request_item_id AS pedido, label, lane AS carril, round(confidence,2) AS conf, rationale AS motivo
     FROM reconciliation_decisions
     WHERE reconciliation_id = (SELECT MAX(id) FROM reconciliations)
       AND request_item_id IS NOT NULL AND offer_line_no IS NOT NULL
     ORDER BY pedido LIMIT 10;"
else
  echo "${DIM}(sqlite3 no instalado; ver decisions[] en output/*.json)${RST}"
fi

printf "\n${GREEN}${BOLD}✓ Demo completada.${RST}\n"
