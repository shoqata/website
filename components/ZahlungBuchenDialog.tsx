import React from 'react';
import { motion } from 'framer-motion';
import { X, Loader2, CheckCircle2 } from 'lucide-react';
import { useTranslation } from '../context/LanguageContext';
import { useFeedback } from '../context/FeedbackContext';
import { Payment } from '../types';
import { zahlungEingangErfassen, zahlungEingangEntfernen, zahlungDifferenzSetzen } from '@/services/supabase-bridge';

// Eine Zahlung buchen -- mit dem Betrag, der wirklich kam.
//
// Stand bisher nur im Armaturenbrett des Vorstands. Der Adminbereich hatte
// einen eigenen Weg, der immer den vollen offenen Rest buchte: wer dort
// 50 von 120 Franken erhielt, konnte das nicht erfassen. Jetzt benutzen
// beide dieses Fenster.
//
// Gebucht wird ein Zahlungseingang. Den Stand der Rechnung (bezahlt,
// Status, paidAt) setzt der Server daraus, ebenso die Buchung im Journal;
// zu viel oder zu wenig ist damit kein Sonderfall, sondern eine Differenz,
// ueber die hier entschieden wird.

const rappen = (x: number) => Math.round(x * 100) / 100;

const offenerRest = (z: Payment) =>
  Math.max(0, rappen(Number(z.amount ?? 0) - Number((z as any).bezahlt ?? 0)));

type Props = {
  zahlung: Payment;
  name: string;
  onClose: () => void;
  // Nach einer erfolgreichen Buchung, etwa um nachzusehen, ob damit das
  // ganze Jahr bezahlt ist.
  onGebucht?: (zahlungId: string, gedeckt: boolean) => void;
};

