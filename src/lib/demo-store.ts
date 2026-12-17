import type {
  DashboardSummary,
  EvidenceRecord,
  InvestigationDetail,
  InvestigationRecord,
  Modality,
} from '../types/truthlens.ts';

const DEMO_STORAGE_KEY = 'truthlens_demo_reports_v1';
export const QUICK_PREFILL_STORAGE_KEY = 'truthlens_quick_prefill';
const MAX_DEMO_ITEMS = 50;

function readRawReports(): InvestigationDetail[] {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is InvestigationDetail =>
        Boolean(item && typeof item === 'object' && item.investigation && typeof item.investigation.id === 'number'),
    );
  } catch {
    return [];
  }
}

function writeRawReports(items: InvestigationDetail[]): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_DEMO_ITEMS)));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function saveDemoInvestigation(detail: InvestigationDetail): InvestigationDetail {
  const existing = readRawReports();
  const id =
    typeof detail.investigation.id === 'number' && detail.investigation.id > 0
      ? detail.investigation.id
      : Date.now();

  const normalized: InvestigationDetail = {
    investigation: {
      ...detail.investigation,
      id,
      createdAt: detail.investigation.createdAt || new Date().toISOString(),
    },
    claims: (detail.claims || []).map((c, idx) => ({
      ...c,
      id: c.id || idx + 1,
      investigationId: id,
    })),
    evidence: (detail.evidence || []).map((e, idx) => ({
      ...e,
      id: e.id || idx + 1,
      investigationId: id,
    })),
  };

  const filtered = existing.filter((entry) => entry.investigation.id !== id);
  const next = [normalized, ...filtered].slice(0, MAX_DEMO_ITEMS);
  writeRawReports(next);
  return normalized;
}

export function listDemoInvestigations(filters?: {
  modality?: string;
  search?: string;
}): InvestigationRecord[] {
  let items = readRawReports().map((d) => d.investigation);

  if (filters?.modality && filters.modality !== 'all') {
    items = items.filter((inv) => inv.modality === filters.modality);
  }

  if (filters?.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    items = items.filter(
      (inv) =>
        inv.title.toLowerCase().includes(q) ||
        inv.misinformationSummary.toLowerCase().includes(q) ||
        (inv.inputContent || '').toLowerCase().includes(q) ||
        (inv.explanationJson?.plainVerdict || '').toLowerCase().includes(q),
    );
  }

  return items;
}

export function getDemoInvestigation(id: number): InvestigationDetail | null {
  const items = readRawReports();
  return items.find((d) => d.investigation.id === id) ?? null;
}

export function deleteDemoInvestigation(id: number): boolean {
  const existing = readRawReports();
  const next = existing.filter((d) => d.investigation.id !== id);
  if (next.length === existing.length) return false;
  writeRawReports(next);
  return true;
}

