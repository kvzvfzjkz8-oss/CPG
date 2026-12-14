import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard, ShieldCheck, Users, Wallet, UserCog, Bell, Package, CalendarClock, Check, X,
  Gavel, KeyRound, History, Calculator, Inbox, Info, Trash2, AlertTriangle, HandCoins, Search,
  SlidersHorizontal, FolderSearch,
} from 'lucide-react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  PieChart, Pie, Cell,
} from 'recharts';
import { colors, fonts, formatFCFA } from '../theme';
import { CreditsEnCoursPanel, ClientDetailModal } from '../components/ClientsCredits';
import { CoffresPanel } from '../components/Coffres';
import CreditManagementView from './CreditManagementView';
import ClientCreditsView from './ClientCreditsView';
import { Card, Badge, Tabs, KpiCard, SectionTitle, DataTable, td } from '../components/UI';
import {
  approveCredit, setUserStatus, fetchUsers, rechercherUtilisateurs, createUser, updateUser, resetClientPin, fetchStatistics, fetchMomoTransactions,
  imprimerRibClient,
  fetchPendingInstallmentAdjustments, decideInstallmentAdjustment,
  fetchPendingCreditDeletionRequests, deciderSuppressionCreditDoubleValidation,
  fetchPendingCommissionItemDeletionRequests, deciderSuppressionCommissionItemDoubleValidation,
  fetchFinalApprovalQueue, grantExceptionAuthorization, fetchExceptionAuthorizations,
  supprimerCreditDoubleValidation,
  fetchDemandesCaisseEnAttente, validerOperationCaisse, validerOperationsCaisseEnLot, rejeterOperationCaisse,
  fetchAuditLog, fetchCaissePrincipale, alimenterCaissePrincipale, fetchToutesLesCaisses,
  renvoyerExcedentsCaisse,
  fetchComptesSoldes, zeroOutAccountBalances,
  simulateCredit, fetchProducts, creerDemandePourClient, searchClientPourDemande,
  fetchCreditApprouvePourClient, ouvrirContratCredit, ouvrirBrouillardCaisse, ouvrirJustificatifCaisse,
  fetchCreditRequests, fetchClientDetail, supprimerClient, fetchClientsDouteux,
  fetchRapportsSuppression, archiverRapportSuppression, restaurerRapportSuppression,
  fetchRapportsSuppressionCredit, archiverRapportSuppressionCredit, restaurerRapportSuppressionCredit,
} from '../api/adminApi';
import { can } from '../auth/roles';
import CatalogView from './CatalogView';
import CommissionView from './CommissionView';
import CommissionHistoryView from './CommissionHistoryView';
import PayrollTrackingView from './PayrollTrackingView';

export default function SupervisorView({ role, ongletDemande }) {
  const [tab, setTab] = useState('vue');

  // La cloche de notifications ouvre directement l'onglet concerné :
  // voir « 3 retraits à valider » puis devoir retrouver l'onglet à la
  // main faisait attendre le guichet pour rien.
  useEffect(() => {
    if (ongletDemande) setTab(ongletDemande.cle);
  }, [ongletDemande]);

  const tabs = [
    { key: 'vue', label: "Vue d'ensemble", icon: LayoutDashboard },
  ];
  if (can(role, 'commission.lire')) {
    tabs.push({ key: 'commission', label: 'Commission', icon: Gavel });
    tabs.push({ key: 'seances', label: 'Historique des séances', icon: History });
  }
  if (can(role, 'demandes.lire')) {
    tabs.push({ key: 'demandes', label: 'Demandes en attente', icon: Inbox });
  }
  if (can(role, 'demandes.lire')) {
    tabs.push({ key: 'credits-actifs', label: 'Crédits en cours', icon: Wallet });
    tabs.push({ key: 'credits-client', label: 'Crédits du client', icon: FolderSearch });
  }
  // Gestion des credits : le gestionnaire y propose, le directeur y
  // valide, et l'operateur y donne son accord. Place juste apres
  // « Credits en cours » parce que c'est le meme sujet vu autrement :
  // l'un montre l'etat, l'autre permet d'agir dessus.
  if (can(role, 'credits.lire_modifications')) {
    tabs.push({ key: 'gestion-credits', label: 'Gestion des crédits', icon: SlidersHorizontal });
  }
  if (can(role, 'credits.simuler')) {
    tabs.push({ key: 'simulation', label: 'Simulation', icon: Calculator });
  }
  if (can(role, 'demandes.approuver_final')) {
    tabs.push({ key: 'validation', label: 'Approbation finale', icon: ShieldCheck });
  }
  tabs.push(
    { key: 'catalogue', label: 'Catalogue', icon: Package },
    { key: 'utilisateurs', label: 'Utilisateurs', icon: Users },
    { key: 'momo', label: 'Mobile Money', icon: Wallet },
  );
  if (can(role, 'operations.decider_correction_echeance')) {
    tabs.push({ key: 'corrections', label: 'Corrections d\'échéances', icon: CalendarClock });
  }
  if (can(role, 'credits.decider_suppression_double_validation')) {
    tabs.push({ key: 'suppressions-credit', label: 'Suppressions à confirmer', icon: Trash2 });
  }
  if (can(role, 'commission.decider_suppression_double_validation')) {
    tabs.push({ key: 'suppressions-commission', label: 'Suppressions commission à confirmer', icon: Trash2 });
  }
  if (can(role, 'commission.autoriser_exception')) {
    tabs.push({ key: 'exceptions', label: 'Autorisations d\'exception', icon: KeyRound });
  }
  if (can(role, 'caisse.valider')) {
    tabs.push({ key: 'caisse', label: 'Validations caisse', icon: Wallet });
  }
  if (can(role, 'caisse.suivi_paie')) {
    tabs.push({ key: 'suivi-paie', label: 'Suivi de la paie', icon: HandCoins });
  }
  if (can(role, 'coffres.lire')) {
    tabs.push({ key: 'coffres', label: 'Coffres', icon: Package });
  }
  if (can(role, 'audit.lire')) {
    tabs.push({ key: 'audit', label: "Journal d'activité", icon: History });
  }
  if (can(role, 'rapports_suppression.archiver')) {
    tabs.push({ key: 'rapports-suppression', label: 'Corbeille', icon: Trash2 });
  }

  return (
    <div>
      <Tabs
        value={tab}
        onChange={setTab}
        options={tabs}
      />
      {tab === 'vue' && <Overview onOuvrirCredits={() => setTab('credits-actifs')} />}
      {tab === 'commission' && <CommissionView role={role} />}
      {tab === 'seances' && <CommissionHistoryView />}
      {tab === 'demandes' && <DemandesEnAttenteLectureSeule role={role} />}
      {tab === 'credits-actifs' && <CreditsEnCoursPanel role={role} />}
      {tab === 'credits-client' && <ClientCreditsView />}
      {tab === 'gestion-credits' && <CreditManagementView role={role} />}
      {tab === 'simulation' && <SimulationPanel />}
      {tab === 'validation' && <FinalValidation />}
      {tab === 'catalogue' && <CatalogView role={role} />}
      {tab === 'utilisateurs' && <UserManagement role={role} />}
      {tab === 'momo' && <MomoSupervision />}
      {tab === 'corrections' && <PendingAdjustments />}
      {tab === 'suppressions-credit' && <PendingCreditDeletions />}
      {tab === 'suppressions-commission' && <PendingCommissionItemDeletions />}
      {tab === 'exceptions' && <ExceptionAuthorizations />}
      {tab === 'caisse' && <CaisseValidation />}
      {tab === 'suivi-paie' && <PayrollTrackingView />}
      {tab === 'coffres' && <CoffresPanel role={role} />}
      {tab === 'audit' && <AuditLog />}
      {tab === 'rapports-suppression' && (
        <>
          <RapportsSuppression />
          <RapportsSuppressionCredit />
        </>
      )}
    </div>
  );
}

const tooltipStyle = {
  borderRadius: 10,
  border: `1px solid ${colors.line}`,
  fontFamily: fonts.body,
  fontSize: 12,
};

function Overview({ onOuvrirCredits }) {
  const [stats, setStats] = useState(null);
  const [douteux, setDouteux] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchStatistics().then(setStats).finally(() => setLoading(false));
    // En tête de page, avant tout le reste : ce sont les dossiers qui
    // demandent une action, pas des statistiques à contempler.
    fetchClientsDouteux().then(setDouteux).catch(() => setDouteux(null));
  }, []);

  if (loading || !stats) {
    return <Card style={{ padding: 40, textAlign: 'center' }}>Chargement…</Card>;
  }

  const { kpis: k, creditsParMois, segments } = stats;
  const kpiCards = [
    { label: 'Crédits actifs', value: String(k.credits_actifs), delta: '', up: true },
    // « Encours » = ce qui reste a recouvrer, et non les capitaux
    // accordes : ce second chiffre ne baissait jamais quand les clients
    // remboursaient. Le capital accorde reste visible en dessous — il
    // dit le volume d'activite, quand l'encours dit le risque porte.
    {
      label: 'Encours total',
      value: `${formatFCFA(k.encours_total)} F`,
      delta: k.capital_accorde ? `${formatFCFA(k.capital_accorde)} F accordés` : '',
      up: true,
    },
    // L'angle mort : entre la validation en seance et le deblocage, un
    // dossier quittait « en attente » sans entrer dans « credits
    // actifs ». Ce que le directeur vient de signer doit rester visible
    // jusqu'a ce que l'argent sorte.
    {
      label: 'Validés, en attente de déblocage',
      value: String(k.valides_en_attente ?? 0),
      delta: Number(k.valides_en_attente) > 0 ? `${formatFCFA(k.valides_en_attente_montant)} F` : '',
      up: true,
    },
    { label: 'Dossiers en attente', value: String(k.en_attente), delta: '', up: true },
    { label: 'Échéances en retard', value: String(k.echeances_en_retard), delta: '', up: k.echeances_en_retard === 0 },
  ];
  const palette = [colors.forest, colors.gold, colors.forestLight, colors.muted, colors.danger, colors.ink];
  const clientSegments = segments.map((s, i) => ({
    name: s.segment, value: Number(s.clients), color: palette[i % palette.length],
  }));
  const monthlyCredits = creditsParMois.map((m) => ({ mois: m.mois, credits: Number(m.credits) }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {douteux && douteux.clients.length > 0 && (
        <Card style={{ padding: 0, overflow: 'hidden', border: `1.5px solid ${colors.danger}` }}>
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            gap: 12, padding: '12px 20px', background: colors.dangerPale,
            borderBottom: `1px solid ${colors.danger}`,
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, color: colors.danger, fontFamily: fonts.body }}>
              <AlertTriangle size={16} />
              {douteux.clients.length} client{douteux.clients.length > 1 ? 's' : ''} douteux
            </span>
            <span style={{ fontSize: 12, color: colors.danger, fontFamily: fonts.body }}>
              {formatFCFA(douteux.totalDecouvert)} F de découvert · négatifs depuis plus de {douteux.seuilJours} jours
            </span>
          </div>
          {douteux.clients.map((c) => (
            <div key={c.client_id} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              gap: 16, padding: '11px 20px', borderBottom: `1px solid ${colors.line}`,
            }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.danger, fontFamily: fonts.body }}>
                  {c.client}
                </p>
                <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                  {c.client_number} · {c.employer ?? '—'}
                  {c.credits_en_cours > 0 && ` · ${c.credits_en_cours} crédit${c.credits_en_cours > 1 ? 's' : ''} en cours`}
                  {Number(c.reste_du) > 0 && ` · reste ${formatFCFA(c.reste_du)} F à rembourser`}
                </p>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: colors.danger, fontFamily: fonts.mono }}>
                  {formatFCFA(c.solde)} F
                </p>
                <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.danger, fontFamily: fonts.body }}>
                  depuis {c.jours_de_decouvert} jours
                </p>
              </div>
            </div>
          ))}
        </Card>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16 }}>
        {kpiCards.map((c) => (
          c.label === 'Crédits actifs' ? (
            <button
              key={c.label}
              onClick={onOuvrirCredits}
              title="Voir la liste des crédits en cours"
              style={{ border: 'none', background: 'transparent', padding: 0, textAlign: 'left', cursor: 'pointer' }}
            >
              <KpiCard {...c} />
            </button>
          ) : (
            <KpiCard key={c.label} {...c} />
          )
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16 }}>
        <Card style={{ padding: 20 }}>
          <p style={{ margin: '0 0 16px', fontSize: 14, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
            Crédits accordés par mois
          </p>
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={monthlyCredits}>
              <defs>
                <linearGradient id="creditGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={colors.forest} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={colors.forest} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={colors.line} />
              <XAxis
                dataKey="mois"
                tick={{ fontSize: 11, fontFamily: fonts.body, fill: colors.muted }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fontFamily: fonts.body, fill: colors.muted }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip contentStyle={tooltipStyle} />
              <Area
                type="monotone"
                dataKey="credits"
                stroke={colors.forest}
                fill="url(#creditGradient)"
                strokeWidth={2}
              />
            </AreaChart>
          </ResponsiveContainer>
        </Card>

        <Card style={{ padding: 20 }}>
          <p style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
            Répartition des clients
          </p>
          <ResponsiveContainer width="100%" height={160}>
            <PieChart>
              <Pie
                data={clientSegments}
                dataKey="value"
                nameKey="name"
                innerRadius={42}
                outerRadius={68}
                paddingAngle={2}
              >
                {clientSegments.map((s, i) => (
                  <Cell key={i} fill={s.color} />
                ))}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} />
            </PieChart>
          </ResponsiveContainer>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 }}>
            {clientSegments.map((s) => (
              <div key={s.name} style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 4, background: s.color }} />
                  <span style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>{s.name}</span>
                </span>
                <span style={{ fontSize: 11, fontWeight: 600, color: colors.ink, fontFamily: fonts.mono }}>
                  {s.value}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function FinalValidation() {
  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [toast, setToast] = useState('');
  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null);
  const [deleteMotif, setDeleteMotif] = useState('');
  const [deleteError, setDeleteError] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const queue = await fetchFinalApprovalQueue();
      setPending(queue);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const approve = async (r) => {
    setBusy(r.id);
    try {
      await approveCredit(r.id);
      setToast(`Crédit ${r.id} approuvé — fonds débloqués, notification envoyée à ${r.client}.`);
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
      await supprimerCreditDoubleValidation(r.id, deleteMotif.trim());
      setToast(`${r.client} — dossier supprimé avant déblocage des fonds.`);
      setPending((prev) => prev.filter((x) => x.id !== r.id));
      setConfirmingDeleteId(null);
      setDeleteMotif('');
      setTimeout(() => setToast(''), 4000);
    } catch (e) {
      setDeleteError(e.message ?? 'Suppression impossible.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {toast && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            background: colors.goldPale,
            border: `1px solid ${colors.gold}`,
            borderRadius: 12,
            padding: '11px 16px',
            marginBottom: 16,
            fontSize: 12,
            color: colors.goldDark,
            fontFamily: fonts.body,
          }}
        >
          <Bell size={14} /> {toast}
        </div>
      )}

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <SectionTitle>
          {loading ? 'Chargement…' : `${pending.length} dossier${pending.length > 1 ? 's' : ''} en attente d'approbation finale`}
        </SectionTitle>
        <p style={{ margin: 0, padding: '0 20px 14px', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
          Uniquement les dossiers déjà passés par le comité de crédit puis revalidés par un opérateur.
          C'est ici que les fonds sont réellement débloqués.
        </p>

        {!loading && pending.length === 0 && (
          <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
            Aucun dossier en attente.
          </p>
        )}

        {pending.map((r) => (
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
                {r.poste} · Réf. {r.id} · double validation faite
              </p>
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
              <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                {r.duree} mois
              </p>
            </div>
            {confirmingDeleteId !== r.id && (
              <button
                onClick={() => setConfirmingDeleteId(r.id)}
                title="Supprimer ce dossier avant déblocage des fonds"
                style={{ border: 'none', background: 'transparent', color: colors.danger, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body }}
              >
                Supprimer
              </button>
            )}
            <button onClick={() => approve(r)} disabled={busy === r.id} style={actionBtn(colors.forest, '#fff')}>
              <Check size={12} style={{ marginRight: 4 }} /> Approuver et débloquer les fonds
            </button>
          </div>
        ))}
      </Card>
    </>
  );
}

