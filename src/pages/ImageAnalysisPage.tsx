import React from 'react';
import { MediaScannerPage } from './MediaScannerPage.tsx';

export function ImageAnalysisPage({
  isDemo = false,
  onNavigate,
}: {
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}) {
  return <MediaScannerPage modality="image" isDemo={isDemo} onNavigate={onNavigate} />;
}
