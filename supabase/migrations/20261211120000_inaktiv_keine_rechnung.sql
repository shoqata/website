-- Inaktive Mitglieder: keine neue Rechnung, und den Status setzt der Vorstand.
--
-- 1. Rechnungen entstehen ausschliesslich im Browser, auf fuenf Wegen
--    (Sammellauf, Auswahl, Einzelrechnung, Mitgliederkarte, Vorstands-
--    assistent). Nur der Sammellauf liess Inaktive aus; ueber die Auswahl
--    mit dem Filter "Inaktiv" oder die Mitgliederkarte bekam ein
--    ausgetretenes Mitglied weiter eine Rechnung. Die Wege sind jetzt
--    einzeln abgesichert -- diese Schranke gilt fuer alle, auch fuer
--    einen sechsten, den es noch nicht gibt.
--
--    Abgewiesen wird nur eine OFFENE Rechnung. Eine bereits bezahlte
--    Zahlung (Barzahlung vor Ort, Import alter Eingaenge) haelt fest, was
--    geschehen ist, und darf weiter erfasst werden.
--
-- 2. Ein Mitglied durfte die eigene Zeile frei aendern, membershipStatus
--    eingeschlossen. Ein inaktiv gesetztes Mitglied haette sich ueber die
--    Schnittstelle selbst wieder aktivieren koennen -- und damit wieder
--    Rechnungen bekommen. Den Status setzen jetzt Vorstand und
--    Administration (is_member_manager), die Betreuer einer Nachbarschaft
--    ueber ihre eigenen Regeln, und Ablaeufe ohne Anmeldung.

CREATE OR REPLACE FUNCTION public.rechnung_nicht_an_inaktive()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text;
BEGIN
  IF NEW."userId" IS NULL OR coalesce(NEW.status, '') = 'PAID' THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(nullif(u."displayName", ''), u.email, u.id) INTO v_name
    FROM public.users u
   WHERE u.id = NEW."userId" AND u."membershipStatus" = 'INACTIVE';
  IF FOUND THEN
    RAISE EXCEPTION '% ist inaktiv gesetzt und bekommt keine Rechnung mehr. Wer wieder zahlen soll, muss zuerst wieder aktiviert werden.', v_name
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS payments_nicht_an_inaktive ON public.payments;
CREATE TRIGGER payments_nicht_an_inaktive
  BEFORE INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.rechnung_nicht_an_inaktive();


CREATE OR REPLACE FUNCTION public.mitgliedsstatus_schuetzen()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW."membershipStatus" IS NOT DISTINCT FROM OLD."membershipStatus" THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;               -- Ablaeufe, Migrationen
  IF public.is_member_manager() OR public.is_platform_admin() THEN RETURN NEW; END IF;
  -- Nur die eigene Zeile ist hier gemeint. Was ein Betreuer an fremden
  -- Zeilen aendern darf, regelt users_vertreter_spalten_pruefen.
  IF NEW.id = public.current_user_row_id() THEN
    RAISE EXCEPTION 'Den eigenen Mitgliedsstatus setzt der Vorstand, nicht das Mitglied selbst.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS users_mitgliedsstatus ON public.users;
CREATE TRIGGER users_mitgliedsstatus
  BEFORE UPDATE OF "membershipStatus" ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.mitgliedsstatus_schuetzen();


-- Selbstpruefung. Jeder Versuch laeuft in einem eigenen Block, der am Ende
-- absichtlich scheitert -- so bleibt nichts zurueck, auch wenn eine
-- Schranke nicht greift.
DO $$
DECLARE
  v_back   text := current_user;
  v_inakt  record;
  v_mitgl  record;
  v_vorst  record;
  v_ergebnis text;
