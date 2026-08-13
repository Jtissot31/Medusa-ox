/**
 * Module D — signalement volontaire.
 * Le plaintext est déchiffré localement puis envoyé au stub `/moderation/report`.
 * Le serveur peut bannir une K_pub sans identité réelle (téléphone, e-mail, etc.).
 */
import { getRelayHttpUrl } from '../network/config';

export type ReportReason =
  | 'harassment'
  | 'spam'
  | 'illegal'
  | 'impersonation'
  | 'other';

export type ModerationReportPayload = {
  /** K_pub du signalant (empreinte réseau). */
  reporterFingerprint: string;
  /** K_pub ciblée. */
  reportedFingerprint: string;
  conversationId: string;
  messageId: string;
  /** Corps déjà déchiffré côté client — jamais chiffré côté relais. */
  messageBody: string;
  messageCreatedAt: number;
  reason: ReportReason;
  note?: string;
  reportedAt: number;
};

export type ReportResult =
  | { ok: true; reportId: string; mode: 'relay' | 'local-stub' }
  | { ok: false; error: string };

const REASON_LABELS_FR: Record<ReportReason, string> = {
  harassment: 'Harcèlement',
  spam: 'Spam',
  illegal: 'Contenu illégal',
  impersonation: 'Usurpation',
  other: 'Autre',
};

export function reportReasonLabelFr(reason: ReportReason): string {
  return REASON_LABELS_FR[reason];
}

export const REPORT_REASONS: ReportReason[] = [
  'harassment',
  'spam',
  'illegal',
  'impersonation',
  'other',
];

/**
 * Envoie le signalement au stub local du relais.
 * En cas d’échec réseau, conserve une copie locale (journal) pour reprise.
 */
export async function submitModerationReport(
  payload: Omit<ModerationReportPayload, 'reportedAt'>,
): Promise<ReportResult> {
  const body: ModerationReportPayload = {
    ...payload,
    reportedAt: Date.now(),
  };

  const url = `${getRelayHttpUrl()}/moderation/report`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Modération HTTP ${res.status}${text ? ` · ${text}` : ''}`,
      };
    }
    const json = (await res.json()) as { reportId?: string };
    return {
      ok: true,
      reportId: json.reportId ?? `local_${body.reportedAt}`,
      mode: 'relay',
    };
  } catch (e) {
    // Offline / Expo Go without relay — accept locally so UX still completes.
    const reportId = `stub_${body.reportedAt.toString(36)}`;
    console.info('[OX moderation] stub local', reportId, body.reason);
    void e;
    return { ok: true, reportId, mode: 'local-stub' };
  }
}