export function clearDemoHistory(): void {
  try {
    localStorage.removeItem(DEMO_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function listDemoEvidence(filters?: {
  stance?: string;
  search?: string;
}): EvidenceRecord[] {
  const reports = readRawReports();
  let rows: EvidenceRecord[] = [];

  for (const detail of reports) {
    for (const ev of detail.evidence || []) {
      rows.push({
        ...ev,
        investigationId: detail.investigation.id,
        investigationTitle: detail.investigation.title,
        modality: detail.investigation.modality,
        createdAt: detail.investigation.createdAt,
      });
    }
  }

  if (filters?.stance && filters.stance !== 'all') {
    rows = rows.filter((r) => r.stance === filters.stance);
  }

  if (filters?.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.sourceName.toLowerCase().includes(q) ||
        r.snippet.toLowerCase().includes(q) ||
        (r.investigationTitle || '').toLowerCase().includes(q),
    );
  }

  return rows;
}

export function getDemoDashboardSummary(): DashboardSummary {
  const reports = readRawReports();
  const modalityCounts: Record<Modality, number> = {
    text: 0,
    image: 0,
    video: 0,
    audio: 0,
  };
  const verdictCounts: Record<string, number> = {};
  let totalEvidenceItems = 0;

  for (const detail of reports) {
    const mod = detail.investigation.modality;
    modalityCounts[mod] = (modalityCounts[mod] || 0) + 1;
    const status = detail.investigation.misinformationStatus;
    verdictCounts[status] = (verdictCounts[status] || 0) + 1;
    totalEvidenceItems += detail.evidence?.length || 0;
  }

  return {
    totalInvestigations: reports.length,
    totalEvidenceItems,
    modalityCounts,
    verdictCounts,
    recentInvestigations: reports.slice(0, 10).map((d) => d.investigation),
    mlModels: [],
  };
}

export function buildDemoReportMarkdown(detail: InvestigationDetail): string {
  const inv = detail.investigation;
  const exp = inv.explanationJson;
  const lines: string[] = [
    `# TruthLens Verification Report (#${inv.id})`,
    '',
    `- **Title:** ${inv.title}`,
    `- **Check Type:** ${inv.modality.toUpperCase()}`,
    `- **Date:** ${new Date(inv.createdAt).toLocaleString()}`,
    `- **Verdict:** ${exp?.plainVerdict || inv.misinformationStatus}`,
    inv.sourceUrl ? `- **Checked Link:** ${inv.sourceUrl}` : '',
    '',
    '## Plain-Language Summary',
    inv.misinformationSummary,
    '',
  ].filter(Boolean);

  if (exp) {
    if (exp.multilingual) {
      lines.push('## Language & Translation Transparency');
      lines.push(`- **Detected Language:** ${exp.multilingual.detectedLanguageName} (${exp.multilingual.inputLanguageMode})`);
      lines.push(`- **Result Language:** ${exp.multilingual.resultLanguageName}`);
      if (exp.multilingual.supportNotice) {
        lines.push(`- **Coverage Note:** ${exp.multilingual.supportNotice}`);
      }
      if (exp.multilingual.preservedOriginalText) {
        lines.push(`- **Original Submitted Text:** ${exp.multilingual.preservedOriginalText}`);
      }
      if (exp.multilingual.usedTranslationFallback && exp.multilingual.englishTranslationFallback) {
        lines.push(`- **English Fallback Translation (for cross-language search):** ${exp.multilingual.englishTranslationFallback}`);
      }
      lines.push('');
    }
    const hasAnyProofPoints =
      exp.whyTrue.length > 0 || exp.whyFalse.length > 0 || exp.whySuspicious.length > 0;
    if (hasAnyProofPoints) {
      lines.push('## Proof Breakdown');
      lines.push('');
      if (exp.whyTrue.length > 0) {
        lines.push('### Why It Looks True');
        exp.whyTrue.forEach((p) => lines.push(`- ${p}`));
        lines.push('');
      }
      if (exp.whyFalse.length > 0) {
        lines.push('### Why It Looks False');
        exp.whyFalse.forEach((p) => lines.push(`- ${p}`));
        lines.push('');
      }
      if (exp.whySuspicious.length > 0) {
        lines.push('### Context & Caution Notes');
        exp.whySuspicious.forEach((p) => lines.push(`- ${p}`));
        lines.push('');
      }
    }
    if (exp.nextStepAdvice) {
      lines.push(`**Recommended Next Step:** ${exp.nextStepAdvice}`);
      lines.push('');
    }
  }

  const fileMeta = inv.fileMetadataJson;
  if (fileMeta?.fileName) {
    lines.push('## Checked Media Details');
    lines.push(`- **File:** ${fileMeta.fileName}`);
    if (fileMeta.details) lines.push(`- **Format:** ${fileMeta.details}`);
    lines.push('');
  }

  const transcriptBlock = fileMeta?.audioTranscript || fileMeta?.videoAudioTranscript;
  if (transcriptBlock) {
    lines.push(fileMeta?.videoAudioTranscript ? '## Spoken Audio Transcript' : '## Audio Transcript');
    if (transcriptBlock.hasSpeech && transcriptBlock.segments.length > 0) {
      transcriptBlock.segments.forEach((seg) => {
        lines.push(`- **[${seg.timestamp}]** ${seg.text}`);
      });
    } else if (transcriptBlock.hasSpeech && transcriptBlock.fullText) {
      lines.push(transcriptBlock.fullText);
    } else {
      lines.push('- No clear spoken words were detected.');
    }
    lines.push('');
  }

  if (fileMeta?.manipulationFindings?.length) {
    lines.push('## What We Found');
    fileMeta.manipulationFindings.forEach((f) => lines.push(`- ${f}`));
    lines.push('');
  }

  if (fileMeta?.ocrText) {
    lines.push('## Visible Text Inside Media');
    lines.push(fileMeta.ocrText);
    lines.push('');
  }

  if (fileMeta?.visualEntities?.length) {
    lines.push('## Visible Context & Landmarks');
    lines.push(fileMeta.visualEntities.join(', '));
    lines.push('');
  }

  if (fileMeta?.reverseImageSearch) {
    const ri = fileMeta.reverseImageSearch;
    lines.push('## Earlier Appearances Found');
    lines.push(`- **Summary:** ${ri.summary}`);
    ri.matchingPages.forEach((m) =>
      lines.push(`- **Match:** ${m.title} — ${m.pageUrl}${m.earliestDate ? ` (${m.earliestDate})` : ''}`),
    );
    lines.push('');
  }

  if (fileMeta?.videoDistinctions) {
    const vd = fileMeta.videoDistinctions;
    lines.push('## Video Check Breakdown');
    lines.push(`- **AI-Generated Video:** ${vd.aiGeneratedStatus}`);
    lines.push(`- **Face Alteration:** ${vd.faceSwapStatus}`);
    lines.push(`- **Lip-Sync Alignment:** ${vd.lipSyncStatus}`);
    lines.push(`- **Context Alignment:** ${vd.outOfContextStatus}`);
    lines.push(`- **Unverified Spoken/Caption Claims:** ${vd.unverifiedClaimsCount}`);
    lines.push('');
  }

  if (fileMeta?.crossModalAnalysis) {
    lines.push('## Content Consistency Check');
    lines.push(`- **Status:** ${fileMeta.crossModalAnalysis.status}`);
    lines.push(`- **Summary:** ${fileMeta.crossModalAnalysis.summary}`);
    lines.push(`- **Note:** ${fileMeta.crossModalAnalysis.note}`);
    lines.push('');
  }

  if (detail.claims.length > 0) {
    lines.push('## Checked Statements');
    detail.claims.forEach((c, idx) => {
      lines.push(`${idx + 1}. **[${c.verdict}]** ${c.claimText}`);
      lines.push(`   - ${c.reasoning}`);
    });
    lines.push('');
  }

  if (detail.evidence.length > 0) {
    lines.push('## Sources Checked');
    detail.evidence.forEach((ev) => {
      lines.push(
        `- **${ev.sourceName}** (${ev.stance})${ev.publishedDate ? ` · ${ev.publishedDate}` : ''}: ${ev.snippet} — ${ev.sourceUrl}`,
      );
    });
    lines.push('');
  }

  lines.push('## Media Authenticity Summary');
  lines.push(`- **Status:** ${inv.mediaAuthenticityStatus} — ${inv.mediaAuthenticitySummary}`);

  return lines.join('\n');
}