const ZahlungBuchenDialog: React.FC<Props> = ({ zahlung: buchung, name, onClose, onGebucht }) => {
  const { t } = useTranslation();
  const { showAlert, showConfirm, showToast } = useFeedback();

  // Vorbelegt mit dem offenen Rest. Bei einer Rechnung ohne Eingaenge ist
  // das genau der Rechnungsbetrag -- der haeufige Fall bleibt also ein
  // Bestaetigen.
  const [buchBetrag, setBuchBetrag] = React.useState(String(offenerRest(buchung) || buchung.amount || ''));
  const [buchArt, setBuchArt] = React.useState<string>(buchung.method || 'BANK_TRANSFER');
  const [buchLaeuft, setBuchLaeuft] = React.useState(false);
  // Entstandener Mehrbetrag, ueber den noch zu entscheiden ist. Solange
  // er gesetzt ist, bleibt das Fenster offen -- die Entscheidung in eine
  // andere Maske zu verschieben hiesse, dass sie niemand trifft.
  const [mehrbetrag, setMehrbetrag] = React.useState<{ id: string; betrag: number } | null>(null);

  const buchen = async () => {
      const betrag = Number(String(buchBetrag).replace(',', '.'));
      if (!Number.isFinite(betrag) || betrag <= 0) {
          showAlert({ type: 'error', message: t('board.amount_invalid') });
          return;
      }
      setBuchLaeuft(true);
      try {
          // Direkt der Eingang statt mark_payment_paid: dieselbe Buchung
          // (mark_payment_paid ruft genau das), aber mit der Nummer des
          // Eingangs -- ohne sie gaebe es kein Rueckgaengig.
          const eingang = await zahlungEingangErfassen(buchung.id, betrag, buchArt,
              new Date().toISOString().slice(0, 10));
          // Auf Rappen gerundet: 0.1 + 0.2 ergibt im Rechner nicht 0.3, und
          // ein Rest von 0.00000000000001 haette hier nach dem Mehrbetrag
          // gefragt.
          const d = rappen(betrag - Number(buchung.amount ?? 0) + Number((buchung as any).bezahlt ?? 0));
          onGebucht?.(buchung.id, d >= 0);
          // Die Meldung sagt, was daraus folgt. "Gebucht" allein
          // liesse offen, ob die Rechnung damit erledigt ist -- und
          // bei einer Teilzahlung ist sie es nicht.
          const text = d === 0 ? t('board.marked_paid')
                : d > 0 ? t('board.booked_more', { betrag: d.toFixed(2) })
                : t('board.booked_less', { betrag: Math.abs(d).toFixed(2) });
          if (d > 0) {
              // Mehrbetrag: hier muss jemand entscheiden -- das bleibt ein Dialog.
              showAlert({ type: 'success', message: text });
              setMehrbetrag({ id: buchung.id, betrag: d });
          } else {
              onClose();
              showToast({ message: `${name}: ${text}`, undoLabel: t('erfolg.rueckgaengig'),
                  undo: async () => {
                      try { await zahlungEingangEntfernen(eingang);
                            showToast({ message: t('erfolg.bezahlt_zurueck', { name }) }); }
                      catch (e: any) { showAlert({ type: 'error', message: e?.message || '?' }); }
                  } });
          }
      } catch (e: any) {
          showAlert({ type: 'error', message: e?.message || '?' });
      } finally {
          setBuchLaeuft(false);
      }
  };

  // Den offenen Rest erlassen: der Verein verlangt ihn nicht mehr. Die
  // Datenbank bucht die Forderung zurueck und schliesst die Rechnung
  // (bezahlt, wenn etwas kam, sonst ausgebucht) -- sie faellt damit aus
  // "offen", "ueberfaellig" und dem Mahnwesen. Umkehrbar, wie jede
  // Buchung hier.
  const restErlassen = async () => {
      const rest = offenerRest(buchung);
      if (rest <= 0) return;
      const waehrung = buchung.currency || 'CHF';
      const teil = Number((buchung as any).bezahlt ?? 0) > 0;
      const ok = await showConfirm({
          title: 'Restbetrag erlassen?',
          message: `${name || '-'}: ${waehrung} ${rest.toFixed(2)} werden nicht mehr verlangt.\n\n`
              + (teil ? 'Die Rechnung gilt danach als bezahlt — mit dem Betrag, der wirklich kam.'
                      : 'Die Rechnung wird ausgebucht, es kam nichts.')
              + ' Sie wird nicht mehr gemahnt und zählt nicht mehr als offen.',
          confirmText: 'Erlassen',
          type: 'danger',
      });
      if (!ok) return;
      setBuchLaeuft(true);
      try {
          await zahlungDifferenzSetzen(buchung.id, 'ERLASS');
          onGebucht?.(buchung.id, true);
          onClose();
          showToast({ message: `${name}: ${waehrung} ${rest.toFixed(2)} erlassen`,
              undoLabel: t('erfolg.rueckgaengig'),
              undo: async () => {
                  try { await zahlungDifferenzSetzen(buchung.id, 'OFFEN');
                        showToast({ message: `${name}: Erlass zurückgenommen, die Rechnung ist wieder offen` }); }
                  catch (e: any) { showAlert({ type: 'error', message: e?.message || '?' }); }
              } });
      } catch (e: any) {
          showAlert({ type: 'error', message: e?.message || '?' });
      } finally {
          setBuchLaeuft(false);
      }
  };

  // Was mit dem Mehrbetrag geschieht. Die Software entscheidet das
  // nicht: ob ein Mitglied 5 Franken gespendet oder eine Anzahlung
  // fuers naechste Jahr geleistet hat, weiss nur der Verein. Zu raten
  // hiesse, ihm eine Buchung unterzuschieben.
  const mehrbetragDeuten = async (art: 'SPENDE' | 'GUTHABEN' | 'OFFEN') => {
      if (!mehrbetrag) return;
      setBuchLaeuft(true);
      try {
          if (art !== 'OFFEN') await zahlungDifferenzSetzen(mehrbetrag.id, art);
          showAlert({
              type: 'success',
              message: art === 'SPENDE' ? t('board.surplus_donation')
                : art === 'GUTHABEN' ? t('board.surplus_credit')
                : t('board.surplus_later'),
          });
          setMehrbetrag(null); onClose();
      } catch (e: any) {
          showAlert({ type: 'error', message: e?.message || '?' });
      } finally {
          setBuchLaeuft(false);
      }
  };

  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center p-6 bg-stone-900/70 backdrop-blur-sm">
      <motion.div initial={{ scale: 0.96, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.96, opacity: 0 }}
        className="bg-white w-full max-w-md rounded-[2rem] shadow-2xl overflow-hidden">
        <div className="p-6 border-b border-stone-100 bg-stone-50 flex justify-between items-center">
          <div>
            <h3 className="font-bold text-lg text-stone-900">{t('board.mark_paid')}</h3>
            <p className="text-xs text-stone-500 mt-0.5">
              {name || '-'}
              {buchung.invoiceNumber ? ` · ${buchung.invoiceNumber}` : ''}
            </p>
          </div>
          <button onClick={onClose}
            className="p-2 hover:bg-stone-200 rounded-full text-stone-500"><X size={18} /></button>
        </div>

        {mehrbetrag ? (
          <>
            <div className="p-8 space-y-4">
              <div className="p-4 bg-sky-50 border border-sky-200 rounded-xl">
                <p className="text-xs text-sky-900 leading-relaxed">
                  Gebucht. Es wurden <strong>{mehrbetrag.betrag.toFixed(2)} {buchung.currency || 'CHF'}</strong>{' '}
                  mehr bezahlt als verrechnet. Was soll damit geschehen?
                </p>
              </div>
              <button onClick={() => mehrbetragDeuten('SPENDE')} disabled={buchLaeuft}
                className="w-full p-4 text-left bg-white border border-stone-200 rounded-xl hover:border-stone-400 transition-colors disabled:opacity-50">
                <p className="font-bold text-sm text-stone-900">Als Spende verbuchen</p>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  Geht auf das Spendenkonto und erscheint im Jahresergebnis.
                </p>
              </button>
              <button onClick={() => mehrbetragDeuten('GUTHABEN')} disabled={buchLaeuft}
                className="w-full p-4 text-left bg-white border border-stone-200 rounded-xl hover:border-stone-400 transition-colors disabled:opacity-50">
                <p className="font-bold text-sm text-stone-900">Als Guthaben behalten</p>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  Bleibt eine Verbindlichkeit gegenüber dem Mitglied und kann nächstes Jahr angerechnet werden.
                </p>
              </button>
              <button onClick={() => mehrbetragDeuten('OFFEN')} disabled={buchLaeuft}
                className="w-full p-3 text-center text-xs font-bold text-stone-400 hover:text-stone-700 transition-colors disabled:opacity-50">
                Später entscheiden
              </button>
            </div>
          </>
        ) : (
        <>
        <div className="p-8 space-y-5">
          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="p-3 bg-stone-50 rounded-xl">
              <p className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">verrechnet</p>
              <p className="font-mono font-bold text-stone-800 mt-1">
                {buchung.currency || 'CHF'} {Number(buchung.amount ?? 0).toFixed(2)}
              </p>
            </div>
            <div className="p-3 bg-stone-50 rounded-xl">
              <p className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">bisher erhalten</p>
              <p className="font-mono font-bold text-stone-800 mt-1">
                {Number((buchung as any).bezahlt ?? 0).toFixed(2)}
              </p>
            </div>
          </div>

          <div>
            <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1.5">
              {t('board.amount_received')}
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-stone-400">
                {buchung.currency || 'CHF'}
              </span>
              <input type="text" inputMode="decimal" value={buchBetrag}
                onChange={e => setBuchBetrag(e.target.value)}
                className="w-full p-3 pl-14 bg-white border border-stone-200 rounded-xl outline-none text-sm font-mono font-bold focus:border-stone-400" />
            </div>
            {(() => {
              const b = Number(String(buchBetrag).replace(',', '.'));
              if (!Number.isFinite(b)) return null;
              const neu = Number((buchung as any).bezahlt ?? 0) + b;
              const d = rappen(neu - Number(buchung.amount ?? 0));
              if (d === 0) return (
                <p className="text-[11px] mt-1.5 font-bold text-emerald-700">
                  Damit ist die Rechnung gedeckt.
                </p>
              );
              return (
                <p className={`text-[11px] mt-1.5 font-bold ${d > 0 ? 'text-sky-700' : 'text-amber-700'}`}>
                  {d > 0
                    ? `${d.toFixed(2)} mehr als verrechnet — Sie entscheiden anschliessend, was damit geschieht.`
                    : `${Math.abs(d).toFixed(2)} bleiben offen — die Rechnung bleibt mahnbar.`}
                </p>
              );
            })()}
          </div>

          <div>
            <label className="text-[10px] font-bold text-stone-400 uppercase tracking-widest block mb-1.5">
              {t('steward.method')}
            </label>
            <select value={buchArt} onChange={e => setBuchArt(e.target.value)}
              className="w-full p-3 bg-white border border-stone-200 rounded-xl outline-none text-sm">
              <option value="CASH">{t('steward.method_cash')}</option>
              <option value="BANK_TRANSFER">{t('steward.method_bank')}</option>
              <option value="QR_BILL">QR</option>
              <option value="TWINT">TWINT</option>
              <option value="PAYPAL">PayPal</option>
            </select>
          </div>

          {/* Fuer den, der nicht mehr zahlen wird: ausgetreten, verstorben,
              in Not. Bewusst klein -- der haeufige Fall ist das Buchen. */}
          {offenerRest(buchung) > 0 && (
            <button onClick={restErlassen} disabled={buchLaeuft}
              className="w-full text-center text-[11px] font-bold text-stone-400 hover:text-red-600 transition-colors disabled:opacity-50">
              Wird nicht mehr bezahlt? {buchung.currency || 'CHF'} {offenerRest(buchung).toFixed(2)} erlassen
            </button>
          )}
        </div>

        <div className="p-6 border-t border-stone-100 bg-stone-50 flex gap-3">
          <button onClick={onClose}
            className="flex-1 py-3 bg-stone-200 text-stone-600 rounded-xl font-bold">
            {t('common.cancel')}
          </button>
          <button onClick={buchen} disabled={buchLaeuft}
            className="flex-[2] py-3 bg-emerald-600 text-white rounded-xl font-bold shadow-lg flex items-center justify-center gap-2 disabled:opacity-60">
            {buchLaeuft ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
            {t('board.mark_paid')}
          </button>
        </div>
        </>
        )}
      </motion.div>
    </div>
  );
};

export default ZahlungBuchenDialog;
