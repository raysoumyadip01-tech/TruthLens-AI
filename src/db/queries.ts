import { and, count, desc, eq, ilike, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  claims,
  evidenceItems,
  investigations,
  users,
  type FileMetadataRecord,
  type ProofExplanation,
} from './schema.ts';

const OWNER_ADMIN_EMAIL = 'soumyadipray2006@gmail.com';

async function withDbRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = String((err as Error)?.message || '').toLowerCase();
      const code = String((err as { code?: string })?.code || '');
      const transient =
        code === 'ECONNRESET' ||
        code === 'ETIMEDOUT' ||
        code === '57P01' ||
        msg.includes('connection terminated') ||
        msg.includes('timeout');
      if (!transient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
  throw lastError;
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null,
  emailVerified = false,
) {
  try {
    const cleanEmail = email.trim().toLowerCase();
    const initialRole = cleanEmail === OWNER_ADMIN_EMAIL && emailVerified ? 'admin' : 'analyst';

    const existing = await withDbRetry(() =>
      db.select().from(users).where(eq(users.uid, uid)).limit(1),
    );
    if (existing.length > 0) {
      if (cleanEmail && existing[0].email !== cleanEmail) {
        const updated = await db
          .update(users)
          .set({
            email: cleanEmail,
            updatedAt: new Date(),
          })
          .where(eq(users.uid, uid))
          .returning();
        return updated[0];
      }
      return existing[0];
    }

    const result = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        displayName: displayName?.trim() || null,
        role: initialRole,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Failed to load user profile.', { cause: error });
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: {
    displayName?: string | null;
    themePreference?: string;
    cookieConsent?: string;
  },
) {
  try {
    const patch: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (updates.displayName !== undefined) {
      patch.displayName = updates.displayName;
    }
    if (updates.themePreference !== undefined) {
      patch.themePreference = updates.themePreference;
    }
    if (updates.cookieConsent !== undefined) {
      patch.cookieConsent = updates.cookieConsent;
    }

    const result = await db
      .update(users)
      .set(patch)
      .where(eq(users.uid, uid))
      .returning();

    return result[0] ?? null;
  } catch (error) {
    console.error('Database user update failed:', error);
    throw new Error('Failed to update user preferences.', { cause: error });
  }
}

export async function deleteUserByUid(uid: string) {
  try {
    const result = await db.delete(users).where(eq(users.uid, uid)).returning({ id: users.id });
    return result.length > 0;
  } catch (error) {
    console.error('Database user deletion failed:', error);
    throw new Error('Failed to delete user account.', { cause: error });
  }
}

export interface CreateInvestigationInput {
  userId: number;
  modality: 'text' | 'image' | 'video' | 'audio';
  title: string;
  sourceUrl?: string | null;
  inputContent?: string | null;
  fileMetadataJson?: FileMetadataRecord | null;
  explanationJson?: ProofExplanation | null;
  misinformationStatus: string;
  misinformationSummary: string;
  mediaAuthenticityStatus: string;
  mediaAuthenticitySummary: string;
  modelName: string;
  modelStatus: 'configured' | 'not_configured';
  confidenceNote?: string | null;
  limitationsNote: string;
  claims: Array<{
    claimText: string;
    verdict: string;
    nliModelStatus: string;
    reasoning: string;
  }>;
  evidence: Array<{
    sourceName: string;
    sourceUrl: string;
    publishedDate?: string | null;
    snippet: string;
    stance: 'supporting' | 'contradicting' | 'inconclusive';
    claimIndex?: number | null;
  }>;
}

export async function createInvestigationRecord(input: CreateInvestigationInput) {
  try {
    return await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(investigations)
        .values({
          userId: input.userId,
          modality: input.modality,
          title: input.title,
          sourceUrl: input.sourceUrl ?? null,
          inputContent: input.inputContent ?? null,
          fileMetadataJson: input.fileMetadataJson ?? null,
          explanationJson: input.explanationJson ?? null,
          misinformationStatus: input.misinformationStatus,
          misinformationSummary: input.misinformationSummary,
          mediaAuthenticityStatus: input.mediaAuthenticityStatus,
          mediaAuthenticitySummary: input.mediaAuthenticitySummary,
          modelName: input.modelName,
          modelStatus: input.modelStatus,
          confidenceNote: input.confidenceNote ?? null,
          limitationsNote: input.limitationsNote,
        })
        .returning();

      const insertedClaims: Array<typeof claims.$inferSelect> = [];
      for (const item of input.claims) {
        const [c] = await tx
          .insert(claims)
          .values({
            investigationId: created.id,
            claimText: item.claimText,
            verdict: item.verdict,
            nliModelStatus: item.nliModelStatus,
            reasoning: item.reasoning,
          })
          .returning();
        insertedClaims.push(c);
      }

      const insertedEvidence: Array<typeof evidenceItems.$inferSelect> = [];
      for (const ev of input.evidence) {
        const linkedClaimId =
          ev.claimIndex !== null &&
          ev.claimIndex !== undefined &&
          insertedClaims[ev.claimIndex]
            ? insertedClaims[ev.claimIndex].id
            : null;
        const [e] = await tx
          .insert(evidenceItems)
          .values({
            investigationId: created.id,
            claimId: linkedClaimId,
            sourceName: ev.sourceName,
            sourceUrl: ev.sourceUrl,
            publishedDate: ev.publishedDate ?? null,
            snippet: ev.snippet,
            stance: ev.stance,
          })
          .returning();
        insertedEvidence.push(e);
      }

      await tx.insert(auditLogs).values({
        userId: input.userId,
        action: `create_${input.modality}_investigation`,
        resourceType: 'investigation',
        resourceId: String(created.id),
      });

      return {
        investigation: created,
        claims: insertedClaims,
        evidence: insertedEvidence,
      };
    });
  } catch (error) {
    console.error('Failed to persist investigation:', error);
    throw new Error('Failed to save investigation report.', { cause: error });
  }
}

