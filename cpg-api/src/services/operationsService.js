import { query, withTransaction } from '../db/index.js';
import { ApiError } from '../middleware/errorHandler.js';
import { parseSalaryCsv } from '../utils/csvParser.js';

/**
 * ═══════════════════════════════════════════════════════════════════
 *  OPÉRATIONS MENSUELLES DE L'OPÉRATEUR
 * ═══════════════════════════════════════════════════════════════════
 *
 * Le logiciel agit seul sur deux fronts, chaque mois :
 *   • les échéances de crédit sont prélevées automatiquement à leur
 *     date d'échéance (runInstallmentCollection, planifiée chaque
 *     jour — voir src/jobs/scheduler.js) ;
 *   • les agios sont prélevés automatiquement le 30 de chaque mois
 *     (feeService.runAgiosBatch, même planificateur).
 *
 * L'opérateur, lui :
 *   1. crédite les comptes des agents avec la paie transmise par leur
 *      employeur, en joignant le fichier reçu (creditAgentSalariesFromCsv) ;
 *   2. vérifie que les opérations automatiques se sont bien déroulées
 *      (fetchMonthlyReport, fetchTransactions) ;
 *   3. corrige une erreur si besoin : annule une transaction
 *      (reverseTransaction) ou propose la correction d'une échéance
 *      pas encore prélevée (proposeInstallmentAdjustment) — cette
 *      dernière n'entre en vigueur qu'après validation du directeur
 *      (decideInstallmentAdjustment) : l'opérateur propose, il
 *      n'applique jamais lui-même.
 *
 * Les déclenchements manuels (creditAgentSalaries, runInstallmentCollection
 * appelée directement, ou l'agios batch via catalog.routes.js) restent
 * exposés comme filet de rattrapage si la tâche planifiée a échoué ou
 * était indisponible — l'opérateur peut relancer à la main, il n'est
 * simplement plus le déclencheur habituel.
 */

/**
 * Retrouve un client à partir d'un identifiant de liste de paie :
 * numéro de téléphone, numéro client, ou à défaut nom complet — les
 * employeurs ne transmettent pas toujours de numéro. La correspondance
 * par nom est fragile (homonymes, orthographe) : elle ne s'applique
 * que si l'identifiant n'a la forme ni d'un téléphone ni d'un numéro
 * client, et un nom partagé par plusieurs clients échoue proprement
 * plutôt que de deviner.
 *
 * @param {Function} run  Exécuteur SQL — `query` en lecture seule, ou
 *   `client.query` lié à une transaction quand l'appelant va ensuite
 *   écrire. La fonction elle-même ne fait jamais d'écriture.
 */
async function findClientByIdentifier(run, identifiant) {
  const { rows } = await run(
    `SELECT u.id AS user_id, u.full_name, u.status::text AS statut, a.id AS account_id
     FROM users u
     JOIN accounts a ON a.user_id = u.id
     WHERE u.role = 'client' AND (u.phone = $1 OR u.client_number = $1)
     LIMIT 1`,
    [identifiant]
  );
  if (rows[0]) {
    // Un numéro désigne UNE fiche, sans ambiguïté possible. Si l'agence
    // l'a fermée ou supprimée, on le dit au lieu de verser un salaire
    // sur un compte retiré du service : l'employeur tient une liste qui
    // n'a pas suivi, et c'est à l'agence de trancher, pas au script.
    if (rows[0].statut !== 'actif') {
      return { match: null, ambiguous: false, inactif: rows[0].statut };
    }
    return { match: rows[0], ambiguous: false };
  }

  const looksLikePhoneOrNumber = /^\+?\d/.test(identifiant) || /^CPG-/i.test(identifiant);
  if (looksLikePhoneOrNumber) return { match: null, ambiguous: false };

  // Les fiches fermées ou supprimées ne concourent pas au rapprochement
  // par nom.
  //
  // 04/12/2026 : sans cette condition, le salaire de ROGUE Eric
  // (564 501 F) partait en « nom ambigu ». Il a deux fiches au même nom
  // — la vivante, et un doublon créé deux jours plus tard que l'agence
  // avait déjà marqué `supprime`. Deux fiches dont une supprimée, ce
  // n'est pas une ambiguïté : c'est un doublon DÉJÀ tranché. Le refuser
  // revenait à redemander à l'agence une décision qu'elle avait prise.
  const { rows: byName } = await run(
    `SELECT u.id AS user_id, u.full_name, a.id AS account_id
     FROM users u
     JOIN accounts a ON a.user_id = u.id
     WHERE u.role = 'client' AND u.status = 'actif'
       AND lower(u.full_name) = lower($1)`,
    [identifiant]
  );
  if (byName.length === 1) return { match: byName[0], ambiguous: false };
  if (byName.length > 1) return { match: null, ambiguous: true };
  return { match: null, ambiguous: false };
}

function buildSalaryReference(employeur, periode) {
  return `PAIE-${employeur.toUpperCase().replace(/\s+/g, '_')}-${periode}`;
}

/**
 * Résout une liste de lignes de paie sans rien écrire — c'est le cœur
 * commun à l'aperçu (previewAgentSalaries) et au crédit réel
 * (creditAgentSalaries), pour qu'ils ne puissent jamais diverger sur
 * ce qui compte comme une ligne valide.
 */
async function resolveSalaryLines(run, { entries, employeur, periode }) {
  const reference = buildSalaryReference(employeur, periode);
  const resolved = [];
  const notFound = [];

  for (const entry of entries) {
    const { identifiant, montant } = entry;

    // Le montant accompagne chaque rejet : sans lui, on sait qu'un agent
    // n'a pas ete paye mais pas de combien, et la comparaison avec le
    // fichier de l'employeur reste impossible.
    if (!Number.isInteger(montant) || montant <= 0) {
      notFound.push({ identifiant, montant: null, motif: 'montant_invalide' });
      continue;
    }

    const { match, ambiguous, inactif } = await findClientByIdentifier(run, identifiant);

    if (ambiguous) {
      notFound.push({ identifiant, montant, motif: 'nom_ambigu' });
      continue;
    }
    if (inactif) {
      notFound.push({ identifiant, montant, motif: `fiche_${inactif}` });
      continue;
    }
    if (!match) {
      notFound.push({ identifiant, montant, motif: 'client_introuvable' });
      continue;
    }

    // Rejeu : si l'opérateur relance le même lot par erreur (double
    // clic, timeout réseau), la contrainte évite un double crédit —
    // même compte, même référence, ne s'insère qu'une fois. Sans
    // cette vérification, deux clics créditeraient deux fois.
    const { rows: existing } = await run(
      `SELECT 1 FROM ledger_entries
       WHERE account_id = $1 AND reference = $2 AND type = 'salaire'`,
      [match.account_id, reference]
    );
    if (existing[0]) {
      notFound.push({ identifiant, montant, motif: 'deja_credite_ce_mois' });
      continue;
    }

    resolved.push({ identifiant, montant, nom: match.full_name, accountId: match.account_id });
  }

  return { reference, resolved, notFound };
}

/**
 * Aperçu sans écriture : ce que ferait creditAgentSalaries si on le
 * confirmait, sans rien modifier en base. C'est la première étape du
 * flux d'import — l'opérateur voit qui serait crédité, pour combien,
 * et ce qui serait écarté, avant toute confirmation.
 */
export async function previewAgentSalaries({ entries, employeur, periode }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ApiError(422, 'Aucune ligne de paie fournie.');
  }

  const { reference, resolved, notFound } = await resolveSalaryLines(query, { entries, employeur, periode });

  return {
    reference,
    aCrediter: resolved.map(({ identifiant, montant, nom }) => ({ identifiant, montant, nom })),
    notFound,
    total: resolved.reduce((sum, r) => sum + r.montant, 0),
  };
}

/** Même aperçu, à partir du fichier CSV directement. */
export async function previewAgentSalariesFromCsv({ csvText, employeur, periode }) {
  const { entries, erreurs } = parseSalaryCsv(csvText);
  if (entries.length === 0) {
    throw new ApiError(422, 'Le fichier ne contient aucune ligne exploitable.');
  }
  const preview = await previewAgentSalaries({ entries, employeur, periode });
  return { ...preview, lignesInvalides: erreurs };
}

/**
 * Crédite les comptes d'une liste d'agents avec leur paie — deuxième
 * étape, appelée une fois l'aperçu validé par l'opérateur. Revalide
 * tout indépendamment de ce que l'aperçu a montré (l'état a pu changer
 * entre-temps) plutôt que de faire confiance à ce que le client envoie.
 *
 * @param {Array<{identifiant: string, montant: number}>} entries
 *   `identifiant` est un numéro de téléphone, un numéro client
 *   (CPG-xxxxx) ou un nom complet.
 * @param {string} employeur   Employeur pour lequel la paie est versée.
 * @param {string} periode     Période au format AAAA-MM, pour le libellé
 *                              et le regroupement en base.
 * @param {string} actorId     Opérateur qui déclenche l'opération.
 */
