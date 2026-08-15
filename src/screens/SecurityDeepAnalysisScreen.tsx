/**
 * Analyse approfondie — audit code live (août 2026).
 * Honnêteté : Double Ratchet PQ = chemin DM live (messaging.ts), dmCrypto en repli migration.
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
  RefreshCw,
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
const README_ANCHOR = 'README.md → Analyse approfondie';

const EVAL_MODES: { id: EvalMode; label: string }[] = [
  { id: 'current', label: 'Aujourd’hui' },
  { id: 'hardened', label: 'Après durcissement / natif' },
];

const HERO_BY_MODE: Record<EvalMode, string> = {
  current:
    'Audit code live : DMs = Double Ratchet hybride PQ (X25519 + ML-KEM-768) via messaging.ts ; dmCrypto Phase 3 en repli migration. Alias OX- HMAC-SHA256, Ghost Mode, oignon 3 hops dans un process Fastify, Train & wagons, OXMEDIA:2, hold-to-reveal. Pas Signal, pas Tor Browser, pas d’anonymat 100 %.',
  hardened:
    'Même pile crypto après prebuild (SQLCipher, FLAG_SECURE, SecureStore HW, VoIP média, Orbot optionnel). PQ ratchet déjà sur le chat ; oignon ≠ Tor, HMAC d’alias, ICE « all », forensics / OS hostile hors scope.',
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
    name: 'X25519 + AES-256-GCM (bootstrap / oignon)',
    tech: 'ECDH → HKDF MEDUSA-OX-DM-ROOT-v1 · époques · AES-GCM · dmCrypto.ts (repli)',
    plain:
      'Racine DM legacy + époques : oignon, groupes, et migration tant que le peer n’a pas échangé session_init hybrides. Les DM établis passent par le Double Ratchet PQ.',
    noteCurrent: 'Actif en repli migration · oignon / groupes',
    noteHardened: 'Toujours disponible — ratchet = chemin préféré',
  },
  {
    name: 'Double Ratchet hybride PQ (DM live)',
    tech: 'pq-double-ratchet-v1 · X25519 + ML-KEM-768 · messaging.ts',
    plain:
      'Chemin production des DM 1-1 : combiner HKDF-Extract(salt, SS_X25519 || SS_ML-KEM768), chaînes send/recv, skipped keys (max 1000, 7 j), AES-GCM ou XChaCha20, wipeState. encryptPqRatchetDm / decryptPqRatchetDm. Init à l’acceptation d’ami. Ce n’est pas X3DH + Double Ratchet Signal.',
    noteCurrent: 'Actif — câblé aux DM 1-1 live',
    noteHardened: 'Actif — SecureStore + wipe duress',
  },
  {
    name: 'Sender Keys (groupes)',
    tech: 'HMAC-SHA256 chain → message key · nonce déterministe',
    plain:
      'Groupes QR seulement. Style Sender Keys, pas le Double Ratchet / pas Signal Protocol. Les DM n’utilisent pas cette chaîne. Pas de rattrapage skipped keys.',
    noteCurrent: 'Actif — groupes · pas de catch-up',
    noteHardened: 'Fenêtre skipped keys bornée (P1.8)',
  },
  {
    name: 'Oignon 3 hops (WebSocket)',
    tech: '3× (X25519 éphémère + HKDF ONION + AES-GCM) · ox-entry/middle/exit · ≠ Tor',
    plain:
      'Trois enveloppes sur le trajet. Dans ce dépôt, le relais Fastify unwrap toujours les 3 hops dans un seul process (processOnionCircuit) — pas de multi-nœud. Seeds de hop souvent SHA-256("MEDUSA-OX-RELAY-…") publics. Ce n’est pas Tor.',
    noteCurrent: 'Actif — unwrap in-process (un seul Fastify)',
    noteHardened: 'Multi-host + clés non dérivables + wss (P0/P1) — toujours ≠ Tor',
  },
  {
    name: 'Tor (optionnel)',
    tech: 'Orbot / SOCKS 9050-9150 · modules/tor-proxy · pas de libtor embarqué',
    plain:
      'Web : non supporté. Expo Go : module natif absent. Natif : Orbot VPN ou sonde SOCKS. RN WebSocket ne parle pas SOCKS tout seul — sans VPN, trafic = relais LAN + oignon maison.',
    noteCurrent: 'Web : non · Expo Go : non · natif : optionnel',
    noteHardened: 'Orbot si vraiment lié — jamais « anonymat Tor-grade » par défaut',
  },
  {
    name: 'Train & wagons',
    tech: 'Métronome 500 ms · wagon 2048 o AES-GCM · vault ensureDecoy + WS startTransport',
    plain:
      'Dès le coffre ouvert, un train part toutes les 500 ms : vrai message ou bourrage. Uniformise les tailles. Clé wagon par défaut = SHA-256 d’un label public (partagée avec ce relais). N’empêche pas la corrélation de timing.',
    noteCurrent: 'Actif — battements sur Profil',
    noteHardened: 'Identique JS · Orbot n’est pas automatique',
  },
  {
    name: 'Alias OX- / HMAC-SHA256',
    tech: 'HMAC-SHA256(sel serveur, alias lowercase) · Ed25519 ownership · Ghost Mode',
    plain:
      'Le relais indexe une empreinte, jamais le texte OX-. Le sel n’est pas un secret par utilisateur (GET /alias/salt). Connaître l’alias permet de recalculer l’index. Le scellement des demandes est encore dérivé de l’alias.',
    noteCurrent: 'Blind index HMAC OK · seal encore lié à l’alias',
    noteHardened: 'Seal ≠ f(alias seul) via ECDH publié (P0.4)',
  },
  {
    name: 'Mode fantôme (Ghost Mode)',
    tech: 'Statut PAUSED · client unsub · isAliasMailboxActive drop enqueue (ACK sans fuite)',
    plain:
      'Coupe les nouvelles demandes : unsub client + relais n’enfile plus vers un index PAUSED (ACK oignon quand même pour ne pas distinguer paused vs absent). Ce n’est pas une disparition réseau : le WebSocket peut rester ouvert.',
    noteCurrent: 'Actif — client + relais (drop enqueue)',
    noteHardened: 'Identique · WS / métadonnées toujours visibles',
  },
  {
    name: 'Demandes d’ami / mailbox aveugle',
    tech: 'Onion → mailbox HMAC · sendOnionAwaitAck (ping/retry) · subscribe sans preuve Ed25519',
    plain:
      'La demande part vers une boîte HMAC, pas une IP. Acceptation = échange clés + init ratchet PQ. forward_ack obligatoire côté client (reconnect si silence). Subscribe mailbox sans signature : un tiers qui connaît l’empreinte peut observer timing / volume.',
    noteCurrent: 'Actif — ACK durci · subscribe non authentifié',
    noteHardened: 'Auth subscribe Ed25519 (P0.1)',
  },
  {
    name: 'OXMEDIA:2 + coffre médias',
    tech: 'Strip chat · VaultImportDispatcher always-on fail-closed · AES-GCM',
    plain:
      'Chat : EXIF/strip → chunks AES-GCM → clés dans le message. Coffre : sanitize toujours ON (pas de toggle) + assertFailClosed → seal. Vidéo = remux atomes (pas ffmpeg). Legacy OXMEDIA:1 encore lu.',
    noteCurrent: 'Actif — strip vault always-on',
    noteHardened: 'Même pipeline · vault média SQL possible en natif',
  },
  {
    name: 'SQLCipher + SecureStore + Vault PIN',
    tech: 'Argon2id PIN v2 · word guard 3/12 · wipe@5 · pavé embrouillé',
    plain:
      'Coffre disque + secrets OS + PIN principal / leurre / contrainte — seulement quand le binaire le permet. Unlock = PIN + mots. KDF Argon2id (legacy PBKDF2 lu). Wipe EmergencyWipe à 5 échecs. Web / Expo Go : SQLCipher refusé.',
    noteCurrent: 'Actif Argon2/wipe@5 · SQLCipher web/Go refusé',
    noteHardened: 'Prebuild : SQLCipher + Keystore + leurre DB actifs',
  },
  {
    name: 'FLAG_SECURE / hold-to-reveal',
    tech: 'expo-screen-capture · masques JS ~140 ms · caméra externe hors scope',
    plain:
      'Bulles masquées jusqu’à l’appui long. Natif : FLAG_SECURE Android, flou App Switcher iOS. Web : stub. Un OS rooté ou une caméra externe contourne tout ça.',
    noteCurrent: 'Web stub · Expo Go partiel · masques JS actifs',
    noteHardened: 'Natif : FLAG_SECURE + masques — toujours contournable',
  },
  {
    name: 'VoIP (signalisation + ICE)',
    tech: 'Signalisation AES-GCM sous racine DM · iceTransportPolicy: all par défaut',
    plain:
      'Le ring / SDP voyage chiffré. Média = WebRTC (natif / navigateur). Expo Go : signalisation seule. ICE par défaut autorise host/srflx (fuite IP possible) + TURN optionnel — ce n’est pas relay-only sauf config.',
    noteCurrent: 'Expo Go : pas de média · ICE all · TURN extra',
    noteHardened: 'react-native-webrtc + TURN prod · policy relay si tu la forces',
  },
];

type RatchetRow = {
  title: string;
  body: string;
  current: string;
  hardened: string;
};

const RATCHET: RatchetRow[] = [
  {
    title: 'Chemin live (ce que tes DM font vraiment)',
    body:
      'src/network/messaging.ts → prepareOutboundDmCrypto / tryDecryptInboundPqDm → encryptPqRatchetDm / decryptPqRatchetDm. Wire pq-double-ratchet-v1 sur l’enveloppe. dmCrypto (époques) reste en repli migration si le peer n’a pas encore échangé session_init. Init ratchet à l’acceptation d’ami. EmergencyWipe / duress zéroïse les sessions indexées.',
    current: 'Statut : actif — câblé aux DM live',
    hardened: 'Actif — SecureStore HW + wipe duress',
  },
  {
    title: 'Architecture (chemin production)',
    body:
      'src/crypto/pq-double-ratchet/ : KEX hybride éphémère X25519 + encapsulation ML-KEM-768. Combiner : Combined_Secret = HKDF-Extract(salt, SS_X25519 || SS_ML-KEM768). Puis deriveRootAndChainKeys → chaînes send/recv (HKDF MESSAGE / NEXT). Wire pq-double-ratchet-v1 : session_init puis message { n, pn, header, body }. Cipher AES-GCM ou XChaCha20-Poly1305.',
    current: 'Code + tests + envoi réseau via messaging.ts',
    hardened: 'Même wire — pas un faux X3DH Signal',
  },
  {
    title: 'Ce que le ratchet apporte',
    body:
      'PFS plus forte : un compromis d’une clé de message / chaîne ne rejoue pas tout l’historique. Post-compromise security partielle via DH ratchet + ML-KEM. Skipped keys (max 1000, TTL 7 j) pour messages hors-ordre. wipeState pour purge locale. Résistance quantique sur le KEX hybride (ML-KEM-768) — pas une magie contre un relais qui voit les métadonnées.',
    current: 'Actif sur sessions établies / migrées',
    hardened: 'Toujours pas Signal X3DH',
  },
  {
    title: 'Ce que le ratchet ne corrige pas',
    body:
      'Oignon in-process, HMAC d’alias, seal = f(alias), subscribe mailbox sans preuve, reports plaintext, ICE all, Train clé publique, Tor absent, SQLCipher web/Go, FLAG_SECURE vs caméra, malware / RAM dump. Ce n’est pas X3DH + Signed PreKeys. Les groupes restent Sender Keys.',
    current: 'Ne pas vendre « on a Signal Protocol »',
    hardened: 'Même limite — ratchet live ≠ anonymat Tor-grade',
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
    title: 'Relais malice / oignon dans un process',
    domain: 'Anonymat',
    body:
      'Les 3 hops (entry / middle / exit) sont unwrap dans le même Fastify. Seeds SHA256("MEDUSA-OX-RELAY-…") publics : qui a le repo dérive les clés de hop. Oignon cosmétique ≠ multi-AS Tor.',
    current: 'Faible anonymat réseau en dev / relais local',
    hardened: 'P0.3 + P1.4 multi-host — corrélation timing toujours possible',
  },
  {
    title: 'Métadonnées & mailbox sans preuve',
    domain: 'Anonymat',
    body:
      'Subscribe par fingerprint sans challenge Ed25519 : un tiers observe timing / volume. Tailles, fingerprints, destinataires restent exposables même avec E2EE.',
    current: 'Métadonnées ouvertes',
    hardened: 'P0.1 auth subscribe + padding (P1.5)',
  },
  {
    title: 'PFS faible / keyring d’époques',
    domain: 'Crypto',
    body:
      'Racine DM legacy = f(identité longue durée, conversationId) — encore utilisée pour migration / oignon. Les DM établis utilisent le Double Ratchet PQ (PFS par chaîne). ~64 époques dmCrypto peuvent rester pour relire l’historique pré-migration.',
    current: 'Partiel — ratchet live · legacy encore présent',
    hardened: 'P1.1 durcir migration + P1.2 ne plus garder N époques',
  },
  {
    title: 'HMAC d’alias : sel de protocole, pas par user',
    domain: 'Anonymat',
    body:
      'HMAC-SHA256(key = salt relais, message = alias). Le salt est servi à tout le monde. Deviner OX-XXX-XXX recalcule l’index. Le scellement des demandes = HKDF(SHA-256("seal:" + alias)) — même connaissance ouvre souvent le paquet.',
    current: 'Blind index ≠ secret d’alias',
    hardened: 'P0.4 seal via ECDH publié sous l’index',
  },
  {
    title: 'Ghost Mode : pas une disparition',
    domain: 'Relais',
    body:
      'PAUSED unsub client + drop enqueue relais (ACK sans distinction). Le WebSocket / fingerprint / timing peuvent rester visibles — ce n’est pas un kill-switch réseau.',
    current: 'Drop enqueue OK · présence WS possible',
    hardened: 'Network-kill / Orbot optionnels — jamais « invisible »',
  },
  {
    title: 'Train & wagons : clé partagée + timing',
    domain: 'Anonymat',
    body:
      'Wagons 2048 o / 500 ms uniformisent la taille. Clé AES par défaut = SHA-256(label public). Un observateur global corréle encore le rythme. ≠ Tor.',
    current: 'Obfuscation de taille seulement',
    hardened: 'ECDH wagon (non implémenté) + Tor optionnel P2',
  },
  {
    title: 'VoIP ICE « all »',
    domain: 'Anonymat',
    body:
      'iceTransportPolicy par défaut = all (host / srflx autorisés). Fuite d’IP locale / reflexive possible même si la signalisation est AES-GCM. TURN relay-only seulement si tu le configures.',
    current: 'Signalisation E2EE · média peut fuiter l’IP',
    hardened: 'Policy relay + TURN prod (P1.7)',
  },
  {
    title: 'SecureStore web = localStorage',
    domain: 'Local',
    body:
      'Sur web, les « secrets » ne sont pas Keychain. XSS / extraction navigateur = lecture directe.',
    current: 'Web : non HW',
    hardened: 'Cible principale = build natif ; web reste dégradé',
  },
  {
    title: 'Pas de SQLCipher sur Expo Go / web',
    domain: 'Local',
    body:
      'Constants.appOwnership === expo → open SQLCipher refusé. Historique en Maps mémoire. Leurre / duress PIN limités sans seconde base.',
    current: 'Indisponible',
    hardened: 'expo prebuild + run:* obligatoire',
  },
  {
    title: 'MITM transport (ws://)',
    domain: 'Relais',
    body:
      'Contenu E2EE opaque, mais métadonnées et MitM actif sur LAN hostile si pas wss + pinning.',
    current: 'ws:// fréquent en dev',
    hardened: 'P0.3 wss + pinning prod',
  },
  {
    title: 'Reports modération plaintext',
    domain: 'Relais',
    body:
      '`messageBody` clair sur POST /moderation/report : le relais lit le texte sur ce chemin, contrairement au modèle « serveur ne voit jamais le message ».',
    current: 'Fuite contenu via report',
    hardened: 'P0.2 reports chiffrés / redactés',
  },
  {
    title: 'QR / clipboard / shoulder surfing',
    domain: 'UI',
    body:
      'QR invite = capability (token + clés). Hold-to-reveal aide ; caméra externe et screenshot OS rooté non.',
    current: 'Partiel (masques JS)',
    hardened: 'Partiel + FLAG_SECURE — caméra externe hors scope',
  },
  {
    title: 'Appareil déverrouillé + session ouverte',
    domain: 'Local',
    body:
      'UI lisible. Biométrie aide avant, pas après. Forensics mémoire (RAM, cold boot) hors portée JS / Hermes.',
    current: 'Non couvert',
    hardened: 'Non couvert — isolate secrets = P2',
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
    title: 'Honnêteté Expo Go + claims UI',
    gap: 'User confond Go et natif ; docs peuvent sur-vendre',
    action:
      'Bannière vault ; CTA prebuild. Aligner README / Protocoles / Analyse sur messaging.ts + VaultImportDispatcher (déjà fait pour PQ / Ghost Mode).',
    needsNative: true,
  },
  {
    id: 'P0.6',
    priority: 'P0',
    title: 'Aligner goldenRules / marketing restant',
    gap: 'Strings qui sur-vendent Enclave / Signal Protocol / Tor-grade',
    action:
      'Source de vérité = messaging.ts + pq-double-ratchet. Dire « Double Ratchet PQ actif », pas « Signal Protocol ».',
    needsNative: false,
  },
  {
    id: 'P1.1',
    priority: 'P1',
    title: 'Durcir la migration dmCrypto → PQ',
    gap: 'Sessions legacy / peers sans session_init restent un temps en dmCrypto',
    action:
      'Forcer re-handshake ou timeout migration ; auditer enveloppes mixtes. Pas un faux X3DH Signal.',
    needsNative: false,
  },
  {
    id: 'P1.2',
    priority: 'P1',
    title: 'Ne plus archiver N époques',
    gap: 'Keyring local ≈ historique déchiffrable',
    action:
      'Sceller l’historique sous une clé distincte, ou borner / expirer les époques (trade-off lecture offline).',
    needsNative: false,
  },
  {
    id: 'P1.3–4',
    priority: 'P1',
    title: 'Argon2↑ + multi-hop réel',
    gap: 'Brute-force mnemonic + oignon cosmétique',
    action:
      'Argon2id plus fort natif ; entry≠middle≠exit multi-host, directory authentifié. Toujours ≠ Tor.',
    needsNative: true,
  },
  {
    id: 'P1.5–7',
    priority: 'P1',
    title: 'Tor/SOCKS + ICE relay + TURN prod',
    gap: 'RN WS ≠ SOCKS ; ICE all fuit l’IP ; TURN démo',
    action:
      'Orbot VPN ou tunnel SOCKS ; iceTransportPolicy: relay ; remplacer credentials TURN.',
    needsNative: true,
  },
  {
    id: 'P2.1–2',
    priority: 'P2',
    title: 'Signal Protocol / Tor optionnel',
    gap: 'Pas de X3DH·DR ; pas Tor-grade',
    action:
      'Évaluer lib Signal ou MLS (gros rewrite). Tor/Snowflake en option. Ne pas bricoler un faux Signal autour du module actuel.',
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
    currentDetail: 'AES-GCM + oignon opaque (si stack OK)',
    hardened: 'protege',
    hardenedDetail: 'Identique E2EE',
    proposed: 'Maintenir ; wss pour métadonnées',
  },
  {
    attack: 'Opérateur relais « curieux »',
    current: 'partiel',
    currentDetail: 'Pas plaintext E2EE ; meta + reports clair + unwrap in-process',
    hardened: 'partiel',
    hardenedDetail: 'P0.2 + auth mailbox — oignon toujours mono-op sans P1.4',
    proposed: 'Sealed sender (P2.4)',
  },
  {
    attack: 'Oignon 3 hops in-process',
    current: 'non',
    currentDetail: 'Un Fastify voit toute la route logique',
    hardened: 'partiel',
    hardenedDetail: 'Multi-host P1.4 si déployé',
    proposed: 'Jamais égal à Tor consensus',
  },
  {
    attack: 'Corrélation timing multi-AS',
    current: 'non',
    currentDetail: 'Oignon ≠ Tor · train = tailles seulement',
    hardened: 'non',
    hardenedDetail: 'Multi-hop aide peu vs AS mondial',
    proposed: 'Tor optionnel P2 — jamais « 100 % »',
  },
  {
    attack: 'Alias OX- connu / deviné',
    current: 'partiel',
    currentDetail: 'HMAC recalculable + seal souvent ouvrable',
    hardened: 'propose',
    hardenedDetail: 'P0.4 ECDH sous blind index',
    proposed: 'Sel par user ne suffit pas sans seal ECDH',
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
    currentDetail: 'Clés en RAM JS · wipeBytes best-effort',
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
    attack: 'VoIP fuite IP (ICE)',
    current: 'partiel',
    currentDetail: 'Policy all · host/srflx possibles',
    hardened: 'propose',
    hardenedDetail: 'relay-only + TURN prod',
    proposed: 'P1.7',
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
    current: 'partiel',
    currentDetail: 'PQ ratchet actif · racine legacy encore utile migration',
    hardened: 'partiel',
    hardenedDetail: 'Durcir migration P1.1 + moins d’époques P1.2',
    proposed: 'Signal/MLS P2.1 si rewrite complet',
  },
  {
    attack: 'Coercition légère (PIN)',
    current: 'partiel',
    currentDetail: 'Leurre limité sans SQLCipher',
    hardened: 'partiel',
    hardenedDetail: 'Principal / leurre / duress',
    proposed: 'UX duress + shake natif',
  },
  {
    attack: 'Malware / root / OS hostile',
    current: 'non',
    currentDetail: 'Hors portée app',
    hardened: 'non',
    hardenedDetail: 'Inchangé',
    proposed: 'Attestation P2.5 (contournable)',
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
    ratchet: true,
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
            Même contenu détaillé dans {README_ANCHOR}. Claims = chemins de fichiers,
            pas marketing.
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
          subtitle="Réels uniquement — live = PQ ratchet"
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
          icon={RefreshCw}
          title="2 · Double Ratchet PQ"
          subtitle="Architecture + chemin DM live (messaging.ts)"
          open={open.ratchet}
          onToggle={() => toggle('ratchet')}
        >
          {RATCHET.map((r, i) => (
            <View
              key={r.title}
              style={[styles.itemBlock, i > 0 && styles.divider]}
            >
              <OxText variant="label">{r.title}</OxText>
              <OxText variant="caption" muted>
                {r.body}
              </OxText>
              <OxText variant="caption" style={styles.etatLine}>
                {mode === 'current' ? r.current : r.hardened}
              </OxText>
            </View>
          ))}
        </Collapsible>

        <Collapsible
          icon={TriangleAlert}
          title="3 · Failles / angles d’attaque"
          subtitle="Anonymat + crypto — angles réalistes, code-backed"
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
          title="4 · Solutions concrètes"
          subtitle="P0 / P1 / P2 — PQ déjà live ; durcir le reste"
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
              n’achète ni Tor-grade, ni Signal Protocol (X3DH). Le ratchet PQ est déjà sur les DM.
            </OxText>
          </View>
        </Collapsible>

        <Collapsible
          icon={ShieldCheck}
          title="5 · Forensic & espionnage"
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
              coercition légère (PIN leurre / duress).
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
              auth mailbox, reports sans clair, oignon multi-op, PFS via ratchet
              câblé — jamais « 100 % anonyme / ininterceptable ».
            </OxText>
          </View>
          <View style={[styles.limitRow, styles.divider]}>
            <Route size={16} strokeWidth={2} color={colors.textMuted} />
            <OxText variant="mono" style={[styles.briefPath, styles.flex1]}>
              Source : {BRIEF_PATH} · miroir README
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
