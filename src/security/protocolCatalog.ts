/**
 * Catalog of Profile → Protocoles rows and their dedicated detail copy.
 * Content is pulled from SecurityProtocolsScreen / SecurityDeepAnalysisScreen
 * — do not invent features here.
 */

export const PROTOCOL_IDS = [
  'onion',
  'tor',
  'train-wagons',
  'e2ee-channel',
  'double-ratchet-pq',
  'aes-gcm',
  'ed25519',
  'alias-ox',
  'websocket-relay',
  'local-store',
] as const;

export type ProtocolId = (typeof PROTOCOL_IDS)[number];

export function isProtocolId(value: string): value is ProtocolId {
  return (PROTOCOL_IDS as readonly string[]).includes(value);
}

export type ProtocolDetail = {
  id: ProtocolId;
  /** Title shown on the detail screen (= Profile row label). */
  title: string;
  /** Short status line under the title. */
  status: string;
  /** What it does in THIS app. */
  whatItDoes: string;
  /** Platform / build limits (web, Expo Go, native). */
  platformLimits: string;
  /** Honest caveats — no marketing claims. */
  limitations: string[];
};

export const PROTOCOL_DETAILS: Record<ProtocolId, ProtocolDetail> = {
  onion: {
    id: 'onion',
    title: 'Routage en oignon',
    status: 'Actif si circuit + relais — unwrap in-process',
    whatItDoes:
      'Routage maison ox-entry → ox-middle → ox-exit sur WebSocket. Chaque couche = X25519 éphémère + HKDF + AES-GCM. Trois enveloppes sur le trajet — comme un colis. Dans ce dépôt, le relais Fastify unwrap toujours les 3 hops dans un seul process (processOnionCircuit) — pas de multi-nœud réel. Seeds de hop souvent SHA-256("MEDUSA-OX-RELAY-…") publics en développement.',
    platformLimits:
      'Même protocole après prebuild. Prebuild ne crée pas trois opérateurs indépendants : sans nœuds séparés, l’oignon reste logique. Ce n’est pas Tor Browser.',
    limitations: [
      'Ce n’est pas Tor — oignon WebSocket 3 sauts, unwrap in-process uniquement dans ce dépôt.',
      'Qui a le repo peut dériver les clés de hop quand les seeds sont déterministes.',
      'Corrélation de trafic possible pour un observateur global.',
    ],
  },
  tor: {
    id: 'tor',
    title: 'Tor',
    status: 'Web : non supporté · natif : Orbot optionnel',
    whatItDoes:
      'Module tor-proxy : Orbot VPN ou sondes SOCKS 9050/9150 quand disponibles. Sans Tor, le trafic reste relais LAN + oignon maison. Aucune promesse d’anonymat Tor-grade. RN WebSocket ne parle pas SOCKS tout seul — sans VPN Orbot, le trajet n’est pas Tor.',
    platformLimits:
      'Web : non supporté. Expo Go : module natif souvent absent. Build natif : Orbot si vraiment lié ; sinon relais direct + oignon maison.',
    limitations: [
      'Pas de libtor embarqué — Orbot externe seulement.',
      'Jamais « anonymat Tor-grade » par défaut.',
      'Orbot n’est pas activé automatiquement.',
    ],
  },
  'train-wagons': {
    id: 'train-wagons',
    title: 'Train & wagons',
    status: 'Actif dès le coffre ouvert (500 ms · battements)',
    whatItDoes:
      'Dès l’ouverture du coffre (ConversationsHub → ensureDecoyTrafficStarted) : métronome 500 ms, wagons de 2048 octets AES-GCM. Le relais WS rebranche aussi le sink à onopen (startTransport, idempotent). Vrai payload ou padding aléatoire. Compteur de battements sur Profil. Arrière-plan ~45 s puis ralentissement / suspension.',
    platformLimits:
      'Identique en JS sur toutes les plateformes. AppState ralentit ou suspend le train en arrière-plan. Wagons factices = données aléatoires inertes.',
    limitations: [
      'Uniformise les tailles — n’empêche pas la corrélation de timing.',
      'Clé wagon par défaut = SHA-256 d’un label public (partagée avec ce relais).',
      '≠ Tor ; un adversaire réseau mondial peut encore corréler.',
    ],
  },
  'e2ee-channel': {
    id: 'e2ee-channel',
    title: 'Canal E2EE',
    status: 'Actif — DM PQ + groupes Sender Keys',
    whatItDoes:
      'Canal de bout en bout pour le contenu. Messages privés établis : Double Ratchet hybride PQ (X25519 + ML-KEM-768) via messaging.ts. Groupes (invites QR) : Sender Keys (chaîne HMAC → AES-GCM). Bootstrap / oignon / migration : X25519 ECDH + dmCrypto en repli tant que le peer n’a pas échangé session_init hybrides. Chez toi, le texte peut rester masqué jusqu’à un appui long (hold-to-reveal).',
    platformLimits:
      'Même pile crypto web / Expo Go / natif. Natif change surtout le stockage local (SecureStore / SQLCipher), pas le protocole du canal.',
    limitations: [
      'Ce n’est pas le Signal Protocol (pas de X3DH / prekeys Signal).',
      'Sender Keys = groupes seulement ; pas de rattrapage si les numéros sautent.',
      'dmCrypto reste en repli migration pour sessions pré-ratchet.',
    ],
  },
  'double-ratchet-pq': {
    id: 'double-ratchet-pq',
    title: 'Double Ratchet / PQ hybride',
    status: 'Actif — DM live (X25519 + ML-KEM-768)',
    whatItDoes:
      'Chemin production des DM 1-1 : src/crypto/pq-double-ratchet/ (X25519 + ML-KEM-768, combiner HKDF-Extract(salt, SS_X25519 || SS_ML-KEM768), chaînes send/recv, skipped keys, AES-GCM ou XChaCha20, wipeState). messaging.ts → encryptPqRatchetDm / decryptPqRatchetDm. Init à l’acceptation d’ami. Ce n’est pas le Signal Protocol (pas de X3DH / prekeys).',
    platformLimits:
      'Identique après prebuild. État ratchet en SecureStore quand disponible ; emergency wipe / duress zéroïse les sessions indexées.',
    limitations: [
      'Pas X3DH + Double Ratchet Signal.',
      'Sessions pré-migration encore en dmCrypto jusqu’à l’échange session_init.',
      'Groupes n’utilisent pas ce ratchet (Sender Keys).',
    ],
  },
  'aes-gcm': {
    id: 'aes-gcm',
    title: 'AES-256-GCM',
    status: 'Actif — messages / média / vault',
    whatItDoes:
      'Cadenas du contenu live : messages DM, wagons, OXMEDIA:2 (chunks média), coffre PIN, signalisation d’appel. Authentifie et chiffre ensemble. Chat : strip métadonnées → chunks AES-GCM → blob → enveloppe OXMEDIA:2: (clés seulement). Coffre médias : VaultImportDispatcher sanitize toujours ON + assert fail-closed → AES-GCM at-rest (HKDF) — aucun original en clair ; vidéos = remux d’atomes ISO BMFF (pas ffmpeg).',
    platformLimits:
      'Identique partout. Sur natif, historique et blobs peuvent vivre dans SQLCipher plutôt qu’en Maps JS. Web : strip image via ré-encodage ; vidéo = filtre d’atomes (pas de ffmpeg) — chiffrement at-rest toujours appliqué. Wipe des caches = overwrite sandbox, pas effacement flash.',
    limitations: [
      'Vidéo / DOCX : best-effort sans ffmpeg — formats non sanitizables refusés (fail-closed) ou résidus possibles selon le chemin chat.',
      'Legacy OXMEDIA:1 encore lu.',
      'La force du cadenas dépend de la clé en amont (ratchet / ECDH / PIN).',
      'Aperçu coffre : déchiffrement en RAM (data URI) ou cache éphémère natif purgé au verrouillage.',
    ],
  },
  ed25519: {
    id: 'ed25519',
    title: 'Identité Ed25519',
    status: 'Actif — identité longue durée',
    whatItDoes:
      'Carte d’identité crypto : BIP-39 → Argon2id → graine Ed25519. L’id réseau est ox: + SHA-256 de la clé publique. Signe aussi les preuves d’alias OX- et les jetons QR. Le réseau te voit via une empreinte, pas ton pseudo.',
    platformLimits:
      'Même dérivation partout. Natif / Expo Go : la graine vit dans SecureStore (Keychain / Keystore). Web : localStorage — pas un coffre OS.',
    limitations: [
      'Argon2 volontairement « mobile-faible » (t=2, m=16 MiB).',
      'Compromis de l’identité longue durée reste un angle PFS (racine DM legacy).',
      'Web : seed en localStorage, pas Keychain.',
    ],
  },
  'alias-ox': {
    id: 'alias-ox',
    title: 'Alias OX- / empreinte aveugle',
    status: 'Actif — HMAC-SHA256 + Ghost Mode',
    whatItDoes:
      'Identifiant public OX-XXX-XXX (ou custom). Le relais indexe HMAC-SHA256(key = sel serveur, message = alias lowercase) — jamais le texte. Preuve d’appartenance Ed25519. Mode fantôme (PAUSED) : client unsub mailbox + relais refuse d’enfiler (isAliasMailboxActive) tout en ACK oignon (pas de fuite paused vs absent). Le scellement des demandes reste dérivé de l’alias : le connaître permet souvent de les ouvrir.',
    platformLimits:
      'Même HMAC et mêmes preuves. Profil alias en SecureStore sur natif / Expo Go. Natif ne change ni le sel, ni le scellement lié à l’alias.',
    limitations: [
      'Sel de protocole / relais, pas un secret par utilisateur (GET /alias/salt).',
      'Connaître l’alias permet de recalculer l’index mailbox.',
      'Ghost Mode n’est pas une disparition réseau (WebSocket peut rester ouvert).',
    ],
  },
  'websocket-relay': {
    id: 'websocket-relay',
    title: 'WebSocket / relais',
    status: 'Connexion live au relais MEDUSA OX',
    whatItDoes:
      'Transport applicatif : WebSocket vers le relais Fastify. Porte le train & wagons, les enveloppes oignon, la signalisation d’ami / mailbox HMAC, et les frames d’appel. Envoi oignon contact : sendOnionAwaitAck (ping/pong + retry reconnect si silence). Le relais ne lit pas le contenu E2EE ; il voit métadonnées, timing, tailles, fingerprints. Subscribe mailbox par fingerprint — sans preuve Ed25519 aujourd’hui.',
    platformLimits:
      'Web / Expo Go / natif : même client relais. wss recommandé en prod ; en dev souvent ws LAN. Prebuild client ≠ déploiement multi-opérateurs.',
    limitations: [
      'L’opérateur de relais voit métadonnées / timing même avec E2EE.',
      'Subscribe mailbox non authentifié : un tiers qui connaît l’empreinte peut observer volume.',
      'Rapport de modération encore en clair côté serveur.',
    ],
  },
  'local-store': {
    id: 'local-store',
    title: 'SQLCipher / SecureStore',
    status: 'Selon plateforme — voir détails',
    whatItDoes:
      'Deux couches de persistance locale. SecureStore : graines, wrap keys, sessions PQ, profil alias (Keychain / Keystore ; localStorage sur web). SQLCipher : base chat chiffrée + profils principal / leurre — quand le binaire l’ouvre. Déverrouillage : PIN seul + garde 3-sur-12 mots ; KDF PIN Argon2id (v2, pepper + sel appareil ; legacy PBKDF2 encore lu) → wrap AES-GCM ; pavé LockScreen toujours embrouillé ; wipe EmergencyWipe à 5 échecs.',
    platformLimits:
      'SQLCipher refusé sur web et Expo Go → fallback Maps / mémoire. Expo Go : SecureStore HW OK pour secrets, pas l’historique chat. Build natif (prebuild + expo run) : SQLCipher + SecureStore HW + leurre DB.',
    limitations: [
      'Web / Expo Go : pas de coffre disque chiffré pour l’historique.',
      'Web SecureStore = localStorage.',
      'Argon2 PIN volontairement léger (m=4 MiB, t=1) — cible UX mobile, pas labo offline.',
      'Téléphone déverrouillé / malware / forensics RAM restent hors de portée.',
    ],
  },
};

export function getProtocolDetail(id: ProtocolId): ProtocolDetail {
  return PROTOCOL_DETAILS[id];
}
