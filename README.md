# DeHealth

**Decentralized Proof-of-Workout Protocol with Client-Side Cryptographic Data Sovereignty and Layer-2 (`$DHT`) Micro-Incentives.**

DeHealth is a privacy-preserving fitness incentive protocol. Users prove daily physical activity through client-side cryptographic attestations and earn on-chain `$DHT` utility tokens — **without ever transmitting raw biometric data, weights, meals, calorie logs, or step counts to any server or chain**. Telemetry is canonicalized and hashed locally with Keccak-256, signed with an EIP-712 typed-data signature, and verified on an Arbitrum Sepolia reward gate (`DeHealthRewardGate`) that mints a fixed streak reward. The cloud layer (`Supabase`) persists only anonymized, non-reversible proof hashes, pseudonyms, and single-cheer interactions.

---

## Key Architectural Invariants

| Invariant | Description |
|---|---|
| **Zero-Egress Data Sovereignty** | Outbound payloads are validated with `assertZeroRawBiometrics` and strict Zod schemas. Raw biometrics, weight logs, meal entries, and step counts never leave the device. |
| **Hardware-Backed Local Vault** | Sensitive state (embedded wallet key, AES-GCM / Keccak-CTR + HMAC-SHA256 vault secret, 14-day adaptive cycles, weight history, governance config) is encrypted on-device and keyed via `expo-secure-store`. |
| **Ephemeral Daily Log Buffer** | Daily food, exercise, and step logs accumulate strictly in encrypted local storage (`DailyEphemeralLogBuffer`) and purge automatically upon daily proof signing or next-day rollover. |
| **EIP-712 Structured Signing** | `WorkoutProof` attestations are bound to the `DeHealthProtocol` v`1` domain on Arbitrum Sepolia (`chainId: 421614`) and the deployed `verifyingContract`, preventing cross-chain or cross-contract signature reuse. |
| **Dual Replay Defense** | `DeHealthRewardGate` rejects replays on **both** the EIP-712 digest **and** the underlying `telemetryHash`, while enforcing strictly monotonic per-user nonces and deadlines. |
| **Zero-Raw-Telemetry Cloud Schema** | Supabase stores only `anonymized_feed` (`pseudonym`, `proof_hash`, `streak_count`) and `peer_cheers` (enforced one cheer per user per post via `002_single_cheer_per_post.sql`) with Row Level Security (RLS). |

---

## System Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                   MOBILE / WEB CLIENT (React Native / Expo SDK 51)         │
│                                                                            │
│   Two-Track Auth & Wallet Model:                                           │
│     • Embedded Track (Google OAuth PKCE / Local) -> SecureStore Wallet     │
│     • External Track (MetaMask / WalletConnect v2) -> EIP-1193 Signer      │
│                                                                            │
│   Encrypted Local Vault (expo-secure-store + AES-GCM / HMAC-SHA256):       │
│     • Biometrics, 14-day AdaptivePlanCycle, 7-day Weight Logs              │
│     • DailyEphemeralLogBuffer (auto-purged after proof or next-day)        │
│                                                                            │
│   On-Device Proof Pipeline:                                                │
│     Telemetry -> Keccak-256 Hash -> EIP-712 WorkoutProof Signature         │
└──────────────────────────────────┬─────────────────────────────────────────┘
                                   │ bytes32 hash + signature + pseudonym only
                                   │ (ZERO raw biometrics transmitted)
             ┌─────────────────────┴─────────────────────┐
             ▼                                           ▼
┌─────────────────────────────────┐       ┌──────────────────────────────────┐
│  LAYER 2 (Arbitrum Sepolia)     │       │  STATELESS CLOUD (Supabase)      │
│                                 │       │                                  │
│  DeHealthRewardGate.sol         │       │  anonymized_feed                 │
│   • EIP-712 + ECDSA.recover     │       │   • pseudonym, proof_hash        │
│   • Dual replay + nonce guard   │       │   • streak_count                 │
│          │                      │       │  peer_cheers                     │
│          ▼                      │       │   • single cheer per post (FK)   │
│  DeHealthToken.sol ($DHT)       │       │  RLS enabled on all tables       │
│   • Gated mint (10 DHT / claim) │       │  Zero PII / zero raw telemetry   │
└─────────────────────────────────┘       └──────────────────────────────────┘
```

---

## Two-Track Authentication & Wallet Model

DeHealth separates custody cleanly into two mutually exclusive wallet tracks:

1. **Embedded Non-Custodial Vault (`google` / `local`):**
   - **Google OAuth (PKCE):** Uses `expo-auth-session` / `expo-web-browser` with the `dehealth://` custom scheme redirect and single-use callback guards (`supabaseService.ts` + `authService.ts`). Upon verified sign-in (or explicit **Start Local Session**), an embedded secp256k1 wallet is provisioned and persisted in FIFO-serialized `expo-secure-store` storage (`walletStorage.ts`).
   - Supports on-device EIP-712 signing, L2 transaction submission (with RPC `429` failover & gas pre-check), and private key reveal/import inside the Dashboard Mini Wallet.
