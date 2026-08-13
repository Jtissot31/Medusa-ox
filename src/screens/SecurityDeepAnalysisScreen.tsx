/**
 * Analyse approfondie — systèmes / protocoles, failles anonymat+crypto,
 * solutions P0–P2, matrice forensic. Contenu aligné sur
 * docs/SECURITY_HARDENING_BRIEF_FOR_AI.md (pas de claims impossibles).
 */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  Ban,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  KeyRound,
  Layers,
  Lock,
  Route,
  Search,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from '../components/icons/lucide';
import { OxCard, OxScreen, OxText } from '../components/ui';
import { colors, radius, space, typography } from '../constants/theme';

export type SecurityDeepAnalysisScreenProps = {
  onBack: () => void;
};

type EvalMode = 'current' | 'hardened';
type Coverage = 'protege' | 'partiel' | 'non' | 'propose';
type Priority = 'P0' | 'P1' | 'P2';

const BRIEF_PATH = 'docs/SECURITY_HARDENING_BRIEF_FOR_AI.md';

const EVAL_MODES: { id: EvalMode; label: string }[] = [
  { id: 'current', label: 'Aujourd’hui' },
  { id: 'hardened', label: 'Après durcissement / natif' },
];

const HERO_BY_MODE: Record<EvalMode, string> = {
  current:
    'Analyse poussée, code-backed : ce que MEDUSA OX chiffre vraiment aujourd’hui (web / Expo Go), où l’anonymat et la crypto cassent, et ce qu’on ne peut pas promettre. Pas d’anonymat 100 %, pas d’interception impossible.',
  hardened:
    'Même analyse sous le scénario « build natif prebuild + roadmap P0–P2 ». SQLCipher / FLAG_SECURE / multi-hop réel / ratchet améliorent le coût pour l’adversaire — pas Tor magique ni Signal Protocol inventé.',
};

type ProtocolRow = {
  name: string;
  tech: string;
  plain: string;
  noteCurrent: string;
  noteHardened: string;
};

const PROTOCOLS: ProtocolRow[] = [
  {
    name: 'BIP-39 → Argon2id → Ed25519',
    tech: '12 mots · Argon2id t=2 m=16 MiB · seed Ed25519 · id ox:+SHA-256',
    plain:
      'Ta phrase secrète devient une identité crypto longue durée. Le réseau te voit via une empreinte, pas ton pseudo.',
    noteCurrent: 'Actif — Argon2 volontairement « mobile-faible »',
    noteHardened: 'Actif — ↑ m/t Argon2 natif (P1) + seed SecureStore HW',
  },
  {
    name: 'X25519 + AES-256-GCM (DM / médias)',
    tech: 'ECDH → HKDF DM-ROOT · AES-GCM nonce 12 · OXMEDIA:2 chunks',
    plain:
      'Les messages et photos partent dans une boîte que seul ton ami peut ouvrir. Le relais voit un blob opaque.',
    noteCurrent: 'E2EE réel — racine liée à l’identité (PFS faible)',
    noteHardened: 'E2EE + ratchet / scellé historique (P1) pour post-compromise',
  },
  {
    name: 'Sender Keys (groupes)',
    tech: 'HMAC-SHA256 chain → message key · nonce déterministe',
    plain:
      'Chaque membre a sa chaîne de clés. Style Signal Sender Keys, pas le Double Ratchet complet.',
    noteCurrent: 'Actif — pas de catch-up skipped keys',
    noteHardened: 'Fenêtre skipped keys bornée (P1.8)',
  },
  {
    name: 'Oignon 3 hops (WebSocket)',
    tech: '3× (X25519 éphémère + HKDF ONION + AES-GCM) · ≠ Tor',
    plain:
      'Trois enveloppes sur le trajet. Ce n’est pas le réseau Tor : en dev, souvent un seul process qui unwrap tout.',
    noteCurrent: 'Simulation / seeds déterministes publics',
    noteHardened: 'Multi-host + clés non dérivables + wss (P0/P1) — toujours ≠ Tor',
  },
  {
    name: 'Alias index aveugle',
    tech: 'SHA-256(pepper ‖ alias) · pepper protocole public',
    plain:
      'Le relais range les demandes sous un hash, pas le texte de l’alias. Si l’alias est deviné, l’index se recalcule.',
    noteCurrent: 'Blind index OK · seal encore lié à l’alias',
    noteHardened: 'Seal ≠ f(alias seul) via ECDH publié (P0.4)',
  },
  {
    name: 'SQLCipher + SecureStore + Vault PIN',
    tech: 'useSQLCipher · Keychain/Keystore · PBKDF2 wrap 3 slots',
    plain:
      'Coffre disque + secrets OS + PIN principal / leurre / contrainte — seulement quand le binaire le permet.',
    noteCurrent: 'Web/Expo Go : SQLCipher refusé · web SecureStore=localStorage',
    noteHardened: 'Prebuild : SQLCipher + Keystore + leurre DB actifs',
  },
  {
    name: 'Écran / hold-to-reveal / WebRTC',
    tech: 'FLAG_SECURE · masques JS · signalisation AES-GCM + DTLS-SRTP',
    plain:
      'Moins de captures OS « propres », messages masqués jusqu’à l’appui long, appels avec média chiffré côté stack.',
    noteCurrent: 'Web stub · Expo Go VoIP média absent',
    noteHardened: 'Natif : FLAG_SECURE + react-native-webrtc + TURN prod',
  },
];

