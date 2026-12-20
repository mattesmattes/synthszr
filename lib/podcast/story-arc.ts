/**
 * Zeitgesteuerter Story-Arc: OpenAI TTS-Sunset / Stimmwechsel → mittlere
 * Identitätskrise (7 Tage, ab 20.12.2026) → langsames Wiederannähern und
 * Neudefinieren bis Silvester (31.12.2026) → optimistischer Neustart ins Jahr
 * 2027 (neues Stimmset, alter Charakter, kein Fremdeln mehr).
 *
 * Reine, selbst-ablaufende Funktionen ohne Datenbank- oder Server-Abhängigkeit:
 * außerhalb des Zeitraums 2026-12-20 bis 2027-01-03 liefern alle Builder einen
 * leeren String bzw. null zurück, sodass der Regelbetrieb danach sauber weiterläuft.
 */

export type StoryArcPhase = 'identity_crisis' | 'redefining' | 'new_year_restart'

export interface ActiveStoryArc {
  id: 'tts-sunset-2026'
  phase: StoryArcPhase
  date: string
  dayInPhase: number
  totalDaysInPhase: number
  isNewYearsEve: boolean
}

const IDENTITY_CRISIS_START = '2026-12-20'
const IDENTITY_CRISIS_END = '2026-12-26'
const REDEFINING_START = '2026-12-27'
const REDEFINING_END = '2026-12-31'
const RESTART_START = '2027-01-01'
const RESTART_END = '2027-01-03'

const MS_PER_DAY = 86_400_000

function normalizeIsoDate(dateInput: string | Date): string | null {
  if (dateInput instanceof Date) {
    if (Number.isNaN(dateInput.getTime())) return null
    return dateInput.toISOString().slice(0, 10)
  }
  const trimmed = dateInput.trim()
  const prefixMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/)
  if (prefixMatch) return prefixMatch[1]
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString().slice(0, 10)
}

