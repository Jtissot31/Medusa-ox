/**
 * Protocoles de sécurité — inventaire honnête des mécanismes réellement utilisés
 * par MEDUSA OX (pas Signal Protocol, pas Tor Browser).
 *
 * Deux lectures parallèles :
 * - Aujourd’hui (web / Expo Go) — limites actuelles
 * - Build natif (prebuild) — ce qui devient pleinement actif
 */
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  BadgeCheck,
  Ban,
  BookOpen,
  Check,
  ChevronLeft,
  Database,
  Eye,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Route,
  Shield,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from '../components/icons/lucide';
import { OxCard, OxScreen, OxText } from '../components/ui';
import { colors, radius, space, typography } from '../constants/theme';
import { getTorProxy, type TorStatus } from '../network';

export type SecurityProtocolsScreenProps = {
  onBack: () => void;
  /** Raccourci vers l’analyse approfondie (failles & solutions). */
  onOpenDeepAnalysis?: () => void;
};

type EvalMode = 'current' | 'native';
type Coverage = 'protege' | 'partiel' | 'non';

type ModeCopy = {
  plain: string;
  etat: string;
};

type ProtocolItem = {
  name: string;
  icon: LucideIcon;
  current: ModeCopy;
  native: ModeCopy;
};

type ModeProtect = {
  detail: string;
  coverage: Coverage;
};

type ProtectionItem = {
  label: string;
  current: ModeProtect;
  native: ModeProtect;
};

const EVAL_MODES: { id: EvalMode; label: string }[] = [
  { id: 'current', label: 'Aujourd’hui (web / Expo Go)' },
  { id: 'native', label: 'Avec un build natif (prebuild)' },
];

const CHILD_STEPS: { n: string; title: string; body: string }[] = [
  {
    n: '1',
    title: 'Tu ranges ton message dans une boîte',
    body:
      'Avant d’envoyer, l’app met ton texte (ou ta photo) dans une boîte verrouillée avec AES-256-GCM. Seule la bonne clé peut l’ouvrir. Même le serveur ne voit pas le contenu — seulement un paquet opaque.',
  },
  {
    n: '2',
    title: 'Tu emballes la boîte dans 3 enveloppes',
    body:
      'Comme un colis secret : enveloppe entrée → milieu → sortie. Chaque relais n’ouvre qu’une enveloppe (oignon WebSocket 3 sauts). Un relais ne voit ni le message clair, ni toute la route.',
  },
  {
    n: '3',
    title: 'Les relais passent le colis',
    body:
      'Le premier relais enlève la 1ʳᵉ couche et envoie au suivant. Le dernier dépose le colis dans la boîte aux lettres de ton ami (souvent via un alias « aveugle », sans le vrai pseudo).',
  },
  {
    n: '4',
    title: 'Ton ami ouvre avec sa clé',
    body:
      'Sur son téléphone, la clé partagée (X25519 / Sender Keys) ouvre AES-GCM. Le texte apparaît chez lui. Chez toi, le message peut rester masqué jusqu’à un appui long (hold-to-reveal).',
  },
];

