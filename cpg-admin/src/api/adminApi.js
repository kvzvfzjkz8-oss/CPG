/**
 * ─────────────────────────────────────────────────────────────────────
 *  API BACK-OFFICE — entièrement branchée sur le vrai serveur cpg-api
 * ─────────────────────────────────────────────────────────────────────
 *
 * Chaque fonction ci-dessous appelle réellement le backend en ligne
 * (voir API_BASE_URL dans src/api/client.js). Les chemins et formats
 * ont été vérifiés directement contre le code source des routes
 * (cpg-api/src/routes/*.routes.js) au moment de l'écriture.
 */

import { apiRequest, apiRequestBlob } from './client.js';

export { API_BASE_URL } from './client.js';

/**
 * ─────────────────────────────────────────────────────────────────────
 *  CYCLE DE VIE D'UN CRÉDIT
 * ─────────────────────────────────────────────────────────────────────
 */

/** Demandes de crédit, éventuellement filtrées par statut. */
export async function fetchCreditRequests(statut, limite = 500) {
  const params = new URLSearchParams();
  if (statut) params.set('statut', statut);
  params.set('limite', limite);
  const { credits } = await apiRequest(`/v1/admin/credits?${params.toString()}`);
  return credits;
}

/** Trouve le crédit actif (approuvé) d'un client, s'il en a un. */
export async function fetchCreditApprouvePourClient(clientNumber) {
  const { credits } = await apiRequest('/v1/admin/credits?statut=approuve&limite=100');
  return credits.find((c) => c.client_number === clientNumber) ?? null;
}