2. **External Wallet Track (`metamask` / `walletconnect`):**
   - Pairs via `@walletconnect/universal-provider` v2 (`UniversalProvider`) using native deep links on iOS/Android or an interactive `WalletConnectQrModal` on web.
   - Delegates `personal_sign`, `eth_signTypedData_v4`, and `eth_sendTransaction` directly to the connected EIP-1193 wallet without ever importing or persisting external private keys locally.

---

## Adaptive Fitness & Nutrition Engine

A deterministic, offline engine personalizes training and nutrition without network or LLM calls:

| Capability | Behaviour |
|---|---|
| **Mandatory Onboarding + Plan Preview** | 3-step goal, biometrics, and schedule wizard (`OnboardingWizardScreen.tsx`) followed by `PlanPreviewModal.tsx` before entering the dashboard. |
| **Physiology Math** | Katch-McArdle BMR (Mifflin-St Jeor fallback), activity-scaled TDEE, goal-based calorie offset, macro split, and a `1,200 kcal` safety floor. |
| **14-Day Adaptive Plan** | Rotating upper / lower / cardio templates with per-day calorie, macro, and step targets (`adaptivePlanEngine.ts`). |
| **48h Fatigue Scaling** | After `>48h` inactivity, unfinished exercise targets in the active plan scale down by 30% locally via `profileEngine.ts`. |
| **Dual-Mode Check-In** | Supports **Quick Check (<60s)** and **Detailed Log** (scaled food units, exercise toggles, pedometer/manual steps) backed by `DailyEphemeralLogBuffer`. |
| **Bi-Weekly Plan Review** | Rolling 7-entry weigh-in average and adherence drive a goal-aware calorie proposal approved or rejected in `PlanReviewModal.tsx`. |

---

## Tech Stack & Monorepo Structure

- **Languages & Tooling:** TypeScript `^5.6.3` (strict mode, zero `any`), Node.js `>=20.0.0`, npm workspaces, Vitest `^2.1.4`
- **Smart Contracts:** Solidity `0.8.24`, Hardhat `^2.22.17`, OpenZeppelin `^5.1.0`, `ethers` `^6.13.4`
- **Mobile / Web Client:** React Native `0.74.5`, Expo SDK `51` (`~51.0.28`), `@walletconnect/universal-provider` `^2.26.0`, `@supabase/supabase-js` `^2.46.1`
- **Backend / Database:** Supabase PostgreSQL with Row Level Security (RLS)

```text
dehealth-monorepo/
├── package.json                        # Root npm workspaces + lint/typecheck/build/test gates
├── .env.example                        # Hardhat deployment env var template
├── shared/                             # @dehealth/shared — types, EIP-712 spec, Zod schemas
│   └── src/
│       ├── eip712.ts                   # EIP-712 domain, types, WorkoutProof struct
│       ├── profile.ts                  # UserProfile, AUTH_METHODS, AdaptivePlan, feed types
│       ├── schemas.ts                  # Strict Zod schemas & assertZeroRawBiometrics
│       └── __tests__/
├── contracts/                          # @dehealth/contracts — Hardhat + Solidity 0.8.24
│   ├── contracts/
│   │   ├── DeHealthToken.sol           # ERC-20 $DHT with owner/minter-gated minting
│   │   └── DeHealthRewardGate.sol      # EIP-712 verifier, dual replay guard, 10 $DHT reward
│   ├── scripts/                        # Arbitrum Sepolia deployment scripts
│   └── test/                           # Unit, env-loading, deploy, and 4-tier E2E suites
├── mobile/                             # @dehealth/mobile — Expo SDK 51 / React Native client
│   ├── App.tsx                         # Root state machine, OAuth deep-link handler, navigation
│   ├── app.json                        # Expo config (`scheme: "dehealth"`)
│   ├── .env.example                    # Mobile EXPO_PUBLIC_* template
│   └── src/
│       ├── runtime/cryptoShim.ts       # React Native / Hermes WebCrypto & PRNG shims
│       ├── services/
│       │   ├── authService.ts          # 4-way auth, PKCE OAuth, WalletConnect v2, EIP-1193
│       │   ├── l2ContractService.ts    # EIP-712 signing, RPC 429 failover, gas pre-check
│       │   ├── supabaseService.ts      # PKCE Supabase client, zero-egress feed & peer cheers
│       │   ├── cryptoService.ts        # Local Keccak-256 hashing & offline proof signing
│       │   ├── profileEngine.ts        # 48h fatigue scaling
│       │   ├── adaptivePlanEngine.ts   # BMR/TDEE, 14-day plans, bi-weekly review
│       │   ├── clipboardService.ts     # Metro-safe expo-clipboard + RN Clipboard + web fallback
│       │   └── sensorService.ts        # Pedometer step tracking + manual fallback
│       ├── storage/
│       │   ├── vaultKeyProvider.ts     # Metro-safe hardware keystore (expo-secure-store)
│       │   ├── encryptedStorageAdapter.ts # AES-GCM / Keccak-CTR + HMAC-SHA256 storage
│       │   ├── walletStorage.ts        # FIFO-queued embedded wallet key lifecycle
│       │   ├── adaptiveStorage.ts      # Encrypted cycles, weigh-ins, DailyEphemeralLogBuffer
│       │   └── governanceStorage.ts    # Local PIN-gated governance config
│       ├── screens/                    # Login, OnboardingWizard, Dashboard, MicroCheckIn, AnonymizedFeed
│       ├── components/                 # StreakFlameHeader, PlanPreviewModal, WalletConnectQrModal, ErrorNoticeModal, etc.
│       └── __tests__/                  # 29 Vitest unit & E2E suites
└── supabase/
    └── migrations/
        ├── 001_initial_schema.sql      # anonymized_feed + peer_cheers + RLS policies
        └── 002_single_cheer_per_post.sql # Unique constraint preventing duplicate cheers
```

