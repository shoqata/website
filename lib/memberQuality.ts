import { UserProfile } from '../types';
import { hasUsableEmail, emailMissingForDelivery } from './memberEmail';

// Welche Angaben an einem Mitglied fehlen.
//
// Die Regeln standen bisher nur in der Datenqualitaets-Ansicht und waren dort
// mit albanischen Feldnamen fest verdrahtet. Sie liegen jetzt zentral und
// geben Uebersetzungsschluessel zurueck, damit Nachbarschafts-Detail und
// Datenqualitaet dieselbe Aussage treffen.
export interface MissingOptions {
  // Nur Felder, die das Mitglied im eigenen Profil selbst ausfuellen kann.
  // Die Nachbarschaft gehoert nicht dazu -- sie wird vom Vorstand zugeordnet,
  // und ein Hinweis auf etwas, das man nicht aendern kann, hilft niemandem.
  selfServiceOnly?: boolean;
}

export const missingFieldKeys = (u: Partial<UserProfile>, opts: MissingOptions = {}): string[] => {
  const missing: string[] = [];
  if (!u.phone) missing.push('field.phone');
  if (!u.birthdate) missing.push('field.birthdate');
  if (!u.street || !u.zip || !u.city) missing.push('field.address');
  if (!opts.selfServiceOnly && !u.neighborhoodId) missing.push('admin.members.neighborhood');
  if (!hasUsableEmail(u)) missing.push('field.email');
  return missing;
};

// Wiegt schwerer als eine bloss fehlende Angabe: die Zustellart verspricht
// E-Mail, es gibt aber keine brauchbare Adresse. Die Rechnung geht dann
// still per Post -- oder gar nicht.
export const hasDeliveryConflict = (u: Partial<UserProfile>): boolean =>
  emailMissingForDelivery(u);

// 100 Prozent bei vollstaendigen Angaben, je fehlendes Feld 20 Prozent weniger.
export const qualityScore = (missingCount: number): number =>
  Math.max(0, 100 - missingCount * 20);

export type FeeState = 'PAID' | 'OPEN' | 'NONE';

// Stand des Mitgliederbeitrags fuer ein Jahr.
//   PAID  eine bezahlte Rechnung liegt vor
//   OPEN  eine Rechnung ist gestellt, aber nicht bezahlt
//   NONE  fuer dieses Jahr wurde nichts verrechnet
export const feeStateFor = (userId: string, payments: any[], year: number): FeeState => {
  const own = payments.filter((p) => p.userId === userId && billingYearOf(p) === year);
  if (own.length === 0) return 'NONE';
  return own.some((p) => p.status === 'PAID') ? 'PAID' : 'OPEN';
};

// Muss dieses Mitglied durch den Einrichtungsassistenten?
//
// Die Weiche fragte bisher nur profileComplete ab. Bei 295 der 350 Mitglieder
// stand dort nichts, obwohl Name, Adresse und Nachbarschaft laengst erfasst
// waren -- sie wurden bei jeder Anmeldung durch einen Assistenten geschickt,
// der ihnen leere Felder zeigte.
//
// Geprueft wird deshalb, was der Assistent tatsaechlich erhebt, und nichts
// darueber hinaus. Das Geburtsdatum steht bewusst nicht in der Liste: der
// Assistent fragt es nicht ab, es hier zu verlangen wuerde jemanden in eine
// Maske schicken, in der sich das Fehlende gar nicht nachtragen laesst.
//
// Das Land fehlt bei 343 Mitgliedern, steht aber ebenfalls nicht in der
// Liste. Alle betroffenen Adressen sind schweizerisch (vierstellige
// Postleitzahl, Schweizer Ort); der Assistent waehlt Schweiz vor. Dafuer
// dreihundert Leute durch eine Maske zu schicken waere Aufwand ohne Ertrag.
//
// Die Telefonnummer ist aus dieser Liste ENTFERNT, und das war ein
// echter Fall: ein Vorstandsmitglied schloss den Assistenten ab, liess
// die Nummer leer -- der Assistent verlangt sie nicht -- und landete
// danach wieder im Assistenten. Endlos, ohne Erklaerung.
//
// Gemessen, warum sie nicht hierher gehoert: 133 von 353 Mitgliedern
// haben keine. Als Schranke an der Tuer waere das eine Sperre fuer ein
// Drittel des Vereins, und zwar fuer eine Angabe, ohne die die Software
// arbeiten kann -- Rechnungen gehen per Post oder Mail, nicht per
// Telefon.
//
// Das Prinzip bleibt und wird nur genauer: geprueft werden darf, was der
// Assistent erhebt UND VERLANGT. Was er nur anbietet, darf nicht
// einlassen oder aussperren.
//
// Fehlende Nummern bleiben sichtbar -- in missingFieldKeys, in der
// Betreuungsliste und im Datenqualitaets-Reiter. Dort gehoeren sie hin:
// als Arbeitsliste, nicht als Tuerschloss.
export const PROFIL_PFLICHT = [
  'displayName', 'street', 'zip', 'city', 'neighborhoodId',
] as const;

export const needsProfileSetup = (u: Partial<UserProfile>): boolean => {
  if (!u) return true;
  const leer = (v: any) => !v || !String(v).trim();
  return PROFIL_PFLICHT.some(f => leer((u as any)[f]));
};