export async function creditAgentSalaries({ entries, employeur, periode, actorId }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ApiError(422, 'Aucune ligne de paie fournie.');
  }

  return withTransaction(async (client) => {
    const run = (sql, params) => client.query(sql, params);
    const { reference, resolved, notFound } = await resolveSalaryLines(run, { entries, employeur, periode });

    const credited = [];
    for (const line of resolved) {
      await run(
        `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by)
         VALUES ($1, 'salaire', $2, $3, $4, $5)`,
        [line.accountId, line.montant, `Salaire ${employeur} — ${periode}`, reference, actorId]
      );
      credited.push({ identifiant: line.identifiant, nom: line.nom, montant: line.montant });
    }

    // Les lignes ecartees sont CONSERVEES (migration 057). Une ligne
    // rejetee est un agent qui n'a pas ete paye : jusqu'ici elle
    // s'affichait a l'ecran et disparaissait, et l'on ne pouvait plus
    // dire pourquoi QSR avait paye 39 agents sur 44 le 03/11/2026.
    //
    // Dans la meme transaction que les credits : si l'import echoue,
    // ses rejets ne doivent pas survivre a un lot qui n'a pas eu lieu.
    for (const rejet of notFound) {
      await run(
        `INSERT INTO payroll_import_rejects
           (reference, employeur, periode, identifiant, montant, motif, importe_par)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [reference, employeur, periode, rejet.identifiant, rejet.montant ?? null, rejet.motif, actorId]
      );
    }

    return {
      reference,
      credited,
      notFound,
      total: credited.reduce((sum, c) => sum + c.montant, 0),
    };
  });
}

/**
 * Les lignes ecartees d'un import de paie, du plus recent au plus
 * ancien. Sans periode ni employeur, renvoie les derniers rejets tous
 * lots confondus — ce que l'operatrice veut voir en ouvrant l'ecran.
 */
export async function fetchPayrollRejects({ periode, employeur, limite = 200 } = {}) {
  const { rows } = await query(
    `SELECT r.id, r.reference, r.employeur, r.periode, r.identifiant,
            r.montant, r.motif, r.created_at,
            btrim(u.full_name) AS importe_par_nom
     FROM payroll_import_rejects r
     LEFT JOIN users u ON u.id = r.importe_par
     WHERE ($1::text IS NULL OR r.periode = $1)
       AND ($2::text IS NULL OR r.employeur = $2)
     ORDER BY r.created_at DESC, r.identifiant
     LIMIT $3`,
    [periode ?? null, employeur ?? null, limite]
  );

  // Un meme agent peut etre rejete a chaque tentative d'import : on
  // compte les lots distincts pour que l'ecran ne presente pas trois
  // fois la meme ligne comme trois problemes differents.
  const parMotif = {};
  for (const r of rows) parMotif[r.motif] = (parMotif[r.motif] ?? 0) + 1;

  return {
    rejets: rows,
    total: rows.length,
    parMotif,
    lots: [...new Set(rows.map((r) => r.reference))].length,
  };
}

/**
 * Même opération, à partir d'un fichier CSV joint par l'opérateur —
 * c'est le chemin normal : « L'Opérateur joint le fichier des salaires
 * à créditer avec les noms ou numéro de compte des agents. » Les
 * lignes mal formées du fichier sont signalées à part des identifiants
 * simplement introuvables, pour que l'opérateur distingue une erreur
 * de saisie d'un client qui n'existe pas chez CPG.
 */
export async function creditAgentSalariesFromCsv({ csvText, employeur, periode, actorId }) {
  const { entries, erreurs } = parseSalaryCsv(csvText);

  if (entries.length === 0) {
    throw new ApiError(422, 'Le fichier ne contient aucune ligne exploitable.');
  }

  const result = await creditAgentSalaries({ entries, employeur, periode, actorId });

  // Les lignes que le PARSEUR a refusées sont conservées elles aussi :
  // une ligne mal formée est un agent qui n'a pas été payé, exactement
  // comme un nom introuvable. Elles n'atteignent jamais
  // resolveSalaryLines, donc ce rattachement se fait ici.
  //
  // On garde le contenu brut de la ligne : c'est le seul moyen de
  // retrouver de qui il s'agissait quand même l'identifiant manque.
  for (const e of erreurs) {
    await query(
      `INSERT INTO payroll_import_rejects
         (reference, employeur, periode, identifiant, montant, motif, importe_par)
       VALUES ($1, $2, $3, $4, NULL, $5, $6)`,
      [
        result.reference, employeur, periode,
        `ligne ${e.ligne} : ${String(e.contenu ?? '').slice(0, 200)}`,
        e.motif, actorId,
      ]
    );
  }

  return { ...result, lignesInvalides: erreurs };
}

/**
 * Prélève UNE échéance, dans la transaction fournie. Cœur commun au
 * prélèvement automatique de fin de mois et au prélèvement individuel
 * lancé par l'opérateur : les deux doivent se comporter exactement
 * pareil — même contrôle de provision, même écriture au grand livre,
 * même passage du crédit en « soldé » à la dernière échéance.
 *
 * Le prélèvement peut mettre le compte au négatif, mais seulement
 * pour un agent DONT LE SALAIRE EST TOMBÉ ce mois-ci et qui reste
 * malgré tout en dessous du montant dû. Décision de la direction du
 * 06/10/2026 : ce découvert-là est un signal — l'agent a été payé et
 * ne couvre pas son échéance. À l'inverse, un compte vide parce que
 * la paie de son entreprise n'est pas encore passée n'a rien de
 * douteux : on ne le met pas à découvert, l'échéance reste en retard
 * comme avant.
 *
 * Renvoie { ok: true, … }, avec `decouvert` à vrai quand l'opération
 * a mis le compte au négatif.
 */
async function collecterUneEcheance(client, echeance, actorId, { forcer = false, ignorerDepuis = null } = {}) {
  // ─────────────────────────────────────────────────────────────────
  //  UNE MENSUALITÉ PAR SALAIRE, ET PAR CRÉDIT
  // ─────────────────────────────────────────────────────────────────
  //
  // « Le salaire du mois d'octobre prélève l'échéance prévue fin
  //   septembre ou début octobre. L'agent récupère tout son argent,
  //   c'est ce qu'on fait dans notre microfinance : le solde doit être
  //   avoisinant zéro après la récupération des salaires. Donc si un
  //   prélèvement est passé entre la période des salaires et celui du
  //   27 ou du 30, le solde a dû passer en négatif. »
  //   (direction, 04/11/2026)
  //
  // C'est le modèle réel de la maison, et il dit tout : chaque salaire
  // paie UNE mensualité. D'où le critère, en deux temps :
  //
  //   • pas de nouveau prélèvement tant qu'aucun SALAIRE n'est arrivé
  //     depuis le dernier. C'est ce qui a manqué le 27 octobre 2026,
  //     où MIYADIAMBA et NDOBA, déjà prélevés le 5, l'ont été de
  //     nouveau vingt-deux jours plus tard sans salaire entre les
  //     deux ;
  //
  //   • et si le dernier prélèvement a laissé le compte NÉGATIF, c'est
  //     qu'il a été pris après que le salaire soit reparti au guichet :
  //     ce n'est pas ce salaire-là qui l'a payé, mais le suivant. Il
  //     consomme donc le cycle d'après, et il faut deux salaires avant
  //     la mensualité suivante.
  //
  // Deux tentatives antérieures, toutes deux fausses, sont remplacées
  // par celle-ci :
  //   1. « une par mois civil » : 27 octobre et 4 novembre tombent dans
  //      deux mois différents, le contrôle ne voyait rien ;
  //   2. « au moins vingt-cinq jours d'écart » : elle bloquait
  //      27/10 → 04/11 même quand le prélèvement du 27 avait bien été
  //      couvert par le salaire d'octobre, et renvoyait à tort des
  //      mensualités dues au mois suivant.
  //
  // Le critère ci-dessous traite correctement les deux situations,
  // parce qu'il ne regarde ni le calendrier ni les jours, mais ce qui a
  // réellement payé : le salaire.
  //
  // Il s'applique à TOUS les chemins — passage automatique comme
  // prélèvement ciblé. `forcer` reste la sortie de secours d'un
  // rattrapage assumé ; aucun appel du logiciel ne la pose.
  //
  // `ignorerDepuis` borne le regard en arrière : les mensualités
  // réglées depuis cet instant ne comptent pas. C'est ce qui permet à
  // l'opérateur de solder plusieurs arriérés d'un même crédit en un
  // seul lot — un geste unique, où il a choisi les échéances une par
  // une.
  // ─────────────────────────────────────────────────────────────────
  //  UNE ENTREPRISE N'A PAS DE SALAIRE
  // ─────────────────────────────────────────────────────────────────
  //
  // « Fais-le, virement mensuel encaissé au guichet. »
  // (direction, 17/11/2026)
  //
  // Toute la règle ci-dessous raisonne sur le salaire : c'est lui qui
  // paie, et c'est son arrivée qui autorise la mensualité suivante. Une
  // entreprise ne reçoit jamais de ligne de paie — elle vire sa
  // mensualité, qu'on encaisse au guichet. Appliquée telle quelle, la
  // règle bloquait son crédit après la PREMIÈRE échéance, et pour
  // toujours.
  //
  // Pour elle, le rythme n'est donc pas le salaire mais l'échéancier :
  // on prélève quand l'échéance est due et que la provision est là. Les
  // 231 particuliers, eux, restent protégés exactement comme avant.
  const { rows: titulaire } = await client.query(
    `SELECT type_client::text AS type_client FROM users WHERE id = $1`,
    [echeance.user_id]
  );
  const estEntreprise = titulaire[0]?.type_client === 'entreprise';

  const { rows: cycle } = (forcer || estEntreprise) ? { rows: [] } : await client.query(
    `WITH dernier AS (
       SELECT i.sequence, i.paid_at, le.id AS entry_id, le.created_at, le.account_id
       FROM installments i
       JOIN ledger_entries le ON le.id = i.ledger_entry_id
       WHERE i.credit_id = $1 AND i.status = 'payee' AND i.paid_at <= now()
         AND ($2::timestamptz IS NULL OR i.paid_at < $2)
         AND NOT EXISTS (SELECT 1 FROM ledger_entries x
                          WHERE x.reversed_entry_id = le.id)
       ORDER BY le.created_at DESC, le.id DESC
       LIMIT 1
     )
     SELECT d.sequence,
            to_char(d.paid_at, 'YYYY-MM-DD') AS paye_le,
            (now()::date - d.paid_at::date) AS il_y_a,
            -- Solde réel juste après ce prélèvement : toutes les
            -- écritures du compte jusqu'à celle-là incluse. Sans
            -- exclusion — une annulation compense déjà son original,
            -- et écarter l'un en gardant l'autre compterait le montant
            -- deux fois.
            (SELECT COALESCE(SUM(le2.amount), 0) FROM ledger_entries le2
              WHERE le2.account_id = d.account_id
                AND (le2.created_at, le2.id) <= (d.created_at, d.entry_id)
            ) AS solde_apres,
            (SELECT count(*) FROM ledger_entries le3
              WHERE le3.account_id = d.account_id
                AND le3.type = 'salaire'
                AND (le3.created_at, le3.id) > (d.created_at, d.entry_id)
                AND NOT EXISTS (SELECT 1 FROM ledger_entries x
                                 WHERE x.reversed_entry_id = le3.id)
            )::int AS salaires_depuis
     FROM dernier d`,
    [echeance.credit_id, ignorerDepuis]
  );

  if (cycle[0]) {
    const { sequence, paye_le: payeLe, il_y_a: ilYA } = cycle[0];
    const soldeApres = Number(cycle[0].solde_apres);
    const salaires = cycle[0].salaires_depuis;
    const enDecouvert = soldeApres < 0;
    const requis = enDecouvert ? 2 : 1;

    if (salaires < requis) {
      return {
        ok: false,
        id: echeance.id,
        reference: echeance.reference,
        sequence: echeance.sequence,
        amount: echeance.amount,
        soldeDisponible: null,
        motif: enDecouvert
          ? `mensualité ${sequence} prélevée le ${payeLe} (il y a ${ilYA} j) à découvert `
            + `(solde ${Math.round(soldeApres)} F) : c’est le salaire suivant qui l’a payée, `
            + `la prochaine mensualité attend le salaire d’après`
          : `mensualité ${sequence} déjà prélevée le ${payeLe} (il y a ${ilYA} j) et `
            + `aucun salaire reçu depuis — un salaire paie une seule mensualité`,
      };
    }
  }

  // FOR UPDATE sur le compte : si l'opérateur relance la collecte
  // pendant qu'une transaction Mobile Money est en cours sur le
  // même compte, on attend plutôt que de lire un solde obsolète.
  const { rows: account } = await client.query(
    `SELECT a.id AS account_id, b.balance
     FROM accounts a
     JOIN account_balances b ON b.account_id = a.id
     WHERE a.user_id = $1
     ORDER BY a.created_at LIMIT 1
     FOR UPDATE OF a`,
    [echeance.user_id]
  );

  if (!account[0]) {
    return {
      ok: false,
      id: echeance.id,
      reference: echeance.reference,
      sequence: echeance.sequence,
      amount: echeance.amount,
      soldeDisponible: 0,
      motif: 'aucun compte rattaché à ce client',
    };
  }

  const soldeAvant = Number(account[0].balance);
  const soldeApres = soldeAvant - Number(echeance.amount);

  if (soldeApres < 0) {
    // Le découvert n'est autorisé que si l'agent a bien été payé ce
    // mois-ci : c'est ce qui distingue un mauvais payeur d'un agent
    // dont l'entreprise n'a pas encore versé les salaires.
    //
    // Une entreprise n'est jamais « payée » : sa provision vient d'un
    // virement encaissé au guichet. On ne la met donc jamais à
    // découvert — l'échéance reste en retard, sans mouvement d'argent,
    // jusqu'à ce que le virement arrive. C'est le même refus qu'avant,
    // avec un motif qui dit la vérité plutôt que de réclamer un salaire
    // qui n'existe pas.
    const { rows: paye } = estEntreprise ? { rows: [] } : await client.query(
      `SELECT 1 FROM ledger_entries
       WHERE account_id = $1 AND type = 'salaire'
         AND created_at >= date_trunc('month', CURRENT_DATE)
       LIMIT 1`,
      [account[0].account_id]
    );
    if (!paye[0]) {
      const echue = new Date(echeance.due_date).toISOString().slice(0, 10)
        <= new Date().toISOString().slice(0, 10);
      if (echue && echeance.status !== 'en_retard') {
        await client.query(`UPDATE installments SET status = 'en_retard' WHERE id = $1`, [echeance.id]);
      }
      return {
        ok: false,
        id: echeance.id,
        reference: echeance.reference,
        sequence: echeance.sequence,
        amount: echeance.amount,
        soldeDisponible: soldeAvant,
        motif: estEntreprise
          ? 'provision insuffisante — le virement mensuel n’a pas encore été encaissé'
          : 'salaire du mois non encore versé',
      };
    }
  }

  const { rows: entry } = await client.query(
    `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by)
     VALUES ($1, 'paiement_credit', $2, $3, $4, $5)
     RETURNING id`,
    [
      account[0].account_id, -echeance.amount,
      `Échéance ${echeance.sequence}/${echeance.duration_months} — crédit ${echeance.reference}`,
      echeance.reference, actorId,
    ]
  );

  await client.query(
    `UPDATE installments SET status = 'payee', paid_at = now(), ledger_entry_id = $2 WHERE id = $1`,
    [echeance.id, entry[0].id]
  );

  // Dernière échéance réglée : le crédit passe soldé. On revérifie
  // depuis la base plutôt que de compter sur ce lot, au cas où une
  // échéance antérieure aurait été réglée hors de cette collecte.
  const { rows: remaining } = await client.query(
    `SELECT count(*) AS restantes FROM installments
     WHERE credit_id = $1 AND status <> 'payee'`,
    [echeance.credit_id]
  );
  let soldeLeCredit = false;
  if (Number(remaining[0].restantes) === 0) {
    await client.query(`UPDATE credit_requests SET status = 'solde' WHERE id = $1`, [echeance.credit_id]);
    soldeLeCredit = true;
  }

  return {
    ok: true,
    id: echeance.id,
    reference: echeance.reference,
    sequence: echeance.sequence,
    amount: echeance.amount,
    creditSolde: soldeLeCredit,
    soldeAvant,
    soldeApres,
    decouvert: soldeApres < 0,
  };
}

/**
 * Prélève les échéances de crédit arrivées à terme — passage global,
 * déclenché par la tâche planifiée ou relancé à la main.
 *
 * Pour chaque échéance échue et non payée — « à_venir » comme
 * « en_retard » : si le compte a la provision suffisante, l'échéance
 * est débitée et marquée payée ; sinon elle passe (ou reste) en retard,
 * sans mouvement d'argent. Un crédit dont la dernière échéance est
 * réglée passe automatiquement au statut « soldé ».
 *
 * Reprendre les retards à chaque passage est le comportement attendu :
 * une échéance tombée en retard un 3 novembre faute de salaire doit se
 * prélever d'elle-même le 6, quand la paie arrive.
 *
 * Le détail de chaque prélèvement est dans collecterUneEcheance, qui
 * sert aussi aux prélèvements ciblés de l'opérateur.
 */
export async function runInstallmentCollection({ asOf, actorId }) {
  const cutoff = asOf ?? new Date().toISOString().slice(0, 10);

  // c.status = 'approuve' : un crédit annulé ou suspendu ne se prélève
  // plus. Ni l'annulation ni la suspension ne touchent l'échéancier —
  // sans ce filtre, la collecte continuait de débiter le client.
  const { rows: due } = await query(
    `SELECT i.id, i.credit_id, i.sequence, i.amount, i.due_date, i.status,
            c.reference, c.duration_months, c.user_id
     FROM installments i
     JOIN credit_requests c ON c.id = i.credit_id
     -- Les échéances EN RETARD sont reprises à chaque passage, pas
     -- seulement celles encore à venir.
     --
     -- Avant, le filtre ne retenait que « a_venir » : une échéance qui
     -- tombait en retard faute de provision n'était plus jamais
     -- représentée. Le salaire arrivait trois jours plus tard, le
     -- compte était approvisionné, et l'échéance restait impayée
     -- jusqu'à ce qu'un opérateur la prélève à la main, une par une.
     -- Une dette échue reste due : dès qu'il y a de quoi, on prélève.
     --
     -- Rien ne risque d'être prélevé deux fois : « payee » n'est pas
     -- dans la liste, et collecterUneEcheance revérifie la provision
     -- avant d'écrire.
     WHERE i.status IN ('a_venir', 'en_retard') AND i.due_date <= $1
       AND c.status = 'approuve'
     ORDER BY i.due_date`,
    [cutoff]
  );

  const paid = [];
  const late = [];
  // Prélèvements qui ont mis le compte au négatif : la direction veut
  // les voir ressortir du lot, ce sont eux qui deviendront douteux.
  const overdrafts = [];

  for (const installment of due) {
    await withTransaction(async (client) => {
      const issue = await collecterUneEcheance(client, installment, actorId);
      if (issue.ok) {
        paid.push({
          reference: issue.reference, sequence: issue.sequence, amount: issue.amount,
          decouvert: issue.decouvert, soldeApres: issue.soldeApres,
        });
        if (issue.decouvert) overdrafts.push({
          reference: issue.reference, sequence: issue.sequence,
          amount: issue.amount, soldeApres: issue.soldeApres,
        });
      } else {
        late.push({
          reference: issue.reference, sequence: issue.sequence,
          amount: issue.amount, soldeDisponible: issue.soldeDisponible, motif: issue.motif,
        });
      }
    });
  }

  return {
    checked: due.length,
    paid,
    late,
    overdrafts,
    totalCollected: paid.reduce((sum, p) => sum + p.amount, 0),
  };
}

/* ═══════════════════════════════════════════════════════════════════
   PRÉLÈVEMENTS DU MOIS — PILOTÉS PAR L'OPÉRATEUR
   ═══════════════════════════════════════════════════════════════════

   Le prélèvement automatique passe sur tout le monde à la fois. Dans
   les faits, les salaires des entreprises partenaires n'arrivent pas
   le même jour : l'opérateur a besoin de voir qui est prélevable
   maintenant, entreprise par entreprise, et de lancer les
   prélèvements au fur et à mesure.

   La liste couvre le mois en cours et tout ce qui traîne derrière :
     • les échéances du mois, échues ou non (prélevables d'avance dès
       que le compte est provisionné)
     • les échéances en retard des mois précédents, signalées comme
       telles
     • les échéances déjà réglées ce mois-ci, pour que l'opérateur
       suive son avancement sans se demander ce qu'il a déjà fait

   Seul un crédit « approuve » est prélevable : un crédit annulé ou
   suspendu n'a plus rien à prélever, même si son échéancier existe
   toujours en base. */

/** Bornes du mois contenant la date donnée (défaut : aujourd'hui). */
function bornesDuMois(asOf) {
  const base = asOf ? new Date(`${asOf}T00:00:00Z`) : new Date();
  const debut = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), 1));
  const finExclue = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 1));
  return { debut: debut.toISOString().slice(0, 10), finExclue: finExclue.toISOString().slice(0, 10) };
}

/**
 * Les échéances à prélever ce mois-ci, avec le solde du compte de
 * chaque client — l'opérateur voit d'avance si le prélèvement passera.
 * `recherche` filtre sur le nom du client, son employeur, son numéro
 * client ou la référence du crédit : c'est ce qui permet de sortir
 * tous les agents d'une entreprise d'un coup.
 */
/**
 * Jour du mois à partir duquel les échéances pas encore échues du mois
 * s'affichent. Avant cette date, l'opérateur ne voit que ce qui est
 * réellement à traiter — une échéance du 27 qui apparaît dès le 5 noie
 * le travail du jour. Demande de l'opératrice, 05/10/2026.
 */
const JOUR_OUVERTURE_DU_MOIS = 25;

export async function fetchMonthInstallments({ recherche, asOf } = {}) {
  const { debut, finExclue } = bornesDuMois(asOf);
  const motif = recherche && recherche.trim().length >= 2 ? `%${recherche.trim()}%` : null;
  const aujourdhui = asOf ?? new Date().toISOString().slice(0, 10);
  const ouvert = Number(aujourdhui.slice(8, 10)) >= JOUR_OUVERTURE_DU_MOIS;

  const { rows } = await query(
    `SELECT i.id, i.sequence, i.amount, i.due_date, i.status, i.paid_at,
            c.id AS credit_id, c.reference, c.duration_months, c.status AS credit_status,
            u.id AS client_id, u.full_name AS client, u.employer, u.client_number, u.phone,
            COALESCE(solde.balance, 0) AS solde,
            (c.status = 'approuve' AND i.status IN ('a_venir', 'en_retard')) AS prelevable,
            (COALESCE(solde.balance, 0) >= i.amount) AS provision_suffisante,
            (i.due_date < $1::date) AS echue_avant_ce_mois
     FROM installments i
     JOIN credit_requests c ON c.id = i.credit_id
     JOIN users u ON u.id = c.user_id
     LEFT JOIN LATERAL (
       SELECT b.balance
       FROM accounts a
       JOIN account_balances b ON b.account_id = a.id
       WHERE a.user_id = u.id
       ORDER BY a.created_at
       LIMIT 1
     ) solde ON true
     WHERE c.status IN ('approuve', 'solde')
       AND (
         -- Une échéance pas encore échue n'apparaît qu'à partir du 25
         -- du mois ; celle qui est arrivée à terme ou en retard reste
         -- visible en permanence, sinon le travail du jour
         -- disparaîtrait de l'écran.
         (i.status IN ('a_venir', 'en_retard')
            AND i.due_date < $2::date
            AND (i.due_date <= $4::date OR $5::boolean))
         -- Déjà réglée : on la montre si elle appartient au mois
         -- consulté OU si elle a été prélevée pendant ce mois. Les
         -- deux cas diffèrent dès que l'opérateur prélève d'avance :
         -- sans la première condition, une échéance encaissée en
         -- avance disparaissait de la liste de son propre mois et
         -- l'opérateur ne pouvait plus voir qu'il l'avait faite.
         --
         -- ledger_entry_id NOT NULL : seule une échéance dont l'argent
         -- a réellement circulé a sa place dans une liste de
         -- prélèvement. Celles réglées hors logiciel — reprises de
         -- l'ancien fichier, soldées avant la mise en service — sont
         -- marquées payées sans écriture au journal ; les afficher
         -- faisait apparaître le même agent deux fois le même mois,
         -- une ligne pour le prélèvement réel et une pour un règlement
         -- qui n'a jamais touché la caisse.
         OR (i.status = 'payee' AND i.ledger_entry_id IS NOT NULL AND (
              (i.due_date >= $1::date AND i.due_date < $2::date)
              OR (i.paid_at >= $1::date AND i.paid_at < $2::date)
            ))
       )
       AND (
         $3::text IS NULL
         OR u.full_name ILIKE $3 OR u.employer ILIKE $3
         OR u.client_number ILIKE $3 OR c.reference ILIKE $3
       )
     ORDER BY u.employer NULLS LAST, u.full_name, i.due_date`,
    [debut, finExclue, motif, aujourdhui, ouvert]
  );

  return {
    mois: debut.slice(0, 7),
    jourOuverture: JOUR_OUVERTURE_DU_MOIS,
    moisOuvert: ouvert,
    echeances: rows,
    totaux: {
      aPrelever: rows.filter((r) => r.prelevable).length,
      montantAPrelever: rows.filter((r) => r.prelevable).reduce((t, r) => t + Number(r.amount), 0),
      dejaPrelevees: rows.filter((r) => r.status === 'payee').length,
      enRetard: rows.filter((r) => r.status === 'en_retard').length,
      sansProvision: rows.filter((r) => r.prelevable && !r.provision_suffisante).length,
    },
  };
}

/**
 * Prélève une ou plusieurs échéances désignées par l'opérateur — le
 * bouton « Prélever » d'une ligne, ou la sélection de tous les agents
 * d'une entreprise. Chaque échéance est traitée dans sa propre
 * transaction : l'échec de l'une (provision insuffisante) n'annule
 * pas les autres.
 */
export async function collectInstallments({ echeanceIds, actorId, forcer = false }) {
  if (!Array.isArray(echeanceIds) || echeanceIds.length === 0) {
    throw new ApiError(422, 'Aucune échéance sélectionnée.');
  }

  const { rows: echeances } = await query(
    `SELECT i.id, i.credit_id, i.sequence, i.amount, i.due_date, i.status,
            c.reference, c.duration_months, c.user_id, c.status AS credit_status,
            u.full_name AS client
     FROM installments i
     JOIN credit_requests c ON c.id = i.credit_id
     JOIN users u ON u.id = c.user_id
     WHERE i.id = ANY($1::uuid[])
     ORDER BY u.full_name, i.due_date`,
    [echeanceIds]
  );

  // Un lot vaut un geste de l'opérateur : il a choisi ces échéances une
  // par une, en sachant ce qu'il faisait. Les mensualités réglées à
  // partir de cet instant ne bloquent donc pas les suivantes DU MÊME
  // LOT — c'est ainsi qu'on solde trois arriérés d'un coup, et c'est le
  // rattrapage que la direction veut garder possible. Ce qui a été
  // prélevé AVANT le lot, lui, compte et bloque : le doublon du 27/10
  // puis du 04/11 était deux passes séparées, pas un lot.
  const debutDuLot = new Date();

  const introuvables = echeanceIds.filter((id) => !echeances.some((e) => e.id === id));
  const preleves = [];
  const echecs = introuvables.map((id) => ({ id, motif: 'échéance introuvable' }));

  for (const echeance of echeances) {
    if (echeance.credit_status !== 'approuve') {
      echecs.push({
        id: echeance.id, client: echeance.client, reference: echeance.reference,
        motif: echeance.credit_status === 'suspendu'
          ? 'crédit suspendu'
          : `crédit ${echeance.credit_status} — plus rien à prélever`,
      });
      continue;
    }
    if (echeance.status === 'payee') {
      echecs.push({
        id: echeance.id, client: echeance.client, reference: echeance.reference,
        motif: 'échéance déjà réglée',
      });
      continue;
    }

    // `forcer` n'est jamais pose par les ecrans ordinaires : il ne
    // vient que d'une demande de prelevement supplementaire ayant
    // obtenu l'accord de l'operateur PUIS la validation du directeur
    // (credit_modification_requests, migration 061). C'est la seule
    // facon d'outrepasser « un salaire paie une mensualite », et elle
    // laisse trois signatures derriere elle.
    const issue = await withTransaction((client) => collecterUneEcheance(
      client, echeance, actorId, { ignorerDepuis: debutDuLot, forcer }
    ));
    if (issue.ok) {
      preleves.push({ ...issue, client: echeance.client });
    } else {
      echecs.push({ ...issue, client: echeance.client });
    }
  }

  return {
    preleves,
    echecs,
    enDecouvert: preleves.filter((p) => p.decouvert),
    totalPreleve: preleves.reduce((t, p) => t + Number(p.amount), 0),
  };
}

/* ═══════════════════════════════════════════════════════════════════
   CLIENTS DOUTEUX — DÉCOUVERT INSTALLÉ
   ═══════════════════════════════════════════════════════════════════

   Depuis que le prélèvement encaisse même sans provision, un compte à
   découvert est le signal que le client doit de l'argent. Mais être à
   découvert le lendemain d'un prélèvement n'a rien d'inquiétant : le
   salaire tombe, le compte se redresse. Ce qui alerte, c'est un
   découvert qui dure.

   Seuil retenu par la direction : 40 jours, soit plus d'un cycle de
   paie complet. Un client encore négatif après ça n'a pas été
   régularisé par sa paie — c'est celui-là qu'on veut voir en rouge.

   La date d'entrée en découvert n'est stockée nulle part : on la
   reconstitue depuis le journal, en cherchant la dernière fois où le
   solde cumulé est repassé à zéro ou au-dessus. Ce qui suit est le
   début du découvert en cours. */

const JOURS_AVANT_DOUTEUX = 40;

/**
 * Clients dont le compte est négatif de façon continue depuis au moins
 * `jours` jours. Rendus du plus ancien découvert au plus récent : le
 * plus inquiétant en premier.
 */
export async function fetchClientsDouteux({ jours = JOURS_AVANT_DOUTEUX } = {}) {
  const { rows } = await query(
    `WITH cumul AS (
       SELECT le.account_id,
              le.created_at,
              sum(le.amount) OVER (
                PARTITION BY le.account_id ORDER BY le.created_at, le.id
              ) AS solde_courant
       FROM ledger_entries le
     ),
     -- Dernier instant où le compte était à zéro ou créditeur : le
     -- découvert en cours commence juste après.
     retour_a_flot AS (
       SELECT account_id, max(created_at) AS le_dernier
       FROM cumul WHERE solde_courant >= 0
       GROUP BY account_id
     ),
     depuis AS (
       SELECT c.account_id,
              min(c.created_at) AS negatif_depuis
       FROM cumul c
       LEFT JOIN retour_a_flot r ON r.account_id = c.account_id
       WHERE c.solde_courant < 0
         AND (r.le_dernier IS NULL OR c.created_at > r.le_dernier)
       GROUP BY c.account_id
     )
     SELECT u.id AS client_id, btrim(u.full_name) AS client, u.client_number,
            u.employer, u.phone,
            b.balance::bigint AS solde,
            d.negatif_depuis,
            (CURRENT_DATE - d.negatif_depuis::date) AS jours_de_decouvert,
            (SELECT count(*)::int FROM credit_requests c
              WHERE c.user_id = u.id AND c.status = 'approuve') AS credits_en_cours,
            (SELECT COALESCE(sum(i.amount), 0)::bigint
               FROM installments i
               JOIN credit_requests c ON c.id = i.credit_id
              WHERE c.user_id = u.id AND c.status = 'approuve' AND i.status <> 'payee') AS reste_du
     FROM depuis d
     JOIN accounts a ON a.id = d.account_id
     JOIN account_balances b ON b.account_id = a.id
     JOIN users u ON u.id = a.user_id
     WHERE u.role = 'client' AND u.status = 'actif'
       AND b.balance < 0
       AND (CURRENT_DATE - d.negatif_depuis::date) >= $1
     ORDER BY d.negatif_depuis`,
    [jours]
  );

  return {
    seuilJours: jours,
    clients: rows,
    totalDecouvert: rows.reduce((t, r) => t + Number(r.solde), 0),
  };
}

/**
 * Relevé de contrôle sur une période : ce qui a été crédité, prélevé,
 * et ce qui reste en retard. C'est l'écran qui permet à l'opérateur de
 * « s'assurer que les agios et intérêts ont bien été pris ».
 */
export async function fetchMonthlyReport({ periodStart, periodEnd }) {
  const [salaires, echeancesPrelevees, echeancesEnRetard, agios] = await Promise.all([
    // Les écritures extournées sortent des deux compteurs : une
    // mensualité annulée n'a pas été encaissée, une paie annulée n'a
    // pas été versée. Sans ce filtre, le relevé du 4 novembre 2026
    // aurait porté 2 044 736 F de prélèvements rendus le jour même.
    query(
      `SELECT count(*) AS nombre, COALESCE(sum(le.amount), 0) AS total
       FROM ledger_entries le
       WHERE le.type = 'salaire' AND le.created_at::date BETWEEN $1 AND $2
         AND NOT EXISTS (SELECT 1 FROM ledger_entries ext
                          WHERE ext.reversed_entry_id = le.id)`,
      [periodStart, periodEnd]
    ),
    query(
      `SELECT count(*) AS nombre, COALESCE(sum(-le.amount), 0) AS total
       FROM ledger_entries le
       WHERE le.type = 'paiement_credit' AND le.created_at::date BETWEEN $1 AND $2
         AND NOT EXISTS (SELECT 1 FROM ledger_entries ext
                          WHERE ext.reversed_entry_id = le.id)`,
      [periodStart, periodEnd]
    ),
    query(
      `SELECT count(*) AS nombre, COALESCE(sum(amount), 0) AS total
       FROM installments WHERE status = 'en_retard'`
    ),
    query(
      `SELECT count(*) AS nombre, COALESCE(sum(amount), 0) AS total
       FROM applied_fees
       WHERE period_start >= $1 AND period_end <= $2`,
      [periodStart, periodEnd]
    ),
  ]);

  return {
    periode: { debut: periodStart, fin: periodEnd },
    salairesCredites: salaires.rows[0],
    echeancesPrelevees: echeancesPrelevees.rows[0],
    echeancesEnRetard: echeancesEnRetard.rows[0],
    agiosPreleves: agios.rows[0],
  };
}

/**
 * Statut des tâches planifiées : dernière exécution de chacune, telle
 * qu'enregistrée dans le journal d'audit (les tâches y écrivent déjà
 * systématiquement). Permet à l'opérateur de vérifier d'un coup d'œil
 * que le logiciel a bien tourné avant de contrôler le détail.
 */
export async function fetchSchedulerStatus() {
  const { rows } = await query(
    `SELECT DISTINCT ON (action) action, created_at, metadata
     FROM audit_log
     WHERE action IN ('operations.echeances_prelevees_auto', 'operations.agios_preleves_auto', 'operations.tenue_compte_preleve_auto')
     ORDER BY action, created_at DESC`
  );

  const echeances = rows.find((r) => r.action === 'operations.echeances_prelevees_auto');
  const agios = rows.find((r) => r.action === 'operations.agios_preleves_auto');
  const tenueCompte = rows.find((r) => r.action === 'operations.tenue_compte_preleve_auto');

  return {
    echeances: echeances
      ? { derniereExecution: echeances.created_at, ...echeances.metadata }
      : { derniereExecution: null },
    agios: agios
      ? { derniereExecution: agios.created_at, ...agios.metadata }
      : { derniereExecution: null },
    tenueCompte: tenueCompte
      ? { derniereExecution: tenueCompte.created_at, ...tenueCompte.metadata }
      : { derniereExecution: null },
  };
}

/**
 * Liste des transactions sur une période, pour la relecture manuelle
 * de l'opérateur. C'est l'écran de vérification proprement dit : les
 * agrégats de fetchMonthlyReport disent « combien », celui-ci dit
 * « lesquelles », avec de quoi identifier une transaction à annuler.
 */
export async function fetchTransactions({ periodStart, periodEnd, type }) {
  const { rows } = await query(
    `SELECT le.id, le.type, le.amount, le.label, le.reference, le.created_at,
            le.reversed_entry_id,
            u.full_name AS client, u.client_number,
            creator.full_name AS effectue_par,
            EXISTS(SELECT 1 FROM ledger_entries r WHERE r.reversed_entry_id = le.id) AS annulee
     FROM ledger_entries le
     JOIN accounts a ON a.id = le.account_id
     JOIN users u ON u.id = a.user_id
     LEFT JOIN users creator ON creator.id = le.created_by
     WHERE le.created_at::date BETWEEN $1 AND $2
       AND ($3::entry_type IS NULL OR le.type = $3)
     ORDER BY le.created_at DESC
     LIMIT 500`,
    [periodStart, periodEnd, type ?? null]
  );
  return rows;
}

/**
 * Annule une transaction en portant une écriture inverse — jamais en
 * la supprimant ni en la modifiant : le journal reste en ajout seul,
 * comme partout ailleurs dans ce schéma. C'est le pouvoir de correction
 * de l'opérateur sur ce que le logiciel (ou lui-même) a fait.
 *
 * Si la transaction annulée est le paiement d'une échéance, l'échéance
 * redevient « à_venir » : sinon l'échéancier du client resterait faux
 * après l'annulation, et un crédit soldé par erreur redevient actif.
 */
export async function reverseTransaction({ ledgerEntryId, motif, actorId }) {
  if (!motif || motif.trim().length < 5) {
    throw new ApiError(422, 'Un motif d’annulation est requis (5 caractères minimum).');
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM ledger_entries WHERE id = $1 FOR UPDATE`,
      [ledgerEntryId]
    );
    const original = rows[0];
    if (!original) throw new ApiError(404, 'Transaction introuvable.');

    if (original.type === 'annulation') {
      throw new ApiError(
        422,
        'Une extourne ne s’annule pas elle-même. Annulez la transaction d’origine si elle doit être corrigée à nouveau.'
      );
    }

    const { rows: already } = await client.query(
      `SELECT 1 FROM ledger_entries WHERE reversed_entry_id = $1`,
      [ledgerEntryId]
    );
    if (already[0]) throw new ApiError(409, 'Cette transaction a déjà été annulée.');

    const { rows: reversal } = await client.query(
      `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by, reversed_entry_id)
       VALUES ($1, 'annulation', $2, $3, $4, $5, $6)
       RETURNING id, amount, created_at`,
      [
        original.account_id, -original.amount,
        `Annulation — ${original.label} (${motif.trim()})`,
        original.reference, actorId, original.id,
      ]
    );

    let installmentRevert = null;

    if (original.type === 'paiement_credit') {
      const { rows: inst } = await client.query(
        `SELECT id, credit_id FROM installments WHERE ledger_entry_id = $1`,
        [original.id]
      );
      if (inst[0]) {
        await client.query(
          `UPDATE installments
           SET status = 'a_venir', paid_at = NULL, ledger_entry_id = NULL
           WHERE id = $1`,
          [inst[0].id]
        );
        // Le crédit peut ressortir du statut « soldé » si c'était sa
        // dernière échéance qui vient d'être annulée.
        await client.query(
          `UPDATE credit_requests SET status = 'approuve' WHERE id = $1 AND status = 'solde'`,
          [inst[0].credit_id]
        );
        installmentRevert = inst[0].id;
      }
    }

    return {
      reversalId: reversal[0].id,
      originalId: original.id,
      originalType: original.type,
      montantExtourne: -original.amount,
      installmentRevert,
    };
  });
}

