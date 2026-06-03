import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEsArNumber, formatArs } from "../src/domain/money";
import {
  normalizeDescription,
  strictKey,
  isTechnicalEquivalent,
  requiresReview,
} from "../src/domain/text";
import { compareQuantity, deriveLabel } from "../src/domain/reconciliation";
import { parseCsvObjects } from "../src/infrastructure/csv";
import { topK } from "../src/application/pipeline/similarity";

test("parseEsArNumber maneja formato es-AR y numeros crudos", () => {
  assert.equal(parseEsArNumber("5.044,00"), 5044);
  assert.equal(parseEsArNumber("129.010,00"), 129010);
  assert.equal(parseEsArNumber("187,20"), 187.2);
  assert.equal(parseEsArNumber("47,53"), 47.53);
  assert.equal(parseEsArNumber(5200), 5200);
  assert.equal(parseEsArNumber("1.234,56"), 1234.56); // miles + decimal
  // Contrato del dominio: con coma presente, el punto es separador de miles;
  // si solo hay punto, se interpreta como decimal (los precios SIEMPRE traen
  // coma, asi que un punto solo proviene de valores tipo "2.5").
  assert.equal(parseEsArNumber("2.5"), 2.5);
  assert.equal(parseEsArNumber(""), null);
  assert.equal(parseEsArNumber(null), null);
});

test("formatArs usa formato es-AR", () => {
  assert.equal(formatArs(5044), "5.044,00");
  assert.equal(formatArs(null), "—");
});

test("normalizeDescription quita acentos, ruido y minuscula", () => {
  assert.equal(
    normalizeDescription("Equivalente tecnico Conductor flexible 4 mm2 verde amarillo"),
    "conductor flexible 4 mm2 verde amarillo"
  );
  assert.equal(
    normalizeDescription("Acople para corrugado 3/4 linea alternativa"),
    "acople para corrugado 3/4"
  );
});

test("strictKey colapsa a alfanumerico comparable", () => {
  assert.equal(strictKey("T PVC 1/2"), strictKey("t pvc 1/2"));
  assert.notEqual(strictKey("Curva PVC 1/2"), strictKey("Curva PVC 3/4"));
});

test("detectores de marcadores del proveedor", () => {
  assert.equal(isTechnicalEquivalent("Equivalente tecnico Terminal anillo", null), true);
  assert.equal(isTechnicalEquivalent("Terminal anillo aislado rojo", null), false);
  assert.equal(requiresReview("marca a confirmar"), true);
  assert.equal(requiresReview("stock parcial"), false);
});

test("compareQuantity distingue equal/short/over", () => {
  assert.equal(compareQuantity(100, 100), "equal");
  assert.equal(compareQuantity(100, 90), "short");
  assert.equal(compareQuantity(200, 220), "over"); // bulto minimo: ¡sube!
  assert.equal(compareQuantity(100, null), "na");
});

test("deriveLabel reproduce el vocabulario de la guia (incl. combinaciones)", () => {
  assert.deepEqual(
    deriveLabel({ matched: true, isExtra: false, descriptionRelation: "exact", quantityRelation: "equal", needsReview: false }),
    { status: "match", label: "match" }
  );
  assert.deepEqual(
    deriveLabel({ matched: true, isExtra: false, descriptionRelation: "semantic", quantityRelation: "equal", needsReview: false }),
    { status: "semantic_match", label: "semantic_match" }
  );
  assert.deepEqual(
    deriveLabel({ matched: true, isExtra: false, descriptionRelation: "exact", quantityRelation: "short", needsReview: false }),
    { status: "partial_quantity", label: "partial_quantity" }
  );
  // caso compuesto real de la guia (item 143 / 209)
  assert.deepEqual(
    deriveLabel({ matched: true, isExtra: false, descriptionRelation: "semantic", quantityRelation: "over", needsReview: false }),
    { status: "partial_quantity", label: "partial_quantity+semantic_match" }
  );
  assert.deepEqual(
    deriveLabel({ matched: false, isExtra: false, descriptionRelation: "none", quantityRelation: "na", needsReview: false }),
    { status: "missing_from_offer", label: "missing_from_offer" }
  );
  assert.deepEqual(
    deriveLabel({ matched: true, isExtra: true, descriptionRelation: "none", quantityRelation: "na", needsReview: false }),
    { status: "extra", label: "extra" }
  );
});

test("parseCsvObjects respeta encabezados y filas", () => {
  const rows = parseCsvObjects("a,b\n1,2\n3,4\n");
  assert.deepEqual(rows, [
    { a: "1", b: "2" },
    { a: "3", b: "4" },
  ]);
});

test("topK ordena por similitud (vectores normalizados => producto punto)", () => {
  const refs = [
    [1, 0],
    [0, 1],
    [0.7071, 0.7071],
  ];
  const ranked = topK([1, 0], refs, 2);
  assert.equal(ranked[0]!.index, 0);
  assert.equal(ranked[1]!.index, 2);
});
