import { Type } from '@google/genai';
import {
  generateWithModelFallback,
  getAiClient,
  isGeminiInCooldown,
  isUserVerificationQuestion,
} from './gemini.ts';
import type { CrossModalAnalysisResult, ReverseImageSearchResult } from '../types/truthlens.ts';

/**
 * Evaluates consistency across submitted modalities (caption vs image visuals/OCR,
 * caption vs spoken audio transcript, caption vs video frames + audio track, and
 * earlier reverse-image web appearances).
 *
 * CRITICAL PRINCIPLE:
 * Caption mismatch or older/out-of-context reuse does NOT prove media is AI-generated or doctored;
 * genuine photos/videos are frequently reshared with misleading captions.
 */
export async function runCrossModalVerification(params: {
  modality: 'image' | 'video' | 'audio';
  captionContext: string;
  visualFindings?: string[];
  frameNotes?: string[];
  ocrText?: string;
  visualEntities?: string[];
  transcriptText?: string;
  reverseImage?: ReverseImageSearchResult;
}): Promise<CrossModalAnalysisResult> {
  const caption = params.captionContext.trim();
  const transcript = (params.transcriptText || '').trim();
  const ocrText = (params.ocrText || '').trim();
  const entities = (params.visualEntities || []).filter((e) => e.trim().length > 0);
  const visualSummary = [
    ...(params.visualFindings || []),
    ...(params.frameNotes || []),
    entities.length > 0 ? `Visible context/entities: ${entities.join(', ')}` : '',
    ocrText ? `Visible OCR text inside media: "${ocrText}"` : '',
  ]
    .filter((s) => s.trim().length > 0 && !s.toLowerCase().includes('temporarily unavailable'))
    .join(' | ');

  const hasCaption = caption.length >= 12 && !isUserVerificationQuestion(caption);
  const hasTranscript = transcript.length >= 12;
  const hasVisual = visualSummary.length >= 20;
  const hasReverseMatch = Boolean(
    params.reverseImage &&
      params.reverseImage.status === 'configured' &&
      params.reverseImage.matchingPages.length > 0,
  );

  const modalitiesCompared: string[] = [];
  if (hasCaption) modalitiesCompared.push('Submitted Caption / Claim');
  if (hasVisual && (params.modality === 'image' || params.modality === 'video')) {
    modalitiesCompared.push(params.modality === 'image' ? 'Image Pixels & OCR' : 'Video Key Frames & OCR');
  }
  if (hasTranscript) {
    modalitiesCompared.push(params.modality === 'video' ? 'Video Spoken Audio' : 'Audio Transcript');
  }
  if (hasReverseMatch) {
    modalitiesCompared.push('Reverse-Image Earlier Appearances');
  }

  // Nothing cross-modal to compare if no caption AND not two internal streams (frames + speech or frames + reverse matches)
  if (
    !hasCaption &&
    !(params.modality === 'video' && hasVisual && hasTranscript) &&
    !(hasVisual && hasReverseMatch)
  ) {
    return {
      status: 'Not Applicable',
      summary: hasCaption
        ? 'There was not enough readable text or speech in this file to compare with your caption.'
        : 'Only one media item was checked without a caption or claim to compare against.',
      modalitiesCompared,
      inconsistencies: [],
      supportingCues: [],
      note: 'Content consistency checks whether a caption, on-screen text, and spoken words describe the same subject. This is separate from whether the media itself is authentic or edited.',
    };
  }

  if (!process.env.GEMINI_API_KEY?.trim() || isGeminiInCooldown()) {
    return {
      status: 'Unclear',
      summary: 'Content consistency comparison could not be completed right now.',
      modalitiesCompared,
      inconsistencies: [],
      supportingCues: [],
      note: 'Content consistency checks alignment across caption, visuals, and speech separately from media authenticity.',
    };
  }

  try {
    const ai = getAiClient();
    const reverseSummary = hasReverseMatch
      ? `Indexed earlier web matches (${params.reverseImage!.matchingPages.length}): ${params.reverseImage!.matchingPages
          .slice(0, 4)
          .map((m) => `${m.title} (${m.pageUrl})`)
          .join('; ')}`
      : '';

    const prompt = [
      `Compare the signals extracted across ${modalitiesCompared.join(' vs. ')} for content consistency only.`,
      'STRICT RULES:',
      '1. Classify status strictly as "Consistent", "Inconsistent", or "Unclear".',
      '2. Do NOT assume an inconsistent caption or older web appearance means the image/video/audio is AI-generated or doctored (genuine media is frequently shared out of context).',
      '3. Do NOT assume consistent caption/subtitles/speech means the media is authentic or unmanipulated.',
      '4. NEVER claim or infer who is speaking based on names, titles, or mentions inside a transcript, caption, or on-screen text.',
      '5. Cite only specific observable facts from the visual findings, frame notes, visible text, spoken transcript, earlier web pages, or submitted caption below.',
      '',
      hasCaption ? `Submitted Caption / Context:\n"${caption.slice(0, 1500)}"` : 'Submitted Caption: None provided.',
      hasVisual ? `Observed Visual Content & On-Screen Text:\n${visualSummary.slice(0, 2200)}` : '',
      hasTranscript ? `Transcribed Spoken Speech:\n"${transcript.slice(0, 2000)}"` : '',
      reverseSummary,
    ]
      .filter(Boolean)
      .join('\n\n');

    const resp = await generateWithModelFallback((model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              status: {
                type: Type.STRING,
                enum: ['Consistent', 'Inconsistent', 'Unclear'],
              },
              summary: { type: Type.STRING },
              inconsistencies: { type: Type.ARRAY, items: { type: Type.STRING } },
              supportingCues: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['status', 'summary', 'inconsistencies', 'supportingCues'],
          },
        },
      }),
    );

    const raw = (resp.text || '{}')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(raw) as {
      status?: 'Consistent' | 'Inconsistent' | 'Unclear';
      summary?: string;
      inconsistencies?: string[];
      supportingCues?: string[];
    };

    const status =
      parsed.status === 'Consistent' || parsed.status === 'Inconsistent'
        ? parsed.status
        : 'Unclear';

    return {
      status,
      summary:
        parsed.summary?.trim() ||
        'Content comparison reviewed the available caption, visible scenes, on-screen text, and spoken words.',
      modalitiesCompared,
      inconsistencies: (parsed.inconsistencies ?? []).filter((s) => s.trim().length > 0).slice(0, 4),
      supportingCues: (parsed.supportingCues ?? []).filter((s) => s.trim().length > 0).slice(0, 4),
      note: 'Content consistency checks only whether captions, on-screen text, and speech describe the same subject. Matching content does not verify media authenticity, and mismatched captions can still use unedited media.',
    };
  } catch (err) {
    console.warn('[TruthLens Cross-Modal Verification Fallback]', err instanceof Error ? err.message : err);
    return {
      status: 'Unclear',
      summary: 'Content consistency comparison could not be completed right now.',
      modalitiesCompared,
      inconsistencies: [],
      supportingCues: [],
      note: 'Content consistency is evaluated separately from media authenticity. Matching captions or transcripts do not verify media authenticity or speaker identity.',
    };
  }
}