BEGIN
  SELECT id, "tenantId" INTO v_inakt FROM public.users
   WHERE "membershipStatus" = 'INACTIVE' AND "tenantId" = 'koretini' LIMIT 1;
  SELECT id, "authUserId", "tenantId" INTO v_mitgl FROM public.users
   WHERE "membershipStatus" = 'ACTIVE' AND coalesce(role,'MEMBER') = 'MEMBER'
     AND "authUserId" IS NOT NULL AND "tenantId" = 'koretini' LIMIT 1;
  SELECT id, "authUserId", "tenantId" INTO v_vorst FROM public.users
   WHERE role = 'BOARD' AND "authUserId" IS NOT NULL AND "tenantId" = 'koretini' LIMIT 1;

  -- 1a. Offene Rechnung an Inaktive: muss scheitern.
  BEGIN
    INSERT INTO public.payments (id, "userId", "tenantId", amount, currency, status, type, description, "invoiceNumber")
    VALUES ('probe-inaktiv-1', v_inakt.id, v_inakt."tenantId", 1, 'CHF', 'PENDING', 'FEE', 'Probe', 'PROBE-1');
    RAISE EXCEPTION 'DURCHGELASSEN';
  EXCEPTION WHEN OTHERS THEN v_ergebnis := SQLERRM; END;
  RAISE NOTICE '1a offene Rechnung an Inaktive  -> %', CASE WHEN v_ergebnis LIKE '%inaktiv gesetzt%' THEN 'abgewiesen (richtig)' ELSE 'FEHLER: ' || v_ergebnis END;

  -- 1b. Bezahlte Zahlung an Inaktive: muss durchgehen (dann zuruecknehmen).
  BEGIN
    INSERT INTO public.payments (id, "userId", "tenantId", amount, currency, status, type, description, "invoiceNumber")
    VALUES ('probe-inaktiv-2', v_inakt.id, v_inakt."tenantId", 1, 'CHF', 'PAID', 'FEE', 'Probe', 'PROBE-2');
    RAISE EXCEPTION 'DURCHGELASSEN';
  EXCEPTION WHEN OTHERS THEN v_ergebnis := SQLERRM; END;
  RAISE NOTICE '1b bezahlte Zahlung an Inaktive -> %', CASE WHEN v_ergebnis = 'DURCHGELASSEN' THEN 'erlaubt (richtig)' ELSE 'FEHLER: ' || v_ergebnis END;

  -- 2a. Mitglied setzt eigenen Status: muss scheitern.
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_mitgl."authUserId", 'role', 'authenticated')::text, true);
    PERFORM set_config('request.headers', json_build_object('origin', 'https://www.koretini.me')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    UPDATE public.users SET "membershipStatus" = 'INACTIVE' WHERE id = v_mitgl.id;
    RAISE EXCEPTION 'DURCHGELASSEN';
  EXCEPTION WHEN OTHERS THEN v_ergebnis := SQLERRM; END;
  EXECUTE format('SET ROLE %I', v_back);
  RAISE NOTICE '2a Mitglied aendert eigenen Status -> %', CASE WHEN v_ergebnis LIKE '%setzt der Vorstand%' THEN 'abgewiesen (richtig)' ELSE 'FEHLER: ' || v_ergebnis END;

  -- 2b. Vorstand setzt fremden Status: muss durchgehen und eine Zeile treffen.
  IF v_vorst.id IS NULL THEN
    RAISE NOTICE '2b Vorstand -> kein angemeldetes Vorstandsmitglied bei koretini, nicht geprueft';
  ELSE
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_vorst."authUserId", 'role', 'authenticated')::text, true);
      PERFORM set_config('request.headers', json_build_object('origin', 'https://www.koretini.me')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      UPDATE public.users SET "membershipStatus" = 'INACTIVE' WHERE id = v_mitgl.id;
      GET DIAGNOSTICS v_ergebnis = ROW_COUNT;
      RAISE EXCEPTION 'ZEILEN:%', v_ergebnis;
    EXCEPTION WHEN OTHERS THEN v_ergebnis := SQLERRM; END;
    EXECUTE format('SET ROLE %I', v_back);
    RAISE NOTICE '2b Vorstand setzt Mitglied inaktiv -> %', CASE WHEN v_ergebnis = 'ZEILEN:1' THEN '1 Zeile geaendert (richtig)' ELSE 'FEHLER: ' || v_ergebnis END;
  END IF;

  PERFORM set_config('request.jwt.claims', NULL, true);
  PERFORM set_config('request.headers', NULL, true);
END $$;
