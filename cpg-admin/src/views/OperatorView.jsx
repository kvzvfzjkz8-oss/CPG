import React, { useState, useEffect } from 'react';
import {
  Inbox, ShieldCheck, MessageCircle, Check, X, Eye, Filter, Send, CalendarClock, Gavel, Plus, Wallet,
  AlertTriangle, Phone, Pencil, PlayCircle, HandCoins, RefreshCw, SlidersHorizontal, FolderSearch,
} from 'lucide-react';
import { colors, fonts, formatFCFA } from '../theme';
import { Card, Badge, Tabs, SectionTitle } from '../components/UI';
import MonthlyCollectionsView from './MonthlyCollectionsView';
import {
  validateLevel1, rejectCredit, sendAdvisorReply,
  fetchDoubleValidationQueue, doubleValidateCredit,
  proposerSuppressionCreditDoubleValidation, fetchPendingCreditDeletionRequests,
  fetchCreditRequests, fetchCreditDetail, fetchConversations, fetchConversationMessages,
  searchClientPourDemande, creerDemandePourClient,
  fetchOverdueInstallments, executerEcheances, proposeInstallmentAdjustment,
} from '../api/adminApi';
import OperationsView from './OperationsView';
import PunctualWithdrawalView from './PunctualWithdrawalView';
import CreditManagementView from './CreditManagementView';
import ClientCreditsView from './ClientCreditsView';
import { CreditsEnCoursPanel } from '../components/ClientsCredits';

export default function OperatorView() {
  const [tab, setTab] = useState('demandes');
  const [unreadCount, setUnreadCount] = useState(0);
  const [overdueCount, setOverdueCount] = useState(0);

  useEffect(() => {
    const checkUnread = () => {
      fetchConversations()
        .then((list) => setUnreadCount(list.reduce((sum, c) => sum + (c.non_lus ?? 0), 0)))
        .catch(() => {});
    };
    checkUnread();
    // Vérifie toutes les 30 secondes : assez réactif pour qu'un
    // gestionnaire remarque vite un nouveau message, sans solliciter
    // le serveur en continu.
    const interval = setInterval(checkUnread, 30000);
    return () => clearInterval(interval);
  }, [tab]);

  useEffect(() => {
    const checkOverdue = () => {
      fetchOverdueInstallments()
        .then((list) => setOverdueCount(list.length))
        .catch(() => {});
    };
    checkOverdue();
    const interval = setInterval(checkOverdue, 60000);
    return () => clearInterval(interval);
  }, [tab]);

  return (
    <div>
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { key: 'demandes', label: 'Demandes entrantes', icon: Inbox },
          { key: 'prelevements', label: 'Prélèvements du mois', icon: Wallet },
          { key: 'echeances-retard', label: 'Échéances en retard', icon: AlertTriangle, badge: overdueCount },
          { key: 'credits-actifs', label: 'Crédits en cours', icon: Wallet },
          { key: 'credits-client', label: 'Crédits du client', icon: FolderSearch },
          // Gestion des credits : l'operateur y donne son accord sur
          // les demandes du gestionnaire. L'ecran existait pour le
          // gestionnaire et le directeur, pas pour lui — il avait le
          // droit d'accorder sans avoir ou le faire, et les demandes
          // restaient bloquees en « en_attente_operateur ».
          { key: 'gestion-credits', label: 'Gestion des crédits', icon: SlidersHorizontal },
          { key: 'double-validation', label: 'Double validation', icon: Gavel },
          { key: 'verification', label: 'Vérification client', icon: ShieldCheck },
          { key: 'operations', label: 'Opérations mensuelles', icon: CalendarClock },
          { key: 'retrait-ponctuel', label: 'Opérations ponctuelles', icon: HandCoins },
          { key: 'messagerie', label: 'Messagerie', icon: MessageCircle, badge: unreadCount },
        ]}
      />
      {tab === 'demandes' && <IncomingRequests />}
      {tab === 'prelevements' && <MonthlyCollectionsView onChanged={() => {
        fetchOverdueInstallments().then((list) => setOverdueCount(list.length)).catch(() => {});
      }} />}
      {tab === 'echeances-retard' && <OverdueInstallments onChanged={() => {
        fetchOverdueInstallments().then((list) => setOverdueCount(list.length)).catch(() => {});
      }} />}
      {tab === 'credits-actifs' && <CreditsEnCoursPanel />}
      {tab === 'credits-client' && <ClientCreditsView />}
      {tab === 'gestion-credits' && <CreditManagementView role="operateur" />}
      {tab === 'double-validation' && <DoubleValidation />}
      {tab === 'verification' && <ClientVerification />}
      {tab === 'operations' && <OperationsView />}
      {tab === 'retrait-ponctuel' && <PunctualWithdrawalView />}
      {tab === 'messagerie' && <Messaging />}
    </div>
  );
}

