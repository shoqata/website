-- Ein erlassener Restbetrag schliesst die Rechnung.
--
-- zahlung_differenz_setzen kann einen offenen Rest seit Oktober erlassen
-- und bucht ihn sauber zurueck (Ertrag an Forderung). Den Status der
-- Rechnung liess es aber stehen: sie blieb PENDING, zaehlte unter "offen"
-- und "ueberfaellig" und wurde weiter gemahnt -- fuer einen Betrag, den
-- der Verein ausdruecklich nicht mehr will. Die Oberflaeche bot den Erlass
-- deshalb gar nicht erst an.
--
-- Der Status folgt jetzt der Entscheidung:
--   * Erlass nach einer Teilzahlung  -> PAID. Erledigt; bezahlt bleibt der
--     Betrag, der kam, die Differenz steht als ERLASS daneben.
--   * Erlass ohne jede Zahlung       -> CANCELLED. Es kam nichts, die
--     Forderung ist ausgebucht.
--   * Erlass zurueckgenommen (OFFEN) -> wieder nach dem Betrag: PAID, wenn
--     gedeckt, sonst PENDING.
--
-- Gesetzt wird das in einem Trigger auf "differenzArt" statt in der
-- Funktion selbst: so gilt es auch fuer jeden anderen Weg, der die Art
-- aendert, und die Buchungslogik bleibt unberuehrt.

CREATE OR REPLACE FUNCTION public.erlass_status_pflegen()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_letzter date;
BEGIN
  IF NEW."differenzArt" = 'ERLASS' THEN
    -- Eine stornierte Rechnung ist schon erledigt. Sie nachtraeglich zu
    -- "erlassen" buchte einen Ertrag zurueck, der nie entstanden ist.
    IF OLD.status = 'CANCELLED' THEN
      RAISE EXCEPTION 'Diese Rechnung ist storniert -- da ist nichts zu erlassen.'
        USING ERRCODE = 'check_violation';
    END IF;
    IF coalesce(NEW.bezahlt, 0) > 0 THEN
      SELECT max(e.eingang) INTO v_letzter
        FROM public.zahlungseingaenge e WHERE e."paymentId" = NEW.id;
      NEW.status := 'PAID';
      NEW."paidAt" := coalesce(v_letzter::text, current_date::text);
    ELSE
      NEW.status := 'CANCELLED';
      NEW."paidAt" := NULL;
    END IF;
  ELSIF OLD."differenzArt" = 'ERLASS' THEN
    IF NEW.amount > 0 AND coalesce(NEW.bezahlt, 0) >= NEW.amount THEN
      NEW.status := 'PAID';
    ELSE
      NEW.status := 'PENDING';
      NEW."paidAt" := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS payments_erlass_status ON public.payments;
CREATE TRIGGER payments_erlass_status
  BEFORE UPDATE OF "differenzArt" ON public.payments
  FOR EACH ROW
  WHEN (NEW."differenzArt" IS DISTINCT FROM OLD."differenzArt")
  EXECUTE FUNCTION public.erlass_status_pflegen();


-- Der Stand aus den Eingaengen kennt den Erlass jetzt ebenfalls. Ohne das
-- setzte jeder spaetere Eingang (oder sein Entfernen) eine erlassene,
-- teilbezahlte Rechnung zurueck auf PENDING -- und sie stuende wieder im
-- Mahnwesen. Unveraendert bleibt: eine stornierte Rechnung ohne Erlass
-- bleibt storniert.
CREATE OR REPLACE FUNCTION public.zahlung_stand_pflegen()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_zahlung text := coalesce(NEW."paymentId", OLD."paymentId");
  v_summe numeric;
  v_soll numeric;
  v_status text;
  v_art text;
  v_letzter date;
BEGIN
  SELECT coalesce(sum(e.betrag), 0), max(e.eingang)
    INTO v_summe, v_letzter
    FROM public.zahlungseingaenge e
   WHERE e."paymentId" = v_zahlung;

  SELECT p.amount, p.status, p."differenzArt" INTO v_soll, v_status, v_art
    FROM public.payments p WHERE p.id = v_zahlung;

  -- Erlassen: erledigt, so oder so. Kam etwas, ist sie bezahlt; kam
  -- nichts mehr (Eingang entfernt), ist sie ausgebucht.
  IF v_art = 'ERLASS' THEN
    UPDATE public.payments
       SET bezahlt = v_summe,
           status = CASE WHEN v_summe > 0 THEN 'PAID' ELSE 'CANCELLED' END,
           "paidAt" = CASE WHEN v_summe > 0
                           THEN coalesce(v_letzter::text, current_date::text)
                           ELSE NULL END
     WHERE id = v_zahlung;
    RETURN NULL;
  END IF;

  -- Eine abgeschriebene Rechnung bleibt abgeschrieben. Sie durch einen
  -- Eingang wieder zu oeffnen waere eine stille Entscheidung ueber einen
  -- Vorgang, den jemand ausdruecklich beendet hat.
  IF v_status = 'CANCELLED' THEN
    UPDATE public.payments SET bezahlt = v_summe WHERE id = v_zahlung;
    RETURN NULL;
  END IF;

  UPDATE public.payments
     SET bezahlt = v_summe,
         status = CASE WHEN v_soll > 0 AND v_summe >= v_soll THEN 'PAID'
                       ELSE 'PENDING' END,
         -- paidAt nur setzen, wenn die Rechnung damit gedeckt ist.
         -- Bei einer Teilzahlung bliebe sonst ein Datum stehen, das
         -- "bezahlt am" bedeutet und es nicht ist.
         "paidAt" = CASE WHEN v_soll > 0 AND v_summe >= v_soll
                         THEN coalesce(v_letzter::text, current_date::text)
                         ELSE NULL END
   WHERE id = v_zahlung;

  RETURN NULL;
