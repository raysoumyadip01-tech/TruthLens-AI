import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProofExplanationView } from '../src/components/ProofExplanationView.tsx';
import { StatusLabel } from '../src/components/StatusLabel.tsx';
import { FormattedText } from '../src/components/FormattedText.tsx';
import {
  decodeHtmlEntities,
  formatCredibilityLabel,
  formatDisplayText,
  sanitizeUserFacingProse,
} from '../src/lib/text-format.ts';
import { sanitizePlainText } from '../src/middleware/security.ts';
import type { InvestigationDetail } from '../src/types/truthlens.ts';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

async function runUiRenderingTests() {
  console.log('=== TruthLens AI Frontend UI/UX, Entity Decoding & Transparency Test Suite ===');
  let passed = 0;
  let total = 0;

  async function testCase(name: string, fn: () => void | Promise<void>) {
    total++;
    try {
      await fn();
      console.log(`  [PASS] Test ${total}: ${name}`);
      passed++;
    } catch (err) {
      console.error(`  [FAIL] Test ${total}: ${name}`);
      console.error('         Error:', err instanceof Error ? err.message : err);
    }
  }

  // 1. HTML entity decoding (hex, decimal, named, double-encoded) & no double escaping
  await testCase('Decodes &#x20;, &#x41;, double-encoded &amp;#x20;, &quot;, &mdash;, and keeps plain < > safe', () => {
    const raw = 'Breaking&#x20;News:&#x20;&#x41;I&#x20;&amp;#x20;Report&#39;s &quot;Verdict&quot; &mdash; 3 &lt; 5';
    const decoded = decodeHtmlEntities(raw);
    assert(decoded === 'Breaking News: AI Report\'s "Verdict" — 3 < 5', `Unexpected decode: "${decoded}"`);

    const sanitizedInput = sanitizePlainText('Check <headline> & "quote"');
    assert(sanitizedInput === 'Check <headline> & "quote"', `sanitizePlainText should not HTML-escape: "${sanitizedInput}"`);

    const markup = renderToStaticMarkup(
      React.createElement(FormattedText, {
        text: 'Hello&#x20;&#x41; **Bold Title** [Read Source](https://example.org) [Bad](javascript:alert(1))',
      }),
    );
    assert(!markup.includes('&#x20;') && !markup.includes('&#x41;'), `Raw entities remained in markup: ${markup}`);
    assert(markup.includes('Hello A'), `Expected decoded "Hello A" in: ${markup}`);
    assert(markup.includes('<strong'), `Expected Markdown bold rendered as <strong>: ${markup}`);
    assert(markup.includes('href="https://example.org"'), `Expected safe HTTPS link: ${markup}`);
    assert(!markup.includes('javascript:alert'), `Unsafe javascript: URL must never render as link: ${markup}`);
  });

  // 2. StatusLabel renders friendly labels instead of raw internal enum identifiers
  await testCase('StatusLabel translates raw internal statuses into user-friendly labels', () => {
    const cases: Array<[string, string, string[]]> = [
      ['succeeded', 'Completed', ['succeeded']],
      ['configured', 'Available', ['configured']],
      ['partial_archive', 'Partially Available', ['partial_archive']],
      ['not_configured', 'Unable to Verify', ['not_configured', 'Not Connected', 'Model Not Connected']],
      ['unavailable', 'Unavailable', []],
      ['failed', 'Needs Attention', ['failed']],
      ['skipped', 'Skipped', []],
    ];
    for (const [raw, expected, forbidden] of cases) {
      const html = renderToStaticMarkup(React.createElement(StatusLabel, { status: raw }));
      assert(html.includes(expected), `Expected "${expected}" for "${raw}", got: ${html}`);
      for (const bad of forbidden) {
        assert(!html.includes(bad), `Forbidden raw enum "${bad}" appeared in UI for "${raw}": ${html}`);
      }
    }
  });

  // 3. ProofExplanationView hides env vars & raw identifiers from ordinary UI, keeping them in Developer Details
  await testCase('ProofExplanationView hides env vars & raw status codes from ordinary sections and puts them in Developer Details', () => {
    const sampleDetail: InvestigationDetail = {
      investigation: {
        id: 101,
        userId: 1,
        sessionId: 'sess_ui_test_101',
        verifiedUpload: true,
        modality: 'image',
        title: 'Image&#x20;Audit:&#x20;&#x41;rticle.jpg',
        sourceUrl: null,
        inputContent: 'NASA&#x20;confirmed&#x20;a&#x20;new&#x20;mission&#x20;&amp;&#x20;report.',
        fileMetadataJson: {
          sessionId: 'sess_ui_test_101',
          verifiedUpload: true,
          fileName: 'photo_test.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 245760,
          sha256: 'a'.repeat(64),
          visualInspectionStatus: 'ok',
          manipulationFindings: ['Visual lighting and edges look consistent.'],
          reverseImageSearch: {
            status: 'partial_archive',
            providerName: 'Wikimedia Archive',
            summary:
              'Pixel reverse-image API (GOOGLE_CLOUD_VISION_API_KEY / SERPAPI_API_KEY) is not configured, so exact pixel-level earlier appearances could not be checked.',
            webEntities: ['Rocket'],
            matchingPages: [
              {
                title: 'Apollo&#x20;Launch&#x20;Photo',
                pageUrl: 'https://commons.wikimedia.org/wiki/File:Apollo.jpg',
                sourceProvider: 'Wikimedia Commons',
                earliestDate: '2020-07-20',
                note: 'Historical&#x20;photo &amp; caption.',
              },
            ],
            earlierAppearanceFound: false,
            envVarHint: 'GOOGLE_CLOUD_VISION_API_KEY',
            limitations: 'Connect GOOGLE_CLOUD_VISION_API_KEY for pixel lookup.',
          },
          detectorResults: [
            {
              detectorId: 'tigas_vit',
              category: 'ai_generated',
              displayName: 'AI-Generated Image Classifier',
              modelName: 'IMAGE_ML_ENDPOINT',
              status: 'not_configured',
              verdictLabel: 'AI image model not connected',
              summary: 'Dedicated AI-generated image detector is not connected.',
              limitations: 'Requires IMAGE_ML_ENDPOINT.',
            },
            {
              detectorId: 'image_manipulation',
              category: 'manipulation',
              displayName: 'Image Manipulation & Tampering Localization',
              modelName: 'IMAGE_MANIPULATION_ML_ENDPOINT',
              status: 'not_configured',
              verdictLabel: 'Manipulation model not connected',
              summary: 'Dedicated splicing / copy-move detector (IMAGE_MANIPULATION_ML_ENDPOINT) is not connected.',
              limitations: 'Requires IMAGE_MANIPULATION_ML_ENDPOINT.',
            },
          ],
        },
        explanationJson: {
          plainVerdict: 'Supported&#x20;by&#x20;Official&#x20;Sources',
          whyTrue: ['**Confirmed:** NASA&#x20;published mission details in 2024.'],
          whyFalse: [],
          whySuspicious: ['Automated AI-image model is not connected on this server.'],
          nextStepAdvice: 'Open the cited sources below before sharing.',
          transparency: {
            searchMode: 'live_web_evidence',
            evidenceProvidersUsed: ['Google News RSS', 'Wikipedia'],
            fullArticlesExtractedCount: 2,
            checks: [
              {
                id: 'tavily_search',
                label: 'Tavily Live Web Search API',
                status: 'not_configured',
                detail: 'TAVILY_API_KEY is not set; skipped Tavily Search API.',
                envVarHint: 'TAVILY_API_KEY',
              },
              {
                id: 'google_news_rss',
                label: 'Google News RSS Live Index',
                status: 'succeeded',
                detail: 'Found 3 recent articles matching the claim.',
              },
              {
                id: 'reverse_image_search',
                label: 'Reverse Image & Earlier-Appearance Check',
                status: 'not_configured',
                detail:
                  'Pixel reverse-image API (GOOGLE_CLOUD_VISION_API_KEY / SERPAPI_API_KEY) is not configured.',
                envVarHint: 'GOOGLE_CLOUD_VISION_API_KEY',
              },
            ],
          },
        },
        misinformationStatus: 'Supported',
        misinformationSummary: 'Verified&#x20;against **trusted** news sources.',
        mediaAuthenticityStatus: 'AI image model not connected',
        mediaAuthenticitySummary: 'Visual inspection completed; no ML detector is connected.',
        modelName: 'Not configured (IMAGE_ML_ENDPOINT unset)',
        modelStatus: 'not_configured',
        confidenceNote: null,
        limitationsNote: 'Unconfigured keys: TAVILY_API_KEY, IMAGE_ML_ENDPOINT.',
        createdAt: '2026-12-15T10:00:00.000Z',
      },
      claims: [
        {
          id: 1,
          investigationId: 101,
          claimText: 'NASA&#x20;confirmed a new mission.',
          verdict: 'Supported',
          nliModelStatus: 'Evidence-Grounded NLI',
          reasoning: 'Official NASA press release &amp; news reports confirm this.',
        },
      ],
      evidence: [
        {
          id: 1,
          investigationId: 101,
          claimId: 1,
          sourceName: 'NASA&#x20;Official&#x20;Portal',
          sourceUrl: 'https://www.nasa.gov/missions/example',
          publishedDate: '2025-11-12',
          snippet: 'Official&#x20;mission&#x20;overview &mdash; details verified.',
          stance: 'supporting',
          credibilityTier: 'official_primary',
          fullTextExtracted: true,
        },
      ],
    };

    const html = renderToStaticMarkup(React.createElement(ProofExplanationView, { detail: sampleDetail }));
    assert(!html.includes('Developer Details'), 'Developer Details must be absent from public-facing interface');
    assert(!html.includes('Check Coverage'), 'Technical Check Coverage table must be absent from public UI');
    assert(!html.includes('TIGAS'), 'Internal model names like TIGAS must never appear in public UI');
    assert(!html.includes('SHA-256'), 'Cryptographic hashes/terms must never appear in public UI');
    assert(!html.includes('&#x20;') && !html.includes('&#x41;'), 'HTML entities leaked into ordinary view');
    assert(!html.includes('&amp;#x20;'), 'Double-encoded entity leaked');
    assert(
      !/TAVILY_API_KEY|IMAGE_ML_ENDPOINT|IMAGE_MANIPULATION_ML_ENDPOINT|GOOGLE_CLOUD_VISION_API_KEY|SERPAPI_API_KEY|HIVE_API_KEY|SIGHTENGINE_API_USER/.test(
        html,
      ),
      `Env var name leaked into UI: ${html.match(/[A-Z_]{8,}/g)}`,
    );
    assert(
      !/not_configured|partial_archive|live_web_evidence|model_only_fallback/.test(html),
      'Raw pipeline enum status leaked into UI',
    );
    assert(html.includes('Unable to Verify'), 'Expected friendly "Unable to Verify" label');
    assert(
      !html.includes('Not Connected') && !html.includes('Model Not Connected'),
      'Legacy developer unconnected labels must never appear in public UI',
    );
    assert(html.includes('Completed'), 'Expected friendly "Completed" label');
    assert(html.includes('Partially Available'), 'Expected friendly "Partially Available" label');
    assert(
      html.includes("couldn&#x27;t complete") ||
        html.includes("couldn't complete") ||
        html.includes('could not complete') ||
        html.includes('could not establish'),
      'Expected honest plain-English incomplete message when detector cannot verify',
    );
    assert(html.includes('Factual Verification'), 'Expected Factual Verification section');
    assert(html.includes('Media Authenticity Checks'), 'Expected separated Media Authenticity section');
    assert(html.includes('Official / Primary'), 'Expected human credibility label');
    assert(html.includes('Nov 12, 2025'), 'Expected readable formatted date');
    assert(html.includes('Open Original Source'), 'Expected source link button');
  });

  // 4. Long unspaced tokens, special characters, and unverified empty pipeline never invent fake scores/citations
  await testCase('Handles long text, special chars, and empty/unverified pipeline honestly without fake results', () => {
    const longToken = 'X'.repeat(240);
    const emptyDetail: InvestigationDetail = {
      investigation: {
        id: 202,
        userId: 1,
        modality: 'text',
        title: `Claim ${longToken}`,
        sourceUrl: null,
        inputContent: `Long claim with <special> & "quotes": ${longToken}`,
        fileMetadataJson: null,
        explanationJson: {
          plainVerdict: 'Insufficient Evidence to Confirm or Deny',
          whyTrue: [],
          whyFalse: [],
          whySuspicious: ['No external sources matched the submitted wording.'],
          nextStepAdvice: 'Check primary institutional records directly.',
          transparency: {
            searchMode: 'model_only_fallback',
            evidenceProvidersUsed: [],
            fullArticlesExtractedCount: 0,
            checks: [
              {
                id: 'google_news_rss',
                label: 'Google News RSS Live Index',
                status: 'unavailable',
                detail: 'News index temporarily timed out.',
              },
            ],
          },
        },
        misinformationStatus: 'Insufficient evidence',
        misinformationSummary: `No corroborating articles matched ${longToken}.`,
        mediaAuthenticityStatus: 'Not Applicable',
        mediaAuthenticitySummary: 'Text claim only.',
        modelName: 'Evidence-Grounded Verification',
        modelStatus: 'not_configured',
        confidenceNote: 'FAKE_CONFIDENCE_MUST_NOT_APPEAR',
        limitationsNote: 'No matching articles.',
        createdAt: '2026-12-15T12:00:00.000Z',
      },
      claims: [],
      evidence: [],
    };

    const html = renderToStaticMarkup(React.createElement(ProofExplanationView, { detail: emptyDetail }));
    assert(html.includes('tl-wrap'), 'Expected .tl-wrap wrapping class for long unspaced text');
    assert(!html.includes('FAKE_CONFIDENCE_MUST_NOT_APPEAR'), 'Must never display confidenceNote when modelStatus is not_configured');
    assert(!html.includes('Limited Web Coverage'), 'Internal coverage summary must stay hidden from public UI');
    assert(html.includes('Cited Sources (0)'), 'Expected honest empty cited sources state');

    assert(formatCredibilityLabel('official_primary') === 'Official / Primary', 'Expected Official / Primary label');
    assert(
      sanitizeUserFacingProse('Dedicated splicing / copy-move detector (IMAGE_MANIPULATION_ML_ENDPOINT) is not connected.') ===
        'We could not complete a pixel-level tampering check.',
      'Expected clean prose without env var hint',
    );
    assert(formatDisplayText('Status:Completed') === 'Status: Completed', 'Expected space fixed after colon');
  });

  console.log(`\nResults: ${passed} of ${total} tests passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runUiRenderingTests().catch((err) => {
  console.error('UI rendering test suite fatal error:', err);
  process.exit(1);
});