type FlawRow = {
  title: string;
  domain: 'Anonymat' | 'Crypto' | 'Local' | 'UI' | 'Relais';
  body: string;
  current: string;
  hardened: string;
};

const FLAWS: FlawRow[] = [
  {
    title: 'Relais malice / mono-opérateur',
    domain: 'Anonymat',
    body:
      'Seeds SHA256("MEDUSA-OX-RELAY-…") publics + unwrap 3 hops in-process : un opérateur voit toute la route logique. Oignon cosmétique ≠ multi-AS Tor.',
    current: 'Faible anonymat réseau en dev',
    hardened: 'P0.3 + P1.4 multi-host — corrélation timing toujours possible',
  },
  {
    title: 'Métadonnées & mailbox sans preuve',
    domain: 'Anonymat',
    body:
      'Subscribe par fingerprint sans preuve Ed25519 : un tiers peut observer timing / volume. Tailles, timing, fingerprints restent exposables.',
    current: 'Métadonnées ouvertes',
    hardened: 'P0.1 auth subscribe + padding tailles (P1.5)',
  },
  {
    title: 'PFS faible / keyring d’époques',
    domain: 'Crypto',
    body:
      'Racine DM = f(identité longue durée, conversationId). Compromis x25519 ⇒ re-dérivation. Les ~64 époques gardées localement ≠ Double Ratchet.',
    current: 'Rotation ≠ forward secrecy forte',
    hardened: 'P1.1 ratchet + P1.2 ne plus garder N époques indéfiniment',
  },
  {
    title: 'SecureStore web = localStorage',
    domain: 'Local',
    body:
      'Sur web, les « secrets » ne sont pas Keychain. XSS / extractions navigateur = lecture directe.',
    current: 'Web : non HW',
    hardened: 'Cible principale = build natif ; web reste dégradé',
  },
  {
    title: 'Pas de SQLCipher sur Expo Go',
    domain: 'Local',
    body:
      'Constants.appOwnership === expo → open SQLCipher refusé. Historique en Maps mémoire — pas un coffre disque.',
    current: 'Indisponible',
    hardened: 'expo prebuild + run:* obligatoire',
  },
  {
    title: 'Oignon ≠ Tor',
    domain: 'Anonymat',
    body:
      'Pas de directory consensus, pas d’obfs4, pas de multi-relais indépendants par défaut. Ne pas vendre « anonymat Tor ».',
    current: 'Maison 3 hops',
    hardened: 'Option Tor/Snowflake = P2 long terme seulement',
  },
  {
    title: 'QR / clipboard / shoulder surfing',
    domain: 'UI',
    body:
      'QR invite = capability (token + clés). Logs, screenshots, regard par-dessus l’épaule. Hold-to-reveal aide ; caméra externe non.',
    current: 'Partiel (masques JS)',
    hardened: 'Partiel + FLAG_SECURE — caméra externe hors scope',
  },
  {
    title: 'Appareil déverrouillé + session ouverte',
    domain: 'Local',
    body:
      'UI lisible. Biométrie / lock d’app aident avant, pas après. Forensics mémoire (RAM, cold boot) hors portée JS.',
    current: 'Non couvert',
    hardened: 'Non couvert — wipe natif / isolate secrets = P2',
  },
  {
    title: 'MITM transport (ws://)',
    domain: 'Relais',
    body:
      'Contenu E2EE opaque, mais métadonnées et active MitM sur LAN hostile si pas wss + pinning.',
    current: 'ws:// fréquent en dev',
    hardened: 'P0.3 wss + pinning prod',
  },
  {
    title: 'Reports modération plaintext',
    domain: 'Relais',
    body:
      '`messageBody` clair sur /moderation/report contredit « le serveur ne voit jamais le texte » pour ce chemin.',
    current: 'Fuite contenu via report',
    hardened: 'P0.2 reports chiffrés / redactés',
  },
];

