import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { query, withTransaction } from '../db/index.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ApiError } from '../middleware/errorHandler.js';
import { genererSituationPDF } from '../services/situationService.js';
import { genererRibPDF } from '../services/ribService.js';
import { computeSchedule, buildInstallments, computeFileFee, genererReferenceUnique, DEFAULT_MONTHLY_RATE } from '../services/creditService.js';
import { genererContratPDF } from '../services/contractService.js';
import { getActiveScale } from '../services/productService.js';
import { validateAgainstScale } from '../utils/rateVersioning.js';
import { applyTriggeredFee } from '../services/feeService.js';
import { notifyUser } from '../services/pushService.js';
import { audit } from '../services/auditService.js';
import { restoreDeletedClient, restoreDeletedCredit } from '../services/operationsService.js';
import { fetchNotifications, markMessagesInternesVus } from '../services/notificationsService.js';

import catalogRoutes from './catalog.routes.js';
import operationsRoutes from './operations.routes.js';
import commissionRoutes from './commission.routes.js';
import gestionCreditsRoutes from './gestionCredits.routes.js';

const router = Router();
router.use(requireAuth);

// Catalogue des produits de crédit, services annexes et agios.
router.use('/catalogue', catalogRoutes);

// Opérations mensuelles : paie des agents, échéances, relevé de contrôle.
router.use('/operations', operationsRoutes);

// Comité de crédit : programmation des séances, dépôt, décisions, double validation.
router.use('/commission', commissionRoutes);

// Gestion des credits : le gestionnaire propose une modification sur un
// dossier en cours, l'operateur donne son accord, le directeur valide.
router.use('/gestion-credits', gestionCreditsRoutes);

/* ═══════════════════════════════════════════════════════════════════
   FILE DES DEMANDES — rôles Opérateur et Superviseur
   ═══════════════════════════════════════════════════════════════════ */

const listQuery = z.object({
  statut: z.enum([
    'en_verification', 'valide_niveau1', 'en_attente_commission',
    'valide_commission', 'valide_double', 'approuve', 'rejete', 'suspendu', 'annule',
  ]).optional(),
  limite: z.coerce.number().int().min(1).max(1000).default(50),
});

router.get(
  '/credits',
  requirePermission('demandes.lire'),
  validate(listQuery, 'query'),
  async (req, res, next) => {
    try {
      const { statut, limite } = req.query;

      const { rows } = await query(
        // credit_en_cours / autorisation_exception_disponible : les deux
        // conditions que depositToCommission vérifie au moment du dépôt
        // en commission. Les exposer ici permet au back-office de dire
        // pourquoi un dépôt est impossible, au lieu de laisser le
        // gestionnaire découvrir un refus en cliquant.
        `SELECT c.id, c.reference, c.amount, c.duration_months, c.status, c.created_at,
                c.level1_at, c.approved_at, c.purpose,
                u.id AS client_id, u.full_name AS client, u.job_title, u.employer, u.client_number, u.phone,
                p.name AS produit,
                EXISTS (
                  SELECT 1 FROM credit_requests autre
                  WHERE autre.user_id = c.user_id AND autre.status = 'approuve'
                ) AS credit_en_cours,

                -- ─────────────────────────────────────────────────────
                -- CE QUE L'OPÉRATRICE DOIT VOIR AVANT DE VALIDER
                --
                -- Depuis le 23/10/2026, un crédit en cours ne bloque
                -- plus le dépôt en commission. Le circuit est le même
                -- pour tout le monde : demande, validation niveau 1,
                -- dépôt. L'opératrice garde donc la main au niveau 1 —
                -- elle peut refuser ou demander plus d'informations —
                -- mais il faut pour cela qu'elle voie la situation, et
                -- pas seulement un booléen « a déjà un crédit ».
                COALESCE(enc.nombre, 0)::int   AS credits_en_cours_nombre,
                COALESCE(enc.reste, 0)::bigint AS credits_en_cours_reste,
                COALESCE(enc.en_retard, 0)::int AS credits_en_cours_retards,
                COALESCE(sld.balance, 0)::bigint AS solde_client,
                COALESCE(dec.jours_negatifs, 0)::int AS jours_negatifs_90j,
                COALESCE(dec.solde_min, 0)::bigint AS solde_min_90j,
                EXISTS (
                  SELECT 1 FROM commission_exception_authorizations a
                  WHERE a.client_user_id = c.user_id AND a.used_at IS NULL
                ) AS autorisation_exception_disponible
         FROM credit_requests c
         JOIN users u ON u.id = c.user_id
         LEFT JOIN product_versions pv ON pv.id = c.product_version_id
         LEFT JOIN credit_products p ON p.id = pv.product_id
         LEFT JOIN accounts a ON a.user_id = u.id
         LEFT JOIN account_balances sld ON sld.account_id = a.id

         -- Les crédits déjà approuvés de ce client, et ce qu'il en reste.
         LEFT JOIN LATERAL (
           SELECT count(*)::int nombre,
                  SUM(x.reste) reste,
                  SUM(x.en_retard)::int en_retard
           FROM (
             -- Meme regle que dans fetchCommissionQueue : un decouvert
             -- n'a pas d'echeancier, son reste du est le negatif du
             -- compte plafonne a l'autorisation.
             SELECT CASE WHEN p.nature = 'decouvert'
                         THEN LEAST(ac.amount, GREATEST(0, -COALESCE(sld.balance, 0)))
                         ELSE COALESCE((SELECT SUM(i.amount) FROM installments i
                                        WHERE i.credit_id = ac.id AND i.status <> 'payee'), 0)
                    END reste,
                    (SELECT count(*)::int FROM installments i
                     WHERE i.credit_id = ac.id AND i.status = 'en_retard') en_retard
             FROM credit_requests ac
             JOIN product_versions pv ON pv.id = ac.product_version_id
             JOIN credit_products p ON p.id = pv.product_id
             WHERE ac.user_id = u.id AND ac.status = 'approuve'
           ) x
         ) enc ON TRUE

         -- Découverts des 90 derniers jours : solde glissant sur toutes
         -- les écritures, puis fenêtre sur les trois derniers mois.
         LEFT JOIN LATERAL (
           SELECT min(h.solde_courant)::bigint solde_min,
                  count(DISTINCT h.jour) FILTER (WHERE h.solde_courant < 0)::int jours_negatifs
           FROM (
             SELECT SUM(le.amount) OVER (ORDER BY le.created_at, le.id) solde_courant,
                    le.created_at::date jour, le.created_at
             FROM ledger_entries le WHERE le.account_id = a.id
           ) h
           WHERE h.created_at >= now() - interval '90 days'
         ) dec ON TRUE

         WHERE ($1::credit_status IS NULL OR c.status = $1)
         ORDER BY u.full_name
         LIMIT $2`,
        [statut ?? null, limite]
      );

      res.json({ credits: rows });
    } catch (error) {
      next(error);
    }
  }
);

/** GET /admin/credits/:id — dossier complet avec pièces justificatives et échéancier */
/**
 * ─────────────────────────────────────────────────────────────────
 *  TOUS LES CRÉDITS D'UN CLIENT — passés et présents
 * ─────────────────────────────────────────────────────────────────
 *
 * L'opérateur, le gestionnaire et le directeur veulent pouvoir prendre
 * un client et voir d'un coup tout son parcours de crédit : ce qui est
 * soldé, ce qui court, ce qui a été refusé. La liste /credits est
 * filtrée par STATUT et ordonnée par nom — elle répond à « qui a un
 * dossier dans tel état », pas à « que doit, qu'a remboursé telle
 * personne ». D'où ces deux routes dédiées, en lecture seule, ouvertes
 * aux trois rôles par `demandes.lire`.
 *
 *   GET /admin/credits-client/rechercher?q=…   → de quoi choisir un client
 *   GET /admin/credits-client?clientId=…        → son historique complet
 */
