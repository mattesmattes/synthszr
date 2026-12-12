/**
 * Internationale Wertpapier-Kennungen (Börsen-Ticker, US-ADR / Dual-Listings, ISIN)
 * für alle Unternehmen in `COMPANY_TICKERS`.
 *
 * Warum: Bei internationalen Aktien wie Tencent (`0700`) oder Samsung (`005930`)
 * suchen Nutzer in Europa und den USA selten nach der nackten Börsennummer, sondern
 * nach `0700.HK`, dem US-ADR `TCEHY` oder der ISIN `KYG875721634`.
 *
 * Jede ISIN wird im Unit-Test `tests/lib/stock-seo.test.ts` gegen die ISO-6166-
 * Prüfziffer (Luhn) und Vollständigkeit gegenüber `COMPANY_TICKERS` verifiziert.
 */

export interface StockIdentifierEntry {
  /** ISO-6166 ISIN (12 Zeichen, z. B. "KYG875721634"). */
  isin: string
  /** US-ADR / OTC-Symbol für Nicht-US-Aktien (z. B. "TCEHY", "VWAGY"). */
  adr?: string
  /** Weitere wichtige Börsen-Ticker / Dual-Listings (z. B. "9988.HK", "SAP.DE"). */
  altTickers?: string[]
}

export interface ResolvedStockIdentifiers {
  /** Rohes Symbol aus COMPANY_TICKERS (z. B. "0700", "NVDA"). */
  rawSymbol: string
  /** Börsenkürzel aus COMPANY_TICKERS (z. B. "HK", "XETRA", "US"). */
  exchange: string
  /** Vollständiger Primär-Ticker inkl. Börsensuffix für Nicht-US (z. B. "0700.HK", "P911.DE", "NVDA"). */
  primaryTicker: string
  /** US-ADR bzw. US-Listing bei Nicht-US-Aktien (z. B. "TCEHY"). */
  adr: string | null
  /** Weitere internationale Ticker (z. B. ["9988.HK"] oder ["SAP.DE"]). */
  altTickers: string[]
  /** ISIN, falls hinterlegt. */
  isin: string | null
  /** Kompakte Ticker-Darstellung für <title> und Meta-Description (z. B. "0700.HK / TCEHY", "NVDA"). */
  titleTickerLabel: string
  /** Alle eindeutigen Ticker-Bezeichnungen für sichtbaren Seitenkopf & JSON-LD. */
  allTickers: string[]
}

const EXCHANGE_SUFFIX: Record<string, string> = {
  HK: '.HK',
  XETRA: '.DE',
  KO: '.KS',
  PA: '.PA',
}

export function formatExchangeTicker(symbol: string, exchange: string): string {
  const upperSymbol = symbol.trim().toUpperCase()
  const suffix = EXCHANGE_SUFFIX[exchange.trim().toUpperCase()] ?? ''
  if (suffix && !upperSymbol.endsWith(suffix)) {
    return `${upperSymbol}${suffix}`
  }
  return upperSymbol
}

/**
 * Kennungen nach Symbol in Großbuchstaben (exakt passend zu `COMPANY_TICKERS`).
 */
