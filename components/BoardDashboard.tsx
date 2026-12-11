
import { useJahresauswahl } from '../lib/useVereinsjahre';
import NachrichtenVerwaltung from './NachrichtenVerwaltung';
import NbWebsiteLeiste from './NbWebsiteLeiste';
import AdminNeighborhoodEditor from './AdminNeighborhoodEditor';
import { useModule } from '../lib/useModule';
import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from '../context/LanguageContext';
import { UserProfile, Payment, Neighborhood, BoardMeeting } from '../types';
import BoardMinutesEditor from './BoardMinutesEditor';
import VorstandWizard from './VorstandWizard';
import VorstandPostausgang from './VorstandPostausgang';
import AnfragenBearbeiten from './AnfragenBearbeiten';
import ProtokollTeilen from './ProtokollTeilen';
import CountrySelect from './ui/CountrySelect';
import { missingFieldKeys } from '../lib/memberQuality';
import { zahlungEingangErfassen, zahlungEingangEntfernen } from '@/services/supabase-bridge';
import { beitragFuer } from '../lib/beitrag';
import { einstellungLaden } from '../lib/einstellungen';
import { db } from '../services/datenzugriff';
import { collection, query, orderBy, onSnapshot, doc, updateDoc } from '@/services/supabase-bridge';
import { 
  Briefcase, 
  CalendarDays, 
  Search, 
  UserCog, 
  CheckCircle2, 
  AlertCircle, 
  FileText, 
  Users, 
  MapPin, 
  X,
  Save,
  Phone,
  Mail,
  Home,
  TrendingUp,
  TrendingDown,
  BarChart3,
  CreditCard,
  Plus,
  FileEdit,
  Loader2,
  Printer,
  UserMinus,
  UserCheck2
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useFeedback } from '../context/FeedbackContext';
import PostGuthabenDialog from './PostGuthabenDialog';
import ZahlungBuchenDialog from './ZahlungBuchenDialog';
import { briefEinreihen, postArbeiterAnstossen, postDatenAus } from '../lib/postversand';
import { postTauglich } from '../lib/rechnungsregeln';
import { supabase } from '../services/supabase-bridge';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, CartesianGrid } from 'recharts';

import { neighborhoodCity } from '../lib/neighborhood';
import { billingYearOf, isOverdue, inaktiveMitglieder, zaehltInStatistik, erhalten } from '../lib/memberQuality';
import { onImageError } from '../lib/imageFallback';
import AenderungenVerwaltung from './AenderungenVerwaltung';
import VorstandCockpit from './VorstandCockpit';
import AdminVersammlung from './AdminVersammlung';
import AdminJahresvergleich from './AdminJahresvergleich';
import { ChevronDown as Aufklappen } from 'lucide-react';
interface BoardDashboardProps {
  user: UserProfile;
}