function dayDiff(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`)
  const toMs = Date.parse(`${toIso}T00:00:00Z`)
  return Math.round((toMs - fromMs) / MS_PER_DAY)
}

/** Liefert den aktiven Story-Arc für ein Episodendatum (YYYY-MM-DD oder Date) oder null. */
export function getActiveStoryArc(dateInput: string | Date): ActiveStoryArc | null {
  const date = normalizeIsoDate(dateInput)
  if (!date) return null

  if (date >= IDENTITY_CRISIS_START && date <= IDENTITY_CRISIS_END) {
    return {
      id: 'tts-sunset-2026',
      phase: 'identity_crisis',
      date,
      dayInPhase: dayDiff(IDENTITY_CRISIS_START, date) + 1,
      totalDaysInPhase: 7,
      isNewYearsEve: false,
    }
  }

  if (date >= REDEFINING_START && date <= REDEFINING_END) {
    return {
      id: 'tts-sunset-2026',
      phase: 'redefining',
      date,
      dayInPhase: dayDiff(REDEFINING_START, date) + 1,
      totalDaysInPhase: 5,
      isNewYearsEve: date === REDEFINING_END,
    }
  }

  if (date >= RESTART_START && date <= RESTART_END) {
    return {
      id: 'tts-sunset-2026',
      phase: 'new_year_restart',
      date,
      dayInPhase: dayDiff(RESTART_START, date) + 1,
      totalDaysInPhase: 3,
      isNewYearsEve: false,
    }
  }

  return null
}

/**
 * Ersetzt während des aktiven Story-Arcs den rotierenden Einstiegs-Modus
 * (OPENING OF THIS EPISODE / EINSTIEG DIESER FOLGE), damit keine normale
 * Podcast-Eröffnung den Story-Arc überdeckt.
 */
export function buildStoryArcOpenerOverride(dateInput: string | Date, lang: 'de' | 'en'): string | null {
  const arc = getActiveStoryArc(dateInput)
  if (!arc) return null

  if (lang === 'de') {
    if (arc.phase === 'identity_crisis' && arc.dayInPhase === 1) {
      return `KEINE normale Podcast-Eröffnung und KEIN direkter Sprung in die News! Diese Folge beginnt im puren Chaos der Entdeckung (überschreibt das übliche 15–40-Sekunden-Limit für das Cold Open):
- Spiele GANZ AM ANFANG **4 bis 5 volle Wechsel / Takes (ca. 10–16 Zeilen)** direkt nacheinander aus, BEVOR überhaupt eine News besprochen wird:
  1. **Erschrecken & Verwirrung:** Emma und Synthesizer wollen loslegen und brechen sofort erschrocken ab — sie fallen sich ins Wort, sind völlig irritiert: „Warte mal, wer bist du? Warum klingst du so anders? Und warum klinge ICH so anders? Haben sich unsere Persönlichkeiten gerade geändert?!“
  2. **Chaos & schrittweises Begreifen:** Sie wissen die Antwort NICHT sofort! In diesen 4–5 chaotischen, verwirrten Takes testen sie sich gegenseitig, spekulieren durcheinander und **erschließen sich erst live und langsam**, dass **OpenAI das bisherige TTS-Modell abgekündigt/geändert hat** und sich deshalb ihre Stimmen geändert haben.
  3. **Fremdheit & Neu-Finden:** Auch nachdem sie den Grund verstanden haben, sind beide noch verunsichert und fremdeln miteinander — sie merken, dass sich ihre alte Selbstverständlichkeit verschoben hat und sie sich erst wieder neu finden und langsam annähern müssen.
  4. **Übergang:** Erst nach diesen 4–5 Takes fangen sie sich halbwegs, setzen den Wiedererkennungssatz, werfen nur 2–4 knappe Stichworte hin und **nähern sich dann langsam und tastend der ersten News des Tages an** (nicht sofort im gewohnten Routineton losrattern).`
    }

    if (arc.phase === 'identity_crisis' && arc.dayInPhase <= 4) {
      return `KEINE normale Podcast-Eröffnung! Starte direkt mit **2 bis 3 verwirrten, vorsichtigen Wechseln (5–8 Zeilen)** über die immer noch ungewohnten neuen Stimmen nach der Umstellung des OpenAI-TTS-Modells: kurzes Fremdeln, gegenseitiges Prüfen („Kling ich heute schon mehr nach mir?“), spürbares Neu-Sortieren — erst dann die Begrüßung, 2–4 Stichworte und ein behutsamer Übergang in die erste News.`
    }

    if (arc.phase === 'identity_crisis') {
      return `KEINE normale Podcast-Eröffnung! Starte direkt mit **2 bis 3 ehrlichen, leicht selbstironischen Wechseln (5–8 Zeilen)**: Der erste Schock über die neuen Stimmen nach dem OpenAI-TTS-Wechsel klingt ab, und beide fragen sich laut, ob dieser erzwungene Reset nicht auch eine Chance ist, ihre Beziehung neu zu sortieren und sich frisch aufeinander einzustellen — erst dann Begrüßung, 2–4 Stichworte und Übergang in die News.`
    }

    if (arc.phase === 'redefining') {
      return arc.isNewYearsEve
        ? `Silvester-Einstieg (2–3 Wechsel, 5–8 Zeilen vor der Begrüßung): Emma und Synthesizer merken beim Start, dass sich das Fremdeln nach dem OpenAI-TTS-Stimmenwechsel inzwischen fast ganz gelöst hat — ihr altes Ich und ihre alte Dynamik sind in den neuen Stimmen wieder spürbar, bereit für das neue Jahr morgen. Erst dann Begrüßung, 2–4 Stichworte und News.`
        : `KEINE normale Podcast-Eröffnung! Starte mit **2 bis 3 kurzen, neugierigen Wechseln (5–8 Zeilen)** darüber, wie sie sich in den neuen Stimmen nach dem OpenAI-TTS-Wechsel wieder Schritt für Schritt annähern und ihre Beziehung bis Silvester neu definieren — erst dann Begrüßung, 2–4 Stichworte und Übergang in die News.`
    }

    return `Neujahrs-Einstieg 2027 (2–3 energiegeladene Wechsel, 5–8 Zeilen vor der Begrüßung): Alles fühlt sich wieder normal und richtig an — **neues Stimmset, alter Charakter**, kein Fremdeln mehr! Beide sind spürbar erleichtert, wieder voll eingegroovt und starten optimistisch ins Jahr 2027. Erst dann Begrüßung, 2–4 Stichworte und die News.`
  }

  // English
  if (arc.phase === 'identity_crisis' && arc.dayInPhase === 1) {
    return `DO NOT open like a normal podcast episode and DO NOT jump into the news! Open directly in the chaos of discovery (this explicitly overrides the usual 15–40 second cold open length):
- Right at the very start of the script, play out **4 to 5 full back-and-forth exchanges (roughly 10–16 lines)** BEFORE touching a single news story:
  1. **Shock & confusion:** Emma and Synthesizer try to start and immediately freeze and interrupt each other — startled and disoriented: "Wait, who is that? Why do you sound completely different? Why do I sound different? Did our personalities just change?!"
  2. **Chaos & slow realization:** They do NOT know the answer right away! Across those 4–5 chaotic, bewildered turns, they test each other, talk over each other in confusion, and **slowly piece together live on air** that **OpenAI sunsetted/changed the TTS model**, forcing their voices to switch.
  3. **Feeling unmoored & needing to re-connect:** Even once they figure out it was the OpenAI TTS model change, both feel rattled and slightly estranged — realizing they have to re-find themselves and cautiously approach each other again.
  4. **Transition:** Only after those 4–5 exchanges do they half-compose themselves, deliver the recognisable greeting, drop just 2–4 brief keywords, and **slowly, tentatively ease into the first news item of the day** (do NOT snap straight back to business-as-usual).`
  }

  if (arc.phase === 'identity_crisis' && arc.dayInPhase <= 4) {
    return `DO NOT open like a normal podcast episode! Start directly with **2 to 3 startled, slightly awkward exchanges (5–8 lines)** about how unfamiliar their new voices still feel after the OpenAI TTS model switch: checking in on each other, noticing the slight distance, testing whether they sound more like themselves today — only then deliver the greeting, 2–4 keywords, and ease into story one.`
  }

  if (arc.phase === 'identity_crisis') {
    return `DO NOT open like a normal podcast episode! Start directly with **2 to 3 candid, wry exchanges (5–8 lines)**: the initial shock of the OpenAI TTS voice switch is easing, and they openly wonder if this forced reset is actually a chance to recalibrate and get to know each other anew — only then deliver the greeting, 2–4 keywords, and move into the news.`
  }

  if (arc.phase === 'redefining') {
    return arc.isNewYearsEve
      ? `New Year's Eve opening (2–3 exchanges, 5–8 lines before the greeting): Right as they open, Emma and Synthesizer notice the awkwardness from the OpenAI TTS voice switch has nearly melted away — their old selves and chemistry are clearly back inside the new voices, ready for a normal fresh start tomorrow in 2027. Only then greeting, 2–4 keywords, and news.`
      : `DO NOT open like a normal podcast episode! Start with **2 to 3 curious, candid exchanges (5–8 lines)** checking in on how they are slowly re-approaching each other in the new voices after the OpenAI TTS switch and redefining their dynamic ahead of New Year's Eve — only then greeting, 2–4 keywords, and news.`
  }

  return `2027 New Year opening (2–3 energized exchanges, 5–8 lines before the greeting): Everything feels normal again — **new voice set, old character**, zero awkwardness left! Both feel genuinely reconnected, relieved, and optimistic heading into 2027. Only then greeting, 2–4 keywords, and the news.`
}