const PROTOCOLS: ProtocolItem[] = [
  {
    name: 'Ed25519 (identité)',
    icon: BadgeCheck,
    current: {
      plain:
        'Ta carte d’identité crypto. Une phrase BIP-39 + Argon2id donnent une graine Ed25519. L’id réseau est ox: + empreinte SHA-256 de la clé publique. Sert aussi à signer des jetons QR ponctuels.',
      etat: 'Actif — identité longue durée',
    },
    native: {
      plain:
        'Identique : BIP-39 → Argon2id → seed Ed25519. Sur natif, la graine vit dans SecureStore (Keychain / Keystore), pas localStorage.',
      etat: 'Actif — seed en SecureStore HW',
    },
  },
  {
    name: 'X25519 ECDH',
    icon: KeyRound,
    current: {
      plain:
        'Deux téléphones se mettent d’accord sur un secret partagé sans l’écrire en clair. Sert aux clés DM, au scellement des Sender Keys, et aux couches oignon.',
      etat: 'Actif — échanges DM / groupes / oignon',
    },
    native: {
      plain:
        'Identique côté protocole. La racine DM reste dérivée de l’identité longue durée + conversationId — pas un Double Ratchet.',
      etat: 'Actif — même modèle de clés',
    },
  },
  {
    name: 'Sender Keys (groupes)',
    icon: ShieldCheck,
    current: {
      plain:
        'Chaîne style Signal (HMAC → clé message AES-GCM), pas le Double Ratchet complet. Chaque membre envoie avec sa propre chaîne ; pas de rattrapage si les numéros de message sont désordonnés.',
      etat: 'Actif — chats de groupe',
    },
    native: {
      plain:
        'Identique. Build natif ne change pas le protocole groupe — seulement où l’état est stocké (SQLCipher vs mémoire).',
      etat: 'Actif — état en SQLCipher si ouvert',
    },
  },
  {
    name: 'AES-256-GCM',
    icon: Lock,
    current: {
      plain:
        'Le cadenas du contenu : messages, média streamé, coffre local, enveloppes PIN, signalisation d’appel. Authentifie et chiffre en même temps.',
      etat: 'Actif — messages / média / vault',
    },
    native: {
      plain:
        'Identique. Sur natif, les blobs chiffrés et l’historique peuvent vivre dans SQLCipher plutôt qu’en Maps JS.',
      etat: 'Actif — + persistance chiffrée locale',
    },
  },
  {
    name: 'Oignon 3 sauts (WebSocket)',
    icon: Layers,
    current: {
      plain:
        'Routage maison entrée → milieu → sortie sur WebSocket. Chaque couche = X25519 éphémère + HKDF + AES-GCM. Ce n’est pas Tor Browser / pas le réseau Tor. En dev, les 3 hops sont souvent le même process.',
      etat: 'Actif si circuit + relais connectés',
    },
    native: {
      plain:
        'Même protocole oignon. Un build natif ne multiplie pas les opérateurs : sans relais indépendants, l’oignon reste une simulation logique.',
      etat: 'Actif — ≠ Tor / ≠ multi-opérateurs',
    },
  },
  {
    name: 'Tor (quand disponible)',
    icon: Globe,
    current: {
      plain:
        'Couche Tor optionnelle (Orbot VPN / daemon SOCKS / module tor-proxy). Sans Tor lié : fallback sur le relais LAN + oignon maison. Pas de promesse d’impossibilité de traçage — seulement « Tor 3-hop when available ».',
      etat: 'Fallback direct — Tor non lié (web / Expo Go)',
    },
    native: {
      plain:
        'Sur Android/iOS (prebuild) : module tor-proxy détecte Orbot et sonde SOCKS 9050/9150. VPN Orbot = trajet transparent ; sans Orbot / sans SOCKS → relais LAN direct. RN WebSocket ne fait pas SOCKS seul.',
      etat: 'Tor prêt (SOCKS/VPN) si Orbot actif — sinon relais LAN direct',
    },
  },
  {
    name: 'Train & wagons (obfuscation)',
    icon: Route,
    current: {
      plain:
        'Métronome 500 ms (premier plan) : enveloppes fixes de 2048 octets (AES-GCM). Wagon réel = en-tête + payload utile + padding ; wagon factice = padding aléatoire crypto, zéro écriture disque. L’E2EE du message reste à l’intérieur. Arrière-plan : ~45 s ou suspension (batterie / stores).',
      etat: 'Actif dès que le relais WebSocket est connecté',
    },
    native: {
      plain:
        'Identique. AppState ralentit le train en arrière-plan. Wagons factices = données aléatoires inertes uniquement (conformité store).',
      etat: 'Actif — keep-alive lent / suspendu en background',
    },
  },
  {
    name: 'Époques de clé de session (DM)',
    icon: Route,
    current: {
      plain:
        'La racine DM tourne (HKDF + époque). Les anciennes époques restent locales pour lire l’historique — ce n’est pas une Perfect Forward Secrecy forte type Double Ratchet.',
      etat: 'Actif — rotation configurable',
    },
    native: {
      plain:
        'Identique. Natif stocke mieux l’état de rotation, mais conserve aussi les anciennes époques → PFS toujours faible face à une identité compromise.',
      etat: 'Actif — PFS faible (keyring d’époques)',
    },
  },
  {
    name: 'SQLCipher',
    icon: Database,
    current: {
      plain:
        'Base locale chiffrée refusée sur web et Expo Go (Constants.appOwnership === expo). Fallback : Maps / mémoire — perdu au reload, pas une DB chiffrée.',
      etat: 'Indisponible — mémoire / non chiffré',
    },
    native: {
      plain:
        'Base locale chiffrée (clé 256 bits via SecureStore). Profils principal / leurre possibles. Exige prebuild + expo run:android|ios.',
      etat: 'Actif — coffre disque chiffré',
    },
  },
  {
    name: 'SecureStore (Keychain / Keystore)',
    icon: Lock,
    current: {
      plain:
        'Sur Expo Go (iOS/Android) : Keychain / Keystore device-bound. Sur web : localStorage — pas un coffre OS.',
      etat: 'Expo Go : HW · Web : localStorage',
    },
    native: {
      plain:
        'Coffre OS pour graines, clés wrap DB, racines DM, état de rotation. Session souvent derrière biométrie / verrouillage app (pas requireAuthentication à chaque lecture).',
      etat: 'Actif — Keychain / Keystore',
    },
  },
  {
    name: 'Biométrie / verrouillage session',
    icon: ShieldCheck,
    current: {
      plain:
        'Expo Go : LocalAuthentication possible. Web : déverrouillage sans biométrie réelle.',
      etat: 'Expo Go : possible · Web : non',
    },
    native: {
      plain:
        'Verrou session via LocalAuthentication ; re-lock après inactivité / arrière-plan. Gate applicative — pas Secure Enclave obligatoire à chaque get.',
      etat: 'Actif si matériel + enrollment',
    },
  },
  {
    name: 'Alias à index aveugle (SHA-256)',
    icon: Eye,
    current: {
      plain:
        'Le relais range les demandes sous SHA-256(pepper ‖ alias), pas le texte de l’alias. Pepper commun au protocole (pas de sel par utilisateur).',
      etat: 'Actif — boîtes contact',
    },
    native: {
      plain:
        'Identique. Natif ne renforce pas le modèle : connaître l’alias permet de recalculer l’index et souvent de sceller/déchiffrer la demande.',
      etat: 'Actif — même pepper public',
    },
  },
  {
    name: 'OXMEDIA (pipeline hermétique)',
    icon: Shield,
    current: {
      plain:
        'Sortie : strip métadonnées → chunks AES-GCM → blob chiffré → enveloppe OXMEDIA:2: (clés seulement) dans le chat E2EE. Entrée : déchiffrement en RAM. Vidéo / DOCX : best-effort sans ffmpeg.',
      etat: 'Actif — v2 (+ legacy v1)',
    },
    native: {
      plain:
        'Même pipeline. Prebuild n’ajoute pas encore de re-encode vidéo complet (pas de ffmpeg embarqué). Coffre médias peut s’adosser à la wrap key SQLCipher.',
      etat: 'Actif — + vault média SQL possible',
    },
  },
  {
    name: 'Handshake ami / portes DM',
    icon: ShieldCheck,
    current: {
      plain:
        'Demandes via oignon + mailbox aveugle ; acceptation échange les clés et ouvre la racine DM. Appels / DM bloqués tant que le statut n’est pas « amis ». Refus silencieux possible.',
      etat: 'Actif',
    },
    native: {
      plain:
        'Identique côté protocole. Graphe d’amis persisté en SecureStore ; profil leurre = graphe vide.',
      etat: 'Actif — graphe en SecureStore',
    },
  },
  {
    name: 'Vault PIN (principal / leurre / contrainte)',
    icon: KeyRound,
    current: {
      plain:
        'Trois emplacements. PIN → PBKDF2 → wrap AES-GCM. Sur web : dégradé (pas de wipe OS fiable). Expo Go : slots SecureStore OK, mais sans SQLCipher le leurre DB est limité.',
      etat: 'Partiel — web / Expo Go dégradés',
    },
    native: {
      plain:
        'Trois slots opaque SecureStore. Leurre = autre base SQLCipher ; contrainte = purge (pas de clé DB). Shake-to-wipe configurable.',
      etat: 'Actif — principal / leurre / contrainte',
    },
  },
  {
    name: 'FLAG_SECURE / capture écran',
    icon: Eye,
    current: {
      plain:
        'Web : stub (pas de FLAG_SECURE). Expo Go : expo-screen-capture souvent disponible, avec quirks possibles. Masques JS / hold-to-reveal restent actifs.',
      etat: 'Web : non · Expo Go : partiel',
    },
    native: {
      plain:
        'Android FLAG_SECURE via preventScreenCaptureAsync ; flou App Switcher iOS ; masques JS. Limité face à un OS compromis ou une caméra externe.',
      etat: 'Actif — prévention native',
    },
  },
  {
    name: 'Shake-to-wipe (capteurs)',
    icon: TriangleAlert,
    current: {
      plain:
        'Web : désactivé. Expo Go : accéléromètre possible si l’option est activée sur l’écran de verrouillage.',
      etat: 'Web : non · Expo Go : possible',
    },
    native: {
      plain:
        'Accelerometer sur LockScreen : secousse → purge duress si activé. Best-effort ; pas une garantie face à un malware.',
      etat: 'Actif si option + capteur',
    },
  },
  {
    name: 'VoIP WebRTC (média réel)',
    icon: Shield,
    current: {
      plain:
        'Expo Go : signalisation AES-GCM seule — pas de react-native-webrtc. Web : média navigateur possible. TURN relay-only (pas STUN).',
      etat: 'Expo Go : signalisation · Web : média OK',
    },
    native: {
      plain:
        'react-native-webrtc après prebuild. Signalisation E2EE + DTLS-SRTP pour le média. Sans TURN valide, la signalisation aboutit mais l’audio peut échouer.',
      etat: 'Actif — média + DTLS-SRTP',
    },
  },
  {
    name: 'Hold-to-reveal',
    icon: Eye,
    current: {
      plain:
        'Bulles et média masqués ; appui long ~140 ms pour lire, relâchement re-masque. Peut forcer le masque si menace de capture détectée.',
      etat: 'Actif dans le chat',
    },
    native: {
      plain:
        'Identique, renforcé par FLAG_SECURE natif (moins de captures OS « propres »). Caméra externe / OS rooté restent hors portée.',
      etat: 'Actif + FLAG_SECURE',
    },
  },
];

