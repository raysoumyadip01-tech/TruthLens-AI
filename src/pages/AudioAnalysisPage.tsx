import React from 'react';
import { MediaScannerPage } from './MediaScannerPage.tsx';

export function AudioAnalysisPage({
  isDemo = false,
  onNavigate,
}: {
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}) {
  return <MediaScannerPage modality="audio" isDemo={isDemo} onNavigate={onNavigate} />;
}