export const STOCK_IDENTIFIERS: Record<string, StockIdentifierEntry> = {
  // Big Tech (US)
  AAPL: { isin: 'US0378331005' },
  MSFT: { isin: 'US5949181045' },
  GOOGL: { isin: 'US02079K3059' },
  AMZN: { isin: 'US0231351067' },
  META: { isin: 'US30303M1027' },
  NVDA: { isin: 'US67066G1040' },
  TSLA: { isin: 'US88160R1014' },
  NFLX: { isin: 'US64110L1061' },

  // AI & Cloud
  CRM: { isin: 'US79466L3024' },
  SNOW: { isin: 'US8334451098' },
  PLTR: { isin: 'US69608A1088' },
  CRWD: { isin: 'US22788C1053' },
  NET: { isin: 'US18915M1071' },

  // Semiconductors
  INTC: { isin: 'US4581401001' },
  AMD: { isin: 'US0079031078' },
  QCOM: { isin: 'US7475251036' },
  AVGO: { isin: 'US11135F1012' },
  TSM: { isin: 'US8740391003', altTickers: ['2330.TW'] },
  ASML: { isin: 'NL0010273215', altTickers: ['ASML.AS'] },
  ARM: { isin: 'US0420682058' },

  // Social & Media
  SNAP: { isin: 'US83304A1060' },
  PINS: { isin: 'US72352L1061' },
  SPOT: { isin: 'LU1778762911' },
  DIS: { isin: 'US2546871060' },
  WBD: { isin: 'US9344231041' },
  PARA: { isin: 'US92556H2067' },
  CMCSA: { isin: 'US20030N1019' },
  CHTR: { isin: 'US16119P1084' },

  // E-commerce & Payments
  SHOP: { isin: 'CA82509L1076', altTickers: ['SHOP.TO'] },
  PYPL: { isin: 'US70450Y1038' },
  SQ: { isin: 'US8522341036' },
  EBAY: { isin: 'US2786421030' },
  ETSY: { isin: 'US29786A1060' },

  // Consulting & IT Services
  ACN: { isin: 'IE00B4BNMY34' },

  // DevOps & Developer Tools
  GTLB: { isin: 'US37637K1088' },
  FIG: { isin: 'US3168411052' },

  // Enterprise & SaaS
  ORCL: { isin: 'US68389X1054' },
  SAP: { isin: 'DE0007164600', altTickers: ['SAP.DE'] },
  IBM: { isin: 'US4592001014' },
  ADBE: { isin: 'US00724F1012' },
  NOW: { isin: 'US81762P1021' },
  WDAY: { isin: 'US98138H1014' },
  ZM: { isin: 'US98980L1017' },
  TEAM: { isin: 'US0494681010' },
  TWLO: { isin: 'US90138F1021' },
  DOCU: { isin: 'US2561631068' },

  // Automotive
  VOW3: { isin: 'DE0007664039', adr: 'VWAGY' },
  BMW: { isin: 'DE0005190003', adr: 'BMWYY' },
  MBG: { isin: 'DE0007100000', adr: 'MBGYY' },
  P911: { isin: 'DE000PAG9113', adr: 'DRPRY' },
  F: { isin: 'US3453708600' },
  GM: { isin: 'US37045V1008' },
  RIVN: { isin: 'US76954A1034' },
  LCID: { isin: 'US5494982029' },

  // Finance & Payments + Media/Consumer
  JPM: { isin: 'US46625H1005' },
  GS: { isin: 'US38141G1040' },
  MS: { isin: 'US6174464486' },
  BAC: { isin: 'US0605051046' },
  V: { isin: 'US92826C8394' },
  MA: { isin: 'US57636Q1040' },
  COIN: { isin: 'US19260Q1076' },
  GPN: { isin: 'US37940X1028' },
  VTRS: { isin: 'US92556V1061' },
  RDDT: { isin: 'US75734B1008' },
  HPQ: { isin: 'US40434L1052' },
  RACE: { isin: 'NL0011585146', altTickers: ['RACE.MI'] },
  MTCH: { isin: 'US57667L1070' },
  WMG: { isin: 'US9345502036' },

  // German & European Industrial
  SIE: { isin: 'DE0007236101', adr: 'SIEGY' },
  SU: { isin: 'FR0000121972', adr: 'SBGSY' },
  ALV: { isin: 'DE0008404005', adr: 'ALIZY' },
  DBK: { isin: 'DE0005140008', adr: 'DB' },
  BAYN: { isin: 'DE000BAY0017', adr: 'BAYRY' },
  BAS: { isin: 'DE000BASF111', adr: 'BASFY' },
  ADS: { isin: 'DE000A1EWWW0', adr: 'ADDYY' },
  ZAL: { isin: 'DE000ZAL1111', adr: 'ZLNDY' },
  DHER: { isin: 'DE000A2E4K43' },

  // Chinese & Asian Tech
  '0700': { isin: 'KYG875721634', adr: 'TCEHY' },
  BIDU: { isin: 'US0567521085', altTickers: ['9888.HK'] },
  BABA: { isin: 'US01609W1027', altTickers: ['9988.HK'] },
  JD: { isin: 'US47215P1066', altTickers: ['9618.HK'] },
  NTES: { isin: 'US64110W1027', altTickers: ['9999.HK'] },
  PDD: { isin: 'US7223041028' },
  NIO: { isin: 'US62914V1061', altTickers: ['9866.HK'] },
  XPEV: { isin: 'US98422D1054', altTickers: ['9868.HK'] },
  LI: { isin: 'US50202M1027', altTickers: ['2015.HK'] },
  '1211': { isin: 'CNE100000296', adr: 'BYDDY' },
  '1810': { isin: 'KYG9830T1067', adr: 'XIACY' },
  '3690': { isin: 'KYG596691041', adr: 'MPNGY' },
  BILI: { isin: 'US0900401060', altTickers: ['9626.HK'] },
  TCOM: { isin: 'US89677Q1076', altTickers: ['9961.HK'] },
  WB: { isin: 'US9485961018', altTickers: ['9898.HK'] },
  DIDIY: { isin: 'US23292E1082' },
  '1024': { isin: 'KYG532631028', adr: 'KUASF' },
  SE: { isin: 'US81141R1005' },
  GRAB: { isin: 'KYG4124C1096' },

  // Korean
  '005930': { isin: 'KR7005930003', adr: 'SSNLF' },

  // Others
  UBER: { isin: 'US90353T1007' },
  ABNB: { isin: 'US0090661010' },
  DASH: { isin: 'US25809K1051' },
  RBLX: { isin: 'US7710491033' },
  U: { isin: 'US91332U1016' },
  HOOD: { isin: 'US7707001027' },
  AES: { isin: 'US00130H1059' },
  EG: { isin: 'BMG3223R1088' },
}

