import React from 'react';
import { TextScannerPage } from './TextScannerPage.tsx';

export function FactCheckPage({
  isDemo = false,
  onNavigate,
}: {
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}) {
  return <TextScannerPage isDemo={isDemo} onNavigate={onNavigate} />;
}
