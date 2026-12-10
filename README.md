# DeHealth

**Proof of Workout — A Local-First, Zero-Egress DePIN Health-Tech Mobile Prototype on Arbitrum Sepolia.**

DeHealth verifies daily workouts, step goals, and micro-habits on-device and mints Layer-2 `$DHT` utility tokens on Arbitrum Sepolia (`chainId: 421614`) — **without ever transmitting raw biometric data, weight logs, meals, calories, or step counts to any server or blockchain**. Activity telemetry is canonicalized and hashed locally with Keccak-256, signed using EIP-712 typed data, and verified on-chain by [`DeHealthRewardGate`](contracts/contracts/DeHealthRewardGate.sol) to mint a fixed streak reward.

> **Prototype & Testnet Notice:** DeHealth is a non-medical software prototype built for privacy-preserving fitness and habit verification. It does not provide medical advice, diagnosis, or clinical monitoring. All `$DHT` ERC-20 tokens exist exclusively on the **Arbitrum Sepolia testnet** and hold no monetary value.

---

## Zero-Egress Privacy Architecture & Monorepo Layout

### Privacy Boundary

- **On-Device Raw Data:** Weight logs, meal entries, macro totals, workout ticks, step counts, and 14-day adaptive cycles stay strictly on-device in encrypted local storage backed by `expo-secure-store` ([`vaultKeyProvider.ts`](mobile/src/storage/vaultKeyProvider.ts), [`encryptedStorageAdapter.ts`](mobile/src/storage/encryptedStorageAdapter.ts), [`adaptiveStorage.ts`](mobile/src/storage/adaptiveStorage.ts)).
- **Auto-Purging Daily Buffer:** Daily nutrition, workout, and step entries accumulate inside `DailyEphemeralLogBuffer` and purge automatically after daily proof signing or midnight rollover.
- **Outbound Validation:** Every outbound payload passes `assertZeroRawBiometrics` and strict Zod schemas ([`schemas.ts`](shared/src/schemas.ts)) before leaving the device.
- **On-Chain Commitments Only:** Arbitrum Sepolia receives only the `bytes32` Keccak-256 `telemetryHash`, streak count, monotonic per-user nonce, deadline, and EIP-712 `WorkoutProof` signature ([`eip712.ts`](shared/src/eip712.ts)). `DeHealthRewardGate` enforces dual replay protection on both the EIP-712 digest and `telemetryHash`, then mints `10 $DHT` via [`DeHealthToken`](contracts/contracts/DeHealthToken.sol).
- **Minimal Cloud Layer:** Supabase PostgreSQL enforces Row Level Security (RLS) across all tables and stores only anonymized feed entries (`pseudonym`, `proof_hash`, `streak_count`), single-cheer records (`peer_cheers`), and client-side encrypted vault backups — never plaintext biometrics.

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                MOBILE / WEB CLIENT (Expo SDK 51 / React Native)            │
│                                                                            │
│   Two-Track Wallet Isolation:                                              │
│     • Embedded Vault (Google OAuth PKCE / Local) -> expo-secure-store      │
│     • External Wallet (MetaMask / WalletConnect v2) -> EIP-1193 Signer     │
│                                                                            │
│   Encrypted Local Storage:                                                 │
│     • Biometrics, 14-Day AdaptivePlanCycle, Weight Logs, Governance Config │
│     • DailyEphemeralLogBuffer (auto-purged on proof claim or rollover)     │
│                                                                            │
│   Local Proof Pipeline:                                                    │
│     Telemetry -> Keccak-256 Hash -> EIP-712 WorkoutProof Signature         │
└──────────────────────────────────┬─────────────────────────────────────────┘
                                   │ bytes32 proof hash + signature + pseudonym
                                   │ (ZERO raw biometrics transmitted)
             ┌─────────────────────┴─────────────────────┐
             ▼                                           ▼
┌─────────────────────────────────┐       ┌──────────────────────────────────┐
│  ARBITRUM SEPOLIA (421614)      │       │  SUPABASE POSTGRESQL (RLS)       │
│                                 │       │                                  │
│  DeHealthRewardGate.sol         │       │  anonymized_feed                 │
│   • EIP-712 + ECDSA.recover     │       │   • pseudonym, proof_hash        │
│   • Dual replay & nonce guard   │       │   • streak_count                 │
│          │                      │       │  peer_cheers (1 cheer / post)    │
│          ▼                      │       │  encrypted vault backups         │
│  DeHealthToken.sol ($DHT)       │       │   • client-encrypted blobs only  │
│   • Gated mint (10 $DHT/claim)  │       │   • zero plaintext biometrics    │
└─────────────────────────────────┘       └──────────────────────────────────┘
```

### Monorepo Directory

| Workspace / Path | Purpose | Key Files |
|---|---|---|
| [`mobile/`](mobile/package.json) | Expo SDK 51 / React Native client (iOS, Android, Web), encrypted storage, adaptive fitness engine, wallet & L2 services, semantic theme system | [`App.tsx`](mobile/App.tsx), [`app.json`](mobile/app.json), [`mobile/.env.example`](mobile/.env.example), [`l2ContractService.ts`](mobile/src/services/l2ContractService.ts), [`tokens.ts`](mobile/src/theme/tokens.ts) |
| [`shared/`](shared/package.json) | Shared TypeScript domain types, EIP-712 typed-data specification, strict Zod schemas, and `assertZeroRawBiometrics` guard | [`eip712.ts`](shared/src/eip712.ts), [`profile.ts`](shared/src/profile.ts), [`schemas.ts`](shared/src/schemas.ts) |
| [`contracts/`](contracts/package.json) | Solidity `0.8.24` smart contracts, Hardhat config, Arbitrum Sepolia deployment script, unit tests, and 4-tier E2E suites | [`DeHealthToken.sol`](contracts/contracts/DeHealthToken.sol), [`DeHealthRewardGate.sol`](contracts/contracts/DeHealthRewardGate.sol), [`deploy.ts`](contracts/scripts/deploy.ts) |
| [`supabase/migrations/`](supabase/migrations/001_initial_schema.sql) | Versioned PostgreSQL schema and RLS policies (`001` through `008`) for anonymized feed, peer cheers, and encrypted vault backups | [`001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) … [`008_harden_google_embedded_vault_rls.sql`](supabase/migrations/008_harden_google_embedded_vault_rls.sql) |