export async function listUserInvestigations(
  userId: number,
  filters?: { modality?: string; search?: string },
) {
  try {
    const conditions = [eq(investigations.userId, userId)];
    if (filters?.modality && filters.modality !== 'all') {
      conditions.push(eq(investigations.modality, filters.modality));
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim()}%`;
      const searchCond = or(
        ilike(investigations.title, q),
        ilike(investigations.misinformationSummary, q),
        ilike(investigations.mediaAuthenticitySummary, q),
      );
      if (searchCond) conditions.push(searchCond);
    }

    return await db
      .select()
      .from(investigations)
      .where(and(...conditions))
      .orderBy(desc(investigations.createdAt))
      .limit(100);
  } catch (error) {
    console.error('Failed to list investigations:', error);
    throw new Error('Failed to fetch analysis history.', { cause: error });
  }
}

export async function getUserInvestigationDetail(investigationId: number, userId: number) {
  try {
    const [record] = await db
      .select()
      .from(investigations)
      .where(and(eq(investigations.id, investigationId), eq(investigations.userId, userId)))
      .limit(1);

    if (!record) return null;

    const [claimRows, evidenceRows] = await Promise.all([
      db.select().from(claims).where(eq(claims.investigationId, record.id)),
      db.select().from(evidenceItems).where(eq(evidenceItems.investigationId, record.id)),
    ]);

    return {
      investigation: record,
      claims: claimRows,
      evidence: evidenceRows,
    };
  } catch (error) {
    console.error('Failed to fetch investigation detail:', error);
    throw new Error('Failed to fetch investigation report.', { cause: error });
  }
}

export async function deleteUserInvestigation(investigationId: number, userId: number) {
  try {
    const deleted = await db
      .delete(investigations)
      .where(and(eq(investigations.id, investigationId), eq(investigations.userId, userId)))
      .returning({ id: investigations.id });

    if (deleted.length > 0) {
      await db.insert(auditLogs).values({
        userId,
        action: 'delete_investigation',
        resourceType: 'investigation',
        resourceId: String(investigationId),
      });
    }

    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to delete investigation:', error);
    throw new Error('Failed to delete investigation report.', { cause: error });
  }
}

export async function listUserEvidence(
  userId: number,
  filters?: { stance?: string; search?: string },
) {
  try {
    const conditions = [eq(investigations.userId, userId)];
    if (filters?.stance && filters.stance !== 'all') {
      conditions.push(eq(evidenceItems.stance, filters.stance));
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim()}%`;
      const searchCond = or(
        ilike(evidenceItems.sourceName, q),
        ilike(evidenceItems.snippet, q),
        ilike(investigations.title, q),
      );
      if (searchCond) conditions.push(searchCond);
    }

    return await db
      .select({
        id: evidenceItems.id,
        investigationId: evidenceItems.investigationId,
        investigationTitle: investigations.title,
        modality: investigations.modality,
        sourceName: evidenceItems.sourceName,
        sourceUrl: evidenceItems.sourceUrl,
        publishedDate: evidenceItems.publishedDate,
        snippet: evidenceItems.snippet,
        stance: evidenceItems.stance,
        createdAt: investigations.createdAt,
      })
      .from(evidenceItems)
      .innerJoin(investigations, eq(evidenceItems.investigationId, investigations.id))
      .where(and(...conditions))
      .orderBy(desc(investigations.createdAt))
      .limit(100);
  } catch (error) {
    console.error('Failed to list evidence:', error);
    throw new Error('Failed to fetch retrieved evidence.', { cause: error });
  }
}

export async function getUserDashboardData(userId: number) {
  try {
    const [recentInvestigations, modalityGrouped, verdictGrouped, evidenceTotalRows] =
      await withDbRetry(() =>
        Promise.all([
          db
            .select()
            .from(investigations)
            .where(eq(investigations.userId, userId))
            .orderBy(desc(investigations.createdAt))
            .limit(6),
          db
            .select({
              modality: investigations.modality,
              total: count(),
            })
            .from(investigations)
            .where(eq(investigations.userId, userId))
            .groupBy(investigations.modality),
          db
            .select({
              status: investigations.misinformationStatus,
              total: count(),
            })
            .from(investigations)
            .where(eq(investigations.userId, userId))
            .groupBy(investigations.misinformationStatus),
          db
            .select({
              total: count(),
            })
            .from(evidenceItems)
            .innerJoin(investigations, eq(evidenceItems.investigationId, investigations.id))
            .where(eq(investigations.userId, userId)),
        ]),
      );

    const modalityCounts = { text: 0, image: 0, video: 0, audio: 0 };
    let totalInvestigations = 0;
    for (const row of modalityGrouped) {
      const n = Number(row.total || 0);
      totalInvestigations += n;
      if (row.modality in modalityCounts) {
        modalityCounts[row.modality as keyof typeof modalityCounts] = n;
      }
    }

    const verdictCounts: Record<string, number> = {};
    for (const row of verdictGrouped) {
      verdictCounts[row.status] = Number(row.total || 0);
    }

    return {
      totalInvestigations,
      totalEvidenceItems: Number(evidenceTotalRows[0]?.total || 0),
      modalityCounts,
      verdictCounts,
      recentInvestigations,
    };
  } catch (error) {
    console.error('Failed to fetch dashboard summary:', error);
    throw new Error('Failed to load dashboard data.', { cause: error });
  }
}