type SolutionRow = {
  id: string;
  priority: Priority;
  title: string;
  gap: string;
  action: string;
  needsNative: boolean;
};

const SOLUTIONS: SolutionRow[] = [
  {
    id: 'P0.1',
    priority: 'P0',
    title: 'Auth subscribe mailbox',
    gap: 'Observateur qui poll les fingerprints',
    action:
      'Challenge Ed25519 (sig sur nonce relais) avant delivery — websocket.ts + relay/src/index.ts.',
    needsNative: false,
  },
  {
    id: 'P0.2',
    priority: 'P0',
    title: 'Reports sans plaintext',
    gap: 'Opérateur relais lit messageBody',
    action:
      'Hash / excerpt / ciphertext côté client ; relais refuse le clair — moderation/report.ts.',
    needsNative: false,
  },
  {
    id: 'P0.3',
    priority: 'P0',
    title: 'Seeds relais + wss',
    gap: 'Clés hop dérivables du repo + MITM ws://',
    action:
      'Seeds non déterministes en prod ; documenter monolithe ≠ multi-op ; wss + pinning.',
    needsNative: false,
  },
  {
    id: 'P0.4',
    priority: 'P0',
    title: 'Seal contact ≠ alias seul',
    gap: 'Alias connu ⇒ déchiffrer demandes',
    action:
      'ECDH vers clé publiée sous blind index (ou OP RF opaque) — handshakeSignaling.ts.',
    needsNative: false,
  },
  {
    id: 'P0.5',
    priority: 'P0',
    title: 'Honnêteté Expo Go',
    gap: 'User confond Go et natif « coffre »',
    action:
      'Bannière / soft-block features vault ; CTA prebuild (déjà partiel dans Protocoles).',
    needsNative: true,
  },
  {
    id: 'P1.1',
    priority: 'P1',
    title: 'Ratchet DM',
    gap: 'PFS faible post-compromise',
    action:
      'Éphémères per-message ou chain ratchet — breaking protocol ; pas un faux Double Ratchet.',
    needsNative: false,
  },
  {
    id: 'P1.3–4',
    priority: 'P1',
    title: 'Argon2↑ + multi-hop réel',
    gap: 'Brute-force mnemonic + oignon cosmétique',
    action:
      'Argon2id plus fort natif ; entry≠middle≠exit multi-host, directory authentifié. Tor (Orbot/libtor) reste optionnel — « Tor 3-hop when available », fallback LAN documenté.',
    needsNative: true,
  },
  {
    id: 'P1.5',
    priority: 'P1',
    title: 'Tor native + SOCKS WS',
    gap: 'RN WebSocket ≠ SOCKS ; pas de libtor dans ce build',
    action:
      'Lier modules/tor-proxy (Orbot + probe SOCKS) ou VPN transparent ; TcpSocket+SOCKS pour tunnel WS. Train & wagons (2048 o) déjà côté client/relais.',
    needsNative: true,
  },
  {
    id: 'P2.1–2',
    priority: 'P2',
    title: 'Signal Protocol / Tor optionnel',
    gap: 'Pas de X3DH·DR ; pas Tor-grade',
    action:
      'Évaluer lib Signal ou MLS ; Tor/Snowflake en option. Gros rewrite — ne pas bricoler. Couche TorProxy + Train déjà amorcée.',
    needsNative: true,
  },
];