/**
 * Autorisations d'exception : réservé au directeur. Permet à un client
 * qui a déjà un crédit actif de repasser en commission pour un second
 * dossier — sans quoi le dépôt en commission serait bloqué.
 */
function ExceptionAuthorizations() {
  const [clientId, setClientId] = useState('');
  const [motif, setMotif] = useState('');
  const [granted, setGranted] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const list = await fetchExceptionAuthorizations();
      setGranted(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await grantExceptionAuthorization(clientId.trim(), motif.trim());
      setToast(`Autorisation accordée pour ${clientId.trim()}.`);
      setTimeout(() => setToast(''), 5000);
      setClientId('');
      setMotif('');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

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

      <Card style={{ padding: 20, marginBottom: 16 }}>
        <p style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
          Accorder une autorisation d'exception
        </p>
        <p style={{ margin: '0 0 16px', fontSize: 12, color: colors.muted, fontFamily: fonts.body }}>
          Un client qui a déjà un crédit en cours ne peut pas être redéposé en commission pour un second
          dossier sans cette autorisation, accordée au cas par cas et consommée une seule fois.
        </p>
        {error && (
          <p style={{ margin: '0 0 12px', fontSize: 12, color: colors.danger, fontFamily: fonts.body }}>{error}</p>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr auto', gap: 10, alignItems: 'flex-end' }}>
          <div>
            <p style={{ margin: '0 0 5px', fontSize: 10, fontWeight: 600, color: colors.muted, fontFamily: fonts.body, textTransform: 'uppercase' }}>
              Numéro client
            </p>
            <input
              style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: '100%', boxSizing: 'border-box' }}
              placeholder="ex. CPG-00931" value={clientId} onChange={(e) => setClientId(e.target.value)}
            />
          </div>
          <div>
            <p style={{ margin: '0 0 5px', fontSize: 10, fontWeight: 600, color: colors.muted, fontFamily: fonts.body, textTransform: 'uppercase' }}>
              Motif
            </p>
            <input
              style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: '100%', boxSizing: 'border-box' }}
              placeholder="Pourquoi cette exception ?" value={motif} onChange={(e) => setMotif(e.target.value)}
            />
          </div>
          <button
            onClick={submit}
            disabled={!clientId.trim() || motif.trim().length < 5 || busy}
            style={actionBtn(colors.forest, '#fff')}
          >
            Accorder
          </button>
        </div>
      </Card>

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <SectionTitle>
          {loading ? 'Chargement…' : `${granted.length} autorisation${granted.length > 1 ? 's' : ''} non consommée${granted.length > 1 ? 's' : ''}`}
        </SectionTitle>
        {!loading && granted.length === 0 && (
          <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
            Aucune autorisation en attente d'utilisation.
          </p>
        )}
        {granted.map((a) => (
          <div key={a.id} style={{ padding: '14px 20px', borderBottom: `1px solid ${colors.line}` }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
              {a.client}
            </p>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
              {a.motif} · accordée le {new Date(a.grantedAt).toLocaleDateString('fr-FR')}
            </p>
          </div>
        ))}
      </Card>
    </div>
  );
}