/** Télécharge le contrat de prêt (PDF) d'un crédit approuvé. */
export async function ouvrirContratCredit(creditId, reference) {
  const blob = await apiRequestBlob(`/v1/admin/credits/${creditId}/contrat`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Contrat-${reference ?? creditId}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Télécharge le brouillard de caisse (PDF) d'une caissière pour un jour donné. */
export async function ouvrirBrouillardCaisse(caissierId, date, nomCaissiere) {
  const blob = await apiRequestBlob(`/v1/caisse/brouillard?caissierId=${caissierId}&date=${date}`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Brouillard-${nomCaissiere}-${date}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Télécharge le justificatif joint à une demande de caisse. */
export async function ouvrirJustificatifCaisse(operationId) {
  const blob = await apiRequestBlob(`/v1/caisse/operations/${operationId}/justificatif`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Justificatif-${operationId}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Dossier complet, avec pièces justificatives et échéancier. */
export async function fetchCreditDetail(creditId) {
  return apiRequest(`/v1/admin/credits/${creditId}`);
}

/** Validation de premier niveau par un opérateur de crédit. */
export async function validateLevel1(requestId) {
  return apiRequest(`/v1/admin/credits/${requestId}/valider-niveau1`, { method: 'POST' });
}

/**
 * Approbation finale — réservée au directeur depuis l'introduction du
 * comité de crédit. N'agit que sur un dossier déjà passé par la
 * commission puis la double validation de l'opérateur.
 */
export async function approveCredit(requestId) {
  return apiRequest(`/v1/admin/credits/${requestId}/approuver`, { method: 'POST' });
}

/** Suppression d'un crédit actif créé en excès — réservé au directeur, extourne le déblocage et les frais. */
export async function supprimerCreditActif(creditId, motif) {
  return apiRequest(`/v1/admin/operations/credits/${creditId}/supprimer`, { method: 'POST', body: { motif } });
}

/** Suppression directe d'un dossier en double validation — réservée au directeur (lui-même confirme). */
export async function supprimerCreditDoubleValidation(creditId, motif) {
  return apiRequest(`/v1/admin/operations/credits/${creditId}/supprimer-double-validation`, { method: 'POST', body: { motif } });
}

/** L'opérateur propose la suppression d'un dossier en double validation — n'est effective qu'après confirmation du directeur. */
export async function proposerSuppressionCreditDoubleValidation(creditId, motif) {
  return apiRequest(`/v1/admin/operations/credits/${creditId}/proposer-suppression-double-validation`, { method: 'POST', body: { motif } });
}

/** Demandes de suppression de crédit (double validation) en attente d'arbitrage du directeur. */
export async function fetchPendingCreditDeletionRequests() {
  const { demandes } = await apiRequest('/v1/admin/operations/suppressions-double-validation');
  return demandes;
}

/** Le directeur confirme ou rejette une demande de suppression de crédit posée par l'opérateur. */
export async function deciderSuppressionCreditDoubleValidation(requestId, approuver, note) {
  return apiRequest(`/v1/admin/operations/suppressions-double-validation/${requestId}/decider`, {
    method: 'POST',
    body: { approuver, note },
  });
}

/** Suppression directe d'un point (difficulté/exceptionnelle) par le directeur, à n'importe quel stade de validation — pas de confirmation requise. */
export async function supprimerCommissionItemDoubleValidation(itemId, motif) {
  return apiRequest(`/v1/admin/commission/items/${itemId}/supprimer-double-validation`, { method: 'POST', body: { motif } });
}

/** L'opérateur propose la suppression d'un point (difficulté/exceptionnelle) en double validation — n'est effective qu'après confirmation du directeur. */
export async function proposerSuppressionCommissionItemDoubleValidation(itemId, motif) {
  return apiRequest(`/v1/admin/commission/items/${itemId}/proposer-suppression-double-validation`, { method: 'POST', body: { motif } });
}

/** Demandes de suppression d'un point de commission (double validation) en attente d'arbitrage du directeur. */
export async function fetchPendingCommissionItemDeletionRequests() {
  const { demandes } = await apiRequest('/v1/admin/commission/suppressions-double-validation-items');
  return demandes;
}

/** Le directeur confirme ou rejette une demande de suppression d'un point de commission posée par l'opérateur. */
export async function deciderSuppressionCommissionItemDoubleValidation(requestId, approuver, note) {
  return apiRequest(`/v1/admin/commission/suppressions-double-validation-items/${requestId}/decider`, {
    method: 'POST',
    body: { approuver, note },
  });
}

/** Rapports de suppression de crédit (double validation), pour le directeur. */
export async function fetchRapportsSuppressionCredit() {
  const { rapports } = await apiRequest('/v1/admin/rapports-suppression-credit');
  return rapports;
}

export async function archiverRapportSuppressionCredit(rapportId) {
  return apiRequest(`/v1/admin/rapports-suppression-credit/${rapportId}/archiver`, { method: 'POST' });
}

/** Corbeille : restaure un crédit supprimé (Directeur uniquement). */
export async function restaurerRapportSuppressionCredit(rapportId) {
  return apiRequest(`/v1/admin/rapports-suppression-credit/${rapportId}/restaurer`, { method: 'POST' });
}

/** Suspend temporairement un crédit actif (Gestionnaire ou Directeur) — réversible. */
export async function suspendreCreditActif(creditId, motif) {
  return apiRequest(`/v1/admin/operations/credits/${creditId}/suspendre`, { method: 'POST', body: { motif } });
}

/** Lève une suspension. */
export async function reactiverCreditSuspendu(creditId) {
  return apiRequest(`/v1/admin/operations/credits/${creditId}/reactiver`, { method: 'POST' });
}

/** Rejet d'une demande, avec motif transmis au client. */
export async function rejectCredit(requestId, motif = '') {
  return apiRequest(`/v1/admin/credits/${requestId}/rejeter`, { method: 'POST', body: { motif } });
}

/**
 * ─────────────────────────────────────────────────────────────────────
 *  UTILISATEURS — Superviseur et Directeur
 * ─────────────────────────────────────────────────────────────────────
 */

/** Liste des utilisateurs (employés et clients). */
export async function fetchUsers() {
  const { utilisateurs } = await apiRequest('/v1/admin/utilisateurs');
  return utilisateurs;
}

/**
 * Recherche d'utilisateurs — la même chose, mais en gardant l'enveloppe
 * complète : le nombre total de comptes et l'indication que la liste
 * est tronquée. Sans recherche, le serveur ne renvoie que les 200
 * premiers noms, et l'écran doit pouvoir le dire franchement plutôt
 * que de laisser croire qu'il affiche tout.
 *
 * La recherche est tolérante aux fautes de frappe et porte aussi sur le
 * numéro client, le téléphone, l'e-mail et l'employeur.
 */
export async function rechercherUtilisateurs({ q, employeur, role, statut } = {}) {
  const p = new URLSearchParams();
  if (q && q.trim().length >= 2) p.set('q', q.trim());
  if (employeur) p.set('employeur', employeur);
  if (role) p.set('role', role);
  if (statut) p.set('statut', statut);
  const suffixe = p.toString() ? `?${p}` : '';
  return apiRequest(`/v1/admin/utilisateurs${suffixe}`);
}

/** Situation du compte en PDF : solde, crédits en cours et échéances restantes, sur une page. */
export async function imprimerSituationClient(clientId, clientNumber) {
  const blob = await apiRequestBlob(`/v1/admin/clients/${clientId}/situation/pdf`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Situation-${clientNumber ?? clientId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Relevé d'identité du compte, en PDF.
 *
 * Ce n'est pas un RIB bancaire — CPG n'a pas de code banque — mais
 * l'identité du compte : nom du titulaire et numéro CPG, pour qu'un
 * employeur ou un tiers sache où verser. Le document le dit lui-même.
 */
export async function imprimerRibClient(clientId, clientNumber) {
  const blob = await apiRequestBlob(`/v1/admin/clients/${clientId}/rib`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `RIB-${clientNumber ?? clientId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Fiche complète d'un client : ses informations et l'historique de tous ses crédits. */
export async function fetchClientDetail(clientId) {
  return apiRequest(`/v1/admin/clients/${clientId}`);
}

/** Historique complet des transactions d'un client — pour la caissière au guichet. */
export async function fetchHistoriqueClient(clientId) {
  return apiRequest(`/v1/caisse/clients/${clientId}/transactions`);
}

/** Ouvre (et imprime) l'historique des transactions d'un client en PDF. */
export async function imprimerHistoriqueClient(clientId, clientNumber) {
  const blob = await apiRequestBlob(`/v1/caisse/clients/${clientId}/transactions/pdf`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Historique-${clientNumber ?? clientId}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Création d'un compte employé ou client. */
export async function createUser({ nomComplet, telephone, email, role, motDePasse, codePin, employeur, poste, typeClient, confirmerDoublon }) {
  return apiRequest('/v1/admin/utilisateurs', {
    method: 'POST',
    body: {
      nomComplet, telephone, role,
      // Les champs optionnels ne doivent jamais partir en chaîne
      // vide : la validation du serveur les refuserait (format email,
      // longueur minimale, 4-6 chiffres...). Un client créé sans PIN
      // pourra l'activer lui-même depuis l'app avec son numéro client.
      ...(email ? { email } : {}),
      ...(motDePasse ? { motDePasse } : {}),
      ...(codePin ? { codePin } : {}),
      ...(employeur ? { employeur } : {}),
      ...(poste ? { poste } : {}),
      // Particulier ou entreprise : decide du bareme de frais de tenue.
      ...(typeClient ? { typeClient } : {}),
      ...(confirmerDoublon ? { confirmerDoublon } : {}),
    },
  });
}

/** Suspension ou réactivation d'un compte. */
export async function setUserStatus(userId, statut) {
  return apiRequest(`/v1/admin/utilisateurs/${userId}/statut`, { method: 'PATCH', body: { statut } });
}

/** Modifie les informations d'un utilisateur (nom, téléphone, poste, employeur...). */
export async function updateUser(userId, { nomComplet, telephone, email, poste, employeur, typeClient }) {
  return apiRequest(`/v1/admin/utilisateurs/${userId}`, {
    method: 'PATCH',
    body: {
      ...(nomComplet ? { nomComplet } : {}),
      ...(telephone ? { telephone } : {}),
      ...(email ? { email } : {}),
      ...(poste ? { poste } : {}),
      ...(employeur ? { employeur } : {}),
      ...(typeClient ? { typeClient } : {}),
    },
  });
}

/**
 * Efface le PIN d'un client qui l'a oublié — il pourra en recréer un
 * lui-même depuis l'app, avec son numéro client. Accessible au
 * gestionnaire (pas besoin du directeur, contrairement au PIN
 * back-office).
 */
export async function resetClientPin(userId) {
  return apiRequest(`/v1/admin/utilisateurs/${userId}/reinitialiser-pin-client`, { method: 'POST' });
}

/** Supprime (désactive) un client — refusé s'il a un crédit en cours ou un solde non nul. */
export async function supprimerClient(userId, motif) {
  return apiRequest(`/v1/admin/utilisateurs/${userId}/supprimer`, { method: 'POST', body: { motif } });
}

/** Rapports de suppression de client, pour le directeur. */
export async function fetchRapportsSuppression() {
  const { rapports } = await apiRequest('/v1/admin/rapports-suppression');
  return rapports;
}

export async function archiverRapportSuppression(rapportId) {
  return apiRequest(`/v1/admin/rapports-suppression/${rapportId}/archiver`, { method: 'POST' });
}

/** Corbeille : restaure un client supprimé (Directeur uniquement). */
export async function restaurerRapportSuppression(rapportId) {
  return apiRequest(`/v1/admin/rapports-suppression/${rapportId}/restaurer`, { method: 'POST' });
}

/**
 * Code PIN back-office — réservé au directeur (« Seul le Directeur
 * pourra modifier, supprimer ou mettre à jour un pin »).
 */
export async function setBackofficePin(userId, pin) {
  return apiRequest(`/v1/admin/utilisateurs/${userId}/pin`, { method: 'PUT', body: { pin } });
}

export async function removeBackofficePin(userId) {
  return apiRequest(`/v1/admin/utilisateurs/${userId}/pin`, { method: 'DELETE' });
}

/**
 * ─────────────────────────────────────────────────────────────────────
 *  MOBILE MONEY — supervision
 * ─────────────────────────────────────────────────────────────────────
 */

/** Journal des transactions Mobile Money, pour supervision. */
export async function fetchMomoTransactions() {
  const { transactions } = await apiRequest('/v1/admin/momo');
  return transactions;
}

/**
 * ─────────────────────────────────────────────────────────────────────
 *  MESSAGERIE — Opérateur
 * ─────────────────────────────────────────────────────────────────────
 */

export async function fetchConversations() {
  const { conversations } = await apiRequest('/v1/admin/conversations');
  return conversations;
}

/** Historique complet des messages d'une conversation. */
export async function fetchConversationMessages(conversationId) {
  const { messages } = await apiRequest(`/v1/admin/conversations/${conversationId}/messages`);
  return messages;
}

/** Réponse d'un conseiller dans la messagerie client. */
export async function sendAdvisorReply(conversationId, text) {
  return apiRequest(`/v1/admin/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: { texte: text },
  });
}

/**
 * ─────────────────────────────────────────────────────────────────────
 *  STATISTIQUES — vue d'ensemble
 * ─────────────────────────────────────────────────────────────────────
 */

export async function fetchStatistics() {
  return apiRequest('/v1/admin/statistiques');
}

/**
 * ─────────────────────────────────────────────────────────────────────
 *  CATALOGUE — produits de crédit, services annexes, plafonds
 * ─────────────────────────────────────────────────────────────────────
 *
 * Le gestionnaire crée et ajuste dans sa marge déléguée ; le directeur
 * active, tranche les propositions hors marge et gère seul les
 * plafonds. Le serveur revérifie chaque permission indépendamment de
 * ce que montre l'écran — voir src/auth/roles.js.
 */

/** Catalogue complet des produits de crédit, brouillons inclus. */
export async function fetchProducts() {
  const { produits } = await apiRequest('/v1/admin/catalogue/produits');
  return produits;
}

/** Simulation pure, sans enregistrement — pour expliquer des mensualités à un client. */
export async function simulateCredit({ produitId, montant, duree }) {
  return apiRequest('/v1/client/credits/simulation', {
    method: 'POST',
    body: { produitId, montant, duree },
  });
}

/** Historique des barèmes d'un produit (versionnement, jamais écrasé). */
export async function fetchProductHistory(productId) {
  const { versions } = await apiRequest(`/v1/admin/catalogue/produits/${productId}/historique`);
  return versions;
}

/** Création d'un produit — toujours en brouillon, à activer ensuite. */
export async function createProduct({ code, nom, description, bareme }) {
  return apiRequest('/v1/admin/catalogue/produits', {
    method: 'POST',
    body: { code, nom, description, bareme },
  });
}

/**
 * Ajustement du barème d'un produit. Le serveur décide seul si le
 * changement s'applique immédiatement (dans la marge déléguée, ou
 * émanant du directeur) ou s'il devient une proposition en attente —
 * la réponse contient `statut: 'applique' | 'a_valider'`.
 */
export async function adjustProductRate(productId, { bareme, motif }) {
  return apiRequest(`/v1/admin/catalogue/produits/${productId}/bareme`, {
    method: 'PUT',
    body: { bareme, motif },
  });
}

/** Activation, suspension ou archivage d'un produit — réservé au directeur. */
export async function setProductStatus(productId, statut) {
  return apiRequest(`/v1/admin/catalogue/produits/${productId}/statut`, { method: 'PATCH', body: { statut } });
}

/** Services annexes et agios : mêmes règles que les produits de crédit. */
export async function fetchFees() {
  const { services } = await apiRequest('/v1/admin/catalogue/services');
  return services;
}

export async function fetchFeeHistory(feeId) {
  const { versions } = await apiRequest(`/v1/admin/catalogue/services/${feeId}/historique`);
  return versions;
}

export async function createFee({ code, nom, description, basis, triggerOn, bareme }) {
  return apiRequest('/v1/admin/catalogue/services', {
    method: 'POST',
    body: { code, nom, description, basis, triggerOn, bareme },
  });
}

export async function adjustFeeRate(feeId, { bareme, motif }) {
  return apiRequest(`/v1/admin/catalogue/services/${feeId}/bareme`, { method: 'PUT', body: { bareme, motif } });
}

export async function setFeeStatus(feeId, statut) {
  return apiRequest(`/v1/admin/catalogue/services/${feeId}/statut`, { method: 'PATCH', body: { statut } });
}

/** Lancement du prélèvement des agios sur une période donnée. */
export async function runAgiosBatch(debut, fin) {
  return apiRequest('/v1/admin/catalogue/agios/executer', { method: 'POST', body: { debut, fin } });
}

/** Frais et agios déjà prélevés, pour contrôle. */
export async function fetchAppliedFees() {
  const { operations } = await apiRequest('/v1/admin/catalogue/frais-preleves');
  return operations;
}

/** Le "compte agios" — total cumulé de tous les agios jamais prélevés, tous clients confondus. */
export async function fetchCompteAgios() {
  return apiRequest('/v1/admin/catalogue/agios/compte');
}

/** Lancement du prélèvement des frais de tenue de compte sur une période donnée. */
export async function runTenueCompteBatch(debut, fin) {
  return apiRequest('/v1/admin/catalogue/tenue-compte/executer', { method: 'POST', body: { debut, fin } });
}

/** Le "compte frais de tenue" — total cumulé, tous clients confondus. */
export async function fetchCompteTenue() {
  return apiRequest('/v1/admin/catalogue/tenue-compte/compte');
}

/**
 * Demandes de changement de barème hors marge déléguée, en attente
 * de l'arbitrage du directeur.
 */
export async function fetchChangeRequests() {
  const { changements } = await apiRequest('/v1/admin/catalogue/changements');
  return changements;
}

/** Décision du directeur : approuver applique le barème proposé, sinon il est écarté. */
export async function decideChangeRequest(requestId, approuver, note = '') {
  return apiRequest(`/v1/admin/catalogue/changements/${requestId}/decider`, {
    method: 'POST',
    body: { approuver, note },
  });
}

/**
 * Plafonds réglementaires. Garde-fou contre l'erreur de saisie sur un
 * taux : personne, pas même le directeur, ne les dépasse — le serveur
 * l'impose de toute façon, cet écran ne fait qu'en donner la maîtrise
 * à qui en a l'autorité.
 */
export async function fetchCeilings() {
  const { plafonds } = await apiRequest('/v1/admin/catalogue/plafonds');
  return plafonds;
}

export async function updateCeiling(scope, maxRate, note = '') {
  return apiRequest(`/v1/admin/catalogue/plafonds/${scope}`, {
    method: 'PUT',
    body: { maxRate, note },
  });
}

/**
 * ─────────────────────────────────────────────────────────────────────
 *  OPÉRATIONS MENSUELLES — paie des agents, vérification, corrections
 * ─────────────────────────────────────────────────────────────────────
 *
 * Les agios et les échéances de crédit sont prélevés automatiquement
 * (tâche planifiée côté API : chaque jour pour les échéances, le 30 du
 * mois pour les agios). L'opérateur crédite la paie, vérifie ce que le
 * logiciel a fait tout seul, et corrige au besoin.
 */

/**
 * Étape 1/2 : aperçu du fichier de paie — ne crédite rien. Montre qui
 * serait crédité, qui est introuvable, et les lignes mal formées, pour
 * validation avant tout mouvement d'argent.
 */
export async function previewSalaryImport(file, employeur, periode) {
  const formData = new FormData();
  formData.append('fichier', file);
  formData.append('employeur', employeur);
  formData.append('periode', periode);
  return apiRequest('/v1/admin/operations/salaires/apercu', { method: 'POST', body: formData, isFormData: true });
}

/** Caissières actives, pour désigner qui servira une remise au guichet. */
export async function fetchCaissieresPourRetrait() {
  return apiRequest('/v1/admin/operations/caissieres');
}

/**
 * Retrait ponctuel sur le compte d'un client, soumis au directeur.
 * `destination` vaut 'cpg' (la somme revient à l'entreprise) ou
 * 'client' (elle lui est remise au guichet, par la caissière désignée).
 */
export async function demanderRetraitPonctuel({ clientId, montant, motif, destination, caissierId }) {
  return apiRequest('/v1/admin/operations/retraits-ponctuels', {
    method: 'POST',
    body: { clientId, montant, motif, destination, ...(caissierId ? { caissierId } : {}) },
  });
}

/**
 * Opératrice : demande un VERSEMENT ponctuel sur le compte d'un client.
 * Symétrique du retrait — rien n'est crédité avant la validation du
 * directeur.
 */
export async function demanderVersementPonctuel({ clientId, montant, motif }) {
  return apiRequest('/v1/admin/operations/versements-ponctuels', {
    method: 'POST', body: { clientId, montant, motif },
  });
}

/**
 * Opérateur : l'historique de ses propres opérations ponctuelles —
 * versements, retraits et rattrapages de frais — avec le sort de
 * chacune (en attente, validée, rejetée). Filtre optionnel par statut.
 */
export async function fetchMesOperationsPonctuelles({ statut } = {}) {
  const q = statut ? `?statut=${encodeURIComponent(statut)}` : '';
  return apiRequest(`/v1/admin/operations/mes-ponctuelles${q}`);
}

/**
 * Recherche un client pour consulter ses crédits — ouverte à
 * l'opérateur, au gestionnaire et au directeur (permission demandes.lire).
 */
export async function rechercherClientsPourCredits(q) {
  const t = String(q ?? '').trim();
  if (t.length < 2) return { resultats: [] };
  return apiRequest(`/v1/admin/credits-client/rechercher?q=${encodeURIComponent(t)}`);
}

/**
 * Tous les crédits d'un client — passés et présents — avec leur
 * échéancier. Lecture seule, pour les trois rôles du back-office.
 */
export async function fetchCreditsDuClient(clientId) {
  return apiRequest(`/v1/admin/credits-client?clientId=${encodeURIComponent(clientId)}`);
}

/**
 * Rattrapage d'un frais de tenue ou d'agios oublié par le prélèvement
 * automatique du 25, sur un client et un mois précis.
 *
 * Le montant n'est jamais saisi : l'aperçu le calcule depuis le barème
 * en vigueur et dit si le mois a déjà été réglé. Comme pour un retrait
 * ponctuel, la demande attend la validation du directeur.
 */
export async function apercuFraisPonctuel({ clientId, nature, periode }) {
  return apiRequest('/v1/admin/operations/frais-ponctuels/apercu', {
    method: 'POST',
    body: { clientId, nature, periode },
  });
}

export async function demanderFraisPonctuel({ clientId, nature, periode, motif }) {
  return apiRequest('/v1/admin/operations/frais-ponctuels', {
    method: 'POST',
    body: { clientId, nature, periode, motif },
  });
}

/**
 * Clients approchant un nom tapé — aide à la saisie manuelle d'une
 * paie. Tolère les fautes d'orthographe, comme la recherche du guichet.
 */
export async function rechercherClientsPaie(q) {
  return apiRequest(`/v1/admin/operations/clients/rechercher?q=${encodeURIComponent(q)}`);
}

/**
 * Même aperçu, pour une paie saisie à la main plutôt que jointe en
 * fichier. L'opérateur voit qui serait crédité avant de confirmer,
 * exactement comme pour un import.
 */
export async function previewSalaryLines(employeur, periode, lignes) {
  return apiRequest('/v1/admin/operations/salaires/apercu-lignes', {
    method: 'POST', body: { employeur, periode, lignes },
  });
}

/**
 * Étape 2/2 : confirme le crédit des lignes retenues à l'aperçu.
 * Le serveur revalide indépendamment de ce que l'aperçu a montré,
 * plutôt que de faire confiance à cet écran.
 */
export async function confirmSalaryImport(employeur, periode, lignes) {
  return apiRequest('/v1/admin/operations/salaires', { method: 'POST', body: { employeur, periode, lignes } });
}

/** Relevé de contrôle : ce qui a été crédité, prélevé, ce qui reste en retard. */
export async function fetchMonthlyReport(debut, fin) {
  return apiRequest(`/v1/admin/operations/releve?debut=${debut}&fin=${fin}`);
}

/** Détail des transactions sur la période, pour la relecture manuelle. */
export async function fetchTransactions(debut, fin, type) {
  const params = new URLSearchParams({ debut, fin });
  if (type) params.set('type', type);
  const { transactions } = await apiRequest(`/v1/admin/operations/transactions?${params.toString()}`);
  return transactions;
}

/** Statut des tâches planifiées : dernière exécution de chacune. */
export async function fetchSchedulerStatus() {
  return apiRequest('/v1/admin/operations/planificateur');
}

/**
 * Annule une transaction par écriture inverse — jamais de suppression.
 */
export async function reverseLedgerTransaction(transactionId, motif) {
  return apiRequest(`/v1/admin/operations/transactions/${transactionId}/annuler`, {
    method: 'POST',
    body: { motif },
  });
}

/** Retrouve l'échéancier d'un crédit par sa référence (CPG-xxxx). */
export async function fetchInstallmentsByReference(reference) {
  return apiRequest(`/v1/admin/operations/echeances?reference=${encodeURIComponent(reference)}`);
}

/** Toutes les échéances en retard, tous clients confondus. */
export async function fetchOverdueInstallments() {
  const { installments } = await apiRequest('/v1/admin/operations/echeances/en-retard');
  return installments;
}

/**
 * Échéances à prélever ce mois-ci, avec le solde de chaque client.
 * `recherche` filtre sur le nom du client, son employeur, son numéro
 * client ou la référence du crédit — c'est ce qui permet de sortir
 * tous les agents d'une entreprise d'un coup.
 */
export async function fetchMonthInstallments(recherche = '') {
  const q = recherche.trim().length >= 2 ? `?recherche=${encodeURIComponent(recherche.trim())}` : '';
  return apiRequest(`/v1/admin/operations/echeances/du-mois${q}`);
}

/**
 * Clients dont le compte est négatif depuis au moins 40 jours — leur
 * paie ne les a pas régularisés. À surveiller en priorité.
 */
export async function fetchClientsDouteux() {
  return apiRequest('/v1/admin/operations/clients-douteux');
}

/** Prélève les échéances désignées — une ligne, ou toute une sélection. */
export async function preleverEcheances(echeanceIds) {
  return apiRequest('/v1/admin/operations/echeances/prelever', {
    method: 'POST',
    body: { echeanceIds },
  });
}

/**
 * Relance la collecte des échéances arrivées à terme (normalement
 * automatique chaque jour à 6h) — filet de rattrapage pour prélever
 * tout de suite ce qui est devenu collectable (ex. juste après un
 * import, ou après qu'un client a été crédité).
 */
export async function executerEcheances(asOf) {
  return apiRequest('/v1/admin/operations/echeances/executer', {
    method: 'POST',
    body: asOf ? { asOf } : {},
  });
}

/**
 * Propose une nouvelle date pour une échéance — n'applique rien tant
 * que le directeur n'a pas validé (voir decideInstallmentAdjustment).
 */
export async function proposeInstallmentAdjustment(installmentId, nouvelleDate, motif) {
  return apiRequest(`/v1/admin/operations/echeances/${installmentId}/proposer-correction`, {
    method: 'POST',
    body: { nouvelleDate, motif },
  });
}

/** Demandes de correction en attente d'arbitrage du directeur. */
export async function fetchPendingInstallmentAdjustments() {
  const { demandes } = await apiRequest('/v1/admin/operations/corrections-echeances');
  return demandes;
}

/** Le directeur tranche : approuver applique la correction, rejeter l'écarte. */
export async function decideInstallmentAdjustment(requestId, approuver, note = '') {
  return apiRequest(`/v1/admin/operations/corrections-echeances/${requestId}/decider`, {
    method: 'POST',
    body: { approuver, note },
  });
}

/**
 * ─────────────────────────────────────────────────────────────────────
 *  COMITÉ DE CRÉDIT ("COMMISSION")
 * ─────────────────────────────────────────────────────────────────────
 */

/** Séance actuellement programmée, s'il y en a une. */
export async function fetchCommissionSession() {
  const { seance } = await apiRequest('/v1/admin/commission/seance');
  return seance;
}

/** Programme une nouvelle séance — une seule à la fois. */
export async function scheduleCommissionSession(dateHeure) {
  return apiRequest('/v1/admin/commission/seance', { method: 'POST', body: { dateHeure } });
}

/** Annule la séance programmée. */
export async function cancelCommissionSession(sessionId) {
  return apiRequest(`/v1/admin/commission/seance/${sessionId}`, { method: 'DELETE' });
}

/** Modifie la date d'une séance déjà programmée. */
export async function rescheduleCommissionSession(sessionId, dateHeure) {
  return apiRequest(`/v1/admin/commission/seance/${sessionId}`, { method: 'PATCH', body: { dateHeure } });
}

/** Toutes les séances de commission, la plus récente d'abord, avec le décompte des décisions. */
export async function fetchCommissionSessions(limite = 100) {
  const { seances } = await apiRequest(`/v1/admin/commission/seances?limite=${limite}`);
  return seances;
}

/** Détail d'une séance : dossiers de crédit et points de l'ordre du jour, avec la décision prise sur chacun. */
export async function fetchCommissionSessionDetail(sessionId) {
  return apiRequest(`/v1/admin/commission/seances/${sessionId}`);
}

/** Dossiers validés niveau 1, prêts à être déposés en commission. */
export async function fetchLevel1Credits(limite = 200) {
  // Sans limite explicite, le serveur applique son defaut de 50 : la
  // liste des dossiers a deposer en commission etait donc tronquee a 50
  // sans le dire, et des clients restaient invisibles. Plafond porte a
  // 200 sur decision de la direction (23/10/2026).
  const { credits } = await apiRequest(`/v1/admin/credits?statut=valide_niveau1&limite=${limite}`);
  return credits;
}

/** Dépose un nouveau dossier de crédit dans la file de la séance programmée. */
export async function depositCreditToCommission(creditId, note = '') {
  return apiRequest(`/v1/admin/commission/credits/${creditId}/deposer`, { method: 'POST', body: { note } });
}

/** Retire un dossier de la file avant la séance. */
export async function withdrawCreditFromCommission(creditId) {
  return apiRequest(`/v1/admin/commission/credits/${creditId}/retirer`, { method: 'POST' });
}

/** Dépose un crédit ACTIF en difficulté (au moins une échéance en retard) devant le comité. */
export async function depositDifficultyCase(creditId, note = '') {
  return apiRequest(`/v1/admin/commission/credits/${creditId}/deposer-difficulte`, {
    method: 'POST',
    body: { note },
  });
}

/** Dépose une demande exceptionnelle, rattachée à un client. */
export async function depositExceptionalRequest(clientId, titre, note = '') {
  return apiRequest('/v1/admin/commission/demandes-exceptionnelles', {
    method: 'POST',
    body: { clientId, titre, note },
  });
}

/** Retire un point (difficulté ou demande exceptionnelle) avant la séance. */
export async function withdrawCommissionItem(itemId) {
  return apiRequest(`/v1/admin/commission/items/${itemId}/retirer`, { method: 'POST' });
}

/** Ordre du jour complet de la séance : nouveaux crédits + dossiers en difficulté + demandes exceptionnelles. */
export async function fetchCommissionAgenda(sessionId) {
  const [fileAttente, items] = await Promise.all([
    apiRequest(`/v1/admin/commission/file-attente/${sessionId}`),
    apiRequest(`/v1/admin/commission/items/${sessionId}`),
  ]);
  return { credits: fileAttente.dossiers, points: items.points };
}

/**
 * Tient la séance : enregistre une décision pour chaque point de
 * l'ordre du jour. Chaque décision est `{ kind: 'credit'|'item', id, decision, note }` ;
 * le serveur accepte aussi les formes `{ creditId, ... }` / `{ itemId, ... }`.
 */
export async function holdCommissionSession(sessionId, decisions) {
  const payload = decisions.map(({ kind, id, decision, note }) => (
    kind === 'credit' ? { kind, creditId: id, decision, note } : { kind, itemId: id, decision, note }
  ));
  return apiRequest(`/v1/admin/commission/seance/${sessionId}/tenir`, {
    method: 'POST',
    body: { decisions: payload },
  });
}

/** Dossiers validés par le comité, en attente de la double validation de l'opérateur. */
export async function fetchDoubleValidationQueue() {
  const { credits } = await apiRequest('/v1/admin/credits?statut=valide_commission');
  return credits;
}

/** Double validation par l'opérateur, après le comité — ne débloque rien, l'approbation finale du directeur suit. */
export async function doubleValidateCredit(creditId) {
  return apiRequest(`/v1/admin/commission/credits/${creditId}/valider-double`, { method: 'POST' });
}

/* Les points de l'ordre du jour (difficulté, demande exceptionnelle) ne
   passent plus par une double validation : la décision du directeur en
   séance est définitive. Les endpoints correspondants ont été retirés
   côté API. */

/** Dossiers prêts pour l'approbation finale du directeur. */
export async function fetchFinalApprovalQueue() {
  const { credits } = await apiRequest('/v1/admin/credits?statut=valide_double');
  return credits;
}

/** Le directeur autorise, au cas par cas, un client déjà en crédit à repasser en commission. */
export async function grantExceptionAuthorization(clientId, motif) {
  return apiRequest('/v1/admin/commission/autorisations', { method: 'POST', body: { clientId, motif } });
}

/** Autorisations d'exception non encore consommées. */
export async function fetchExceptionAuthorizations() {
  const { autorisations } = await apiRequest('/v1/admin/commission/autorisations');
  return autorisations;
}

/**
 * ─────────────────────────────────────────────────────────────────────
 *  LA CAISSE
 * ─────────────────────────────────────────────────────────────────────
 */

/** Recherche un client par nom ou numéro de compte. */
export async function searchCaisseClient(q) {
  const { resultats } = await apiRequest(`/v1/caisse/rechercher-client?q=${encodeURIComponent(q)}`);
  return resultats;
}

/** Recherche un client pour lui créer une demande de crédit — accessible au gestionnaire et à l'opérateur. */
export async function searchClientPourDemande(q) {
  const { resultats } = await apiRequest(`/v1/admin/clients/rechercher?q=${encodeURIComponent(q)}`);
  return resultats;
}

/** Solde courant de la caisse de l'agent connecté, et bilan du jour. */
/**
 * Suivi de la paie du mois : qui a été payé, ce qu'il a déjà retiré,
 * et ce que la caisse lui doit encore. `mois` au format AAAA-MM.
 */
export async function fetchSuiviPaie({ mois, recherche } = {}) {
  const params = new URLSearchParams();
  if (mois) params.set('mois', mois);
  if (recherche && recherche.trim().length >= 2) params.set('recherche', recherche.trim());
  const q = params.toString();
  return apiRequest(`/v1/caisse/suivi-paie${q ? `?${q}` : ''}`);
}

/** Detail date d'un agent sur le mois : salaire, prelevements, retraits. */
export async function fetchSuiviPaieClient(clientId, mois) {
  const q = mois ? `?mois=${encodeURIComponent(mois)}` : '';
  return apiRequest(`/v1/caisse/suivi-paie/${clientId}${q}`);
}

export async function fetchMaCaisse() {
  return apiRequest('/v1/caisse/ma-caisse');
}

/** Historique des demandes de la caissière connectée. */
export async function fetchMesOperationsCaisse() {
  const { operations } = await apiRequest('/v1/caisse/mes-operations');
  return operations;
}

/** Dépose une demande de retrait guichet pour un client. */
export async function demanderRetraitCaisse(clientId, montant, motif, modePaiement = 'especes', telephonePaiement, justifie = false, fichier = null) {
  const form = new FormData();
  form.append('clientId', clientId);
  form.append('montant', montant);
  if (motif) form.append('motif', motif);
  form.append('modePaiement', modePaiement);
  if (telephonePaiement) form.append('telephonePaiement', telephonePaiement);
  form.append('justifie', justifie);
  if (fichier) form.append('justificatif', fichier);
  return apiRequest('/v1/caisse/retraits', { method: 'POST', body: form, isFormData: true });
}

/** Demande un réapprovisionnement de sa caisse. */
export async function demanderApproCaisse(montant, motif, justifie = false, fichier = null) {
  const form = new FormData();
  form.append('montant', montant);
  if (motif) form.append('motif', motif);
  form.append('justifie', justifie);
  if (fichier) form.append('justificatif', fichier);
  return apiRequest('/v1/caisse/appro', { method: 'POST', body: form, isFormData: true });
}

/** RIB imprimable : nom, numéro de compte, gestionnaire. */
export async function fetchRib(clientId) {
  return apiRequest(`/v1/caisse/rib/${clientId}`);
}

/** Directeur : toutes les demandes de caisse en attente, tous guichets confondus. */
export async function fetchDemandesCaisseEnAttente() {
  const { demandes } = await apiRequest('/v1/caisse/demandes-en-attente');
  return demandes;
}

/** Directeur : valide une demande (retrait ou appro). */
export async function validerOperationCaisse(id) {
  return apiRequest(`/v1/caisse/operations/${id}/valider`, { method: 'POST' });
}

/**
 * Directeur : valide plusieurs demandes en une seule requête. Chaque
 * ligne subit les mêmes contrôles que si elle avait été validée seule ;
 * la réponse dit précisément laquelle n'est pas passée et pourquoi.
 */
export async function validerOperationsCaisseEnLot(ids) {
  return apiRequest('/v1/caisse/operations/valider-lot', { method: 'POST', body: { ids } });
}

/** Directeur : rejette une demande, avec motif obligatoire. */
export async function rejeterOperationCaisse(id, motif) {
  return apiRequest(`/v1/caisse/operations/${id}/rejeter`, { method: 'POST', body: { motif } });
}

/** Journal d'audit — qui a fait quoi, quand. Gestionnaire et directeur seulement. */
export async function fetchAuditLog() {
  const { entrees } = await apiRequest('/v1/admin/audit');
  return entrees;
}

/** Directeur : solde et mouvements de la caisse principale de l'entreprise. */
export async function fetchCaissePrincipale() {
  return apiRequest('/v1/caisse/principale');
}

/** Directeur : injecte des fonds dans la caisse principale. */
export async function alimenterCaissePrincipale(montant, motif) {
  return apiRequest('/v1/caisse/principale/alimenter', { method: 'POST', body: { montant, motif } });
}

/** Directeur : solde courant de chaque caissier. */
export async function fetchToutesLesCaisses() {
  return apiRequest('/v1/caisse/toutes-caisses');
}

/** Tâches et messages en attente pour la personne connectée, selon son rôle. */
export async function fetchNotifications() {
  return apiRequest('/v1/admin/notifications');
}

/** Directeur uniquement : liste des comptes clients avec solde, pour filtrer avant remise à zéro. */
export async function fetchComptesSoldes(recherche, solde) {
  const params = new URLSearchParams();
  if (recherche) params.set('recherche', recherche);
  if (solde) params.set('solde', solde);
  const qs = params.toString();
  const { comptes } = await apiRequest(`/v1/admin/operations/comptes${qs ? `?${qs}` : ''}`);
  return comptes;
}

/** Directeur uniquement : remet à zéro le solde des comptes sélectionnés (un ou plusieurs). */
export async function zeroOutAccountBalances(accountIds, motif) {
  return apiRequest('/v1/admin/operations/comptes/remettre-a-zero', { method: 'POST', body: { accountIds, motif } });
}

/** Coffres de l'entreprise (frais & agios, remboursements, frais de dossier) — lecture caissière + directeur. */
export async function fetchCoffres() {
  return apiRequest('/v1/caisse/coffres');
}

/** Transfert entre coffres, ou vers la caisse principale — réservé au directeur. */
export async function transfererDepuisCoffre(coffreSource, destination, montant, motif) {
  return apiRequest('/v1/caisse/coffres/transferer', { method: 'POST', body: { coffreSource, destination, montant, motif } });
}

/** Clôture mensuelle d'un coffre (archive le solde, remet à zéro) — réservé au directeur. */
export async function cloturerCoffre(coffre) {
  return apiRequest(`/v1/caisse/coffres/${coffre}/cloturer`, { method: 'POST' });
}

/** Historique des clôtures de coffres — lecture caissière + directeur. */
export async function fetchCoffreClotures() {
  const { clotures } = await apiRequest('/v1/caisse/coffres/clotures');
  return clotures;
}

/** Montant attendu sur les échéances pas encore prélevées d'un mois donné ('AAAA-MM', mois en cours par défaut). */
export async function fetchEcheancesAttendues(mois) {
  const qs = mois ? `?mois=${encodeURIComponent(mois)}` : '';
  return apiRequest(`/v1/caisse/coffres/echeances-attendues${qs}`);
}

/** Détail mois par mois d'un coffre (même total global, réparti par mois calendaire). */
export async function fetchCoffreParMois(coffre) {
  return apiRequest(`/v1/caisse/coffres/${coffre}/par-mois`);
}

/** Le détail ligne à ligne derrière le chiffre d'un mois du coffre. */
export async function fetchCoffreMouvements(coffre, mois) {
  const qs = mois ? `?mois=${encodeURIComponent(mois)}` : '';
  return apiRequest(`/v1/caisse/coffres/${coffre}/mouvements${qs}`);
}

/**
 * Les lignes de paie écartées à l'import, avec leur motif. Sans
 * paramètre, les derniers rejets tous lots confondus.
 */
export async function fetchRejetsPaie({ periode, employeur } = {}) {
  const p = new URLSearchParams();
  if (periode) p.set('periode', periode);
  if (employeur) p.set('employeur', employeur);
  const qs = p.toString();
  return apiRequest(`/v1/admin/operations/paie/rejets${qs ? `?${qs}` : ''}`);
}

/** Les découverts autorisés en cours — ils n'ont pas d'échéancier. */
export async function fetchDecouverts() {
  return apiRequest('/v1/admin/operations/decouverts');
}

/** Relance à la main le prélèvement mensuel des intérêts de découvert. */
export async function preleverInteretsDecouvert() {
  return apiRequest('/v1/admin/operations/decouverts/interets', { method: 'POST' });
}

/** Déclenche tout de suite le renvoi des excédents de caisse (directeur). */
export async function renvoyerExcedentsCaisse() {
  return apiRequest('/v1/caisse/excedents/renvoyer', { method: 'POST' });
}

/** Caissière : dépense de fonctionnement (pas un client), soumise à validation. */
export async function demanderDepenseCaisse(montant, motif, justifie = false, fichier = null) {
  const form = new FormData();
  form.append('montant', montant);
  form.append('motif', motif);
  form.append('justifie', justifie);
  if (fichier) form.append('justificatif', fichier);
  return apiRequest('/v1/caisse/depenses', { method: 'POST', body: form, isFormData: true });
}

/** Caissière : un client dépose des espèces — appliqué immédiatement. */
export async function encaisserClient(clientId, montant, motif, justifie = false, fichier = null) {
  const form = new FormData();
  form.append('clientId', clientId);
  form.append('montant', montant);
  if (motif) form.append('motif', motif);
  form.append('justifie', justifie);
  if (fichier) form.append('justificatif', fichier);
  return apiRequest('/v1/caisse/encaissements', { method: 'POST', body: form, isFormData: true });
}

/** Caissière : consulte si elle a déjà clôturé aujourd'hui, et le montant de base attendu. */
export async function fetchClotureDuJour() {
  return apiRequest('/v1/caisse/cloture-du-jour');
}

/** Caissière : clôture la journée, renvoie l'excédent au-delà du montant de base. */
export async function cloturerCaisse() {
  return apiRequest('/v1/caisse/clore', { method: 'POST' });
}

/** Changement du mot de passe de son propre compte (personnel uniquement). */
/** Messagerie interne — canal d'équipe (avec=undefined) ou fil privé avec une personne précise. */
export async function fetchMessagesInternes(avec) {
  const params = avec ? `?avec=${encodeURIComponent(avec)}` : '';
  const { messages } = await apiRequest(`/v1/admin/messages-internes${params}`);
  return messages;
}

export async function envoyerMessageInterne(body, recipientId) {
  return apiRequest('/v1/admin/messages-internes', {
    method: 'POST',
    body: { body, ...(recipientId ? { recipientId } : {}) },
  });
}

/** Liste du personnel avec présence en ligne, pour la messagerie ciblée. */
export async function fetchPersonnel() {
  const { personnel } = await apiRequest('/v1/admin/personnel');
  return personnel;
}

export async function changerMonMotDePasse(ancienMotDePasse, nouveauMotDePasse) {
  return apiRequest('/v1/auth/changer-mot-de-passe', {
    method: 'POST',
    body: { ancienMotDePasse, nouveauMotDePasse },
  });
}

/** Modifie son propre nom et/ou email de connexion — confirmé par le mot de passe actuel. */
export async function modifierMonProfil(motDePasse, { nomComplet, email } = {}) {
  return apiRequest('/v1/auth/mon-profil', {
    method: 'PATCH',
    body: { motDePasse, ...(nomComplet ? { nomComplet } : {}), ...(email ? { email } : {}) },
  });
}

/** Dépose une demande de crédit au nom d'un client (guichet, téléphone...). */
export async function creerDemandePourClient({ clientId, montant, duree, motif, produitId }) {
  return apiRequest('/v1/admin/credits', {
    method: 'POST',
    body: { clientId, montant, duree, motif, produitId },
  });
}

/**
 * Directeur : fixe (ou retire, avec null) l'enveloppe d'une séance de
 * commission — le montant maximum que les octrois décidés ce jour-là
 * pourront totaliser. Le dépôt peut dépasser cette enveloppe ; la
 * validation en séance, jamais.
 */
export async function definirPlafondCommission(sessionId, plafond) {
  return apiRequest(`/v1/admin/commission/seance/${sessionId}/plafond`, {
    method: 'PATCH',
    body: { plafond },
  });
}

/**
 * Directeur : la date du premier prélèvement pour les dossiers validés
 * en cette séance. `null` revient au défaut (approbation + 1 mois).
 */
export async function definirPremiereEcheanceCommission(seanceId, premiereEcheance) {
  return apiRequest(`/v1/admin/commission/seance/${seanceId}/premiere-echeance`, {
    method: 'PATCH', body: { premiereEcheance },
  });
}

/** Autorisé, déposé, reste — les trois chiffres de l'enveloppe. */
export async function fetchEnveloppeCommission(sessionId) {
  return apiRequest(`/v1/admin/commission/seance/${sessionId}/enveloppe`);
}

/**
 * Comité : ajuste le montant et/ou la durée d'un dossier avant de le
 * trancher. Le montant reste soumis au barème du produit, et la demande
 * d'origine du client est conservée.
 */
export async function ajusterDossierCommission(creditId, { montant, duree, motif }) {
  return apiRequest(`/v1/admin/commission/credits/${creditId}/ajuster`, {
    method: 'PATCH',
    body: {
      ...(montant !== undefined ? { montant } : {}),
      ...(duree !== undefined ? { duree } : {}),
      ...(motif ? { motif } : {}),
    },
  });
}

// ─────────────────────────────────────────────────────────────────────
//  GESTION DES CRÉDITS — trois signatures avant qu'un dossier bouge
// ─────────────────────────────────────────────────────────────────────
//
// Le gestionnaire propose, l'opérateur donne son accord, le directeur
// valide. Chaque étape a sa route et sa permission ; rien ne s'applique
// avant la dernière.

/** Les demandes de modification, filtrables par état. */
export async function fetchModificationsCredit({ statut, creditId } = {}) {
  const p = new URLSearchParams();
  if (statut) p.set('statut', statut);
  if (creditId) p.set('creditId', creditId);
  const q = p.toString();
  return apiRequest(`/v1/admin/gestion-credits${q ? `?${q}` : ''}`);
}

/**
 * Dépose une demande. `nature` vaut dates_echeances,
 * prelevement_supplementaire, report_echeance, taux ou montant ; les
 * champs attendus dépendent d'elle, et le serveur dit lequel manque.
 */
export async function proposerModificationCredit(corps) {
  return apiRequest('/v1/admin/gestion-credits', { method: 'POST', body: corps });
}

/** L'accord de l'opérateur : la demande passe au directeur. */
export async function accorderModificationCredit(id, note) {
  return apiRequest(`/v1/admin/gestion-credits/${id}/accord`, {
    method: 'POST', body: { ...(note ? { note } : {}) },
  });
}

/** La validation du directeur : c'est là, et seulement là, que le dossier bouge. */
export async function validerModificationCredit(id, note) {
  return apiRequest(`/v1/admin/gestion-credits/${id}/valider`, {
    method: 'POST', body: { ...(note ? { note } : {}) },
  });
}

/** Refus, à l'une ou l'autre étape. Le motif est obligatoire. */
export async function refuserModificationCredit(id, note) {
  return apiRequest(`/v1/admin/gestion-credits/${id}/refuser`, {
    method: 'POST', body: { note },
  });
}

/**
 * L'échéancier d'un crédit, pour désigner l'échéance à prélever dans
 * une demande de prélèvement supplémentaire. On réutilise la route de
 * détail du dossier plutôt que d'en ajouter une : elle renvoie déjà les
 * échéances, et le gestionnaire y a droit.
 */
export async function fetchEcheancierCredit(creditId) {
  const { installments } = await apiRequest(`/v1/admin/credits/${creditId}`);
  return installments ?? [];
}