/**
 * Supprime un crédit actif créé en excès (doublon, erreur de saisie)
 * — réservé au directeur. Ne touche jamais au journal directement :
 * porte une extourne sur le déblocage (et les frais associés, s'il y
 * en a) via le même mécanisme que reverseTransaction, puis marque le
 * dossier 'annule'. Refusé net si la moindre échéance a déjà été
 * payée : dans ce cas, il faut régulariser à la main, pas défaire
 * automatiquement un remboursement déjà reçu.
 */
export async function cancelActiveCreditInError({ creditId, motif, actorId }) {
  if (!motif || motif.trim().length < 5) {
    throw new ApiError(422, 'Un motif est requis (5 caractères minimum).');
  }

  return withTransaction(async (client) => {
    const { rows: creditRows } = await client.query(
      `SELECT c.*, u.full_name AS client_name
       FROM credit_requests c JOIN users u ON u.id = c.user_id
       WHERE c.id = $1 FOR UPDATE`,
      [creditId]
    );
    const credit = creditRows[0];
    if (!credit) throw new ApiError(404, 'Dossier introuvable.');
    if (credit.status !== 'approuve' && credit.status !== 'suspendu') {
      throw new ApiError(409, 'Seul un crédit actif (approuvé) ou suspendu peut être supprimé ainsi.');
    }
    const statutAvant = credit.status;

    const { rows: paye } = await client.query(
      `SELECT 1 FROM installments WHERE credit_id = $1 AND status = 'payee' LIMIT 1`,
      [creditId]
    );
    if (paye[0]) {
      throw new ApiError(
        409,
        'Ce crédit a déjà au moins une échéance payée — la suppression n’est possible que sur un crédit sans aucun remboursement.'
      );
    }

    const { rows: deblocage } = await client.query(
      `SELECT * FROM ledger_entries
       WHERE reference = $1 AND type = 'deblocage_credit'
       ORDER BY created_at LIMIT 1 FOR UPDATE`,
      [credit.reference]
    );
    if (!deblocage[0]) {
      throw new ApiError(422, 'Aucune écriture de déblocage retrouvée pour ce crédit — suppression impossible.');
    }

    // Les frais de déblocage n'ont pas de référence au crédit dans le
    // journal, mais ils sont créés dans la même transaction que le
    // déblocage — le même compte, à quelques secondes d'écart, permet
    // de les retrouver de façon fiable.
    const { rows: frais } = await client.query(
      `SELECT * FROM ledger_entries
       WHERE account_id = $1 AND type = 'frais'
         AND created_at BETWEEN $2::timestamptz - interval '2 minutes' AND $2::timestamptz + interval '2 minutes'
       ORDER BY created_at LIMIT 1 FOR UPDATE`,
      [deblocage[0].account_id, deblocage[0].created_at]
    );

    const entriesToReverse = frais[0] ? [deblocage[0], frais[0]] : [deblocage[0]];
    const reversals = [];
    for (const entry of entriesToReverse) {
      const { rows: already } = await client.query(
        `SELECT 1 FROM ledger_entries WHERE reversed_entry_id = $1`,
        [entry.id]
      );
      if (already[0]) continue; // déjà extourné (ne devrait pas arriver, mais on ne double jamais)

      const { rows: reversal } = await client.query(
        `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by, reversed_entry_id)
         VALUES ($1, 'annulation', $2, $3, $4, $5, $6)
         RETURNING id, amount`,
        [
          entry.account_id, -entry.amount,
          `Annulation crédit ${credit.reference} — ${motif.trim()}`,
          entry.reference, actorId, entry.id,
        ]
      );
      reversals.push({ originalId: entry.id, reversalId: reversal[0].id, montant: -entry.amount });
    }

    await client.query(
      `UPDATE credit_requests SET status = 'annule' WHERE id = $1`,
      [creditId]
    );

    await client.query(
      `INSERT INTO credit_deletion_reports (credit_reference, client_name, motif, deleted_by, previous_status, type)
       VALUES ($1, $2, $3, $4, $5, 'credit_actif')`,
      [credit.reference, credit.client_name, motif.trim(), actorId, statutAvant]
    );

    return { creditId, reference: credit.reference, statut: 'annule', reversals };
  });
}

