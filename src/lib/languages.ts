export interface SupportedLanguageOption {
  code: string;
  name: string;
  nativeName: string;
  wikipediaSubdomain: string | null;
  supportTier: 'full' | 'partial' | 'limited';
}

export const SUPPORTED_LANGUAGES: SupportedLanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English', wikipediaSubdomain: 'en', supportTier: 'full' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', wikipediaSubdomain: 'bn', supportTier: 'full' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', wikipediaSubdomain: 'hi', supportTier: 'full' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', wikipediaSubdomain: 'es', supportTier: 'full' },
  { code: 'fr', name: 'French', nativeName: 'Français', wikipediaSubdomain: 'fr', supportTier: 'full' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', wikipediaSubdomain: 'de', supportTier: 'full' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', wikipediaSubdomain: 'ar', supportTier: 'full' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', wikipediaSubdomain: 'pt', supportTier: 'full' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', wikipediaSubdomain: 'ta', supportTier: 'partial' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', wikipediaSubdomain: 'te', supportTier: 'partial' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', wikipediaSubdomain: 'mr', supportTier: 'partial' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', wikipediaSubdomain: 'ur', supportTier: 'partial' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', wikipediaSubdomain: 'ja', supportTier: 'full' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', wikipediaSubdomain: 'ko', supportTier: 'full' },
  { code: 'zh', name: 'Chinese', nativeName: '中文', wikipediaSubdomain: 'zh', supportTier: 'full' },
];

export const LANGUAGE_BY_CODE = new Map(SUPPORTED_LANGUAGES.map((l) => [l.code, l]));

export function getLanguageInfo(code: string): SupportedLanguageOption {
  return (
    LANGUAGE_BY_CODE.get(code) ?? {
      code,
      name: code === 'mixed' ? 'Mixed / Regional' : 'Other / Regional',
      nativeName: code === 'mixed' ? 'Mixed' : code.toUpperCase(),
      wikipediaSubdomain: null,
      supportTier: 'limited',
    }
  );
}

export interface ScriptDetectionResult {
  detectedCode: string;
  detectedName: string;
  isMixedLanguage: boolean;
  isRomanizedRegional: boolean;
  supportLevel: 'supported' | 'partial' | 'limited';
  hintMessage: string;
  wikipediaSubdomains: string[];
}

const ROMANIZED_INDIC_HINTS = new Set([
  'hai',
  'nahi',
  'kya',
  'kaise',
  'kyunki',
  'lekin',
  'aur',
  'bhai',
  'yaar',
  'desh',
  'sarkar',
  'sach',
  'jhoot',
  'khabar',
  'dawa',
  'ilaj',
  'bharat',
  'aaj',
  'kal',
  'abhi',
  'bolche',
  'kotha',
  'kintu',
  'shotti',
  'mittha',
  'ekdom',
  'khobor',
  'bangla',
  'bangladesh',
  'taka',
  'amra',
  'tumi',
  'korona',
  'manush',
]);

