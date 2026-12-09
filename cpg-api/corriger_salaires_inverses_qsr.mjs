/**
 * ═══════════════════════════════════════════════════════════════════
 *  CORRIGER DEUX SALAIRES INTERVERTIS — NDONG ZOULA / NDONGO BIBALOU
 * ═══════════════════════════════════════════════════════════════════
 *
 * 09/12/2026. La paie QSR de décembre a croisé les montants de deux
 * agents aux noms presque identiques :
 *   NDONG ZOULA Rosny Junior (CPG-511854) a reçu 53 500, devait 222 500
 *   NDONGO BIBALOU Guy       (CPG-115608) a reçu 222 500, devait 53 500
 *
 * Le total QSR de décembre, lui, était juste (9 108 500 F) : seule la
 * répartition entre ces deux-là était inversée. On ne touche donc NI
 * aux lignes de salaire NI au total — on pose une écriture
 * d'ajustement sur chaque compte, et les deux se compensent
 * exactement : +169 000 / -169 000, somme nulle. Aucun argent créé ni
 * détruit, le grand livre reste en append-only.
 *
 * Portée AU NOM DU DIRECTEUR : c'est sa décision, confirmée le
 * 09/12/2026 (« NDONG ZOULA 222 500 et NDONGO 53 500, corrige »).
 *
 *   railway run --service Postgres -- node cpg-api/corriger_salaires_inverses_qsr.mjs
 *   railway run --service Postgres -- node cpg-api/corriger_salaires_inverses_qsr.mjs --executer
 */
process.env.DATABASE_URL = process.env.DATABASE_PUBLIC_URL;
process.env.DATABASE_SSL = 'relaxed';

const ECART = 222500 - 53500; // 169 000
const CORRECTIONS = [
  { num: 'CPG-511854', nom: 'NDONG ZOULA Rosny Junior', recu: 53500,  dû: 222500, delta: +ECART },
  { num: 'CPG-115608', nom: 'NDONGO BIBALOU Guy',        recu: 222500, dû: 53500,  delta: -ECART },
];

const executer = process.argv.includes('--executer');
if (!process.env.DATABASE_PUBLIC_URL) {
  console.error('DATABASE_PUBLIC_URL absente. Lancez avec : railway run --service Postgres -- node …');
  process.exit(1);
}

const { query, withTransaction } = await import('./src/db/index.js');
const f = (n) => Math.round(Number(n)).toLocaleString('fr-FR');

// Résolution + solde avant
const lignes = [];
for (const c of CORRECTIONS) {
  const { rows } = await query(
    `SELECT u.id AS user_id, a.id AS compte, btrim(u.full_name) AS nom,
            COALESCE(b.balance,0)::bigint AS solde
     FROM users u JOIN accounts a ON a.user_id=u.id
     LEFT JOIN account_balances b ON b.account_id=a.id
     WHERE u.client_number=$1`, [c.num]);
  if (!rows[0]) { console.error(`${c.num} introuvable. Abandon.`); process.exit(1); }
  lignes.push({ ...c, ...rows[0] });
}

const sommeDelta = lignes.reduce((s, l) => s + l.delta, 0);
console.log('CORRECTION DES SALAIRES INTERVERTIS — QSR, decembre 2026\n');
console.log('client                         recu       du        ajustement   solde avant -> apres');
for (const l of lignes) {
  console.log(
    `${l.nom.padEnd(28)} ${f(l.recu).padStart(9)} ${f(l.dû).padStart(9)}  ${(l.delta>0?'+':'')+f(l.delta).padStart(9)}`
    + `   ${f(l.solde).padStart(9)} -> ${f(Number(l.solde)+l.delta).padStart(9)}`
  );
}
console.log(`\nSomme des ajustements : ${f(sommeDelta)} F  ${sommeDelta===0 ? '(equilibre — aucun argent cree ni detruit)' : '!!! NON NUL — ABANDON'}`);
if (sommeDelta !== 0) process.exit(1);

// Un solde final négatif signalerait un retrait déjà fait sur le trop-perçu
for (const l of lignes) {
  if (Number(l.solde) + l.delta < 0) {
    console.error(`\n${l.nom} passerait a ${f(Number(l.solde)+l.delta)} F — decouvert. A examiner avant d'ecrire. Abandon.`);
    process.exit(1);
  }
}

if (!executer) {
  console.log('\nSimulation. Rien n’a été écrit. Relancez avec --executer pour corriger.');
  process.exit(0);
}

const { rows: dir } = await query(
  `SELECT id, btrim(full_name) AS nom FROM users WHERE role='directeur' ORDER BY created_at LIMIT 1`);
if (!dir[0]) { console.error('Aucun directeur pour porter la decision. Abandon.'); process.exit(1); }

await withTransaction(async (client) => {
  for (const l of lignes) {
    await client.query(
      `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by)
       VALUES ($1, 'ajustement', $2, $3, $4, $5)`,
      [
        l.compte, l.delta,
        `Correction salaire QSR decembre interverti avec ${l.num==='CPG-511854'?'NDONGO BIBALOU Guy':'NDONG ZOULA Rosny Junior'} `
          + `(recu ${f(l.recu)}, du ${f(l.dû)})`,
        'CORR-QSR-2026-12-SWAP',
        dir[0].id,
      ]
    );
  }
});

console.log(`\nCorrige, au nom de ${dir[0].nom} (directeur).`);
for (const l of lignes) {
  const { rows } = await query(
    `SELECT COALESCE(b.balance,0)::bigint AS solde FROM account_balances b WHERE b.account_id=$1`, [l.compte]);
  console.log(`  ${l.nom.padEnd(28)} nouveau solde : ${f(rows[0].solde)} F`);
}
process.exit(0);