const PROTECTIONS: ProtectionItem[] = [
  {
    label: 'Écoute réseau (Wi‑Fi / opérateur)',
    current: {
      detail: 'Voit du chiffrement AES-GCM + couches oignon, pas le texte clair (si ws/wss et stack OK).',
      coverage: 'protege',
    },
    native: {
      detail: 'Identique pour le contenu E2EE. Natif n’ajoute pas Tor ni obfuscation de trafic.',
      coverage: 'protege',
    },
  },
  {
    label: 'Serveur / opérateur de relais',
    current: {
      detail:
        'Ne lit pas les messages E2EE ; voit métadonnées, timing, tailles, fingerprints. En dev, oignon unwrap in-process.',
      coverage: 'partiel',
    },
    native: {
      detail:
        'Même modèle. Prebuild client ≠ relais multi-opérateurs. Rapport de modération encore en clair côté serveur.',
      coverage: 'partiel',
    },
  },
  {
    label: 'Relais intermédiaire (oignon)',
    current: {
      detail:
        'En théorie une couche ; en pratique les 3 hops partagent souvent le même process + seeds déterministes.',
      coverage: 'partiel',
    },
    native: {
      detail:
        'Inchangé sans déploiement de nœuds indépendants. Ne confonds pas avec Tor.',
      coverage: 'partiel',
    },
  },
  {
    label: 'SMS / Twilio / opérateur télécom',
    current: {
      detail: 'Pas d’OTP SMS — invitations et messagerie restent en data E2EE.',
      coverage: 'protege',
    },
    native: {
      detail: 'Identique — zero telecom.',
      coverage: 'protege',
    },
  },
  {
    label: 'Métadonnées EXIF / GPS sur photos',
    current: {
      detail: 'Images ré-encodées (EXIF purgé). Vidéo / DOCX : effort best-effort, pas parfait.',
      coverage: 'partiel',
    },
    native: {
      detail: 'Même pipeline (pas de ffmpeg natif embarqué aujourd’hui).',
      coverage: 'partiel',
    },
  },
  {
    label: 'Capture / enregistrement d’écran',
    current: {
      detail: 'Web : masques JS seulement. Expo Go : prévention native partielle + quirks.',
      coverage: 'partiel',
    },
    native: {
      detail: 'FLAG_SECURE + masques ; contournable si OS rooté ou caméra externe.',
      coverage: 'partiel',
    },
  },
  {
    label: 'Shoulder surfing (regard par-dessus l’épaule)',
    current: {
      detail: 'Hold-to-reveal réduit l’exposition à l’écran.',
      coverage: 'partiel',
    },
    native: {
      detail: 'Identique + flou App Switcher iOS / FLAG_SECURE Android.',
      coverage: 'partiel',
    },
  },
  {
    label: 'Coercition / PIN sous contrainte',
    current: {
      detail:
        'Codes leurre / contrainte partiels sans SQLCipher (Expo Go / web) — wipe & faux profil limités.',
      coverage: 'partiel',
    },
    native: {
      detail: 'Code contrainte → purge ; code leurre → autre base SQLCipher.',
      coverage: 'partiel',
    },
  },
  {
    label: 'Disque extrait (téléphone éteint / verrouillé)',
    current: {
      detail:
        'Web / Expo Go : pas de SQLCipher — historique en mémoire / stockage faible. SecureStore Expo Go aide les secrets, pas l’historique chat.',
      coverage: 'non',
    },
    native: {
      detail:
        'SQLCipher + SecureStore résistent mieux qu’un SQLite clair — dépend de l’OS et du déverrouillage.',
      coverage: 'partiel',
    },
  },
  {
    label: 'Alias / pseudo sur le relais',
    current: {
      detail: 'Index aveugle SHA-256 ; le texte d’alias n’est pas stocké sur le relais.',
      coverage: 'protege',
    },
    native: {
      detail: 'Identique.',
      coverage: 'protege',
    },
  },
  {
    label: 'Appels (signalisation + média)',
    current: {
      detail:
        'Signalisation AES-GCM. Expo Go : pas de média WebRTC. Web : DTLS-SRTP navigateur.',
      coverage: 'partiel',
    },
    native: {
      detail:
        'Signalisation AES-GCM + média DTLS-SRTP (react-native-webrtc). TURN compromis ⇒ métadonnées / média stack WebRTC.',
      coverage: 'partiel',
    },
  },
  {
    label: 'Forensics mémoire avancée (appareil déverrouillé)',
    current: {
      detail: 'Clés en RAM ; wipeBytes best-effort JS — non couvert.',
      coverage: 'non',
    },
    native: {
      detail: 'Inchangé — Hermes / JS ne garantit pas mlock ni wipe OS.',
      coverage: 'non',
    },
  },
  {
    label: 'OS compromis / malware / root hostile',
    current: {
      detail: 'Toute protection applicative peut être contournée.',
      coverage: 'non',
    },
    native: {
      detail: 'Inchangé — FLAG_SECURE / SQLCipher ne survivent pas à un OS hostile.',
      coverage: 'non',
    },
  },
  {
    label: 'Appareil saisi déjà déverrouillé + session ouverte',
    current: {
      detail: 'Contenu lisible ; hold-to-reveal n’aide plus.',
      coverage: 'non',
    },
    native: {
      detail: 'Contenu lisible ; hold-to-reveal et FLAG_SECURE n’aident plus.',
      coverage: 'non',
    },
  },
  {
    label: 'Analyse Tor-grade / réseau mondial d’adversaire',
    current: {
      detail: 'Oignon 3 sauts maison ≠ Tor ; corrélation de trafic possible.',
      coverage: 'non',
    },
    native: {
      detail: 'Inchangé — prebuild n’apporte pas Tor ni multi-hop indépendants.',
      coverage: 'non',
    },
  },
];