/**
 * Suspend temporairement un crédit actif suspect (doublon probable,
 * erreur de saisie) — réversible, rien n'est touché financièrement.
 * Gestionnaire ou directeur.
 */
export async function suspendActiveCredit({ creditId, motif, actorId }) {
  if (!motif || motif.trim().length < 5) {
    throw new ApiError(422, 'Un motif est requis (5 caractères minimum).');
  }
  const { rows } = await query(
    `UPDATE credit_requests
     SET status = 'suspendu', suspended_by = $2, suspended_at = now(), suspend_motif = $3
     WHERE id = $1 AND status = 'approuve'
     RETURNING id, reference, status`,
    [creditId, actorId, motif.trim()]
  );
  if (!rows[0]) throw new ApiError(409, 'Seul un crédit actif (approuvé) peut être suspendu.');
  return rows[0];
}

/**
 * Lève une suspension — remet le crédit comme s'il n'avait jamais
 * été suspendu. Gestionnaire ou directeur.
 */
export async function reactivateSuspendedCredit({ creditId }) {
  const { rows } = await query(
    `UPDATE credit_requests
     SET status = 'approuve', suspended_by = NULL, suspended_at = NULL, suspend_motif = NULL
     WHERE id = $1 AND status = 'suspendu'
     RETURNING id, reference, status`,
    [creditId]
  );
  if (!rows[0]) throw new ApiError(409, 'Ce crédit n’est pas suspendu.');
  return rows[0];
}