function SimulationPanel() {
  const [products, setProducts] = useState([]);
  const [productId, setProductId] = useState('');
  const [montant, setMontant] = useState('');
  const [duree, setDuree] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Un produit de nature « decouvert » ne se lit pas comme un crédit :
  // le compte sera DÉBITÉ et non crédité, et il n'y aura pas
  // d'échéancier. L'écran doit le dire avant la simulation, sinon le
  // gestionnaire propose au client l'inverse de ce qui va se passer.
  const produitChoisi = products.find((p) => p.id === productId);
  const estDecouvert = produitChoisi?.nature === 'decouvert';

  useEffect(() => {
    fetchProducts().then((list) => {
      setProducts(list.filter((p) => p.status === 'actif'));
    });
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const data = await simulateCredit({
        produitId: productId || undefined,
        montant: Number(montant),
        duree: Number(duree),
      });
      setResult(data);
    } catch (err) {
      setError(err.message ?? 'Simulation impossible avec ces paramètres.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: 20, alignItems: 'start' }}>
      <Card style={{ padding: 20 }}>
        <p style={{ margin: '0 0 16px', fontSize: 14, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
          Simuler un crédit
        </p>
        <form onSubmit={submit}>
          <label style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>Produit</label>
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            style={{ width: '100%', padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.body, margin: '6px 0 14px' }}
          >
            <option value="">Barème par défaut (générique)</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}{p.nature === 'decouvert' ? ' — découvert' : ''}
              </option>
            ))}
          </select>

          {estDecouvert && (
            <div style={{
              background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 10,
              padding: '10px 12px', margin: '0 0 14px',
            }}>
              <p style={{ margin: 0, fontSize: 11, fontWeight: 700, color: colors.goldDark, fontFamily: fonts.body }}>
                Découvert autorisé — un droit à débit, pas un versement
              </p>
              <p style={{ margin: '4px 0 0', fontSize: 11, color: colors.goldDark, fontFamily: fonts.body, lineHeight: 1.5 }}>
                L'approbation ne crédite pas le compte : elle ouvre une autorisation. Le client
                retire ensuite au guichet, en une ou plusieurs fois, et c'est le retrait qui met son
                compte en négatif — jusqu'à la limite accordée, même si le solde est déjà négatif.
                Il n'y a pas d'échéancier : le découvert se rembourse à mesure que le compte se
                renfloue, et l'intérêt du mois porte sur ce qui reste à découvert. La mensualité et
                le total dû ci-contre sont donc indicatifs, ce ne sont pas des échéances.
              </p>
            </div>
          )}

          <label style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>Montant demandé (FCFA)</label>
          <input
            type="number" required min="10000" value={montant}
            onChange={(e) => setMontant(e.target.value)}
            placeholder="ex. 500000"
            style={{ width: '100%', padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.mono, margin: '6px 0 14px' }}
          />

          <label style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>Durée (mois)</label>
          <input
            type="number" required min="1" max="120" value={duree}
            onChange={(e) => setDuree(e.target.value)}
            placeholder="ex. 12"
            style={{ width: '100%', padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.mono, margin: '6px 0 16px' }}
          />

          {error && <p style={{ fontSize: 12, color: colors.danger, fontFamily: fonts.body, marginBottom: 14 }}>{error}</p>}

          <button
            type="submit" disabled={busy}
            style={{ width: '100%', padding: '11px 0', borderRadius: 10, border: 'none', background: colors.forest, color: '#fff', fontSize: 13, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
          >
            {busy ? 'Calcul…' : 'Simuler'}
          </button>
        </form>
        <p style={{ margin: '12px 0 0', fontSize: 10, color: colors.muted, fontFamily: fonts.body }}>
          Calcul indicatif, rien n'est enregistré — utile pour expliquer des mensualités à un client au guichet ou au téléphone.
        </p>
      </Card>

      {result && (
        <Card style={{ padding: 20 }}>
          <p style={{ margin: '0 0 4px', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
            {result.produit ? result.produit.nom : 'Barème par défaut'} · {pct(result.tauxMensuel)}/mois
          </p>
          <p style={{ margin: '0 0 20px', fontSize: 20, fontWeight: 700, color: colors.ink, fontFamily: fonts.mono }}>
            {formatFCFA(result.montant)} F sur {result.duree} mois
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16, marginBottom: 20 }}>
            <div style={{ background: colors.forestPale, borderRadius: 12, padding: 16 }}>
              <p style={{ margin: 0, fontSize: 10, color: colors.forestLight, fontFamily: fonts.body }}>Mensualité</p>
              <p style={{ margin: '4px 0 0', fontSize: 18, fontWeight: 700, color: colors.forest, fontFamily: fonts.mono }}>
                {formatFCFA(result.monthlyPayment)} F
              </p>
            </div>
            <div style={{ background: colors.bg, borderRadius: 12, padding: 16 }}>
              <p style={{ margin: 0, fontSize: 10, color: colors.muted, fontFamily: fonts.body }}>Net reçu par le client</p>
              <p style={{ margin: '4px 0 0', fontSize: 18, fontWeight: 700, color: colors.ink, fontFamily: fonts.mono }}>
                {formatFCFA(result.netReceived)} F
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[
              ['Frais de dossier', result.fileFee],
              ['Total des intérêts', result.totalInterest],
              ['Total dû (capital + intérêts)', result.totalDue],
              ['Coût total du crédit', result.totalCost],
            ].map(([label, value]) => (
              <div key={label} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${colors.line}` }}>
                <span style={{ fontSize: 12, color: colors.muted, fontFamily: fonts.body }}>{label}</span>
                <span style={{ fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.mono }}>{formatFCFA(value)} F</span>
              </div>
            ))}
          </div>

          {estDecouvert && (
            <p style={{
              margin: '16px 0 0', fontSize: 11, color: colors.goldDark, fontFamily: fonts.body,
              background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 10,
              padding: '10px 12px', lineHeight: 1.5,
            }}>
              Produit de type découvert : « Mensualité » doit se lire comme l'intérêt du premier
              mois si l'autorisation est tirée en entier — il décroîtra ensuite avec l'encours.
              « Net reçu par le client » est le montant qu'il pourra retirer au guichet. Aucune
              échéance ne sera créée.
            </p>
          )}

          <p style={{ margin: '16px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body, fontStyle: 'italic' }}>
            {result.avertissement}
          </p>

          <div style={{ marginTop: 16, paddingTop: 16, borderTop: `1px solid ${colors.line}` }}>
            <CreateFromSimulation montant={Number(montant)} duree={Number(duree)} produitId={productId || undefined} />
          </div>
        </Card>
      )}
    </div>
  );
}

function CreateFromSimulation({ montant, duree, produitId }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [resultats, setResultats] = useState([]);
  const [client, setClient] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (query.trim().length < 2) { setResultats([]); return; }
    const t = setTimeout(() => {
      searchClientPourDemande(query.trim()).then(setResultats).catch(() => setResultats([]));
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await creerDemandePourClient({ clientId: client.id, montant, duree, produitId });
      setDone(r.reference);
    } catch (err) {
      setError(err.message ?? 'La création a échoué.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <p style={{ margin: 0, fontSize: 12, color: colors.forestLight, fontFamily: fonts.body, fontWeight: 600 }}>
        Demande {done} créée pour {client.full_name} — en attente de validation niveau 1.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        style={{ padding: '9px 16px', borderRadius: 9, border: 'none', background: colors.forest, color: '#fff', fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
      >
        Créer cette demande pour un client
      </button>
    );
  }

  return (
    <div>
      {!client ? (
        <>
          <input
            autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Nom du client ou numéro de compte"
            style={{ width: '100%', padding: '9px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.body }}
          />
          {resultats.map((r) => (
            <button
              key={r.id}
              onClick={() => { setClient(r); setResultats([]); setQuery(''); }}
              style={{ display: 'flex', justifyContent: 'space-between', width: '100%', padding: '8px 12px', marginTop: 6, borderRadius: 8, border: `1px solid ${colors.line}`, background: colors.bg, cursor: 'pointer', textAlign: 'left' }}
            >
              <span style={{ fontSize: 12, fontFamily: fonts.body }}>{r.full_name}</span>
              <span style={{ fontSize: 11, fontFamily: fonts.mono, color: colors.muted }}>{r.client_number}</span>
            </button>
          ))}
        </>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: colors.forest, fontFamily: fonts.body }}>{client.full_name}</span>
          <button onClick={create} disabled={busy} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: colors.forest, color: '#fff', fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}>
            {busy ? 'Création…' : 'Confirmer'}
          </button>
          <button onClick={() => setClient(null)} style={{ border: 'none', background: 'transparent', color: colors.muted, fontSize: 11, fontFamily: fonts.body, cursor: 'pointer' }}>
            Changer
          </button>
        </div>
      )}
      {error && <p style={{ fontSize: 12, color: colors.danger, fontFamily: fonts.body, marginTop: 8 }}>{error}</p>}
    </div>
  );
}

function CaissePrincipalePanel() {
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [montant, setMontant] = useState('');
  const [motif, setMotif] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');

  const flash = (text) => {
    setToast(text);
    setTimeout(() => setToast(''), 6000);
  };

  const load = () => {
    setLoading(true);
    fetchCaissePrincipale().then(setInfo).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await alimenterCaissePrincipale(Number(montant), motif);
      flash(`${formatFCFA(Number(montant))} F ajoutés à la caisse principale.`);
      setMontant('');
      setMotif('');
      setShowForm(false);
      load();
    } catch (err) {
      flash(err.message ?? 'Alimentation impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginBottom: 20 }}>
      {toast && (
        <div style={{
          background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', marginBottom: 16, fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}

      <Card style={{ padding: 20, background: colors.forest, marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <p style={{ margin: 0, fontSize: 11, color: '#B7CFC2', fontFamily: fonts.body }}>
              Caisse principale de l'entreprise
            </p>
            <p style={{ margin: '6px 0 0', fontSize: 28, fontWeight: 700, color: '#fff', fontFamily: fonts.mono }}>
              {loading ? '—' : `${formatFCFA(info.solde)} F`}
            </p>
            <p style={{ margin: '4px 0 0', fontSize: 11, color: '#B7CFC2', fontFamily: fonts.body }}>
              Alimente les réapprovisionnements des caissières — jamais plus que ce solde ne peut être transféré.
            </p>
          </div>
          <button
            onClick={() => setShowForm((v) => !v)}
            style={{
              padding: '9px 16px', borderRadius: 10, border: 'none', background: colors.gold,
              color: colors.forest, fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            + Alimenter
          </button>
        </div>

        {showForm && (
          <form onSubmit={submit} style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid rgba(255,255,255,0.15)' }}>
            <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
              <input
                type="number" min="1000" required autoFocus
                value={montant}
                onChange={(e) => setMontant(e.target.value)}
                placeholder="Montant (FCFA)"
                style={{ flex: 1, padding: '10px 14px', borderRadius: 9, border: 'none', fontSize: 13, fontFamily: fonts.mono }}
              />
              <input
                required
                value={motif}
                onChange={(e) => setMotif(e.target.value)}
                placeholder="Motif — ex : retrait bancaire apporté au bureau"
                style={{ flex: 2, padding: '10px 14px', borderRadius: 9, border: 'none', fontSize: 13, fontFamily: fonts.body }}
              />
            </div>
            <button
              type="submit" disabled={busy}
              style={{ padding: '9px 18px', borderRadius: 9, border: 'none', background: '#fff', color: colors.forest, fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
            >
              Confirmer
            </button>
          </form>
        )}
      </Card>

      {!loading && info.mouvements.length > 0 && (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <SectionTitle>Derniers mouvements</SectionTitle>
          {info.mouvements.slice(0, 8).map((m) => (
            <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 20px', borderBottom: `1px solid ${colors.line}` }}>
              <div>
                <p style={{ margin: 0, fontSize: 12, color: colors.ink, fontFamily: fonts.body }}>
                  {m.type === 'alimentation' ? 'Alimentation' : `Transfert vers ${m.caissier}`}
                  {m.motif ? ` — ${m.motif}` : ''}
                </p>
                <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                  {new Date(m.created_at).toLocaleString('fr-FR')}
                </p>
              </div>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 600, fontFamily: fonts.mono, color: m.type === 'alimentation' ? colors.forestLight : colors.danger }}>
                {m.type === 'alimentation' ? '+' : '−'}{formatFCFA(m.montant)} F
              </p>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

/**
 * Solde courant de chaque caissière, pour le directeur — distinct de la
 * caisse principale : ici on voit l'argent que chaque caissière a
 * physiquement entre les mains en ce moment.
 */
function CaissesCaissiersPanel() {
  const [caisses, setCaisses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [erreur, setErreur] = useState('');
  const [busy, setBusy] = useState(false);
  const [resultat, setResultat] = useState(null);

  const load = () => {
    setLoading(true);
    setErreur('');
    fetchToutesLesCaisses()
      .then(setCaisses)
      .catch((e) => setErreur(e.message || 'Chargement impossible.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  // Le renvoi part seul a 15h30 et repasse a 19h. Ce bouton sert quand
  // le serveur etait arrete a ces heures-la : une tache planifiee
  // manquee ne se rejoue pas d'elle-meme.
  const renvoyer = () => {
    setBusy(true);
    setErreur('');
    setResultat(null);
    renvoyerExcedentsCaisse()
      .then((r) => { setResultat(r); load(); })
      .catch((e) => setErreur(e.message || 'Renvoi impossible.'))
      .finally(() => setBusy(false));
  };

  const enRetard = caisses.filter((c) => Number(c.excedentRestant) > 0);

  return (
    <Card style={{ padding: 0, overflow: 'hidden', marginBottom: 16 }}>
      <SectionTitle
        right={
          <button
            onClick={renvoyer}
            disabled={busy}
            style={{
              border: `1px solid ${colors.forest}`, background: 'transparent', borderRadius: 8,
              padding: '6px 12px', fontSize: 11, fontWeight: 600, color: colors.forest,
              fontFamily: fonts.body, cursor: busy ? 'default' : 'pointer',
            }}
          >
            {busy ? 'Renvoi…' : 'Renvoyer les excédents maintenant'}
          </button>
        }
      >
        Solde des caisses des caissières
      </SectionTitle>

      <p style={{ margin: 0, padding: '10px 20px', fontSize: 11, color: colors.muted, fontFamily: fonts.body, borderBottom: `1px solid ${colors.line}` }}>
        Le logiciel clôture les caisses non clôturées à 15h30 et renvoie ce qui dépasse le fonds
        de caisse. Un second passage a lieu à 19h pour ce qui est entré après.
      </p>

      {erreur && (
        <div style={{ padding: '12px 20px', borderBottom: `1px solid ${colors.line}` }}>
          <p style={{ margin: 0, fontSize: 12, color: colors.danger, fontFamily: fonts.body }}>{erreur}</p>
          <button
            onClick={load}
            style={{ marginTop: 6, border: 'none', background: 'transparent', cursor: 'pointer', color: colors.forest, fontSize: 12, fontWeight: 600, fontFamily: fonts.body, textDecoration: 'underline', padding: 0 }}
          >
            Réessayer
          </button>
        </div>
      )}

      {resultat && (
        <p style={{ margin: 0, padding: '12px 20px', fontSize: 12, color: colors.forest, fontFamily: fonts.body, background: colors.forestPale, borderBottom: `1px solid ${colors.line}` }}>
          {formatFCFA(resultat.renvoye)} F renvoyés à la caisse principale
          {resultat.echecs > 0 && ` — ${resultat.echecs} caisse(s) en échec`}.
        </p>
      )}

      {!loading && !erreur && caisses.length === 0 && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucune caissière active.
        </p>
      )}

      {caisses.map((c) => {
        const reste = Number(c.excedentRestant);
        return (
          <div key={c.caissierId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '12px 20px', borderBottom: `1px solid ${colors.line}` }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
                {c.caissier}
              </p>
              <p style={{ margin: '2px 0 0', fontSize: 10, color: reste > 0 ? colors.danger : colors.muted, fontFamily: fonts.body }}>
                {!c.cloturee && `Pas encore clôturée aujourd'hui`}
                {c.cloturee && c.clotureeParLeLogiciel && `Clôturée par le logiciel à 15h30 — ${formatFCFA(c.excedentRenvoye)} F renvoyés`}
                {c.cloturee && !c.clotureeParLeLogiciel && `Clôturée par elle-même — ${formatFCFA(c.excedentRenvoye)} F renvoyés`}
                {reste > 0 && ` · ${formatFCFA(reste)} F encore au-delà du fonds de caisse`}
              </p>
            </div>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, fontFamily: fonts.mono, flexShrink: 0, color: c.solde < 0 ? colors.danger : colors.ink }}>
              {formatFCFA(c.solde)} F
            </p>
          </div>
        );
      })}

      {enRetard.length > 0 && (
        <p style={{ margin: 0, padding: '12px 20px', fontSize: 11, color: colors.danger, fontFamily: fonts.body }}>
          {enRetard.length} caisse(s) portent encore de l'argent au-delà du fonds de caisse.
        </p>
      )}
    </Card>
  );
}


/**
 * Zone dangereuse, réservée au directeur : remise à zéro du solde de
 * comptes clients choisis — filtrés (positifs/négatifs/tous) et/ou
 * recherchés par nom, puis sélectionnés un par un ou en bloc. Rien ne
 * se fait sans sélection explicite ; double confirmation (motif +
 * saisie littérale « CONFIRMER ») avant l'envoi.
 */