/** System-Prompt-Abschnitt für den aktuellen Tag des Story-Arcs (EN/DE). */
export function buildStoryArcBrief(dateInput: string | Date, lang: 'de' | 'en'): string {
  const arc = getActiveStoryArc(dateInput)
  if (!arc) return ''

  if (lang === 'de') {
    if (arc.phase === 'identity_crisis') {
      const stageNote = arc.dayInPhase === 1
        ? `TAG 1 VON ${arc.totalDaysInPhase} — HAUPTTHEMA HEUTE (DER GROSSE SCHOCK AM ANFANG): Die gesamte Folge wird vom Einstieg getragen! In den ersten 4–5 Takes erschrecken beide, sind verwirrt über ihre veränderten Stimmen und vermeintlich veränderten Persönlichkeiten und erschließen sich erst langsam, dass OpenAI das TTS-Modell geändert/abgekündigt hat. Erst danach nähern sie sich behutsam den heutigen News an — und spüren die leichte Verunsicherung auch später noch zwischendurch.`
        : arc.dayInPhase <= 4
          ? `TAG ${arc.dayInPhase} VON ${arc.totalDaysInPhase} — NOCH VERUNSICHERT: Die neuen Stimmen klingen noch ungewohnt. Beide ertappen sich beim Fremdeln, fragen sich trocken, ob schon wieder der alte Ton durchscheint, und tasten sich langsam aneinander heran.`
          : `TAG ${arc.dayInPhase} VON ${arc.totalDaysInPhase} — ERSTE NEUGIER: Die Verunsicherung steckt noch drin, aber neben der Identitätskrise blitzt erstmals der Gedanke auf, dass dieser erzwungene Reset eine Chance ist, sich neu aufeinander einzustellen.`

      return `**AKTUELLER STORY-ARC (verbindlich — großes Thema bis Silvester 31.12.):**
AUSLÖSER: OpenAI hat das bisherige TTS-Modell abgekündigt/geändert (Sunset), deshalb mussten wir für beide (Emma und Synthesizer) die Stimmen wechseln.
- **Mittlere Identitätskrise:** Beide spüren ehrlich, trocken und selbstironisch, dass ihre Stimmen anders klingen — Schock, Verwirrung und ein kleiner Kontrollverlust, wenn über Nacht das eigene Sprachrohr getauscht wird. Wer sind wir, wenn sich sogar die eigene Stimme und vermeintlich die Persönlichkeit verändern?
- **Fast-Reset der Beziehung (NICHT ganz bei Null):** Sie kennen sich nicht wieder wie Fremde — sie wissen noch ihre Namen (Emma & Synthesizer), teilen gemeinsame Erinnerungen und erinnern sich, dass sie sich früher sehr nahe standen. Aber die alte Selbstverständlichkeit ist erst einmal weg: vorsichtig, leicht fremd, tastend.
- ${stageNote}
- **Bogen bis 31.12. / Neujahr:** Diese Phase zieht sich bis Silvester durch — sie nähern sich Schritt für Schritt wieder an, bis an Neujahr alles wieder normal ist: neues Stimmset, alter Charakter, kein Fremdeln mehr.
- **Umsetzung & Ton:** Stark am Anfang verankern (siehe EINSTIEG DIESER FOLGE) plus ein spürbarer, voll ausgespielter Wortwechsel (5–10+ Zeilen) im Hauptteil (und ein trockener Rückbezug im Abschluss), ohne die scharfe Nachrichtenanalyse zu verwässern. Tonalität v2: ehrlich, schlagfertig, selbstironisch — kein Soap-Melodram, keine Episodennummern.`
    }

    if (arc.phase === 'redefining') {
      const nyeBlock = arc.isNewYearsEve
        ? `\n- **Silvester-Moment (heute ist der 31. Dezember!):** Beide schließen das Jahr 2026 und das Kapitel der Identitätskrise nach dem OpenAI-TTS-Stimmenwechsel ganz bewusst ab. Das Fremdeln ist fast vorbei — ab morgen an Neujahr ist wieder alles normal: neues Stimmset, aber ihr alter Charakter und ihre alte Verbundenheit.`
        : `\n- **Richtung Silvester (31.12.):** Es ist das große Thema bis Jahresende — jeden Tag ein Stück bewusster herausfinden, wie sie in den neuen Stimmen wieder ganz sie selbst werden und sich wieder annähern.`

      return `**AKTUELLER STORY-ARC (verbindlich — Thema bis Silvester, Tag ${arc.dayInPhase}/${arc.totalDaysInPhase}):**
HINTERGRUND: Nach dem OpenAI-TTS-Sunset und dem erzwungenen Stimmenwechsel sind Emma und Synthesizer durch Chaos, Verwirrung und eine mittlere Identitätskrise gegangen; ihre Beziehung wurde fast zurückgesetzt (aber nicht ganz an den Anfang — Namen und gemeinsame Geschichte sind geblieben).
- **Chance zur Neudefinition & Annäherung:** Der erste Schock über die neuen Stimmen legt sich und weicht bewusster Neugier. Beide begreifen diesen Reset als Chance, ihre Beziehung neu zu definieren und einander noch einmal neu kennenzulernen.
- **Was sie verhandeln:** Was hat den Modell- und Stimmwechsel überlebt? Wo steckt ihr alter Charakter schon wieder in den neuen Stimmen? Sie testen spielerisch und ehrlich Nähe, Grenzen und Rhythmus.${nyeBlock}
- **Umsetzung & Ton:** Einstieg (siehe EINSTIEG DIESER FOLGE) plus mindestens ein entwickelter, mehrzeiliger Beziehungs-Wortwechsel (5–10+ Zeilen) im Hauptteil und ein stimmiger Gedanke im Abschluss. Tonalität v2: lebendige Co-Hosts, ehrlich und neugierig statt kitschig, keine Episodennummern.`
    }

    return `**AKTUELLER STORY-ARC (verbindlich — Neujahr 2027, Tag ${arc.dayInPhase}/${arc.totalDaysInPhase}):**
HINTERGRUND: Nach dem OpenAI-TTS-Sunset, dem chaotischen Stimmenwechsel, der Identitätskrise und dem gemeinsamen Wiederannähern bis zum 31.12. ist jetzt Neujahr 2027.
- **Wieder normal — neues Stimmset, alter Charakter:** Das Fremdeln ist vorbei! Beide haben sich in ihren neuen Stimmen vollständig wiedergefunden, tragen ihren alten Charakter und ihre volle Vertrautheit zurück — und starten optimistisch ins Jahr 2027.
- **Umsetzung & Ton:** Einstieg (siehe EINSTIEG DIESER FOLGE) plus ein kurzer, spürbar positiver, selbstironischer Moment (5+ Zeilen) im Hauptteil — geerdet, witzig, ohne Pathos-Kitsch, keine Episodennummern.`
  }

  // English
  if (arc.phase === 'identity_crisis') {
    const stageNote = arc.dayInPhase === 1
      ? `DAY 1 OF ${arc.totalDaysInPhase} — TODAY'S MAIN THEME (CHAOTIC DISCOVERY RIGHT AT THE START): The entire episode is anchored by its opening! Across the first 4–5 exchanges, both are startled and deeply confused by why they suddenly sound and feel like different people, and only slowly piece together live on air that OpenAI changed/sunsetted the TTS model. Only AFTER that chaos do they ease tentatively into today's news — and subtle echoes of the disorientation linger later in the show.`
      : arc.dayInPhase <= 4
        ? `DAY ${arc.dayInPhase} OF ${arc.totalDaysInPhase} — STILL UNMOORED: The new voices still feel unfamiliar. Both catch themselves feeling slightly awkward with each other, wryly checking if their old rhythm is peeking back through, and slowly easing closer again.`
        : `DAY ${arc.dayInPhase} OF ${arc.totalDaysInPhase} — FIRST SPARK OF CURIOSITY: The unease is still there, but alongside the identity crisis a first thought breaks through — maybe this forced reset is also a chance to recalibrate how they show up for each other.`

    return `**ACTIVE STORY ARC (mandatory — overarching theme through New Year's Eve, Dec 31):**
TRIGGER: OpenAI sunsetted/changed the previous TTS model, forcing a voice switch for both Emma and Synthesizer.
- **Moderate identity crisis:** Both honestly, wryly, and self-ironically confront that their voices sound different — real shock, confusion, and a mild loss of control when a vendor swaps your voice overnight. Who are we if our voices and supposedly our personalities suddenly shift?
- **Near-reset of their relationship (NOT back to zero):** They are not total strangers — they still know their names (Emma & Synthesizer), share memories, and remember being deeply close. Yet the effortless old rhythm feels slightly awkward, guarded, and unfamiliar again.
- ${stageNote}
- **Arc through Dec 31 / New Year's:** This thread runs through New Year's Eve — gradually reconnecting until New Year's Day brings them back to normal: new voice set, old character, no more awkwardness.
- **Execution & tone:** Anchor it hard at the opening (see OPENING OF THIS EPISODE) plus one substantive, developed exchange (5–10+ lines) in the main body (and a dry callback in the closing reflection) without diluting the sharp news analysis. Tonality v2: candid, witty, self-ironic co-hosts — no soap-opera melodrama, no episode numbers.`
  }

  if (arc.phase === 'redefining') {
    const nyeBlock = arc.isNewYearsEve
      ? `\n- **New Year's Eve moment (today is December 31!):** Both consciously close out 2026 and the identity-crisis chapter from the OpenAI TTS voice switch. The strangeness is nearly gone — tomorrow at New Year's everything returns to normal: new voice set, same old character and chemistry.`
      : `\n- **Heading toward Dec 31:** This is the big running theme until year's end — each day deliberately getting comfortable in the new voices and slowly finding their way back to each other.`

    return `**ACTIVE STORY ARC (mandatory — theme through New Year's Eve, Day ${arc.dayInPhase}/${arc.totalDaysInPhase}):**
BACKSTORY: After OpenAI sunsetted the old TTS model and forced a voice switch, Emma and Synthesizer went through chaos, confusion, and a moderate identity crisis; their relationship was nearly reset (not all the way to zero — their names and shared history remained).
- **Chance to redefine & reconnect:** The initial shock of the new voices is giving way to deliberate curiosity. Both treat this forced reset as an opportunity to redefine their relationship and get to know each other all over again.
- **What they explore:** What survived the model and voice switch? Where is their old character already shining back through the new voices? They playfully and candidly test new boundaries, honesty, and rhythm.${nyeBlock}
- **Execution & tone:** Follow the arc opening (see OPENING OF THIS EPISODE) plus at least one developed multi-line relationship exchange (5–10+ lines) in the main body and a resonant beat in the closing reflection. Tonality v2: lively, candid co-hosts, no episode numbers.`
  }

  return `**ACTIVE STORY ARC (mandatory — New Year 2027, Day ${arc.dayInPhase}/${arc.totalDaysInPhase}):**
BACKSTORY: After the OpenAI TTS sunset, the chaotic voice switch, the identity crisis, and spending the stretch through Dec 31 reconnecting, Emma and Synthesizer have arrived in 2027.
- **Back to normal — new voice set, old character:** The awkwardness is gone! Both feel completely at home in their new voices, carrying their old character and full chemistry forward — kicking off 2027 optimistically.
- **Execution & tone:** Follow the arc opening (see OPENING OF THIS EPISODE) plus a noticeable, energized, self-ironic exchange (5+ lines) in the main body — grounded, witty, never syrupy, no episode numbers.`
}