---

## Implemented Feature Highlights

- **Daily Check-In ([`MicroCheckInScreen.tsx`](mobile/src/screens/MicroCheckInScreen.tsx)):**
  - Dual modes: **Quick Check (`<60s`)** for rapid daily attestation and **Detailed Log** for full tracking.
  - Nutrition logger featuring 9 food presets, full macro breakdown (calories, protein, carbs, fats), inline portion validation, 1-tap workout and meal undo, and one-tap `Mark All` workout completion.
  - Live hardware pedometer step tracking via `expo-sensors` with manual fallback ([`sensorService.ts`](mobile/src/services/sensorService.ts)), plus Express Micro-Habits backed by `DailyEphemeralLogBuffer`.
- **On-Chain Proof & Wallet ([`l2ContractService.ts`](mobile/src/services/l2ContractService.ts), [`authService.ts`](mobile/src/services/authService.ts)):**
  - Live Arbitrum Sepolia daily proof claiming with multi-RPC failover, gas balance pre-checks, and a demo-mint guard preventing duplicate minting on confirmed live claims.
  - Proof Payload Inspector modal showing exact signed EIP-712 fields before submission, direct Arbiscan Sepolia transaction and contract links, and an optional Community Feed sharing toggle ([`AnonymizedFeedScreen.tsx`](mobile/src/screens/AnonymizedFeedScreen.tsx)).
  - Two-track wallet isolation: non-custodial embedded vault (Google OAuth PKCE or local session with encrypted backup recovery) or external EIP-1193 wallet (`MetaMask` / `WalletConnect v2`) with zero local private key storage.
- **Dashboard & 14-Day Adaptive Cycle ([`DashboardScreen.tsx`](mobile/src/screens/DashboardScreen.tsx), [`adaptivePlanEngine.ts`](mobile/src/services/adaptivePlanEngine.ts)):**
  - Offline deterministic physiology math (Katch-McArdle BMR with Mifflin-St Jeor fallback, TDEE scaling, `1,200 kcal` safety floor) initialized via a 3-step onboarding wizard ([`OnboardingWizardScreen.tsx`](mobile/src/screens/OnboardingWizardScreen.tsx)).
  - Morning weight logging with a 7-day rolling average, 7-day and 14-day consistency cadence views ([`cadenceCalendar.ts`](mobile/src/services/cadenceCalendar.ts)), 48-hour fatigue/recovery mode adaptation (30% target reduction via [`profileEngine.ts`](mobile/src/services/profileEngine.ts)), and bi-weekly calorie adjustment reviews.
  - Reward Perks Vault, local PIN-gated Governance & Contract Inspector ([`governanceStorage.ts`](mobile/src/storage/governanceStorage.ts)), and interactive Spotlight walkthrough.
- **Design System & Accessibility ([`ThemeContext.tsx`](mobile/src/theme/ThemeContext.tsx), [`tokens.ts`](mobile/src/theme/tokens.ts)):**
  - Semantic Light and Dark themes using `Plus Jakarta Sans` for UI copy and `JetBrains Mono` strictly for addresses, hashes, token balances, and numerical metrics.
  - 3-tier button hierarchy, `>=44px` minimum touch targets, and screen-reader accessibility roles and live regions across interactive controls.

---

## Tech Stack

