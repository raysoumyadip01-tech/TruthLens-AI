import { relations } from 'drizzle-orm';
import { integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

import type {
  AudioTranscriptSegment,
  CrossModalAnalysisResult,
  DetectorResultRecord,
  FileMetadataRecord,
  MediaKeyFrame,
  MultilingualMeta,
  ProofExplanation,
} from '../types/truthlens.ts';

export type {
  AudioTranscriptSegment,
  CrossModalAnalysisResult,
  DetectorResultRecord,
  FileMetadataRecord,
  MediaKeyFrame,
  MultilingualMeta,
  ProofExplanation,
};

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('analyst'),
  themePreference: text('theme_preference').notNull().default('dark-forensic'),
  cookieConsent: text('cookie_consent').notNull().default('essential'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const investigations = pgTable('investigations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  modality: text('modality').notNull(), // text | image | video | audio
  title: text('title').notNull(),
  sourceUrl: text('source_url'),
  inputContent: text('input_content'),
  fileMetadataJson: jsonb('file_metadata_json').$type<FileMetadataRecord | null>(),
  explanationJson: jsonb('explanation_json').$type<ProofExplanation | null>(),
  misinformationStatus: text('misinformation_status').notNull(),
  misinformationSummary: text('misinformation_summary').notNull(),
  mediaAuthenticityStatus: text('media_authenticity_status').notNull(),
  mediaAuthenticitySummary: text('media_authenticity_summary').notNull(),
  modelName: text('model_name').notNull(),
  modelStatus: text('model_status').notNull(), // configured | not_configured
  confidenceNote: text('confidence_note'),
  limitationsNote: text('limitations_note').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const claims = pgTable('claims', {
  id: serial('id').primaryKey(),
  investigationId: integer('investigation_id')
    .references(() => investigations.id, { onDelete: 'cascade' })
    .notNull(),
  claimText: text('claim_text').notNull(),
  verdict: text('verdict').notNull(), // Supported | Contradicted | Unverified
  nliModelStatus: text('nli_model_status').notNull(),
  reasoning: text('reasoning').notNull(),
});

export const evidenceItems = pgTable('evidence_items', {
  id: serial('id').primaryKey(),
  investigationId: integer('investigation_id')
    .references(() => investigations.id, { onDelete: 'cascade' })
    .notNull(),
  claimId: integer('claim_id').references(() => claims.id, { onDelete: 'set null' }),
  sourceName: text('source_name').notNull(),
  sourceUrl: text('source_url').notNull(),
  publishedDate: text('published_date'),
  snippet: text('snippet').notNull(),
  stance: text('stance').notNull(), // supporting | contradicting | inconclusive
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  action: text('action').notNull(),
  resourceType: text('resource_type').notNull(),
  resourceId: text('resource_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  investigations: many(investigations),
  auditLogs: many(auditLogs),
}));

export const investigationsRelations = relations(investigations, ({ one, many }) => ({
  owner: one(users, {
    fields: [investigations.userId],
    references: [users.id],
  }),
  claims: many(claims),
  evidenceItems: many(evidenceItems),
}));

export const claimsRelations = relations(claims, ({ one, many }) => ({
  investigation: one(investigations, {
    fields: [claims.investigationId],
    references: [investigations.id],
  }),
  evidenceItems: many(evidenceItems),
}));

export const evidenceItemsRelations = relations(evidenceItems, ({ one }) => ({
  investigation: one(investigations, {
    fields: [evidenceItems.investigationId],
    references: [investigations.id],
  }),
  claim: one(claims, {
    fields: [evidenceItems.claimId],
    references: [claims.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, {
    fields: [auditLogs.userId],
    references: [users.id],
  }),
}));