END $$;


-- Selbstpruefung, ohne Spuren: jeder Fall laeuft in einem eigenen
-- Teilschritt, der am Ende mit Absicht scheitert und so alles zuruecknimmt.
-- Geht ein Fall schief, scheitert die ganze Migration -- ein NOTICE allein
-- liest beim Einspielen niemand.
DO $$
DECLARE
  v_back   text := current_user;
  v_mitgl  record;
  v_vorst  record;
  v_ergebnis text;
  v_fehler text := '';
BEGIN
  SELECT id, "tenantId" INTO v_mitgl FROM public.users
   WHERE "membershipStatus" = 'ACTIVE' AND "tenantId" = 'koretini' LIMIT 1;
  SELECT id, "authUserId", "tenantId" INTO v_vorst FROM public.users
   WHERE role = 'BOARD' AND "authUserId" IS NOT NULL AND "tenantId" = 'koretini' LIMIT 1;
  IF v_vorst.id IS NULL THEN
    RAISE NOTICE 'Erlass -> kein angemeldetes Vorstandsmitglied bei koretini, nicht geprueft';
    RETURN;
  END IF;

  -- 3a. Ganz erlassen -> CANCELLED; zurueckgenommen -> PENDING.
  BEGIN
    INSERT INTO public.payments (id, "userId", "tenantId", amount, currency, status, type, description, "invoiceNumber")
    VALUES ('probe-erlass-1', v_mitgl.id, v_mitgl."tenantId", 100, 'CHF', 'PENDING', 'FEE', 'Probe', 'PROBE-E1');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vorst."authUserId", 'role', 'authenticated')::text, true);
    PERFORM set_config('request.headers', json_build_object('origin', 'https://www.koretini.me')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.zahlung_differenz_setzen('probe-erlass-1', 'ERLASS');
    SELECT status INTO v_ergebnis FROM public.payments WHERE id = 'probe-erlass-1';
    PERFORM public.zahlung_differenz_setzen('probe-erlass-1', 'OFFEN');
    SELECT v_ergebnis || '/' || status INTO v_ergebnis FROM public.payments WHERE id = 'probe-erlass-1';
    RAISE EXCEPTION 'STAND:%', v_ergebnis;
  EXCEPTION WHEN OTHERS THEN v_ergebnis := SQLERRM; END;
  EXECUTE format('SET ROLE %I', v_back);
  IF v_ergebnis <> 'STAND:CANCELLED/PENDING' THEN
    v_fehler := v_fehler || ' 3a: ' || v_ergebnis;
  END IF;

  -- 3b. 40 von 100 bezahlt, Rest erlassen -> PAID; Eingang entfernt -> CANCELLED.
  BEGIN
    INSERT INTO public.payments (id, "userId", "tenantId", amount, currency, status, type, description, "invoiceNumber")
    VALUES ('probe-erlass-2', v_mitgl.id, v_mitgl."tenantId", 100, 'CHF', 'PENDING', 'FEE', 'Probe', 'PROBE-E2');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vorst."authUserId", 'role', 'authenticated')::text, true);
    PERFORM set_config('request.headers', json_build_object('origin', 'https://www.koretini.me')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.zahlung_eingang_erfassen('probe-erlass-2', 40, 'CASH', current_date, NULL);
    PERFORM public.zahlung_differenz_setzen('probe-erlass-2', 'ERLASS');
    SELECT status || ':' || bezahlt::text INTO v_ergebnis FROM public.payments WHERE id = 'probe-erlass-2';
    EXECUTE format('SET ROLE %I', v_back);
    DELETE FROM public.zahlungseingaenge WHERE "paymentId" = 'probe-erlass-2';
    SELECT v_ergebnis || '/' || status INTO v_ergebnis FROM public.payments WHERE id = 'probe-erlass-2';
    RAISE EXCEPTION 'STAND:%', v_ergebnis;
  EXCEPTION WHEN OTHERS THEN v_ergebnis := SQLERRM; END;
  EXECUTE format('SET ROLE %I', v_back);
  IF v_ergebnis NOT IN ('STAND:PAID:40.00/CANCELLED', 'STAND:PAID:40/CANCELLED') THEN
    v_fehler := v_fehler || ' 3b: ' || v_ergebnis;
  END IF;

  PERFORM set_config('request.jwt.claims', NULL, true);
  PERFORM set_config('request.headers', NULL, true);
  IF v_fehler <> '' THEN
    RAISE EXCEPTION 'Selbstpruefung Erlass gescheitert:%', v_fehler;
  END IF;
END $$;