const LIMITATIONS_CURRENT = [
  'Ce n’est pas le Signal Protocol complet (pas de X3DH / Double Ratchet / prekeys).',
  'Ce n’est pas Tor — oignon WebSocket custom à 3 sauts seulement (souvent un seul process en dev).',
  'La rotation d’époques DM conserve d’anciennes clés localement → pas de PFS forte.',
  'SQLCipher est refusé sur web et Expo Go ; l’historique n’est pas sur disque chiffré.',
  'Web : SecureStore = localStorage ; pas de FLAG_SECURE ; pas de shake-to-wipe.',
  'Expo Go : pas de média VoIP natif (react-native-webrtc) ; SQLCipher indisponible.',
  'Un téléphone déverrouillé, un malware, ou une forensics mémoire avancée restent hors de portée.',
];

const LIMITATIONS_NATIVE = [
  'Ce n’est toujours pas le Signal Protocol (pas de X3DH / Double Ratchet / prekeys).',
  'Ce n’est toujours pas Tor — même oignon maison ; prebuild ≠ réseau d’anonymat mondial.',
  'PFS faible : keyring d’époques + racine DM liée à l’identité longue durée.',
  'SQLCipher + FLAG_SECURE + WebRTC média deviennent actifs — utiles, pas magiques.',
  'Subscribe mailbox par fingerprint sans preuve de possession de la clé privée (côté relais).',
  'Seeds de nœuds relais déterministes / publics dans le code de développement.',
  'Un téléphone déverrouillé, un malware, ou une forensics mémoire avancée restent hors de portée.',
];