/**
 * Suppression d'un dossier en attente de double validation OU
 * d'approbation finale — par l'opérateur (double validation) ou le
 * directeur (les deux étapes). Aucun fonds n'a encore été débloqué à
 * ce stade, rien à extourner, juste à marquer le dossier 'annule'.
 * Génère un rapport dédié pour le directeur (nom de l'auteur, date,
 * crédit) — y compris quand c'est le directeur lui-même qui supprime,
 * pour garder une trace complète.
 */
export async function cancelCreditAwaitingDoubleValidation({ creditId, motif, actorId }) {
  if (!motif || motif.trim().length < 5) {
    throw new ApiError(422, 'Un motif est requis (5 caractères minimum).');
  }

  return withTransaction(async (client) => {
    const { rows: creditRows } = await client.query(
      `SELECT c.id, c.reference, c.status, u.full_name AS client_name
       FROM credit_requests c JOIN users u ON u.id = c.user_id
       WHERE c.id = $1 FOR UPDATE`,
      [creditId]
    );
    const credit = creditRows[0];
    if (!credit) throw new ApiError(404, 'Dossier introuvable.');
    const statutAvant = credit.status;

    const { rows: updated } = await client.query(
      `UPDATE credit_requests SET status = 'annule'
       WHERE id = $1 AND status IN ('en_verification', 'valide_niveau1', 'en_attente_commission', 'valide_commission', 'valide_double')
       RETURNING id`,
      [creditId]
    );
    if (!updated[0]) {
      throw new ApiError(409, 'Ce dossier n’est plus en attente de validation (déjà actif, rejeté ou déjà supprimé) — utilisez la suppression d’un crédit actif si besoin.');
    }

    await client.query(
      `INSERT INTO credit_deletion_reports (credit_reference, client_name, motif, deleted_by, previous_status, type)
       VALUES ($1, $2, $3, $4, $5, 'double_validation')`,
      [credit.reference, credit.client_name, motif.trim(), actorId, statutAvant]
    );

    return { creditId, reference: credit.reference, statut: 'annule' };
  });
}

