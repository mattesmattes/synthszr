export type MythTheme =
  | 'combat'
  | 'rivalry'
  | 'security'
  | 'deception'
  | 'hubris'
  | 'breakthrough'
  | 'infrastructure'
  | 'navigation'
  | 'escape'
  | 'regulation'
  | 'governance'
  | 'creation'
  | 'alliance'
  | 'legacy'
  | 'automation'
  | 'monopoly'
  | 'speed'
  | 'scaling'
  | 'warning'
  | 'trial'

export interface GreekMythEpisode {
  id: string
  title: string
  scene: string
  themes: readonly MythTheme[]
  isCombat: boolean
}

/**
 * 54 distinct episodes drawn from the breadth of Greek heroic mythology.
 * Combat scenes (~40%) and dramatic non-combat epics (~60%) are balanced so
 * articles never collapse onto the same three clichés or static tabletops.
 */
export const GREEK_HEROIC_MYTHS: readonly GreekMythEpisode[] = [
  // --- COMBAT & CONFRONTATION (22 episodes ≈ 41%) ---
  {
    id: 'achilles-hector-duel',
    title: 'Achilles and Hector at the Gates of Troy',
    scene: 'Two armoured heroes lunging past each other with raised bronze spears before towering battered city gates and swirling dust clouds.',
    themes: ['combat', 'rivalry', 'monopoly'],
    isCombat: true,
  },
  {
    id: 'theseus-minotaur-labyrinth',
    title: 'Theseus and the Minotaur in the Labyrinth',
    scene: 'Inside towering jagged stone corridors, a hero braces against a charging bull-headed giant while a taut unwinding thread trails over fallen masonry.',
    themes: ['combat', 'security', 'navigation', 'trial'],
    isCombat: true,
  },
  {
    id: 'perseus-medusa-mirror',
    title: 'Perseus Facing Medusa with a Mirrored Shield',
    scene: 'A winged hero twisting backward in mid-stride, locking eyes only with the reflection on a raised polished shield as a serpent-crowned guardian strikes.',
    themes: ['combat', 'security', 'deception', 'breakthrough'],
    isCombat: true,
  },
  {
    id: 'heracles-hydra',
    title: 'Heracles Against the Lernaean Hydra',
    scene: 'A muscular hero battling a multi-headed marsh serpent that splits into two fresh coils whenever struck, amidst splashing reeds and rising steam.',
    themes: ['combat', 'scaling', 'security', 'trial'],
    isCombat: true,
  },
  {
    id: 'heracles-nemean-lion',
    title: 'Heracles Wrestling the Nemean Lion',
    scene: 'Bare-handed struggle inside a rocky mountain cave mouth as a hero grapples an impervious roaring lion whose hide deflects shattered arrows.',
    themes: ['combat', 'trial', 'rivalry', 'security'],
    isCombat: true,
  },
  {
    id: 'heracles-cerberus',
    title: 'Heracles Restraining Cerberus',
    scene: 'At the iron archway of a subterranean cavern, a hero hauls back a colossal three-headed hound straining against heavy forged chains.',
    themes: ['combat', 'security', 'governance', 'trial'],
    isCombat: true,
  },
  {
    id: 'bellerophon-chimera',
    title: 'Bellerophon on Pegasus Against the Chimera',
    scene: 'A winged steed rearing high above a rocky ridge as its rider drives a spear downward toward a leaping lion-goat-serpent beast belching stone-carved flame.',
    themes: ['combat', 'speed', 'breakthrough', 'rivalry'],
    isCombat: true,
  },
  {
    id: 'jason-talos-bronze-giant',
    title: 'The Argonauts Confronting Talos',
    scene: 'A towering cracked bronze automaton striding into crashing coastal surf, hurling boulders while agile sailors dodge beneath its shadow to strike its ankle pin.',
    themes: ['combat', 'automation', 'security', 'monopoly'],
    isCombat: true,
  },
  {
    id: 'odysseus-polyphemus',
    title: 'Odysseus Escaping Polyphemus',
    scene: 'Beneath a cavern overhang, clever travellers brace a sharpened timber against a towering one-eyed giant stumbling blindly past woolly rams.',
    themes: ['combat', 'deception', 'escape', 'monopoly'],
    isCombat: true,
  },
  {
    id: 'apollo-python-delphi',
    title: 'Apollo Drawing His Bow Against Python',
    scene: 'On a windswept terraced cliffside above a fissure in the rock, a poised archer draws a gleaming bow as a colossal coiled serpent rears from the chasm.',
    themes: ['combat', 'security', 'breakthrough', 'legacy'],
    isCombat: true,
  },
  {
    id: 'cadmus-dragon-teeth',
    title: 'Cadmus Sowing the Dragon’s Teeth',
    scene: 'After vanquishing a crested spring serpent, a founder casts glittering teeth into ploughed earth as freshly armed marble warriors burst straight out of the furrows.',
    themes: ['combat', 'scaling', 'creation', 'automation'],
    isCombat: true,
  },
  {
    id: 'penthesilea-troy-charge',
    title: 'Penthesilea Leading the Charge Before Troy',
    scene: 'A fierce mounted warrior woman leaning forward across a galloping warhorse, sweeping a crescent shield and spear across broken chariot wheels.',
    themes: ['combat', 'rivalry', 'speed', 'legacy'],
    isCombat: true,
  },
  {
    id: 'athena-enceladus-gigantomachy',
    title: 'Athena Against the Giant Enceladus',
    scene: 'A helmeted goddess surging forward with billowing cloak and gorgon shield as towering earth-born stone boulders shatter around her.',
    themes: ['combat', 'security', 'governance', 'monopoly'],
    isCombat: true,
  },
  {
    id: 'diomedes-chariot-night-raid',
    title: 'Diomedes Driving a War Chariot Through the Ranks',
    scene: 'A two-horse bronze chariot banking hard across churned earth while a warrior shields his reins and cuts cleanly through encircling spears.',
    themes: ['combat', 'speed', 'rivalry', 'breakthrough'],
    isCombat: true,
  },
  {
    id: 'meleager-calydonian-boar',
    title: 'Atalanta and Meleager Against the Calydonian Boar',
    scene: 'In a splintered forest clearing, a swift huntress releases an arrow mid-leap beside a spearmen flank closing in on a charging tusked boar.',
    themes: ['combat', 'alliance', 'rivalry', 'speed'],
    isCombat: true,
  },
  {
    id: 'argus-panoptes-sentinel',
    title: 'Argus the Hundred-Eyed Guardian',
    scene: 'A monumental vigilant sentinel draped in a cloak patterned with carved watchful eyes, standing immovable before a locked sanctuary gate while Hermes approaches with a pipe.',
    themes: ['combat', 'security', 'deception', 'warning'],
    isCombat: true,
  },
  {
    id: 'ajax-defending-ships',
    title: 'Ajax Defending the Beached Ships',
    scene: 'One colossal defender bracing atop the timber gunwale of a war galley, sweeping a pike against rushing waves of attackers below the hulls.',
    themes: ['combat', 'security', 'infrastructure', 'legacy'],
    isCombat: true,
  },
  {
    id: 'heracles-antaeus',
    title: 'Heracles Lifting Antaeus Off the Earth',
    scene: 'A wrestler hoisting his colossal rival entirely off the cracked ground so he loses contact with the soil that restores his strength.',
    themes: ['combat', 'infrastructure', 'rivalry', 'monopoly'],
    isCombat: true,
  },
  {
    id: 'perseus-sea-monster-andromeda',
    title: 'Perseus Descending Against Cetus',
    scene: 'Diving from jagged sea spray with winged sandals and curved blade, a hero intercepts a towering coiling leviathan surging toward a chained cliffside figure.',
    themes: ['combat', 'security', 'escape', 'trial'],
    isCombat: true,
  },
  {
    id: 'odysseus-suitors-bow',
    title: 'Odysseus Stringing the Great Bow',
    scene: 'Standing tall inside a sunlit colonnaded hall, a weathered traveller bends a massive horn bow effortlessly while stunned rivals recoil across upturned benches.',
    themes: ['combat', 'rivalry', 'governance', 'legacy'],
    isCombat: true,
  },
  {
    id: 'lapiths-centaurs-battle',
    title: 'Heroes Repelling the Raging Centaurs',
    scene: 'Sweeping frieze-like clash in a marble courtyard where poised defenders vault aside as rearing half-horse chargers crash into shattered columns.',
    themes: ['combat', 'rivalry', 'security', 'hubris'],
    isCombat: true,
  },
  {
    id: 'trojan-horse-breach',
    title: 'The Trojan Horse Before the City Wall',
    scene: 'A colossal timber-textured horse rolling through parted stone gates under flickering shadows while silent figures lower themselves down knotted ropes from its flank.',
    themes: ['combat', 'deception', 'security', 'warning'],
    isCombat: true,
  },

  // --- NON-COMBAT HEROIC EPISODES (32 episodes ≈ 59%) ---
  {
    id: 'icarus-daedalus-flight',
    title: 'Daedalus and Icarus Rising Above the Sea',
    scene: 'Two winged figures arcing high above white-capped waves; the elder banks cautiously near the horizon while the younger climbs boldly toward blazing sunbeams as wax feathers loosen.',
    themes: ['hubris', 'warning', 'escape', 'breakthrough'],
    isCombat: false,
  },
  {
    id: 'prometheus-fire-theft',
    title: 'Prometheus Bearing the Stolen Fire',
    scene: 'A defiant titan running down a steep mountain flank clutching a hollow fennel stalk flaring with captured flame, turning back toward looming storm clouds.',
    themes: ['breakthrough', 'creation', 'warning', 'regulation'],
    isCombat: false,
  },
  {
    id: 'odysseus-sirens-mast',
    title: 'Odysseus Bound to the Mast Passing the Sirens',
    scene: 'Lashed tightly to the straining timber mast of a fast galley, a captain leans forward shouting against the gale while wax-plugged oarsmen pull hard past cliffside winged singers.',
    themes: ['warning', 'governance', 'navigation', 'hubris'],
    isCombat: false,
  },
  {
    id: 'argo-symplegades-clashing-rocks',
    title: 'The Argo Shooting the Clashing Rocks',
    scene: 'A slender galley driving cleanly between two monumental collapsing sea cliffs as a soaring dove clears the narrowing gap ahead of exploding foam.',
    themes: ['navigation', 'speed', 'breakthrough', 'scaling'],
    isCombat: false,
  },
  {
    id: 'atalanta-golden-apples-race',
    title: 'Atalanta and Hippomenes Racing for the Golden Apples',
    scene: 'Two sprinters leaning hard into a dusty stadium curve; one glances down mid-stride as a glittering carved apple bounces across the stone track.',
    themes: ['speed', 'rivalry', 'deception', 'trial'],
    isCombat: false,
  },
  {
    id: 'oedipus-sphinx-riddle',
    title: 'Oedipus Answering the Sphinx',
    scene: 'A composed lone traveller pointing sharply upward on a cliffside road while a crouching winged lioness leans down in stunned silence before a mountain gate.',
    themes: ['breakthrough', 'warning', 'trial', 'regulation'],
    isCombat: false,
  },
  {
    id: 'orpheus-eurydice-ascent',
    title: 'Orpheus Leading Eurydice Out of the Underworld',
    scene: 'Ascending a winding stone stairwell pierced by pale daylight above, a lyre-bearer glances anxiously back over his shoulder as a veiled figure reaches through swirling mist.',
    themes: ['legacy', 'warning', 'escape', 'hubris'],
    isCombat: false,
  },
  {
    id: 'atlas-celestial-sphere',
    title: 'Atlas Holding Up the Celestial Vault',
    scene: 'A kneeling titan straining beneath a massive carved star-sphere etched with orbital rings and meridians atop a wind-scoured mountain peak.',
    themes: ['infrastructure', 'scaling', 'monopoly', 'trial'],
    isCombat: false,
  },
  {
    id: 'heracles-augean-rivers',
    title: 'Heracles Diverting Two Rivers',
    scene: 'Braced between fractured canyon walls with a crowbar, a hero breaches a towering dam as rushing marble torrents sweep straight through colossal stone colonnades.',
    themes: ['infrastructure', 'scaling', 'breakthrough', 'automation'],
    isCombat: false,
  },
  {
    id: 'heracles-golden-apples-hesperides',
    title: 'Heracles Reaching the Tree of the Hesperides',
    scene: 'Beside a gnarled orchard tree draped in coiled fruit-bearing boughs, three watchful maidens turn as a weary traveller carefully accepts a single radiant apple.',
    themes: ['alliance', 'trial', 'breakthrough', 'legacy'],
    isCombat: false,
  },
  {
    id: 'aeneas-anchises-troy',
    title: 'Aeneas Carrying His Father From Burning Troy',
    scene: 'Striding boldly through falling ash and cracked arches, a hero lifts his aged father onto one shoulder while leading his young son firmly by the hand.',
    themes: ['legacy', 'escape', 'infrastructure', 'alliance'],
    isCombat: false,
  },
  {
    id: 'phaethon-sun-chariot',
    title: 'Phaethon Losing Control of the Sun Chariot',
    scene: 'A terrified youth clinging to tangled reins as four plunging winged horses veer wildly across swirling cloud ridges above scorched mountain crests.',
    themes: ['hubris', 'speed', 'warning', 'automation'],
    isCombat: false,
  },
  {
    id: 'sisyphus-rolling-boulder',
    title: 'Sisyphus Pushing the Boulder Uphill',
    scene: 'Every tendon taut against a steep diagonal slope of jagged shale, a relentless figure shoulders an immense rough-hewn boulder moments from the crest.',
    themes: ['trial', 'scaling', 'legacy', 'warning'],
    isCombat: false,
  },
  {
    id: 'penelope-unweaving-shroud',
    title: 'Penelope at the Tall Standing Loom',
    scene: 'By dramatic torchlight inside a columned portico, a composed queen lifts woven threads from an upright loom taller than herself while shadowy suitors wait beyond the archway.',
    themes: ['deception', 'governance', 'legacy', 'escape'],
    isCombat: false,
  },
  {
    id: 'arachne-vertical-loom',
    title: 'Arachne Competing With Athena at the Loom',
    scene: 'Two tall vertical wooden looms facing each other beneath fluttering wind-swept tapestries, goddess and mortal pulling fine threads with intense rival focus.',
    themes: ['rivalry', 'creation', 'hubris', 'regulation'],
    isCombat: false,
  },
  {
    id: 'laocoon-sea-serpents',
    title: 'Laocoön Warning Against the Gift',
    scene: 'A desperate priest straining upward with raised arms on seaside temple steps as thick coiling serpents surge out of the surf around him and his sons.',
    themes: ['warning', 'security', 'deception', 'hubris'],
    isCombat: false,
  },
  {
    id: 'cassandra-gates-warning',
    title: 'Cassandra Crying Out From the Ramparts',
    scene: 'Standing high on stone battlements with wind-whipped drapery and outstretched hand, a prophetess shouts warnings down at an unheeding procession marching past below.',
    themes: ['warning', 'governance', 'hubris', 'deception'],
    isCombat: false,
  },
  {
    id: 'pandora-opening-jar',
    title: 'Pandora Unsealing the Great Storage Jar',
    scene: 'Kneeling beside a monumental carved terracotta pithos, a woman lifts its heavy stone lid as swirling geometric mists and winged wisps burst upward into the air.',
    themes: ['warning', 'breakthrough', 'creation', 'hubris'],
    isCombat: false,
  },
  {
    id: 'athena-poseidon-olive-contest',
    title: 'Athena and Poseidon Contesting Athens',
    scene: 'On the bare rocky summit of the Acropolis, a towering trident strikes salt water from stone on one side while a graceful olive tree springs instantaneously from the opposite cliff.',
    themes: ['rivalry', 'alliance', 'governance', 'infrastructure'],
    isCombat: false,
  },
  {
    id: 'hermes-flying-dispatch',
    title: 'Hermes Vaulting Across the Ridges',
    scene: 'Winged sandals skimming stone parapets in full sprint, a messenger holds aloft a twin-serpent caduceus while leaping a deep ravine between distant citadels.',
    themes: ['speed', 'infrastructure', 'alliance', 'navigation'],
    isCombat: false,
  },
  {
    id: 'midas-golden-touch-garden',
    title: 'Midas Turning a Rose Garden to Metal',
    scene: 'Walking amidst ornate stone hedges, a stunned king gazes at his outstretched fingertips as delicate living petals harden stiffly into cold gleaming stone-metal.',
    themes: ['hubris', 'monopoly', 'warning', 'automation'],
    isCombat: false,
  },
  {
    id: 'pygmalion-awakening-statue',
    title: 'Pygmalion Awakening Galatea on the Pedestal',
    scene: 'A sculptor stepping back in wonder on an open courtyard terrace as the marble maiden atop a fluted pedestal twists gracefully to life and extends one hand.',
    themes: ['creation', 'automation', 'breakthrough', 'legacy'],
    isCombat: false,
  },
  {
    id: 'odysseus-scylla-charybdis',
    title: 'Odysseus Steering Between Scylla and Charybdis',
    scene: 'A helmsman gripping a straining rudder on a steep pitch between a boiling whirlpool vortex on one side and towering lunging rocky ledges on the other.',
    themes: ['navigation', 'regulation', 'warning', 'trial'],
    isCombat: false,
  },
  {
    id: 'themis-agora-decree',
    title: 'Themis Raising the Scales in the Agora',
    scene: 'Standing tall on wide circular stone steps surrounded by gesturing citizens, a blindfolded goddess lifts balanced bronze scales high above a carved decree pillar.',
    themes: ['regulation', 'governance', 'monopoly', 'alliance'],
    isCombat: false,
  },
  {
    id: 'antigone-defying-creon',
    title: 'Antigone Standing Against King Creon',
    scene: 'In an open colonnaded courtyard, a solitary young woman holds her chin high against an outraged crowned ruler flanked by rigid spear-bearing guards.',
    themes: ['regulation', 'governance', 'legacy', 'warning'],
    isCombat: false,
  },
  {
    id: 'agamemnon-beacon-relay',
    title: 'The Signal Fire Relay Across Mountain Peaks',
    scene: 'Across dramatic receding rocky summits at night, watchmen ignite towering roaring stone beacons that leap in a chain from ridge to ridge toward a distant citadel.',
    themes: ['infrastructure', 'speed', 'navigation', 'scaling'],
    isCombat: false,
  },
  {
    id: 'psyche-sorting-mountain-seeds',
    title: 'Psyche Aided by Streams of Ants',
    scene: 'Before a windswept hillside mound of spilled grain, a kneeling heroine watches orderly ribboning columns of tiny carved ants swiftly sort the towering heaps into neat mounds.',
    themes: ['automation', 'scaling', 'trial', 'alliance'],
    isCombat: false,
  },
  {
    id: 'jason-golden-fleece-grove',
    title: 'Jason Taking the Golden Fleece',
    scene: 'Beneath ancient gnarled oaks in a misty sacred grove, a hero lifts a radiant draped fleece from a high branch while a spellbound watchful dragon uncoils lazily below.',
    themes: ['breakthrough', 'alliance', 'deception', 'monopoly'],
    isCombat: false,
  },
  {
    id: 'telemachus-launching-ship',
    title: 'Telemachus Launching His Voyage at Dawn',
    scene: 'Along a foaming rocky shoreline, a determined young traveller leaps onto a tilted wooden prow as a billowing square sail catches offshore wind toward open horizon.',
    themes: ['navigation', 'legacy', 'escape', 'breakthrough'],
    isCombat: false,
  },
  {
    id: 'chiron-mentoring-young-hero',
    title: 'Chiron Guiding Young Achilles on the Mountain',
    scene: 'On a windswept pine-clad ridge overlooking a vast valley, a noble centaur mentor points toward distant cliffs while a young hero draws a bow in mid-stride.',
    themes: ['alliance', 'legacy', 'creation', 'trial'],
    isCombat: false,
  },
  {
    id: 'ariadne-holding-guiding-thread',
    title: 'Ariadne Holding the Guiding Thread at the Gate',
    scene: 'Standing firmly at the arched stone mouth of a dark labyrinth, a poised woman pays out a bright taut cord looping into the shadowed spiral passages beyond.',
    themes: ['navigation', 'alliance', 'escape', 'governance'],
    isCombat: false,
  },
  {
    id: 'tantalus-reaching-receding-water',
    title: 'Tantalus Reaching for Receding Branches',
    scene: 'Standing waist-deep in a churning marble pool beneath wind-bent fruit boughs, a figure stretches both arms desperately skyward as water and branches pull just beyond reach.',
    themes: ['hubris', 'warning', 'monopoly', 'trial'],
    isCombat: false,
  },
]