router.get(
  '/credits-client/rechercher',
  requirePermission('demandes.lire'),
  async (req, res, next) => {
    try {
      const q = String(req.query.q ?? '').trim();
      if (q.length < 2) return res.json({ resultats: [] });
      const { rows } = await query(
        `SELECT u.id, btrim(u.full_name) AS nom, u.client_number, u.employer, u.phone,
                (u.full_name ILIKE $1 OR u.client_number ILIKE $1) AS exact,
                (SELECT count(*) FROM credit_requests c WHERE c.user_id = u.id)::int AS credits
         FROM users u
         WHERE u.role = 'client'
           AND u.status <> 'supprime'
           AND (
             u.full_name ILIKE $1
             OR u.client_number ILIKE $1
             OR u.phone ILIKE $1
             OR word_similarity(unaccent($2), unaccent(u.full_name)) > 0.4
           )
         ORDER BY exact DESC, word_similarity(unaccent($2), unaccent(u.full_name)) DESC, u.full_name
         LIMIT 10`,
        [`%${q}%`, q]
      );
      res.json({ resultats: rows });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  '/credits-client',
  requirePermission('demandes.lire'),
  async (req, res, next) => {
    try {
      const clientId = String(req.query.clientId ?? '').trim();
      if (!/^[0-9a-f-]{36}$/i.test(clientId)) {
        throw new ApiError(422, 'clientId invalide.');
      }

      const { rows: cli } = await query(
        `SELECT u.id, btrim(u.full_name) AS nom, u.client_number, u.employer,
                u.job_title, u.phone, u.status::text AS statut,
                COALESCE(b.balance, 0)::bigint AS solde
         FROM users u
         JOIN accounts a ON a.user_id = u.id
         LEFT JOIN account_balances b ON b.account_id = a.id
         WHERE u.id = $1 AND u.role = 'client'`,
        [clientId]
      );
      if (!cli[0]) throw new ApiError(404, 'Client introuvable.');

      const { rows: credits } = await query(
        `SELECT c.id, c.reference, c.status::text AS statut,
                c.amount::bigint AS montant,
                c.duration_months AS mois, c.monthly_rate AS taux,
                c.monthly_payment::bigint AS mensualite, c.purpose AS objet,
                to_char(c.created_at, 'YYYY-MM-DD') AS demande_le,
                to_char(c.approved_at, 'YYYY-MM-DD') AS approuve_le,
                to_char(c.rejected_at, 'YYYY-MM-DD') AS rejete_le,
                c.rejection_reason AS motif_rejet,
                p.name AS produit,
                (SELECT count(*) FROM installments i WHERE i.credit_id = c.id)::int AS ech_total,
                (SELECT count(*) FROM installments i WHERE i.credit_id = c.id AND i.status = 'payee')::int AS ech_payees,
                (SELECT count(*) FROM installments i WHERE i.credit_id = c.id AND i.status = 'en_retard')::int AS ech_retard,
                (SELECT COALESCE(sum(i.amount), 0) FROM installments i WHERE i.credit_id = c.id AND i.status = 'payee')::bigint AS rembourse,
                (SELECT COALESCE(sum(i.amount), 0) FROM installments i WHERE i.credit_id = c.id AND i.status <> 'payee')::bigint AS reste,
                COALESCE((
                  SELECT json_agg(json_build_object(
                           'sequence', i.sequence,
                           'statut', i.status::text,
                           'montant', i.amount::bigint,
                           'echeance', to_char(i.due_date, 'YYYY-MM-DD')
                         ) ORDER BY i.sequence)
                  FROM installments i WHERE i.credit_id = c.id
                ), '[]'::json) AS echeances
         FROM credit_requests c
         LEFT JOIN product_versions pv ON pv.id = c.product_version_id
         LEFT JOIN credit_products p ON p.id = pv.product_id
         WHERE c.user_id = $1
         ORDER BY c.created_at DESC`,
        [clientId]
      );

      res.json({ client: cli[0], credits });
    } catch (error) {
      next(error);
    }
  }
);

router.get('/credits/:id', requirePermission('demandes.lire'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT c.*, u.full_name AS client, u.phone, u.job_title, u.employer, u.client_number
       FROM credit_requests c
       JOIN users u ON u.id = c.user_id
       WHERE c.id = $1`,
      [req.params.id]
    );
    if (!rows[0]) throw new ApiError(404, 'Dossier introuvable.');

    const { rows: documents } = await query(
      'SELECT id, kind, status, verified_at FROM credit_documents WHERE credit_id = $1',
      [req.params.id]
    );

    // L'id de chaque échéance est indispensable ici : c'est par lui que
    // l'opérateur cible une échéance à corriger (PATCH /operations/echeances/:id)
    // ou une transaction liée à annuler.
    const { rows: installments } = await query(
      `SELECT id, sequence, due_date, original_due_date, amount, status, paid_at, ledger_entry_id
       FROM installments WHERE credit_id = $1 ORDER BY sequence`,
      [req.params.id]
    );

    // Consulter un dossier client est une action tracée : c'est ce qui
    // permet de détecter qu'un employé fouille des comptes sans motif.
    await audit(req, {
      action: 'credit.consultation',
      entityType: 'credit_request',
      entityId: req.params.id,
    });

    res.json({ credit: rows[0], documents, installments });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/credits/:id/contrat — génère le contrat de prêt en PDF,
 * avec les conditions accordées et l'échéancier réel du crédit.
 * Uniquement pour un crédit déjà approuvé — un dossier encore en
 * cours d'instruction n'a pas de conditions définitives à imprimer.
 */
router.get('/credits/:id/contrat', requirePermission('demandes.lire'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT c.*, u.full_name, u.phone, u.job_title, u.employer, u.client_number
       FROM credit_requests c
       JOIN users u ON u.id = c.user_id
       WHERE c.id = $1`,
      [req.params.id]
    );
    if (!rows[0]) throw new ApiError(404, 'Dossier introuvable.');
    const credit = rows[0];

    if (credit.status !== 'approuve') {
      throw new ApiError(409, 'Le contrat ne peut être généré qu\'une fois le crédit définitivement approuvé.');
    }

    const { rows: installments } = await query(
      `SELECT sequence, due_date, amount, status FROM installments WHERE credit_id = $1 ORDER BY sequence`,
      [req.params.id]
    );

    await audit(req, { action: 'credit.contrat_genere', entityType: 'credit_request', entityId: credit.id });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Contrat-${credit.reference}.pdf"`);

    const doc = genererContratPDF({
      credit,
      client: {
        full_name: credit.full_name, client_number: credit.client_number,
        job_title: credit.job_title, employer: credit.employer,
      },
      installments,
    });
    doc.pipe(res);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/credits — un opérateur ou gestionnaire dépose une
 * demande au nom d'un client (au guichet, par téléphone...) — mêmes
 * règles exactement que si le client l'avait soumise lui-même depuis
 * l'application : une seule demande en cours à la fois, barème figé
 * à la version active du produit choisi.
 */
const creerCreditSchema = z.object({
  clientId: z.string().uuid(),
  montant: z.number().int().min(10000).max(20000000),
  duree: z.number().int().min(1).max(60),
  motif: z.string().max(500).optional(),
  produitId: z.string().uuid().optional(),
});

/**
 * GET /admin/clients/rechercher?q=... — trouver un client pour lui
 * créer une demande de crédit (guichet, téléphone...). Route dédiée,
 * distincte de /caisse/rechercher-client : un gestionnaire ou un
 * opérateur qui dépose une demande n'a pas besoin de voir le solde
 * du compte, seulement de retrouver le client par son nom.
 */
router.get(
  '/clients/rechercher',
  requirePermission('credits.creer_pour_client'),
  async (req, res, next) => {
    try {
      const q = String(req.query.q ?? '').trim();
      if (q.length < 2) return res.json({ resultats: [] });

      const { rows } = await query(
        `SELECT id, full_name, client_number, phone
         FROM users
         WHERE role = 'client' AND (full_name ILIKE $1 OR client_number ILIKE $1)
         ORDER BY full_name
         LIMIT 10`,
        [`%${q}%`]
      );
      res.json({ resultats: rows });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  '/credits',
  requirePermission('credits.creer_pour_client'),
  validate(creerCreditSchema),
  async (req, res, next) => {
    try {
      const { clientId, montant, duree, motif, produitId } = req.body;

      const { rows: clientRows } = await query(
        `SELECT id FROM users WHERE id = $1 AND role = 'client'`,
        [clientId]
      );
      if (!clientRows[0]) throw new ApiError(404, 'Client introuvable.');

      const { rows: pending } = await query(
        `SELECT 1 FROM credit_requests
         WHERE user_id = $1 AND status IN ('en_verification', 'valide_niveau1')`,
        [clientId]
      );
      if (pending.length > 0) {
        throw new ApiError(409, 'Ce client a déjà une demande en cours de traitement.');
      }

      let scale = null;
      if (produitId) {
        scale = await getActiveScale(produitId);
        if (!scale) throw new ApiError(404, 'Produit indisponible.');
        validateAgainstScale(montant, duree, scale);
      }

      const rate = scale ? Number(scale.monthly_rate) : DEFAULT_MONTHLY_RATE;
      const fileFee = scale
        ? computeFileFee(montant, {
            fileFeeFixed: Number(scale.file_fee_fixed),
            fileFeeRate: Number(scale.file_fee_rate),
          })
        : 0;

      const { rows } = await query(
        `INSERT INTO credit_requests
           (reference, user_id, amount, duration_months, monthly_rate, purpose,
            product_version_id, file_fee)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, reference, amount, duration_months, status, file_fee, created_at`,
        [
          await genererReferenceUnique(query), clientId, montant, duree, rate, motif ?? null,
          scale?.version_id ?? null, fileFee,
        ]
      );

      await audit(req, {
        action: 'credit.demande_pour_client',
        entityType: 'credit_request',
        entityId: rows[0].id,
        metadata: { clientId, montant, duree },
      });

      res.status(201).json(rows[0]);
    } catch (error) {
      next(error);
    }
  }
);

/* ── Validation de premier niveau — Opérateur ──────────────────────── */
router.post(
  '/credits/:id/valider-niveau1',
  requirePermission('demandes.valider_niveau1'),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `UPDATE credit_requests
         SET status = 'valide_niveau1', level1_by = $2, level1_at = now()
         WHERE id = $1 AND status = 'en_verification'
         RETURNING id, reference, status`,
        [req.params.id, req.user.id]
      );

      // Aucune ligne modifiée : le dossier a changé d'état entre-temps,
      // probablement traité par un collègue. On le dit plutôt que de
      // laisser croire à une réussite.
      if (!rows[0]) {
        throw new ApiError(409, 'Ce dossier a déjà été traité ou n’est plus en vérification.');
      }

      await audit(req, {
        action: 'credit.valide_niveau1',
        entityType: 'credit_request',
        entityId: rows[0].id,
      });

      res.json(rows[0]);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * ── Approbation finale — Directeur uniquement, débloque les fonds ──
 *
 * « L'opération de crédit sur les comptes se fait ensuite par une
 *   double validation de l'opérateur après commission et par
 *   l'approbation finale du Directeur. »
 * Cette route reste au même endroit, mais sa précondition a changé :
 * un dossier doit désormais avoir traversé tout le circuit — comité de
 * crédit puis double validation de l'opérateur — avant d'arriver ici.
 * Le directeur est seul à pouvoir la déclencher : ce n'est plus
 * partagé avec le gestionnaire comme avant l'introduction du comité.
 */
router.post(
  '/credits/:id/approuver',
  requirePermission('demandes.approuver_final'),
  async (req, res, next) => {
    try {
      const result = await withTransaction(async (client) => {
        const { rows } = await client.query(
          `SELECT * FROM credit_requests WHERE id = $1 FOR UPDATE`,
          [req.params.id]
        );
        const credit = rows[0];

        if (!credit) throw new ApiError(404, 'Dossier introuvable.');
        if (credit.status !== 'valide_double') {
          throw new ApiError(
            409,
            'Ce dossier doit d’abord passer en commission puis être revalidé par un opérateur avant l’approbation finale.'
          );
        }

        // Séparation des tâches : celui qui a validé au premier niveau
        // ne peut pas approuver seul. Deux paires d'yeux minimum sur
        // chaque décaissement.
        if (credit.level1_by === req.user.id) {
          throw new ApiError(
            403,
            'Vous avez validé ce dossier en premier niveau. Une personne différente doit en approuver l’octroi final.'
          );
        }
        if (credit.double_validated_by === req.user.id) {
          throw new ApiError(
            403,
            'Vous avez fait la double validation après commission. Une personne différente doit donner l’approbation finale.'
          );
        }

        // La nature du produit decide de tout ce qui suit : un credit
        // credite le compte et s'amortit par echeances, un decouvert le
        // debite et se renfloue tout seul.
        // La date du premier prelevement decidee en seance (migration
        // 055). On la lit en texte : une colonne DATE revient de pg
        // comme un Date a minuit local, que la conversion UTC recule
        // d'un jour.
        //
        // Elle n'est retenue que si elle est encore a venir : une date
        // depassee produirait des echeances immediatement exigibles,
        // prelevees des le lendemain matin a 6 h.
        const { rows: seance } = await client.query(
          `SELECT to_char(premiere_echeance, 'YYYY-MM-DD') AS premiere_echeance
           FROM commission_sessions WHERE id = $1`,
          [credit.commission_session_id]
        );
        const aujourdhui = new Date().toISOString().slice(0, 10);
        const premiereEcheance = seance[0]?.premiere_echeance >= aujourdhui
          ? seance[0].premiere_echeance
          : null;

        const { rows: produit } = await client.query(
          `SELECT p.nature, p.code FROM product_versions pv
           JOIN credit_products p ON p.id = pv.product_id
           WHERE pv.id = $1`,
          [credit.product_version_id]
        );
        const estDecouvert = produit[0]?.nature === 'decouvert';

        const { monthlyPayment, totalDue } = computeSchedule(
          credit.amount,
          credit.duration_months,
          Number(credit.monthly_rate)
        );

        // Pour un découvert, la mensualité n'est pas une annuité : c'est
        // l'intérêt du premier mois, calculé sur la totalité de
        // l'autorisation. Il décroîtra ensuite avec l'encours. On
        // l'enregistre quand même, c'est ce que les écrans affichent
        // comme charge mensuelle attendue.
        const chargeMensuelle = estDecouvert
          ? Math.round(credit.amount * Number(credit.monthly_rate))
          : monthlyPayment;

        const { rows: updated } = await client.query(
          `UPDATE credit_requests
           SET status = 'approuve', approved_by = $2, approved_at = now(), monthly_payment = $3
           WHERE id = $1 RETURNING id, reference, amount, monthly_payment`,
          [credit.id, req.user.id, chargeMensuelle]
        );

        const { rows: account } = await client.query(
          'SELECT id FROM accounts WHERE user_id = $1 ORDER BY created_at LIMIT 1',
          [credit.user_id]
        );
        if (!account[0]) throw new ApiError(422, 'Le client n’a pas de compte pour recevoir les fonds.');

        // Déblocage des fonds : écriture positive au journal. Le
        // client reçoit d'abord 100 % du montant demandé et validé —
        // c'est seulement l'écriture suivante, séparée et immédiate,
        // qui prélève la commission crédit configurée (1 % par
        // défaut, ajustable depuis Catalogue → Services & agios sans
        // toucher au code).
        //
        // Un découvert n'écrit RIEN ici : l'approbation ouvre une
        // autorisation de débit, elle ne verse pas de fonds. « Le
        // client repart avec les billets, et c'est le retrait au
        // guichet qui met le compte en négatif, pas l'approbation »
        // (direction, 30/10/2026).
        //
        // C'est ce qui rend le produit cohérent avec la caisse : un
        // crédit porté au compte à l'approbation, puis retiré au
        // guichet, fait sortir l'argent par la caissière. Un découvert
        // débité à l'approbation aurait mis le client en négatif SANS
        // qu'aucun billet ne quitte CPG, et le retrait lui aurait
        // ensuite été refusé faute de solde.
        if (!estDecouvert) {
          await client.query(
            `INSERT INTO ledger_entries (account_id, type, amount, label, reference, created_by)
             VALUES ($1, 'deblocage_credit', $2, $3, $4, $5)`,
            [
              account[0].id, credit.amount,
              `Déblocage crédit ${credit.reference}`, credit.reference, req.user.id,
            ]
          );
        }

        // La commission crédit s'applique aussi au découvert : c'est un
        // octroi, et « il suit le même cours que les autres crédits ».
        // La référence rattache le frais au dossier, pour que les agios
        // sachent distinguer ce que le découvert a mis sur le compte
        // d'un dépassement imputable au client.
        const fraisApplique = await applyTriggeredFee({
          accountId: account[0].id,
          triggerOn: 'deblocage_credit',
          operationAmount: credit.amount,
          reference: credit.reference,
          client,
        });

        // Aucun mouvement de caisse principale ici : à ce stade,
        // aucun argent physique ne bouge encore — le client a
        // seulement un solde plus élevé sur son compte, comme pour
        // n'importe quel crédit bancaire. C'est seulement quand il
        // viendra retirer du cash au guichet que de l'argent quittera
        // réellement CPG, via la caisse de la caissière qui le sert
        // (« Paiement à un client », déjà en place) — jamais les deux
        // à la fois.

        // Génération de l'échéancier — sauf pour un découvert, qui n'en
        // a pas. La collecte des échéances ne prélève que sur un compte
        // provisionné et marque « en retard » sinon : un découvert
        // laissant le compte négatif par construction, chaque échéance
        // serait tombée en retard tous les mois sans qu'un franc ne
        // bouge. Sa récupération est le renflouement du compte, et son
        // intérêt est prélevé mensuellement sur l'encours restant
        // (runInteretsDecouvert).
        if (!estDecouvert) {
          const installments = buildInstallments(
            new Date(),
            credit.duration_months,
            monthlyPayment,
            totalDue,
            premiereEcheance
          );

          for (const inst of installments) {
            await client.query(
              `INSERT INTO installments (credit_id, sequence, due_date, amount)
               VALUES ($1, $2, $3, $4)`,
              [credit.id, inst.sequence, inst.dueDate, inst.amount]
            );
          }
        }

        return { credit: updated[0], userId: credit.user_id, fraisPreleves: fraisApplique.amount };
      });

      await audit(req, {
        action: 'credit.approuve',
        entityType: 'credit_request',
        entityId: result.credit.id,
        metadata: { montant: result.credit.amount, fraisPreleves: result.fraisPreleves },
      });

      // La notification part après la transaction : si l'envoi échoue,
      // le crédit reste approuvé. L'inverse serait absurde.
      await notifyUser(result.userId, 'credit_approuve', {
        amount: result.credit.amount,
        reference: result.credit.reference,
      });

      res.json({ ...result.credit, fraisPreleves: result.fraisPreleves });
    } catch (error) {
      next(error);
    }
  }
);

/* ── Rejet ─────────────────────────────────────────────────────────── */
router.post(
  '/credits/:id/rejeter',
  requirePermission('demandes.rejeter'),
  validate(z.object({ motif: z.string().max(500).optional() })),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `UPDATE credit_requests
         SET status = 'rejete', rejected_by = $2, rejected_at = now(), rejection_reason = $3
         WHERE id = $1 AND status IN ('en_verification', 'valide_niveau1')
         RETURNING id, reference, user_id`,
        [req.params.id, req.user.id, req.body.motif ?? null]
      );

      if (!rows[0]) throw new ApiError(409, 'Ce dossier a déjà été traité.');

      await audit(req, {
        action: 'credit.rejete',
        entityType: 'credit_request',
        entityId: rows[0].id,
        metadata: { motif: req.body.motif },
      });

      await notifyUser(rows[0].user_id, 'credit_rejete', {});

      res.json({ id: rows[0].id, reference: rows[0].reference, status: 'rejete' });
    } catch (error) {
      next(error);
    }
  }
);

/* ═══════════════════════════════════════════════════════════════════
   MESSAGERIE — Opérateur
   ═══════════════════════════════════════════════════════════════════ */

router.get('/conversations', requirePermission('messagerie.repondre'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT c.id, u.full_name AS client, u.client_number, c.last_message_at,
              (SELECT body FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) AS dernier_message,
              (SELECT count(*) FROM messages WHERE conversation_id = c.id AND read_at IS NULL AND sender_id = c.client_id) AS non_lus
       FROM conversations c
       JOIN users u ON u.id = c.client_id
       ORDER BY c.last_message_at DESC NULLS LAST
       LIMIT 100`
    );
    res.json({ conversations: rows });
  } catch (error) {
    next(error);
  }
});

/** GET /admin/conversations/:id/messages — historique complet d'une conversation. */
router.get(
  '/conversations/:id/messages',
  requirePermission('messagerie.repondre'),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `SELECT id, sender_id, body, created_at, read_at
         FROM messages WHERE conversation_id = $1
         ORDER BY created_at ASC`,
        [req.params.id]
      );

      // Ouvrir la conversation vaut lecture : sans ça, le badge de
      // messages non lus resterait bloqué indéfiniment même après
      // que le conseiller ait effectivement vu et répondu.
      await query(
        `UPDATE messages SET read_at = now()
         WHERE conversation_id = $1 AND read_at IS NULL
           AND sender_id = (SELECT client_id FROM conversations WHERE id = $1)`,
        [req.params.id]
      );

      res.json({ messages: rows });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  '/conversations/:id/messages',
  requirePermission('messagerie.repondre'),
  validate(z.object({ texte: z.string().min(1).max(4000) })),
  async (req, res, next) => {
    try {
      const result = await withTransaction(async (client) => {
        const { rows: conv } = await client.query(
          'SELECT client_id FROM conversations WHERE id = $1',
          [req.params.id]
        );
        if (!conv[0]) throw new ApiError(404, 'Conversation introuvable.');

        const { rows } = await client.query(
          `INSERT INTO messages (conversation_id, sender_id, body)
           VALUES ($1, $2, $3) RETURNING id, body, created_at`,
          [req.params.id, req.user.id, req.body.texte]
        );

        await client.query(
          'UPDATE conversations SET advisor_id = $2, last_message_at = now() WHERE id = $1',
          [req.params.id, req.user.id]
        );

        return { message: rows[0], clientId: conv[0].client_id };
      });

      await notifyUser(result.clientId, 'message_conseiller', {
        preview: req.body.texte.slice(0, 80),
      });

      res.status(201).json(result.message);
    } catch (error) {
      next(error);
    }
  }
);

/* ═══════════════════════════════════════════════════════════════════
   UTILISATEURS — Superviseur uniquement
   ═══════════════════════════════════════════════════════════════════ */

/**
 * GET /admin/clients/:id — fiche complète d'un client : ses
 * informations, le solde de son compte, et l'historique de tous ses
 * crédits (en cours et passés). Accessible à quiconque peut déjà lire
 * des dossiers de crédit — c'est le même niveau d'information, juste
 * regroupé par client plutôt que par dossier.
 */
/**
 * Situation d'un client : identité, solde, crédits et — c'est ce qui
 * manquait — l'état de chaque échéancier. Sans les échéances, le
 * gestionnaire voyait bien qu'un crédit était « en cours » sans
 * pouvoir dire ce qu'il restait à payer ni quand.
 */
async function chargerSituationClient(clientId) {
  const { rows: client } = await query(
    `SELECT u.id, u.full_name, u.phone, u.client_number, u.job_title, u.employer,
            u.status, u.created_at, COALESCE(b.balance, 0) AS balance
     FROM users u
     LEFT JOIN LATERAL (
       SELECT a.id FROM accounts a WHERE a.user_id = u.id ORDER BY a.created_at LIMIT 1
     ) a ON true
     LEFT JOIN account_balances b ON b.account_id = a.id
     WHERE u.id = $1 AND u.role = 'client'`,
    [clientId]
  );
  if (!client[0]) throw new ApiError(404, 'Client introuvable.');

  const { rows: credits } = await query(
    `SELECT c.id, c.reference, c.amount, c.duration_months, c.status, c.monthly_payment,
            c.created_at, c.level1_at, c.approved_at,
            (SELECT count(*)::int FROM installments i WHERE i.credit_id = c.id) AS total_echeances,
            (SELECT count(*)::int FROM installments i
              WHERE i.credit_id = c.id AND i.status = 'payee') AS payees,
            (SELECT count(*)::int FROM installments i
              WHERE i.credit_id = c.id AND i.status <> 'payee') AS restantes,
            (SELECT count(*)::int FROM installments i
              WHERE i.credit_id = c.id AND i.status = 'en_retard') AS en_retard,
            (SELECT COALESCE(sum(i.amount), 0)::bigint FROM installments i
              WHERE i.credit_id = c.id AND i.status <> 'payee') AS reste_du,
            (SELECT min(i.due_date) FROM installments i
              WHERE i.credit_id = c.id AND i.status <> 'payee') AS prochaine_echeance
     FROM credit_requests c
     WHERE c.user_id = $1
     ORDER BY c.created_at DESC`,
    [clientId]
  );

  // Le détail échéance par échéance n'est joint que pour les dossiers
  // encore vivants : c'est le seul cas où le gestionnaire en a besoin,
  // et ça garde la fiche lisible.
  const vivants = credits.filter((c) => ['approuve', 'suspendu'].includes(c.status));
  if (vivants.length) {
    const { rows: echeances } = await query(
      `SELECT credit_id, id, sequence, due_date, amount, status, paid_at
       FROM installments
       WHERE credit_id = ANY($1::uuid[])
       ORDER BY credit_id, sequence`,
      [vivants.map((c) => c.id)]
    );
    for (const c of credits) {
      c.echeances = echeances.filter((e) => e.credit_id === c.id);
    }
  }

  const actifs = credits.filter((c) => ['approuve', 'suspendu'].includes(c.status));
  const totaux = {
    creditsEnCours: actifs.length,
    resteDu: actifs.reduce((t, c) => t + Number(c.reste_du), 0),
    enRetard: actifs.reduce((t, c) => t + c.en_retard, 0),
    prochaineEcheance: actifs
      .map((c) => c.prochaine_echeance)
      .filter(Boolean)
      .sort()[0] ?? null,
  };

  return { client: client[0], credits, totaux };
}

router.get('/clients/:id', requirePermission('demandes.lire'), async (req, res, next) => {
  try {
    res.json(await chargerSituationClient(req.params.id));
  } catch (error) {
    next(error);
  }
});

/** GET /admin/clients/:id/situation/pdf — la même situation, sur une page imprimable. */
router.get('/clients/:id/situation/pdf', requirePermission('demandes.lire'), async (req, res, next) => {
  try {
    const { client, credits, totaux } = await chargerSituationClient(req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="Situation-${client.client_number ?? client.id}.pdf"`
    );
    const doc = genererSituationPDF({ client, credits, totaux, editePar: req.user?.full_name ?? null });
    doc.pipe(res);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/clients/:id/rib — le relevé d'identité du compte, à
 * imprimer et remettre au client.
 *
 * Ce n'est pas un RIB bancaire : CPG n'a pas de code banque attribué,
 * et le document le dit lui-même. C'est l'identité du compte — nom et
 * numéro CPG — pour qu'un employeur ou un tiers sache où verser.
 *
 * Même permission que la situation du compte : qui peut lire le dossier
 * d'un client peut lui éditer son relevé.
 */
router.get('/clients/:id/rib', requirePermission('demandes.lire'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT u.id, btrim(u.full_name) AS full_name, u.client_number, u.phone,
              btrim(u.employer) AS employer, u.role::text AS role,
              a.currency, a.created_at
       FROM users u
       LEFT JOIN accounts a ON a.user_id = u.id
       WHERE u.id = $1
       ORDER BY a.created_at
       LIMIT 1`,
      [req.params.id]
    );
    const client = rows[0];
    if (!client) throw new ApiError(404, 'Client introuvable.');
    if (client.role !== 'client') {
      throw new ApiError(422, 'Seul un compte client possède un relevé d’identité.');
    }
    if (!client.client_number) {
      throw new ApiError(422, 'Ce client n’a pas encore de numéro de compte.');
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="RIB-${client.client_number}.pdf"`);
    const doc = genererRibPDF({
      client,
      compte: { currency: client.currency, created_at: client.created_at },
      editePar: req.user?.full_name ?? null,
    });
    doc.pipe(res);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/utilisateurs — la liste, ou le résultat d'une recherche.
 *
 * Sans recherche, on ne renvoie que les 200 premiers par ordre
 * alphabétique. C'était un piège silencieux : avec plus de 200 comptes,
 * un client parfaitement existant n'apparaissait nulle part et semblait
 * absent du logiciel. Deux corrections ici :
 *
 *   • une recherche côté SERVEUR, tolérante aux fautes de frappe
 *     (word_similarity sur le nom désaccentué, comme la recherche de la
 *     caisse — voir la migration 042). Un filtre côté navigateur
 *     n'aurait cherché que dans les 200 déjà chargés, donc n'aurait
 *     rien réglé.
 *
 *   • le nombre TOTAL de comptes est renvoyé avec la liste, pour que
 *     l'écran puisse dire franchement « 200 affichés sur 1 342 » au
 *     lieu de laisser croire qu'il montre tout.
 */
router.get('/utilisateurs', requirePermission('utilisateurs.gerer'), async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    const employeur = String(req.query.employeur ?? '').trim();
    const role = String(req.query.role ?? '').trim();
    const statut = String(req.query.statut ?? '').trim();

    const champs = `u.id, u.full_name, u.phone, u.email, u.role, u.status, u.client_number,
              u.job_title, u.employer, u.type_client::text AS type_client, u.created_at,
              (u.pin_hash IS NOT NULL AND u.role <> 'client') AS pin_backoffice_defini,
              u.pin_updated_at,
              cb.full_name AS cree_par, ub.full_name AS modifie_par`;

    // Conditions assemblées une à une, chacune avec son paramètre : pas
    // de concaténation de valeurs dans le SQL, jamais.
    const conditions = [`u.status <> 'supprime'`];
    const params = [];
    const p = (valeur) => { params.push(valeur); return `$${params.length}`; };

    const recherche = q.length >= 2;
    let motif = null;
    let brut = null;
    if (recherche) {
      motif = p(`%${q}%`);
      brut = p(q);
      conditions.push(`(
        u.full_name ILIKE ${motif}
        OR u.client_number ILIKE ${motif}
        OR u.phone ILIKE ${motif}
        OR u.email ILIKE ${motif}
        OR u.employer ILIKE ${motif}
        -- Tolérance aux fautes : « ROGE ERIC » retrouve « ROGUE Eric »,
        -- et l'accent ne compte pas.
        OR word_similarity(unaccent(${brut}), unaccent(u.full_name)) > 0.45
      )`);
    }

    // « Sans employeur » est un filtre utile en soi : ce sont souvent
    // les comptes créés à la main qu'on cherche à retrouver.
    if (employeur === '__sans__') {
      conditions.push(`(u.employer IS NULL OR btrim(u.employer) = '')`);
    } else if (employeur) {
      conditions.push(`u.employer = ${p(employeur)}`);
    }
    // Comparaison en TEXTE et non par transtypage vers l'énumération :
    // une valeur inattendue renvoie zéro résultat au lieu de faire
    // tomber la requête avec une erreur 500.
    if (role) conditions.push(`u.role::text = ${p(role)}`);
    if (statut) conditions.push(`u.status::text = ${p(statut)}`);

    const where = conditions.join('\n           AND ');
    // Plafond à 500 comptes, décidé par la direction. L'ancien plafond
    // de 200 était un piège silencieux : au-delà, un client existant
    // n'apparaissait nulle part et semblait absent du logiciel. La
    // réponse dit désormais toujours si la liste est tronquée, et la
    // recherche (plafonnée à 100, triée par pertinence) permet
    // d'atteindre n'importe quel compte quel que soit leur nombre.
    const limite = recherche ? 100 : 500;

    // Les correspondances exactes d'abord, puis les plus proches. On
    // réutilise les placeholders réellement attribués plus haut plutôt
    // que de supposer $1 et $2 : l'ordre des conditions peut changer.
    const ordre = recherche
      ? `(u.full_name ILIKE ${motif} OR u.client_number ILIKE ${motif}
          OR u.phone ILIKE ${motif} OR u.email ILIKE ${motif}) DESC,
         word_similarity(unaccent(${brut}), unaccent(u.full_name)) DESC,
         u.full_name`
      : 'u.full_name';

    const [liste, total, totalFiltre, employeurs] = await Promise.all([
      query(
        `SELECT ${champs}
         FROM users u
         LEFT JOIN users cb ON cb.id = u.created_by
         LEFT JOIN users ub ON ub.id = u.updated_by
         WHERE ${where}
         ORDER BY ${ordre}
         LIMIT ${limite}`,
        params
      ),
      query(`SELECT count(*)::int AS n FROM users WHERE status <> 'supprime'`),
      query(`SELECT count(*)::int AS n FROM users u WHERE ${where}`, params),
      query(
        `SELECT btrim(employer) AS employeur, count(*)::int AS nombre
         FROM users
         WHERE status <> 'supprime' AND employer IS NOT NULL AND btrim(employer) <> ''
         GROUP BY btrim(employer)
         ORDER BY btrim(employer)`
      ),
    ]);

    res.json({
      utilisateurs: liste.rows,
      total: total.rows[0].n,
      totalFiltre: totalFiltre.rows[0].n,
      employeurs: employeurs.rows,
      recherche: recherche ? q : null,
      tronque: totalFiltre.rows[0].n > liste.rows.length,
    });
  } catch (error) {
    next(error);
  }
});

const createUserSchema = z.object({
  nomComplet: z.string().min(2).max(120),
  telephone: z.string().min(8).max(20),
  email: z.string().email().optional(),
  role: z.enum(['client', 'operateur', 'superviseur', 'caissier']),
  motDePasse: z.string().min(12).optional(), // employés
  codePin: z.string().regex(/^\d{4,6}$/).optional(), // clients
  employeur: z.string().max(120).optional(),
  poste: z.string().max(120).optional(),
  // Particulier ou entreprise : c'est ce qui decide du bareme de frais
  // de tenue, 6 500 F contre 15 000 F (migration 064). Reserve aux
  // clients — la base le refuse pour un agent.
  typeClient: z.enum(['particulier', 'entreprise']).optional().default('particulier'),
  confirmerDoublon: z.boolean().optional().default(false),
});

router.post(
  '/utilisateurs',
  requirePermission('utilisateurs.gerer'),
  validate(createUserSchema),
  async (req, res, next) => {
    try {
      const b = req.body;

      // Un compte client peut être créé sans PIN : le client
      // l'active alors lui-même depuis l'application, avec son
      // numéro de téléphone et son numéro client CPG (voir
      // POST /auth/activer-compte). Le gestionnaire peut aussi lui en
      // définir un directement s'il préfère.
      if (b.role !== 'client' && (!b.motDePasse || !b.email)) {
        throw new ApiError(422, 'Un email et un mot de passe sont requis pour un compte employé.');
      }

      // Deux clients ne peuvent jamais porter exactement le même nom
      // sans que ce soit signalé — un homonyme réel doit rester
      // possible, mais seul le directeur peut le confirmer en
      // connaissance de cause, jamais un doublon créé par erreur.
      const { rows: homonymes } = await query(
        `SELECT id, full_name, client_number, role::text AS role, created_at
         FROM users WHERE lower(full_name) = lower($1)`,
        [b.nomComplet]
      );
      if (homonymes.length > 0) {
        // Depuis la 063, un employé CPG a DEUX fiches : son compte
        // d'agent pour travailler, son compte client pour être payé.
        // Créer la seconde déclenche donc cet avertissement sur sa
        // propre fiche — le message doit le dire, sinon le directeur
        // croit à un vrai doublon et renonce.
        const h = homonymes[0];
        const estUnAgent = h.role !== 'client';
        const quoi = estUnAgent
          ? `Le compte d’agent de « ${h.full_name} » (${h.role}) porte déjà ce nom.`
          : `Un compte existe déjà au nom de « ${h.full_name} »${h.client_number ? ` (${h.client_number})` : ''}.`;

        if (req.user.role !== 'directeur') {
          throw new ApiError(409, `${quoi} Seul le directeur peut confirmer un homonyme.`, 'nom_duplique');
        }
        if (!b.confirmerDoublon) {
          throw new ApiError(
            409,
            estUnAgent && b.role === 'client'
              ? `${quoi} Confirmez pour lui ouvrir un compte client — c’est ainsi qu’un employé CPG touche son salaire sur le logiciel.`
              : `${quoi} Confirmez pour créer quand même un homonyme.`,
            'confirmation_doublon_requise'
          );
        }
      }

      const pinHash = b.codePin ? await bcrypt.hash(b.codePin, 12) : null;
      const passwordHash = b.motDePasse ? await bcrypt.hash(b.motDePasse, 12) : null;

      // Le numéro client est tiré au hasard : une collision reste
      // possible (plus la base grandit, plus elle devient probable).
      // On réessaie automatiquement avec un nouveau numéro plutôt que
      // de faire échouer toute la création pour ça — un vrai doublon
      // de téléphone ou d'email, lui, doit continuer à remonter tel quel.
      const MAX_TENTATIVES = 5;
      let created;
      for (let tentative = 1; tentative <= MAX_TENTATIVES; tentative += 1) {
        const clientNumber = b.role === 'client'
          ? `CPG-${String(Math.floor(Math.random() * 900000) + 100000)}`
          : null;

        try {
          created = await withTransaction(async (client) => {
            const { rows } = await client.query(
              `INSERT INTO users (full_name, phone, email, role, employer, job_title, pin_hash, password_hash, client_number, type_client, created_by)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::client_type, $11)
               RETURNING id, full_name, role, status, client_number, type_client`,
              [
                b.nomComplet, b.telephone, b.email?.toLowerCase() ?? null, b.role,
                b.employeur ?? null, b.poste ?? null, pinHash, passwordHash, clientNumber,
                // Un agent est toujours « particulier » : la contrainte
                // type_client_reserve_aux_clients le refuserait sinon.
                b.role === 'client' ? b.typeClient : 'particulier',
                req.user.id,
              ]
            );

            // Un client sans compte ne peut rien faire : on le crée d'office.
            if (b.role === 'client') {
              await client.query('INSERT INTO accounts (user_id) VALUES ($1)', [rows[0].id]);
            }

            return rows[0];
          });
          break; // succès, pas besoin de retenter
        } catch (error) {
          const estCollisionNumeroClient = error.code === '23505' && error.constraint === 'users_client_number_key';
          if (!estCollisionNumeroClient || tentative === MAX_TENTATIVES) throw error;
          // Sinon : on boucle, avec un nouveau numéro tiré au sort.
        }
      }

      await audit(req, {
        action: 'utilisateur.cree',
        entityType: 'user',
        entityId: created.id,
        metadata: { role: b.role },
      });

      res.status(201).json(created);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /admin/utilisateurs/:id — modifie les informations d'un
 * utilisateur (nom, téléphone, poste, employeur...) — jamais le rôle
 * ni le statut, qui ont leurs propres routes dédiées avec leurs
 * propres garde-fous.
 */
const updateUserSchema = z.object({
  nomComplet: z.string().min(2).max(120).optional(),
  telephone: z.string().min(8).max(20).optional(),
  email: z.string().email().optional(),
  employeur: z.string().max(120).optional(),
  poste: z.string().max(120).optional(),
  typeClient: z.enum(['particulier', 'entreprise']).optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'Renseignez au moins un champ à modifier.' });

router.patch(
  '/utilisateurs/:id',
  requirePermission('utilisateurs.gerer'),
  validate(updateUserSchema),
  async (req, res, next) => {
    try {
      const b = req.body;
      const sets = [];
      const params = [req.params.id];
      const push = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };

      if (b.nomComplet !== undefined) push('full_name', b.nomComplet);
      if (b.telephone !== undefined) push('phone', b.telephone);
      if (b.email !== undefined) push('email', b.email.toLowerCase());
      if (b.employeur !== undefined) push('employer', b.employeur);
      if (b.poste !== undefined) push('job_title', b.poste);
      // Le type ne se change que sur un client : la contrainte
      // type_client_reserve_aux_clients refuserait « entreprise » sur
      // un agent, et le message serait obscur.
      if (b.typeClient !== undefined) {
        params.push(b.typeClient);
        sets.push(`type_client = $${params.length}::client_type`);
      }
      push('updated_by', req.user.id);

      const { rows } = await query(
        `UPDATE users SET ${sets.join(', ')} WHERE id = $1
         RETURNING id, full_name, phone, email, role, employer, job_title, type_client`,
        params
      );
      if (!rows[0]) throw new ApiError(404, 'Utilisateur introuvable.');

      await audit(req, {
        action: 'utilisateur.modifie',
        entityType: 'user',
        entityId: rows[0].id,
        metadata: { champs: Object.keys(b) },
      });

      res.json(rows[0]);
    } catch (error) {
      next(error);
    }
  }
);

router.patch(
  '/utilisateurs/:id/statut',
  requirePermission('utilisateurs.gerer'),
  validate(z.object({ statut: z.enum(['actif', 'suspendu', 'ferme']) })),
  async (req, res, next) => {
    try {
      // Se suspendre soi-même verrouillerait le back-office si c'est le
      // seul gestionnaire connecté.
      if (req.params.id === req.user.id) {
        throw new ApiError(400, 'Vous ne pouvez pas modifier votre propre statut.');
      }

      const { rows } = await query(
        'UPDATE users SET status = $2 WHERE id = $1 RETURNING id, full_name, status',
        [req.params.id, req.body.statut]
      );
      if (!rows[0]) throw new ApiError(404, 'Utilisateur introuvable.');

      // Un compte suspendu doit perdre ses sessions immédiatement, sinon
      // son jeton reste valide jusqu'à expiration.
      if (req.body.statut !== 'actif') {
        await query(
          'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
          [req.params.id]
        );
      }

      await audit(req, {
        action: 'utilisateur.statut_modifie',
        entityType: 'user',
        entityId: rows[0].id,
        metadata: { nouveauStatut: req.body.statut },
      });

      res.json(rows[0]);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /admin/utilisateurs/:id/supprimer — le gestionnaire (ou le
 * directeur) supprime un client. Jamais une vraie suppression SQL :
 * bien trop de tables référencent l'utilisateur (crédits, journal,
 * qui-a-créé-qui...). On désactive le compte et on garde un rapport
 * dédié pour le directeur, qui l'archive une fois pris connaissance.
 * Refusé net si le client a le moindre crédit actif ou en cours, ou
 * un solde non nul — pour ça, il faut d'abord régulariser la
 * situation, pas juste faire disparaître le dossier.
 */
router.post(
  '/utilisateurs/:id/supprimer',
  requirePermission('utilisateurs.gerer'),
  validate(z.object({ motif: z.string().min(5).max(500) })),
  async (req, res, next) => {
    try {
      const { rows: client } = await query(
        `SELECT u.id, u.full_name, u.client_number, u.role, b.balance
         FROM users u
         LEFT JOIN accounts a ON a.user_id = u.id
         LEFT JOIN account_balances b ON b.account_id = a.id
         WHERE u.id = $1`,
        [req.params.id]
      );
      if (!client[0]) throw new ApiError(404, 'Client introuvable.');
      if (client[0].role !== 'client') {
        throw new ApiError(422, 'Seul un compte client peut être supprimé ainsi.');
      }

      // Un crédit « annulé » ne bloque pas davantage qu'un crédit
      // « rejeté » : dans les deux cas rien n'est dû. Une annulation
      // extourne intégralement le déblocage et sa commission — c'est
      // la convention de ce logiciel, on n'efface jamais, on
      // contre-passe. Le garde-fou ne visait que 'rejete', ce qui
      // rendait impossible la suppression d'un compte créé par erreur
      // puis annulé : exactement le cas des doublons, le motif le plus
      // fréquent de suppression (ROGUE Eric, 22/10/2026).
      //
      // Tout le reste du contrôle est inchangé, et c'est lui qui
      // compte : un dossier en cours, validé ou soldé bloque toujours,
      // et le solde doit être à zéro.
      const { rows: creditsActifs } = await query(
        `SELECT reference, status FROM credit_requests
         WHERE user_id = $1 AND status NOT IN ('rejete', 'annule')`,
        [req.params.id]
      );
      if (creditsActifs.length > 0) {
        throw new ApiError(
          409,
          `Ce client a un dossier de crédit en cours (${creditsActifs[0].reference}) — la suppression n'est possible qu'après régularisation complète.`
        );
      }
      if (Number(client[0].balance ?? 0) !== 0) {
        throw new ApiError(
          409,
          `Le compte de ce client n'est pas à zéro (${client[0].balance} F) — la suppression n'est possible qu'après régularisation complète.`
        );
      }

      await withTransaction(async (tx) => {
        await tx.query(
          `UPDATE users SET status = 'supprime', updated_by = $2 WHERE id = $1`,
          [req.params.id, req.user.id]
        );
        await tx.query(
          `UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
          [req.params.id]
        );
        await tx.query(
          `INSERT INTO client_deletion_reports (client_id, client_name, client_number, motif, deleted_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [req.params.id, client[0].full_name, client[0].client_number, req.body.motif, req.user.id]
        );
      });

      await audit(req, {
        action: 'utilisateur.client_supprime',
        entityType: 'user',
        entityId: req.params.id,
        metadata: { motif: req.body.motif },
      });

      res.json({ id: req.params.id, statut: 'supprime' });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /admin/rapports-suppression — pour le directeur : chaque
 * suppression de client faite par le gestionnaire, à archiver une
 * fois prise connaissance. Non archivées d'abord.
 */
router.get('/rapports-suppression', requirePermission('audit.lire'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT r.id, r.client_name, r.client_number, r.motif, r.deleted_at, r.archived_at,
              r.restored_at,
              d.full_name AS supprime_par, a.full_name AS archive_par,
              rb.full_name AS restaure_par
       FROM client_deletion_reports r
       JOIN users d ON d.id = r.deleted_by
       LEFT JOIN users a ON a.id = r.archived_by
       LEFT JOIN users rb ON rb.id = r.restored_by
       ORDER BY r.restored_at IS NOT NULL, r.archived_at IS NOT NULL, r.deleted_at DESC`
    );
    res.json({ rapports: rows });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/rapports-suppression/:id/restaurer — réservé au
 * directeur : remet le client dans la corbeille en 'actif'.
 */
router.post(
  '/rapports-suppression/:id/restaurer',
  requirePermission('rapports_suppression.restaurer'),
  async (req, res, next) => {
    try {
      const result = await restoreDeletedClient({ reportId: req.params.id, actorId: req.user.id });
      await audit(req, {
        action: 'utilisateur.client_restaure',
        entityType: 'user',
        entityId: result.clientId,
        metadata: { rapportId: req.params.id },
      });
      res.json({ ...result, restaure: true });
    } catch (error) {
      next(error);
    }
  }
);

/** POST /admin/rapports-suppression/:id/archiver — réservé au directeur. */
router.post(
  '/rapports-suppression/:id/archiver',
  requirePermission('rapports_suppression.archiver'),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `UPDATE client_deletion_reports SET archived_by = $2, archived_at = now()
         WHERE id = $1 AND archived_at IS NULL
         RETURNING id`,
        [req.params.id, req.user.id]
      );
      if (!rows[0]) throw new ApiError(404, 'Rapport introuvable ou déjà archivé.');
      res.json({ id: rows[0].id, archive: true });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /admin/rapports-suppression-credit — pour le directeur : chaque
 * suppression d'un dossier en double validation faite par un
 * opérateur, avec son nom, la date, et le crédit concerné.
 */
router.get('/rapports-suppression-credit', requirePermission('audit.lire'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT r.id, r.credit_reference, r.client_name, r.motif, r.deleted_at, r.archived_at,
              r.restored_at, r.type, r.previous_status,
              d.full_name AS supprime_par, a.full_name AS archive_par,
              rb.full_name AS restaure_par
       FROM credit_deletion_reports r
       JOIN users d ON d.id = r.deleted_by
       LEFT JOIN users a ON a.id = r.archived_by
       LEFT JOIN users rb ON rb.id = r.restored_by
       ORDER BY r.restored_at IS NOT NULL, r.archived_at IS NOT NULL, r.deleted_at DESC`
    );
    res.json({ rapports: rows });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /admin/rapports-suppression-credit/:id/restaurer — réservé au
 * directeur : remet le dossier de crédit dans l'état d'avant
 * suppression (voir restoreDeletedCredit pour le détail des deux cas).
 */
router.post(
  '/rapports-suppression-credit/:id/restaurer',
  requirePermission('rapports_suppression.restaurer'),
  async (req, res, next) => {
    try {
      const result = await restoreDeletedCredit({ reportId: req.params.id, actorId: req.user.id });
      await audit(req, {
        action: 'credit.dossier_restaure',
        entityType: 'credit_request',
        entityId: result.creditId,
        metadata: { rapportId: req.params.id, statut: result.statut },
      });
      res.json({ ...result, restaure: true });
    } catch (error) {
      next(error);
    }
  }
);

/** POST /admin/rapports-suppression-credit/:id/archiver — réservé au directeur. */
router.post(
  '/rapports-suppression-credit/:id/archiver',
  requirePermission('rapports_suppression.archiver'),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `UPDATE credit_deletion_reports SET archived_by = $2, archived_at = now()
         WHERE id = $1 AND archived_at IS NULL
         RETURNING id`,
        [req.params.id, req.user.id]
      );
      if (!rows[0]) throw new ApiError(404, 'Rapport introuvable ou déjà archivé.');
      res.json({ id: rows[0].id, archive: true });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /admin/utilisateurs/:id/pin — définit ou remplace le code PIN
 * back-office (8 chiffres) d'un employé. Réservé au directeur : « Seul
 * le Directeur pourra modifier, supprimer ou mettre à jour un pin. »
 * Un employé ne choisit jamais son propre code — ce n'est pas un
 * self-service, c'est une attribution.
 */
router.put(
  '/utilisateurs/:id/pin',
  requirePermission('utilisateurs.gerer_pin'),
  validate(z.object({ pin: z.string().regex(/^\d{8}$/, 'Le code PIN doit contenir exactement 8 chiffres.') })),
  async (req, res, next) => {
    try {
      const { rows: existing } = await query(
        `SELECT id, role FROM users WHERE id = $1`,
        [req.params.id]
      );
      if (!existing[0]) throw new ApiError(404, 'Utilisateur introuvable.');
      if (existing[0].role === 'client') {
        throw new ApiError(422, 'Le code PIN back-office ne concerne pas les comptes clients.');
      }

      const pinHash = await bcrypt.hash(req.body.pin, 12);
      const { rows } = await query(
        `UPDATE users
         SET pin_hash = $2, pin_updated_by = $3, pin_updated_at = now(),
             failed_attempts = 0, locked_until = NULL
         WHERE id = $1
         RETURNING id, full_name, role`,
        [req.params.id, pinHash, req.user.id]
      );

      // Un nouveau PIN doit invalider les sessions ouvertes avec
      // l'ancien : sinon un vol de session en cours survit au reset.
      await query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [req.params.id]
      );

      await audit(req, {
        action: 'utilisateur.pin_defini',
        entityType: 'user',
        entityId: rows[0].id,
      });

      res.json({ id: rows[0].id, fullName: rows[0].full_name, pinBackofficeDefini: true });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * DELETE /admin/utilisateurs/:id/pin — retire le code PIN back-office
 * d'un employé (l'accès par mot de passe, s'il existe, reste inchangé).
 * Réservé au directeur, comme la définition et la mise à jour.
 */
router.delete(
  '/utilisateurs/:id/pin',
  requirePermission('utilisateurs.gerer_pin'),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `UPDATE users
         SET pin_hash = NULL, pin_updated_by = $2, pin_updated_at = now()
         WHERE id = $1 AND role <> 'client'
         RETURNING id, full_name`,
        [req.params.id, req.user.id]
      );
      if (!rows[0]) throw new ApiError(404, 'Utilisateur introuvable.');

      // Le PIN supprimé ne doit plus ouvrir de nouvelle session, mais
      // en plus il faut couper celles déjà ouvertes avec — sinon le
      // retrait reste cosmétique tant que le jeton n'a pas expiré.
      await query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [req.params.id]
      );

      await audit(req, {
        action: 'utilisateur.pin_supprime',
        entityType: 'user',
        entityId: rows[0].id,
      });

      res.json({ id: rows[0].id, fullName: rows[0].full_name, pinBackofficeDefini: false });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /admin/utilisateurs/:id/reinitialiser-pin-client — efface le PIN
 * d'un client qui l'a oublié, pour qu'il puisse en créer un nouveau
 * lui-même (voir POST /auth/activer-compte). Contrairement au PIN
 * back-office (réservé au directeur), c'est une opération courante de
 * gestion de compte client : la même permission que la création de
 * compte suffit — pas besoin du directeur pour ça.
 */
router.post(
  '/utilisateurs/:id/reinitialiser-pin-client',
  requirePermission('utilisateurs.gerer'),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `UPDATE users
         SET pin_hash = NULL
         WHERE id = $1 AND role = 'client'
         RETURNING id, full_name, client_number`,
        [req.params.id]
      );
      if (!rows[0]) throw new ApiError(404, 'Client introuvable.');

      await query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [req.params.id]
      );

      await audit(req, {
        action: 'utilisateur.pin_client_reinitialise',
        entityType: 'user',
        entityId: rows[0].id,
      });

      res.json({
        id: rows[0].id, fullName: rows[0].full_name, clientNumber: rows[0].client_number,
        pinDefini: false,
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /admin/utilisateurs/:id/reinitialiser-mot-de-passe — remet le
 * mot de passe standard de démonstration pour un employé qui a
 * changé le sien et l'a oublié. Révoque aussi ses sessions en cours,
 * comme pour le PIN client — pas de session valide qui continuerait
 * à tourner avec l'ancien mot de passe après coup.
 */
router.post(
  '/utilisateurs/:id/reinitialiser-mot-de-passe',
  requirePermission('utilisateurs.gerer'),
  async (req, res, next) => {
    try {
      const nouveauMotDePasse = 'MotDePasseDemo2026!';
      const passwordHash = await bcrypt.hash(nouveauMotDePasse, 12);

      const { rows } = await query(
        `UPDATE users
         SET password_hash = $2
         WHERE id = $1 AND role <> 'client'
         RETURNING id, full_name, email`,
        [req.params.id, passwordHash]
      );
      if (!rows[0]) throw new ApiError(404, 'Employé introuvable.');

      await query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [req.params.id]
      );

      await audit(req, {
        action: 'utilisateur.mot_de_passe_reinitialise',
        entityType: 'user',
        entityId: rows[0].id,
      });

      res.json({ id: rows[0].id, fullName: rows[0].full_name, email: rows[0].email });
    } catch (error) {
      next(error);
    }
  }
);

/* ═══════════════════════════════════════════════════════════════════
   SUPERVISION MOBILE MONEY
   ═══════════════════════════════════════════════════════════════════ */

router.get('/momo', requirePermission('momo.superviser'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT t.reference, t.operator, t.direction, t.amount, t.status,
              t.failure_reason, t.created_at, t.confirmed_at,
              u.full_name AS client, u.client_number
       FROM momo_transactions t
       JOIN users u ON u.id = t.user_id
       ORDER BY t.created_at DESC
       LIMIT 200`
    );
    res.json({ transactions: rows });
  } catch (error) {
    next(error);
  }
});

/* ═══════════════════════════════════════════════════════════════════
   STATISTIQUES
   ═══════════════════════════════════════════════════════════════════ */

router.get('/statistiques', requirePermission('statistiques.lire'), async (req, res, next) => {
  try {
    const [kpis, parMois, segments] = await Promise.all([
      query(`
        SELECT
          count(*) FILTER (WHERE status = 'approuve') AS credits_actifs,

          -- ENCOURS = CE QUI RESTE A RECOUVRER, pas ce qui a ete accorde.
          --
          -- La somme des capitaux accordes ne baisse jamais : un client
          -- qui rembourse ne la fait pas bouger d'un franc. Au
          -- 13/11/2026 elle affichait 35 875 001 F quand 26 272 987 F
          -- restaient reellement dus — 9 602 014 F deja encaisses que
          -- l'indicateur continuait de compter comme encours.
          --
          -- On somme donc les echeances NON PAYEES des credits en
          -- cours : c'est l'encours au sens ou la direction l'entend,
          -- et il baisse a chaque prelevement.
          COALESCE((
            SELECT sum(i.amount)
            FROM installments i
            JOIN credit_requests c2 ON c2.id = i.credit_id
            WHERE c2.status = 'approuve' AND i.status <> 'payee'
          ), 0) AS encours_total,

          -- Le capital accorde reste disponible a cote : il dit le
          -- volume d'activite, quand l'encours dit le risque porte.
          COALESCE(sum(amount) FILTER (WHERE status = 'approuve'), 0) AS capital_accorde,

          count(*) FILTER (WHERE status IN ('en_verification', 'valide_niveau1')) AS en_attente,

          -- L'ANGLE MORT, ferme le 13/11/2026.
          --
          -- Un dossier valide en commission quitte « en attente » sans
          -- entrer dans « credits actifs » : entre la signature du
          -- directeur et le deblocage, il n'apparaissait nulle part.
          -- Le 13/11/2026, 24 dossiers et 6 475 000 F etaient ainsi
          -- invisibles le lendemain meme de leur validation.
          count(*) FILTER (WHERE status IN ('valide_commission', 'valide_double')) AS valides_en_attente,
          COALESCE(sum(amount) FILTER (WHERE status IN ('valide_commission', 'valide_double')), 0)
            AS valides_en_attente_montant
        FROM credit_requests
      `),
      query(`
        SELECT to_char(date_trunc('month', approved_at), 'YYYY-MM') AS mois,
               count(*) AS credits
        FROM credit_requests
        WHERE status = 'approuve' AND approved_at > now() - interval '6 months'
        GROUP BY 1 ORDER BY 1
      `),
      query(`
        SELECT COALESCE(employer, 'Autres') AS segment, count(*) AS clients
        FROM users WHERE role = 'client'
        GROUP BY 1 ORDER BY 2 DESC LIMIT 6
      `),
    ]);

    const { rows: retards } = await query(`
      SELECT count(*) AS en_retard FROM installments
      WHERE status <> 'payee' AND due_date < CURRENT_DATE
    `);

    res.json({
      kpis: { ...kpis.rows[0], echeances_en_retard: Number(retards[0].en_retard) },
      creditsParMois: parMois.rows,
      segments: segments.rows,
    });
  } catch (error) {
    next(error);
  }
});

/* ═══════════════════════════════════════════════════════════════════
   JOURNAL D'AUDIT — consultation seule, jamais de suppression
   ═══════════════════════════════════════════════════════════════════ */

router.get('/audit', requirePermission('audit.lire'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.metadata, a.ip_address, a.created_at,
              u.full_name AS acteur, a.actor_role
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC
       LIMIT 200`
    );
    res.json({ entrees: rows });
  } catch (error) {
    next(error);
  }
});

/* ═══════════════════════════════════════════════════════════════════
   MESSAGERIE INTERNE — canal d'équipe, ou message ciblé à une personne
   ═══════════════════════════════════════════════════════════════════ */

/**
 * GET /admin/personnel — liste du personnel pour la messagerie, avec
 * présence en ligne (actif dans les deux dernières minutes). Exclut
 * la personne connectée : elle n'a pas besoin de se voir dans sa
 * propre liste de contacts.
 */
router.get('/personnel', requirePermission('messagerie_interne.acceder'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, full_name, role,
              (last_active_at IS NOT NULL AND last_active_at > now() - interval '2 minutes') AS en_ligne
       FROM users
       WHERE role <> 'client' AND status = 'actif' AND id <> $1
       ORDER BY en_ligne DESC, full_name`,
      [req.user.id]
    );
    res.json({ personnel: rows });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /admin/messages-internes?avec=<userId> — sans le paramètre,
 * les 100 derniers messages du canal d'équipe. Avec, les 100 derniers
 * messages du fil privé entre la personne connectée et ce
 * destinataire précis — jamais mélangés entre eux.
 */
/**
 * GET /admin/notifications — à la connexion (et rafraîchi ensuite),
 * les tâches en attente propres au rôle connecté et le nombre de
 * messages internes non lus. Toute personne authentifiée y a accès :
 * chaque tâche est déjà filtrée par rôle côté service, donc un rôle
 * sans file d'attente reçoit simplement un tableau vide.
 */
router.get('/notifications', async (req, res, next) => {
  try {
    const notifications = await fetchNotifications({ actorId: req.user.id, role: req.user.role });
    res.json(notifications);
  } catch (error) {
    next(error);
  }
});

router.get('/messages-internes', requirePermission('messagerie_interne.acceder'), async (req, res, next) => {
  try {
    const avec = req.query.avec ? String(req.query.avec) : null;

    // Ouvrir la messagerie (quel que soit le fil) vaut lecture : la
    // pastille de notification ne doit pas rester allumée pour un
    // message que l'agent vient de voir défiler à l'écran.
    await markMessagesInternesVus(req.user.id);

    const { rows } = await query(
      avec
        ? `SELECT m.id, m.body, m.created_at, m.sender_id, m.recipient_id,
                  u.full_name AS expediteur, u.role AS expediteur_role
           FROM staff_messages m
           JOIN users u ON u.id = m.sender_id
           WHERE (m.sender_id = $1 AND m.recipient_id = $2)
              OR (m.sender_id = $2 AND m.recipient_id = $1)
           ORDER BY m.created_at DESC
           LIMIT 100`
        : `SELECT m.id, m.body, m.created_at, m.sender_id, m.recipient_id,
                  u.full_name AS expediteur, u.role AS expediteur_role
           FROM staff_messages m
           JOIN users u ON u.id = m.sender_id
           WHERE m.recipient_id IS NULL
           ORDER BY m.created_at DESC
           LIMIT 100`,
      avec ? [req.user.id, avec] : []
    );
    res.json({ messages: rows.reverse() });
  } catch (error) {
    next(error);
  }
});

router.post(
  '/messages-internes',
  requirePermission('messagerie_interne.acceder'),
  validate(z.object({
    body: z.string().min(1).max(2000),
    recipientId: z.string().uuid().optional(),
  })),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `INSERT INTO staff_messages (sender_id, recipient_id, body) VALUES ($1, $2, $3)
         RETURNING id, body, created_at, sender_id, recipient_id`,
        [req.user.id, req.body.recipientId ?? null, req.body.body]
      );

      res.status(201).json({ ...rows[0], expediteur: req.user.full_name, expediteur_role: req.user.role });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