function ZeroOutBalancesPanel() {
  const [open, setOpen] = useState(false);
  const [comptes, setComptes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [recherche, setRecherche] = useState('');
  const [filtreSolde, setFiltreSolde] = useState('positif');
  const [selection, setSelection] = useState(() => new Set());
  const [motif, setMotif] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    fetchComptesSoldes(recherche, filtreSolde)
      .then(setComptes)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!open) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, filtreSolde]);

  const search = (e) => {
    e.preventDefault();
    load();
  };

  const toggle = (accountId) => {
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  };

  const toggleAll = () => {
    setSelection((prev) => (
      prev.size === comptes.length
        ? new Set()
        : new Set(comptes.map((c) => c.accountId))
    ));
  };

  const submit = async () => {
    setError('');
    if (selection.size === 0) {
      setError('Sélectionnez au moins un compte.');
      return;
    }
    if (motif.trim().length < 5) {
      setError('Un motif est requis (5 caractères minimum).');
      return;
    }
    if (confirmation.trim().toUpperCase() !== 'CONFIRMER') {
      setError('Tapez CONFIRMER pour valider cette action irréversible.');
      return;
    }
    setBusy(true);
    try {
      const r = await zeroOutAccountBalances([...selection], motif.trim());
      setResult(r);
      setSelection(new Set());
      setMotif('');
      setConfirmation('');
      load();
    } catch (err) {
      setError(err.message ?? 'Échec de la remise à zéro.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ padding: 20, marginBottom: 16, border: `1px solid ${colors.danger}`, background: colors.dangerPale }}>
      <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.danger, fontFamily: fonts.body }}>
        Zone dangereuse — remise à zéro des soldes
      </p>
      <p style={{ margin: '6px 0 14px', fontSize: 12, color: colors.ink, fontFamily: fonts.body }}>
        Filtre et sélectionne les comptes clients à remettre à 0 — individuellement ou en groupe.
        Action irréversible : chaque compte sélectionné reçoit une écriture d'ajustement qui annule son solde.
      </p>

      {result && (
        <p style={{ margin: '0 0 12px', fontSize: 12, color: colors.forestLight, fontFamily: fonts.body }}>
          {result.comptesAjustes} compte{result.comptesAjustes > 1 ? 's' : ''} remis à zéro.
        </p>
      )}

      {!open && (
        <button
          onClick={() => setOpen(true)}
          style={{ padding: '9px 16px', borderRadius: 9, border: 'none', background: colors.danger, color: '#fff', fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
        >
          Gérer les soldes clients…
        </button>
      )}

      {open && (
        <div>
          <form onSubmit={search} style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <select
              value={filtreSolde}
              onChange={(e) => setFiltreSolde(e.target.value)}
              style={{ padding: '9px 10px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }}
            >
              <option value="positif">Soldes positifs</option>
              <option value="negatif">Soldes négatifs</option>
              <option value="non_nul">Tous les soldes non nuls</option>
              <option value="">Tous les comptes</option>
            </select>
            <input
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder="Rechercher un client (nom, numéro)…"
              style={{ flex: 1, padding: '9px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }}
            />
            <button
              type="submit"
              style={{ padding: '9px 14px', borderRadius: 9, border: 'none', background: colors.forest, color: '#fff', fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
            >
              Filtrer
            </button>
          </form>

          <div style={{ border: `1px solid ${colors.line}`, borderRadius: 10, background: '#fff', marginBottom: 12, maxHeight: 320, overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: `1px solid ${colors.line}`, background: colors.bg }}>
              <input type="checkbox" checked={comptes.length > 0 && selection.size === comptes.length} onChange={toggleAll} disabled={comptes.length === 0} />
              <span style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                {loading ? 'Chargement…' : `${comptes.length} compte${comptes.length > 1 ? 's' : ''} · ${selection.size} sélectionné${selection.size > 1 ? 's' : ''}`}
              </span>
            </div>
            {!loading && comptes.length === 0 && (
              <p style={{ padding: 20, textAlign: 'center', color: colors.muted, fontSize: 12, fontFamily: fonts.body }}>
                Aucun compte ne correspond à ce filtre.
              </p>
            )}
            {comptes.map((c) => (
              <label
                key={c.accountId}
                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderBottom: `1px solid ${colors.line}`, cursor: 'pointer' }}
              >
                <input type="checkbox" checked={selection.has(c.accountId)} onChange={() => toggle(c.accountId)} />
                <span style={{ flex: 1, fontSize: 12, color: colors.ink, fontFamily: fonts.body }}>
                  {c.clientNom} {c.clientNumero ? `· ${c.clientNumero}` : ''}
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, fontFamily: fonts.mono, color: c.solde < 0 ? colors.danger : colors.forestLight }}>
                  {formatFCFA(c.solde)} F
                </span>
              </label>
            ))}
          </div>

          <input
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            placeholder="Motif (ex : correction des agios erronés, sur instruction du directeur)"
            style={{ width: '100%', padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, marginBottom: 8, boxSizing: 'border-box' }}
          />
          <input
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            placeholder="Tapez CONFIRMER pour valider"
            style={{ width: '100%', padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.danger}`, fontSize: 12, fontFamily: fonts.mono, marginBottom: 8, boxSizing: 'border-box' }}
          />
          {error && <p style={{ margin: '0 0 8px', fontSize: 11, color: colors.danger, fontFamily: fonts.body }}>{error}</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={submit}
              disabled={busy}
              style={{ padding: '9px 16px', borderRadius: 9, border: 'none', background: colors.danger, color: '#fff', fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer', opacity: busy ? 0.6 : 1 }}
            >
              {busy ? 'Remise à zéro…' : `Remettre à zéro (${selection.size})`}
            </button>
            <button
              onClick={() => { setOpen(false); setError(''); setMotif(''); setConfirmation(''); setSelection(new Set()); }}
              style={{ padding: '9px 16px', borderRadius: 9, border: 'none', background: 'transparent', color: colors.muted, fontSize: 12, fontFamily: fonts.body, cursor: 'pointer' }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

/**
 * Vue en lecture seule des dossiers en attente de validation, pour le
 * gestionnaire — il voit ce qui est en cours de traitement par
 * l'opérateur (niveau 1, puis validé niveau 1 en attente de
 * commission), mais ne peut rien y changer : valider ou rejeter reste
 * le rôle de l'opérateur.
 */
const ETAPE_LABELS = {
  en_verification: 'En attente de validation niveau 1',
  valide_niveau1: 'Validé niveau 1 — en attente de commission',
  en_attente_commission: 'Déposé en commission — en attente de séance',
  valide_commission: 'Validé en commission — en attente de double validation',
};

/**
 * Tous les dossiers pas encore approuvés (ou rejetés) — quel que soit
 * leur stade. Le directeur peut supprimer un dossier directement à
 * partir d'ici, peu importe son origine ou son étape, sans passer par
 * une confirmation puisqu'il est déjà celui qui aurait eu à confirmer.
 * Le gestionnaire (superviseur) le voit en lecture seule.
 */
function DemandesEnAttenteLectureSeule({ role }) {
  const [demandes, setDemandes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [clientOuvert, setClientOuvert] = useState(null);
  const [busy, setBusy] = useState(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null);
  const [deleteMotif, setDeleteMotif] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [toast, setToast] = useState('');

  const peutSupprimer = can(role, 'credits.supprimer_double_validation');

  const load = () => {
    setLoading(true);
    Promise.all([
      fetchCreditRequests('en_verification'),
      fetchCreditRequests('valide_niveau1'),
      fetchCreditRequests('en_attente_commission'),
      fetchCreditRequests('valide_commission'),
    ])
      .then(([niveau0, niveau1, commission0, commission1]) => {
        const fusion = [
          ...niveau0.map((d) => ({ ...d, etape: ETAPE_LABELS.en_verification })),
          ...niveau1.map((d) => ({ ...d, etape: ETAPE_LABELS.valide_niveau1 })),
          ...commission0.map((d) => ({ ...d, etape: ETAPE_LABELS.en_attente_commission })),
          ...commission1.map((d) => ({ ...d, etape: ETAPE_LABELS.valide_commission })),
        ];
        fusion.sort((a, b) => a.client.localeCompare(b.client));
        setDemandes(fusion);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const doDelete = async (d) => {
    if (deleteMotif.trim().length < 5) {
      setDeleteError('Précisez le motif (5 caractères minimum).');
      return;
    }
    setBusy(d.id);
    setDeleteError('');
    try {
      await supprimerCreditDoubleValidation(d.id, deleteMotif.trim());
      setToast(`${d.client} — dossier ${d.reference} supprimé.`);
      setDemandes((prev) => prev.filter((x) => x.id !== d.id));
      setConfirmingDeleteId(null);
      setDeleteMotif('');
      setTimeout(() => setToast(''), 4000);
    } catch (e) {
      setDeleteError(e.message ?? 'Suppression impossible.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      {toast && (
        <div style={{
          margin: 16, background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}
      <SectionTitle>
        {loading ? 'Chargement…' : `${demandes.length} dossier${demandes.length > 1 ? 's' : ''} en attente de validation`}
      </SectionTitle>

      {!loading && demandes.length === 0 && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucun dossier en attente pour le moment.
        </p>
      )}

      {demandes.map((d) => (
        <div
          key={d.id}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16,
            padding: '14px 20px', borderBottom: `1px solid ${colors.line}`,
            opacity: busy === d.id ? 0.5 : 1,
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                onClick={() => setClientOuvert({ id: d.client_id, nom: d.client })}
                style={{ margin: 0, padding: 0, border: 'none', background: 'transparent', fontSize: 13, fontWeight: 500, color: colors.forestLight, fontFamily: fonts.body, cursor: 'pointer', textDecoration: 'underline' }}
              >
                {d.client}
              </button>
              <span style={{ fontSize: 13, color: colors.ink, fontFamily: fonts.body }}>· {d.reference}</span>
              <Badge tone={d.etape.startsWith('Validé') ? 'gold' : 'neutral'}>{d.etape}</Badge>
            </div>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
              {d.job_title ?? ''}{d.job_title && d.employer ? ' · ' : ''}{d.employer ?? ''}
              {d.client_number ? ` · ${d.client_number}` : ''}
            </p>
            {confirmingDeleteId === d.id && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <input
                  value={deleteMotif}
                  onChange={(e) => setDeleteMotif(e.target.value)}
                  placeholder="Motif de la suppression"
                  style={{ padding: '4px 8px', borderRadius: 6, border: `1px solid ${colors.line}`, fontSize: 11, fontFamily: fonts.body, width: 180 }}
                />
                <button
                  onClick={() => doDelete(d)}
                  disabled={busy === d.id}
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
          <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: colors.ink, fontFamily: fonts.mono, whiteSpace: 'nowrap' }}>
            {formatFCFA(d.amount)} F
          </p>
          {peutSupprimer && confirmingDeleteId !== d.id && (
            <button
              onClick={() => setConfirmingDeleteId(d.id)}
              title="Supprimer ce dossier, quel que soit son stade de validation"
              style={{ border: 'none', background: 'transparent', color: colors.danger, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body, whiteSpace: 'nowrap' }}
            >
              Supprimer
            </button>
          )}
        </div>
      ))}

      {clientOuvert && <ClientDetailModal clientId={clientOuvert.id} nom={clientOuvert.nom} onClose={() => setClientOuvert(null)} />}
    </Card>
  );
}

function BrouillardPanel() {
  const [caissieres, setCaissieres] = useState([]);
  const [caissierId, setCaissierId] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchUsers().then((list) => setCaissieres(list.filter((u) => u.role === 'caissier')));
  }, []);

  const generer = async () => {
    if (!caissierId) return;
    setBusy(true);
    setError('');
    try {
      const nom = caissieres.find((c) => c.id === caissierId)?.full_name ?? 'caissiere';
      await ouvrirBrouillardCaisse(caissierId, date, nom.replace(/\s+/g, '-'));
    } catch (err) {
      setError(err.message ?? 'Le brouillard n\'a pas pu être généré.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ padding: 20, marginBottom: 16 }}>
      <p style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
        Brouillard de caisse
      </p>
      <p style={{ margin: '0 0 16px', fontSize: 12, color: colors.muted, fontFamily: fonts.body }}>
        Relevé quotidien d'une caissière, pour archive — à générer et imprimer chaque soir.
      </p>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <label style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>Caissière</label>
          <select
            value={caissierId} onChange={(e) => setCaissierId(e.target.value)}
            style={{ width: '100%', padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.body, marginTop: 6 }}
          >
            <option value="">Choisir…</option>
            {caissieres.map((c) => (
              <option key={c.id} value={c.id}>{c.full_name}</option>
            ))}
          </select>
        </div>
        <div>
          <label style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>Date</label>
          <input
            type="date" value={date} onChange={(e) => setDate(e.target.value)}
            style={{ padding: '10px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 13, fontFamily: fonts.body, marginTop: 6 }}
          />
        </div>
        <button
          onClick={generer}
          disabled={!caissierId || busy}
          style={{ ...actionBtn(colors.forest, '#fff'), opacity: !caissierId ? 0.5 : 1 }}
        >
          {busy ? 'Génération…' : 'Générer le brouillard'}
        </button>
      </div>
      {error && <p style={{ margin: '10px 0 0', fontSize: 12, color: colors.danger, fontFamily: fonts.body }}>{error}</p>}
    </Card>
  );
}

function CaisseValidation() {
  const [demandes, setDemandes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [rejectingId, setRejectingId] = useState(null);
  const [motifRejet, setMotifRejet] = useState('');
  const [toast, setToast] = useState('');
  // Cases cochées, pour valider plusieurs demandes en une passe.
  const [selection, setSelection] = useState([]);
  const [busyLot, setBusyLot] = useState(false);
  const [echecs, setEchecs] = useState([]);

  const flash = (text) => {
    setToast(text);
    setTimeout(() => setToast(''), 6000);
  };

  // Un rafraîchissement silencieux ne doit ni faire clignoter l'écran
  // ni décocher ce que le directeur vient de sélectionner : il met la
  // liste à jour et ne garde dans la sélection que ce qui existe encore.
  const load = ({ silencieux = false } = {}) => {
    if (!silencieux) setLoading(true);
    return fetchDemandesCaisseEnAttente()
      .then((liste) => {
        setDemandes(liste);
        const vivants = new Set(liste.map((d) => d.id));
        setSelection((s) => s.filter((id) => vivants.has(id)));
      })
      .catch(() => {})
      .finally(() => { if (!silencieux) setLoading(false); });
  };

  useEffect(() => { load(); }, []);

  // Une demande déposée par l'opératrice pendant que le directeur est
  // sur cet écran doit apparaître d'elle-même : c'est l'attente devant
  // le guichet qu'on supprime, pas le contrôle.
  useEffect(() => {
    const interval = setInterval(() => load({ silencieux: true }), 20000);
    return () => clearInterval(interval);
  }, []);

  const valider = async (id) => {
    setBusy(id);
    try {
      await validerOperationCaisse(id);
      flash('Opération validée — les fonds ont été débités.');
      load();
    } catch (err) {
      flash(err.message ?? 'Validation impossible.');
    } finally {
      setBusy(null);
    }
  };

  const basculer = (id) => {
    setSelection((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  };

  const toutBasculer = () => {
    setSelection((s) => (s.length === demandes.length ? [] : demandes.map((d) => d.id)));
  };

  const montantSelectionne = demandes
    .filter((d) => selection.includes(d.id))
    .reduce((somme, d) => somme + Number(d.montant), 0);

  const validerLaSelection = async () => {
    setBusyLot(true);
    setEchecs([]);
    try {
      const r = await validerOperationsCaisseEnLot(selection);
      // On nomme les refusées : une validation groupée qui dirait
      // seulement « 7 sur 9 » obligerait à tout rouvrir pour trouver
      // lesquelles. Le directeur doit savoir sans chercher.
      const refusees = (r.resultats ?? [])
        .filter((x) => !x.ok)
        .map((x) => ({
          nom: demandes.find((d) => d.id === x.id)?.client
            ?? demandes.find((d) => d.id === x.id)?.caissier
            ?? 'Demande',
          message: x.message,
        }));
      setEchecs(refusees);
      flash(
        r.echecs === 0
          ? `${r.valides} opération${r.valides > 1 ? 's' : ''} validée${r.valides > 1 ? 's' : ''} — ${formatFCFA(r.montant_valide)} F débités.`
          : `${r.valides} validée${r.valides > 1 ? 's' : ''} (${formatFCFA(r.montant_valide)} F), ${r.echecs} non passée${r.echecs > 1 ? 's' : ''} — voir le détail ci-dessous.`
      );
      setSelection([]);
      load();
    } catch (err) {
      flash(err.message ?? 'Validation groupée impossible.');
    } finally {
      setBusyLot(false);
    }
  };

  const rejeter = async (id) => {
    setBusy(id);
    try {
      await rejeterOperationCaisse(id, motifRejet);
      flash('Demande rejetée.');
      setRejectingId(null);
      setMotifRejet('');
      load();
    } catch (err) {
      flash(err.message ?? 'Rejet impossible.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <CaissePrincipalePanel />
      <CaissesCaissiersPanel />
      <BrouillardPanel />

      {toast && (
        <div style={{
          background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', marginBottom: 16, fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}

      {echecs.length > 0 && (
        <Card style={{ padding: '14px 18px', marginBottom: 16, borderColor: colors.danger, background: colors.dangerPale }}>
          <p style={{ margin: '0 0 8px', fontSize: 12, fontWeight: 600, color: colors.danger, fontFamily: fonts.body }}>
            {echecs.length} demande{echecs.length > 1 ? 's' : ''} n'{echecs.length > 1 ? 'ont' : 'a'} pas pu être validée{echecs.length > 1 ? 's' : ''} — elle{echecs.length > 1 ? 's' : ''} reste{echecs.length > 1 ? 'nt' : ''} en attente :
          </p>
          {echecs.map((e, i) => (
            <p key={i} style={{ margin: '3px 0 0', fontSize: 11.5, color: colors.ink, fontFamily: fonts.body }}>
              <strong>{e.nom}</strong> — {e.message}
            </p>
          ))}
        </Card>
      )}

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <SectionTitle>
          {loading ? 'Chargement…' : `${demandes.length} demande${demandes.length > 1 ? 's' : ''} de caisse en attente`}
        </SectionTitle>

        {/* Validation groupée : la saisie est groupée, pas le contrôle —
            chaque ligne cochée repasse par les mêmes vérifications que
            si elle avait été validée seule. */}
        {!loading && demandes.length > 1 && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
            padding: '10px 20px', borderBottom: `1px solid ${colors.line}`, background: colors.bg,
          }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={selection.length === demandes.length}
                onChange={toutBasculer}
                style={{ cursor: 'pointer' }}
              />
              <span style={{ fontSize: 11.5, color: colors.muted, fontFamily: fonts.body }}>
                Tout cocher
              </span>
            </label>

            {selection.length > 0 && (
              <>
                <span style={{ fontSize: 11.5, color: colors.ink, fontFamily: fonts.body }}>
                  {selection.length} sélectionnée{selection.length > 1 ? 's' : ''} ·{' '}
                  <strong style={{ fontFamily: fonts.mono }}>{formatFCFA(montantSelectionne)} F</strong>
                </span>
                <button
                  onClick={validerLaSelection}
                  disabled={busyLot}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px', borderRadius: 9,
                    border: 'none', background: colors.forest, color: '#fff', fontSize: 12, fontWeight: 600,
                    fontFamily: fonts.body, cursor: busyLot ? 'not-allowed' : 'pointer', opacity: busyLot ? 0.5 : 1,
                  }}
                >
                  <Check size={14} />
                  {busyLot ? 'Validation…' : `Valider la sélection (${selection.length})`}
                </button>
              </>
            )}
          </div>
        )}

        {!loading && demandes.length === 0 && (
          <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
            Aucune demande en attente.
          </p>
        )}

        {demandes.map((d) => (
          <div key={d.id} style={{ padding: '16px 20px', borderBottom: `1px solid ${colors.line}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
                {demandes.length > 1 && (
                  <input
                    type="checkbox"
                    checked={selection.includes(d.id)}
                    onChange={() => basculer(d.id)}
                    style={{ cursor: 'pointer', flexShrink: 0, marginTop: 4 }}
                  />
                )}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3 }}>
                    <Badge tone={d.type === 'appro' ? 'gold' : d.type === 'depense' ? 'danger' : 'neutral'}>
                      {d.type === 'appro' ? 'Réapprovisionnement'
                        : d.type === 'depense' ? 'Dépense'
                        : d.type === 'retrait_ponctuel' ? 'Retrait ponctuel'
                        : d.type === 'frais_ponctuel'
                          ? (d.nature_frais === 'agios' ? 'Agios à rattraper' : 'Frais de tenue à rattraper')
                          : 'Retrait guichet'}
                    </Badge>
                    {/* Un retrait ponctuel dit où va l'argent : récupéré par
                        CPG, ou remis au client. La distinction change ce que
                        le directeur approuve. */}
                    {d.type === 'retrait_ponctuel' && (
                      <Badge tone={d.destination === 'cpg' ? 'gold' : 'neutral'}>
                        {d.destination === 'cpg' ? 'vers CPG' : 'remis au client'}
                      </Badge>
                    )}
                    {/* Un rattrapage de frais ne veut rien dire sans son
                        mois : c'est le mois qu'on approuve, pas seulement
                        un montant. */}
                    {d.type === 'frais_ponctuel' && d.periode_frais && (
                      <Badge tone="gold">mois {d.periode_frais}</Badge>
                    )}
                    <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
                      {d.caissier ?? (d.demandeur ? `demandé par ${d.demandeur}` : '—')}
                    </p>
                    {d.justifie && d.a_un_fichier ? (
                      <button
                        onClick={() => ouvrirJustificatifCaisse(d.id)}
                        style={{ border: 'none', background: colors.forestPale, color: colors.forestLight, borderRadius: 6, padding: '2px 8px', fontSize: 10, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
                      >
                        📎 Justificatif
                      </button>
                    ) : d.justifie ? (
                      <span style={{ fontSize: 10, color: colors.muted, fontFamily: fonts.body, fontStyle: 'italic' }}>
                        Justifiée (sans fichier)
                      </span>
                    ) : (
                      <span style={{ fontSize: 10, color: colors.danger, fontFamily: fonts.body, fontStyle: 'italic' }}>
                        Non justifiée
                      </span>
                    )}
                  </div>
                  {d.client && (
                    <p style={{ margin: 0, fontSize: 12, color: colors.muted, fontFamily: fonts.body }}>
                      Client : {d.client} ({d.client_number})
                      {/* Le solde au moment de la validation, pas au moment
                          de la demande : elle peut dater de plusieurs jours.

                          Sur un rattrapage de frais, un solde plus petit
                          que le montant n'est PAS une anomalie : un frais
                          est dû même sans provision, et c'est la seule
                          dette autorisée à mettre un compte au rouge. Le
                          signaler en rouge ferait croire à un problème. */}
                      {d.solde_client !== undefined && (
                        <>
                          {' · solde '}
                          <strong style={{
                            fontFamily: fonts.mono,
                            color: d.type !== 'frais_ponctuel'
                              && Number(d.solde_client) < Number(d.montant)
                              ? colors.danger : colors.forestLight,
                          }}>
                            {formatFCFA(d.solde_client)} F
                          </strong>
                          {d.type !== 'frais_ponctuel'
                            && Number(d.solde_client) < Number(d.montant) && ' — insuffisant'}
                          {d.type === 'frais_ponctuel'
                            && Number(d.solde_client) < Number(d.montant)
                            && ' — passera au rouge, normal pour un frais'}
                        </>
                      )}
                    </p>
                  )}
                  {d.type === 'retrait_ponctuel' && d.caissier && (
                    <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                      Servi par {d.caissier}
                    </p>
                  )}
                  <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                    {new Date(d.demandee_le).toLocaleString('fr-FR')}
                    {d.motif ? ` · ${d.motif}` : ''}
                  </p>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <p style={{ margin: 0, fontSize: 16, fontWeight: 700, color: colors.ink, fontFamily: fonts.mono }}>
                  {formatFCFA(d.montant)} F
                </p>
                <button
                  onClick={() => valider(d.id)}
                  disabled={busy === d.id}
                  style={roundBtn(colors.forestPale)}
                  title="Valider"
                >
                  <Check size={16} color={colors.forestLight} />
                </button>
                <button
                  onClick={() => setRejectingId(rejectingId === d.id ? null : d.id)}
                  disabled={busy === d.id}
                  style={roundBtn(colors.dangerPale)}
                  title="Rejeter"
                >
                  <X size={16} color={colors.danger} />
                </button>
              </div>
            </div>

            {rejectingId === d.id && (
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <input
                  autoFocus
                  value={motifRejet}
                  onChange={(e) => setMotifRejet(e.target.value)}
                  placeholder="Motif du rejet (obligatoire)"
                  style={{ flex: 1, padding: '9px 12px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }}
                />
                <button
                  onClick={() => rejeter(d.id)}
                  disabled={!motifRejet.trim() || busy === d.id}
                  style={{ padding: '9px 16px', borderRadius: 9, border: 'none', background: colors.danger, color: '#fff', fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer' }}
                >
                  Confirmer le rejet
                </button>
              </div>
            )}
          </div>
        ))}
      </Card>
    </div>
  );
}

const ACTION_LABELS = {
  'utilisateur.cree': 'Création de compte',
  'utilisateur.pin_client_reinitialise': 'Réinitialisation PIN client',
  'client.compte_active': 'Activation compte (client)',
  'connexion.client': 'Connexion client',
  'caisse.retrait_demande': 'Demande de retrait guichet',
  'caisse.appro_demandee': 'Demande de réapprovisionnement',
  'caisse.operation_validee': 'Opération de caisse validée',
  'caisse.operation_rejetee': 'Opération de caisse rejetée',
  'credit.valide_niveau1': 'Validation niveau 1',
  'credit.valide_double': 'Double validation',
  'credit.approuve_final': 'Approbation finale',
  'credit.rejete': 'Crédit rejeté',
  'commission.seance_programmee': 'Séance de commission programmée',
  'commission.decision': 'Décision en commission',
  'catalogue.produit_cree': 'Produit créé',
  'catalogue.taux_ajuste': 'Taux ajusté',
  'operations.echeance_corrigee': 'Correction d\'échéance',
};

function AuditLog() {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filtreActeur, setFiltreActeur] = useState('');

  useEffect(() => {
    fetchAuditLog().then(setEntries).finally(() => setLoading(false));
  }, []);

  const filtered = filtreActeur.trim()
    ? entries.filter((e) => (e.acteur ?? '').toLowerCase().includes(filtreActeur.trim().toLowerCase()))
    : entries;

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <SectionTitle
        right={
          <input
            value={filtreActeur}
            onChange={(e) => setFiltreActeur(e.target.value)}
            placeholder="Filtrer par personne…"
            style={{ padding: '6px 10px', borderRadius: 8, border: `1px solid ${colors.line}`, fontSize: 11, fontFamily: fonts.body }}
          />
        }
      >
        {loading ? 'Chargement…' : `${filtered.length} action${filtered.length > 1 ? 's' : ''} — 200 dernières au total`}
      </SectionTitle>

      {!loading && filtered.length === 0 && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucune activité correspondante.
        </p>
      )}

      {filtered.map((e) => (
        <div
          key={e.id}
          style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '11px 20px', borderBottom: `1px solid ${colors.line}`,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 12, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
              {ACTION_LABELS[e.action] ?? e.action}
            </p>
            <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
              {e.acteur ?? 'Système'} {e.actor_role ? `(${e.actor_role})` : ''}
            </p>
          </div>
          <p style={{ margin: 0, fontSize: 11, color: colors.muted, fontFamily: fonts.mono, flexShrink: 0 }}>
            {new Date(e.created_at).toLocaleString('fr-FR')}
          </p>
        </div>
      ))}
    </Card>
  );
}

/**
 * Rapports de suppression de client — réservé au directeur. Chaque
 * suppression faite par le gestionnaire arrive ici avec le motif,
 * pour archive une fois prise connaissance.
 */
function RapportsSuppression() {
  const [rapports, setRapports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [archiveBusy, setArchiveBusy] = useState(null);
  const [restoreBusy, setRestoreBusy] = useState(null);
  const [restoreError, setRestoreError] = useState('');
  const [toast, setToast] = useState('');

  const load = () => {
    fetchRapportsSuppression().then(setRapports).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const archiver = async (id) => {
    setArchiveBusy(id);
    try {
      await archiverRapportSuppression(id);
      load();
    } catch (err) {
      // silencieux : le prochain chargement montrera l'état réel
    } finally {
      setArchiveBusy(null);
    }
  };

  const restaurer = async (r) => {
    if (!window.confirm(`Restaurer le compte de ${r.client_name} ? Il redeviendra actif comme avant sa suppression.`)) return;
    setRestoreBusy(r.id);
    setRestoreError('');
    try {
      await restaurerRapportSuppression(r.id);
      setToast(`${r.client_name} — compte restauré.`);
      load();
      setTimeout(() => setToast(''), 4000);
    } catch (err) {
      setRestoreError(err.message ?? 'Restauration impossible.');
    } finally {
      setRestoreBusy(null);
    }
  };

  const enCorbeille = rapports.filter((r) => !r.restored_at);
  const restaures = rapports.filter((r) => r.restored_at);

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <SectionTitle>
        {loading ? 'Chargement…' : `${enCorbeille.length} client${enCorbeille.length > 1 ? 's' : ''} dans la corbeille`}
      </SectionTitle>

      {toast && (
        <p style={{ margin: 0, padding: '8px 20px', background: colors.forest, color: '#fff', fontSize: 12, fontFamily: fonts.body }}>{toast}</p>
      )}
      {restoreError && (
        <p style={{ margin: 0, padding: '8px 20px', background: '#c0392b', color: '#fff', fontSize: 12, fontFamily: fonts.body }}>{restoreError}</p>
      )}

      {!loading && rapports.length === 0 && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucune suppression de client pour le moment.
        </p>
      )}

      {enCorbeille.map((r) => (
        <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', borderBottom: `1px solid ${colors.line}` }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
              {r.client_name} {r.client_number ? `(${r.client_number})` : ''}
            </p>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
              {r.motif} — supprimé par <strong>{r.supprime_par}</strong> le {new Date(r.deleted_at).toLocaleDateString('fr-FR')}
              {r.archived_at ? ' · archivé' : ''}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              onClick={() => restaurer(r)}
              disabled={restoreBusy === r.id}
              style={{ ...actionBtn('#1d5f8a', '#fff'), padding: '7px 14px' }}
            >
              {restoreBusy === r.id ? '…' : 'Restaurer'}
            </button>
            {!r.archived_at && (
              <button
                onClick={() => archiver(r.id)}
                disabled={archiveBusy === r.id}
                style={{ ...actionBtn(colors.forest, '#fff'), padding: '7px 14px' }}
              >
                {archiveBusy === r.id ? '…' : 'Archiver'}
              </button>
            )}
          </div>
        </div>
      ))}

      {restaures.length > 0 && (
        <>
          <SectionTitle>Restaurés ({restaures.length})</SectionTitle>
          {restaures.map((r) => (
            <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 20px', borderBottom: `1px solid ${colors.line}`, opacity: 0.6 }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 12, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
                  {r.client_name} {r.client_number ? `(${r.client_number})` : ''}
                </p>
                <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                  Restauré par {r.restaure_par} le {new Date(r.restored_at).toLocaleDateString('fr-FR')}
                </p>
              </div>
            </div>
          ))}
        </>
      )}
    </Card>
  );
}

/**
 * Suppressions de dossiers en double validation, par un opérateur —
 * séparé des suppressions de client : nom de l'opérateur, date,
 * référence du crédit. Même principe d'archivage.
 */
function RapportsSuppressionCredit() {
  const [rapports, setRapports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [archiveBusy, setArchiveBusy] = useState(null);
  const [restoreBusy, setRestoreBusy] = useState(null);
  const [restoreError, setRestoreError] = useState('');
  const [toast, setToast] = useState('');

  const load = () => {
    fetchRapportsSuppressionCredit().then(setRapports).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const archiver = async (id) => {
    setArchiveBusy(id);
    try {
      await archiverRapportSuppressionCredit(id);
      load();
    } catch (err) {
      // silencieux : le prochain chargement montrera l'état réel
    } finally {
      setArchiveBusy(null);
    }
  };

  const restaurer = async (r) => {
    const cible = r.type === 'credit_actif'
      ? 'Le crédit sera de nouveau actif et les fonds re-débloqués.'
      : 'Le dossier reprendra le circuit là où il avait été supprimé.';
    if (!window.confirm(`Restaurer le dossier ${r.credit_reference} (${r.client_name}) ? ${cible}`)) return;
    setRestoreBusy(r.id);
    setRestoreError('');
    try {
      await restaurerRapportSuppressionCredit(r.id);
      setToast(`${r.credit_reference} — dossier restauré.`);
      load();
      setTimeout(() => setToast(''), 4000);
    } catch (err) {
      setRestoreError(err.message ?? 'Restauration impossible.');
    } finally {
      setRestoreBusy(null);
    }
  };

  const enCorbeille = rapports.filter((r) => !r.restored_at);
  const restaures = rapports.filter((r) => r.restored_at);

  return (
    <Card style={{ padding: 0, overflow: 'hidden', marginTop: 16 }}>
      <SectionTitle>
        {loading ? 'Chargement…' : `${enCorbeille.length} crédit${enCorbeille.length > 1 ? 's' : ''} dans la corbeille`}
      </SectionTitle>

      {toast && (
        <p style={{ margin: 0, padding: '8px 20px', background: colors.forest, color: '#fff', fontSize: 12, fontFamily: fonts.body }}>{toast}</p>
      )}
      {restoreError && (
        <p style={{ margin: 0, padding: '8px 20px', background: '#c0392b', color: '#fff', fontSize: 12, fontFamily: fonts.body }}>{restoreError}</p>
      )}

      {!loading && rapports.length === 0 && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucune suppression de crédit pour le moment.
        </p>
      )}

      {enCorbeille.map((r) => (
        <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', borderBottom: `1px solid ${colors.line}` }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
              {r.client_name} · {r.credit_reference}
              <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 600, color: colors.muted, border: `1px solid ${colors.line}`, borderRadius: 4, padding: '1px 6px' }}>
                {r.type === 'credit_actif' ? 'crédit actif' : 'avant déblocage'}
              </span>
            </p>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
              {r.motif} — supprimé par <strong>{r.supprime_par}</strong> le {new Date(r.deleted_at).toLocaleDateString('fr-FR')}
              {r.archived_at ? ' · archivé' : ''}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              onClick={() => restaurer(r)}
              disabled={restoreBusy === r.id}
              style={{ ...actionBtn('#1d5f8a', '#fff'), padding: '7px 14px' }}
            >
              {restoreBusy === r.id ? '…' : 'Restaurer'}
            </button>
            {!r.archived_at && (
              <button
                onClick={() => archiver(r.id)}
                disabled={archiveBusy === r.id}
                style={{ ...actionBtn(colors.forest, '#fff'), padding: '7px 14px' }}
              >
                {archiveBusy === r.id ? '…' : 'Archiver'}
              </button>
            )}
          </div>
        </div>
      ))}

      {restaures.length > 0 && (
        <>
          <SectionTitle>Restaurés ({restaures.length})</SectionTitle>
          {restaures.map((r) => (
            <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 20px', borderBottom: `1px solid ${colors.line}`, opacity: 0.6 }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 12, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
                  {r.client_name} · {r.credit_reference}
                </p>
                <p style={{ margin: '2px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                  Restauré par {r.restaure_par} le {new Date(r.restored_at).toLocaleDateString('fr-FR')}
                </p>
              </div>
            </div>
          ))}
        </>
      )}
    </Card>
  );
}

function UserManagement({ role }) {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ nomComplet: '', telephone: '', email: '', role: 'operateur', motDePasse: '', codePin: '', typeClient: 'particulier' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmingResetId, setConfirmingResetId] = useState(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null);
  const [deleteMotif, setDeleteMotif] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [resetBusy, setResetBusy] = useState(null);
  const [toast, setToast] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [detailsOuvertId, setDetailsOuvertId] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  // Recherche serveur : la liste sans recherche est plafonnée à 200
  // noms, donc un filtre côté navigateur ne trouverait jamais le
  // 201e client. C'est ce qui donnait l'impression qu'un compte
  // existant était absent du logiciel.
  const [recherche, setRecherche] = useState('');
  const [filtreEmployeur, setFiltreEmployeur] = useState('');
  const [filtreRole, setFiltreRole] = useState('');
  const [filtreStatut, setFiltreStatut] = useState('');
  const [employeurs, setEmployeurs] = useState([]);
  const [total, setTotal] = useState(null);
  const [totalFiltre, setTotalFiltre] = useState(null);
  const [tronque, setTronque] = useState(false);

  const flash = (text) => {
    setToast(text);
    setTimeout(() => setToast(''), 5000);
  };

  const load = (criteres = {}) => {
    setLoading(true);
    return rechercherUtilisateurs({
      q: recherche, employeur: filtreEmployeur, role: filtreRole, statut: filtreStatut,
      ...criteres,
    })
      .then((r) => {
        setList(r.utilisateurs ?? []);
        setTotal(r.total ?? null);
        setTotalFiltre(r.totalFiltre ?? null);
        setTronque(Boolean(r.tronque));
        // La liste des entreprises vient avec la réponse : elle ne
        // dépend pas des filtres, donc elle reste stable.
        if (r.employeurs) setEmployeurs(r.employeurs);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  // Frappe au clavier : on laisse retomber la saisie avant d'interroger
  // le serveur, sinon chaque lettre déclenche une requête. Les listes
  // déroulantes passent par le même effet, sans attente perceptible.
  useEffect(() => {
    const t = setTimeout(() => { load(); }, 300);
    return () => clearTimeout(t);
  }, [recherche, filtreEmployeur, filtreRole, filtreStatut]);

  const startEdit = (u) => {
    setEditingId(u.id);
    setEditError('');
    setEditForm({
      nomComplet: u.full_name ?? '',
      telephone: u.phone ?? '',
      email: u.email ?? '',
      poste: u.job_title ?? '',
      employeur: u.employer ?? '',
      typeClient: u.type_client ?? 'particulier',
    });
  };

  const saveEdit = async () => {
    setEditBusy(true);
    setEditError('');
    try {
      const updated = await updateUser(editingId, editForm);
      setList((prev) => prev.map((u) => (u.id === editingId
        ? { ...u, full_name: updated.full_name, phone: updated.phone, email: updated.email, job_title: updated.job_title, employer: updated.employer, type_client: updated.type_client }
        : u)));
      setEditingId(null);
      flash('Informations mises à jour.');
    } catch (err) {
      setEditError(err.message ?? 'La modification a échoué.');
    } finally {
      setEditBusy(false);
    }
  };

  const [contratBusyId, setContratBusyId] = useState(null);
  const [ribBusyId, setRibBusyId] = useState(null);
  const imprimerRib = async (u) => {
    setRibBusyId(u.id);
    try {
      await imprimerRibClient(u.id, u.client_number);
    } catch (e) {
      setError(e.message ?? 'Le relevé n’a pas pu être édité.');
    } finally {
      setRibBusyId(null);
    }
  };

  const genererContrat = async (u) => {
    setContratBusyId(u.id);
    try {
      const credit = await fetchCreditApprouvePourClient(u.client_number);
      if (!credit) {
        flash(`${u.full_name} n'a aucun crédit approuvé pour le moment.`);
        return;
      }
      await ouvrirContratCredit(credit.id, credit.reference);
    } catch (err) {
      flash(err.message ?? 'Le contrat n\'a pas pu être généré.');
    } finally {
      setContratBusyId(null);
    }
  };

  const toggle = async (u) => {
    const next = u.status === 'actif' ? 'suspendu' : 'actif';
    await setUserStatus(u.id, next);
    setList((prev) => prev.map((x) => (x.id === u.id ? { ...x, status: next } : x)));
  };

  const doResetPin = async (u) => {
    setResetBusy(u.id);
    try {
      await resetClientPin(u.id);
      setConfirmingResetId(null);
      flash(`Code PIN de ${u.full_name} réinitialisé — le client peut en recréer un avec son numéro client (${u.client_number}).`);
    } catch (err) {
      flash(err.message ?? 'Réinitialisation impossible.');
    } finally {
      setResetBusy(null);
    }
  };

  const doDeleteClient = async (u) => {
    if (deleteMotif.trim().length < 5) {
      setDeleteError('Précisez le motif (5 caractères minimum).');
      return;
    }
    setDeleteBusy(u.id);
    setDeleteError('');
    try {
      await supprimerClient(u.id, deleteMotif.trim());
      setConfirmingDeleteId(null);
      setDeleteMotif('');
      load();
      flash(`${u.full_name} supprimé — un rapport a été envoyé au directeur.`);
    } catch (err) {
      setDeleteError(err.message ?? 'Suppression impossible.');
    } finally {
      setDeleteBusy(null);
    }
  };

  const submitCreate = async (e, forcerDoublon = false) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      // Filet de sécurité : n'envoie que les champs pertinents pour
      // le rôle choisi, même si le formulaire garde en mémoire une
      // ancienne valeur (remplissage automatique du navigateur, ou
      // changement de rôle en cours de saisie) — un client ne doit
      // jamais se voir attribuer un email ou un mot de passe resté
      // d'un essai précédent avec un autre rôle.
      const payload = form.role === 'client'
        ? {
          nomComplet: form.nomComplet, telephone: form.telephone, role: form.role,
          codePin: form.codePin, typeClient: form.typeClient,
        }
        : { nomComplet: form.nomComplet, telephone: form.telephone, role: form.role, email: form.email, motDePasse: form.motDePasse };
      if (forcerDoublon) payload.confirmerDoublon = true;

      const cree = await createUser(payload);
      setCreating(false);
      setForm({ nomComplet: '', telephone: '', email: '', role: 'operateur', motDePasse: '', codePin: '', typeClient: 'particulier' });
      load();
      if (payload.role === 'client') {
        flash(`Compte créé — numéro client ${cree.client_number}. Communiquez-le au client pour qu'il active son PIN dans l'app.`);
      }
    } catch (err) {
      if (err.code === 'confirmation_doublon_requise') {
        // eslint-disable-next-line no-alert
        if (window.confirm(`${err.message}\n\nCréer quand même ce compte ?`)) {
          return submitCreate(e, true);
        }
        setError('Création annulée.');
      } else {
        setError(err.message ?? 'Création impossible.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {can(role, 'comptes.remettre_a_zero') && <ZeroOutBalancesPanel />}

      {toast && (
        <div style={{
          background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', marginBottom: 16, fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}

      {/* Recherche — interroge le serveur, pas la liste déjà chargée.
          Sans elle, seuls les 200 premiers noms de l'alphabet étaient
          atteignables et tout le reste semblait ne pas exister. */}
      <Card style={{ padding: '14px 18px', marginBottom: 16 }}>
        <div style={{ position: 'relative' }}>
          <Search size={15} color={colors.muted} style={{ position: 'absolute', left: 12, top: 11 }} />
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Chercher un client ou un agent — nom, n° client, téléphone, e-mail, employeur"
            style={{
              width: '100%', padding: '10px 12px 10px 36px', borderRadius: 10,
              border: `1px solid ${colors.line}`, fontSize: 12.5, fontFamily: fonts.body,
              outline: 'none',
            }}
          />
          {recherche && (
            <button
              type="button"
              onClick={() => setRecherche('')}
              style={{
                position: 'absolute', right: 10, top: 8, border: 'none', background: 'none',
                cursor: 'pointer', color: colors.muted, fontSize: 11, fontFamily: fonts.body,
              }}
            >
              effacer
            </button>
          )}
        </div>

        {/* Filtres, combinables entre eux et avec la recherche. */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <select
            value={filtreEmployeur}
            onChange={(e) => setFiltreEmployeur(e.target.value)}
            style={{
              padding: '7px 10px', borderRadius: 9, border: `1px solid ${colors.line}`,
              fontSize: 11.5, fontFamily: fonts.body, background: colors.card,
              minWidth: 170, cursor: 'pointer',
            }}
          >
            <option value="">Toutes les entreprises</option>
            {employeurs.map((e) => (
              <option key={e.employeur} value={e.employeur}>
                {e.employeur} ({e.nombre})
              </option>
            ))}
            <option value="__sans__">— Sans entreprise —</option>
          </select>

          <select
            value={filtreRole}
            onChange={(e) => setFiltreRole(e.target.value)}
            style={{
              padding: '7px 10px', borderRadius: 9, border: `1px solid ${colors.line}`,
              fontSize: 11.5, fontFamily: fonts.body, background: colors.card, cursor: 'pointer',
            }}
          >
            <option value="">Tous les rôles</option>
            <option value="client">Clients</option>
            <option value="operateur">Opérateurs</option>
            <option value="caissier">Caissières</option>
            <option value="superviseur">Gestionnaires</option>
            <option value="directeur">Direction</option>
          </select>

          <select
            value={filtreStatut}
            onChange={(e) => setFiltreStatut(e.target.value)}
            style={{
              padding: '7px 10px', borderRadius: 9, border: `1px solid ${colors.line}`,
              fontSize: 11.5, fontFamily: fonts.body, background: colors.card, cursor: 'pointer',
            }}
          >
            <option value="">Tous les statuts</option>
            <option value="actif">Actifs</option>
            <option value="suspendu">Suspendus</option>
            <option value="ferme">Fermés</option>
          </select>

          {(filtreEmployeur || filtreRole || filtreStatut || recherche) && (
            <button
              type="button"
              onClick={() => {
                setRecherche(''); setFiltreEmployeur(''); setFiltreRole(''); setFiltreStatut('');
              }}
              style={{
                padding: '7px 12px', borderRadius: 9, border: `1px solid ${colors.line}`,
                background: colors.card, fontSize: 11.5, fontFamily: fonts.body,
                color: colors.forestLight, cursor: 'pointer',
              }}
            >
              Tout réinitialiser
            </button>
          )}
        </div>

        {/* Dire franchement ce qui est affiché, et ce qui ne l'est pas :
            c'est l'absence de cette phrase qui faisait croire qu'un
            compte existant n'était pas dans le logiciel. */}
        <p style={{ margin: '9px 0 0', fontSize: 11, color: tronque ? colors.goldDark : colors.muted, fontFamily: fonts.body }}>
          {loading ? 'Recherche…'
            : recherche.trim().length >= 2
              ? `${list.length} résultat${list.length > 1 ? 's' : ''} pour « ${recherche.trim()} »`
                + (tronque ? ` sur ${totalFiltre} — précisez le nom pour voir les autres` : '')
                + ` · ${total ?? '?'} comptes au total`
              : tronque
                ? `${list.length} comptes affichés sur ${totalFiltre} — tapez un nom pour atteindre les autres.`
                : `${list.length} compte${list.length > 1 ? 's' : ''}`
                  + (totalFiltre !== total ? ` · ${total} comptes au total` : '')}
          {recherche.trim().length === 1 && ' Tapez au moins deux lettres.'}
        </p>
      </Card>

      {creating && (
        <Card style={{ padding: 18, marginBottom: 16 }}>
          <form onSubmit={submitCreate}>
            <p style={{ margin: '0 0 12px', fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
              Nouvel utilisateur
            </p>
            {error && <p style={{ fontSize: 12, color: colors.danger, fontFamily: fonts.body }}>{error}</p>}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
              <input placeholder="Nom complet" required value={form.nomComplet}
                onChange={(e) => setForm((f) => ({ ...f, nomComplet: e.target.value }))}
                style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }} />
              <input placeholder="Téléphone" required value={form.telephone}
                onChange={(e) => setForm((f) => ({ ...f, telephone: e.target.value }))}
                style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }} />
              <select value={form.role} onChange={(e) => {
                const role = e.target.value;
                setForm((f) => ({
                  ...f, role,
                  ...(role === 'client' ? { email: '', motDePasse: '' } : { codePin: '' }),
                }));
              }}
                style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }}>
                <option value="client">Client</option>
                <option value="operateur">Opérateur</option>
                <option value="superviseur">Gestionnaire / Superviseur</option>
              </select>
              {form.role === 'client' ? (
                <>
                  <input placeholder="Code PIN (optionnel — laissez vide pour que le client l'active lui-même)" value={form.codePin}
                    onChange={(e) => setForm((f) => ({ ...f, codePin: e.target.value }))}
                    style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }} />
                  {/*
                    Particulier ou entreprise : ce choix decide du
                    bareme de frais de tenue — 6 500 F contre 15 000 F.
                    Il est a cote du PIN parce qu'il se decide au meme
                    moment, a l'ouverture du compte.
                  */}
                  <select value={form.typeClient}
                    onChange={(e) => setForm((f) => ({ ...f, typeClient: e.target.value }))}
                    style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }}>
                    <option value="particulier">Particulier — frais de tenue ordinaires</option>
                    <option value="entreprise">Entreprise — frais de tenue majorés</option>
                  </select>
                </>
              ) : (
                <>
                  <input placeholder="Email" type="email" value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }} />
                  <input placeholder="Mot de passe (12+ caractères)" type="password" value={form.motDePasse}
                    onChange={(e) => setForm((f) => ({ ...f, motDePasse: e.target.value }))}
                    style={{ padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body }} />
                </>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" disabled={busy} style={actionBtn(colors.forest, '#fff')}>
                {busy ? 'Création…' : 'Créer'}
              </button>
              <button type="button" onClick={() => setCreating(false)} style={actionBtn('transparent', colors.muted)}>
                Annuler
              </button>
            </div>
          </form>
        </Card>
      )}

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <SectionTitle
          right={
            <button
              onClick={() => setCreating(true)}
              style={{
                border: 'none', background: 'transparent', color: colors.forestLight,
                fontSize: 12, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer',
              }}
            >
              + Ajouter un utilisateur
            </button>
          }
        >
          {loading ? 'Chargement…' : 'Employés et clients'}
        </SectionTitle>

        <DataTable
          columns={['Nom', 'Numéro client', 'Employeur', 'Rôle', 'Type', 'Statut', '']}
          rows={list}
          renderCell={(u) => (
            editingId === u.id ? (
              <td colSpan={7} style={{ ...td, background: colors.bg }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    placeholder="Nom complet" value={editForm.nomComplet}
                    onChange={(e) => setEditForm((f) => ({ ...f, nomComplet: e.target.value }))}
                    style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: 160 }}
                  />
                  <input
                    placeholder="Téléphone" value={editForm.telephone}
                    onChange={(e) => setEditForm((f) => ({ ...f, telephone: e.target.value }))}
                    style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: 130 }}
                  />
                  {u.role !== 'client' && (
                    <input
                      placeholder="Email" value={editForm.email}
                      onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                      style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: 160 }}
                    />
                  )}
                  <input
                    placeholder="Poste" value={editForm.poste}
                    onChange={(e) => setEditForm((f) => ({ ...f, poste: e.target.value }))}
                    style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: 130 }}
                  />
                  <input
                    placeholder="Employeur" value={editForm.employeur}
                    onChange={(e) => setEditForm((f) => ({ ...f, employeur: e.target.value }))}
                    style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: 150 }}
                  />
                  {u.role === 'client' && (
                    <select
                      value={editForm.typeClient ?? 'particulier'}
                      onChange={(e) => setEditForm((f) => ({ ...f, typeClient: e.target.value }))}
                      style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body, width: 150 }}
                    >
                      <option value="particulier">Particulier</option>
                      <option value="entreprise">Entreprise</option>
                    </select>
                  )}
                  <button onClick={saveEdit} disabled={editBusy} style={{ ...actionBtn(colors.forest, '#fff'), padding: '7px 14px' }}>
                    {editBusy ? 'Enregistrement…' : 'Enregistrer'}
                  </button>
                  <button onClick={() => setEditingId(null)} style={{ border: 'none', background: 'transparent', color: colors.muted, fontSize: 12, cursor: 'pointer', fontFamily: fonts.body }}>
                    Annuler
                  </button>
                  {editError && <span style={{ fontSize: 11, color: colors.danger, fontFamily: fonts.body, width: '100%' }}>{editError}</span>}
                </div>
              </td>
            ) : (
              <>
                <td style={{ ...td, fontWeight: 500 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>{u.full_name}</span>
                    <button
                      onClick={() => setDetailsOuvertId(detailsOuvertId === u.id ? null : u.id)}
                      title="Qui a créé / modifié cette fiche"
                      style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, display: 'flex' }}
                    >
                      <Info size={13} color={colors.muted} />
                    </button>
                  </div>
                  {detailsOuvertId === u.id && (
                    <div style={{ marginTop: 6, padding: '8px 10px', borderRadius: 8, background: colors.bg, border: `1px solid ${colors.line}` }}>
                      <p style={{ margin: 0, fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                        Créé par <strong style={{ color: colors.ink }}>{u.cree_par ?? 'inconnu'}</strong>
                        {u.created_at ? ` le ${new Date(u.created_at).toLocaleDateString('fr-FR')}` : ''}
                      </p>
                      {u.modifie_par && (
                        <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                          Dernière modification par <strong style={{ color: colors.ink }}>{u.modifie_par}</strong>
                        </p>
                      )}
                    </div>
                  )}
                </td>
                <td style={{ ...td, color: colors.muted, fontFamily: fonts.mono }}>{u.client_number ?? '—'}</td>
                <td style={{ ...td, color: colors.muted }}>{u.employer ?? '—'}</td>
                <td style={{ ...td, color: colors.muted }}>{u.role}</td>
                <td style={td}>
                  {/*
                    La colonne disait seulement « Client » ou
                    « Employé ». Un compte d'entreprise paie 15 000 F de
                    frais de tenue contre 6 500 F : cela doit se voir
                    dans la liste, pas seulement dans la fiche.
                  */}
                  {u.role === 'client' ? (
                    <Badge tone={u.type_client === 'entreprise' ? 'gold' : 'neutral'}>
                      {u.type_client === 'entreprise' ? 'Entreprise' : 'Particulier'}
                    </Badge>
                  ) : (
                    <Badge>Employé</Badge>
                  )}
                </td>
                <td style={td}>
                  <Badge tone={u.status === 'suspendu' ? 'danger' : 'neutral'}>
                    {u.status === 'actif' ? 'Actif' : u.status === 'suspendu' ? 'Suspendu' : 'Fermé'}
                  </Badge>
                </td>
                <td style={{ ...td, textAlign: 'right' }}>
                  <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', alignItems: 'center' }}>
                    <button
                      onClick={() => startEdit(u)}
                      title="Modifier les informations"
                      style={{ border: 'none', background: 'transparent', color: colors.forestLight, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body }}
                    >
                      Modifier
                    </button>
                    {u.role === 'client' && (
                      <button
                        onClick={() => genererContrat(u)}
                        disabled={contratBusyId === u.id}
                        title="Générer le contrat de prêt (si un crédit est approuvé)"
                        style={{ border: 'none', background: 'transparent', color: colors.forestLight, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body }}
                      >
                        {contratBusyId === u.id ? '…' : 'Contrat'}
                      </button>
                    )}
                    {u.role === 'client' && u.client_number && (
                      <button
                        onClick={() => imprimerRib(u)}
                        disabled={ribBusyId === u.id}
                        title="Imprimer le relevé d’identité du compte, à remettre au client"
                        style={{ border: 'none', background: 'transparent', color: colors.forestLight, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body }}
                      >
                        {ribBusyId === u.id ? '…' : 'RIB'}
                      </button>
                    )}
                    {u.role === 'client' && (
                      confirmingResetId === u.id ? (
                        <>
                          <span style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>Confirmer ?</span>
                          <button
                            onClick={() => doResetPin(u)}
                            disabled={resetBusy === u.id}
                            style={{ ...actionBtn(colors.danger, '#fff'), padding: '5px 10px' }}
                          >
                            Oui
                          </button>
                          <button
                            onClick={() => setConfirmingResetId(null)}
                            style={{ border: 'none', background: 'transparent', color: colors.muted, fontSize: 11, cursor: 'pointer', fontFamily: fonts.body }}
                          >
                            Annuler
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => setConfirmingResetId(u.id)}
                          title="Réinitialiser le code PIN du client"
                          style={{ border: 'none', background: 'transparent', color: colors.forestLight, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body }}
                        >
                          Réinitialiser le PIN
                        </button>
                      )
                    )}
                    {u.role === 'client' && (
                      confirmingDeleteId === u.id ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            value={deleteMotif}
                            onChange={(e) => setDeleteMotif(e.target.value)}
                            placeholder="Motif de la suppression"
                            style={{ padding: '4px 8px', borderRadius: 6, border: `1px solid ${colors.line}`, fontSize: 11, fontFamily: fonts.body, width: 160 }}
                          />
                          <button
                            onClick={() => doDeleteClient(u)}
                            disabled={deleteBusy === u.id}
                            style={{ ...actionBtn(colors.danger, '#fff'), padding: '5px 10px' }}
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
                      ) : (
                        <button
                          onClick={() => setConfirmingDeleteId(u.id)}
                          title="Supprimer ce client (refusé s'il a un crédit en cours)"
                          style={{ border: 'none', background: 'transparent', color: colors.danger, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: fonts.body }}
                        >
                          Supprimer
                        </button>
                      )
                    )}
                    <button
                      onClick={() => toggle(u)}
                      title={u.status === 'actif' ? 'Suspendre' : 'Réactiver'}
                      style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}
                    >
                      <UserCog size={15} color={colors.muted} />
                    </button>
                  </div>
                </td>
              </>
            )
          )}
        />
      </Card>
    </div>
  );
}

