import React from 'react';
import { MediaScannerPage } from './MediaScannerPage.tsx';

export function VideoAnalysisPage({
  isDemo = false,
  onNavigate,
}: {
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}) {
  return <MediaScannerPage modality="video" isDemo={isDemo} onNavigate={onNavigate} />;
}

export default VideoAnalysisPage;
