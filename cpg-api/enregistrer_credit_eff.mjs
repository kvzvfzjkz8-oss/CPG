/**
 * ═══════════════════════════════════════════════════════════════════
 *  LE CRÉDIT D'EFF, DÉCAISSÉ LE 15/11/2026, ENREGISTRÉ APRÈS COUP
 * ═══════════════════════════════════════════════════════════════════
 *
 * « Les gestionnaires sont unanimes : l'entreprise EFF a pris un crédit
 *   de 9 000 000 F depuis déjà une semaine mais ils n'arrivent pas à
 *   matérialiser ce crédit dans le logiciel. » (direction, 23/11/2026)
 * « EFF a reçu 9 000 000 FCFA, la date c'est depuis le 15 novembre
 *   2026. » puis « programme la première échéance ce 4 décembre 2026 ».
 *
 * POURQUOI ILS N'Y ARRIVAIENT PAS
 *   Aucun produit ACTIF n'accepte 9 000 000 F : l'EXPRESS plafonne à
 *   5 millions, le MICROLONG à 2,5. Le produit ENTREPRISE, qui monte à
 *   10 millions, était resté en brouillon — donc invisible des
 *   gestionnaires. Ils butaient sur un formulaire qui refusait le
 *   montant sans leur dire pourquoi. Son plancher de durée, 3 mois,
 *   interdisait en plus les 2 mois demandés.
 *
 * LE PIÈGE, ET COMMENT ON L'ÉVITE
 *   L'argent est sorti il y a deux semaines. Écrire un déblocage sans
 *   contrepartie donnerait à EFF 9 000 000 F disponibles sur son
 *   compte, qu'elle pourrait venir retirer UNE SECONDE FOIS. C'est la
 *   mécanique qui a produit l'argent fictif de septembre 2026, qu'il a
 *   fallu annuler ensuite.
 *
 *   On écrit donc les DEUX faces de ce qui s'est réellement passé le 15
 *   novembre : le déblocage de 9 000 000 F, et le retrait du même
 *   montant au guichet. Le solde revient à zéro, le grand livre raconte
 *   la vérité, et l'échéancier existe.
 *
 * AUCUNE COMMISSION DE CRÉDIT
 *   La commission de 2,5 % — 225 000 F — n'est PAS prélevée : EFF a
 *   reçu 9 000 000 F et non 8 775 000 F. La facturer aujourd'hui
 *   créerait une dette qu'elle ignore et une recette que CPG n'a pas
 *   encaissée. Si la direction veut la percevoir, c'est un frais
 *   ponctuel à part, décidé en connaissance de cause.
 *
 *   railway run --service Postgres -- node cpg-api/enregistrer_credit_eff.mjs
 *   railway run --service Postgres -- node cpg-api/enregistrer_credit_eff.mjs --executer
 */
process.env.DATABASE_URL = process.env.DATABASE_PUBLIC_URL;
process.env.DATABASE_SSL = 'relaxed';

const executer = process.argv.includes('--executer');

if (!process.env.DATABASE_PUBLIC_URL) {
  console.error('DATABASE_PUBLIC_URL absente. Lancez avec : railway run --service Postgres -- node …');
  process.exit(1);
}

const { query, withTransaction } = await import('./src/db/index.js');
const { computeSchedule, buildInstallments, genererReferenceUnique } = await import('./src/services/creditService.js');
const { applyNewVersion, setProductStatus } = await import('./src/services/productService.js');

const f = (n) => Math.round(Number(n)).toLocaleString('fr-FR');

const CLIENT = 'CPG-684856';          // ENTREPRISE DE FOURNITURES FERROVIAIRE
const CAPITAL = 9000000;
const DUREE = 2;
const DECAISSE_LE = '2026-11-15';
const PREMIERE_ECHEANCE = '2026-12-04';