const THEME_PATTERNS: ReadonlyArray<{ theme: MythTheme; regex: RegExp }> = [
  {
    theme: 'security',
    regex: /\b(security|cyber|hack\w*|breach|attack\w*|exploit\w*|vulnerab\w*|malware|phishing|ransomware|injection|sicherheit|angriff|lücke|angreifer|zero-day|backdoor|defense|defend|guard|firewall|threat)\b/i,
  },
  {
    theme: 'deception',
    regex: /\b(deepfake|fraud|scam|fake|hoax|spoof|lie|mislead|betrug|täusch|trick|trojan|surveillance|spy|secret|hidden|leaked|shadow|cloning|impersonat\w*)\b/i,
  },
  {
    theme: 'regulation',
    regex: /\b(regulat\w*|lawsuit|court|judge|ban\w*|fine\w*|antitrust|gdpr|compliance|policy|senate|congress|ftc|doj|eu\b|act\b|gesetz|gericht|urteil|verbot|behörde|klage|strafe|kartell|lizenz|copyright|urheberrecht|patent)\b/i,
  },
  {
    theme: 'governance',
    regex: /\b(govern\w*|board|ceo|executive|leadership|vote|ethics|safety|alignment|oversight|control|audit|vorstand|führung|aufsicht|kontrolle|ethik|sicherheitsrat|verantwortung|trust|vertrauen)\b/i,
  },
  {
    theme: 'infrastructure',
    regex: /\b(chip\w*|gpu\w*|cpu\w*|nvidia|tsmc|asml|data ?center|rechenzentrum|power|grid|energy|strom|energie|nuclear|server|cloud|fiber|cable|network|netz|hardware|datacenter|rack|wafer|foundry|fab\b|satellite|compute)\b/i,
  },
  {
    theme: 'scaling',
    regex: /\b(scal\w*|billion|trillion|milliarden|billion|growth|wachstum|expand|expansion|surge|record|rekord|massive|boom|buildout|ausbau|gigawatt|cluster|hyper)\b/i,
  },
  {
    theme: 'automation',
    regex: /\b(agent\w*|autonom\w*|robot\w*|humanoid|automat\w*|workflow|orchestrat\w*|coding agent|assistant|assistent|copilot|bot\b|self-driving|waymo|fsd)\b/i,
  },
  {
    theme: 'breakthrough',
    regex: /\b(launch\w*|release\w*|unveil\w*|breakthrough|durchbruch|new model|opus|gpt|claude|gemini|llama|deepseek|benchmark|state-of-the-art|sota|research|paper|studie|forschung|discover\w*|entdeck\w*|neuheit)\b/i,
  },
  {
    theme: 'creation',
    regex: /\b(build\w*|creat\w*|design\w*|video|image|audio|voice|music|musik|bild|stimme|film|art\b|kunst|studio|generat\w*|synthes\w*|craft|sculpt|architect\w*)\b/i,
  },
  {
    theme: 'rivalry',
    regex: /\b(rival\w*|compet\w*|vs\.?|versus|race|rennen|battle|duel|wettbewerb|konkurrenz|kampf|preiskampf|price war|market share|marktanteil|challenger|herausforderer|overtake|überholt)\b/i,
  },
  {
    theme: 'combat',
    regex: /\b(war|krieg|clash|conflict|konflikt|fight|strike|schlag|weapon|waffe|military|militär|defense|verteidig|siege|belager|conquer|erober)\b/i,
  },
  {
    theme: 'monopoly',
    regex: /\b(monopol\w*|dominat\w*|acqui\w*|übernahme|merger|fusion|takeover|buyout|wall ?garden|gatekeep\w*|lock-?in|empire|imperium|giant|gigant|big tech)\b/i,
  },
  {
    theme: 'hubris',
    regex: /\b(bubble|blase|crash|overvalu\w*|überbewert|hype|burn rate|losses|verlust|hubris|hybris|overpromi\w*|arrogant|greed|gier|backfire|collapsed|scheitert|pleite|bankrupt)\b/i,
  },
  {
    theme: 'warning',
    regex: /\b(warn\w*|risk\w*|risiko|gefahr|danger|alarm|crisis|krise|fear|angst|shortfall|mangel|outage|ausfall|delay|verzöger|slowdown|dilemma|uncertain\w*|unsicher)\b/i,
  },
  {
    theme: 'speed',
    regex: /\b(fast|speed|tempo|schnell|instant|sofort|latency|latenz|real-?time|echtzeit|sprint|accelerat\w*|beschleunig|breakneck|rapid)\b/i,
  },
  {
    theme: 'navigation',
    regex: /\b(search|suche|browser|map|route|navigat\w*|pivot|shift|wandel|strateg\w*|roadmap|compass|direction|kurs|orientier|platform|plattform)\b/i,
  },
  {
    theme: 'escape',
    regex: /\b(exit|depart\w*|resign\w*|abgang|verlässt|flight|flucht|migrat\w*|switch|wechsel|open-?source|open ?weights|jailbreak|break ?free|unbundl\w*|decentral\w*)\b/i,
  },
  {
    theme: 'alliance',
    regex: /\b(partner\w*|deal\w*|alliance|allianz|coalition|kooperation|joint venture|collaborat\w*|zusammenarbeit|contract|vertrag|funding|investment|invest\w*|series [a-e]|milliardendeal|backed by)\b/i,
  },
  {
    theme: 'legacy',
    regex: /\b(legacy|history|geschichte|successor|nachfolge|handover|übergabe|foundation|tradition|archive|memory|gedächtnis|decade|jahrzehnt|era|ära|classic|klassik|future|zukunft)\b/i,
  },
  {
    theme: 'trial',
    regex: /\b(test\w*|eval\w*|audit|challenge|herausforderung|hurdle|hürde|stress|limit\w*|grenze|hard|schwierig|pressure|druck|prove|beweis|exam|prüfung)\b/i,
  },
]