/**
 * ═══════════════════════════════════════════════════════════════════
 *  ÉCHÉANCES EN RETARD — vue globale, tous clients confondus
 * ═══════════════════════════════════════════════════════════════════
 *
 * Sur sa page principale, l'opérateur voit d'un coup d'œil toutes les
 * échéances dépassées à relancer, sans avoir à chercher client par
 * client. « Récupérable » signale que le solde du compte suffit déjà
 * à couvrir l'échéance — un bon indice de qui relancer en priorité
 * pour un encaissement immédiat via « Lancer le prélèvement ».
 */
function OverdueInstallments({ onChanged }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [collecting, setCollecting] = useState(false);
  const [toast, setToast] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [nouvelleDate, setNouvelleDate] = useState('');
  const [motif, setMotif] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = () => {
    setLoading(true);
    fetchOverdueInstallments()
      .then(setList)
      .catch((e) => setError(e.message ?? 'Chargement impossible.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const lancerPrelevement = async () => {
    setCollecting(true);
    setError('');
    try {
      const result = await executerEcheances();
      setToast(
        `Prélèvement lancé : ${result.paid.length} échéance${result.paid.length > 1 ? 's' : ''} encaissée${result.paid.length > 1 ? 's' : ''} ` +
        `(${formatFCFA(result.totalCollected)} F), ${result.late.length} toujours en retard faute de provision.`
      );
      setTimeout(() => setToast(''), 8000);
      load();
      onChanged?.();
    } catch (e) {
      setError(e.message ?? 'Le prélèvement a échoué.');
    } finally {
      setCollecting(false);
    }
  };

  const startEdit = (inst) => {
    setEditingId(inst.id);
    setNouvelleDate(inst.dueDate.slice(0, 10));
    setMotif('');
  };

  const submitCorrection = async (inst) => {
    if (motif.trim().length < 5) return;
    setBusyId(inst.id);
    try {
      await proposeInstallmentAdjustment(inst.id, nouvelleDate, motif.trim());
      setEditingId(null);
      setToast(`Correction proposée pour ${inst.reference} (échéance n°${inst.sequence}) — en attente de validation du directeur.`);
      setTimeout(() => setToast(''), 6000);
    } catch (e) {
      setError(e.message ?? 'La proposition a échoué.');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !list) {
    return <Card style={{ padding: 40, textAlign: 'center' }}>Chargement…</Card>;
  }

  const totalDu = (list ?? []).reduce((sum, i) => sum + i.amount, 0);
  const recouvrables = (list ?? []).filter((i) => i.recouvrable).length;

  return (
    <div>
      <div style={{ display: 'flex', gap: 16, marginBottom: 16, alignItems: 'stretch' }}>
        <Card style={{ padding: 16, flex: 1 }}>
          <p style={{ margin: 0, fontSize: 10, color: colors.muted, fontFamily: fonts.body, textTransform: 'uppercase', letterSpacing: 0.4 }}>
            Échéances en retard
          </p>
          <p style={{ margin: '6px 0 0', fontSize: 22, fontWeight: 700, color: (list?.length ?? 0) > 0 ? colors.danger : colors.ink, fontFamily: fonts.mono }}>
            {list?.length ?? 0}
          </p>
          <p style={{ margin: '4px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
            {formatFCFA(totalDu)} F au total · {recouvrables} récupérable{recouvrables > 1 ? 's' : ''} immédiatement
          </p>
        </Card>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <button
            onClick={lancerPrelevement}
            disabled={collecting || !(list?.length)}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '12px 18px', borderRadius: 10,
              border: 'none', background: colors.forest, color: '#fff', fontSize: 13, fontWeight: 600,
              fontFamily: fonts.body, cursor: 'pointer', opacity: !(list?.length) ? 0.5 : 1, whiteSpace: 'nowrap',
            }}
          >
            <PlayCircle size={16} /> {collecting ? 'Prélèvement…' : 'Lancer le prélèvement maintenant'}
          </button>
        </div>
      </div>

      {toast && (
        <div style={{
          background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', marginBottom: 16, fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}
      {error && <p style={{ margin: '0 0 12px', fontSize: 12, color: colors.danger, fontFamily: fonts.body }}>{error}</p>}

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <SectionTitle>Détail par client</SectionTitle>
        {(!list || list.length === 0) ? (
          <p style={{ padding: 24, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
            Aucune échéance en retard pour le moment.
          </p>
        ) : (
          list.map((inst) => (
            <div key={inst.id} style={{ borderBottom: `1px solid ${colors.line}` }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, padding: '12px 20px', flexWrap: 'wrap' }}>
                <div style={{ minWidth: 180 }}>
                  <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
                    {inst.client}
                  </p>
                  <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Phone size={10} /> {inst.phone ?? '—'} · {inst.clientNumber ?? '—'}
                  </p>
                </div>
                <div style={{ minWidth: 110 }}>
                  <p style={{ margin: 0, fontSize: 12, color: colors.ink, fontFamily: fonts.mono }}>{inst.reference}</p>
                  <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>Échéance {inst.sequence}/{inst.durationMonths}</p>
                </div>
                <div style={{ minWidth: 90, textAlign: 'right' }}>
                  <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.mono }}>{formatFCFA(inst.amount)} F</p>
                  <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                    échue le {new Date(inst.dueDate).toLocaleDateString('fr-FR')}
                  </p>
                </div>
                <Badge tone="danger">{inst.joursRetard} jour{inst.joursRetard > 1 ? 's' : ''} de retard</Badge>
                <Badge tone={inst.recouvrable ? 'neutral' : 'gold'}>
                  {inst.recouvrable ? 'Solde suffisant' : `Solde insuffisant (${formatFCFA(inst.soldeDisponible)} F)`}
                </Badge>
                {editingId !== inst.id && (
                  <button onClick={() => startEdit(inst)} style={{
                    display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 8,
                    border: `1px solid ${colors.line}`, background: '#fff', color: colors.ink,
                    fontSize: 11, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer',
                  }}>
                    <Pencil size={12} /> Proposer une correction
                  </button>
                )}
              </div>
              {editingId === inst.id && (
                <div style={{ padding: '0 20px 16px' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                    <input
                      type="date" value={nouvelleDate} onChange={(e) => setNouvelleDate(e.target.value)}
                      style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: 170 }}
                    />
                    <input
                      placeholder="Motif de la correction (obligatoire)"
                      value={motif} onChange={(e) => setMotif(e.target.value)}
                      style={{ flex: 1, minWidth: 220, padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }}
                    />
                  </div>
                  <p style={{ margin: '0 0 8px', fontSize: 10, color: colors.muted, fontFamily: fonts.body }}>
                    Cette date ne s'appliquera qu'après validation du directeur.
                  </p>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      onClick={() => submitCorrection(inst)}
                      disabled={busyId === inst.id || motif.trim().length < 5}
                      style={{
                        padding: '8px 14px', borderRadius: 9, border: 'none', background: colors.forest, color: '#fff',
                        fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer',
                        opacity: motif.trim().length < 5 ? 0.5 : 1,
                      }}
                    >
                      {busyId === inst.id ? 'Envoi…' : 'Soumettre au directeur'}
                    </button>
                    <button onClick={() => setEditingId(null)} style={{
                      padding: '8px 14px', borderRadius: 9, border: 'none', background: 'transparent', color: colors.muted,
                      fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer',
                    }}>
                      Annuler
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </Card>
    </div>
  );
}

/**
 * Double validation post-commission : l'opérateur revalide un dossier
 * déjà tranché par le comité de crédit, avant que le directeur ne
 * donne l'approbation finale qui débloque réellement les fonds.
 */
function DoubleValidation() {
  const [pending, setPending] = useState([]);
  const [demandesSuppression, setDemandesSuppression] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [toast, setToast] = useState('');
  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null);
  const [deleteMotif, setDeleteMotif] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [erreur, setErreur] = useState('');

  // Même défaut que les demandes entrantes, même correction : un échec
  // laissait les deux listes vides sans le moindre message, donc
  // impossible à distinguer d'une file réellement vide.
  const load = async ({ silencieux = false } = {}) => {
    if (!silencieux) setLoading(true);
    try {
      const [queue, demandes] = await Promise.all([
        fetchDoubleValidationQueue(),
        fetchPendingCreditDeletionRequests(),
      ]);
      setPending(queue);
      setDemandesSuppression(demandes);
      setErreur('');
    } catch (e) {
      setErreur(e.message ?? 'Les dossiers à revalider n’ont pas pu être chargés.');
    } finally {
      if (!silencieux) setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  // Un dossier devient revalidable dès que la séance de commission est
  // tenue : il doit apparaître sans que l'opératrice recharge.
  useEffect(() => {
    const interval = setInterval(() => load({ silencieux: true }), 30000);
    return () => clearInterval(interval);
  }, []);

  // Dossiers pour lesquels une demande de suppression est déjà posée,
  // en attente que le directeur la confirme ou la rejette.
  const suppressionEnAttente = (creditId) => demandesSuppression.find((d) => d.credit_id === creditId);

  const handle = async (r) => {
    setBusy(r.id);
    try {
      await doubleValidateCredit(r.id);
      setToast(`${r.id} revalidé — en attente de l'approbation finale du directeur.`);
      setPending((prev) => prev.filter((x) => x.id !== r.id));
      setTimeout(() => setToast(''), 4000);
    } catch (e) {
      setToast(e.message);
      setTimeout(() => setToast(''), 4000);
    } finally {
      setBusy(null);
    }
  };

  const doDelete = async (r) => {
    if (deleteMotif.trim().length < 5) {
      setDeleteError('Précisez le motif (5 caractères minimum).');
      return;
    }
    setBusy(r.id);
    setDeleteError('');
    try {
      const demande = await proposerSuppressionCreditDoubleValidation(r.id, deleteMotif.trim());
      setToast(`${r.client} — demande de suppression envoyée au directeur, en attente de sa confirmation.`);
      setDemandesSuppression((prev) => [...prev, { id: demande.id, credit_id: r.id }]);
      setConfirmingDeleteId(null);
      setDeleteMotif('');
      setTimeout(() => setToast(''), 4000);
    } catch (e) {
      setDeleteError(e.message ?? 'Suppression impossible.');
    } finally {
      setBusy(null);
    }
  };

  const totalEnAttente = pending.length;

  return (
    <div>
      {toast && (
        <div style={{
          background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', marginBottom: 16, fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}
      {erreur && (
        <div style={{
          background: colors.dangerPale, border: `1px solid ${colors.danger}`, borderRadius: 12,
          padding: '11px 16px', marginBottom: 16, fontSize: 12, color: colors.danger, fontFamily: fonts.body,
          display: 'flex', alignItems: 'center', gap: 8,
        }}>
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}>{erreur}</span>
          <button
            onClick={() => load()}
            style={{
              border: `1px solid ${colors.danger}`, background: 'transparent', color: colors.danger,
              borderRadius: 8, padding: '4px 10px', fontSize: 11, fontFamily: fonts.body, cursor: 'pointer',
            }}
          >
            Réessayer
          </button>
        </div>
      )}
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <SectionTitle
          right={
            <button onClick={() => load()} disabled={loading} style={iconBtnStyle}>
              <RefreshCw size={13} /> Actualiser
            </button>
          }
        >
          {loading ? 'Chargement…' : `${totalEnAttente} dossier${totalEnAttente > 1 ? 's' : ''} validé${totalEnAttente > 1 ? 's' : ''} par le comité, à revalider`}
        </SectionTitle>
        {!loading && totalEnAttente === 0 && !erreur && (
          <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
            Aucun dossier en attente de double validation.
          </p>
        )}
        {!loading && totalEnAttente === 0 && erreur && (
          <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
            Impossible de savoir s'il y a des dossiers : le chargement a échoué.
          </p>
        )}
        {pending.map((r) => {
          const demandeEnAttente = suppressionEnAttente(r.id);
          return (
          <div
            key={r.id}
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20,
              padding: '16px 20px', borderBottom: `1px solid ${colors.line}`,
              opacity: busy === r.id ? 0.5 : 1,
            }}
          >
            <div style={{ flex: 1 }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>{r.client}</p>
              <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                {r.poste} · Réf. {r.id} · validé par le comité
              </p>
              {demandeEnAttente && (
                <p style={{ margin: '5px 0 0', fontSize: 11, color: colors.danger, fontFamily: fonts.body, fontWeight: 600 }}>
                  Suppression demandée — en attente de confirmation du directeur
                </p>
              )}
              {confirmingDeleteId === r.id && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                  <input
                    value={deleteMotif}
                    onChange={(e) => setDeleteMotif(e.target.value)}
                    placeholder="Motif de la suppression"
                    style={{ padding: '4px 8px', borderRadius: 6, border: `1px solid ${colors.line}`, fontSize: 11, fontFamily: fonts.body, width: 180 }}
                  />
                  <button
                    onClick={() => doDelete(r)}
                    disabled={busy === r.id}
                    style={{ padding: '5px 10px', borderRadius: 7, border: 'none', background: colors.danger, color: '#fff', fontSize: 11, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
                  >
                    Confirmer
                  </button>
                  <button
                    onClick={() => { setConfirmingDeleteId(null); setDeleteMotif(''); setDeleteError(''); }}
                    style={{ border: 'none', background: 'transparent', color: colors.muted, fontSize: 11, cursor: 'pointer', fontFamily: fonts.body }}
                  >
                    Annuler
                  </button>
                  {deleteError && <span style={{ fontSize: 10, color: colors.danger, fontFamily: fonts.body }}>{deleteError}</span>}
                </div>
              )}
            </div>
            <div style={{ textAlign: 'right' }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.mono }}>
                {formatFCFA(r.montant)} F
              </p>
              <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>{r.duree} mois</p>
            </div>
            {!demandeEnAttente && confirmingDeleteId !== r.id && (
              <button
                onClick={() => setConfirmingDeleteId(r.id)}
                title="Demander la suppression de ce dossier (créé en double) — le directeur devra confirmer"
                style={{ border: 'none', background: 'transparent', color: colors.danger, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body }}
              >
                Supprimer
              </button>
            )}
            {!demandeEnAttente && (
              <button
                onClick={() => handle(r)}
                disabled={busy === r.id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 9,
                  border: 'none', background: colors.forest, color: '#fff', fontSize: 12, fontWeight: 600,
                  fontFamily: fonts.body, cursor: 'pointer',
                }}
              >
                <Check size={12} /> Revalider
              </button>
            )}
          </div>
          );
        })}
      </Card>
    </div>
  );
}

function IncomingRequests({ onSelect }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [showNew, setShowNew] = useState(false);
  const [toast, setToast] = useState('');
  const [erreur, setErreur] = useState('');

  const flash = (text) => {
    setToast(text);
    setTimeout(() => setToast(''), 6000);
  };

  /**
   * Un échec de chargement ne doit PLUS passer inaperçu.
   *
   * Cet écran n'avait aucune gestion d'erreur : si l'appel échouait —
   * session expirée, API injoignable, erreur serveur — la liste restait
   * vide et l'opératrice voyait « Aucune demande en attente. Tout est
   * traité. », exactement comme un écran légitimement vide. Le
   * 22/10/2026, cela a coûté une heure à chercher une panne qui
   * n'existait pas.
   */
  const load = ({ silencieux = false } = {}) => {
    if (!silencieux) setLoading(true);
    return fetchCreditRequests('en_verification')
      .then((liste) => { setRequests(liste); setErreur(''); })
      .catch((e) => setErreur(e.message ?? 'La liste des demandes n’a pas pu être chargée.'))
      .finally(() => { if (!silencieux) setLoading(false); });
  };

  useEffect(() => { load(); }, []);

  /**
   * Une demande déposée pendant que l'opératrice a sa page ouverte doit
   * apparaître d'elle-même. Sans cela, un dossier créé à 13h00 reste
   * invisible jusqu'au prochain rechargement manuel — et personne ne
   * pense à recharger une page qui affiche « tout est traité ».
   */
  useEffect(() => {
    const interval = setInterval(() => load({ silencieux: true }), 30000);
    return () => clearInterval(interval);
  }, []);

  const handle = async (id, action) => {
    setBusy(id);
    try {
      if (action === 'valider') await validateLevel1(id);
      else await rejectCredit(id);
      setRequests((prev) => prev.filter((r) => r.id !== id));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      {toast && (
        <div style={{
          background: colors.goldPale, borderBottom: `1px solid ${colors.gold}`,
          padding: '11px 20px', fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}
      {/* Un échec de chargement doit se voir. Sinon la liste vide se
          confond avec « tout est traité » et on cherche la panne
          ailleurs. */}
      {erreur && (
        <div style={{
          background: colors.dangerPale, borderBottom: `1px solid ${colors.danger}`,
          padding: '11px 20px', fontSize: 12, color: colors.danger, fontFamily: fonts.body,
          display: 'flex', alignItems: 'center', gap: 8,
        }}>
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}>
            {erreur} — la liste ci-dessous n'est peut-être pas à jour.
          </span>
          <button
            onClick={() => load()}
            style={{
              border: `1px solid ${colors.danger}`, background: 'transparent', color: colors.danger,
              borderRadius: 8, padding: '4px 10px', fontSize: 11, fontFamily: fonts.body, cursor: 'pointer',
            }}
          >
            Réessayer
          </button>
        </div>
      )}

      <SectionTitle
        right={
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => setShowNew(true)} style={{ ...iconBtnStyle, background: colors.forest, color: '#fff', border: 'none' }}>
              <Plus size={13} /> Nouvelle demande
            </button>
            {/* Rechargement à la main, en plus du rafraîchissement
                automatique toutes les 30 secondes. */}
            <button onClick={() => load()} disabled={loading} style={iconBtnStyle}>
              <RefreshCw size={13} /> Actualiser
            </button>
            <button style={iconBtnStyle}>
              <Filter size={13} /> Filtrer
            </button>
          </div>
        }
      >
        {loading ? 'Chargement…' : `${requests.length} demande${requests.length > 1 ? 's' : ''} à traiter`}
      </SectionTitle>

      {showNew && (
        <NewRequestForm
          onCancel={() => setShowNew(false)}
          onCreated={(ref) => {
            setShowNew(false);
            flash(`Demande ${ref} créée — en attente de validation niveau 1.`);
            load();
          }}
        />
      )}

      {/* « Tout est traité » ne doit s'afficher que si le chargement a
          réellement réussi : l'affirmer après un échec était le cœur du
          malentendu. */}
      {!loading && requests.length === 0 && !erreur && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucune demande en attente. Tout est traité.
        </p>
      )}
      {!loading && requests.length === 0 && erreur && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Impossible de savoir s'il y a des demandes : le chargement a échoué.
        </p>
      )}

      {requests.map((r) => (
        <div
          key={r.id}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 20,
            padding: '16px 20px',
            borderBottom: `1px solid ${colors.line}`,
            opacity: busy === r.id ? 0.5 : 1,
          }}
        >
          <div style={{ flex: 1 }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
              {r.client}
            </p>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
              {r.job_title} · Réf. {r.reference} · {new Date(r.created_at).toLocaleDateString('fr-FR')}
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.mono }}>
              {formatFCFA(r.amount)} F
            </p>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
              {r.duration_months} mois
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={() => handle(r.id, 'valider')}
              disabled={busy === r.id}
              title="Valider niveau 1"
              style={roundBtn(colors.forestPale)}
            >
              <Check size={16} color={colors.forestLight} />
            </button>
            <button
              onClick={() => handle(r.id, 'rejeter')}
              disabled={busy === r.id}
              title="Rejeter"
              style={roundBtn(colors.dangerPale)}
            >
              <X size={16} color={colors.danger} />
            </button>
            <button onClick={() => onSelect?.(r.id)} title="Consulter le dossier" style={roundBtn(colors.bg)}>
              <Eye size={15} color={colors.muted} />
            </button>
          </div>
        </div>
      ))}
    </Card>
  );
}

function NewRequestForm({ onCancel, onCreated }) {
  const [query, setQuery] = useState('');
  const [resultats, setResultats] = useState([]);
  const [client, setClient] = useState(null);
  const [montant, setMontant] = useState('');
  const [duree, setDuree] = useState('');
  const [motif, setMotif] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (query.trim().length < 2) {
      setResultats([]);
      return;
    }
    const timeout = setTimeout(() => {
      searchClientPourDemande(query.trim()).then(setResultats).catch(() => setResultats([]));
    }, 300);
    return () => clearTimeout(timeout);
  }, [query]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await creerDemandePourClient({
        clientId: client.id, montant: Number(montant), duree: Number(duree), motif: motif || undefined,
      });
      onCreated(result.reference);
    } catch (err) {
      setError(err.message ?? 'La création a échoué.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: 20, borderBottom: `1px solid ${colors.line}`, background: colors.bg }}>
      <p style={{ margin: '0 0 14px', fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
        Nouvelle demande au nom d'un client
      </p>

      {!client ? (
        <>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nom du client ou numéro de compte (CPG-...)"
            style={{ width: '100%', padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.body }}
          />
          {resultats.length > 0 && (
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {resultats.map((r) => (
                <button
                  key={r.id}
                  onClick={() => { setClient(r); setResultats([]); setQuery(''); }}
                  style={{
                    display: 'flex', justifyContent: 'space-between', padding: '9px 12px',
                    borderRadius: 9, border: `1px solid ${colors.line}`, background: '#fff',
                    cursor: 'pointer', textAlign: 'left',
                  }}
                >
                  <span style={{ fontSize: 13, color: colors.ink, fontFamily: fonts.body }}>{r.full_name}</span>
                  <span style={{ fontSize: 12, fontFamily: fonts.mono, color: colors.muted }}>{r.client_number}</span>
                </button>
              ))}
            </div>
          )}
          <button onClick={onCancel} style={{ marginTop: 10, border: 'none', background: 'transparent', color: colors.muted, fontSize: 12, fontFamily: fonts.body, cursor: 'pointer' }}>
            Annuler
          </button>
        </>
      ) : (
        <form onSubmit={submit}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: colors.forestPale, borderRadius: 9, padding: '9px 12px', marginBottom: 12 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: colors.forest, fontFamily: fonts.body }}>{client.full_name} · {client.client_number}</span>
            <button type="button" onClick={() => setClient(null)} style={{ border: 'none', background: 'transparent', color: colors.forestLight, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body }}>
              Changer
            </button>
          </div>

          <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
            <input
              type="number" required min="10000" value={montant} onChange={(e) => setMontant(e.target.value)}
              placeholder="Montant (FCFA)"
              style={{ flex: 1, padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.mono }}
            />
            <input
              type="number" required min="1" max="60" value={duree} onChange={(e) => setDuree(e.target.value)}
              placeholder="Durée (mois)"
              style={{ width: 140, padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.mono }}
            />
          </div>
          <input
            value={motif} onChange={(e) => setMotif(e.target.value)}
            placeholder="Motif (optionnel)"
            style={{ width: '100%', padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.body, marginBottom: 12 }}
          />

          {error && <p style={{ fontSize: 12, color: colors.danger, fontFamily: fonts.body, marginBottom: 12 }}>{error}</p>}

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="submit" disabled={busy}
              style={{ padding: '9px 18px', borderRadius: 9, border: 'none', background: colors.forest, color: '#fff', fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
            >
              {busy ? 'Création…' : 'Créer la demande'}
            </button>
            <button type="button" onClick={onCancel} style={{ padding: '9px 18px', borderRadius: 9, border: 'none', background: 'transparent', color: colors.muted, fontSize: 12, fontFamily: fonts.body, cursor: 'pointer' }}>
              Annuler
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function ClientVerification() {
  const [reference, setReference] = useState('');
  const [dossier, setDossier] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState([]);

  useEffect(() => {
    fetchCreditRequests('en_verification').then(setPending).catch(() => {});
  }, []);

  const load = async (creditId) => {
    setLoading(true);
    setError('');
    try {
      const result = await fetchCreditDetail(creditId);
      setDossier(result.credit);
      setDocuments(result.documents ?? []);
    } catch (e) {
      setError(e.message ?? 'Dossier introuvable.');
    } finally {
      setLoading(false);
    }
  };

  if (!dossier) {
    return (
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <SectionTitle>Choisir un dossier à vérifier</SectionTitle>
        {pending.length === 0 && (
          <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
            Aucun dossier en attente de vérification.
          </p>
        )}
        {pending.map((r) => (
          <button
            key={r.id}
            onClick={() => load(r.id)}
            style={{
              display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between',
              gap: 16, padding: '14px 20px', border: 'none', borderBottom: `1px solid ${colors.line}`,
              background: 'transparent', cursor: 'pointer', textAlign: 'left',
            }}
          >
            <span style={{ fontSize: 13, color: colors.ink, fontFamily: fonts.body }}>{r.client}</span>
            <span style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>Réf. {r.reference}</span>
          </button>
        ))}
        {error && <p style={{ padding: 16, color: colors.danger, fontSize: 12, fontFamily: fonts.body }}>{error}</p>}
      </Card>
    );
  }

  const complete = documents.length > 0 && documents.every((d) => d.status === 'verifiee');

  return (
    <Card style={{ padding: 20 }}>
      <p style={{ margin: '0 0 16px', fontSize: 14, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
        Dossier en cours — {dossier.client} · Réf. {dossier.reference}
      </p>

      {documents.length === 0 ? (
        <p style={{ fontSize: 12, color: colors.muted, fontFamily: fonts.body, marginBottom: 20 }}>
          Aucune pièce justificative enregistrée pour ce dossier.
        </p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 20 }}>
          {documents.map((doc) => (
            <div
              key={doc.id}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                background: colors.bg, borderRadius: 10, padding: '10px 14px',
              }}
            >
              <span style={{ fontSize: 12, color: colors.ink, fontFamily: fonts.body }}>{doc.kind}</span>
              <Badge tone={doc.status === 'verifiee' ? 'neutral' : doc.status === 'refusee' ? 'danger' : 'gold'}>
                {doc.status === 'verifiee' ? 'Vérifiée' : doc.status === 'refusee' ? 'Refusée' : 'En attente'}
              </Badge>
            </div>
          ))}
        </div>
      )}

      {!complete && documents.length > 0 && (
        <p style={{ fontSize: 11, color: colors.danger, fontFamily: fonts.body, marginBottom: 14 }}>
          Une pièce manque ou reste à vérifier : la validation de premier niveau reste possible depuis
          l'onglet « Demandes entrantes », mais le gestionnaire en sera informé.
        </p>
      )}

      <button
        onClick={() => setDossier(null)}
        style={{
          padding: '11px 20px', borderRadius: 12, border: `1px solid ${colors.line}`,
          background: 'transparent', color: colors.muted, fontSize: 12, fontWeight: 600,
          fontFamily: fonts.body, cursor: 'pointer',
        }}
      >
        Choisir un autre dossier
      </button>
    </Card>
  );
}

function Messaging() {
  const [conversations, setConversations] = useState([]);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    fetchConversations().then((list) => {
      setConversations(list);
      if (list.length > 0) selectConversation(list[0]);
    }).finally(() => setLoading(false));
  }, []);

  const selectConversation = async (conv) => {
    setActive(conv);
    const history = await fetchConversationMessages(conv.id);
    setMessages(history);
  };

  const send = async () => {
    if (!draft.trim() || !active) return;
    const result = await sendAdvisorReply(active.id, draft);
    setMessages((prev) => [...prev, result.message ?? result]);
    setDraft('');
    setSent(true);
    setTimeout(() => setSent(false), 2500);
  };

  if (loading) {
    return <Card style={{ padding: 40, textAlign: 'center' }}>Chargement…</Card>;
  }

  if (!active) {
    return (
      <Card style={{ padding: 40, textAlign: 'center' }}>
        <p style={{ color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>Aucune conversation pour le moment.</p>
      </Card>
    );
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '300px 1fr', gap: 16 }}>
      <Card style={{ padding: 0, overflow: 'hidden', height: 'fit-content' }}>
        <SectionTitle>Conversations</SectionTitle>
        {conversations.map((c) => (
          <button
            key={c.id}
            onClick={() => selectConversation(c)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              width: '100%',
              textAlign: 'left',
              padding: '12px 16px',
              border: 'none',
              borderBottom: `1px solid ${colors.line}`,
              background: active.id === c.id ? colors.forestPale : 'transparent',
              cursor: 'pointer',
            }}
          >
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                background: colors.forestPale,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 12,
                fontWeight: 600,
                color: colors.forestLight,
                fontFamily: fonts.body,
                flexShrink: 0,
              }}
            >
              {c.client[0]}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 12, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
                {c.client}
              </p>
              <p
                style={{
                  margin: '2px 0 0',
                  fontSize: 11,
                  color: colors.muted,
                  fontFamily: fonts.body,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {c.dernier_message}
              </p>
            </div>
            {c.non_lus > 0 && <Badge tone="gold">{c.non_lus}</Badge>}
          </button>
        ))}
      </Card>

      <Card style={{ padding: 20, display: 'flex', flexDirection: 'column', minHeight: 320 }}>
        <p style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
          {active.client}
        </p>
        <p style={{ margin: '0 0 16px', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
          {active.client_number}
        </p>

        <div
          style={{
            flex: 1,
            background: colors.bg,
            borderRadius: 12,
            padding: 16,
            marginBottom: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            overflowY: 'auto',
          }}
        >
          {messages.map((m) => (
            <div
              key={m.id}
              style={{
                background: colors.card,
                border: `1px solid ${colors.line}`,
                borderRadius: 14,
                borderBottomLeftRadius: 4,
                padding: '10px 14px',
                maxWidth: '75%',
                fontSize: 13,
                color: colors.ink,
                fontFamily: fonts.body,
                alignSelf: 'flex-start',
              }}
            >
              {m.body}
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            placeholder="Répondre au client…"
            style={{
              flex: 1,
              padding: '11px 16px',
              borderRadius: 999,
              border: `1px solid ${colors.line}`,
              fontSize: 13,
              fontFamily: fonts.body,
              outline: 'none',
            }}
          />
          <button onClick={send} style={roundBtn(colors.forest, 40)}>
            <Send size={15} color="#fff" />
          </button>
        </div>
        {sent && (
          <p style={{ margin: '10px 0 0', fontSize: 11, color: colors.forestLight, fontFamily: fonts.body }}>
            Message envoyé — une notification push part vers l'application du client.
          </p>
        )}
      </Card>
    </div>
  );
}

const roundBtn = (bg, size = 34) => ({
  width: size,
  height: size,
  borderRadius: size / 2,
  border: 'none',
  background: bg,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
});

const iconBtnStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  border: 'none',
  background: 'transparent',
  color: colors.muted,
  fontSize: 12,
  fontFamily: fonts.body,
  cursor: 'pointer',
};