export function detectScriptAndLanguageHint(text: string): ScriptDetectionResult {
  const sample = text.trim();
  if (!sample) {
    return {
      detectedCode: 'en',
      detectedName: 'English',
      isMixedLanguage: false,
      isRomanizedRegional: false,
      supportLevel: 'supported',
      hintMessage: 'Auto-detect ready',
      wikipediaSubdomains: ['en'],
    };
  }

  let bengali = 0;
  let devanagari = 0;
  let tamil = 0;
  let telugu = 0;
  let arabic = 0;
  let cjk = 0;
  let japaneseKana = 0;
  let hangul = 0;
  let latin = 0;
  let otherNonLatin = 0;

  for (const ch of sample) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x0980 && cp <= 0x09ff) bengali++;
    else if (cp >= 0x0900 && cp <= 0x097f) devanagari++;
    else if (cp >= 0x0b80 && cp <= 0x0bff) tamil++;
    else if (cp >= 0x0c00 && cp <= 0x0c7f) telugu++;
    else if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f)) arabic++;
    else if ((cp >= 0x3040 && cp <= 0x309f) || (cp >= 0x30a0 && cp <= 0x30ff)) japaneseKana++;
    else if (cp >= 0xac00 && cp <= 0xd7af) hangul++;
    else if (cp >= 0x4e00 && cp <= 0x9fff) cjk++;
    else if ((cp >= 0x0041 && cp <= 0x005a) || (cp >= 0x0061 && cp <= 0x007a) || (cp >= 0x00c0 && cp <= 0x024f)) latin++;
    else if (cp > 0x024f && /\p{L}/u.test(ch)) otherNonLatin++;
  }

  const totalLetters =
    bengali + devanagari + tamil + telugu + arabic + cjk + japaneseKana + hangul + latin + otherNonLatin;

  if (totalLetters === 0) {
    return {
      detectedCode: 'en',
      detectedName: 'English',
      isMixedLanguage: false,
      isRomanizedRegional: false,
      supportLevel: 'partial',
      hintMessage: 'No clear script detected yet',
      wikipediaSubdomains: ['en'],
    };
  }

  const scriptShares = [
    { code: 'bn', count: bengali, name: 'Bengali (বাংলা)' },
    { code: 'hi', count: devanagari, name: 'Hindi / Devanagari (हिन्दी)' },
    { code: 'ta', count: tamil, name: 'Tamil (தமிழ்)' },
    { code: 'te', count: telugu, name: 'Telugu (తెలుగు)' },
    { code: 'ar', count: arabic, name: 'Arabic / Urdu script' },
    { code: 'ja', count: japaneseKana, name: 'Japanese' },
    { code: 'ko', count: hangul, name: 'Korean' },
    { code: 'zh', count: cjk, name: 'Chinese' },
    { code: 'en', count: latin, name: 'Latin-script text' },
    { code: 'other', count: otherNonLatin, name: 'Regional / non-Latin script' },
  ].filter((s) => s.count > 0);

  scriptShares.sort((a, b) => b.count - a.count);
  const top = scriptShares[0];
  const activeScripts = scriptShares.filter((s) => s.count / totalLetters >= 0.12);
  const isMixedScript = activeScripts.length >= 2 && !(top.code === 'ja' && cjk > 0);

  // Check for romanized Indic (Hinglish / Banglish) or Latin non-English hints
  const lowerTokens = sample.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const romanizedHits = lowerTokens.filter((t) => ROMANIZED_INDIC_HINTS.has(t));
  const isRomanizedRegional = latin > 0 && romanizedHits.length >= 2;

  if (top.code === 'other') {
    return {
      detectedCode: 'und',
      detectedName: 'Unsupported or regional script',
      isMixedLanguage: isMixedScript,
      isRomanizedRegional: false,
      supportLevel: 'limited',
      hintMessage:
        'This script has limited automated evidence coverage. Results rely on model fallback translation and should be verified manually.',
      wikipediaSubdomains: ['en'],
    };
  }

  if (isMixedScript) {
    const subs = Array.from(
      new Set(
        activeScripts
          .map((s) => getLanguageInfo(s.code).wikipediaSubdomain)
          .filter((x): x is string => Boolean(x))
          .concat('en'),
      ),
    );
    return {
      detectedCode: top.code,
      detectedName: `${top.name} (Mixed)`,
      isMixedLanguage: true,
      isRomanizedRegional,
      supportLevel: 'partial',
      hintMessage: `Mixed-language input detected (${activeScripts.map((s) => s.name).join(' + ')}). Original text is preserved and cross-checked across languages.`,
      wikipediaSubdomains: subs,
    };
  }

  if (isRomanizedRegional) {
    return {
      detectedCode: 'mixed',
      detectedName: 'Mixed / Romanized Regional (e.g., Hinglish or Banglish)',
      isMixedLanguage: true,
      isRomanizedRegional: true,
      supportLevel: 'partial',
      hintMessage:
        'Romanized regional or mixed-language wording detected. Native script or English wording can improve local source matching.',
      wikipediaSubdomains: ['en', 'hi', 'bn'],
    };
  }

  // Distinguish Spanish / French / German / Portuguese when Latin script dominates
  if (top.code === 'en') {
    const hasSpanish = /[¿¡ñáéíóúü]/i.test(sample) || lowerTokens.some((t) => ['según', 'gobierno', 'salud', 'españa', 'méxico'].includes(t));
    const hasFrench = /[çœæàâèêëîïôùû]/i.test(sample) || lowerTokens.some((t) => ['selon', 'gouvernement', 'français', 'santé', 'ministère'].includes(t));
    const hasGerman = /[ßäöü]/i.test(sample) || lowerTokens.some((t) => ['laut', 'bundesregierung', 'gesundheit', 'deutschland'].includes(t));
    const hasPortuguese = /[ãõç]/i.test(sample) || lowerTokens.some((t) => ['segundo', 'governo', 'saúde', 'brasil'].includes(t));

    if (hasSpanish) {
      return {
        detectedCode: 'es',
        detectedName: 'Spanish (Español)',
        isMixedLanguage: false,
        isRomanizedRegional: false,
        supportLevel: 'supported',
        hintMessage: 'Detected Spanish text · Checking Spanish & English references',
        wikipediaSubdomains: ['es', 'en'],
      };
    }
    if (hasFrench) {
      return {
        detectedCode: 'fr',
        detectedName: 'French (Français)',
        isMixedLanguage: false,
        isRomanizedRegional: false,
        supportLevel: 'supported',
        hintMessage: 'Detected French text · Checking French & English references',
        wikipediaSubdomains: ['fr', 'en'],
      };
    }
    if (hasGerman) {
      return {
        detectedCode: 'de',
        detectedName: 'German (Deutsch)',
        isMixedLanguage: false,
        isRomanizedRegional: false,
        supportLevel: 'supported',
        hintMessage: 'Detected German text · Checking German & English references',
        wikipediaSubdomains: ['de', 'en'],
      };
    }
    if (hasPortuguese) {
      return {
        detectedCode: 'pt',
        detectedName: 'Portuguese (Português)',
        isMixedLanguage: false,
        isRomanizedRegional: false,
        supportLevel: 'supported',
        hintMessage: 'Detected Portuguese text · Checking Portuguese & English references',
        wikipediaSubdomains: ['pt', 'en'],
      };
    }
  }

  const info = getLanguageInfo(top.code);
  return {
    detectedCode: info.code,
    detectedName: `${info.name}${info.nativeName !== info.name ? ` (${info.nativeName})` : ''}`,
    isMixedLanguage: false,
    isRomanizedRegional: false,
    supportLevel: info.supportTier === 'full' ? 'supported' : 'partial',
    hintMessage:
      info.supportTier === 'full'
        ? `Detected ${info.name} · Analyzing original text directly`
        : `Detected ${info.name} · Partial evidence index coverage; cross-checking with English fallback`,
    wikipediaSubdomains: Array.from(
      new Set([info.wikipediaSubdomain, 'en'].filter((x): x is string => Boolean(x))),
    ),
  };
}