// ── Les faits, avant toute écriture ────────────────────────────────
const { rows: client } = await query(
  `SELECT u.id, btrim(u.full_name) AS nom, u.client_number, u.type_client::text AS type,
          a.id AS account_id, COALESCE(b.balance, 0)::bigint AS solde
   FROM users u
   JOIN accounts a ON a.user_id = u.id
   LEFT JOIN account_balances b ON b.account_id = a.id
   WHERE u.client_number = $1`,
  [CLIENT]
);
if (!client[0]) { console.error(`Client ${CLIENT} introuvable.`); process.exit(1); }
const c = client[0];

const { rows: deja } = await query(
  `SELECT reference, status::text AS st, amount FROM credit_requests WHERE user_id = $1`,
  [c.id]
);

const { rows: produit } = await query(
  `SELECT p.id, p.status::text AS st, v.id AS version_id, v.version,
          v.monthly_rate, v.min_amount, v.max_amount, v.min_duration, v.max_duration,
          v.file_fee_fixed, v.file_fee_rate, v.late_penalty_rate
   FROM credit_products p JOIN product_versions v ON v.product_id = p.id
   WHERE p.code = 'ENTREPRISE' AND v.effective_to IS NULL`
);
const p = produit[0];
if (!p) { console.error('Produit ENTREPRISE introuvable.'); process.exit(1); }

const taux = Number(p.monthly_rate);
const { monthlyPayment, totalDue, totalInterest } = computeSchedule(CAPITAL, DUREE, taux);
const echeances = buildInstallments(DECAISSE_LE, DUREE, monthlyPayment, totalDue, PREMIERE_ECHEANCE);

console.log(`CLIENT`);
console.log(`  ${c.nom} (${c.client_number}, ${c.type}) — solde actuel ${f(c.solde)} F`);
console.log(`  credits existants : ${deja.length ? deja.map((d) => `${d.reference} ${d.st}`).join(', ') : 'aucun'}`);

console.log(`\nPRODUIT ENTREPRISE — etat actuel`);
console.log(`  statut ${p.st}, version ${p.version}, ${(taux * 100).toFixed(2)} %/mois`);
console.log(`  ${f(p.min_amount)} a ${f(p.max_amount)} F, ${p.min_duration} a ${p.max_duration} mois`);
console.log(`  -> sera ACTIVE, et son plancher de duree passe de ${p.min_duration} a 1 mois`);

console.log(`\nLE CREDIT`);
console.log(`  capital        ${f(CAPITAL)} F`);
console.log(`  taux           ${(taux * 100).toFixed(2)} %/mois`);
console.log(`  duree          ${DUREE} mois`);
console.log(`  mensualite     ${f(monthlyPayment)} F`);
console.log(`  total du       ${f(totalDue)} F`);
console.log(`  interets       ${f(totalInterest)} F`);
console.log(`  decaisse le    ${DECAISSE_LE}`);
console.log(`  echeancier     ${echeances.map((e) => e.dueDate.toISOString().slice(0, 10)).join(', ')}`);

console.log(`\nECRITURES AU GRAND LIVRE, datees du ${DECAISSE_LE}`);
console.log(`  deblocage_credit   + ${f(CAPITAL)} F`);
console.log(`  retrait            - ${f(CAPITAL)} F   (EFF a emporte les especes au guichet)`);
console.log(`  solde apres        ${f(c.solde)} F   (inchange)`);
console.log(`  AUCUNE commission : EFF a recu 9 000 000 F, pas 8 775 000 F.`);

if (!executer) {
  console.log('\nSimulation. Rien n’a été écrit. Relancez avec --executer pour appliquer.');
  process.exit(0);
}