const HERO_BY_MODE: Record<EvalMode, string> = {
  current:
    'Lecture honnête de ce que tu as aujourd’hui en web ou Expo Go : chiffrement E2EE réel, mais coffre disque, FLAG_SECURE complet et VoIP natif absents ou dégradés. Pas de Signal Protocol, pas de Tor.',
  native:
    'Même inventaire si tu compiles un build natif (npx expo prebuild && expo run:android|ios) : SQLCipher, FLAG_SECURE, SecureStore HW, capteurs, WebRTC média. Ce qui ne change pas : pas Signal, pas Tor, PFS faible, forensics mémoire / OS hostile hors scope.',
};

const SUMMARY_BY_MODE: Record<EvalMode, string> = {
  current:
    'En résumé (web / Expo Go) : E2EE + oignon maison utiles contre l’écoute passive, mais pas de SQLCipher, protections d’écran / VoIP incomplètes — ce n’est pas le profil « téléphone durci ».',
  native:
    'En résumé (build natif) : chiffrement de bout en bout + oignon maison + SQLCipher + FLAG_SECURE + WebRTC — meilleurs contre extraction disque et captures OS basiques, pas une armure contre labo forensics, malware, ou adversaire réseau Tor-grade.',
};

function coverageMeta(c: Coverage): { label: string; color: string; bg: string } {
  switch (c) {
    case 'protege':
      return { label: 'Protégé', color: colors.success, bg: colors.successMuted };
    case 'partiel':
      return { label: 'Partiel', color: colors.warning, bg: colors.warningMuted };
    default:
      return { label: 'Non couvert', color: colors.danger, bg: colors.dangerMuted };
  }
}