const BoardDashboard: React.FC<BoardDashboardProps> = ({ user }) => {
  const { aktiv: modulAktiv } = useModule();
  const { t } = useTranslation();
  const { showAlert, showConfirm, showToast } = useFeedback();
  
  // Data State
  const [selectedYear, setSelectedYear, vereinsjahre] = useJahresauswahl();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [neighborhoods, setNeighborhoods] = useState<Neighborhood[]>([]);
  const [nbBearbeiten, setNbBearbeiten] = useState<Partial<Neighborhood> | null>(null);
  const [meetings, setMeetings] = useState<BoardMeeting[]>([]);
  
  // UI State
  const [searchTerm, setSearchTerm] = useState('');
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileData, setProfileData] = useState<Partial<UserProfile>>({});
  const [selectedMeeting, setSelectedMeeting] = useState<BoardMeeting | null>(null);
  // Protokoll bearbeiten: null bedeutet ein neues, ein Objekt eine Ueberarbeitung.
  const [editMeeting, setEditMeeting] = useState<BoardMeeting | null>(null);
  const [editorOffen, setEditorOffen] = useState(false);
  // Mitgliedsangaben berichtigen
  const [memberForm, setMemberForm] = useState<any>(null);
  // Die Beitragssaetze. Gebraucht, um zu zeigen, WOVON ein individueller
  // Betrag abweicht -- eine Zahl ohne diesen Bezug laedt dazu ein, sie
  // fuer den Gruppensatz zu halten.
  const [saetze, setSaetze] = useState<any>(null);
  const [memberSaving, setMemberSaving] = useState(false);
  
  // New UI States
  const [selectedMember, setSelectedMember] = useState<UserProfile | null>(null); // For Search Result Modal
  const [showInvoiceListModal, setShowInvoiceListModal] = useState<'PAID' | 'OPEN' | null>(null); // For KPI Drilldown
  // Eigene Suche im Rechnungsfenster -- die Liste umfasst mehrere hundert
  // Eintraege, und wer eine bestimmte Person sucht, scrollt sonst.
  const [rechnungsSuche, setRechnungsSuche] = useState('');
  const [zeigeNachbarschaften, setZeigeNachbarschaften] = useState(false);
  const [nbSuche, setNbSuche] = useState('');
  // Zugeklappt: die Seite ist lang, und der Vergleich wird nicht taeglich gebraucht.
  const [vergleichOffen, setVergleichOffen] = useState(false);

  // FETCH DATA
  useEffect(() => {
    // 1. Payments
    const unsubPayments = onSnapshot(collection(db, 'payments'), (snap) => {
        setPayments(snap.docs.map(d => ({ id: d.id, ...d.data() } as Payment)));
    });

    // 2. Users
    const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
        setUsers(snap.docs.map(d => ({ id: d.id, ...d.data() } as UserProfile)));
    });

    // 3. Neighborhoods
    const unsubNeighborhoods = onSnapshot(collection(db, 'neighborhoods'), (snap) => {
        setNeighborhoods(snap.docs.map(d => ({ id: d.id, ...d.data() } as Neighborhood)));
    });

    // 5. Board Meetings (Protocols)
    const qMeetings = query(collection(db, 'board_meetings'), orderBy('date', 'desc'));
    const unsubMeetings = onSnapshot(qMeetings, (snap) => {
        setMeetings(snap.docs.map(d => ({ id: d.id, ...d.data() } as BoardMeeting)));
    });

    return () => { unsubPayments(); unsubUsers(); unsubNeighborhoods(); unsubMeetings(); };
  }, []);

  // DERIVED STATS & ANALYTICS
  // Frueher wurde nach dem Zeitstempel gefiltert, also danach, wann der
  // Datensatz entstand. Massgeblich ist aber billingYear -- das Jahr, fuer das
  // der Beitrag erhoben wird. Gemessen: fuer 2026 zaehlte die Ansicht dadurch
  // 324 Zahlungen statt 321 und 80 bezahlte statt 79. Eine Rechnung gehoert
  // ins Jahr 2025 und wurde hier mitgezaehlt.
  //
  // Rechnungen inaktiver Mitglieder zaehlen nicht mit: weder unter bezahlt
  // noch unter offen oder ueberfaellig -- siehe zaehltInStatistik.
  const yearPayments = useMemo(() => {
    const inaktiv = inaktiveMitglieder(users);
    return payments.filter(p => billingYearOf(p) === selectedYear && zaehltInStatistik(p, inaktiv));
  }, [payments, users, selectedYear]);
  
  const stats = useMemo(() => {
      const paid = yearPayments.filter(p => p.status === 'PAID');
      // Offen heisst hier: noch nicht bezahlt. Ueberfaellig ist eine
      // Teilmenge davon und wird gesondert ausgewiesen.
      const open = yearPayments.filter(p => p.status !== 'PAID' && p.status !== 'CANCELLED');
      const ueberfaellig = open.filter(p => isOverdue(p));
      
      // Was kam, nicht was verrechnet war -- Teilzahlungen eingeschlossen.
      const totalRevenue = yearPayments.reduce((acc, p) => acc + erhalten(p), 0);
      // Der offene Rest, nicht der Rechnungsbetrag: nach einer
      // Teilzahlung ist nur noch die Differenz offen.
      const openRevenue = open.reduce((acc, p) => acc + Math.max(0, p.amount - Number((p as any).bezahlt || 0)), 0);

      // Payment Percentage Calculation
      const totalVolume = totalRevenue + openRevenue;
      const paidPercentage = totalVolume > 0 ? Math.round((totalRevenue / totalVolume) * 100) : 0;

      return {
          paidCount: paid.length,
          openCount: open.length,
          overdueCount: ueberfaellig.length,
          overdueAmount: ueberfaellig.reduce((acc, p) => acc + (p.amount || 0), 0),
          totalRevenue,
          openRevenue,
          paidPercentage,
          paidInvoices: paid, // Store for modal list
          openInvoices: open  // Store for modal list
      };
  }, [yearPayments]);

  // Eine Nachbarschaft braucht eine Mindestgroesse, um in der Rangliste nach
  // Quote zu erscheinen. Gemessen: 9 der 27 haben weniger als fuenf
  // Mitglieder, und dort springt die Quote zwischen 0 und 100 Prozent, ohne
  // etwas auszusagen -- eine Nachbarschaft mit einem einzigen zahlenden
  // Mitglied stuende sonst dauerhaft an der Spitze.
  const MINDESTGROESSE = 5;

  const neighborhoodAnalytics = useMemo(() => {
      // Entfernte Mitglieder zaehlen nicht mit: sie stuenden im Nenner, ohne
      // je zahlen zu koennen.
      const aktive = users.filter(u => u.membershipStatus !== 'INACTIVE');

      const data = neighborhoods.map(n => {
          const nUsers = aktive.filter(u => u.neighborhoodId === n.id);
          const uIds = new Set(nUsers.map(u => u.id));
          const bezahlt = yearPayments.filter(p => uIds.has(p.userId!) && p.status === 'PAID');
          const zahlende = new Set(bezahlt.map(p => p.userId)).size;
          const chf = bezahlt.reduce((sum, p) => sum + (p.amount || 0), 0);

          return {
              name: n.name,
              city: neighborhoodCity(n),
              mitglieder: nUsers.length,
              zahlende,
              chf,
              // Der Balken zeigt die Quote; CHF und Mitgliederzahl stehen im
              // Hinweisfenster daneben.
              quote: nUsers.length > 0 ? Math.round((zahlende / nUsers.length) * 100) : 0,
          };
      });

      const wertbar = data.filter(d => d.mitglieder >= MINDESTGROESSE);
      const sortiert = [...wertbar].sort((a, b) => b.quote - a.quote || b.chf - a.chf);

      return {
          top5: sortiert.slice(0, 5),
          // Die schwaechste zuerst, damit oben steht, wo am meisten zu tun ist.
          bottom5: sortiert.slice(-5).reverse(),
          zuKlein: data.length - wertbar.length,
          mindest: MINDESTGROESSE,
          // Alle, auch die kleinen -- in der Uebersicht gehoert nichts
          // unterschlagen; dort steht die Mitgliederzahl daneben.
          alle: [...data].sort((a, b) => b.mitglieder - a.mitglieder),
      };
  }, [neighborhoods, users, yearPayments]);

  // Statt "value : 2052" die drei Zahlen, um die es geht.
  const NachbarschaftsHinweis = ({ active, payload }: any) => {
      if (!active || !payload?.length) return null;
      const d = payload[0].payload;
      return (
          <div className="bg-white rounded-xl shadow-lg border border-stone-100 px-4 py-3 text-xs">
              <p className="font-bold text-stone-900 mb-1.5">{d.name}</p>
              <p className="text-stone-600">
                  {t('board.rate')}: <b className="text-stone-900">{d.quote}%</b>
              </p>
              <p className="text-stone-600">
                  {t('board.paid_members', { paid: d.zahlende, total: d.mitglieder })}
              </p>
              <p className="text-stone-600">
                  {t('board.collected')}: <b className="text-stone-900">{d.chf.toLocaleString('de-CH')} CHF</b>
              </p>
          </div>
      );
  };

  // Briefe per Post (Pingen). Ob der Vorstand das darf, entscheidet die
  // Vereinsadministration unter Rollen; die Datenbank prueft es in
  // post_einreihen noch einmal -- der Knopf hier ist nur die Anzeige.
  const [briefrecht, setBriefrecht] = useState(false);
  const [briefDialog, setBriefDialog] = useState<Payment[] | null>(null);
  const [briefLaeuft, setBriefLaeuft] = useState('');
  // Welche Rechnung hat schon einen Brief -- sonst schickt "alle als Brief"
  // dieselben Rechnungen ein zweites Mal los und zaehlt die Ablehnung als Fehler.
  const [briefe, setBriefe] = useState<Map<string, { zustand: string; am: string | null }>>(new Map());
  const briefeLaden = React.useCallback(async () => {
    const { data } = await supabase.from('post_ausgang')
      .select('"paymentId", zustand, uebergeben_am, erstellt_am').neq('zustand', 'ABGEBROCHEN');
    const m = new Map<string, { zustand: string; am: string | null }>();
    (data ?? []).forEach((b: any) => m.set(b.paymentId, { zustand: b.zustand, am: b.uebergeben_am || b.erstellt_am }));
    setBriefe(m);
  }, []);
  React.useEffect(() => { briefeLaden(); }, [briefeLaden]);
  const briefMoeglich = (p: Payment) => {
    if (briefe.has(p.id!)) return { ok: false, text: '' };
    const { empfaengerName, anschrift } = postDatenAus(p, users, saetze || {}, saetze?.accountHolder || '');
    return postTauglich({ name: empfaengerName, ...anschrift });
  };
  React.useEffect(() => {
    supabase.rpc('vorstand_briefrecht').then(({ data }) => setBriefrecht(!!data), () => setBriefrecht(false));
  }, []);

  const briefeAufgeben = async (liste: Payment[]) => {
    setBriefLaeuft(liste.length === 1 ? liste[0].id! : 'ALLE');
    let gut = 0;
    const probleme: string[] = [];
    // Einer nach dem anderen: jedes PDF wird im Browser erzeugt, und
    // post_einreihen soll keine dreissig gleichzeitig bekommen.
    for (const p of liste) {
      const { empfaengerName, anschrift, daten } = postDatenAus(p, users, saetze || {}, saetze?.accountHolder || '');
      // Dieselbe Regel wie im Admin: nur eine vollstaendige Schweizer
      // Adresse. Vorher genuegten Name, Strasse und Ort -- auch im Ausland.
      const z = postTauglich({ name: empfaengerName, ...anschrift });
      if (!z.ok) { probleme.push(`${empfaengerName || t('field.recipient')}: ${z.text}`); continue; }
      try { await briefEinreihen(p.id!, daten); gut++; }
      catch (e: any) { probleme.push(`${empfaengerName}: ${e?.message || t('post.nicht_eingereiht')}`); }
    }
    setBriefLaeuft('');
    briefeLaden();
    if (gut) postArbeiterAnstossen(5).catch(() => { /* geht beim naechsten Lauf */ });
    showAlert({
      type: probleme.length ? 'error' : 'success',
      message: [t('board.briefe_eingereiht', { anzahl: gut }), ...probleme].join('\n'),
    });
  };

  React.useEffect(() => {
    // Ueber einstellungLaden: die Saetze stehen in der Spalte payment,
    // nicht in data. Genau diese Verwechslung hat heute dazu gefuehrt,
    // dass Mahnungen ohne IBAN scheiterten.
    einstellungLaden('payment').then(setSaetze).catch(() => setSaetze(null));
  }, []);

  // Angaben eines Mitglieds berichtigen.
  //
  // Geschrieben werden nur die Felder dieser Maske. Rolle, Nachbarschaft und
  // Beitragsgruppe bleiben aussen vor -- was nicht mitgeschickt wird, kann sich
  // nicht versehentlich aendern.
  const handleSaveMember = async () => {
      if (!memberForm?.id) return;
      setMemberSaving(true);
      try {
          await updateDoc(doc(db, 'users', memberForm.id), {
              email: memberForm.email?.trim() || null,
              phone: memberForm.phone?.trim() || null,
              birthdate: memberForm.birthdate?.trim() || null,
              street: memberForm.street?.trim() || '',
              zip: memberForm.zip?.trim() || '',
              city: memberForm.city?.trim() || '',
              country: memberForm.country || '',
              // Die QR-Rechnung liest address vor street; beide muessen
              // uebereinstimmen, sonst steht auf der Rechnung die alte Strasse.
              address: memberForm.street?.trim() || '',
              // Beitragsgruppe und eigener Beitrag. Der Server erlaubt dem
              // Vorstand beides seit immer -- is_member_manager() schliesst
              // BOARD ein --, es fehlte nur das Feld.
              billingGroup: memberForm.billingGroup || null,
              // Leer heisst KEIN eigener Beitrag, nicht null Franken. Mit
              // einer 0 wuerde aus dem Leeren eine Beitragsbefreiung, und
              // das Mitglied bekaeme nie wieder eine Rechnung.
              customAnnualFee:
                memberForm.customAnnualFee === '' || memberForm.customAnnualFee === undefined
                  || memberForm.customAnnualFee === null
                  ? null : Number(memberForm.customAnnualFee),
          } as any);
          setSelectedMember({ ...(selectedMember as any), ...memberForm });
          showAlert({ type: 'success', message: t('steward.saved') });
      } catch (e: any) {
          showAlert({ type: 'error', message: t('admin.save_failed', { reason: e?.message || '?' }) });
      } finally {
          setMemberSaving(false);
      }
  };

  // Inaktiv setzen und wieder aktivieren.
  //
  // Der Knopf stand bisher nur im Adminbereich, in den der Vorstand nicht
  // kommt. Erlaubt war es ihm laengst: users_update laesst is_member_manager()
  // schreiben, und das schliesst BOARD ein.
  //
  // Geloescht wird nichts. An einem Mitglied haengen Rechnungen und
  // Buchungen; inaktiv heisst nur: keine neue Rechnung, keine Mahnung, und
  // nicht mehr in der Statistik, wer bezahlt hat und wer nicht.
  const mitgliedsstatusWechseln = async () => {
      if (!selectedMember?.id) return;
      const deaktivieren = selectedMember.membershipStatus !== 'INACTIVE';
      const name = selectedMember.displayName || '';
      if (deaktivieren) {
          const offen = payments.filter(p => p.userId === selectedMember.id
              && p.status !== 'PAID' && p.status !== 'CANCELLED');
          const rest = offen.reduce((n, p) => n + Math.max(0, p.amount - Number((p as any).bezahlt || 0)), 0);
          const ok = await showConfirm({
              title: t('inaktiv.frage_titel', { name }),
              message: t('inaktiv.frage_text', { name })
                + (offen.length ? '\n\n' + t('inaktiv.offen_hinweis', {
                    anzahl: offen.length,
                    betrag: `${offen[0]?.currency || 'CHF'} ${rest.toFixed(2)}` }) : ''),
              confirmText: t('inaktiv.setzen'),
              type: 'danger',
          });
          if (!ok) return;
      }
      const naechster: UserProfile['membershipStatus'] = deaktivieren ? 'INACTIVE' : 'ACTIVE';
      setMemberSaving(true);
      try {
          await updateDoc(doc(db, 'users', selectedMember.id), { membershipStatus: naechster } as any);
          setSelectedMember({ ...selectedMember, membershipStatus: naechster });
          showToast({ message: deaktivieren ? t('inaktiv.gesetzt', { name }) : t('inaktiv.reaktiviert', { name }) });
      } catch (e: any) {
          showAlert({ type: 'error', message: t('admin.save_failed', { reason: e?.message || '?' }) });
      } finally {
          setMemberSaving(false);
      }
  };

  // Welche Rechnung gerade gebucht wird, und mit welchem Betrag.
  //
  // Vorher war das ein einziger Klick, der immer den Rechnungsbetrag
  // buchte. Das ist der haeufige Fall, aber nicht der einzige: es kommt
  // vor, dass jemand mehr oder weniger gibt, und dann stand im Journal
  // trotzdem der verrechnete Betrag -- die Kasse stimmte nicht.
  // Erfassen von Mitglied und Rechnung. Gemessen: der Server erlaubt dem
  // Vorstand beides, nur /admin wies ihn ab (isAdmin kennt nur ADMIN und
  // SUPER_ADMIN). Statt den ganzen Adminbereich zu oeffnen -- dort stehen
  // Domain, Module und die Rollenvergabe -- zwei Formulare an der Stelle,
  // an der er ohnehin arbeitet.
  const [wizard, setWizard] = React.useState(false);
  const [postausgang, setPostausgang] = useState(false);

  const [buchung, setBuchung] = React.useState<Payment | null>(null);
  // Das Fenster dazu ist ZahlungBuchenDialog -- dasselbe wie im Adminbereich.
  const handleMarkPaid = (zahlung: Payment) => setBuchung(zahlung);

  // Die Liste im Rechnungsfenster, nach Name, Rechnungsnummer oder Beschreibung.
  // Mehrere offene Rechnungen auf einmal: als Brief oder als bezahlt.
  // Gehandelt wird nur ueber das, was im Fenster sichtbar ist.
  const [auswahl, setAuswahl] = React.useState<Set<string>>(new Set());
  React.useEffect(() => { setAuswahl(new Set()); }, [showInvoiceListModal]);

  const rechnungenImFenster = useMemo(() => {
      const liste = showInvoiceListModal === 'PAID' ? stats.paidInvoices : stats.openInvoices;
      const suche = rechnungsSuche.toLowerCase().trim();
      if (!suche) return liste;
      return liste.filter((inv: Payment) => {
          const u = users.find(user => user.id === inv.userId);
          return (u?.displayName || '').toLowerCase().includes(suche)
              || (u?.email || '').toLowerCase().includes(suche)
              || (inv.invoiceNumber || '').toLowerCase().includes(suche)
              || (inv.description || '').toLowerCase().includes(suche);
      });
  }, [showInvoiceListModal, stats, rechnungsSuche, users]);

  const gewaehlt = useMemo(() => rechnungenImFenster.filter((p: Payment) => auswahl.has(p.id!)),
      [rechnungenImFenster, auswahl]);
  const alleGewaehlt = rechnungenImFenster.length > 0 && gewaehlt.length === rechnungenImFenster.length;
  const umschalten = (id: string) => setAuswahl(prev => {
      const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const restVon = (p: Payment) => Number(p.amount || 0) - Number((p as any).bezahlt || 0);
  const auswahlBrief = gewaehlt.filter((p: Payment) => briefMoeglich(p).ok);
  const auswahlBezahlt = gewaehlt.filter((p: Payment) => restVon(p) > 0);

  const auswahlAlsBezahlt = async () => {
      const liste = auswahlBezahlt;
      if (!liste.length) return;
      const summen = new Map<string, number>();
      liste.forEach(p => summen.set(p.currency || 'CHF', (summen.get(p.currency || 'CHF') || 0) + restVon(p)));
      const summeText = [...summen].map(([w, b]) => `${w} ${b.toFixed(2)}`).join(' + ');
      const ja = await showConfirm({ title: t('auswahl.bezahlt_frage_titel', { anzahl: liste.length }),
          message: t('auswahl.bezahlt_frage_text', { anzahl: liste.length, summe: summeText }),
          confirmText: t('auswahl.bezahlt_ja'), type: 'primary' });
      if (!ja) return;
      const heute = new Date().toISOString().slice(0, 10);
      const eingaenge: string[] = [];
      const fehler: string[] = [];
      for (const p of liste) {
          try { eingaenge.push(await zahlungEingangErfassen(p.id!, restVon(p), p.method, heute)); }
          catch (e: any) { fehler.push(`${users.find(u => u.id === p.userId)?.displayName || p.invoiceNumber}: ${e?.message || '?'}`); }
      }
      setAuswahl(new Set());
      if (fehler.length) showAlert({ type: 'error',
          title: t('auswahl.bezahlt_teil', { gut: eingaenge.length, alle: liste.length }),
          message: fehler.slice(0, 5).join(' · ') + (fehler.length > 5 ? ' …' : '') });
      if (eingaenge.length) showToast({
          message: t('auswahl.bezahlt_ok', { anzahl: eingaenge.length, summe: summeText }),
          undoLabel: t('erfolg.rueckgaengig'),
          undo: async () => {
              let zurueck = 0;
              for (const id of eingaenge) { try { await zahlungEingangEntfernen(id); zurueck++; } catch { /* unten gemeldet */ } }
              zurueck === eingaenge.length
                  ? showToast({ message: t('auswahl.bezahlt_zurueck', { anzahl: zurueck }) })
                  : showAlert({ type: 'error', message: t('auswahl.bezahlt_zurueck_teil', { zurueck, alle: eingaenge.length }) });
          } });
  };

  const nachbarschaftenGefiltert = useMemo(() => {
      const suche = nbSuche.toLowerCase().trim();
      if (!suche) return neighborhoodAnalytics.alle;
      return neighborhoodAnalytics.alle.filter((n: any) =>
          n.name.toLowerCase().includes(suche) || (n.city || '').toLowerCase().includes(suche));
  }, [neighborhoodAnalytics, nbSuche]);

  const searchResults = useMemo(() => {
      if (!searchTerm) return { users: [], neighborhoods: [] };
      const term = searchTerm.toLowerCase();
      return {
          users: users.filter(u => u.displayName?.toLowerCase().includes(term) || u.email?.toLowerCase().includes(term)),
          neighborhoods: neighborhoods.filter(n => n.name.toLowerCase().includes(term))
      };
  }, [searchTerm, users, neighborhoods]);

  // PROFILE ACTIONS
  const handleOpenProfile = () => {
      setProfileData({ ...user });
      setShowProfileModal(true);
  };

  const handleUpdateProfile = async () => {
      if (!user.id) return;
      try {
          const displayName = `${profileData.firstName || ''} ${profileData.lastName || ''}`.trim() || profileData.displayName;
          const address = `${profileData.street || ''}, ${profileData.zip || ''} ${profileData.city || ''}, ${profileData.country || ''}`;

          await updateDoc(doc(db, 'users', user.id), {
              ...profileData,
              displayName,
              address
          });
          
          showAlert({ type: 'success', message: t('common.success') });
          setShowProfileModal(false);
      } catch (err) {
          console.error(err);
          showAlert({ type: 'error', message: t('common.error') });
      }
  };

  return (
    <div className="pt-32 pb-20 px-6 max-w-7xl mx-auto bg-[#faf9f6] min-h-screen">
        
        {/* HEADER */}
        <div className="flex flex-col md:flex-row justify-between items-end mb-12 gap-6">
            <div>
                <div className="inline-flex items-center gap-2 bg-stone-900 text-white px-3 py-1 rounded-full text-xs font-bold mb-4 shadow-lg">
                    <Briefcase size={12} /> {t('board.title')}
                </div>
                <h1 className="text-4xl font-display font-bold italic text-stone-900 mb-2">
                    {t('dash.welcome')}, {user.displayName}
                </h1>
                <p className="text-stone-500">{t('board.subtitle')}</p>
            </div>
            
            <div className="flex items-center gap-3">
                {/* Year Selector */}
                <div className="bg-white px-4 py-3 rounded-2xl shadow-sm border border-stone-100 flex items-center gap-3">
                    <CalendarDays size={18} className="text-primary"/>
                    <select 
                        value={selectedYear} 
                        onChange={(e) => setSelectedYear(parseInt(e.target.value))}
                        className="bg-transparent font-bold text-stone-800 outline-none cursor-pointer"
                    >
                        {vereinsjahre.jahre.map(y => (
                            <option key={y} value={y}>{y}</option>
                        ))}
                    </select>
                </div>

                {/* Erfassen. Steht neben dem Profilknopf, weil der Vorstand
                    hier arbeitet -- der Adminbereich ist fuer ihn gesperrt,
                    und das ist richtig: dort stehen Domain, Module und die
                    Rollenvergabe. */}
                <button
                    onClick={() => setWizard(true)}
                    className="px-4 py-3 bg-stone-900 text-white rounded-2xl shadow-sm hover:bg-stone-800 transition-colors flex items-center gap-2 font-bold text-xs"
                >
                    <Plus size={16}/> <span className="hidden sm:inline">Erfassen</span>
                </button>

                {/* Schreiben. Steht neben dem Erfassen, weil es dieselbe
                    Arbeit ist: der Vorstand kuemmert sich um Mitglieder.
                    Bisher nahm dafuer jeder sein privates Postfach -- und
                    damit stand seine private Adresse in der Nachricht und
                    die Antwort ging dorthin. */}
                <button
                    onClick={() => setPostausgang(true)}
                    className="px-4 py-3 bg-white border border-stone-100 text-stone-700 rounded-2xl shadow-sm hover:border-[color:color-mix(in_srgb,var(--primary)_50%,transparent)] hover:text-primary transition-colors flex items-center gap-2 font-bold text-xs"
                >
                    <Mail size={16}/> <span className="hidden sm:inline">{t('vpost.knopf')}</span>
                </button>

                <button 
                    onClick={handleOpenProfile}
                    className="p-3 bg-white rounded-2xl shadow-sm border border-stone-100 hover:border-[color:color-mix(in_srgb,var(--primary)_50%,transparent)] transition-colors group"
                    title={t('profile.edit')}
                >
                    <UserCog size={20} className="text-stone-400 group-hover:text-primary"/>
                </button>
            </div>
        </div>


        {/* Anfragen & Feedback zuerst: das ist, was nach der Anmeldung zu
            tun ist. Kennzahlen und Auswertungen folgen darunter. */}
        <VorstandCockpit />
        <div className="mb-10">
            <AnfragenBearbeiten breit />
        </div>
        <div className="mb-10">
            <AenderungenVerwaltung kompakt />
        </div>

        {/* --- STATS & ANALYTICS SECTION --- */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
            
            {/* 1. Paid Invoices (Clickable) */}
            <motion.div 
                whileHover={{ y: -5 }}
                onClick={() => setShowInvoiceListModal('PAID')}
                className="bg-emerald-50 p-6 rounded-3xl border border-emerald-100 cursor-pointer shadow-sm hover:shadow-md transition group"
            >
                <div className="flex justify-between items-start mb-2">
                    <p className="text-emerald-600 font-bold text-xs uppercase tracking-widest">Bezahlt ({selectedYear})</p>
                    <div className="bg-white p-2 rounded-full shadow-sm opacity-50 group-hover:opacity-100 transition-opacity">
                        <CheckCircle2 size={16} className="text-emerald-500"/>
                    </div>
                </div>
                <div className="flex items-end gap-2">
                    <h3 className="text-3xl font-display font-bold text-emerald-900">{stats.paidCount}</h3>
                    <span className="text-sm font-bold text-emerald-600/60 mb-1">{t('board.invoices')}</span>
                </div>
                <p className="text-emerald-700/60 text-sm mt-1 font-mono">{stats.totalRevenue.toLocaleString()} CHF</p>
            </motion.div>
            
            {/* 2. Open Invoices (Clickable) */}
            <motion.div 
                whileHover={{ y: -5 }}
                onClick={() => setShowInvoiceListModal('OPEN')}
                className="bg-amber-50 p-6 rounded-3xl border border-amber-100 cursor-pointer shadow-sm hover:shadow-md transition group"
            >
                <div className="flex justify-between items-start mb-2">
                    <p className="text-amber-600 font-bold text-xs uppercase tracking-widest">Offen ({selectedYear})</p>
                    <div className="bg-white p-2 rounded-full shadow-sm opacity-50 group-hover:opacity-100 transition-opacity">
                        <AlertCircle size={16} className="text-amber-500"/>
                    </div>
                </div>
                <div className="flex items-end gap-2">
                    <h3 className="text-3xl font-display font-bold text-amber-900">{stats.openCount}</h3>
                    <span className="text-sm font-bold text-amber-600/60 mb-1">{t('board.invoices')}</span>
                </div>
                <p className="text-amber-700/60 text-sm mt-1 font-mono">{stats.openRevenue.toLocaleString()} CHF</p>
            </motion.div>

            {/* 3. Nachbarschaften (anklickbar) */}
            <motion.div
                whileHover={{ y: -5 }}
                onClick={() => setZeigeNachbarschaften(true)}
                className="bg-stone-900 text-white p-6 rounded-3xl cursor-pointer shadow-sm hover:shadow-md transition group"
            >
                <div className="flex justify-between items-start mb-2">
                    <p className="text-stone-400 font-bold text-xs uppercase tracking-widest">{t('admin.tab.neighborhoods')}</p>
                    <div className="bg-white/10 p-2 rounded-full opacity-50 group-hover:opacity-100 transition-opacity">
                        <MapPin size={16} className="text-white"/>
                    </div>
                </div>
                <div className="flex items-end gap-2">
                    <h3 className="text-3xl font-display font-bold">{neighborhoodAnalytics.alle.length}</h3>
                    <span className="text-sm font-bold text-stone-400 mb-1">{t('board.with_rate')}</span>
                </div>
                <p className="text-stone-400 text-sm mt-1">
                    {t('board.avg_rate')}: {
                        Math.round(
                            neighborhoodAnalytics.alle.reduce((a: number, n: any) => a + n.mitglieder, 0) > 0
                            ? neighborhoodAnalytics.alle.reduce((a: number, n: any) => a + n.zahlende, 0) * 100
                              / neighborhoodAnalytics.alle.reduce((a: number, n: any) => a + n.mitglieder, 0)
                            : 0
                        )
                    }%
                </p>
            </motion.div>

            {/* 4. Search Bar */}
            <div className="bg-white p-6 rounded-3xl border border-stone-100 shadow-sm flex flex-col">
                <div className="flex items-center gap-2 mb-4">
                    <Search size={18} className="text-stone-400"/>
                    <input 
                        type="text" 
                        placeholder={t('board.search_member')} 
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full bg-transparent outline-none font-bold text-stone-800 placeholder-stone-300"
                    />
                </div>
                {searchTerm ? (
                    <div className="space-y-2 max-h-32 overflow-y-auto custom-scrollbar flex-1">
                        {searchResults.users.map(u => (
                            <div 
                                key={u.id} 
                                onClick={() => { setSelectedMember(u); setMemberForm({ ...u }); }}
                                className="flex justify-between items-center text-sm p-2 hover:bg-stone-50 rounded-lg cursor-pointer"
                            >
                                <div className="flex items-center gap-2">
                                    <div className="w-6 h-6 rounded-full bg-stone-100 flex items-center justify-center text-[10px] font-bold text-stone-500">
                                        {u.displayName?.charAt(0)}
                                    </div>
                                    <span className="font-bold">{u.displayName}</span>
                                </div>
                                <span className={`text-[10px] px-2 py-0.5 rounded ${u.membershipStatus === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-stone-100 text-stone-500'}`}>{u.membershipStatus}</span>
                            </div>
                        ))}
                        {searchResults.neighborhoods.map(n => (
                            <div key={n.id} className="flex justify-between items-center text-sm p-2 hover:bg-stone-50 rounded-lg cursor-default">
                                <span className="font-bold flex items-center gap-1"><MapPin size={12}/> {n.name}</span>
                                <span className="text-xs text-stone-400">{neighborhoodCity(n)}</span>
                            </div>
                        ))}
                        {searchResults.users.length === 0 && searchResults.neighborhoods.length === 0 && (
                            <p className="text-stone-400 text-xs italic">{t('board.no_results')}</p>
                        )}
                    </div>
                ) : (
                    <div className="flex-1 flex items-center justify-center text-stone-300 text-sm italic">
                        <p>{t('board.search_hint')}</p>
                    </div>
                )}
            </div>
        </div>

        {/* --- CHARTS ROW --- */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-12">
            
            {/* Global Payment % */}
            <div className="bg-white p-6 rounded-[2.5rem] border border-stone-100 shadow-sm flex flex-col justify-center items-center text-center">
                <h4 className="text-stone-500 text-xs font-bold uppercase tracking-widest mb-4">Zahlungsquote {selectedYear}</h4>
                <div className="relative w-40 h-40 flex items-center justify-center">
                    <svg className="w-full h-full transform -rotate-90">
                        <circle cx="80" cy="80" r="70" stroke="#f5f5f4" strokeWidth="12" fill="transparent" />
                        <circle cx="80" cy="80" r="70" stroke={stats.paidPercentage > 80 ? '#10b981' : stats.paidPercentage > 50 ? '#f59e0b' : '#f43f5e'} strokeWidth="12" fill="transparent" strokeDasharray={440} strokeDashoffset={440 - (440 * stats.paidPercentage) / 100} className="transition duration-1000" />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-4xl font-display font-bold text-stone-900">{stats.paidPercentage}%</span>
                        <span className="text-[10px] text-stone-400 font-bold uppercase">{t('board.paid')}</span>
                    </div>
                </div>
            </div>

            {/* Top 5 Neighborhoods */}
            <div className="bg-white p-6 rounded-[2.5rem] border border-stone-100 shadow-sm overflow-hidden">
                <div className="flex items-center gap-2 mb-6">
                    <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg"><TrendingUp size={16}/></div>
                    <h4 className="font-bold text-stone-900 text-sm">{t('board.top_neighborhoods')}</h4>
                </div>
                <div className="h-48 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={neighborhoodAnalytics.top5} layout="vertical" margin={{ left: 0, right: 30 }}>
                            <CartesianGrid horizontal={false} stroke="#f5f5f4" />
                            <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 9 }} />
                            <YAxis dataKey="name" type="category" width={80} tick={{fontSize: 10}} interval={0} />
                            <Tooltip cursor={{fill: '#f5f5f4'}} content={<NachbarschaftsHinweis />} />
                            <Bar dataKey="quote" fill="#10b981" radius={[0, 4, 4, 0]} barSize={16}
                                 label={{ position: 'right', fontSize: 9, fill: '#78716c',
                                          formatter: (v: any) => `${v}%` }} />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
                {/* Ohne diesen Hinweis wirkt eine fehlende Nachbarschaft wie ein Fehler. */}
                {neighborhoodAnalytics.zuKlein > 0 && (
                    <p className="text-[10px] text-stone-400 mt-3 leading-relaxed">
                        {t('board.min_size_hint', {
                            count: neighborhoodAnalytics.zuKlein,
                            min: neighborhoodAnalytics.mindest,
                        })}
                    </p>
                )}
            </div>

            {/* Bottom 5 Neighborhoods */}
            <div className="bg-white p-6 rounded-[2.5rem] border border-stone-100 shadow-sm overflow-hidden">
                <div className="flex items-center gap-2 mb-6">
                    <div className="p-2 bg-rose-50 text-rose-600 rounded-lg"><TrendingDown size={16}/></div>
                    <h4 className="font-bold text-stone-900 text-sm">{t('board.lowest_contributions')}</h4>
                </div>
                <div className="h-48 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={neighborhoodAnalytics.bottom5} layout="vertical" margin={{ left: 0, right: 30 }}>
                            <CartesianGrid horizontal={false} stroke="#f5f5f4" />
                            <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 9 }} />
                            <YAxis dataKey="name" type="category" width={80} tick={{fontSize: 10}} interval={0} />
                            <Tooltip cursor={{fill: '#f5f5f4'}} content={<NachbarschaftsHinweis />} />
                            <Bar dataKey="quote" fill="#fb7185" radius={[0, 4, 4, 0]} barSize={16}
                                 label={{ position: 'right', fontSize: 9, fill: '#78716c',
                                          formatter: (v: any) => `${v}%` }} />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
                {/* Ohne diesen Hinweis wirkt eine fehlende Nachbarschaft wie ein Fehler. */}
                {neighborhoodAnalytics.zuKlein > 0 && (
                    <p className="text-[10px] text-stone-400 mt-3 leading-relaxed">
                        {t('board.min_size_hint', {
                            count: neighborhoodAnalytics.zuKlein,
                            min: neighborhoodAnalytics.mindest,
                        })}
                    </p>
                )}
            </div>

        </div>

        {/* Jahresvergleich -- dieselbe Ansicht wie im Admin unter Statistik.
            Der Vorstand liest die Rechnungen ohnehin schon (siehe oben). */}
        <div className="mb-8">
            <button type="button" onClick={() => setVergleichOffen(o => !o)} aria-expanded={vergleichOffen}
                className="w-full bg-white px-8 py-6 rounded-[2.5rem] border border-stone-100 shadow-sm flex items-center justify-between text-left hover:border-stone-200 transition-colors">
                <span>
                    <span className="block text-xl font-bold text-stone-900">{t('jv.titel')}</span>
                    <span className="block text-sm text-stone-500">{t('jv.kurz')}</span>
                </span>
                <Aufklappen size={20} className={`text-stone-400 transition-transform ${vergleichOffen ? 'rotate-180' : ''}`} />
            </button>
            {vergleichOffen && (
                <div className="mt-6">
                    <AdminJahresvergleich users={users} payments={payments} neighborhoods={neighborhoods} />
                </div>
            )}
        </div>

        {/* Generalversammlung */}
        <div className="mb-8 bg-white p-8 rounded-[2.5rem] border border-stone-100 shadow-sm">
            <AdminVersammlung />
        </div>

        {/* Protokolle */}
        <div className="grid grid-cols-1 gap-8">

            {/* Protocols */}
            <div className="bg-white p-8 rounded-[2.5rem] border border-stone-100 shadow-sm h-[600px] flex flex-col">
                <div className="flex items-center justify-between mb-6">
                    <h3 className="text-xl font-bold flex items-center gap-2"><FileText size={20} className="text-primary"/> {t('board.minutes')}</h3>
                    <button onClick={() => { setEditMeeting(null); setEditorOffen(true); }}
                        className="px-4 py-2 bg-stone-900 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 hover:bg-stone-700 transition-colors">
                        <Plus size={13}/> {t('minutes.new')}
                    </button>
                </div>
                
                <div className="overflow-y-auto custom-scrollbar flex-1 space-y-3">
                    {meetings.map(m => (
                        <div key={m.id} className="p-4 rounded-2xl border border-stone-100 hover:border-[color:color-mix(in_srgb,var(--primary)_30%,transparent)] hover:shadow-md transition group">
                            <div className="flex justify-between items-start mb-2 gap-2">
                                <h4 onClick={() => setSelectedMeeting(m)} className="font-bold text-stone-800 group-hover:text-primary transition-colors cursor-pointer flex-1">{m.title}</h4>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    {((m as any).version ?? 1) > 1 && (
                                        <span className="text-[9px] font-bold bg-amber-100 text-amber-700 px-1.5 py-1 rounded" title={t('minutes.revised')}>
                                            v{(m as any).version}
                                        </span>
                                    )}
                                    <span className="text-[10px] font-bold bg-stone-100 px-2 py-1 rounded text-stone-500">{new Date(m.date).toLocaleDateString()}</span>
                                    <button onClick={(e) => { e.stopPropagation(); setEditMeeting(m); setEditorOffen(true); }}
                                        title={t('minutes.edit')}
                                        className="p-1.5 text-stone-400 hover:text-primary bg-white border border-stone-200 rounded-lg">
                                        <FileEdit size={13}/>
                                    </button>
                                </div>
                            </div>
                            <div className="text-xs text-stone-500 line-clamp-2">
                                {m.agendaItems?.map((item, i) => `${i+1}. ${item.title}`).join(', ')}
                            </div>
                        </div>
                    ))}
                    {meetings.length === 0 && <p className="text-stone-400 italic text-center py-10">{t('board.no_minutes')}</p>}
                </div>
            </div>

        </div>

        {/* Nachbarschaften verwalten. Der Vorstand gehoert laut Datenbank zur
            Verwaltung (is_member_manager) -- die Masken dafuer lagen aber nur
            unter /admin, wohin er nicht kommt. Dieselben Masken hier. */}
        <div className="bg-white p-8 rounded-[2.5rem] border border-stone-100 shadow-sm">
            <div className="flex items-center justify-between gap-4 flex-wrap mb-6">
                <h3 className="text-xl font-bold flex items-center gap-2"><MapPin size={20} className="text-primary"/> {t('board.nb_verwalten')}</h3>
                <button onClick={() => setNbBearbeiten({ name: '', status: 'ACTIVE' } as any)}
                    className="px-4 py-2 bg-stone-900 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 hover:bg-stone-700">
                    <Plus size={13}/> {t('admin.nb.new')}
                </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {neighborhoods.map(n => (
                    <div key={n.id} className="p-5 rounded-2xl border border-stone-100">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <p className="font-bold text-stone-900 truncate">{n.name}</p>
                                <p className="text-[11px] text-stone-400 mt-0.5">
                                    {users.filter(u => u.neighborhoodId === n.id).length} {t('nb.mitglieder')}
                                </p>
                            </div>
                            <button onClick={() => setNbBearbeiten(n)} title={t('common.edit')}
                                className="p-2 text-stone-400 hover:text-stone-900 bg-white border border-stone-200 rounded-lg shrink-0">
                                <FileEdit size={14}/>
                            </button>
                        </div>
                        <NbWebsiteLeiste nb={{ id: n.id, name: n.name }} darfBilder />
                    </div>
                ))}
                {neighborhoods.length === 0 && <p className="text-stone-400 italic">{t('board.no_entries')}</p>}
            </div>
        </div>
        {nbBearbeiten && (
            <AdminNeighborhoodEditor
                neighborhood={nbBearbeiten}
                users={users}
                memberCount={users.filter(u => u.neighborhoodId === nbBearbeiten.id).length}
                onClose={() => setNbBearbeiten(null)}
            />
        )}

        {/* Neuigkeiten. Der Vorstand durfte sie laut Datenbank schon immer
            schreiben, hatte aber keine Maske: die liegt unter /admin, und
            von dort leitet die App den Vorstand hierher. */}
        {modulAktiv('NEUIGKEITEN') && <NachrichtenVerwaltung karte />}

        {/* MODALS */}

        {/* 1. MEMBER DETAIL MODAL */}
        <AnimatePresence>
            {selectedMember && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-6 bg-stone-900/60 backdrop-blur-sm">
                    <motion.div initial={{scale:0.95, opacity:0}} animate={{scale:1, opacity:1}} exit={{scale:0.95, opacity:0}} className="bg-white w-full max-w-lg rounded-[2.5rem] p-8 shadow-2xl relative">
                        <button onClick={() => { setSelectedMember(null); setMemberForm(null); }} className="absolute top-6 right-6 p-2 bg-stone-50 rounded-full hover:bg-stone-100 text-stone-500"><X size={20}/></button>
                        
                        <div className="flex flex-col items-center mb-6">
                            <div className="w-24 h-24 bg-stone-100 rounded-full flex items-center justify-center text-3xl font-bold text-stone-400 mb-4 overflow-hidden border-4 border-white shadow-md">
                                {selectedMember.photoFileName ? <img src={selectedMember.photoFileName} className="w-full h-full object-cover" onError={onImageError}/> : selectedMember.displayName?.charAt(0)}
                            </div>
                            <h3 className="text-2xl font-bold text-stone-900">{selectedMember.displayName}</h3>
                            <span className={`text-xs font-bold px-3 py-1 rounded-full mt-2 ${selectedMember.membershipStatus === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-stone-100 text-stone-500'}`}>
                                {selectedMember.membershipStatus}
                            </span>
                        </div>

                        {/* Fehlendes benennen, statt es nur wegzulassen: sonst faellt
                            eine Luecke erst auf, wenn eine Rechnung nicht ankommt. */}
                        {missingFieldKeys(selectedMember, { selfServiceOnly: true }).length > 0 && (
                            <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
                                <b>{t('steward.data_missing')}:</b>{' '}
                                {missingFieldKeys(selectedMember, { selfServiceOnly: true }).map(k => t(k)).join(', ')}
                            </div>
                        )}

                        <div className="space-y-3 bg-stone-50 p-6 rounded-2xl border border-stone-100 max-h-[42dvh] overflow-y-auto custom-scrollbar">
                            <div>
                                <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.email')}</label>
                                <input value={memberForm?.email ?? ''} onChange={e => setMemberForm({ ...(memberForm || {}), email: e.target.value })}
                                    className="w-full p-3 bg-white border border-stone-200 rounded-xl outline-none text-sm focus:border-[color:color-mix(in_srgb,var(--primary)_40%,transparent)]"/>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.phone')}</label>
                                    <input value={memberForm?.phone ?? ''} onChange={e => setMemberForm({ ...(memberForm || {}), phone: e.target.value })}
                                        className="w-full p-3 bg-white border border-stone-200 rounded-xl outline-none text-sm focus:border-[color:color-mix(in_srgb,var(--primary)_40%,transparent)]"/>
                                </div>
                                <div>
                                    <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.birthdate')}</label>
                                    <input type="date" value={memberForm?.birthdate ?? ''} onChange={e => setMemberForm({ ...(memberForm || {}), birthdate: e.target.value })}
                                        className="w-full p-3 bg-white border border-stone-200 rounded-xl outline-none text-sm focus:border-[color:color-mix(in_srgb,var(--primary)_40%,transparent)]"/>
                                </div>
                            </div>
                            <div>
                                <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('admin.members.street_no')}</label>
                                <input value={memberForm?.street ?? ''} onChange={e => setMemberForm({ ...(memberForm || {}), street: e.target.value })}
                                    className="w-full p-3 bg-white border border-stone-200 rounded-xl outline-none text-sm focus:border-[color:color-mix(in_srgb,var(--primary)_40%,transparent)]"/>
                            </div>
                            <div className="grid grid-cols-3 gap-3">
                                <div>
                                    <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.zip')}</label>
                                    <input value={memberForm?.zip ?? ''} onChange={e => setMemberForm({ ...(memberForm || {}), zip: e.target.value })}
                                        className="w-full p-3 bg-white border border-stone-200 rounded-xl outline-none text-sm focus:border-[color:color-mix(in_srgb,var(--primary)_40%,transparent)]"/>
                                </div>
                                <div className="col-span-2">
                                    <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.city')}</label>
                                    <input value={memberForm?.city ?? ''} onChange={e => setMemberForm({ ...(memberForm || {}), city: e.target.value })}
                                        className="w-full p-3 bg-white border border-stone-200 rounded-xl outline-none text-sm focus:border-[color:color-mix(in_srgb,var(--primary)_40%,transparent)]"/>
                                </div>
                            </div>
                            <div>
                                <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.country')}</label>
                                <CountrySelect value={memberForm?.country} onChange={v => setMemberForm({ ...(memberForm || {}), country: v })}
                                    className="w-full p-3 bg-white border border-stone-200 rounded-xl outline-none text-sm focus:border-[color:color-mix(in_srgb,var(--primary)_40%,transparent)]"/>
                            </div>

                            {/* Beitrag. Steht unten und abgesetzt, weil es die
                                einzige Angabe hier ist, die Geld bewegt. */}
                            <div className="p-4 bg-stone-900 rounded-xl space-y-3">
                                <p className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                                    {t('board.fee_title')}
                                </p>

                                <div>
                                    <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block mb-1">
                                        {t('board.fee_group')}
                                    </label>
                                    <select value={memberForm?.billingGroup ?? ''}
                                        onChange={e => setMemberForm({ ...(memberForm || {}), billingGroup: e.target.value })}
                                        className="w-full p-3 bg-white/5 border border-white/10 rounded-xl outline-none text-sm text-white">
                                        <option value="" className="text-stone-900">{t('board.fee_group_none')}</option>
                                        {Object.entries((saetze?.fees ?? {}) as Record<string, any>)
                                          .map(([k, v]) => (
                                            <option key={k} value={k} className="text-stone-900">
                                                {k} — {v?.amount} {v?.currency || ''}
                                            </option>
                                          ))}
                                    </select>
                                </div>

                                <div>
                                    <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block mb-1">
                                        {t('board.fee_own')}
                                    </label>
                                    <div className="relative">
                                        <input type="number" step="0.05" min="0"
                                            value={memberForm?.customAnnualFee ?? ''}
                                            onChange={e => setMemberForm({ ...(memberForm || {}), customAnnualFee: e.target.value })}
                                            placeholder={t('board.fee_own_ph')}
                                            className="w-full p-3 pr-14 bg-white/5 border border-white/10 rounded-xl outline-none text-sm font-mono font-bold text-white placeholder:text-stone-600"/>
                                        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-bold text-stone-500">
                                            {beitragFuer(memberForm, saetze).waehrung}
                                        </span>
                                    </div>
                                </div>

                                {/* Was gilt, und wovon es abweicht. Ohne diesen
                                    Satz ist eine Zahl im Feld nicht einzuordnen. */}
                                {(() => {
                                  const b = beitragFuer(memberForm, saetze);
                                  return (
                                    <p className="text-[11px] text-stone-400 leading-relaxed">
                                      {b.quelle === 'EIGEN'
                                        ? t('board.fee_own_hint', {
                                            betrag: `${b.waehrung} ${b.betrag.toFixed(2)}`,
                                            sonst: `${b.waehrung} ${b.ohne_eigenen.toFixed(2)}` })
                                        : t('board.fee_group_hint', {
                                            betrag: `${b.waehrung} ${b.betrag.toFixed(2)}` })}
                                      {b.quelle === 'RUECKFALL' && ' ' + t('board.fee_no_rates')}
                                    </p>
                                  );
                                })()}
                            </div>
                        </div>

                        <button onClick={handleSaveMember} disabled={memberSaving}
                            className="w-full mt-4 py-3 bg-primary text-white rounded-xl font-bold shadow-lg flex items-center justify-center gap-2 disabled:opacity-60">
                            {memberSaving ? <Loader2 size={16} className="animate-spin"/> : <Save size={16}/>} {t('common.save_changes')}
                        </button>
                        {/* Abgesetzt und leiser als Speichern: es ist kein Teil
                            der Bearbeitung, sondern eine Entscheidung ueber
                            die Mitgliedschaft. */}
                        {selectedMember.membershipStatus === 'INACTIVE' ? (
                            <button onClick={mitgliedsstatusWechseln} disabled={memberSaving}
                                className="w-full mt-2 py-2.5 rounded-xl text-sm font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 flex items-center justify-center gap-2 disabled:opacity-60">
                                <UserCheck2 size={15}/> {t('inaktiv.aktivieren')}
                            </button>
                        ) : (
                            <button onClick={mitgliedsstatusWechseln} disabled={memberSaving}
                                className="w-full mt-2 py-2.5 rounded-xl text-sm font-bold text-stone-500 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center gap-2 disabled:opacity-60">
                                <UserMinus size={15}/> {t('inaktiv.setzen')}
                            </button>
                        )}
                    </motion.div>
                </div>
            )}
        </AnimatePresence>

        {/* 2. INVOICE LIST MODAL (Drilldown) */}
        <AnimatePresence>
            {showInvoiceListModal && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-6 bg-stone-900/60 backdrop-blur-sm">
                    <motion.div initial={{scale:0.95, opacity:0}} animate={{scale:1, opacity:1}} exit={{scale:0.95, opacity:0}} className="bg-white w-full max-w-2xl rounded-[2.5rem] shadow-2xl relative overflow-hidden flex flex-col max-h-[80dvh]">
                        <div className={`p-6 flex justify-between items-center ${showInvoiceListModal === 'PAID' ? 'bg-emerald-50' : 'bg-amber-50'}`}>
                            <h3 className={`font-bold text-lg flex items-center gap-2 ${showInvoiceListModal === 'PAID' ? 'text-emerald-800' : 'text-amber-800'}`}>
                                {showInvoiceListModal === 'PAID' ? <CheckCircle2 size={20}/> : <AlertCircle size={20}/>}
                                {showInvoiceListModal === 'PAID' ? t('board.paid_invoices') : t('board.open_invoices')} ({selectedYear})
                            </h3>
                            <button onClick={() => { setShowInvoiceListModal(null); setRechnungsSuche(''); }} className="p-2 bg-white/50 rounded-full hover:bg-white transition-colors"><X size={20}/></button>
                        </div>

                        <div className="px-6 pt-5">
                            {showInvoiceListModal === 'OPEN' && briefrecht && rechnungenImFenster.some(p => briefMoeglich(p).ok) && (
                                <div className="flex justify-end mb-3">
                                    <button onClick={() => setBriefDialog(rechnungenImFenster.filter(p => briefMoeglich(p).ok))} disabled={!!briefLaeuft}
                                        className="px-4 py-2 bg-stone-900 text-white rounded-xl text-xs font-bold hover:bg-stone-800 disabled:opacity-40 flex items-center gap-2">
                                        {briefLaeuft === 'ALLE' ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                                        {t('board.alle_als_brief', { anzahl: rechnungenImFenster.length })}
                                    </button>
                                </div>
                            )}
                            <div className="relative">
                                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400"/>
                                <input autoFocus value={rechnungsSuche} onChange={e => setRechnungsSuche(e.target.value)}
                                    placeholder={t('board.search_invoice')}
                                    className="w-full pl-10 pr-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm outline-none focus:border-[color:color-mix(in_srgb,var(--primary)_30%,transparent)]"/>
                            </div>
                            {rechnungsSuche && (
                                <p className="text-[11px] text-stone-400 mt-2">
                                    {t('board.search_result', { found: rechnungenImFenster.length,
                                        total: (showInvoiceListModal === 'PAID' ? stats.paidInvoices : stats.openInvoices).length })}
                                </p>
                            )}
                        </div>

                        {showInvoiceListModal === 'OPEN' && gewaehlt.length > 0 && (
                            <div className="mx-6 mt-4 flex flex-wrap items-center gap-2 bg-stone-900 text-white rounded-2xl px-4 py-3">
                                <span className="text-sm font-bold mr-1">{t('auswahl.anzahl', { anzahl: gewaehlt.length })}</span>
                                {briefrecht && (
                                    <button onClick={() => { setBriefDialog(auswahlBrief); setAuswahl(new Set()); }} disabled={!auswahlBrief.length || !!briefLaeuft}
                                        title={t('auswahl.brief_hinweis')}
                                        className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-2 disabled:opacity-40">
                                        <Printer size={14}/> {t('auswahl.brief', { anzahl: auswahlBrief.length })}
                                    </button>
                                )}
                                <button onClick={auswahlAlsBezahlt} disabled={!auswahlBezahlt.length}
                                    className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs font-bold flex items-center gap-2 disabled:opacity-40">
                                    <CheckCircle2 size={14}/> {t('auswahl.bezahlt', { anzahl: auswahlBezahlt.length })}
                                </button>
                                <button onClick={() => setAuswahl(new Set())} className="ml-auto px-2 py-2 text-xs text-stone-300 hover:text-white flex items-center gap-1">
                                    <X size={14}/> {t('auswahl.aufheben')}
                                </button>
                            </div>
                        )}
                        <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
                            <table className="w-full text-left text-sm">
                                <thead className="text-xs font-bold text-stone-400 uppercase tracking-widest border-b border-stone-100">
                                    <tr>
                                        {showInvoiceListModal === 'OPEN' && (
                                            <th className="pb-3 w-8">
                                                <input type="checkbox" aria-label={t('auswahl.alle')} checked={alleGewaehlt}
                                                    ref={el => { if (el) el.indeterminate = gewaehlt.length > 0 && !alleGewaehlt; }}
                                                    onChange={() => setAuswahl(alleGewaehlt ? new Set() : new Set(rechnungenImFenster.map((p: Payment) => p.id!)))}
                                                    className="w-4 h-4 accent-stone-900 cursor-pointer" />
                                            </th>
                                        )}
                                        <th className="pb-3">{t('field.member')}</th>
                                        <th className="pb-3">{t('field.date')}</th>
                                        <th className="pb-3 text-right">{t('field.amount')}</th>
                                        {showInvoiceListModal === 'OPEN' && <th className="pb-3 text-right">{t('board.action')}</th>}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-50">
                                    {rechnungenImFenster.map(inv => {
                                        const u = users.find(user => user.id === inv.userId);
                                        return (
                                            <tr key={inv.id} className={auswahl.has(inv.id!) ? 'bg-stone-100' : 'hover:bg-stone-50'}>
                                                {showInvoiceListModal === 'OPEN' && (
                                                    <td className="py-3 w-8">
                                                        <input type="checkbox" aria-label={inv.invoiceNumber || u?.displayName || ''}
                                                            checked={auswahl.has(inv.id!)} onChange={() => umschalten(inv.id!)}
                                                            className="w-4 h-4 accent-stone-900 cursor-pointer" />
                                                    </td>
                                                )}
                                                <td className="py-3">
                                                    <p className="font-bold text-stone-800">{u?.displayName || 'Unknown'}</p>
                                                    <p className="text-[10px] text-stone-400 font-mono">{inv.invoiceNumber}</p>
                                                </td>
                                                <td className="py-3 text-stone-500 font-mono text-xs">{new Date(inv.timestamp?.toDate()).toLocaleDateString()}</td>
                                                <td className="py-3 text-right font-mono font-bold">
                                                    {inv.amount} {inv.currency}
                                                    {/* Angezahlt: vorher sah eine halb bezahlte
                                                        Rechnung wie eine unbezahlte aus. */}
                                                    {Number((inv as any).bezahlt ?? 0) > 0 &&
                                                     Number((inv as any).bezahlt) !== Number(inv.amount) && (
                                                        <span className={`block text-[10px] font-bold ${
                                                            Number((inv as any).bezahlt) > Number(inv.amount)
                                                                ? 'text-sky-700' : 'text-amber-700'}`}>
                                                            {Number((inv as any).bezahlt).toFixed(2)} erhalten
                                                        </span>
                                                    )}
                                                </td>
                                                {showInvoiceListModal === 'OPEN' && (
                                                    <td className="py-3 text-right whitespace-nowrap">
                                                        {briefe.has(inv.id!) && (
                                                            <span className="mr-2 inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded align-middle">
                                                                <Printer size={10} /> {briefe.get(inv.id!)!.zustand === 'WARTEND' ? t('post.stand_wartet')
                                                                  : t('post.stand_versandt', { datum: briefe.get(inv.id!)!.am ? new Date(briefe.get(inv.id!)!.am!).toLocaleDateString('de-CH') : '' })}
                                                            </span>
                                                        )}
                                                        {briefrecht && !briefe.has(inv.id!) && !briefMoeglich(inv).ok && (
                                                            <span title={briefMoeglich(inv).text} className="mr-2 inline-flex items-center gap-1 text-[10px] font-bold text-red-700 bg-red-50 px-2 py-1 rounded align-middle cursor-help">
                                                                <Printer size={10} /> {t('post.kein_brief')}
                                                            </span>
                                                        )}
                                                        {briefrecht && briefMoeglich(inv).ok && (
                                                            <button onClick={() => setBriefDialog([inv])} disabled={!!briefLaeuft}
                                                                title={t('post.als_brief')}
                                                                className="mr-2 p-1.5 bg-amber-50 text-amber-700 rounded-lg hover:bg-amber-100 disabled:opacity-40 inline-flex align-middle">
                                                                {briefLaeuft === inv.id ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                                                            </button>
                                                        )}
                                                        <button onClick={() => handleMarkPaid(inv)}
                                                            className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg font-bold text-[11px] hover:bg-emerald-700 transition-colors">
                                                            {t('board.mark_paid')}
                                                        </button>
                                                    </td>
                                                )}
                                            </tr>
                                        )
                                    })}
                                    {rechnungenImFenster.length === 0 && (
                                        <tr><td colSpan={showInvoiceListModal === 'OPEN' ? 5 : 3} className="text-center py-8 text-stone-400 italic">{t('board.no_entries')}</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>

        {briefDialog && (
            <PostGuthabenDialog anzahl={briefDialog.length}
                onAbbrechen={() => setBriefDialog(null)}
                onAufgeben={() => { const l = briefDialog; setBriefDialog(null); briefeAufgeben(l); }} />
        )}

        {/* Uebersicht aller Nachbarschaften */}
        <AnimatePresence>
            {zeigeNachbarschaften && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-6 bg-stone-900/60 backdrop-blur-sm">
                    <motion.div initial={{scale:0.95, opacity:0}} animate={{scale:1, opacity:1}} exit={{scale:0.95, opacity:0}}
                        className="bg-white w-full max-w-3xl rounded-[2.5rem] shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]">
                        <div className="p-6 flex justify-between items-center bg-stone-900 text-white">
                            <h3 className="font-bold text-lg flex items-center gap-2">
                                <MapPin size={20}/> {t('admin.tab.neighborhoods')} ({selectedYear})
                            </h3>
                            <button onClick={() => { setZeigeNachbarschaften(false); setNbSuche(''); }}
                                className="p-2 bg-white/10 rounded-full hover:bg-white/20 transition-colors"><X size={20}/></button>
                        </div>

                        <div className="px-6 pt-5">
                            <div className="relative">
                                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400"/>
                                <input autoFocus value={nbSuche} onChange={e => setNbSuche(e.target.value)}
                                    placeholder={t('board.search_neighborhood')}
                                    className="w-full pl-10 pr-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm outline-none focus:border-[color:color-mix(in_srgb,var(--primary)_30%,transparent)]"/>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
                            <table className="w-full text-left text-sm">
                                <thead className="text-[10px] font-bold text-stone-400 uppercase tracking-widest border-b border-stone-100">
                                    <tr>
                                        <th className="pb-3">{t('admin.tab.neighborhoods')}</th>
                                        <th className="pb-3 text-right">{t('steward.members')}</th>
                                        <th className="pb-3 text-right">{t('board.paid')}</th>
                                        <th className="pb-3 text-right">{t('status.pending')}</th>
                                        <th className="pb-3 text-right">{t('board.rate')}</th>
                                        <th className="pb-3 text-right">CHF</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-50">
                                    {nachbarschaftenGefiltert.map((n: any) => (
                                        <tr key={n.name} className="hover:bg-stone-50">
                                            <td className="py-3">
                                                <p className="font-bold text-stone-800">{n.name}</p>
                                                {n.city && <p className="text-[10px] text-stone-400">{n.city}</p>}
                                            </td>
                                            <td className="py-3 text-right text-stone-600 tabular-nums">{n.mitglieder}</td>
                                            <td className="py-3 text-right text-emerald-700 font-bold tabular-nums">{n.zahlende}</td>
                                            <td className="py-3 text-right text-amber-700 font-bold tabular-nums">
                                                {n.mitglieder - n.zahlende}
                                            </td>
                                            <td className="py-3 text-right">
                                                <div className="flex items-center justify-end gap-2">
                                                    <span className="text-xs font-bold tabular-nums w-9 text-right">{n.quote}%</span>
                                                    {/* Der Balken macht den Vergleich auf einen Blick moeglich;
                                                        die Zahl daneben bleibt ablesbar. */}
                                                    <div className="w-14 h-1.5 bg-stone-100 rounded-full overflow-hidden shrink-0">
                                                        <div className={`h-full rounded-full ${
                                                            n.quote >= 50 ? 'bg-emerald-500' : n.quote >= 25 ? 'bg-amber-500' : 'bg-rose-400'}`}
                                                            style={{ width: `${Math.min(100, n.quote)}%` }}/>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="py-3 text-right font-mono text-xs tabular-nums">
                                                {n.chf.toLocaleString('de-CH')}
                                            </td>
                                        </tr>
                                    ))}
                                    {nachbarschaftenGefiltert.length === 0 && (
                                        <tr><td colSpan={6} className="text-center py-8 text-stone-400 italic">{t('board.no_entries')}</td></tr>
                                    )}
                                </tbody>
                                <tfoot className="border-t-2 border-stone-200">
                                    <tr className="font-bold text-stone-900">
                                        <td className="pt-3">{t('status.all')}</td>
                                        <td className="pt-3 text-right tabular-nums">
                                            {nachbarschaftenGefiltert.reduce((a: number, n: any) => a + n.mitglieder, 0)}
                                        </td>
                                        <td className="pt-3 text-right tabular-nums text-emerald-700">
                                            {nachbarschaftenGefiltert.reduce((a: number, n: any) => a + n.zahlende, 0)}
                                        </td>
                                        <td className="pt-3 text-right tabular-nums text-amber-700">
                                            {nachbarschaftenGefiltert.reduce((a: number, n: any) => a + (n.mitglieder - n.zahlende), 0)}
                                        </td>
                                        <td className="pt-3 text-right tabular-nums">
                                            {(() => {
                                                const m = nachbarschaftenGefiltert.reduce((a: number, n: any) => a + n.mitglieder, 0);
                                                const z = nachbarschaftenGefiltert.reduce((a: number, n: any) => a + n.zahlende, 0);
                                                return m > 0 ? `${Math.round(z * 100 / m)}%` : '-';
                                            })()}
                                        </td>
                                        <td className="pt-3 text-right font-mono text-xs tabular-nums">
                                            {nachbarschaftenGefiltert.reduce((a: number, n: any) => a + n.chf, 0).toLocaleString('de-CH')}
                                        </td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>

        <BoardMinutesEditor
            meeting={editMeeting}
            open={editorOffen}
            boardUsers={users.filter(u => ['BOARD','ADMIN','SUPER_ADMIN'].includes(u.role || ''))}
            onClose={() => { setEditorOffen(false); setEditMeeting(null); }}
        />

        {/* 3. PROTOCOL MODAL (READ ONLY) */}
        <AnimatePresence>
            {selectedMeeting && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-6 bg-stone-900/60 backdrop-blur-sm">
                    <motion.div initial={{scale:0.95, opacity:0}} animate={{scale:1, opacity:1}} exit={{scale:0.95, opacity:0}} className="bg-white w-full max-w-2xl rounded-[2.5rem] shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]">
                        <div className="p-6 border-b border-stone-100 flex justify-between items-center bg-stone-50">
                            <div>
                                <h3 className="font-bold text-lg text-stone-900">{selectedMeeting.title}</h3>
                                <p className="text-xs text-stone-500">
                                    {new Date(selectedMeeting.date).toLocaleDateString()}
                                    {(selectedMeeting as any).location ? ` · ${(selectedMeeting as any).location}` : ''}
                                    {(selectedMeeting as any).protokollfuehrer?.name ? ` · ${t('minutes.minute_taker')}: ${(selectedMeeting as any).protokollfuehrer.name}` : ''}
                                </p>
                            </div>
                            <button onClick={() => setSelectedMeeting(null)} className="p-2 hover:bg-stone-200 rounded-full text-stone-500 transition-colors"><X size={20}/></button>
                        </div>
                        {/* Weitergeben: PDF, WhatsApp, E-Mail */}
                        <div className="px-6 py-3 border-b border-stone-100">
                            <ProtokollTeilen meeting={selectedMeeting}
                                boardUsers={users.filter(u => ['BOARD','ADMIN','SUPER_ADMIN'].includes(u.role || ''))} />
                        </div>
                        <div className="p-8 overflow-y-auto custom-scrollbar flex-1 space-y-8">
                            <div>
                                <h4 className="text-xs font-bold text-stone-400 uppercase tracking-widest mb-3 border-b border-stone-100 pb-2">{t('board.attendees')}</h4>
                                <div className="flex flex-wrap gap-2">
                                    {selectedMeeting.attendees?.map((att, i) => (
                                        <div key={i} className={`text-xs px-3 py-1.5 rounded-lg border ${(att as any).guest ? 'bg-violet-50 border-violet-100 text-violet-800' : att.present ? 'bg-white border-stone-200 text-stone-800' : 'bg-stone-50 border-stone-100 text-stone-400 line-through'}`}>
                                            {att.name}{(att as any).guest ? ` · ${t('minutes.guest')}` : ''}
                                        </div>
                                    ))}
                                </div>
                            </div>
                            <div>
                                <h4 className="text-xs font-bold text-stone-400 uppercase tracking-widest mb-4 border-b border-stone-100 pb-2">{t('board.agenda')}</h4>
                                <div className="space-y-6">
                                    {selectedMeeting.agendaItems?.map((item, i) => (
                                        <div key={i}>
                                            <h5 className="font-bold text-stone-900 text-sm flex items-center gap-2 mb-2">
                                                <span className="bg-stone-100 w-5 h-5 flex items-center justify-center rounded-full text-[10px]">{i+1}</span> 
                                                {item.title}
                                            </h5>
                                            {/* Als Text, nicht als HTML: der Editor speichert Klartext,
                                                und eingeschleustes HTML gehoert nicht in die Ansicht. */}
                                            <p className="pl-7 text-sm text-stone-600 leading-relaxed whitespace-pre-wrap">{String(item.content || '').replace(/<[^>]*>/g, '')}</p>
                                        </div>
                                    ))}
                                </div>
                            </div>
                            {((selectedMeeting as any).decisions || []).length > 0 && (
                                <div>
                                    <h4 className="text-xs font-bold text-stone-400 uppercase tracking-widest mb-4 border-b border-stone-100 pb-2">{t('minutes.decisions')}</h4>
                                    <div className="space-y-4">
                                        {((selectedMeeting as any).decisions || []).map((d: any, i: number) => (
                                            <div key={i}>
                                                <h5 className="font-bold text-stone-900 text-sm">{i + 1}. {d.title}</h5>
                                                {d.content && <p className="text-sm text-stone-600 whitespace-pre-wrap mt-1">{d.content}</p>}
                                                {(d.responsible || d.dueDate) && (
                                                    <p className="text-[11px] text-stone-400 mt-1">{[d.responsible && `${t('minutes.responsible')}: ${d.responsible}`, d.dueDate && new Date(d.dueDate).toLocaleDateString()].filter(Boolean).join(' · ')}</p>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>

        {/* 4. PROFILE EDIT MODAL (Reused) */}
        <AnimatePresence>
            {showProfileModal && (
                <div className="fixed inset-0 z-[300] flex items-center justify-center p-6 bg-stone-900/60 backdrop-blur-sm">
                    <motion.div 
                        initial={{ scale: 0.95, opacity: 0 }} 
                        animate={{ scale: 1, opacity: 1 }} 
                        exit={{ scale: 0.95, opacity: 0 }}
                        className="bg-white w-full max-w-xl rounded-[2.5rem] shadow-2xl relative overflow-hidden flex flex-col max-h-[90dvh]"
                    >
                        <div className="p-6 border-b border-stone-100 flex justify-between items-center bg-stone-50">
                            <h3 className="font-bold text-xl text-stone-900 flex items-center gap-2">
                                <UserCog className="text-primary"/> {t('profile.edit')}
                            </h3>
                            <button onClick={() => setShowProfileModal(false)} className="p-2 hover:bg-stone-200 rounded-full text-stone-500 transition-colors">
                                <X size={20}/>
                            </button>
                        </div>
                        
                        <div className="flex-1 overflow-y-auto p-8 space-y-6 custom-scrollbar">
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.firstName')}</label>
                                    <input value={profileData.firstName || ''} onChange={e => setProfileData({...profileData, firstName: e.target.value})} className="w-full p-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium outline-none" />
                                </div>
                                <div>
                                    <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.lastName')}</label>
                                    <input value={profileData.lastName || ''} onChange={e => setProfileData({...profileData, lastName: e.target.value})} className="w-full p-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium outline-none" />
                                </div>
                            </div>
                            <div>
                                <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.phone')}</label>
                                <input value={profileData.phone || ''} onChange={e => setProfileData({...profileData, phone: e.target.value})} className="w-full p-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium outline-none" />
                            </div>
                            <div>
                                <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.street')}</label>
                                <input value={profileData.street || ''} onChange={e => setProfileData({...profileData, street: e.target.value})} className="w-full p-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium outline-none" />
                            </div>
                            <div className="grid grid-cols-3 gap-4">
                                <div>
                                    <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.zip')}</label>
                                    <input value={profileData.zip || ''} onChange={e => setProfileData({...profileData, zip: e.target.value})} className="w-full p-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium outline-none" />
                                </div>
                                <div className="col-span-2">
                                    <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1">{t('field.city')}</label>
                                    <input value={profileData.city || ''} onChange={e => setProfileData({...profileData, city: e.target.value})} className="w-full p-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-medium outline-none" />
                                </div>
                            </div>
                        </div>

                        <div className="p-6 border-t border-stone-100 bg-stone-50 flex justify-end gap-3">
                            <button onClick={() => setShowProfileModal(false)} className="px-6 py-3 rounded-xl font-bold text-stone-500 hover:bg-stone-200 transition-colors text-sm">{t('common.cancel')}</button>
                            <button onClick={handleUpdateProfile} className="px-8 py-3 bg-primary text-white rounded-xl font-bold shadow-lg hover:scale-105 transition text-sm flex items-center gap-2"><Save size={16}/> {t('common.save_changes')}</button>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>

        {wizard && (
          <VorstandWizard
            mitglieder={users}
            nachbarschaften={neighborhoods}
            onClose={() => setWizard(false)}
          />
        )}

        {postausgang && (
          <VorstandPostausgang
            mitglieder={users}
            nachbarschaften={neighborhoods}
            onClose={() => setPostausgang(false)}
          />
        )}

        {/* Eine Zahlung buchen.
            Mit Betrag, weil er abweichen kann. Steht hier als eigenes
            Fenster und nicht als Bestaetigungsdialog: in eine
            Bestaetigung laesst sich nichts eintippen, und genau das war
            der Grund, dass bisher immer der Rechnungsbetrag gebucht
            wurde. */}
        <AnimatePresence>
        {buchung && (
          <ZahlungBuchenDialog zahlung={buchung}
            name={users.find(u => u.id === buchung.userId)?.displayName || buchung.invoiceNumber || ''}
            onClose={() => setBuchung(null)} />
        )}
        </AnimatePresence>

    </div>
  );
};

export default BoardDashboard;
