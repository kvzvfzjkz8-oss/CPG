/**
 * ═══════════════════════════════════════════════════════════════════
 *  EXTOURNER LE SALAIRE DÉCEMBRE EN DOUBLE — BATOLO (fiche supprimée)
 * ═══════════════════════════════════════════════════════════════════
 *
 * Le 04/12/2026, l'import de la paie GROA a rapproché « BATOLO NAGA
 * NDY » de la mauvaise fiche : CPG-161652 (BATOLO NGA Ndy), DÉJÀ
 * supprimée. Le 11/12, la vraie fiche active CPG-593827 (BATOLO NANGA
 * NDY Roguenne) a été créditée du même salaire, que l'agent a retiré.
 *
 * Résultat : 265 525 F de salaire de décembre en DOUBLE, immobilisés
 * sur la fiche morte. On les retire par une extourne — même code que
 * l'annulation de l'opérateur (reverseTransaction) : écriture inverse,
 * journal en ajout seul, protection contre la double annulation.
 *
 * Décision du directeur, 14/12/2026 : « oui supprime ».
 *
 *   railway run --service Postgres -- node cpg-api/extourner_salaire_double_batolo.mjs
 *   railway run --service Postgres -- node cpg-api/extourner_salaire_double_batolo.mjs --executer
 */
process.env.DATABASE_URL = process.env.DATABASE_PUBLIC_URL;
process.env.DATABASE_SSL = 'relaxed';

const ENTRY_ID = '08a63500-7fe3-47e7-9829-550fc6f09d21';
const MOTIF = 'Salaire GROA decembre credite par erreur sur la fiche supprimee CPG-161652 ; le vrai BATOLO est paye sur CPG-593827 (doublon)';

const executer = process.argv.includes('--executer');
if (!process.env.DATABASE_PUBLIC_URL) {
  console.error('DATABASE_PUBLIC_URL absente. Lancez avec : railway run --service Postgres -- node …');
  process.exit(1);
}

const { query } = await import('./src/db/index.js');
const { reverseTransaction } = await import('./src/services/operationsService.js');
const f = (n) => Math.round(Number(n)).toLocaleString('fr-FR');

const { rows: e } = await query(
  `SELECT l.id, l.type::text AS t, l.amount::bigint AS m, l.reference, to_char(l.created_at,'YYYY-MM-DD') AS j,
          btrim(u.full_name) AS nom, u.client_number, u.status::text AS st,
          COALESCE(b.balance,0)::bigint AS solde,
          EXISTS(SELECT 1 FROM ledger_entries r WHERE r.reversed_entry_id=l.id) AS deja
   FROM ledger_entries l JOIN accounts a ON a.id=l.account_id JOIN users u ON u.id=a.user_id
   LEFT JOIN account_balances b ON b.account_id=a.id
   WHERE l.id=$1`, [ENTRY_ID]);
if (!e[0]) { console.error('Écriture introuvable.'); process.exit(1); }
const x = e[0];
console.log(`Fiche   : ${x.nom} (${x.client_number}) — statut ${x.st}`);
console.log(`Écriture: ${x.t} ${f(x.m)} F · ${x.reference} · ${x.j}`);
console.log(`Solde avant : ${f(x.solde)} F  →  après extourne : ${f(Number(x.solde) - Number(x.m))} F`);
if (x.deja) { console.error('\nDéjà annulée. Rien à faire.'); process.exit(1); }
if (x.t !== 'salaire') { console.error(`\nType inattendu (${x.t}). Abandon par prudence.`); process.exit(1); }

if (!executer) {
  console.log('\nSimulation. Rien n’a été écrit. Relancez avec --executer pour extourner.');
  process.exit(0);
}

const { rows: dir } = await query(
  `SELECT id, btrim(full_name) AS nom FROM users WHERE role='directeur' ORDER BY created_at LIMIT 1`);
const r = await reverseTransaction({ ledgerEntryId: ENTRY_ID, motif: MOTIF, actorId: dir[0].id });
console.log(`\nExtourne portée au nom de ${dir[0].nom} (directeur).`);

const { rows: ap } = await query(
  `SELECT COALESCE(b.balance,0)::bigint AS solde FROM account_balances b
   JOIN accounts a ON a.id=b.account_id JOIN users u ON u.id=a.user_id WHERE u.client_number='CPG-161652'`);
console.log(`Nouveau solde de CPG-161652 : ${f(ap[0].solde)} F`);
process.exit(0);