export function SecurityProtocolsScreen({
  onBack,
  onOpenDeepAnalysis,
}: SecurityProtocolsScreenProps) {
  const [mode, setMode] = useState<EvalMode>('current');
  const [torStatus, setTorStatus] = useState<TorStatus>(() =>
    getTorProxy().getStatus(),
  );
  const limitations = mode === 'current' ? LIMITATIONS_CURRENT : LIMITATIONS_NATIVE;

  useEffect(() => {
    const unsub = getTorProxy().subscribe(setTorStatus);
    void getTorProxy().bootstrap();
    return unsub;
  }, []);

  const torLiveEtat =
    Platform.OS === 'web'
      ? 'Tor non supporté sur web'
      : torStatus.detailFr;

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
          Protocoles
        </Text>
        <View style={styles.backSpacer} />
      </View>

      <OxScreen contentStyle={styles.scrollContent}>
        <OxCard style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <ShieldCheck size={22} strokeWidth={2} color={colors.primary} />
          </View>
          <OxText variant="title">Protocoles de sécurité</OxText>
          <OxText variant="caption" muted>
            {HERO_BY_MODE[mode]}
          </OxText>
        </OxCard>

        {onOpenDeepAnalysis ? (
          <Pressable
            onPress={onOpenDeepAnalysis}
            style={({ pressed }) => [
              styles.deepCta,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Analyse approfondie · failles et solutions"
          >
            <View style={styles.deepCtaIcon}>
              <TriangleAlert size={18} strokeWidth={2} color={colors.primary} />
            </View>
            <View style={styles.deepCtaBody}>
              <OxText variant="label">
                Analyse approfondie · failles & solutions
              </OxText>
              <OxText variant="caption" muted>
                Protocoles, angles d’attaque, roadmap P0–P2, matrice forensic —
                lecture honnête (pas d’anonymat 100 %).
              </OxText>
            </View>
          </Pressable>
        ) : null}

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
                  style={[styles.segmentLabel, active && styles.segmentLabelActive]}
                  numberOfLines={2}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <SectionHeader
          icon={BookOpen}
          title="Comme à un enfant"
          subtitle="Le voyage d’un message, en 4 étapes (identique sur les deux modes)"
        />
        <OxCard style={styles.section}>
          {CHILD_STEPS.map((step, i) => (
            <View
              key={step.n}
              style={[styles.stepRow, i > 0 && styles.stepDivider]}
            >
              <View style={styles.stepBadge}>
                <OxText variant="label" style={styles.stepNum}>
                  {step.n}
                </OxText>
              </View>
              <View style={styles.stepBody}>
                <OxText variant="label">{step.title}</OxText>
                <OxText variant="caption" muted>
                  {step.body}
                </OxText>
              </View>
            </View>
          ))}
        </OxCard>

        <SectionHeader
          icon={Layers}
          title="Protocoles utilisés"
          subtitle={
            mode === 'current'
              ? 'État réel en web / Expo Go'
              : 'État attendu après prebuild natif'
          }
        />
        {PROTOCOLS.map((p) => {
          const copy = mode === 'current' ? p.current : p.native;
          const etat =
            p.name === 'Tor (quand disponible)' ? torLiveEtat : copy.etat;
          return (
            <OxCard key={p.name} style={styles.protocolCard}>
              <View style={styles.protocolHead}>
                <View style={styles.protocolIcon}>
                  <p.icon size={18} strokeWidth={2} color={colors.primary} />
                </View>
                <View style={styles.protocolTitles}>
                  <OxText variant="label">{p.name}</OxText>
                  <OxText variant="mono" style={styles.etat}>
                    {etat}
                  </OxText>
                </View>
              </View>
              <OxText variant="caption" muted>
                {copy.plain}
              </OxText>
            </OxCard>
          );
        })}

        <SectionHeader
          icon={ShieldCheck}
          title="Forensic & espionnage"
          subtitle={
            mode === 'current'
              ? 'Couverture web / Expo Go'
              : 'Couverture build natif (prebuild)'
          }
        />
        <OxCard style={styles.section}>
          {PROTECTIONS.map((item, i) => {
            const row = mode === 'current' ? item.current : item.native;
            const meta = coverageMeta(row.coverage);
            return (
              <View
                key={item.label}
                style={[styles.protectRow, i > 0 && styles.stepDivider]}
              >
                <View style={styles.protectTop}>
                  <OxText variant="label" style={styles.protectLabel}>
                    {item.label}
                  </OxText>
                  <View style={[styles.badge, { backgroundColor: meta.bg }]}>
                    <OxText variant="caption" style={{ color: meta.color }}>
                      {meta.label}
                    </OxText>
                  </View>
                </View>
                <OxText variant="caption" muted>
                  {row.detail}
                </OxText>
              </View>
            );
          })}
        </OxCard>

        <SectionHeader
          icon={TriangleAlert}
          title="Limites assumées"
          subtitle="À lire avant de faire confiance aveuglément"
        />
        <OxCard style={styles.section}>
          {limitations.map((line, i) => (
            <View
              key={line}
              style={[styles.limitRow, i > 0 && styles.stepDivider]}
            >
              <Ban size={16} strokeWidth={2} color={colors.warning} />
              <OxText variant="caption" muted style={styles.limitText}>
                {line}
              </OxText>
            </View>
          ))}
          <View style={[styles.limitRow, styles.stepDivider]}>
            <Check size={16} strokeWidth={2} color={colors.success} />
            <OxText variant="caption" muted style={styles.limitText}>
              {SUMMARY_BY_MODE[mode]}
            </OxText>
          </View>
        </OxCard>
      </OxScreen>
    </View>
  );
}

function SectionHeader({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
}) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionHeaderRow}>
        <Icon size={16} strokeWidth={2} color={colors.primary} />
        <OxText variant="label">{title}</OxText>
      </View>
      <OxText variant="caption" muted>
        {subtitle}
      </OxText>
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
  deepCta: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.primaryMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.primary,
  },
  deepCtaIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  deepCtaBody: {
    flex: 1,
    gap: 4,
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
  sectionHeader: {
    gap: 4,
    paddingHorizontal: space.xs,
    paddingTop: space.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  section: {
    gap: 0,
  },
  stepRow: {
    flexDirection: 'row',
    gap: space.md,
    paddingVertical: space.md,
  },
  stepDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  stepBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryMuted,
    marginTop: 2,
  },
  stepNum: {
    color: colors.primary,
  },
  stepBody: {
    flex: 1,
    gap: 4,
  },
  protocolCard: {
    gap: space.sm,
  },
  protocolHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  protocolIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  protocolTitles: {
    flex: 1,
    gap: 4,
  },
  etat: {
    fontSize: typography.micro,
  },
  protectRow: {
    gap: 6,
    paddingVertical: space.md,
  },
  protectTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  protectLabel: {
    flex: 1,
  },
  badge: {
    paddingHorizontal: space.sm,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  limitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.md,
  },
  limitText: {
    flex: 1,
  },
  pressed: {
    opacity: 0.88,
  },
});