/**
 * Propose la suppression d'un dossier en attente de double validation
 * ou d'approbation finale — l'opérateur ne supprime plus lui-même :
 * il propose, et seul le directeur confirme (voir
 * decideCreditDeletionRequest). Même principe que la correction
 * d'échéance : proposer et décider sont deux actions distinctes,
 * portées par deux personnes différentes.
 */
export async function proposeCreditDeletionRequest({ creditId, motif, actorId }) {
  if (!motif || motif.trim().length < 5) {
    throw new ApiError(422, 'Un motif est requis (5 caractères minimum).');
  }

  return withTransaction(async (client) => {
    const { rows: creditRows } = await client.query(
      `SELECT c.id, c.reference, c.status FROM credit_requests c WHERE c.id = $1 FOR UPDATE`,
      [creditId]
    );
    const credit = creditRows[0];
    if (!credit) throw new ApiError(404, 'Dossier introuvable.');
    if (!['en_verification', 'valide_niveau1', 'en_attente_commission', 'valide_commission', 'valide_double'].includes(credit.status)) {
      throw new ApiError(409, 'Ce dossier n’est plus en attente de validation — il est déjà actif, rejeté ou supprimé.');
    }

    const { rows: existing } = await client.query(
      `SELECT 1 FROM credit_deletion_requests WHERE credit_id = $1 AND status = 'en_attente'`,
      [creditId]
    );
    if (existing[0]) {
      throw new ApiError(409, 'Une demande de suppression est déjà en attente pour ce dossier.');
    }

    const { rows: created } = await client.query(
      `INSERT INTO credit_deletion_requests (credit_id, motif, requested_by)
       VALUES ($1, $2, $3)
       RETURNING id, credit_id, motif, status, requested_at`,
      [creditId, motif.trim(), actorId]
    );

    return created[0];
  });
}