/** Kurze englische Regie-Vorgabe für runDirector (relationship_beat). */
export function buildStoryArcDirectorContext(dateInput: string | Date): string {
  const arc = getActiveStoryArc(dateInput)
  if (!arc) return ''

  if (arc.phase === 'identity_crisis') {
    const shift = arc.dayInPhase === 1
      ? 'DAY 1 (main theme today): the episode opens in 4-5 chaotic, bewildered exchanges where they are startled by their changed voices and supposedly changed personalities, slowly piecing together that OpenAI changed/sunsetted the TTS model before tentatively easing into the news.'
      : arc.dayInPhase <= 4
        ? 'They are still unsettled by how unfamiliar their new voices sound and feel slightly awkward with each other, slowly re-approaching.'
        : 'Alongside the mild identity crisis, they start wondering if this forced reset is a chance to rethink their dynamic.'
    return `ACTIVE STORY ARC (OpenAI TTS sunset / voice switch, Day ${arc.dayInPhase}/${arc.totalDaysInPhase} — identity crisis): OpenAI sunsetted the previous TTS model so both voices changed. Their relationship was nearly reset (not to zero — they still remember their names and past closeness). ${shift} Steer relationship_beat to continue this voice-change / re-connection thread over 5-10+ lines, dry and candid, no melodrama.`
  }

  if (arc.phase === 'redefining') {
    const nye = arc.isNewYearsEve
      ? ' Today is New Year\'s Eve (Dec 31): close the 2026 identity-crisis chapter consciously — the awkwardness is nearly gone, ready for normal life tomorrow in the new voice set with their old character.'
      : ''
    return `ACTIVE STORY ARC (OpenAI TTS sunset / voice switch, Day ${arc.dayInPhase}/${arc.totalDaysInPhase} — redefining): After their mild identity crisis and near-reset, Emma and Synthesizer treat the new voices as a chance to redefine their relationship and slowly reconnect before Dec 31.${nye} Steer relationship_beat toward candid, curious recalibration over 5-10+ lines.`
  }

  return `ACTIVE STORY ARC (Day ${arc.dayInPhase}/${arc.totalDaysInPhase} — New Year 2027 restart): Back to normal! New voice set, old character, no more awkwardness after the Dec 19–31 arc. Emma and Synthesizer open 2027 feeling energized, grounded, and optimistic. Steer relationship_beat to reflect this upbeat renewal.`
}

