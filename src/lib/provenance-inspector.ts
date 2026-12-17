import type { ProvenanceMetadata } from '../types/truthlens.ts';

const SOFTWARE_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /Adobe Photoshop/i, label: 'Adobe Photoshop' },
  { regex: /Adobe Lightroom/i, label: 'Adobe Lightroom' },
  { regex: /Adobe Firefly/i, label: 'Adobe Firefly' },
  { regex: /Canva/i, label: 'Canva' },
  { regex: /GIMP/i, label: 'GIMP' },
  { regex: /Midjourney/i, label: 'Midjourney' },
  { regex: /DALL-?E/i, label: 'DALL-E' },
  { regex: /OpenAI/i, label: 'OpenAI' },
  { regex: /Stable Diffusion/i, label: 'Stable Diffusion' },
  { regex: /ComfyUI/i, label: 'ComfyUI' },
  { regex: /AUTOMATIC1111/i, label: 'Automatic1111' },
  { regex: /Google\s*Generative|Imagen/i, label: 'Google Imagen' },
  { regex: /CapCut/i, label: 'CapCut' },
  { regex: /FFmpeg|Lavf/i, label: 'FFmpeg' },
  { regex: /Snapseed/i, label: 'Snapseed' },
  { regex: /Picsart/i, label: 'Picsart' },
];

/**
 * Inspects uploaded container bytes for C2PA JUMBF Content Credentials manifests,
 * IPTC DigitalSourceType declarations, and software creator strings.
 *
 * Strictly distinguishes metadata presence from cryptographic chain validation,
 * and never treats missing metadata as proof of manipulation (social platforms
 * and screenshots routinely strip EXIF, XMP, and C2PA manifests).
 */
export function inspectMediaProvenance(
  buffer: Buffer,
  modality: 'image' | 'video' | 'audio',
): ProvenanceMetadata {
  // Scan up to 1.5 MB of header/trailing metadata safely as latin1 text
  const head = buffer.subarray(0, Math.min(buffer.length, 900_000));
  const tail =
    buffer.length > 900_000
      ? buffer.subarray(Math.max(900_000, buffer.length - 400_000))
      : Buffer.alloc(0);
  const scanText = `${head.toString('latin1')}\n${tail.toString('latin1')}`;

  const hasJumbfC2pa =
    /\bjumb\b/i.test(scanText) &&
    (/c2pa/i.test(scanText) || /\bc2ma\b|\bc2cs\b|\bc2cl\b/.test(scanText));
  const hasExplicitC2paClaim =
    /c2pa\.claim|c2pa\.signature|urn:uuid:d8fec3d6|c2pa\.org/i.test(scanText);
  const c2paPresent = hasJumbfC2pa || hasExplicitC2paClaim;

  let declaredDigitalSource: string | null = null;
  if (/trainedAlgorithmicMedia/i.test(scanText)) {
    declaredDigitalSource = 'Metadata declares AI-generated media (trainedAlgorithmicMedia).';
  } else if (/compositeWithTrainedAlgorithmicMedia/i.test(scanText)) {
    declaredDigitalSource =
      'Metadata declares a composite containing AI-generated edits (compositeWithTrainedAlgorithmicMedia).';
  } else if (/compositeCapture|algorithmicallyEnhanced/i.test(scanText)) {
    declaredDigitalSource = 'Metadata declares composite or algorithmically edited capture.';
  } else if (/digitalCapture/i.test(scanText)) {
    declaredDigitalSource = 'Metadata declares direct digital camera capture (digitalCapture).';
  }

  const softwareHints: string[] = [];
  for (const pat of SOFTWARE_PATTERNS) {
    if (pat.regex.test(scanText) && !softwareHints.includes(pat.label)) {
      softwareHints.push(pat.label);
    }
    if (softwareHints.length >= 5) break;
  }

  if (c2paPresent) {
    return {
      c2paPresent: true,
      c2paStatusLabel: 'Content Credentials Detected (Signature Unverified)',
      c2paSummary:
        'Embedded Content Credentials (C2PA) data markers were detected in this file. Full cryptographic certificate-chain validation against trusted root authorities requires an external C2PA trust-list verifier.',
      declaredDigitalSource,
      softwareHints,
    };
  }

  const modalityWord = modality === 'image' ? 'image' : modality === 'video' ? 'video' : 'audio file';
  return {
    c2paPresent: false,
    c2paStatusLabel: 'No Content Credentials Present',
    c2paSummary: `No embedded Content Credentials (C2PA) manifest was found in this ${modalityWord}. Because screenshots and social apps routinely strip metadata, missing credentials do not indicate tampering.`,
    declaredDigitalSource,
    softwareHints,
  };
}