| Layer | Technologies & Verified Versions |
|---|---|
| **Tooling & Testing** | Node.js `>=20.0.0`, npm workspaces, TypeScript `^5.6.3` (strict mode), Vitest `^2.1.4` (`@vitest/coverage-v8` `^2.1.4`) |
| **Mobile & Web Client** | Expo SDK 51 (`expo` `~51.0.28`), React Native `0.74.5`, React `18.2.0`, `react-native-web` `~0.19.10`, `expo-font` `~12.0.10`, `@expo-google-fonts/plus-jakarta-sans` `^0.4.2`, `@expo-google-fonts/jetbrains-mono` `^0.4.1`, `expo-secure-store` `~13.0.2`, `expo-sensors` `~13.0.9`, `expo-auth-session` `~5.5.2`, `@walletconnect/universal-provider` `^2.26.0`, `@supabase/supabase-js` `^2.46.1`, `ethers` `^6.13.4` |
| **Shared Protocol Package** | Zod `^3.23.8`, EIP-712 `WorkoutProof` typed-data spec, zero-egress payload validators |
| **Smart Contracts** | Solidity `0.8.24` on Arbitrum Sepolia (`421614`), Hardhat `^2.22.17`, OpenZeppelin Contracts `^5.1.0`, `ethers` `^6.13.4`, TypeChain `^8.3.2` |
| **Cloud Backend** | Supabase PostgreSQL with Row Level Security (RLS) and 8 SQL migrations (`001`–`008`) |

---

## Quick Start

### Prerequisites

- **Node.js `>=20.0.0`** and **npm**
- **Expo Go (SDK 51)** on iOS or Android for physical-device testing (optional for web or test-suite runs)

> **Windows Note:** Run `git config core.autocrlf input` before checking out the repository so SQL migration LF line-ending checks succeed cleanly on Windows.

### 1. Install Dependencies

```bash
git clone <repository-url>
cd DeHealth
npm ci
```

### 2. Configure Environment Variables

Local unit tests, builds, and offline prototype sessions run without live credentials. To enable live Arbitrum Sepolia claims, WalletConnect, or Supabase cloud sync, copy the templates and populate your own testnet/project values (never commit `.env` files or real private keys):

- **Mobile / Web Client (`mobile/.env` from [`mobile/.env.example`](mobile/.env.example)):**
  - `EXPO_PUBLIC_SUPABASE_URL` — Supabase project URL
  - `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — Supabase publishable key (`EXPO_PUBLIC_SUPABASE_ANON_KEY` is also read as a fallback if empty)
  - `EXPO_PUBLIC_ARBITRUM_SEPOLIA_RPC_URL` — Public Arbitrum Sepolia JSON-RPC URL
  - `EXPO_PUBLIC_REWARD_GATE_ADDRESS` — Deployed `DeHealthRewardGate` address
  - `EXPO_PUBLIC_DHT_TOKEN_ADDRESS` — Deployed `DeHealthToken` (`$DHT`) address
  - `EXPO_PUBLIC_GOVERNANCE_PIN` — Optional local Governance Inspector PIN override (leave blank to prompt on-device)
  - `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` — WalletConnect v2 Project ID
- **Smart Contract Deployment (`.env` at root or `contracts/.env` from [`.env.example`](.env.example)):**
  - `ARBITRUM_SEPOLIA_RPC_URL` — Arbitrum Sepolia JSON-RPC endpoint
  - `DEPLOYER_PRIVATE_KEY` — Testnet-only deployer key funded with Arbitrum Sepolia ETH

### 3. Launch the Mobile / Web Client

```bash
cd mobile
npx expo start -c
```

Scan the QR code with **Expo Go (SDK 51)**, or use `npx expo start --web` to launch in a browser (and `npx expo start --tunnel --clear` when testing on a device outside your local LAN).

### 4. Smart Contracts & Supabase Migrations

- **Contracts:** Compile artifacts with `npm run build:contracts`. Use [`contracts/scripts/deploy.ts`](contracts/scripts/deploy.ts) with Hardhat to deploy `DeHealthToken` and `DeHealthRewardGate` to Arbitrum Sepolia, then copy the deployed addresses into `mobile/.env`.
- **Supabase:** Apply all 8 SQL migrations in `supabase/migrations/` in numeric order (`001_initial_schema.sql` through `008_harden_google_embedded_vault_rls.sql`) to your Supabase PostgreSQL instance.

---

## Verification & Test Suite

Run the full workspace verification gate from the repository root:

```bash
npm run lint && npm run typecheck:tests && npm run build && npm test
```

`npm run build` builds `@dehealth/shared`, `@dehealth/contracts`, and `@dehealth/mobile` in sequence and emits `mobile/dist/` cleanly on fresh checkouts.

### Test Breakdown (`1,093` Total)

| Command | Scope | Verified Count |
|---|---|---:|
| `npm run test:contracts` | Hardhat contract unit, deployment script, and env-loading tests | `17` |
| `npm run test:unit:shared` | Shared Zod zero-egress validators and EIP-712 unit tests | `121` |
| `npm run test:unit:mobile` | Mobile services, encrypted storage, adaptive engine, and screen tests | `866` |
| `npm run test:e2e` | Hardhat end-to-end protocol lifecycle tests across Tiers 1–4 | `89` |
| **`npm test`** | **Full monorepo suite** | **`1,093`** |

Individual check commands from root [`package.json`](package.json):

```bash
npm run lint                 # TypeScript project build check + mobile app typecheck
npm run typecheck:tests      # TypeScript check across shared and mobile test suites
npm run build                # Build shared -> contracts -> mobile (emits mobile/dist/)
npm run test:unit            # Run shared + mobile Vitest suites
```

---

## License

MIT