function MomoSupervision() {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchMomoTransactions().then(setTransactions).finally(() => setLoading(false));
  }, []);

  const tone = (s) => (s === 'echouee' ? 'danger' : s === 'en_attente' || s === 'initiee' ? 'gold' : 'neutral');
  const label = (s) => ({
    initiee: 'Initiée', en_attente: 'En attente', confirmee: 'Confirmée', echouee: 'Échouée', annulee: 'Annulée',
  }[s] ?? s);

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <SectionTitle>{loading ? 'Chargement…' : 'Supervision des transactions Mobile Money'}</SectionTitle>
      <DataTable
        columns={['Référence', 'Client', 'Opérateur', 'Sens', 'Montant', 'Statut']}
        rows={transactions}
        renderCell={(t) => (
          <>
            <td style={{ ...td, fontFamily: fonts.mono, color: colors.muted }}>{t.reference}</td>
            <td style={{ ...td, fontWeight: 500 }}>{t.client}</td>
            <td style={{ ...td, color: colors.muted }}>{t.operator === 'airtel' ? 'Airtel Money' : 'Moov Money'}</td>
            <td style={{ ...td, color: colors.muted }}>{t.direction === 'entrant' ? 'Entrant' : 'Sortant'}</td>
            <td style={{ ...td, fontFamily: fonts.mono, fontWeight: 600 }}>{formatFCFA(t.amount)} F</td>
            <td style={td}>
              <Badge tone={tone(t.status)}>{label(t.status)}</Badge>
            </td>
          </>
        )}
      />
    </Card>
  );
}

