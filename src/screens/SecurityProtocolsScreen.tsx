/**
 * Protocoles de sécurité — inventaire honnête des mécanismes réellement câblés
 * dans MEDUSA OX (pas Signal Protocol, pas Tor Browser).
 * Double Ratchet hybride PQ = chemin DM live ; dmCrypto en repli migration.
 *
 * Deux lectures parallèles :
 * - Aujourd’hui (web / Expo Go) — ce que l’app fait vraiment
 * - Build natif (prebuild) — seulement ce que le binaire change (stockage, écran, VoIP)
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
  EyeOff,
  Globe,
  Inbox,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  Route,
  Shield,
  ShieldCheck,
  TriangleAlert,
  Users,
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
    title: 'Tu as un alias OX-, pas ton vrai nom',
    body:
      'Ton identifiant public ressemble à OX-849-204. L’app n’envoie jamais ce texte au relais : seulement une empreinte HMAC-SHA256 (boîte aux lettres aveugle). Mode fantôme = plus de nouvelles demandes, sans supprimer l’alias.',
  },
  {
    n: '2',
    title: 'Tu ranges le message dans une boîte',
    body:
      'Texte ou photo : AES-256-GCM avant l’envoi. Les photos passent par OXMEDIA:2 (clés dans le chat, fichier chiffré à part). Le relais voit un paquet opaque, pas le contenu.',
  },
  {
    n: '3',
    title: 'Trois enveloppes, puis un train de wagons',
    body:
      'Comme un colis : entrée → milieu → sortie (oignon WebSocket maison, pas Tor). Toutes les 500 ms un wagon de 2048 octets part — vrai message ou bourrage aléatoire — pour que les paquets se ressemblent.',
  },
  {
    n: '4',
    title: 'Ton ami ouvre avec sa clé',
    body:
      'En message privé : Double Ratchet hybride PQ (X25519 + ML-KEM-768) sur le chemin live ; repli dmCrypto le temps d’une migration. En groupe : Sender Keys. Chez toi, le texte peut rester masqué jusqu’à un appui long. Ce n’est pas le protocole Signal.',
  },
];

const PROTOCOLS: ProtocolItem[] = [
  {
    name: 'Ed25519 (identité)',
    icon: BadgeCheck,
    current: {
      plain:
        'Carte d’identité crypto : BIP-39 → Argon2id → graine Ed25519. L’id réseau est ox: + SHA-256 de la clé publique. Signe aussi les preuves d’alias OX- et les jetons QR.',
      etat: 'Actif — identité longue durée',
    },
    native: {
      plain:
        'Même dérivation. La graine vit dans SecureStore (Keychain / Keystore), pas dans localStorage.',
      etat: 'Actif — seed en SecureStore HW',
    },
  },
  {
    name: 'Alias OX- / empreinte aveugle',
    icon: Eye,
    current: {
      plain:
        'Identifiant public OX-XXX-XXX (ou custom). Le relais indexe HMAC-SHA256(key = sel serveur, message = alias lowercase) — jamais le texte. Preuve d’appartenance Ed25519. Mode fantôme (PAUSED) : unsub client + drop enqueue relais. Le scellement des demandes reste dérivé de l’alias : le connaître permet souvent de les ouvrir.',
      etat: 'Actif — HMAC-SHA256 + Ghost Mode',
    },
    native: {
      plain:
        'Même HMAC et mêmes preuves. Le profil alias est en SecureStore. Natif ne change ni le sel, ni le scellement lié à l’alias.',
      etat: 'Actif — même HMAC, profil en SecureStore',
    },
  },
  {
    name: 'Mode fantôme (Ghost Mode)',
    icon: EyeOff,
    current: {
      plain:
        'Pause ACTIVE ↔ PAUSED : client unsub mailbox + relais refuse d’enfiler (isAliasMailboxActive) tout en ACK oignon (pas de fuite paused vs absent). Conversations déjà acceptées restent. Ce n’est pas une disparition réseau (WebSocket peut rester ouvert).',
      etat: 'Actif — client + relais (drop enqueue)',
    },
    native: {
      plain: 'Identique. L’état PAUSED est persisté en SecureStore + registre relais.',
      etat: 'Actif — même commande relais',
    },
  },
  {
    name: 'X25519 ECDH (oignon / bootstrap DM)',
    icon: KeyRound,
    current: {
      plain:
        'Accord de secret sans l’écrire en clair. Sert aux couches oignon, au scellement des Sender Keys de groupe, et au bootstrap/migration dmCrypto tant que le peer n’a pas encore échangé ses clés hybrides. Les DM établis utilisent le Double Ratchet PQ.',
      etat: 'Actif — oignon / groupes / migration DM',
    },
    native: {
      plain:
        'Même modèle. La racine DM legacy reste disponible pour compat ; le chat live préfère le ratchet PQ.',
      etat: 'Actif — dmCrypto en repli, PQ branché',
    },
  },
  {
    name: 'Double Ratchet hybride PQ (DM live)',
    icon: RefreshCw,
    current: {
      plain:
        'Chemin production des DM 1-1 : src/crypto/pq-double-ratchet/ (X25519 + ML-KEM-768, combiner HKDF-Extract(salt, SS_X25519 || SS_ML-KEM768), AES-GCM ou XChaCha20, skipped keys, wipeState). messaging.ts → encryptPqRatchetDm / decryptPqRatchetDm. Init à l’acceptation d’ami. Ce n’est pas le Signal Protocol (pas de X3DH / prekeys).',
      etat: 'Actif — câblé aux DM live',
    },
    native: {
      plain:
        'Identique. État ratchet en SecureStore ; emergency wipe / duress zéroïse les sessions indexées.',
      etat: 'Actif — SecureStore + wipe',
    },
  },
  {
    name: 'Sender Keys (groupes)',
    icon: Users,
    current: {
      plain:
        'Chats de groupe uniquement (invites QR) : chaîne HMAC → clé message AES-GCM. Pas le Signal Protocol, pas de rattrapage si les numéros sautent. Les DM n’utilisent pas Sender Keys.',
      etat: 'Actif — groupes seulement',
    },
    native: {
      plain:
        'Identique. Natif change le stockage (SQLCipher si ouvert), pas le protocole groupe.',
      etat: 'Actif — état en SQLCipher si ouvert',
    },
  },
  {
    name: 'AES-256-GCM',
    icon: Lock,
    current: {
      plain:
        'Cadenas du contenu live : messages DM, wagons, OXMEDIA, coffre PIN, signalisation d’appel. Authentifie et chiffre ensemble.',
      etat: 'Actif — messages / média / vault',
    },
    native: {
      plain:
        'Identique. Sur natif, historique et blobs peuvent vivre dans SQLCipher plutôt qu’en Maps JS.',
      etat: 'Actif — + persistance chiffrée locale',
    },
  },
  {
    name: 'Oignon 3 sauts (WebSocket)',
    icon: Layers,
    current: {
      plain:
        'Routage maison ox-entry → ox-middle → ox-exit sur WebSocket. Chaque couche = X25519 éphémère + HKDF + AES-GCM. Ce n’est pas Tor Browser. Dans ce dépôt, les 3 hops sont toujours unwrap dans le même process Fastify (processOnionCircuit).',
      etat: 'Actif si circuit + relais — in-process',
    },
    native: {
      plain:
        'Même protocole. Prebuild ne crée pas trois opérateurs indépendants : sans nœuds séparés, l’oignon reste logique.',
      etat: 'Actif — ≠ Tor / ≠ multi-opérateurs',
    },
  },
  {
    name: 'Tor (quand disponible)',
    icon: Globe,
    current: {
      plain:
        'Web : non supporté. Expo Go / natif : Orbot VPN ou SOCKS optionnel. Sans Tor, le trafic reste relais LAN + oignon maison. Aucune promesse d’anonymat Tor-grade.',
      etat: 'Web : non supporté · natif : Orbot optionnel',
    },
    native: {
      plain:
        'Module tor-proxy : Orbot + sondes SOCKS 9050/9150. VPN Orbot = trajet transparent. Sans Orbot / sans SOCKS → relais direct. RN WebSocket ne parle pas SOCKS tout seul.',
      etat: 'Orbot si actif — sinon relais LAN',
    },
  },
  {
    name: 'Train & wagons (obfuscation)',
    icon: Route,
    current: {
      plain:
        'Dès l’ouverture du coffre (ConversationsHub → ensureDecoyTrafficStarted) : métronome 500 ms, wagons de 2048 octets AES-GCM. Le WS rebranche aussi à onopen (startTransport). Vrai payload ou padding aléatoire. Compteur sur Profil. Arrière-plan ~45 s. Uniformise les tailles — pas la corrélation de timing.',
      etat: 'Actif dès le coffre ouvert (500 ms · battements)',
    },
    native: {
      plain:
        'Identique (JS). AppState ralentit ou suspend le train en arrière-plan. Wagons factices = données aléatoires inertes (stores).',
      etat: 'Actif — keep-alive lent / suspendu en background',
    },
  },
  {
    name: 'Demandes d’ami / mailbox aveugle',
    icon: Inbox,
    current: {
      plain:
        'La demande part en oignon vers la mailbox HMAC, pas vers une IP. File d’attente locale (pending). Acceptation = échange X25519 + racine DM + init ratchet PQ (best-effort ; sinon migration au prochain DM). Refus silencieux. DM / appels bloqués tant que pas « amis ».',
      etat: 'Actif — pending + handshake',
    },
    native: {
      plain:
        'Même handshake. Graphe d’amis en SecureStore ; profil leurre = graphe vide.',
      etat: 'Actif — graphe en SecureStore',
    },
  },
  {
    name: 'Époques de clé de session (DM)',
    icon: Route,
    current: {
      plain:
        'Les DM live utilisent le Double Ratchet PQ (PFS par chaîne). La racine dmCrypto legacy (HKDF + époques) reste pour migration / historique pré-ratchet.',
      etat: 'Actif — rotation configurable',
    },
    native: {
      plain:
        'Identique. Mieux stocké, mêmes époques archivées → PFS toujours faible si l’identité fuit.',
      etat: 'Actif — PFS faible (keyring d’époques)',
    },
  },
  {
    name: 'SQLCipher',
    icon: Database,
    current: {
      plain:
        'Base locale chiffrée refusée sur web et Expo Go. Fallback : Maps / mémoire — perdu au reload, pas un coffre disque.',
      etat: 'Indisponible — mémoire / non chiffré',
    },
    native: {
      plain:
        'Base chiffrée (clé 256 bits via SecureStore). Profils principal / leurre. Exige prebuild + expo run:android|ios.',
      etat: 'Actif — coffre disque chiffré',
    },
  },
  {
    name: 'SecureStore (Keychain / Keystore)',
    icon: Lock,
    current: {
      plain:
        'Expo Go : Keychain / Keystore appareil. Web : localStorage — pas un coffre OS. Alias OX-, graines, racines DM.',
      etat: 'Expo Go : HW · Web : localStorage',
    },
    native: {
      plain:
        'Coffre OS pour graines, wrap SQLCipher, racines DM, profil alias, rotation. Session souvent derrière biométrie (pas requireAuthentication à chaque lecture).',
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
        'Verrou session via LocalAuthentication ; re-lock après inactivité / arrière-plan. Gate applicative, pas Secure Enclave à chaque get.',
      etat: 'Actif si matériel + enrollment',
    },
  },
  {
    name: 'OXMEDIA (pipeline hermétique)',
    icon: Shield,
    current: {
      plain:
        'Chat : strip métadonnées → chunks AES-GCM → blob → enveloppe OXMEDIA:2: (clés seulement). Coffre : VaultImportDispatcher sanitize toujours ON + assert fail-closed → AES-GCM at-rest. Vidéo = remux d’atomes (pas ffmpeg) ; formats non sanitizables refusés.',
      etat: 'Actif — v2 + vault strip always-on',
    },
    native: {
      plain:
        'Même pipeline. Prebuild n’embarque pas ffmpeg. Le coffre médias peut s’adosser à la wrap key SQLCipher. Wipe caches = overwrite sandbox.',
      etat: 'Actif — + vault média SQL possible',
    },
  },
  {
    name: 'Vault PIN (principal / leurre / contrainte)',
    icon: KeyRound,
    current: {
      plain:
        'Déverrouillage PIN + garde 3-sur-12 mots. KDF Argon2id v2 (pepper + sel appareil ; legacy PBKDF2 encore lu) → wrap AES-GCM. Pavé LockScreen toujours embrouillé ; wipe à 5 échecs. Web / Expo Go : leurre DB limité sans SQLCipher.',
      etat: 'Actif — Argon2id · wipe@5 · word guard',
    },
    native: {
      plain:
        'Trois slots opaques SecureStore. Leurre = autre base SQLCipher ; contrainte = purge. Shake-to-wipe configurable.',
      etat: 'Actif — principal / leurre / contrainte',
    },
  },
  {
    name: 'FLAG_SECURE / capture écran',
    icon: Eye,
    current: {
      plain:
        'Web : stub. Expo Go : expo-screen-capture souvent dispo, avec quirks. Masques JS / hold-to-reveal restent.',
      etat: 'Web : non · Expo Go : partiel',
    },
    native: {
      plain:
        'Android FLAG_SECURE ; flou App Switcher iOS ; masques JS. Contournable si OS rooté ou caméra externe.',
      etat: 'Actif — prévention native',
    },
  },
  {
    name: 'Shake-to-wipe (capteurs)',
    icon: TriangleAlert,
    current: {
      plain:
        'Web : désactivé. Expo Go : accéléromètre si l’option est cochée sur l’écran de verrouillage.',
      etat: 'Web : non · Expo Go : possible',
    },
    native: {
      plain:
        'Secousse sur LockScreen → purge contrainte si activé. Best-effort, pas une garantie malware.',
      etat: 'Actif si option + capteur',
    },
  },
  {
    name: 'VoIP WebRTC (média réel)',
    icon: Shield,
    current: {
      plain:
        'Signalisation AES-GCM (racine DM). Expo Go : pas de react-native-webrtc. Web : média navigateur possible. ICE par défaut = all (host/srflx possibles) + TURN optionnel — pas relay-only sauf config.',
      etat: 'Expo Go : signalisation · Web : média OK · ICE all',
    },
    native: {
      plain:
        'react-native-webrtc après prebuild. Signalisation E2EE + DTLS-SRTP. Sans TURN valide, l’audio peut échouer malgré un ring OK. Policy relay seulement si tu la forces.',
      etat: 'Actif — média + DTLS-SRTP',
    },
  },
  {
    name: 'Hold-to-reveal',
    icon: Eye,
    current: {
      plain:
        'Bulles et média masqués ; appui long ~140 ms pour lire, relâchement re-masque. Peut forcer le masque si capture détectée.',
      etat: 'Actif dans le chat',
    },
    native: {
      plain:
        'Identique, plus FLAG_SECURE natif. Caméra externe / OS rooté hors portée.',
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
      detail:
        'Identique pour le contenu E2EE. Train & wagons uniformise les tailles. Tor seulement si Orbot est réellement lié.',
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
        'En théorie une couche ; dans ce dépôt les 3 hops partagent toujours le même process Fastify + seeds souvent déterministes.',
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
    label: 'Alias OX- / pseudo sur le relais',
    current: {
      detail:
        'Texte jamais stocké : HMAC-SHA256 + mailbox aveugle + Ghost Mode. Connaître l’alias permet de recalculer l’index et souvent d’ouvrir le scellement.',
      coverage: 'partiel',
    },
    native: {
      detail: 'Identique — prebuild ne change pas le HMAC ni le scellement lié à l’alias.',
      coverage: 'partiel',
    },
  },
  {
    label: 'Compromis identité longue durée (PFS)',
    current: {
      detail:
        'Racine DM legacy re-dérivable. Double Ratchet PQ actif sur les DM live (skipped keys + ratchet DH/KEM). Sessions pré-migration encore en dmCrypto jusqu’à l’échange session_init.',
      coverage: 'non',
    },
    native: {
      detail:
        'Inchangé : prebuild ne branche pas le ratchet. SQLCipher protège le disque, pas la PFS réseau.',
      coverage: 'non',
    },
  },
  {
    label: 'Analyse de taille / rythme des paquets',
    current: {
      detail:
        'Train 500 ms, wagons 2048 o : les tailles se ressemblent. Un observateur global peut encore corréler le timing. ≠ Tor.',
      coverage: 'partiel',
    },
    native: {
      detail: 'Identique (métronome JS). Orbot n’est actif que s’il est vraiment branché.',
      coverage: 'partiel',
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
  'Ce n’est pas le Signal Protocol (pas de X3DH / prekeys Signal). Sender Keys = groupes seulement.',
  'Double Ratchet hybride PQ / ML-KEM-768 = chemin DM live (messaging.ts). dmCrypto reste en repli migration.',
  'Ce n’est pas Tor — oignon WebSocket 3 sauts, unwrap in-process uniquement dans ce dépôt. Web : Tor non supporté.',
  'Train & wagons masque les tailles, pas un adversaire réseau mondial.',
  'HMAC d’alias : sel de protocole / relais, pas un secret par utilisateur. Scellement des demandes encore lié à l’alias.',
  'Rotation d’époques DM : anciennes clés gardées localement → pas de PFS forte.',
  'SQLCipher refusé sur web et Expo Go ; web SecureStore = localStorage ; pas de FLAG_SECURE web.',
  'Expo Go : pas de média VoIP natif ; un téléphone déverrouillé / malware / RAM dump restent hors de portée.',
];

const LIMITATIONS_NATIVE = [
  'Toujours pas Signal Protocol (pas de X3DH / prekeys Signal). PQ / ML-KEM = DM live via Double Ratchet.',
  'Toujours pas Tor par défaut — oignon maison ; Orbot seulement s’il est vraiment lié.',
  'PFS faible : keyring d’époques + racine DM liée à l’identité longue durée.',
  'HMAC d’alias et scellement contact inchangés (connaître OX-… suffit souvent).',
  'SQLCipher + FLAG_SECURE + WebRTC média : utiles, pas magiques.',
  'Subscribe mailbox par fingerprint sans preuve de clé privée (côté relais).',
  'Seeds de nœuds relais déterministes / publics en développement.',
  'Téléphone déverrouillé, malware, ou forensics mémoire : hors de portée.',
];

const HERO_BY_MODE: Record<EvalMode, string> = {
  current:
    'Inventaire live web / Expo Go : E2EE Double Ratchet PQ (X25519 + ML-KEM-768) sur DM, oignon 3 sauts WebSocket, train & wagons 500 ms, alias OX- en HMAC-SHA256, Ghost Mode, OXMEDIA:2. Pas de Signal Protocol, pas de Tor, pas de SQLCipher.',
  native:
    'Même pile après prebuild (SQLCipher, FLAG_SECURE, SecureStore HW, VoIP média, Orbot optionnel). Inchangé : pas Signal, oignon ≠ Tor, HMAC d’alias identique, forensics / OS hostile hors scope. PQ ratchet déjà sur le chat live.',
};

const SUMMARY_BY_MODE: Record<EvalMode, string> = {
  current:
    'En résumé (web / Expo Go) : E2EE + oignon + train + alias aveugle tiennent contre l’écoute passive. Pas de coffre disque, pas Tor, pas Signal — ce n’est pas un téléphone durci.',
  native:
    'En résumé (build natif) : même crypto + SQLCipher + FLAG_SECURE + WebRTC. Mieux contre extraction disque et captures OS basiques — pas une armure labo / malware / adversaire Tor-grade.',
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
                Protocoles live, angles d’attaque, roadmap P0–P2 — pas d’anonymat 100 %, pas de Signal, Double Ratchet PQ actif sur les DM.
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
          subtitle="Alias OX-, boîte chiffrée, oignon + train, ouverture — identique sur les deux modes"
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
              ? 'Câblé aujourd’hui en web / Expo Go — rien d’inventé'
              : 'Même pile ; seules les briques natives changent'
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
