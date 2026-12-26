-- Datenschutzerklärung auf cookiefreie EU-Reichweitenmessung (Umami Analytics +
-- interne First-Party-Zählung), Entfernung des Cookie-Consent-Banners,
-- DNT/GPC-Respektierung und Art.-21-Opt-out umstellen.
--
-- ⚠ RECHTSTEXT — VOR VERÖFFENTLICHUNG JURISTISCH PRÜFEN. Diese Fassung ist
-- fachlich sauber, ersetzt aber keine anwaltliche Prüfung.
--
-- NICHT-DESTRUKTIV + IDEMPOTENT: ersetzt in static_pages ('datenschutz') sowie
-- in content_translations ('en', 'fr', 'cs', 'nds') ausschließlich die
-- Abschnitte 2.2, 3. und 5. Alle übrigen Abschnitte (inkl. Abschnitt 7 bei DE/EN)
-- bleiben unangetastet.

DO $$
DECLARE
  v_page_id uuid;
  v_doc jsonb;
  v_updated jsonb;
BEGIN
  CREATE OR REPLACE FUNCTION pg_temp.replace_tiptap_section(
    p_nodes jsonb,
    p_start_prefix text,
    p_end_prefix text,
    p_new_nodes jsonb
  ) RETURNS jsonb
  LANGUAGE plpgsql AS $fn$
  DECLARE
    v_len int := jsonb_array_length(p_nodes);
    v_start int := -1;
    v_end int := -1;
    v_i int;
    v_node jsonb;
    v_text text;
    v_out jsonb := '[]'::jsonb;
  BEGIN
    FOR v_i IN 0 .. v_len - 1 LOOP
      v_node := p_nodes -> v_i;
      IF v_node ->> 'type' = 'heading' THEN
        SELECT coalesce(string_agg(elem ->> 'text', ''), '')
          INTO v_text
          FROM jsonb_array_elements(coalesce(v_node -> 'content', '[]'::jsonb)) AS elem;
        IF v_start = -1 AND v_text LIKE p_start_prefix || '%' THEN
          v_start := v_i;
        ELSIF v_start <> -1 AND v_end = -1 AND v_text LIKE p_end_prefix || '%' THEN
          v_end := v_i;
        END IF;
      END IF;
    END LOOP;

    IF v_start = -1 OR v_end = -1 OR v_end <= v_start THEN
      RAISE EXCEPTION 'Section markers not found: % -> %', p_start_prefix, p_end_prefix;
    END IF;

    FOR v_i IN 0 .. v_start - 1 LOOP
      v_out := v_out || jsonb_build_array(p_nodes -> v_i);
    END LOOP;
    v_out := v_out || p_new_nodes;
    FOR v_i IN v_end .. v_len - 1 LOOP
      v_out := v_out || jsonb_build_array(p_nodes -> v_i);
    END LOOP;

    RETURN v_out;
  END;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Deutsch (maßgeblich)
  -- ---------------------------------------------------------------------------
  SELECT id, content INTO v_page_id, v_doc
    FROM static_pages
   WHERE slug = 'datenschutz';

  IF v_page_id IS NULL THEN
    RAISE EXCEPTION 'static_pages row for datenschutz not found';
  END IF;

  v_updated := jsonb_set(
    v_doc,
    '{content}',
    pg_temp.replace_tiptap_section(
      pg_temp.replace_tiptap_section(
        pg_temp.replace_tiptap_section(
          v_doc -> 'content',
          '2.2 ', '2.3 ',
          '[
            {"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"2.2 Reichweitenmessung (Umami Analytics & interne Zählung)"}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Umami Analytics (EU-Datenregion, cookiefrei): "},{"type":"text","text":"Wir nutzen Umami Analytics der Umami Software, Inc. (28 Geary St, Suite 650 #243, San Francisco, CA 94105, USA) mit Speicherung der Analysedaten in der EU-Datenregion. Die Verarbeitung erfolgt auf Grundlage eines Auftragsverarbeitungsvertrags (DPA) einschließlich der EU-Standardvertragsklauseln (SCCs). Das Analyseskript und der Empfangsendpunkt werden als First-Party-Proxy über unsere eigene Domain ausgeliefert (/u/script.js, /u/api/send). Umami setzt keine Cookies, nutzt keinen Local Storage, speichert keine Klartext-IP-Adressen und führt kein Cross-Site-Tracking durch. Es werden ausschließlich aggregierte Nutzungsdaten erhoben (Seitenaufrufe, Referrer, Gerätetyp, Browser, Betriebssystem, Land sowie anonyme Interaktionsereignisse wie Podcast-Wiedergaben oder Klicks auf Unternehmensbewertungen)."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Interne First-Party-Zählung: "},{"type":"text","text":"Zusätzlich erfassen wir aggregierte Seitenaufrufe und Artikel-Interaktionen direkt auf unseren Servern (analytics_events). Zur Vermeidung von Doppelzählungen wird serverseitig ein einmaliger, nicht rückrechenbarer kryptografischer Hash aus IP-Adresse und User-Agent gebildet — ohne Speicherung von Klartext-IP-Adressen und ohne Cookies."}]},
            {"type":"paragraph","content":[{"type":"text","text":"Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse an einer datensparsamen statistischen Auswertung und Verbesserung unseres Angebots). Eine Einwilligung nach § 25 Abs. 1 TDDDG ist nicht erforderlich, da für die Reichweitenmessung keine Informationen auf Ihrem Endgerät gespeichert oder ausgelesen werden. Wir respektieren automatisch die Browser-Signale Do Not Track (DNT) und Global Privacy Control (GPC). Zudem können Sie der Reichweitenmessung jederzeit mit Wirkung für die Zukunft über den Opt-out-Schalter am Ende dieser Seite widersprechen (Art. 21 DSGVO)."}]}
          ]'::jsonb
        ),
        '3. ', '4. ',
        '[
          {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"3. Technisch notwendige Cookies und lokale Speicherung"}]},
          {"type":"paragraph","content":[{"type":"text","text":"Wir setzen keine Analyse- oder Marketing-Cookies ein. Daher ist kein Cookie-Consent-Banner erforderlich. Es werden ausschließlich technisch notwendige Speicherungen verwendet:"}]},
          {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_theme"},{"type":"text","text":" (Local Storage): speichert Ihre Auswahl zwischen hellem und dunklem Darstellungsmodus lokal auf Ihrem Gerät."}]},
          {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_locale"},{"type":"text","text":" (Cookie): merkt sich die von Ihnen gewählte Sprachversion der Website."}]},
          {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_subscribed"},{"type":"text","text":" (Cookie, Laufzeit 365 Tage): verhindert die erneute Anzeige des Newsletter-Hinweises nach erfolgter Anmeldung."}]},
          {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_analytics_optout, umami.disabled"},{"type":"text","text":" (Local Storage, nur bei aktivem Widerspruch): speichert Ihren Widerspruch gegen die anonyme Reichweitenmessung lokal auf Ihrem Gerät."}]},
          {"type":"paragraph","content":[{"type":"text","text":"Weitere technisch erforderliche Cookies und Local-Storage-Einträge für Kommentare und Take-Bewertungen sind in Abschnitt 7.4 aufgeführt. Rechtsgrundlage: § 25 Abs. 2 Nr. 2 TDDDG sowie Art. 6 Abs. 1 lit. f DSGVO (technischer Betrieb der Website bzw. Bereitstellung der von Ihnen gewählten Funktionen)."}]}
        ]'::jsonb
      ),
      '5. ', '6. ',
      '[
        {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"5. Hosting"}]},
        {"type":"paragraph","content":[{"type":"text","text":"Diese Website wird bei Vercel Inc. (340 S Lemon Ave #4133, Walnut, CA 91789, USA) gehostet. Vercel verarbeitet Daten gemäß den EU-Standardvertragsklauseln. Eine Webanalyse über Vercel Analytics findet nicht statt (siehe Abschnitt 2.2)."}]}
      ]'::jsonb
    )
  );

  UPDATE static_pages
     SET content = v_updated, updated_at = now()
   WHERE id = v_page_id;

  -- ---------------------------------------------------------------------------
  -- Englisch (en)
  -- ---------------------------------------------------------------------------
  SELECT content INTO v_doc
    FROM content_translations
   WHERE static_page_id = v_page_id AND language_code = 'en';

  IF v_doc IS NOT NULL THEN
    v_updated := jsonb_set(
      v_doc,
      '{content}',
      pg_temp.replace_tiptap_section(
        pg_temp.replace_tiptap_section(
          pg_temp.replace_tiptap_section(
            v_doc -> 'content',
            '2.2 ', '2.3 ',
            '[
              {"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"2.2 Usage Analytics (Umami Analytics & First-Party Counter)"}]},
              {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Umami Analytics (EU data region, cookie-free): "},{"type":"text","text":"We use Umami Analytics provided by Umami Software, Inc. (28 Geary St, Suite 650 #243, San Francisco, CA 94105, USA) with analytics data stored in the EU data region. Processing is governed by a Data Processing Addendum (DPA) incorporating EU Standard Contractual Clauses (SCCs). Both the script and the ingestion endpoint are served via a first-party proxy on our own domain (/u/script.js, /u/api/send). Umami sets no cookies, uses no local storage, stores no raw IP addresses, and performs no cross-site tracking. Only aggregated usage metrics are collected (page views, referrer, device type, browser, operating system, country, and anonymous interaction events such as podcast plays or company rating clicks)."}]},
              {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Internal First-Party Counter: "},{"type":"text","text":"In addition, we record aggregated page views and article interactions directly on our servers (analytics_events). To prevent double counting, a one-way, non-reversible cryptographic hash of IP address and user agent is computed server-side — without storing raw IP addresses or setting cookies."}]},
              {"type":"paragraph","content":[{"type":"text","text":"Legal basis: Art. 6(1)(f) GDPR (legitimate interest in privacy-friendly statistical evaluation and improvement of our service). No consent is required under Sec. 25(1) German TDDDG because no information is stored on or read from your device for analytics. We automatically honor Do Not Track (DNT) and Global Privacy Control (GPC) browser signals. You may also opt out at any time with effect for the future using the opt-out toggle at the bottom of this page (Art. 21 GDPR)."}]}
            ]'::jsonb
          ),
          '3. ', '4. ',
          '[
            {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"3. Strictly Necessary Cookies and Local Storage"}]},
            {"type":"paragraph","content":[{"type":"text","text":"We do not use analytics or marketing cookies. Consequently, no cookie consent banner is required. Only strictly necessary client-side storage entries are used:"}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_theme"},{"type":"text","text":" (Local Storage): stores your light/dark mode preference locally on your device."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_locale"},{"type":"text","text":" (Cookie): remembers your selected language version of the website."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_subscribed"},{"type":"text","text":" (Cookie, 365-day lifetime): prevents showing the newsletter prompt again after you subscribe."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_analytics_optout, umami.disabled"},{"type":"text","text":" (Local Storage, only set when you opt out): stores your objection to anonymous usage analytics locally on your device."}]},
            {"type":"paragraph","content":[{"type":"text","text":"Additional strictly necessary cookies and local storage entries for comments and Take ratings are listed in section 7.4. Legal basis: Sec. 25(2)(2) TDDDG and Art. 6(1)(f) GDPR (technical operation of the website and provision of features you requested)."}]}
          ]'::jsonb
        ),
        '5. ', '6. ',
        '[
          {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"5. Hosting"}]},
          {"type":"paragraph","content":[{"type":"text","text":"This website is hosted by Vercel Inc. (340 S Lemon Ave #4133, Walnut, CA 91789, USA). Vercel processes data in accordance with EU Standard Contractual Clauses. Web analytics via Vercel Analytics are no longer used (see section 2.2)."}]}
        ]'::jsonb
      )
    );

    UPDATE content_translations
       SET content = v_updated, updated_at = now()
     WHERE static_page_id = v_page_id AND language_code = 'en';
  END IF;

  -- ---------------------------------------------------------------------------
  -- Französisch (fr)
  -- ---------------------------------------------------------------------------
  SELECT content INTO v_doc
    FROM content_translations
   WHERE static_page_id = v_page_id AND language_code = 'fr';

  IF v_doc IS NOT NULL THEN
    v_updated := jsonb_set(
      v_doc,
      '{content}',
      pg_temp.replace_tiptap_section(
        pg_temp.replace_tiptap_section(
          pg_temp.replace_tiptap_section(
            v_doc -> 'content',
            '2.2 ', '2.3 ',
            '[
              {"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"2.2 Mesure d''audience (Umami Analytics & compteur interne)"}]},
              {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Umami Analytics (région UE, sans cookies) : "},{"type":"text","text":"Nous utilisons Umami Analytics fourni par Umami Software, Inc. (28 Geary St, Suite 650 #243, San Francisco, CA 94105, États-Unis) avec stockage des données d''analyse dans la région de données de l''UE. Le traitement est encadré par un accord de sous-traitance (DPA) incluant les clauses contractuelles types de l''UE (SCC). Le script et le point de collecte sont servis via un proxy propriétaire sur notre propre domaine (/u/script.js, /u/api/send). Umami ne dépose aucun cookie, n''utilise pas le Local Storage, ne conserve pas d''adresse IP en clair et n''effectue aucun suivi inter-sites. Seules des métriques agrégées sont collectées (pages vues, référent, type d''appareil, navigateur, système d''exploitation, pays et événements anonymes tels que la lecture de podcasts ou les clics sur des évaluations)."}]},
              {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Compteur interne propriétaire : "},{"type":"text","text":"Nous enregistrons également des statistiques agrégées de pages vues et d''interactions directement sur nos serveurs (analytics_events). Afin d''éviter les doubles comptages, une empreinte cryptographique à sens unique de l''adresse IP et de l''agent utilisateur est calculée côté serveur — sans stockage d''adresse IP en clair ni cookies."}]},
              {"type":"paragraph","content":[{"type":"text","text":"Base juridique : Art. 6, par. 1, point f) du RGPD (intérêt légitime à une mesure statistique respectueuse de la vie privée et à l''amélioration de notre service). Aucun consentement n''est requis au titre de l''art. 25, par. 1 du TDDDG allemand, car aucune donnée n''est stockée ou lue sur votre appareil à des fins d''analyse. Nous respectons automatiquement les signaux Do Not Track (DNT) et Global Privacy Control (GPC). Vous pouvez également vous opposer à tout moment à la mesure d''audience via le bouton d''opposition situé en bas de cette page (art. 21 RGPD)."}]}
            ]'::jsonb
          ),
          '3. ', '4. ',
          '[
            {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"3. Cookies strictement nécessaires et stockage local"}]},
            {"type":"paragraph","content":[{"type":"text","text":"Nous n''utilisons aucun cookie d''analyse ou de marketing. Par conséquent, aucun bandeau de consentement aux cookies n''est requis. Seuls les éléments strictement nécessaires suivants sont utilisés :"}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_theme"},{"type":"text","text":" (Local Storage) : mémorise votre choix de thème clair/sombre localement sur votre appareil."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_locale"},{"type":"text","text":" (Cookie) : mémorise la langue choisie pour le site."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_subscribed"},{"type":"text","text":" (Cookie, durée de 365 jours) : évite de réafficher l''invite de newsletter après votre inscription."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_analytics_optout, umami.disabled"},{"type":"text","text":" (Local Storage, uniquement en cas d''opposition) : enregistre localement votre opposition à la mesure d''audience anonyme."}]},
            {"type":"paragraph","content":[{"type":"text","text":"Des cookies strictement nécessaires supplémentaires peuvent être utilisés pour les commentaires et les évaluations (détails dans la version allemande et anglaise, section 7.4). Base juridique : art. 25, par. 2, n° 2 du TDDDG et art. 6, par. 1, point f) du RGPD."}]}
          ]'::jsonb
        ),
        '5. ', '6. ',
        '[
          {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"5. Hébergement"}]},
          {"type":"paragraph","content":[{"type":"text","text":"Ce site web est hébergé par Vercel Inc. (340 S Lemon Ave #4133, Walnut, CA 91789, USA). Vercel traite les données conformément aux clauses contractuelles types de l''UE. Aucune analyse d''audience via Vercel Analytics n''est utilisée (voir section 2.2)."}]}
        ]'::jsonb
      )
    );

    UPDATE content_translations
       SET content = v_updated, updated_at = now()
     WHERE static_page_id = v_page_id AND language_code = 'fr';
  END IF;

  -- ---------------------------------------------------------------------------
  -- Tschechisch (cs)
  -- ---------------------------------------------------------------------------
  SELECT content INTO v_doc
    FROM content_translations
   WHERE static_page_id = v_page_id AND language_code = 'cs';

  IF v_doc IS NOT NULL THEN
    v_updated := jsonb_set(
      v_doc,
      '{content}',
      pg_temp.replace_tiptap_section(
        pg_temp.replace_tiptap_section(
          pg_temp.replace_tiptap_section(
            v_doc -> 'content',
            '2.2 ', '2.3 ',
            '[
              {"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"2.2 Měření návštěvnosti (Umami Analytics a interní měření)"}]},
              {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Umami Analytics (datová oblast EU, bez cookies): "},{"type":"text","text":"Používáme Umami Analytics od společnosti Umami Software, Inc. (28 Geary St, Suite 650 #243, San Francisco, CA 94105, USA) s ukládáním analytických dat v datové oblasti EU. Zpracování se řídí smlouvou o zpracování osobních údajů (DPA) včetně standardních smluvních doložek EU (SCC). Skript i koncový bod pro sběr dat jsou poskytovány jako first-party proxy přes naši vlastní doménu (/u/script.js, /u/api/send). Umami nepoužívá žádné cookies ani Local Storage, neukládá IP adresy v čitelné podobě a neprovádí sledování napříč weby. Shromažďují se pouze agregované statistiky (zobrazení stránek, odkazující stránky, typ zařízení, prohlížeč, operační systém, země a anonymní interakce, jako je přehrávání podcastů nebo kliknutí na hodnocení firem)."}]},
              {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Interní first-party měření: "},{"type":"text","text":"Kromě toho zaznamenáváme agregovaná zobrazení stránek a interakce přímo na našich serverech (analytics_events). Pro zamezení duplicitního počítání se na straně serveru vytváří jednosměrný, nevratný kryptografický hash z IP adresy a identifikátoru prohlížeče — bez ukládání IP adres v čitelné podobě a bez cookies."}]},
              {"type":"paragraph","content":[{"type":"text","text":"Právní základ: Čl. 6 odst. 1 písm. f) GDPR (oprávněný zájem na statistickém vyhodnocování šetrném k soukromí a zlepšování naší služby). Souhlas podle § 25 odst. 1 německého TDDDG není vyžadován, protože se pro analytiku na vašem zařízení neukládají ani nečtou žádné informace. Automaticky respektujeme signály Do Not Track (DNT) a Global Privacy Control (GPC). Proti měření návštěvnosti můžete také kdykoli vznést námitku pomocí přepínače opt-out na konci této stránky (čl. 21 GDPR)."}]}
            ]'::jsonb
          ),
          '3. ', '4. ',
          '[
            {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"3. Technicky nezbytné cookies a místní úložiště"}]},
            {"type":"paragraph","content":[{"type":"text","text":"Nepoužíváme žádné analytické ani marketingové cookies. Proto není vyžadována lišta pro souhlas s cookies. Používají se pouze následující technicky nezbytné záznamy:"}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_theme"},{"type":"text","text":" (Local Storage): ukládá volbu světlého/tmavého režimu lokálně ve vašem zařízení."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_locale"},{"type":"text","text":" (Cookie): pamatuje si zvolenou jazykovou verzi webu."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_subscribed"},{"type":"text","text":" (Cookie, platnost 365 dní): zabraňuje opakovanému zobrazení výzvy k odběru newsletteru po přihlášení."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_analytics_optout, umami.disabled"},{"type":"text","text":" (Local Storage, pouze při aktivní námitce): ukládá vaši námitku proti anonymnímu měření návštěvnosti lokálně ve vašem zařízení."}]},
            {"type":"paragraph","content":[{"type":"text","text":"Další technicky nezbytné cookies pro komentáře a hodnocení jsou uvedeny v německé a anglické verzi v bodě 7.4. Právní základ: § 25 odst. 2 č. 2 TDDDG a čl. 6 odst. 1 písm. f) GDPR."}]}
          ]'::jsonb
        ),
        '5. ', '6. ',
        '[
          {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"5. Hosting"}]},
          {"type":"paragraph","content":[{"type":"text","text":"Tyto webové stránky jsou hostovány u společnosti Vercel Inc. (340 S Lemon Ave #4133, Walnut, CA 91789, USA). Společnost Vercel zpracovává údaje v souladu se standardními smluvními doložkami EU. Webová analytika prostřednictvím Vercel Analytics již není používána (viz bod 2.2)."}]}
        ]'::jsonb
      )
    );

    UPDATE content_translations
       SET content = v_updated, updated_at = now()
     WHERE static_page_id = v_page_id AND language_code = 'cs';
  END IF;

  -- ---------------------------------------------------------------------------
  -- Plattdeutsch (nds)
  -- ---------------------------------------------------------------------------
  SELECT content INTO v_doc
    FROM content_translations
   WHERE static_page_id = v_page_id AND language_code = 'nds';

  IF v_doc IS NOT NULL THEN
    v_updated := jsonb_set(
      v_doc,
      '{content}',
      pg_temp.replace_tiptap_section(
        pg_temp.replace_tiptap_section(
          pg_temp.replace_tiptap_section(
            v_doc -> 'content',
            '2.2 ', '2.3 ',
            '[
              {"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"2.2 Besökerstatistik (Umami Analytics & interne Tellen)"}]},
              {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Umami Analytics (EU-Datenregion, ahn Cookies): "},{"type":"text","text":"Wi bruken Umami Analytics vun Umami Software, Inc. (28 Geary St, Suite 650 #243, San Francisco, CA 94105, USA), un de Daten warrt in de EU-Datenregion spiekert. Grundlaag is en Opdragsverarbeidungsverdrag (DPA) mit EU-Standardverdragsklauseln (SCCs). Skript un Empfangsendpunkt loopt as First-Party-Proxy över uns egen Domain (/u/script.js, /u/api/send). Umami sett keen Cookies, bruukt keen Local Storage, spiekert keen Klartext-IP-Adressen un maakt keen Cross-Site-Tracking. Bloots tosamenfaatte Tallen warrt sammelt (Siedenoprope, Referrer, Reedschoptyp, Browser, Bedriefssystem, Land un anonyme Klicks as Podcast-Afspelen oder Ünnernehmensbewerten)."}]},
              {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"Interne First-Party-Tellen: "},{"type":"text","text":"Dorto tellt wi tosamenfaatte Siedenoprope un Interakschonen direkt op uns Servers (analytics_events). Üm nich dubbelt to tellen, warrt op den Server en eenmaals, nich trüchrekend kryptograafschen Hash ut IP-Adress un User-Agent billt — ahn Klartext-IP un ahn Cookies."}]},
              {"type":"paragraph","content":[{"type":"text","text":"Rechtsgrundlaag: Art. 6 Afs. 1 lit. f DSGVO (rechtmatig Intress an en datensporige Statistik un dat Verbetern vun uns Anbott). En Verlööf na § 25 Afs. 1 TDDDG is nich nödig, wiel nix op dien Reedschop spiekert oder utleest warrt. Wi respektiert automaatsch Do Not Track (DNT) un Global Privacy Control (GPC). Bito kannst du ünner an dat Enn vun disse Sied jümmer wedderspreken (Opt-out-Schalter, Art. 21 DSGVO)."}]}
            ]'::jsonb
          ),
          '3. ', '4. ',
          '[
            {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"3. Technisch nödige Cookies un lokaal Spiekern"}]},
            {"type":"paragraph","content":[{"type":"text","text":"Wi bruken keen Analyse- oder Marketing-Cookies. Dorüm is keen Cookie-Consent-Banner nödig. Bloots technisch nödige Indräg warrt spiekert:"}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_theme"},{"type":"text","text":" (Local Storage): spiekert dien Utwahl twüschen hellen un düüstern Modus lokaal op dien Reedschop."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_locale"},{"type":"text","text":" (Cookie): markt sik de wählte Spraakversion vun de Websteed."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_subscribed"},{"type":"text","text":" (Cookie, 365 Daag): sorgt dorför, dat de Rundbreef-Henwies na de Anmellen nich noch mal opduckt."}]},
            {"type":"paragraph","content":[{"type":"text","marks":[{"type":"bold"}],"text":"synthszr_analytics_optout, umami.disabled"},{"type":"text","text":" (Local Storage, bloots bi aktiven Wedderspröök): spiekert dien Wedderspröök gegen de anonyme Besökerstatistik lokaal op dien Reedschop."}]},
            {"type":"paragraph","content":[{"type":"text","text":"Noch mehr technisch nödige Cookies för Kommentaren un Take-Bewerten staht in de düütsche un engelsche Version ünner 7.4. Rechtsgrundlaag: § 25 Afs. 2 Nr. 2 TDDDG un Art. 6 Afs. 1 lit. f DSGVO."}]}
          ]'::jsonb
        ),
        '5. ', '6. ',
        '[
          {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"5. Hosting"}]},
          {"type":"paragraph","content":[{"type":"text","text":"Disse Websteed warrt bi Vercel Inc. (340 S Lemon Ave #4133, Walnut, CA 91789, USA) hostet. Vercel verarbeidt de Daten na de EU-Standardverdragsklauseln. En Webanalyse över Vercel Analytics gifft dat nich mehr (kiek Afsnitt 2.2)."}]}
        ]'::jsonb
      )
    );

    UPDATE content_translations
       SET content = v_updated, updated_at = now()
     WHERE static_page_id = v_page_id AND language_code = 'nds';
  END IF;
END $$;