export function detectStoryThemes(newsText: string): MythTheme[] {
  const matched: MythTheme[] = []
  const sample = (newsText || '').slice(0, 2500)
  for (const { theme, regex } of THEME_PATTERNS) {
    if (regex.test(sample)) {
      matched.push(theme)
    }
  }
  return matched
}

function shuffleWithRng<T>(items: T[], rng: () => number): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

export interface PickMythOptions {
  count?: number
  excludeIds?: ReadonlySet<string>
  random?: () => number
}

/**
 * Selects a varied set of heroic myth episodes tailored to the story.
 * - Excludes IDs in `excludeIds` (falls back to full pool if depleted).
 * - Samples 3 thematic fits from the top-12 matches (avoiding the same top-3 loop).
 * - Adds 2 contrasting picks from the rest of the canon, ensuring both combat
 *   and non-combat options appear when available.
 */
export function pickMythCandidatesForStory(
  newsText: string,
  options: PickMythOptions = {},
): GreekMythEpisode[] {
  const count = Math.max(1, Math.min(options.count ?? 5, GREEK_HEROIC_MYTHS.length))
  const rng = options.random ?? Math.random
  const excluded = options.excludeIds

  let pool: GreekMythEpisode[] = excluded
    ? GREEK_HEROIC_MYTHS.filter((m) => !excluded.has(m.id))
    : [...GREEK_HEROIC_MYTHS]

  if (pool.length < count) {
    pool = [...GREEK_HEROIC_MYTHS]
  }

  const detected = new Set(detectStoryThemes(newsText))

  const scored = pool.map((myth) => {
    let score = 0
    for (const theme of myth.themes) {
      if (detected.has(theme)) score += 1
    }
    return { myth, score, tie: rng() }
  })

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : b.tie - a.tie))

  const thematicTarget = Math.min(3, count)
  const topWindowSize = Math.min(12, scored.length)
  const topWindow = shuffleWithRng(scored.slice(0, topWindowSize), rng)
  const chosen: GreekMythEpisode[] = []
  const chosenIds = new Set<string>()

  for (const item of topWindow) {
    if (chosen.length >= thematicTarget) break
    chosen.push(item.myth)
    chosenIds.add(item.myth.id)
  }

  // Remaining contrasting pool (shuffled for wide rotation across all 54 myths)
  const remainder = shuffleWithRng(
    pool.filter((m) => !chosenIds.has(m.id)),
    rng,
  )

  const hasCombat = chosen.some((m) => m.isCombat)
  const hasNonCombat = chosen.some((m) => !m.isCombat)

  if (chosen.length < count && !hasCombat) {
    const combatPick = remainder.find((m) => m.isCombat && !chosenIds.has(m.id))
    if (combatPick) {
      chosen.push(combatPick)
      chosenIds.add(combatPick.id)
    }
  }

  if (chosen.length < count && !hasNonCombat) {
    const nonCombatPick = remainder.find((m) => !m.isCombat && !chosenIds.has(m.id))
    if (nonCombatPick) {
      chosen.push(nonCombatPick)
      chosenIds.add(nonCombatPick.id)
    }
  }

  for (const m of remainder) {
    if (chosen.length >= count) break
    if (!chosenIds.has(m.id)) {
      chosen.push(m)
      chosenIds.add(m.id)
    }
  }

  return chosen
}

export function formatMythPaletteBlock(candidates: readonly GreekMythEpisode[]): string {
  const bullets = candidates.map((c) => `- ${c.title}: ${c.scene}`).join('\n')
  return [
    'HEROIC MYTH CANDIDATES FOR THIS STORY (choose the ONE episode below that builds the sharpest visual bridge to the article — or another distinct Greek heroic myth — and stage the news drama through it; NEVER default to figures around a table):',
    bullets,
  ].join('\n')
}

export function injectMythPalette(prompt: string, block: string): string {
  if (prompt.includes('{mythPalette}')) {
    return prompt.replace('{mythPalette}', block)
  }

  const styleHeading = /\n([ \t]*STYLE:)/i
  if (styleHeading.test(prompt)) {
    return prompt.replace(styleHeading, `\n\n${block}\n\n$1`)
  }

  return `${prompt.trimEnd()}\n\n${block}`
}