---

## Local Setup & Environment Templates

### 1. Install Dependencies

```bash
git clone <repository-url>
cd code
npm install
```

### 2. Configure Environment Files (Optional for Local Tests; Required for Live Testnet / Cloud)

Never commit `.env` files or real private keys.

- **Smart Contracts (`contracts/.env` or root `.env` — template: `.env.example`):**
  - `ARBITRUM_SEPOLIA_RPC_URL` — JSON-RPC endpoint for Arbitrum Sepolia (`421614`)
  - `DEPLOYER_PRIVATE_KEY` — Testnet-only deployer key used by Hardhat scripts
- **Mobile / Web Client (`mobile/.env` — template: `mobile/.env.example`):**
  - `EXPO_PUBLIC_SUPABASE_URL` — Supabase project URL
  - `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — Supabase publishable key (legacy `EXPO_PUBLIC_SUPABASE_ANON_KEY` also supported as fallback)
  - `EXPO_PUBLIC_ARBITRUM_SEPOLIA_RPC_URL` — Public Arbitrum Sepolia RPC endpoint
  - `EXPO_PUBLIC_REWARD_GATE_ADDRESS` — Deployed `DeHealthRewardGate` contract address
  - `EXPO_PUBLIC_DHT_TOKEN_ADDRESS` — Deployed `DeHealthToken` (`$DHT`) contract address
  - `EXPO_PUBLIC_GOVERNANCE_PIN` — Optional local governance PIN override (leave blank to prompt user on-device)
  - `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` — WalletConnect v2 Cloud Project ID

---

## Running the App

```bash
# Mobile client on physical device via Expo Go (SDK 51)
cd mobile
npx expo start --tunnel --clear

# Web client (Metro bundler)
cd mobile
npx expo start --web
```

> **Note:** Native/CJS dependencies (`expo-secure-store`, `expo-clipboard`, `@walletconnect/universal-provider`) use Metro-safe dynamic `import` + `.default` unwrapping + synchronous `require` fallback for Expo Go / Hermes compatibility.

---

## Verification Gate

Run the full workspace verification gate from the repository root:

```bash
npm run lint && npm run typecheck:tests && npm run build && npm test
```

Individual workspace commands:

```bash
npm run lint                 # TypeScript project build check + mobile app typecheck
npm run typecheck:tests      # TypeScript check for shared & mobile test suites
npm run build                # Build shared -> contracts -> mobile
npm run test:contracts       # Hardhat contract unit, deployment & env tests (17 passing)
npm run test:unit            # Shared (121 passing) + Mobile (29 files, 767 passing)
npm run test:e2e             # 4-tier Hardhat E2E lifecycle suite (89 passing)
npm run test                 # Full suite (994 passing tests total)
```

---

## Academic Context

Submitted in partial fulfilment of the **B.Sc. (Hons) in Software Engineering** at **Asia Pacific University of Technology & Innovation (APU)**, aligned with **UN Sustainable Development Goal 3 — Good Health and Well-being**.

---

## License

MIT