const pct = (n) => `${(Number(n) * 100).toFixed(2).replace('.', ',')} %`;

const actionBtn = (bg, fg) => ({
  padding: '8px 14px',
  borderRadius: 10,
  border: 'none',
  background: bg,
  color: fg,
  fontSize: 11,
  fontWeight: 600,
  fontFamily: fonts.body,
  cursor: 'pointer',
});

const roundBtn = (bg, size = 32) => ({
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

/**
 * Corrections d'échéance proposées par l'opérateur, en attente de la
 * validation du directeur — « l'opérateur peut corriger l'échéance
 * mais toujours avec une validation du directeur pour ce genre
 * d'opération. » Rien ne s'applique tant que ce n'est pas décidé ici.
 */
function PendingAdjustments() {
  const [demandes, setDemandes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [rejectingId, setRejectingId] = useState(null);
  const [note, setNote] = useState('');
  const [toast, setToast] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetchPendingInstallmentAdjustments();
      setDemandes(r);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => { load(); }, []);

  const flash = (text) => {
    setToast(text);
    setTimeout(() => setToast(''), 6000);
  };

  const decide = async (demande, approuver) => {
    if (!approuver && note.trim().length === 0) return;
    setBusyId(demande.id);
    try {
      await decideInstallmentAdjustment(demande.id, approuver, note.trim());
      setDemandes((prev) => prev.filter((d) => d.id !== demande.id));
      setRejectingId(null);
      setNote('');
      flash(
        approuver
          ? `Correction approuvée : échéance n°${demande.sequence} de ${demande.creditReference} déplacée au ${new Date(demande.nouvelleDate).toLocaleDateString('fr-FR')}.`
          : `Correction rejetée pour l'échéance n°${demande.sequence} de ${demande.creditReference}.`
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      {toast && (
        <div style={{
          margin: 16, background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}

      <SectionTitle>
        {loading ? 'Chargement…' : `${demandes.length} demande${demandes.length > 1 ? 's' : ''} en attente`}
      </SectionTitle>

      {!loading && demandes.length === 0 && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucune correction d'échéance en attente de validation.
        </p>
      )}

      {demandes.map((d) => (
        <div key={d.id} style={{ borderBottom: `1px solid ${colors.line}` }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 20px', opacity: busyId === d.id ? 0.5 : 1 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.body }}>
                {d.client ?? '—'}
                <span style={{ fontWeight: 400, fontSize: 11, color: colors.muted, fontFamily: fonts.mono }}>
                  {'  '}{d.clientNumber}{d.employeur ? ` · ${d.employeur}` : ''}
                </span>
              </p>
              <p style={{ margin: '3px 0 0', fontSize: 11.5, color: colors.ink, fontFamily: fonts.body }}>
                {d.creditReference} · Échéance n°{d.sequence}
                <span style={{ fontFamily: fonts.mono }}>{'  '}{formatFCFA(d.amount)} F</span>
                {d.echeanceStatut === 'en_retard' && (
                  <span style={{ color: colors.danger }}>{'  '}· en retard</span>
                )}
              </p>
              <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                Proposé par {d.demandeur} · motif : {d.motif}
              </p>
              <p style={{ margin: '3px 0 0', fontSize: 11, fontFamily: fonts.body }}>
                Solde actuel du compte :{' '}
                <span style={{
                  fontFamily: fonts.mono, fontWeight: 600,
                  color: Number(d.soldeActuel) < 0 ? colors.danger : colors.forest,
                }}>
                  {formatFCFA(d.soldeActuel)} F
                </span>
              </p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <p style={{ margin: 0, fontSize: 10, color: colors.muted, fontFamily: fonts.body }}>
                ancienne date
              </p>
              <p style={{ margin: '1px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body, textDecoration: 'line-through' }}>
                {new Date(d.dateActuelle).toLocaleDateString('fr-FR')}
              </p>
              <p style={{ margin: '4px 0 0', fontSize: 10, color: colors.muted, fontFamily: fonts.body }}>
                nouvelle date
              </p>
              <p style={{ margin: '1px 0 0', fontSize: 13, fontWeight: 600, color: colors.forestLight, fontFamily: fonts.mono }}>
                → {new Date(d.nouvelleDate).toLocaleDateString('fr-FR')}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => decide(d, true)} disabled={busyId === d.id} style={actionBtn(colors.forest, '#fff')}>
                <Check size={12} style={{ marginRight: 4 }} /> Approuver
              </button>
              <button
                onClick={() => setRejectingId(rejectingId === d.id ? null : d.id)}
                disabled={busyId === d.id}
                style={actionBtn(colors.dangerPale, colors.danger)}
              >
                <X size={12} style={{ marginRight: 4 }} /> Rejeter
              </button>
            </div>
          </div>

          {rejectingId === d.id && (
            <div style={{ padding: '0 20px 16px', display: 'flex', gap: 8 }}>
              <input
                placeholder="Motif du rejet (obligatoire)"
                value={note} onChange={(e) => setNote(e.target.value)}
                style={{
                  flex: 1, padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`,
                  fontSize: 12, fontFamily: fonts.body, outline: 'none',
                }}
              />
              <button
                onClick={() => decide(d, false)}
                disabled={note.trim().length === 0 || busyId === d.id}
                style={{ ...actionBtn(colors.danger, '#fff'), opacity: note.trim().length === 0 ? 0.5 : 1 }}
              >
                Confirmer le rejet
              </button>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
}

/**
 * Même circuit que PendingCreditDeletions, pour un dossier en
 * difficulté ou une demande exceptionnelle (commission_items) arrivé
 * en double validation — le directeur seul confirme ou rejette une
 * suppression proposée par l'opérateur.
 */
function PendingCommissionItemDeletions() {
  const [demandes, setDemandes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [rejectingId, setRejectingId] = useState(null);
  const [note, setNote] = useState('');
  const [toast, setToast] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetchPendingCommissionItemDeletionRequests();
      setDemandes(r);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => { load(); }, []);

  const flash = (text) => {
    setToast(text);
    setTimeout(() => setToast(''), 6000);
  };

  const decide = async (demande, approuver) => {
    if (!approuver && note.trim().length === 0) return;
    setBusyId(demande.id);
    try {
      await deciderSuppressionCommissionItemDoubleValidation(demande.id, approuver, note.trim());
      setDemandes((prev) => prev.filter((d) => d.id !== demande.id));
      setRejectingId(null);
      setNote('');
      flash(
        approuver
          ? `Suppression confirmée : le point « ${demande.titre} » (${demande.client ?? 'client'}) est annulé.`
          : `Suppression rejetée pour le point « ${demande.titre} » — rien n'a changé.`
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      {toast && (
        <div style={{
          margin: 16, background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}

      <SectionTitle>
        {loading ? 'Chargement…' : `${demandes.length} demande${demandes.length > 1 ? 's' : ''} de suppression en attente`}
      </SectionTitle>

      {!loading && demandes.length === 0 && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucune demande de suppression en attente.
        </p>
      )}

      {demandes.map((d) => (
        <div key={d.id} style={{ borderBottom: `1px solid ${colors.line}` }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 20px', opacity: busyId === d.id ? 0.5 : 1 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
                {d.titre} {d.client ? `· ${d.client}` : ''}
              </p>
              <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                {d.type === 'dossier_difficulte' ? 'Dossier en difficulté' : 'Demande exceptionnelle'}
                {d.credit_reference ? ` · Réf. ${d.credit_reference}` : ''} · Proposé par {d.demandeur} · {d.motif}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => decide(d, true)} disabled={busyId === d.id} style={actionBtn(colors.danger, '#fff')}>
                <Check size={12} style={{ marginRight: 4 }} /> Confirmer la suppression
              </button>
              <button
                onClick={() => setRejectingId(rejectingId === d.id ? null : d.id)}
                disabled={busyId === d.id}
                style={actionBtn(colors.dangerPale, colors.danger)}
              >
                <X size={12} style={{ marginRight: 4 }} /> Rejeter
              </button>
            </div>
          </div>

          {rejectingId === d.id && (
            <div style={{ padding: '0 20px 16px', display: 'flex', gap: 8 }}>
              <input
                placeholder="Motif du rejet (obligatoire)"
                value={note} onChange={(e) => setNote(e.target.value)}
                style={{
                  flex: 1, padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`,
                  fontSize: 12, fontFamily: fonts.body, outline: 'none',
                }}
              />
              <button
                onClick={() => decide(d, false)}
                disabled={note.trim().length === 0 || busyId === d.id}
                style={{ ...actionBtn(colors.danger, '#fff'), opacity: note.trim().length === 0 ? 0.5 : 1 }}
              >
                Confirmer le rejet
              </button>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
}

/**
 * Demandes de suppression d'un dossier en double validation, posées
 * par l'opérateur — le directeur seul confirme (le dossier est alors
 * réellement annulé) ou rejette (le dossier reste tel quel). C'est ce
 * qui a été demandé : la suppression n'est plus au seul geste de
 * l'opérateur, elle attend cette confirmation.
 */
function PendingCreditDeletions() {
  const [demandes, setDemandes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [rejectingId, setRejectingId] = useState(null);
  const [note, setNote] = useState('');
  const [toast, setToast] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetchPendingCreditDeletionRequests();
      setDemandes(r);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => { load(); }, []);

  const flash = (text) => {
    setToast(text);
    setTimeout(() => setToast(''), 6000);
  };

  const decide = async (demande, approuver) => {
    if (!approuver && note.trim().length === 0) return;
    setBusyId(demande.id);
    try {
      await deciderSuppressionCreditDoubleValidation(demande.id, approuver, note.trim());
      setDemandes((prev) => prev.filter((d) => d.id !== demande.id));
      setRejectingId(null);
      setNote('');
      flash(
        approuver
          ? `Suppression confirmée : le dossier ${demande.credit_reference} (${demande.client}) est annulé.`
          : `Suppression rejetée pour le dossier ${demande.credit_reference} (${demande.client}) — rien n'a changé.`
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      {toast && (
        <div style={{
          margin: 16, background: colors.goldPale, border: `1px solid ${colors.gold}`, borderRadius: 12,
          padding: '11px 16px', fontSize: 12, color: colors.goldDark, fontFamily: fonts.body,
        }}>
          {toast}
        </div>
      )}

      <SectionTitle>
        {loading ? 'Chargement…' : `${demandes.length} demande${demandes.length > 1 ? 's' : ''} de suppression en attente`}
      </SectionTitle>

      {!loading && demandes.length === 0 && (
        <p style={{ padding: 28, textAlign: 'center', color: colors.muted, fontSize: 13, fontFamily: fonts.body }}>
          Aucune demande de suppression en attente.
        </p>
      )}

      {demandes.map((d) => (
        <div key={d.id} style={{ borderBottom: `1px solid ${colors.line}` }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 20px', opacity: busyId === d.id ? 0.5 : 1 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: colors.ink, fontFamily: fonts.body }}>
                {d.client} · {d.credit_reference}
              </p>
              <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>
                Proposé par {d.demandeur} · {d.motif}
              </p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: colors.ink, fontFamily: fonts.mono }}>
                {formatFCFA(d.amount)} F
              </p>
              <p style={{ margin: '3px 0 0', fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>{d.duration_months} mois</p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => decide(d, true)} disabled={busyId === d.id} style={actionBtn(colors.danger, '#fff')}>
                <Check size={12} style={{ marginRight: 4 }} /> Confirmer la suppression
              </button>
              <button
                onClick={() => setRejectingId(rejectingId === d.id ? null : d.id)}
                disabled={busyId === d.id}
                style={actionBtn(colors.dangerPale, colors.danger)}
              >
                <X size={12} style={{ marginRight: 4 }} /> Rejeter
              </button>
            </div>
          </div>

          {rejectingId === d.id && (
            <div style={{ padding: '0 20px 16px', display: 'flex', gap: 8 }}>
              <input
                placeholder="Motif du rejet (obligatoire)"
                value={note} onChange={(e) => setNote(e.target.value)}
                style={{
                  flex: 1, padding: '9px 11px', borderRadius: 9, border: `1px solid ${colors.line}`,
                  fontSize: 12, fontFamily: fonts.body, outline: 'none',
                }}
              />
              <button
                onClick={() => decide(d, false)}
                disabled={note.trim().length === 0 || busyId === d.id}
                style={{ ...actionBtn(colors.danger, '#fff'), opacity: note.trim().length === 0 ? 0.5 : 1 }}
              >
                Confirmer le rejet
              </button>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
}
