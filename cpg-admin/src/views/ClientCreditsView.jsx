/**
 * ─────────────────────────────────────────────────────────────────────
 *  CRÉDITS D'UN CLIENT — passés et présents
 * ─────────────────────────────────────────────────────────────────────
 *
 * Un seul écran, partagé par l'opérateur, le gestionnaire et le
 * directeur : on cherche un client, et on voit tout son parcours de
 * crédit d'un coup — ce qui est soldé, ce qui court, ce qui a été
 * refusé — avec pour chacun l'échéancier et ce qui reste dû.
 *
 * Lecture seule. La liste « Crédits en cours » répond à « qui a un
 * dossier actif » ; ici on part d'une personne et on lit son histoire.
 */
import React, { useState, useEffect } from 'react';
import {
  Search, AlertTriangle, Wallet, CheckCircle2, XCircle, Clock, ChevronDown, ChevronRight,
} from 'lucide-react';
import { colors, fonts, formatFCFA } from '../theme';
import { Card, Badge } from '../components/UI';
import { rechercherClientsPourCredits, fetchCreditsDuClient } from '../api/adminApi';

const input = {
  width: '100%', padding: '9px 12px', borderRadius: 9,
  border: `1px solid ${colors.line}`, fontSize: 12, fontFamily: fonts.body,
};
const label = {
  display: 'block', fontSize: 11, color: colors.muted, fontFamily: fonts.body, marginBottom: 5,
};

// Chaque statut de crédit a sa couleur et son mot. On ne garde pas le
// jargon de la base : « solde » devient « Soldé », « approuve » « En cours ».
const STATUT_CREDIT = {
  solde:              { label: 'Soldé',             tone: 'neutral', i: CheckCircle2 },
  approuve:           { label: 'En cours',          tone: 'gold',    i: Wallet },
  rejete:             { label: 'Refusé',            tone: 'danger',  i: XCircle },
  annule:            { label: 'Annulé',            tone: 'danger',  i: XCircle },
  suspendu:           { label: 'Suspendu',          tone: 'danger',  i: AlertTriangle },
  en_verification:    { label: 'En vérification',   tone: 'gold',    i: Clock },
  valide_niveau1:     { label: 'Validé niveau 1',   tone: 'gold',    i: Clock },
  en_attente_commission: { label: 'En commission',  tone: 'gold',    i: Clock },
  valide_commission:  { label: 'Validé commission', tone: 'gold',    i: Clock },
  valide_double:      { label: 'Double validation', tone: 'gold',    i: Clock },
};
const STATUT_ECH = {
  payee:    { label: 'payée',    color: colors.forestLight },
  a_venir:  { label: 'à venir',  color: colors.muted },
  en_retard:{ label: 'en retard', color: colors.danger },
};