// Zu welchem Beitragsjahr gehoert eine Zahlung?
//
// Massgeblich ist billingYear: dort steht, fuer welches Jahr der Beitrag
// erhoben wird. Der Zeitstempel sagt nur, wann der Datensatz entstand -- eine
// im Januar 2026 gestellte Rechnung fuer 2025 wuerde danach im falschen Jahr
// landen. Genau das passierte in der Vorstandsansicht: sie zaehlte 324
// Zahlungen fuer 2026, waehrend die Rechnungsansicht 321 auswies, und
// 80 bezahlte gegen 79.
//
// Der Zeitstempel bleibt als Rueckfall, weil zwei Zahlungen kein billingYear
// tragen. Ohne ihn fielen sie aus jeder Jahresauswertung heraus.
export const billingYearOf = (p: any): number => {
  if (p?.billingYear) return Number(p.billingYear);
  const ts = p?.timestamp?.toDate ? p.timestamp.toDate()
           : p?.timestamp ? new Date(p.timestamp) : null;
  return ts ? ts.getFullYear() : NaN;
};

// Wann ist das Geld eingegangen?
//
// Die Umsatzentwicklung rechnete bisher mit timestamp -- dem Zeitpunkt, zu dem
// der Datensatz entstand. Bei den uebernommenen Rechnungen ist das bei allen
// derselbe Monat, weil sie aus einem Import stammen: 81 Zahlungen, alle im
// Juni 2026. Ein Verlaufsdiagramm daraus besteht aus einem einzigen Punkt und
// zeigt deshalb nichts.
//
// paidAt sagt, wann tatsaechlich bezahlt wurde, und verteilt sich ueber das
// Jahr -- Juli 5640 CHF, September 3732 CHF. Der Zeitstempel bleibt Rueckfall
// fuer Zahlungen ohne Datum.
export const paidDateOf = (p: any): Date | null => {
  const roh = p?.paidAt;
  if (roh) {
    const d = roh?.toDate ? roh.toDate() : new Date(roh);
    if (!isNaN(d.getTime())) return d;
  }
  const ts = p?.timestamp?.toDate ? p.timestamp.toDate() : p?.timestamp ? new Date(p.timestamp) : null;
  return ts && !isNaN(ts.getTime()) ? ts : null;
};

// Ist eine Rechnung ueberfaellig?
//
// Es gab dafuer zwei Auffassungen: das Mahnwesen rechnete das
// Faelligkeitsdatum aus, das Armaturenbrett fragte den Status ab. Gemessen
// steht der Status bei keiner einzigen der 324 Rechnungen auf OVERDUE,
// waehrend 242 offen und faellig sind -- die eine Ansicht zeigte 242, die
// andere null.
//
// Massgeblich ist beides: der Status, falls ihn jemand gesetzt hat (das tut
// der Mahnlauf), und sonst das ueberschrittene Faelligkeitsdatum.
export const isOverdue = (p: any, stichtag: Date = new Date()): boolean => {
  if (!p || p.status === 'PAID' || p.status === 'CANCELLED') return false;
  if (p.status === 'OVERDUE') return true;
  if (!p.dueDate) return false;
  const faellig = p.dueDate?.toDate ? p.dueDate.toDate() : new Date(p.dueDate);
  return !isNaN(faellig.getTime()) && faellig < stichtag;
};

// Was auf eine Rechnung tatsaechlich eingegangen ist, gedeckelt auf den
// Rechnungsbetrag.
//
// Die Kacheln summierten bisher den Rechnungsbetrag aller PAID-Rechnungen.
// Das stimmt nur, solange jede Rechnung genau bezahlt wird: eine
// Teilzahlung zaehlte gar nicht, eine teilbezahlte Rechnung mit erlassenem
// Rest dagegen voll. Gedeckelt, weil ein Mehrbetrag Spende oder Guthaben
// wird und kein Beitrag ist. Ohne "bezahlt" (Altbestand vor den
// Zahlungseingaengen) gilt eine PAID-Rechnung als voll bezahlt.
export const erhalten = (p: { amount?: number | null; bezahlt?: number | null; status?: string } | null | undefined): number => {
  if (!p) return 0;
  const soll = Number(p.amount || 0);
  const ist = Number(p.bezahlt || 0);
  if (ist > 0) return Math.min(ist, soll);
  return p.status === 'PAID' ? soll : 0;
};

// Der erlassene Teil einer Rechnung: was der Verein ausdruecklich nicht
// mehr verlangt. Null fuer alles, was nicht erlassen ist.
export const erlassen = (p: { amount?: number | null; bezahlt?: number | null; status?: string; differenzArt?: string | null } | null | undefined): number =>
  p?.differenzArt === 'ERLASS' ? Math.max(0, Number(p.amount || 0) - erhalten(p)) : 0;

// Zaehlt eine Rechnung in "wer hat bezahlt, wer nicht"?
//
// Nicht, wenn das Mitglied inaktiv gesetzt ist. Die Nachbarschaftsquoten
// liessen Inaktive schon aus dem Nenner, die Rechnungszahlen daneben aber
// nicht: die offene Rechnung eines Ausgetretenen stand weiter unter
// "offen" und "ueberfaellig" und im Mahnwesen -- fuer jemanden, der nie
// mehr zahlen wird.
//
// Die Buchhaltung bleibt davon unberuehrt. Im Journal steht jeder Franken,
// der kam, und jede Forderung, bis jemand sie ausbucht. Hier geht es nur um
// die Auswertung der Mitgliedschaft.
export const inaktiveMitglieder = (users: { id?: string; membershipStatus?: string }[]): Set<string> =>
  new Set(users.filter(u => u.membershipStatus === 'INACTIVE' && u.id).map(u => u.id as string));

export const zaehltInStatistik = (p: { userId?: string | null }, inaktiv: Set<string>): boolean =>
  !(p.userId && inaktiv.has(p.userId));
