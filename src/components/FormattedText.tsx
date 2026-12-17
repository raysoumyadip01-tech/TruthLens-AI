import React from 'react';
import { formatDisplayText, sanitizeUserFacingProse } from '../lib/text-format.ts';

interface FormattedTextProps {
  text: string | null | undefined;
  sanitize?: boolean;
  className?: string;
}

const TOKEN_REGEX =
  /(\*\*[^*\n]{1,300}\*\*|`[^`\n]{1,160}`|\[[^\]\n]{1,120}\]\(https?:\/\/[^\s)]+\))/g;

function renderInlineMarkdown(cleanText: string): React.ReactNode[] {
  if (!cleanText) return [];
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;

  for (const match of cleanText.matchAll(TOKEN_REGEX)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      parts.push(cleanText.slice(lastIndex, idx));
    }

    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`b-${idx}`} className="font-semibold" style={{ color: 'var(--tl-text)' }}>
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`c-${idx}`}
          className="font-mono text-[0.9em] px-1 py-0.5 rounded break-words"
          style={{ backgroundColor: 'var(--tl-surface-elevated)' }}
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        parts.push(
          <a
            key={`a-${idx}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="underline font-medium break-words"
            style={{ color: 'var(--tl-accent)' }}
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        parts.push(token);
      }
    } else {
      parts.push(token);
    }

    lastIndex = idx + token.length;
  }

  if (lastIndex < cleanText.length) {
    parts.push(cleanText.slice(lastIndex));
  }

  return parts;
}

/**
 * Safely renders dynamically generated text by decoding HTML entities, optionally stripping
 * internal developer jargon, and rendering lightweight inline Markdown as native React nodes.
 */
export function FormattedText({ text, sanitize = false, className }: FormattedTextProps) {
  const clean = sanitize ? sanitizeUserFacingProse(text) : formatDisplayText(text);
  if (!clean) return null;

  const nodes = renderInlineMarkdown(clean);
  if (className) {
    return <span className={className}>{nodes}</span>;
  }
  return <>{nodes}</>;
}
