/**
 * ═══════════════════════════════════════════════════════════════════
 *  UN DOUBLON SUPPRIMÉ N'EST PAS UNE AMBIGUÏTÉ
 * ═══════════════════════════════════════════════════════════════════
 *
 * 04/12/2026, paie de GROA. Le salaire de ROGUE Eric — 564 501 F — est
 * ressorti en « nom ambigu ». Il a bien deux fiches au même nom : la
 * vivante (CPG-267253, trois paies, un crédit en cours) et un doublon
 * créé deux jours plus tard (CPG-966515), que l'agence avait déjà
 * marqué `supprime`.
 *
 * Le rapprochement par nom ignorait le statut. Il voyait donc deux
 * candidats et refusait de choisir — redemandant à l'agence une
 * décision qu'elle avait déjà prise, et laissant un agent impayé.
 *
 * Deux règles tenues ici :
 *   1. une fiche supprimée ne concourt pas au rapprochement par nom ;
 *   2. mais un NUMÉRO qui désigne une fiche supprimée ne crédite pas
 *      en silence — il est écarté avec un motif qui le dit.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestServer, stopTestServer, api, loginStaff, hasTestDatabase,
} from '../helpers/testServer.js';
import { query } from '../../src/db/index.js';

let operateurToken;
let gestionnaireToken;
let directeurToken;
let nomPartage;
let telVivante;
let numeroSupprimee;
const PERIODE = '2026-07';
const EMPLOYEUR = `TestDoublon${Date.now()}`;

// Les numéros de téléphone doivent être distincts d'un test à l'autre :
// un compteur, pas une longueur de nom — deux fiches homonymes
// produiraient sinon le même numéro et la création échouerait.
let n = 0;
const tel = () => `+24108${String(Date.now()).slice(-4)}${String(n++).padStart(2, '0')}`;

// On relit la fiche par son téléphone plutôt que de dépendre de la
// forme du corps renvoyé par la route : le numéro est l'identifiant
// qu'on vient d'imposer, il ne peut pas se tromper.
const creerClient = async (nom, token) => {
  const telephone = tel();
  const { status, body } = await api('/v1/admin/utilisateurs', {
    method: 'POST', token: token ?? gestionnaireToken,
    body: { nomComplet: nom, telephone, role: 'client', codePin: '1234', confirmerDoublon: true },
  });
  assert.ok(
    status === 200 || status === 201,
    `creation de « ${nom} » refusee (${status}) : ${JSON.stringify(body).slice(0, 200)}`
  );
  const { rows } = await query(
    `SELECT id, client_number FROM users WHERE phone = $1`, [telephone]
  );
  assert.equal(rows.length, 1, `fiche introuvable apres creation pour ${telephone}`);
  return { telephone, id: rows[0].id, clientNumber: rows[0].client_number };
};

before(async () => {
  await startTestServer();
  if (!hasTestDatabase()) return;
  operateurToken = await loginStaff('operateur');
  gestionnaireToken = await loginStaff('gestionnaire');
  // Seul le directeur peut confirmer un homonyme : c'est lui qui crée le doublon.
  directeurToken = await loginStaff('directeur');

  nomPartage = `Doublon Teste ${Date.now()}`;

  const vivante = await creerClient(nomPartage);
  telVivante = vivante.telephone;

  // Le doublon : même nom, créé ensuite, puis retiré du service —
  // exactement la situation de ROGUE Eric.
  const doublon = await creerClient(nomPartage, directeurToken);
  await query(`UPDATE users SET status = 'supprime' WHERE id = $1`, [doublon.id]);
  numeroSupprimee = doublon.clientNumber;
});

after(async () => {
  await stopTestServer();
});

const crediter = (lignes) => api('/v1/admin/operations/salaires', {
  method: 'POST', token: operateurToken,
  body: { lignes, employeur: EMPLOYEUR, periode: PERIODE },
});

describe(
  'Import de paie — fiche supprimée',
  { skip: !hasTestDatabase() && 'DATABASE_URL ne pointe pas vers une base de test' },
  () => {
    test('le nom se résout sur la fiche vivante, malgré le doublon supprimé', async () => {
      const { status, body } = await crediter([{ identifiant: nomPartage, montant: 564501 }]);
      assert.equal(status, 201);

      const ambigu = (body.rejets ?? body.notFound ?? [])
        .find((x) => x.motif === 'nom_ambigu');
      assert.equal(
        ambigu, undefined,
        'deux fiches dont une supprimée ne sont pas une ambiguïté : '
        + 'le doublon a déjà été tranché par l’agence'
      );

      const { rows } = await query(
        `SELECT l.amount::bigint AS montant FROM ledger_entries l
         JOIN accounts a ON a.id = l.account_id
         JOIN users u ON u.id = a.user_id
         WHERE u.phone = $1 AND l.type = 'salaire'`,
        [telVivante]
      );
      assert.equal(rows.length, 1, 'c’est la fiche vivante qui doit être créditée');
      assert.equal(Number(rows[0].montant), 564501);
    });

    test('un numéro qui désigne une fiche supprimée est écarté, pas crédité', async () => {
      const { status, body } = await crediter([{ identifiant: numeroSupprimee, montant: 120000 }]);
      assert.equal(status, 201);

      const rejet = (body.rejets ?? body.notFound ?? [])
        .find((x) => x.identifiant === numeroSupprimee);
      assert.ok(rejet, 'la ligne doit être écartée, et retrouvable');
      assert.equal(
        rejet.motif, 'fiche_supprime',
        'le motif doit dire la vérité : le compte a été retiré du service, '
        + 'ce n’est ni un inconnu ni une ambiguïté'
      );
      assert.equal(Number(rejet.montant), 120000);
    });
  }
);
