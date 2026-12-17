import { validateExternalHttpUrlAsync } from '../middleware/security.ts';
import { fetchWithRetry } from './fetch-retry.ts';
import type { UrlSafetyCheckResult } from '../types/truthlens.ts';

function toBase64UrlNoPad(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function queryGoogleWebRisk(
  normalizedUrl: string,
  apiKey: string,
): Promise<{
  checked: boolean;
  unsafe: boolean;
  threats: string[];
  detail: string;
}> {
  const endpoint = new URL('https://webrisk.googleapis.com/v1/uris:search');
  endpoint.searchParams.set('uri', normalizedUrl);
  endpoint.searchParams.append('threatTypes', 'MALWARE');
  endpoint.searchParams.append('threatTypes', 'SOCIAL_ENGINEERING');
  endpoint.searchParams.append('threatTypes', 'UNWANTED_SOFTWARE');
  endpoint.searchParams.set('key', apiKey);

  const resp = await fetchWithRetry(endpoint.toString(), {}, { maxAttempts: 2, timeoutMs: 6500 });
  if (!resp.ok) {
    throw new Error(`Web Risk HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as {
    threat?: { threatTypes?: string[] };
  };
  const threats = data.threat?.threatTypes ?? [];
  if (threats.length > 0) {
    return {
      checked: true,
      unsafe: true,
      threats,
      detail: `Flagged for ${threats.map((t) => t.toLowerCase().replace(/_/g, ' ')).join(', ')}.`,
    };
  }
  return {
    checked: true,
    unsafe: false,
    threats: [],
    detail: 'No known malware or phishing threats reported.',
  };
}

async function queryVirusTotalUrl(
  normalizedUrl: string,
  apiKey: string,
): Promise<{
  checked: boolean;
  unsafe: boolean;
  suspicious: boolean;
  maliciousCount: number;
  suspiciousCount: number;
  detail: string;
}> {
  const urlId = toBase64UrlNoPad(normalizedUrl);
  const resp = await fetchWithRetry(
    `https://www.virustotal.com/api/v3/urls/${urlId}`,
    {
      headers: {
        'x-apikey': apiKey,
        Accept: 'application/json',
      },
    },
    { maxAttempts: 2, timeoutMs: 7000 },
  );

  if (resp.status === 404) {
    return {
      checked: true,
      unsafe: false,
      suspicious: false,
      maliciousCount: 0,
      suspiciousCount: 0,
      detail: 'URL has no prior security flags in threat reputation records.',
    };
  }

  if (!resp.ok) {
    throw new Error(`VirusTotal HTTP ${resp.status}`);
  }

  const data = (await resp.json()) as {
    data?: {
      attributes?: {
        last_analysis_stats?: {
          malicious?: number;
          suspicious?: number;
          harmless?: number;
          undetected?: number;
        };
      };
    };
  };

  const stats = data.data?.attributes?.last_analysis_stats;
  const maliciousCount = Number(stats?.malicious ?? 0);
  const suspiciousCount = Number(stats?.suspicious ?? 0);

  if (maliciousCount > 0) {
    return {
      checked: true,
      unsafe: true,
      suspicious: true,
      maliciousCount,
      suspiciousCount,
      detail: `${maliciousCount} security engine(s) flagged this link as potentially unsafe.`,
    };
  }
  if (suspiciousCount > 0) {
    return {
      checked: true,
      unsafe: false,
      suspicious: true,
      maliciousCount: 0,
      suspiciousCount,
      detail: `${suspiciousCount} security check(s) marked this link as suspicious.`,
    };
  }
  return {
    checked: true,
    unsafe: false,
    suspicious: false,
    maliciousCount: 0,
    suspiciousCount: 0,
    detail: 'No security threats reported for this web address.',
  };
}

/**
 * Checks submitted URL reputation via Google Web Risk and VirusTotal (when configured).
 * Always keeps URL technical safety strictly separate from news factual truthfulness.
 */
export async function checkUrlSafety(rawUrl: string | null | undefined): Promise<UrlSafetyCheckResult | undefined> {
  if (!rawUrl || !rawUrl.trim()) return undefined;

  const urlValidation = await validateExternalHttpUrlAsync(rawUrl.trim());
  if (!urlValidation.valid || !urlValidation.normalized) {
    return {
      url: rawUrl.trim(),
      status: 'unavailable',
      summary: 'Submitted link could not be checked for safety.',
      note: 'Link safety checks whether a web address is known for malware or phishing, separate from whether a news claim is true.',
    };
  }

  const normalizedUrl = urlValidation.normalized;
  const webRiskKey =
    process.env.GOOGLE_WEB_RISK?.trim() || process.env.GOOGLE_WEB_RISK_API_KEY?.trim();
  const vtKey = process.env.VIRUSTOTAL_API_KEY?.trim();

  if (!webRiskKey && !vtKey) {
    return {
      url: normalizedUrl,
      status: 'not_configured',
      summary: 'Link security screening is not active on this server; please verify unfamiliar links carefully before opening them.',
      note: 'Link safety is always evaluated separately from whether a news story is factually accurate.',
    };
  }

  const findings: string[] = [];
  let anyChecked = false;
  let anyUnsafe = false;
  let anySuspicious = false;

  const tasks: Array<Promise<void>> = [];
  if (webRiskKey) {
    tasks.push(
      queryGoogleWebRisk(normalizedUrl, webRiskKey)
        .then((res) => {
          anyChecked = true;
          if (res.unsafe) anyUnsafe = true;
          findings.push(res.detail);
        })
        .catch(() => {
          // Non-fatal; logged internally if needed without leaking provider names
        }),
    );
  }
  if (vtKey) {
    tasks.push(
      queryVirusTotalUrl(normalizedUrl, vtKey)
        .then((res) => {
          anyChecked = true;
          if (res.unsafe) anyUnsafe = true;
          if (res.suspicious) anySuspicious = true;
          findings.push(res.detail);
        })
        .catch(() => {
          // Non-fatal
        }),
    );
  }

  await Promise.all(tasks);

  if (!anyChecked) {
    return {
      url: normalizedUrl,
      status: 'unavailable',
      summary: 'We could not complete the link safety check right now.',
      note: 'Link safety checks for malware or phishing separately from news claim verification.',
    };
  }

  if (anyUnsafe) {
    return {
      url: normalizedUrl,
      status: 'unsafe',
      summary:
        findings[0] ||
        'This link has been flagged by web security services for potential phishing, malware, or unsafe content.',
      findings,
      note: 'Link safety checks technical web threats and does not automatically determine whether quoted claims are true or false.',
    };
  }

  if (anySuspicious) {
    return {
      url: normalizedUrl,
      status: 'suspicious',
      summary:
        findings[0] ||
        'Caution is advised: one or more security checks raised a suspicious flag for this web address.',
      findings,
      note: 'Link safety checks technical web threats separately from factual claim verification.',
    };
  }

  return {
    url: normalizedUrl,
    status: 'safe',
    summary: 'No known malware, phishing, or unsafe web threats were found for this link.',
    findings,
    note: 'A safe link only means no known security threat was found—it does not prove that the news or claims on the page are true.',
  };
}