/** Demandes de suppression de crédit en attente d'arbitrage du directeur. */
export async function fetchPendingCreditDeletionRequests() {
  const { rows } = await query(
    `SELECT r.id, r.motif, r.requested_at, r.credit_id,
            c.reference AS credit_reference, c.amount, c.duration_months, c.status AS credit_status,
            u.full_name AS client,
            demandeur.full_name AS demandeur
     FROM credit_deletion_requests r
     JOIN credit_requests c ON c.id = r.credit_id
     JOIN users u ON u.id = c.user_id
     JOIN users demandeur ON demandeur.id = r.requested_by
     WHERE r.status = 'en_attente'
     ORDER BY r.requested_at`
  );
  return rows;
}

/**
 * Le directeur tranche une demande de suppression : approuver annule
 * réellement le dossier (même effet que l'ancienne suppression directe
 * — voir cancelCreditAwaitingDoubleValidation — y compris le rapport
 * dans credit_deletion_reports pour la corbeille), rejeter l'écarte
 * sans toucher au dossier. Le proposant ne peut pas décider sa propre
 * demande (contrainte no_self_decision_suppression_credit imposée en
 * base également).
 */
export async function decideCreditDeletionRequest({ requestId, approve, note, actorId }) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM credit_deletion_requests WHERE id = $1 FOR UPDATE`,
      [requestId]
    );
    const request = rows[0];
    if (!request) throw new ApiError(404, 'Demande de suppression introuvable.');
    if (request.status !== 'en_attente') {
      throw new ApiError(409, 'Cette demande a déjà été traitée.');
    }
    if (request.requested_by === actorId) {
      throw new ApiError(403, 'Qui a proposé la suppression ne peut pas la valider lui-même.');
    }

    let resultat = null;
    if (approve) {
      const { rows: creditRows } = await client.query(
        `SELECT c.id, c.reference, c.status, u.full_name AS client_name
         FROM credit_requests c JOIN users u ON u.id = c.user_id
         WHERE c.id = $1 FOR UPDATE`,
        [request.credit_id]
      );
      const credit = creditRows[0];
      if (!credit) throw new ApiError(404, 'Dossier introuvable.');
      const statutAvant = credit.status;

      const { rows: updated } = await client.query(
        `UPDATE credit_requests SET status = 'annule'
         WHERE id = $1 AND status IN ('en_verification', 'valide_niveau1', 'en_attente_commission', 'valide_commission', 'valide_double')
         RETURNING id`,
        [credit.id]
      );
      if (!updated[0]) {
        throw new ApiError(409, 'Ce dossier n’est plus dans un état permettant sa suppression (déjà traité entre-temps).');
      }

      await client.query(
        `INSERT INTO credit_deletion_reports (credit_reference, client_name, motif, deleted_by, previous_status, type)
         VALUES ($1, $2, $3, $4, $5, 'double_validation')`,
        [credit.reference, credit.client_name, request.motif, actorId, statutAvant]
      );

      resultat = { creditId: credit.id, reference: credit.reference, statut: 'annule' };
    }

    await client.query(
      `UPDATE credit_deletion_requests
       SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4
       WHERE id = $1`,
      [requestId, approve ? 'approuve' : 'rejete', actorId, note ?? null]
    );

    return { statut: approve ? 'approuve' : 'rejete', credit: resultat };
  });
}

/**
 * Restaure un client supprimé — remet le compte à 'actif'. Le client
 * avait été bloqué de suppression s'il avait un crédit en cours ou un
 * solde non nul, donc la restauration ne touche rien d'autre que le
 * statut du compte.
 */
export async function restoreDeletedClient({ reportId, actorId }) {
  return withTransaction(async (client) => {
    const { rows: reportRows } = await client.query(
      `SELECT * FROM client_deletion_reports WHERE id = $1 FOR UPDATE`,
      [reportId]
    );
    const report = reportRows[0];
    if (!report) throw new ApiError(404, 'Rapport introuvable.');
    if (report.restored_at) throw new ApiError(409, 'Ce client a déjà été restauré.');

    const { rows: updated } = await client.query(
      `UPDATE users SET status = 'actif', updated_by = $2
       WHERE id = $1 AND status = 'supprime'
       RETURNING id, full_name`,
      [report.client_id, actorId]
    );
    if (!updated[0]) {
      throw new ApiError(409, 'Ce compte n’est plus dans l’état « supprimé » — restauration impossible.');
    }

    await client.query(
      `UPDATE client_deletion_reports SET restored_at = now(), restored_by = $2 WHERE id = $1`,
      [reportId, actorId]
    );

    return { clientId: updated[0].id, nom: updated[0].full_name };
  });
}

/**
 * Restaure un crédit supprimé (corbeille). Deux cas selon le type de
 * suppression :
 *  - 'double_validation' : rien n'avait été débloqué, on remet
 *    simplement le statut d'avant.
 *  - 'credit_actif' : le déblocage (et les frais associés) avaient été
 *    extournés — on contre-extourne (nouvelles écritures, jamais on ne
 *    touche aux anciennes) puis on remet le statut d'avant.
 */
export async function restoreDeletedCredit({ reportId, actorId }) {
  return withTransaction(async (client) => {
    const { rows: reportRows } = await client.query(
      `SELECT * FROM credit_deletion_reports WHERE id = $1 FOR UPDATE`,
      [reportId]
    );
    const report = reportRows[0];
    if (!report) throw new ApiError(404, 'Rapport introuvable.');
    if (report.restored_at) throw new ApiError(409, 'Ce dossier a déjà été restauré.');
    if (!report.previous_status) {
      throw new ApiError(422, 'Statut d’origine inconnu pour ce dossier — restauration impossible depuis la corbeille.');
    }

    const { rows: creditRows } = await client.query(
      `SELECT * FROM credit_requests WHERE reference = $1 FOR UPDATE`,
      [report.credit_reference]
    );
    const credit = creditRows[0];
    if (!credit) throw new ApiError(404, 'Le dossier de crédit correspondant est introuvable.');
    if (credit.status !== 'annule') {
      throw new ApiError(409, 'Ce dossier n’est plus dans l’état « annulé » — restauration impossible.');
    }

    if (report.type === 'credit_actif') {
      const { rows: reversalEntries } = await client.query(
        `SELECT * FROM ledger_entries
         WHERE reference = $1 AND type = 'annulation'
           AND label LIKE 'Annulation crédit ' || $1 || ' —%'
         ORDER BY created_at`,
        [report.credit_reference]
      );
      for (const rev of reversalEntries) {
        // On ne touche jamais une écriture existante : on en ajoute une
        // nouvelle qui compense exactement l'extourne précédente.
        const { rows: already } = await client.query(
          `SELECT 1 FROM ledger_entries WHERE reversed_entry_id = $1`,
          [rev.id]
        );
        if (already[0]) continue;
        await client.query(
          `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by, reversed_entry_id)
           VALUES ($1, 'annulation', $2, $3, $4, $5, $6)`,
          [
            rev.account_id, -rev.amount,
            `Restauration crédit ${report.credit_reference} — dossier remis en circulation depuis la corbeille`,
            rev.reference, actorId, rev.id,
          ]
        );
      }
    }

    await client.query(
      `UPDATE credit_requests
       SET status = $2, suspended_by = CASE WHEN $2 = 'suspendu' THEN suspended_by ELSE NULL END
       WHERE id = $1`,
      [credit.id, report.previous_status]
    );

    await client.query(
      `UPDATE credit_deletion_reports SET restored_at = now(), restored_by = $2 WHERE id = $1`,
      [reportId, actorId]
    );

    return { creditId: credit.id, reference: credit.reference, statut: report.previous_status };
  });
}

/**
 * Retrouve l'échéancier d'un crédit par sa référence lisible
 * (CPG-xxxx) plutôt que par son UUID interne — c'est ce que
 * l'opérateur a sous les yeux, jamais l'identifiant technique.
 */
export async function fetchInstallmentsByCreditReference(reference) {
  const { rows: credit } = await query(
    `SELECT c.id, c.reference, c.status, u.full_name AS client
     FROM credit_requests c JOIN users u ON u.id = c.user_id
     WHERE c.reference = $1`,
    [reference]
  );
  if (!credit[0]) throw new ApiError(404, 'Dossier introuvable pour cette référence.');

  const { rows: installments } = await query(
    `SELECT id, sequence, due_date, original_due_date, amount, status, paid_at
     FROM installments WHERE credit_id = $1 ORDER BY sequence`,
    [credit[0].id]
  );

  return { credit: credit[0], installments };
}

/**
 * Liste globale des échéances en retard — toutes celles pas encore
 * payées dont la date est dépassée, tous crédits confondus. Sert à
 * l'opérateur pour piloter les relances depuis sa page principale,
 * sans avoir à connaître par avance la référence de chaque dossier.
 *
 * Le retard est calculé sur la date (due_date < aujourd'hui), pas sur
 * le statut `en_retard` : ce dernier n'est posé que par la collecte
 * quotidienne (runInstallmentCollection), donc une échéance dépassée
 * mais pas encore traitée par le job (ex. import historique tout
 * juste effectué) doit quand même apparaître ici.
 */
export async function fetchOverdueInstallments() {
  const { rows } = await query(
    `SELECT i.id, i.sequence, i.due_date, i.amount, i.status,
            c.reference, c.duration_months,
            u.full_name AS client, u.phone, u.client_number,
            COALESCE(b.balance, 0) AS solde_disponible,
            (CURRENT_DATE - i.due_date) AS jours_retard
     FROM installments i
     JOIN credit_requests c ON c.id = i.credit_id
     JOIN users u ON u.id = c.user_id
     LEFT JOIN LATERAL (
       SELECT id FROM accounts WHERE user_id = u.id ORDER BY created_at LIMIT 1
     ) a ON true
     LEFT JOIN account_balances b ON b.account_id = a.id
     WHERE i.status <> 'payee' AND i.due_date < CURRENT_DATE
     ORDER BY i.due_date ASC`
  );

  return rows.map((r) => ({
    id: r.id,
    sequence: r.sequence,
    dueDate: r.due_date,
    amount: Number(r.amount),
    status: r.status,
    reference: r.reference,
    durationMonths: r.duration_months,
    client: r.client,
    phone: r.phone,
    clientNumber: r.client_number,
    soldeDisponible: Number(r.solde_disponible),
    joursRetard: Number(r.jours_retard),
    recouvrable: Number(r.solde_disponible) >= Number(r.amount),
  }));
}

/**
 * Applique réellement la correction de date — appelée uniquement par
 * decideInstallmentAdjustment() après validation du directeur. Jamais
 * exposée directement à l'opérateur : proposer une correction et
 * l'appliquer sont deux actions distinctes, portées par deux personnes
 * différentes (contrainte no_self_decision_echeance imposée en base).
 */
async function applyInstallmentDueDate(client, { installmentId, nouvelleDate, actorId }) {
  const { rows } = await client.query(
    `SELECT * FROM installments WHERE id = $1 FOR UPDATE`,
    [installmentId]
  );
  const installment = rows[0];
  if (!installment) throw new ApiError(404, 'Échéance introuvable.');
  if (installment.status !== 'a_venir') {
    throw new ApiError(
      409,
      'L’échéance a été prélevée entre-temps : la correction ne peut plus s’appliquer. Utilisez l’annulation pour revenir sur un prélèvement déjà effectué.'
    );
  }

  const { rows: updated } = await client.query(
    `UPDATE installments
     SET due_date = $2,
         original_due_date = COALESCE(original_due_date, due_date),
         adjusted_by = $3,
         adjusted_at = now()
     WHERE id = $1
     RETURNING id, sequence, due_date, original_due_date, amount, status`,
    [installmentId, nouvelleDate, actorId]
  );

  return updated[0];
}

/**
 * Propose une correction de date pour une échéance pas encore
 * prélevée. Ne modifie rien : « l'opérateur peut corriger l'échéance
 * mais toujours avec une validation du directeur » — cette fonction
 * pose la demande, decideInstallmentAdjustment() l'applique ou l'écarte.
 */
export async function proposeInstallmentAdjustment({ installmentId, nouvelleDate, motif, actorId }) {
  if (!motif || motif.trim().length < 5) {
    throw new ApiError(422, 'Un motif est requis pour proposer une correction (5 caractères minimum).');
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM installments WHERE id = $1 FOR UPDATE`,
      [installmentId]
    );
    const installment = rows[0];
    if (!installment) throw new ApiError(404, 'Échéance introuvable.');
    if (installment.status !== 'a_venir') {
      throw new ApiError(409, 'Seule une échéance pas encore prélevée peut faire l’objet d’une correction.');
    }

    const { rows: existing } = await client.query(
      `SELECT 1 FROM installment_adjustment_requests WHERE installment_id = $1 AND status = 'en_attente'`,
      [installmentId]
    );
    if (existing[0]) {
      throw new ApiError(409, 'Une demande de correction est déjà en attente pour cette échéance.');
    }

    const { rows: created } = await client.query(
      `INSERT INTO installment_adjustment_requests (installment_id, nouvelle_date, motif, requested_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, installment_id, nouvelle_date, motif, status, requested_at`,
      [installmentId, nouvelleDate, motif.trim(), actorId]
    );

    return created[0];
  });
}

