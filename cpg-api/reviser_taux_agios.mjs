/**
 * ═══════════════════════════════════════════════════════════════════
 *  RÉVISER LE TAUX DES AGIOS SUR SOLDE DÉBITEUR
 * ═══════════════════════════════════════════════════════════════════
 *
 * Décision du directeur, 07/12/2026 : « mets le taux des agios à 0,1 %
 * par jour ». Depuis l'ouverture le barème AGIOS_DECOUVERT portait un
 * taux à 0,000000 — le calcul rendait donc zéro quel que soit le
 * découvert, et aucun agio n'a jamais été prélevé.
 *
 * Même chemin que l'écran de révision des barèmes
 * (`requestFeeScaleChange`) : la nouvelle version clôt la précédente,
 * l'historique est conservé, et le plafond réglementaire est vérifié.
 * Écrite AU NOM DU DIRECTEUR, puisque c'est sa décision.
 *
 * On ne change QUE le taux. La franchise (pas d'agio sous 5 000 F de
 * découvert) et le plafond par compte (500 000 F) sont repris tels
 * quels de la version en vigueur.
 *
 *   railway run --service Postgres -- node cpg-api/reviser_taux_agios.mjs
 *   railway run --service Postgres -- node cpg-api/reviser_taux_agios.mjs --executer
 */
process.env.DATABASE_URL = process.env.DATABASE_PUBLIC_URL;
process.env.DATABASE_SSL = 'relaxed';

const NOUVEAU_TAUX = 0.001; // 0,1 % par jour

const executer = process.argv.includes('--executer');
if (!process.env.DATABASE_PUBLIC_URL) {
  console.error('DATABASE_PUBLIC_URL absente. Lancez avec : railway run --service Postgres -- node …');
  process.exit(1);
}

const { query } = await import('./src/db/index.js');
const { requestFeeScaleChange } = await import('./src/services/feeService.js');
const { getCeiling } = await import('./src/services/productService.js');
const f = (n) => Math.round(Number(n)).toLocaleString('fr-FR');

const { rows: v } = await query(
  `SELECT f.id AS fee_id, f.code, f.name, f.basis, f.status,
          cur.version, cur.amount, cur.rate, cur.min_amount, cur.max_amount, cur.exempt_below
   FROM fee_definitions f
   JOIN fee_versions cur ON cur.fee_id = f.id AND cur.effective_to IS NULL
   WHERE f.code = 'AGIOS_DECOUVERT'`
);
if (!v[0]) { console.error('Barème AGIOS_DECOUVERT introuvable.'); process.exit(1); }
const b = v[0];

const plafond = await getCeiling('agios_daily');
console.log(`Bareme : ${b.code} — ${b.name} (statut ${b.status})`);
console.log(`  version en vigueur : v${b.version}`);
console.log(`  taux actuel        : ${b.rate}  (${(Number(b.rate)*100).toFixed(4)} % / jour)`);
console.log(`  taux demande       : ${NOUVEAU_TAUX}  (${(NOUVEAU_TAUX*100).toFixed(4)} % / jour)`);
console.log(`  plafond reglement. : ${plafond}  (${(Number(plafond)*100).toFixed(4)} % / jour)`);
console.log(`  franchise (inchangee) : pas d'agio sous ${f(b.exempt_below)} F de decouvert`);
console.log(`  plafond par compte (inchange) : ${b.max_amount === null ? 'aucun' : f(b.max_amount) + ' F'}`);

if (NOUVEAU_TAUX > Number(plafond)) {
  console.error('\nLe taux demande depasse le plafond reglementaire. Abandon.');
  process.exit(1);
}

// Ce qui serait prelevé aujourd'hui, à titre indicatif : un jour de
// découvert sur les comptes actuellement débiteurs, franchise appliquée.
const { rows: dette } = await query(
  `SELECT count(*)::int AS n, COALESCE(sum(-b.balance),0)::bigint AS total
   FROM account_balances b WHERE b.balance < -($1::bigint)`, [b.exempt_below]
);
console.log(`\nIndicatif — comptes actuellement sous franchise : ${dette[0].n}`);
console.log(`  agios d'UNE journee a ce taux : ~${f(Number(dette[0].total) * NOUVEAU_TAUX)} F`
  + `  (hors plafond par compte)`);

if (!executer) {
  console.log('\nSimulation. Aucune version ecrite. Relancez avec --executer pour appliquer.');
  process.exit(0);
}

const { rows: dir } = await query(
  `SELECT id, role FROM users WHERE role = 'directeur' ORDER BY created_at LIMIT 1`
);
if (!dir[0]) { console.error('Aucun directeur trouve pour porter la decision.'); process.exit(1); }

const r = await requestFeeScaleChange({
  feeId: b.fee_id,
  scale: {
    amount: Number(b.amount),
    rate: NOUVEAU_TAUX,
    minAmount: Number(b.min_amount),
    maxAmount: b.max_amount === null ? null : Number(b.max_amount),
    exemptBelow: Number(b.exempt_below),
  },
  actor: dir[0],
  reason: 'Activation du taux d’agios a 0,1 %/jour — decision direction 07/12/2026',
});

console.log(`\nResultat : ${r.statut}`);
if (r.version) {
  console.log(`  nouvelle version v${r.version.version} — taux ${r.version.rate} (${(Number(r.version.rate)*100).toFixed(4)} %/jour)`);
}
if (r.demande) console.log(`  demande ${r.demande.id} en attente : ${r.message}`);
process.exit(0);