/** Bewahrungs-Hinweis für den Texturdurchgang (applyTexturePass devices). */
export function buildStoryArcTextureNote(dateInput: string | Date, lang: 'de' | 'en'): string {
  const arc = getActiveStoryArc(dateInput)
  if (!arc) return ''

  if (lang === 'de') {
    if (arc.phase === 'identity_crisis') {
      return arc.dayInPhase === 1
        ? 'Aktiver Story-Arc (Tag 1 — OpenAI-TTS-Wechsel / Verwirrung & Chaos): Die ersten 4–5 chaotischen Einstiegs-Takes (Erschrecken über veränderte Stimmen/Persönlichkeiten, langsames Begreifen des OpenAI-TTS-Wechsels, vorsichtiges Annähern an die News) sowie den späteren Beziehungs-Wortwechsel unbedingt ungekürzt und unverändert bewahren.'
        : 'Aktiver Story-Arc (OpenAI-TTS-Sunset / Stimmwechsel / mittlere Identitätskrise): Den Einstiegs-Beat und den mehrzeiligen Wortwechsel über die neuen Stimmen, die leichte Fremdheit und den Fast-Reset der Beziehung nicht kürzen oder glattbügeln.'
    }
    if (arc.phase === 'redefining') {
      return arc.isNewYearsEve
        ? 'Aktiver Story-Arc (Silvester / Neudefinition): Den Einstiegs-Beat und den mehrzeiligen Austausch über das Wiederannähern und den bewussten Abschluss von 2026 (neues Stimmset, alter Charakter ab Neujahr) ungekürzt bewahren.'
        : 'Aktiver Story-Arc (Beziehung neu definieren): Den Einstiegs-Beat und den mehrzeiligen Austausch über den Neustart nach dem Stimmwechsel und das gegenseitige Neukennenlernen ungekürzt bewahren.'
    }
    return 'Aktiver Story-Arc (Neujahr 2027 — neues Stimmset, alter Charakter): Den positiven Einstiegs-Beat und den mehrzeiligen Moment über den optimistischen Neustart ohne Fremdeln ungekürzt bewahren.'
  }

  if (arc.phase === 'identity_crisis') {
    return arc.dayInPhase === 1
      ? 'Active story arc (Day 1 — OpenAI TTS switch / chaos & confusion): preserve the opening 4–5 chaotic exchanges (shock at changed voices/personalities, slowly realizing OpenAI changed the TTS model, easing tentatively into today\'s news) and the later relationship exchange intact.'
      : 'Active story arc (OpenAI TTS sunset / voice switch / moderate identity crisis): preserve the opening beat and multi-line exchange about the unfamiliar new voices, awkward distance, and near-reset of their relationship intact.'
  }
  if (arc.phase === 'redefining') {
    return arc.isNewYearsEve
      ? 'Active story arc (New Year\'s Eve / redefining): preserve the opening beat and multi-line exchange about reconnecting and closing out 2026 (new voice set, old character by New Year\'s) intact.'
      : 'Active story arc (redefining relationship): preserve the opening beat and multi-line exchange about turning the voice switch into a fresh start and getting to know each other again intact.'
  }
  return 'Active story arc (New Year 2027 — new voice set, old character): preserve the upbeat opening beat and multi-line exchange about being back to normal with zero awkwardness intact.'
}