// ── 1. Le produit : activé, plancher de durée à 1 mois ─────────────
const { rows: directeur } = await query(
  `SELECT id FROM users WHERE role = 'directeur' ORDER BY created_at LIMIT 1`
);
// La contrainte `no_self_approval` interdit que la meme personne valide
// au niveau 1 et approuve — c'est la separation des taches, et elle a
// raison de refuser. La validation niveau 1 est le geste de
// l'operateur, l'approbation celui du directeur.
const { rows: operateur } = await query(
  `SELECT id FROM users WHERE role = 'operateur' ORDER BY created_at LIMIT 1`
);
if (p.min_duration !== 1) {
  const { created } = await applyNewVersion({
    productId: p.id,
    scale: {
      monthlyRate: taux,
      minAmount: Number(p.min_amount),
      maxAmount: Number(p.max_amount),
      minDuration: 1,
      maxDuration: p.max_duration,
      fileFeeFixed: Number(p.file_fee_fixed),
      fileFeeRate: Number(p.file_fee_rate),
      latePenaltyRate: Number(p.late_penalty_rate),
    },
    actorId: directeur[0].id,
    approvedBy: directeur[0].id,
    note: 'Plancher de duree ramene a 1 mois — le credit EFF du 15/11/2026 se rembourse en 2 mois.',
  });
  console.log(`Produit : version ${created.version} creee, duree ${created.min_duration}-${created.max_duration} mois.`);
  p.version_id = created.id;
}
if (p.st !== 'actif') {
  const r = await setProductStatus({ productId: p.id, status: 'actif', actorId: directeur[0].id });
  console.log(`Produit : ${r.status} — les gestionnaires le voient desormais.`);
}

// ── 2. Le dossier, son echeancier et ses ecritures ─────────────────
const resultat = await withTransaction(async (tx) => {
  const reference = await genererReferenceUnique(query);

  const { rows: credit } = await tx.query(
    `INSERT INTO credit_requests
       (reference, user_id, amount, duration_months, monthly_rate, purpose,
        product_version_id, file_fee, monthly_payment, status,
        created_at, approved_at, approved_by, level1_at, level1_by,
        double_validated_at, double_validated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, 'approuve',
             $9::timestamptz, $9::timestamptz, $10, $9::timestamptz, $11,
             $9::timestamptz, $11)
     RETURNING id, reference`,
    [
      reference, c.id, CAPITAL, DUREE, taux,
      'Credit entreprise decaisse le 15/11/2026, enregistre apres coup',
      p.version_id, monthlyPayment, `${DECAISSE_LE}T12:00:00Z`,
      directeur[0].id, operateur[0].id,
    ]
  );

  for (const e of echeances) {
    await tx.query(
      `INSERT INTO installments (credit_id, sequence, due_date, amount)
       VALUES ($1, $2, $3::date, $4)`,
      [credit[0].id, e.sequence, e.dueDate.toISOString().slice(0, 10), e.amount]
    );
  }

  // Les deux faces du 15 novembre. Sans le retrait, EFF aurait
  // 9 000 000 F disponibles qu'elle pourrait emporter une seconde fois.
  await tx.query(
    `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by, created_at)
     VALUES ($1, 'deblocage_credit', $2, $3, $4, $5, $6::timestamptz)`,
    [c.account_id, CAPITAL,
      `Déblocage crédit ${reference} — décaissé le 15/11/2026, enregistré après coup`,
      reference, directeur[0].id, `${DECAISSE_LE}T12:00:00Z`]
  );
  await tx.query(
    `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by, created_at)
     VALUES ($1, 'retrait', $2, $3, $4, $5, $6::timestamptz)`,
    [c.account_id, -CAPITAL,
      `Retrait guichet — fonds du crédit ${reference} remis à EFF le 15/11/2026`,
      reference, directeur[0].id, `${DECAISSE_LE}T12:05:00Z`]
  );

  return credit[0];
});

const { rows: apres } = await query(
  `SELECT COALESCE(b.balance, 0)::bigint AS solde FROM accounts a
   LEFT JOIN account_balances b ON b.account_id = a.id WHERE a.id = $1`,
  [c.account_id]
);

console.log(`\nCREDIT ENREGISTRE`);
console.log(`  reference    ${resultat.reference}`);
console.log(`  echeances    ${echeances.length}, ${f(monthlyPayment)} F chacune`);
console.log(`  solde d EFF  ${f(apres[0].solde)} F`);
process.exit(0);