export default function ClientCreditsView() {
  const [recherche, setRecherche] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [client, setClient] = useState(null);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState('');
  const [ouvert, setOuvert] = useState({});

  useEffect(() => {
    const q = recherche.trim();
    if (q.length < 2 || client) { setSuggestions([]); return undefined; }
    let annule = false;
    const t = setTimeout(() => {
      rechercherClientsPourCredits(q)
        .then((r) => { if (!annule) setSuggestions(r.resultats ?? []); })
        .catch(() => { if (!annule) setSuggestions([]); });
    }, 250);
    return () => { annule = true; clearTimeout(t); };
  }, [recherche, client]);

  useEffect(() => {
    if (!client) { setData(null); return undefined; }
    let annule = false;
    setBusy(true); setErreur(''); setData(null);
    fetchCreditsDuClient(client.id)
      .then((r) => { if (!annule) setData(r); })
      .catch((e) => { if (!annule) setErreur(e.message ?? 'Chargement impossible.'); })
      .finally(() => { if (!annule) setBusy(false); });
    return () => { annule = true; };
  }, [client]);

  const dateFr = (d) => (d ? new Date(d).toLocaleDateString('fr-FR') : '—');

  return (
    <div>
      {/* ── Recherche d'un client ──────────────────────────────── */}
      <Card style={{ padding: 18, marginBottom: 16 }}>
        <label style={label}>Client</label>
        {client ? (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
            border: `1px solid ${colors.forestLight}`, borderRadius: 9, background: colors.forestPale,
          }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, color: colors.forest, fontFamily: fonts.body }}>{client.nom}</div>
              <div style={{ fontSize: 10, color: colors.muted, fontFamily: fonts.mono }}>
                {client.client_number}{client.employer ? ` · ${client.employer}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => { setClient(null); setRecherche(''); setData(null); }}
              style={{ border: 'none', background: 'none', cursor: 'pointer', color: colors.muted, fontSize: 12 }}
            >
              changer
            </button>
          </div>
        ) : (
          <div style={{ position: 'relative' }}>
            <Search size={14} color={colors.muted} style={{ position: 'absolute', left: 11, top: 11 }} />
            <input
              style={{ ...input, paddingLeft: 32 }}
              placeholder="Nom, numéro client ou téléphone"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
            />
            {suggestions.length > 0 && (
              <div style={{
                position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, marginTop: 4,
                background: colors.card, border: `1px solid ${colors.line}`, borderRadius: 10,
                boxShadow: '0 6px 20px rgba(0,0,0,0.10)', maxHeight: 260, overflowY: 'auto',
              }}>
                {suggestions.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => { setClient(c); setSuggestions([]); }}
                    style={{
                      display: 'flex', width: '100%', textAlign: 'left', padding: '8px 11px',
                      border: 'none', borderBottom: `1px solid ${colors.line}`, background: 'none',
                      cursor: 'pointer', fontFamily: fonts.body, fontSize: 12, alignItems: 'center', gap: 8,
                    }}
                  >
                    <span style={{ color: colors.ink, flex: 1 }}>
                      {c.nom}
                      <span style={{ color: colors.muted, fontSize: 10, fontFamily: fonts.mono }}>
                        {'  '}{c.client_number}{c.employer ? ` · ${c.employer}` : ''}
                      </span>
                    </span>
                    <span style={{ fontSize: 10, color: colors.muted, whiteSpace: 'nowrap' }}>
                      {c.credits} crédit{c.credits > 1 ? 's' : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {busy && (
        <p style={{ fontSize: 12.5, color: colors.muted, fontFamily: fonts.body }}>Chargement…</p>
      )}

      {erreur && (
        <div style={{
          background: colors.dangerPale, border: `1px solid ${colors.danger}`, borderRadius: 10,
          padding: '10px 14px', fontSize: 12, color: colors.danger, fontFamily: fonts.body,
          display: 'flex', gap: 8, alignItems: 'center',
        }}>
          <AlertTriangle size={15} style={{ flexShrink: 0 }} /> {erreur}
        </div>
      )}

      {data && (
        <>
          {/* ── Bandeau synthèse ─────────────────────────────── */}
          <Synthese data={data} />

          {data.credits.length === 0 ? (
            <Card style={{ padding: 18 }}>
              <p style={{ margin: 0, fontSize: 12.5, color: colors.muted, fontFamily: fonts.body }}>
                Ce client n'a aucun crédit — ni passé, ni en cours.
              </p>
            </Card>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {data.credits.map((c) => {
                const st = STATUT_CREDIT[c.statut] ?? { label: c.statut, tone: 'neutral', i: Wallet };
                const Icone = st.i;
                const estOuvert = ouvert[c.id];
                return (
                  <Card key={c.id} style={{ padding: 0, overflow: 'hidden' }}>
                    <button
                      type="button"
                      onClick={() => setOuvert((o) => ({ ...o, [c.id]: !o[c.id] }))}
                      style={{
                        width: '100%', textAlign: 'left', border: 'none', background: 'none',
                        cursor: 'pointer', padding: '14px 16px', display: 'flex', alignItems: 'flex-start', gap: 12,
                      }}
                    >
                      {estOuvert
                        ? <ChevronDown size={16} color={colors.muted} style={{ flexShrink: 0, marginTop: 2 }} />
                        : <ChevronRight size={16} color={colors.muted} style={{ flexShrink: 0, marginTop: 2 }} />}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                          <Icone size={15} color={colors.muted} />
                          <span style={{ fontFamily: fonts.mono, fontSize: 12.5, color: colors.ink }}>{c.reference}</span>
                          <Badge tone={st.tone}>{st.label}</Badge>
                          {c.produit && (
                            <span style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body }}>· {c.produit}</span>
                          )}
                        </div>
                        <div style={{ fontSize: 12.5, color: colors.ink, fontFamily: fonts.body }}>
                          <strong style={{ fontFamily: fonts.mono }}>{formatFCFA(c.montant)} F</strong>
                          {' '}sur {c.mois} mois @ {(Number(c.taux) * 100).toFixed(1)} %/mois
                          {' · '}mensualité <strong style={{ fontFamily: fonts.mono }}>{formatFCFA(c.mensualite)} F</strong>
                        </div>
                        <div style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body, marginTop: 3 }}>
                          {c.ech_payees}/{c.ech_total} échéances payées
                          {' · '}remboursé {formatFCFA(c.rembourse)} F
                          {' · '}reste dû <strong style={{ color: c.reste > 0 ? colors.ink : colors.muted }}>{formatFCFA(c.reste)} F</strong>
                          {c.ech_retard > 0 && (
                            <span style={{ color: colors.danger }}>{' · '}{c.ech_retard} en retard</span>
                          )}
                        </div>
                      </div>
                    </button>

                    {estOuvert && (
                      <div style={{ padding: '0 16px 14px 44px' }}>
                        <div style={{ fontSize: 11, color: colors.muted, fontFamily: fonts.body, marginBottom: 8 }}>
                          Demandé le {dateFr(c.demande_le)}
                          {c.approuve_le ? ` · approuvé le ${dateFr(c.approuve_le)}` : ''}
                          {c.rejete_le ? ` · refusé le ${dateFr(c.rejete_le)}` : ''}
                          {c.objet ? ` · objet : ${c.objet}` : ''}
                        </div>
                        {c.motif_rejet && (
                          <div style={{ fontSize: 11, color: colors.danger, fontFamily: fonts.body, marginBottom: 8 }}>
                            Motif du refus : {c.motif_rejet}
                          </div>
                        )}
                        {c.echeances.length > 0 && (
                          <div style={{ overflowX: 'auto' }}>
                            <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 360 }}>
                              <thead>
                                <tr style={{ textAlign: 'left', color: colors.muted, fontSize: 10.5, fontFamily: fonts.body }}>
                                  <th style={{ padding: '4px 8px' }}>Éch.</th>
                                  <th style={{ padding: '4px 8px' }}>Montant</th>
                                  <th style={{ padding: '4px 8px' }}>Prévue</th>
                                  <th style={{ padding: '4px 8px' }}>Statut</th>
                                </tr>
                              </thead>
                              <tbody>
                                {c.echeances.map((e) => {
                                  const se = STATUT_ECH[e.statut] ?? { label: e.statut, color: colors.muted };
                                  return (
                                    <tr key={e.sequence} style={{ borderTop: `1px solid ${colors.line}`, fontSize: 11.5, fontFamily: fonts.body }}>
                                      <td style={{ padding: '5px 8px', fontFamily: fonts.mono }}>{e.sequence}</td>
                                      <td style={{ padding: '5px 8px', fontFamily: fonts.mono }}>{formatFCFA(e.montant)} F</td>
                                      <td style={{ padding: '5px 8px' }}>{dateFr(e.echeance)}</td>
                                      <td style={{ padding: '5px 8px', color: se.color }}>{se.label}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* Bandeau de synthèse : le parcours en un coup d'œil. */
function Synthese({ data }) {
  const credits = data.credits;
  const enCours = credits.filter((c) => c.statut === 'approuve');
  const soldes = credits.filter((c) => c.statut === 'solde');
  const resteTotal = enCours.reduce((s, c) => s + Number(c.reste), 0);
  const retards = credits.reduce((s, c) => s + Number(c.ech_retard), 0);

  const kpi = (val, lib, tone) => (
    <div style={{ flex: '1 1 130px', padding: '10px 14px', borderRadius: 10, border: `1px solid ${colors.line}`, background: colors.card }}>
      <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.mono, color: tone ?? colors.ink }}>{val}</div>
      <div style={{ fontSize: 10.5, color: colors.muted, fontFamily: fonts.body, marginTop: 2 }}>{lib}</div>
    </div>
  );

  return (
    <Card style={{ padding: 16, marginBottom: 14 }}>
      <div style={{ fontSize: 12.5, color: colors.ink, fontFamily: fonts.body, marginBottom: 10 }}>
        <strong>{data.client.nom}</strong>
        <span style={{ fontFamily: fonts.mono, fontSize: 11, color: colors.muted }}>
          {'  '}{data.client.client_number}{data.client.employer ? ` · ${data.client.employer}` : ''}
        </span>
        <span style={{ fontFamily: fonts.body, fontSize: 11, color: colors.muted }}>
          {'  ·  '}solde compte <strong style={{ fontFamily: fonts.mono, color: Number(data.client.solde) < 0 ? colors.danger : colors.ink }}>
            {formatFCFA(data.client.solde)} F
          </strong>
        </span>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {kpi(credits.length, 'crédits au total')}
        {kpi(enCours.length, 'en cours', enCours.length ? colors.goldDark : colors.muted)}
        {kpi(soldes.length, 'soldés', colors.forestLight)}
        {kpi(`${formatFCFA(resteTotal)} F`, 'reste à recouvrer')}
        {retards > 0 && kpi(retards, 'échéances en retard', colors.danger)}
      </div>
    </Card>
  );
}