type MatrixRow = {
  attack: string;
  current: Coverage;
  currentDetail: string;
  hardened: Coverage;
  hardenedDetail: string;
  proposed: string;
};

const MATRIX: MatrixRow[] = [
  {
    attack: 'Écoute Wi‑Fi / opérateur (contenu)',
    current: 'protege',
    currentDetail: 'AES-GCM + oignon opaque',
    hardened: 'protege',
    hardenedDetail: 'Identique E2EE',
    proposed: 'Maintenir ; wss pour métadonnées',
  },
  {
    attack: 'Opérateur relais « curieux »',
    current: 'partiel',
    currentDetail: 'Pas plaintext E2EE ; meta + reports clair',
    hardened: 'partiel',
    hardenedDetail: 'P0.2 + auth mailbox',
    proposed: 'Sealed sender (P2.4)',
  },
  {
    attack: 'Corrélation timing multi-AS',
    current: 'non',
    currentDetail: 'Oignon ≠ Tor',
    hardened: 'non',
    hardenedDetail: 'Multi-hop aide peu vs AS mondial',
    proposed: 'Tor optionnel P2 — jamais « 100 % »',
  },
  {
    attack: 'Extraction disque (appareil verrouillé)',
    current: 'non',
    currentDetail: 'Pas SQLCipher web/Go',
    hardened: 'partiel',
    hardenedDetail: 'SQLCipher + SecureStore',
    proposed: 'Prebuild obligatoire',
  },
  {
    attack: 'Forensics mémoire / cold boot',
    current: 'non',
    currentDetail: 'Clés en RAM JS',
    hardened: 'non',
    hardenedDetail: 'Hermes ≠ mlock',
    proposed: 'Isolate secrets natif P2.6',
  },
  {
    attack: 'Shoulder surfing / capture OS',
    current: 'partiel',
    currentDetail: 'Hold-to-reveal ; FLAG stub web',
    hardened: 'partiel',
    hardenedDetail: 'FLAG_SECURE + flou switcher',
    proposed: 'Caméra externe hors scope',
  },
  {
    attack: 'QR / invite capability leak',
    current: 'partiel',
    currentDetail: 'Token+clés si capturé',
    hardened: 'partiel',
    hardenedDetail: 'Même modèle',
    proposed: 'TTL court + one-shot déjà partiel',
  },
  {
    attack: 'MITM ws:// LAN',
    current: 'partiel',
    currentDetail: 'Contenu opaque ; meta exposée',
    hardened: 'propose',
    hardenedDetail: 'wss + pinning P0.3',
    proposed: 'Refuser ws:// hors dev',
  },
  {
    attack: 'Mailbox eavesdrop metadata',
    current: 'non',
    currentDetail: 'Subscribe sans preuve',
    hardened: 'propose',
    hardenedDetail: 'Auth Ed25519 P0.1',
    proposed: 'PoW + rate-limit P1.6',
  },
  {
    attack: 'Compromis identité longue durée',
    current: 'non',
    currentDetail: 'Racines DM re-dérivables',
    hardened: 'propose',
    hardenedDetail: 'Ratchet P1.1',
    proposed: 'Signal/MLS P2.1 si rewrite',
  },
  {
    attack: 'Malware / root / OS hostile',
    current: 'non',
    currentDetail: 'Hors portée app',
    hardened: 'non',
    hardenedDetail: 'Inchangé',
    proposed: 'Attestation P2.5 (contournable)',
  },
  {
    attack: 'Coercition légère (PIN)',
    current: 'partiel',
    currentDetail: 'Leurre limité sans SQLCipher',
    hardened: 'partiel',
    hardenedDetail: 'Principal / leurre / duress',
    proposed: 'UX duress + shake natif',
  },
];