/**
 * Validiert eine ISIN nach ISO 6166 (Format + Luhn-Prüfziffer).
 */
export function isValidIsin(isin: string): boolean {
  if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) return false
  const digits = isin
    .split('')
    .map((ch) => (ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch))
    .join('')

  let sum = 0
  let doubleNext = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i])
    if (doubleNext) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    doubleNext = !doubleNext
  }
  return sum % 10 === 0
}

export function getStockIdentifiers(
  symbol: string,
  exchange: string,
): ResolvedStockIdentifiers {
  const rawSymbol = symbol.trim().toUpperCase()
  const upperExchange = exchange.trim().toUpperCase()
  const primaryTicker = formatExchangeTicker(rawSymbol, upperExchange)
  const meta = STOCK_IDENTIFIERS[rawSymbol]

  const adr = meta?.adr ?? null
  const altTickers = meta?.altTickers ?? []
  const isin = meta?.isin ?? null

  // Kompaktes Label für <title> und Meta-Description:
  // Primär-Ticker + erster internationaler Gegenpart (ADR oder Heimat-Ticker), max. 2 Symbole.
  const secondary = adr ?? altTickers[0] ?? null
  const titleTickerLabel =
    secondary && secondary !== primaryTicker
      ? `${primaryTicker} / ${secondary}`
      : primaryTicker

  const allSet = new Set<string>([primaryTicker])
  if (adr) allSet.add(adr)
  for (const t of altTickers) allSet.add(t)
  if (rawSymbol !== primaryTicker) allSet.add(rawSymbol)

  return {
    rawSymbol,
    exchange: upperExchange,
    primaryTicker,
    adr,
    altTickers,
    isin,
    titleTickerLabel,
    allTickers: Array.from(allSet),
  }
}
