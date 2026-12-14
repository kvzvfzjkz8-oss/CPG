/**
 * ═══════════════════════════════════════════════════════════════════
 *  ASSOCIER UN RETRAIT PONCTUEL À L'ÉCHÉANCE QU'IL A RÉGLÉE
 *  — DEMBA MOUSSAVOU Ferréol Emery, crédit CPG-2906
 * ═══════════════════════════════════════════════════════════════════
 *
 * 14/12/2026. L'échéancier de CPG-2906 a été décalé d'un mois par le
 * réalignement au 4 : ses dates sautent de octobre à décembre à
 * janvier, sans ligne de novembre. En décembre le logiciel ne voyait
 * donc aucune échéance due (la suivante est datée du 4 janvier) et n'a
 * rien prélevé. L'opératrice a sorti le montant à la main par un
 * RETRAIT PONCTUEL de 46 797 F (motif « Crédit non prélévé »).
 *
 * L'argent est bien parti du compte, mais l'échéance 3 reste « à_venir » :
 * le 4 janvier, le prélèvement automatique la reprendrait → le client
 * paierait deux fois. Il faut associer ce retrait à l'échéance.
 *
 * Décision du directeur, 14/12/2026 : « associe ce prélèvement ponctuel
 * au prélèvement qui devait être fait ce mois ».
 *
 * On NE bouge AUCUN argent : le retrait ponctuel est déjà l'écriture qui
 * a débité le compte. On rattache simplement l'échéance à cette écriture
 * (ledger_entry_id), on la marque payée à la date du retrait, et le
 * crédit passe soldé. Exactement ce que ferait collecterUneEcheance,
 * moins l'écriture d'argent — puisqu'elle existe déjà.
 *
 *   railway run --service Postgres -- node cpg-api/corriger_echeance_demba_retrait_ponctuel.mjs
 *   railway run --service Postgres -- node cpg-api/corriger_echeance_demba_retrait_ponctuel.mjs --executer
 */
process.env.DATABASE_URL = process.env.DATABASE_PUBLIC_URL;
process.env.DATABASE_SSL = 'relaxed';

const CLIENT = 'CPG-754020';
const CREDIT = 'CPG-2906';

const executer = process.argv.includes('--executer');
if (!process.env.DATABASE_PUBLIC_URL) {
  console.error('DATABASE_PUBLIC_URL absente. Lancez avec : railway run --service Postgres -- node …');
  process.exit(1);
}

const { query, withTransaction } = await import('./src/db/index.js');
const f = (n) => Math.round(Number(n)).toLocaleString('fr-FR');

// 1) Le crédit et son échéance encore à_venir
const { rows: cr } = await query(
  `SELECT c.id, c.reference, c.status::text AS st, a.id AS compte, u.id AS user_id, btrim(u.full_name) AS nom
   FROM credit_requests c JOIN users u ON u.id = c.user_id
   JOIN accounts a ON a.user_id = u.id
   WHERE c.reference = $1 AND u.client_number = $2`, [CREDIT, CLIENT]);
if (!cr[0]) { console.error('Crédit ou client introuvable.'); process.exit(1); }
const credit = cr[0];

const { rows: ech } = await query(
  `SELECT id, sequence, status::text AS st, amount::bigint AS montant, to_char(due_date,'YYYY-MM-DD') AS due
   FROM installments WHERE credit_id = $1 AND status <> 'payee' ORDER BY sequence`, [credit.id]);

// 2) Le retrait ponctuel qui a réglé cette échéance
const { rows: rp } = await query(
  `SELECT le.id, le.amount::bigint AS montant, to_char(le.created_at,'YYYY-MM-DD HH24:MI') AS q, le.reference
   FROM ledger_entries le
   WHERE le.account_id = $1 AND le.type = 'retrait'
     AND le.reference LIKE 'RETRAIT-PONCTUEL-%'
     AND le.created_at >= date_trunc('month', CURRENT_DATE)
   ORDER BY le.created_at DESC`, [credit.compte]);

console.log(`Client  : ${credit.nom} (${CLIENT})`);
console.log(`Crédit  : ${credit.reference} [${credit.st}]`);
console.log(`\nÉchéances encore à régler :`);
for (const e of ech) console.log(`   éch.${e.sequence} [${e.st}] ${f(e.montant)} F  due ${e.due}  (id ${e.id})`);
console.log(`\nRetrait(s) ponctuel(s) du mois :`);
for (const r of rp) console.log(`   ${r.q}  ${f(Math.abs(r.montant))} F  ${r.reference}  (id ${r.id})`);

// 3) Garde-fous : une seule échéance restante, un seul retrait, montants égaux
if (ech.length !== 1) { console.error(`\nAbandon : ${ech.length} échéances non payées (attendu : 1).`); process.exit(1); }
if (rp.length !== 1) { console.error(`\nAbandon : ${rp.length} retraits ponctuels ce mois (attendu : 1).`); process.exit(1); }
const echeance = ech[0];
const retrait = rp[0];
if (Math.abs(Number(retrait.montant)) !== Number(echeance.montant)) {
  console.error(`\nAbandon : le retrait (${f(Math.abs(retrait.montant))}) ne correspond pas à l'échéance (${f(echeance.montant)}).`);
  process.exit(1);
}
// L'échéance ne doit pas déjà pointer une écriture
const { rows: dejaLie } = await query(
  `SELECT ledger_entry_id FROM installments WHERE id = $1`, [echeance.id]);
if (dejaLie[0].ledger_entry_id) { console.error('\nAbandon : cette échéance est déjà rattachée à une écriture.'); process.exit(1); }

console.log(`\n→ L'échéance ${echeance.sequence} sera marquée PAYÉE, rattachée au retrait ponctuel du ${retrait.q},`);
console.log(`  et le crédit ${credit.reference} passera SOLDÉ. Aucun mouvement d'argent.`);

if (!executer) {
  console.log('\nSimulation. Rien n’a été écrit. Relancez avec --executer pour appliquer.');
  process.exit(0);
}

await withTransaction(async (client) => {
  // paid_at = date du retrait ponctuel, pour que le paiement tombe dans
  // le bon mois dans les rapports.
  await client.query(
    `UPDATE installments
     SET status = 'payee',
         paid_at = (SELECT created_at FROM ledger_entries WHERE id = $2),
         ledger_entry_id = $2
     WHERE id = $1`,
    [echeance.id, retrait.id]
  );
  const { rows: reste } = await client.query(
    `SELECT count(*) AS n FROM installments WHERE credit_id = $1 AND status <> 'payee'`, [credit.id]);
  if (Number(reste[0].n) === 0) {
    await client.query(`UPDATE credit_requests SET status = 'solde' WHERE id = $1`, [credit.id]);
  }
});

const { rows: apres } = await query(
  `SELECT c.status::text AS st,
          (SELECT count(*) FROM installments i WHERE i.credit_id=c.id AND i.status<>'payee')::int AS restantes
   FROM credit_requests c WHERE c.id = $1`, [credit.id]);
console.log(`\nFait. Crédit ${credit.reference} → [${apres[0].st}], échéances restantes : ${apres[0].restantes}.`);
process.exit(0);