/** Demandes de correction d'échéance en attente d'arbitrage du directeur. */
export async function fetchPendingInstallmentAdjustments() {
  // Le directeur arbitre sans avoir le dossier sous les yeux : il lui
  // faut, en plus de la date proposee, de quoi juger — QUI est le
  // client, l'ancienne et la nouvelle date, le motif, et le SOLDE
  // actuel du compte (une correction de date sur un compte deja
  // debiteur n'a pas le meme sens que sur un compte approvisionne).
  const { rows } = await query(
    `SELECT r.id, r.nouvelle_date AS "nouvelleDate", r.motif, r.requested_at AS "requestedAt",
            i.sequence, i.due_date AS "dateActuelle", i.original_due_date AS "dateOrigine",
            i.amount, i.status::text AS "echeanceStatut",
            c.reference AS "creditReference", c.status::text AS "creditStatut",
            cl.id AS "clientId", btrim(cl.full_name) AS client, cl.client_number AS "clientNumber",
            COALESCE(cl.employer, '') AS employeur,
            COALESCE(b.balance, 0)::bigint AS "soldeActuel",
            demandeur.full_name AS demandeur
     FROM installment_adjustment_requests r
     JOIN installments i ON i.id = r.installment_id
     JOIN credit_requests c ON c.id = i.credit_id
     JOIN users cl ON cl.id = c.user_id
     LEFT JOIN accounts a ON a.user_id = cl.id
     LEFT JOIN account_balances b ON b.account_id = a.id
     JOIN users demandeur ON demandeur.id = r.requested_by
     WHERE r.status = 'en_attente'
     ORDER BY r.requested_at`
  );
  return rows;
}

/**
 * Le directeur tranche : approuver applique la correction proposée,
 * rejeter l'écarte sans toucher à l'échéance. Le proposant ne peut pas
 * décider sa propre demande (voir la contrainte en base) ; l'erreur
 * qui en résulte est déjà claire sans qu'on ait besoin de la vérifier
 * nous-mêmes ici avant d'écrire.
 */
export async function decideInstallmentAdjustment({ requestId, approve, note, actorId }) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM installment_adjustment_requests WHERE id = $1 FOR UPDATE`,
      [requestId]
    );
    const request = rows[0];
    if (!request) throw new ApiError(404, 'Demande de correction introuvable.');
    if (request.status !== 'en_attente') {
      throw new ApiError(409, 'Cette demande a déjà été traitée.');
    }
    if (request.requested_by === actorId) {
      throw new ApiError(403, 'Qui a proposé la correction ne peut pas la valider lui-même.');
    }

    let installment = null;
    if (approve) {
      installment = await applyInstallmentDueDate(client, {
        installmentId: request.installment_id,
        nouvelleDate: request.nouvelle_date,
        actorId,
      });
    }

    await client.query(
      `UPDATE installment_adjustment_requests
       SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4
       WHERE id = $1`,
      [requestId, approve ? 'approuve' : 'rejete', actorId, note ?? null]
    );

    return { statut: approve ? 'approuve' : 'rejete', installment };
  });
}

/**
 * Liste les comptes clients avec leur solde courant, pour que le
 * directeur puisse repérer — avant toute remise à zéro — lesquels sont
 * positifs, négatifs, ou chercher un client précis par nom / numéro.
 * `filtreSolde` : 'positif' | 'negatif' | 'non_nul' | undefined (tous).
 */
export async function fetchAccountBalances({ recherche, filtreSolde } = {}) {
  const conditions = [`u.role = 'client'`];
  const params = [];

  if (filtreSolde === 'positif') conditions.push('ab.balance > 0');
  else if (filtreSolde === 'negatif') conditions.push('ab.balance < 0');
  else if (filtreSolde === 'non_nul') conditions.push('ab.balance <> 0');

  if (recherche && recherche.trim()) {
    params.push(`%${recherche.trim()}%`);
    conditions.push(`(u.full_name ILIKE $${params.length} OR u.client_number ILIKE $${params.length})`);
  }

  const { rows } = await query(
    `SELECT ab.account_id AS "accountId", ab.user_id AS "clientId",
            u.full_name AS "clientNom", u.client_number AS "clientNumero",
            ab.balance AS solde
     FROM account_balances ab
     JOIN users u ON u.id = ab.user_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY ab.balance DESC`,
    params
  );
  return rows;
}

/**
 * Remet à zéro le solde des comptes sélectionnés — un seul (remise
 * individuelle) ou plusieurs à la fois (remise groupée), au choix du
 * directeur après filtrage/recherche côté écran (fetchAccountBalances).
 * Le solde n'étant jamais stocké directement (voir account_balances,
 * une vue sur ledger_entries), « remettre à zéro » veut dire : insérer,
 * pour chaque compte sélectionné dont le solde n'est pas déjà nul, une
 * écriture d'ajustement qui l'annule exactement. Irréversible au sens
 * où les écritures déjà existantes ne sont jamais supprimées (journal
 * append-only) — mais le geste lui-même, une fois exécuté, ne se
 * défait pas : d'où le motif obligatoire.
 */
export async function zeroOutAccountBalances({ accountIds, motif, actorId }) {
  if (!motif || motif.trim().length < 5) {
    throw new ApiError(422, 'Un motif est requis (5 caractères minimum).');
  }
  if (!Array.isArray(accountIds) || accountIds.length === 0) {
    throw new ApiError(422, 'Sélectionnez au moins un compte à remettre à zéro.');
  }

  return withTransaction(async (client) => {
    const { rows: soldes } = await client.query(
      `SELECT account_id, balance FROM account_balances
       WHERE account_id = ANY($1::uuid[]) AND balance <> 0`,
      [accountIds]
    );

    for (const s of soldes) {
      await client.query(
        `INSERT INTO ledger_entries (account_id, type, amount, label, created_by)
         VALUES ($1, 'ajustement', $2, $3, $4)`,
        [s.account_id, -s.balance, motif.trim(), actorId]
      );
    }

    return { comptesAjustes: soldes.length, comptesSelectionnes: accountIds.length };
  });
}