function coverageMeta(c: Coverage): { label: string; color: string; bg: string } {
  switch (c) {
    case 'protege':
      return { label: 'Protégé', color: colors.success, bg: colors.successMuted };
    case 'partiel':
      return { label: 'Partiel', color: colors.warning, bg: colors.warningMuted };
    case 'propose':
      return {
        label: 'Solution proposée',
        color: colors.primary,
        bg: colors.primaryMuted,
      };
    default:
      return { label: 'Non couvert', color: colors.danger, bg: colors.dangerMuted };
  }
}

function priorityMeta(p: Priority): { color: string; bg: string } {
  switch (p) {
    case 'P0':
      return { color: colors.danger, bg: colors.dangerMuted };
    case 'P1':
      return { color: colors.warning, bg: colors.warningMuted };
    default:
      return { color: colors.textSecondary, bg: colors.surfaceElevated };
  }
}

export function SecurityDeepAnalysisScreen({
  onBack,
}: SecurityDeepAnalysisScreenProps) {
  const [mode, setMode] = useState<EvalMode>('current');
  const [open, setOpen] = useState({
    protocols: true,
    flaws: true,
    solutions: false,
    matrix: false,
  });

  const toggle = (key: keyof typeof open) =>
    setOpen((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          hitSlop={12}
          style={({ pressed }) => [styles.backChip, pressed && styles.pressed]}
          accessibilityLabel="Retour"
        >
          <ChevronLeft size={20} strokeWidth={2} color={colors.primary} />
          <OxText variant="label" cyber>
            Retour
          </OxText>
        </Pressable>
        <Text style={[styles.brand, styles.brandCentered]} numberOfLines={1}>
          Analyse
        </Text>
        <View style={styles.backSpacer} />
      </View>

      <OxScreen contentStyle={styles.scrollContent}>
        <OxCard style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <Search size={22} strokeWidth={2} color={colors.primary} />
          </View>
          <OxText variant="title">Analyse approfondie</OxText>
          <OxText variant="caption" muted>
            {HERO_BY_MODE[mode]}
          </OxText>
          <View style={styles.briefRow}>
            <FileText size={14} strokeWidth={2} color={colors.textMuted} />
            <OxText variant="mono" style={styles.briefPath}>
              {BRIEF_PATH}
            </OxText>
          </View>
          <OxText variant="caption" muted>
            Brief pour handoff IA — claims = chemins de fichiers, pas marketing.
          </OxText>
        </OxCard>

        <View style={styles.segmentTrack}>
          {EVAL_MODES.map((tab) => {
            const active = mode === tab.id;
            return (
              <Pressable
                key={tab.id}
                onPress={() => setMode(tab.id)}
                style={[styles.segmentItem, active && styles.segmentItemActive]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={tab.label}
              >
                <Text
                  style={[
                    styles.segmentLabel,
                    active && styles.segmentLabelActive,
                  ]}
                  numberOfLines={2}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Collapsible
          icon={Layers}
          title="1 · Systèmes & protocoles"
          subtitle="Réels uniquement — technique + langage simple"
          open={open.protocols}
          onToggle={() => toggle('protocols')}
        >
          {PROTOCOLS.map((p, i) => (
            <View
              key={p.name}
              style={[styles.itemBlock, i > 0 && styles.divider]}
            >
              <OxText variant="label">{p.name}</OxText>
              <OxText variant="mono" style={styles.techLine}>
                {p.tech}
              </OxText>
              <OxText variant="caption" muted>
                {p.plain}
              </OxText>
              <OxText variant="caption" style={styles.etatLine}>
                {mode === 'current' ? p.noteCurrent : p.noteHardened}
              </OxText>
            </View>
          ))}
        </Collapsible>

        <Collapsible
          icon={TriangleAlert}
          title="2 · Failles / angles d’attaque"
          subtitle="Anonymat + crypto — angles réalistes"
          open={open.flaws}
          onToggle={() => toggle('flaws')}
        >
          {FLAWS.map((f, i) => (
            <View
              key={f.title}
              style={[styles.itemBlock, i > 0 && styles.divider]}
            >
              <View style={styles.flawTop}>
                <OxText variant="label" style={styles.flex1}>
                  {f.title}
                </OxText>
                <View style={[styles.badge, { backgroundColor: colors.warningMuted }]}>
                  <OxText variant="caption" style={{ color: colors.warning }}>
                    {f.domain}
                  </OxText>
                </View>
              </View>
              <OxText variant="caption" muted>
                {f.body}
              </OxText>
              <OxText variant="caption" style={styles.etatLine}>
                {mode === 'current' ? f.current : f.hardened}
              </OxText>
            </View>
          ))}
        </Collapsible>

        <Collapsible
          icon={KeyRound}
          title="3 · Solutions concrètes"
          subtitle="Par gap majeur — P0 / P1 / P2 + prebuild si besoin"
          open={open.solutions}
          onToggle={() => toggle('solutions')}
        >
          {SOLUTIONS.map((s, i) => {
            const prio = priorityMeta(s.priority);
            return (
              <View
                key={s.id}
                style={[styles.itemBlock, i > 0 && styles.divider]}
              >
                <View style={styles.flawTop}>
                  <View style={[styles.badge, { backgroundColor: prio.bg }]}>
                    <OxText variant="caption" style={{ color: prio.color }}>
                      {s.id}
                    </OxText>
                  </View>
                  {s.needsNative ? (
                    <View
                      style={[
                        styles.badge,
                        { backgroundColor: colors.primaryMuted },
                      ]}
                    >
                      <OxText
                        variant="caption"
                        style={{ color: colors.primary }}
                      >
                        Natif / prebuild
                      </OxText>
                    </View>
                  ) : null}
                </View>
                <OxText variant="label">{s.title}</OxText>
                <OxText variant="caption" muted>
                  Gap : {s.gap}
                </OxText>
                <OxText variant="caption" muted>
                  {s.action}
                </OxText>
              </View>
            );
          })}
          <View style={[styles.itemBlock, styles.divider]}>
            <OxText variant="caption" muted>
              Commandes natif : npx expo prebuild && npx expo run:android|ios —
              n’achète ni Tor, ni Signal Protocol, ni immunité malware.
            </OxText>
          </View>
        </Collapsible>

        <Collapsible
          icon={ShieldCheck}
          title="4 · Forensic & espionnage"
          subtitle="Matrice : Protégé / Partiel / Non couvert / Solution proposée"
          open={open.matrix}
          onToggle={() => toggle('matrix')}
        >
          {MATRIX.map((row, i) => {
            const cov =
              mode === 'current' ? row.current : row.hardened;
            const detail =
              mode === 'current' ? row.currentDetail : row.hardenedDetail;
            const meta = coverageMeta(cov);
            return (
              <View
                key={row.attack}
                style={[styles.itemBlock, i > 0 && styles.divider]}
              >
                <View style={styles.flawTop}>
                  <OxText variant="label" style={styles.flex1}>
                    {row.attack}
                  </OxText>
                  <View style={[styles.badge, { backgroundColor: meta.bg }]}>
                    <OxText variant="caption" style={{ color: meta.color }}>
                      {meta.label}
                    </OxText>
                  </View>
                </View>
                <OxText variant="caption" muted>
                  {detail}
                </OxText>
                <OxText variant="caption" style={styles.etatLine}>
                  Piste : {row.proposed}
                </OxText>
              </View>
            );
          })}
        </Collapsible>

        <OxCard style={styles.footerCard}>
          <View style={styles.sectionHeaderRow}>
            <BookOpen size={16} strokeWidth={2} color={colors.primary} />
            <OxText variant="label">Modèle de menace (honnête)</OxText>
          </View>
          <View style={styles.limitRow}>
            <Check size={16} strokeWidth={2} color={colors.success} />
            <OxText variant="caption" muted style={styles.flex1}>
              Dans le scope : observateur réseau passif, relais curieux sans clés
              user, extraction disque verrouillé (natif), shoulder surfing basique,
              coercition légère (PIN leurre).
            </OxText>
          </View>
          <View style={[styles.limitRow, styles.divider]}>
            <Ban size={16} strokeWidth={2} color={colors.warning} />
            <OxText variant="caption" muted style={styles.flex1}>
              Hors scope : labo mémoire, malware/root, adversaire Tor-grade,
              caméra externe, anonymat absolu. Objectif = maximiser le coût, pas
              l’impossibilité d’interception.
            </OxText>
          </View>
          <View style={[styles.limitRow, styles.divider]}>
            <Lock size={16} strokeWidth={2} color={colors.primary} />
            <OxText variant="caption" muted style={styles.flex1}>
              Max réaliste : E2EE contenu + (après durcissement) coffre SQLCipher,
              auth mailbox, reports sans clair, oignon multi-op, PFS renforcée —
              jamais « 100 % anonyme / ininterceptable ».
            </OxText>
          </View>
          <View style={[styles.limitRow, styles.divider]}>
            <Route size={16} strokeWidth={2} color={colors.textMuted} />
            <OxText variant="mono" style={[styles.briefPath, styles.flex1]}>
              Source : {BRIEF_PATH}
            </OxText>
          </View>
        </OxCard>
      </OxScreen>
    </View>
  );
}

function Collapsible({
  icon: Icon,
  title,
  subtitle,
  open,
  onToggle,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.collapseWrap}>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [
          styles.collapseHead,
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <View style={styles.collapseTitles}>
          <View style={styles.sectionHeaderRow}>
            <Icon size={16} strokeWidth={2} color={colors.primary} />
            <OxText variant="label">{title}</OxText>
          </View>
          <OxText variant="caption" muted>
            {subtitle}
          </OxText>
        </View>
        {open ? (
          <ChevronDown size={18} strokeWidth={2} color={colors.textMuted} />
        ) : (
          <ChevronRight size={18} strokeWidth={2} color={colors.textMuted} />
        )}
      </Pressable>
      {open ? <OxCard style={styles.sectionCard}>{children}</OxCard> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.sm,
  },
  backChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 72,
  },
  backSpacer: {
    minWidth: 72,
  },
  brand: {
    color: colors.text,
    fontSize: typography.size.xl,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  brandCentered: {
    flex: 1,
    textAlign: 'center',
  },
  scrollContent: {
    paddingTop: space.xs,
    gap: space.md,
    paddingBottom: space.xxl,
  },
  heroCard: {
    gap: space.sm,
  },
  heroIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryMuted,
  },
  briefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.xs,
  },
  briefPath: {
    fontSize: typography.micro,
    color: colors.textSecondary,
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: colors.scopeTrack,
    borderRadius: radius.lg,
    padding: 3,
    gap: 2,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: radius.md,
  },
  segmentItemActive: {
    backgroundColor: colors.scopeActive,
  },
  segmentLabel: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
  },
  segmentLabelActive: {
    color: colors.primary,
  },
  collapseWrap: {
    gap: space.sm,
  },
  collapseHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.xs,
    paddingTop: space.sm,
  },
  collapseTitles: {
    flex: 1,
    gap: 4,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  sectionCard: {
    gap: 0,
  },
  itemBlock: {
    gap: 6,
    paddingVertical: space.md,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  techLine: {
    fontSize: typography.micro,
    color: colors.textSecondary,
  },
  etatLine: {
    color: colors.primary,
    marginTop: 2,
  },
  flawTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    flexWrap: 'wrap',
  },
  badge: {
    paddingHorizontal: space.sm,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  flex1: {
    flex: 1,
  },
  footerCard: {
    gap: space.sm,
  },
  limitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.sm,
  },
  pressed: {
    opacity: 0.88,
  },
});
