import type { EthRescueMode } from './eth/rescue.js';
import { applyChainEnvOverrides, log, optionalEnv } from './utils/config.js';

function parseArgs(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const v = flags[key];
  if (typeof v === 'string') return v;
  // Fallback for Windows PowerShell where npm absorbs --flag into npm_config_* env vars
  const envKey = `npm_config_${key.replace(/-/g, '_')}`;
  const envVal = process.env[envKey];
  return envVal && envVal !== 'true' ? envVal : undefined;
}

function boolFlag(flags: Record<string, string | boolean>, key: string): boolean {
  if (flags[key] === true || flags[key] === 'true') return true;
  const envKey = `npm_config_${key.replace(/-/g, '_')}`;
  return process.env[envKey] === 'true';
}

function printHelp() {
  console.log(`
Penggunaan CLI langsung (atau jalankan "npm start" untuk menu interaktif):

ETHEREUM:
  npm run eth:check -- --address 0x... [--token 0x...]
  npm run eth:rescue -- --mode eth --amount 0.001 [--recipient 0x...] [--dry-run]
  npm run eth:rescue -- --mode erc20 --token 0x... [--amount max] [--dry-run]
  npm run eth:rescue -- --mode erc721 --nft 0x... --token-id 123 [--dry-run]
  npm run eth:rescue -- --mode custom --to 0x... --data 0x... [--gas 250000] [--dry-run]

SOLANA:
  npm run sol:check <Base58>
  npm run sol:rescue -- --mode spl [--mint all|<Mint>] [--close] [--direct-rpc] [--dry-run]
  npm run sol:rescue -- --mode sol [--amount max|0.01] [--direct-rpc] [--dry-run]
  npm run sol:relay -- --amount 1.5 --recipient <Base58> [--mint Es9vMFrz...] [--direct-rpc] [--dry-run]
  npx tsx src/cli.ts sol lock-ata [--mint EPjFWdd5...] [--new-owner <Base58>] [--dry-run]
  npx tsx src/cli.ts sol claim-locked [--mint EPjFWdd5...] [--recipient <Base58>] [--close] [--dry-run]

TRON:
  npm run trx:check T... [--token TR7NHq...]
  npm run trx:rescue -- [--token TR7NHq...] [--amount max] [--delegate-energy 3000] [--dry-run]
  npm run trx:relay -- --amount 4 [--recipient T...] [--activate-first] [--dry-run]
  npm run trx:watch -- --recipient T... [--min 0.5] [--interval 250] [--once] [--dry-run]
  npx tsx src/cli.ts trx watch-usdt [--recipient T...] [--min 1] [--fund-trx 7.5] [--dry-run]
  npx tsx src/cli.ts trx relay-usdt --amount 1.1 --recipient T... [--dry-run]

MULTI-WALLET / MULTI-ENV (opsional di semua perintah):
  npx tsx src/cli.ts env check [--env .env.lain]
  ... --env .env.taked
  ... --victim-profile TAKED --sponsor-profile TSVKY
`);
}

async function checkAllEnvConfig() {
  log.title('CEK KONFIGURASI .ENV SEMUA CHAIN (ETH + SOL + TRX)');

  const { privateKeyToAccount } = await import('viem/accounts');
  const { normalizeHexKey } = await import('./utils/config.js');
  const { parseSolKeypair } = await import('./sol/rescue.js');
  const { TronWeb } = await import('tronweb');

  const safePub = (chain: 'ETH' | 'SOL' | 'TRX', raw: string): string => {
    const val = raw.trim();
    if (!val) return '(kosong)';
    try {
      if (chain === 'ETH') {
        return privateKeyToAccount(normalizeHexKey(val, 'ETH')).address;
      }
      if (chain === 'SOL') {
        return parseSolKeypair(val, 'SOL').publicKey.toBase58();
      }
      const clean = val.replace(/^0x/i, '');
      return String(TronWeb.address.fromPrivateKey(clean));
    } catch (e: any) {
      return `INVALID (${e?.message ?? e})`;
    }
  };

  for (const chain of ['ETH', 'SOL', 'TRX'] as const) {
    console.log(`\n[${chain}]`);
    console.log(`  Sponsor (default)   : ${safePub(chain, optionalEnv(`${chain}_SPONSOR_PRIVATE_KEY`))}`);
    console.log(`  Victim  (default)   : ${safePub(chain, optionalEnv(`${chain}_VICTIM_PRIVATE_KEY`))}`);
    console.log(`  Safe Recipient      : ${optionalEnv(`${chain}_SAFE_RECIPIENT`) || '(kosong)'}`);
    if (chain === 'TRX') {
      console.log(`  Full Host           : ${optionalEnv('TRX_FULL_HOST', 'https://tron-rpc.publicnode.com')}`);
      console.log(`  Trongrid API Key    : ${optionalEnv('TRX_TRONGRID_API_KEY') ? 'TERISI' : '(kosong)'}`);
    }

    const extraKeys = Object.keys(process.env)
      .filter(
        (k) =>
          (k.startsWith(`${chain}_VICTIM_PRIVATE_KEY_`) ||
            k.startsWith(`${chain}_SPONSOR_PRIVATE_KEY_`)) &&
          process.env[k]?.trim()
      )
      .sort();

    for (const k of extraKeys) {
      console.log(`  Profil ${k}: ${safePub(chain, process.env[k] ?? '')}`);
    }
  }
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [chain, action, extraPositional] = positional;

  if (!chain || !action || boolFlag(flags, 'help')) {
    printHelp();
    return;
  }

  const envOpts = {
    envFile: strFlag(flags, 'env'),
    victimProfile: strFlag(flags, 'victim-profile'),
    sponsorProfile: strFlag(flags, 'sponsor-profile'),
    victimKey: strFlag(flags, 'victim-key'),
    sponsorKey: strFlag(flags, 'sponsor-key'),
  };

  if (chain === 'env' && action === 'check') {
    if (envOpts.envFile) {
      const { loadEnvFile } = await import('./utils/config.js');
      loadEnvFile(envOpts.envFile);
    }
    await checkAllEnvConfig();
    return;
  }

  if (chain === 'eth' || chain === 'sol' || chain === 'trx') {
    applyChainEnvOverrides(chain, envOpts);
  }

  if (chain === 'eth' && action === 'check') {
    const { checkEthWallet } = await import('./eth/rescue.js');
    await checkEthWallet(strFlag(flags, 'address') ?? extraPositional, strFlag(flags, 'token'));
    return;
  }

  if (chain === 'eth' && action === 'rescue') {
    const { runEthRescue } = await import('./eth/rescue.js');
    const mode = (strFlag(flags, 'mode') ?? 'eth') as EthRescueMode;
    await runEthRescue({
      mode,
      recipient: strFlag(flags, 'recipient'),
      ethAmount: strFlag(flags, 'amount'),
      useExistingEth: boolFlag(flags, 'use-existing-eth'),
      tokenAddress: strFlag(flags, 'token'),
      tokenAmount: strFlag(flags, 'amount'),
      nftAddress: strFlag(flags, 'nft'),
      tokenId: strFlag(flags, 'token-id'),
      customTo: strFlag(flags, 'to'),
      customData: strFlag(flags, 'data'),
      customValueEth: strFlag(flags, 'value'),
      customGasLimit: strFlag(flags, 'gas'),
      followUpTokenAddress: strFlag(flags, 'followup-token'),
      followUpTokenAmount: strFlag(flags, 'followup-amount'),
      forceRevoke7702: boolFlag(flags, 'force-revoke'),
      priorityFeeGwei: strFlag(flags, 'priority-gwei'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'sol' && action === 'check') {
    const { checkSolWallet } = await import('./sol/rescue.js');
    await checkSolWallet(strFlag(flags, 'address') ?? extraPositional);
    return;
  }

  if (chain === 'sol' && action === 'rescue') {
    const { runSolRescue } = await import('./sol/rescue.js');
    const mode = (strFlag(flags, 'mode') ?? 'spl') as 'spl' | 'sol';
    await runSolRescue({
      mode,
      recipient: strFlag(flags, 'recipient'),
      mintAddress: strFlag(flags, 'mint') ?? 'all',
      closeTokenAccounts: boolFlag(flags, 'close'),
      solAmount: strFlag(flags, 'amount') ?? 'max',
      useDirectRpc: boolFlag(flags, 'direct-rpc'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'sol' && action === 'relay') {
    const { runSolRelay } = await import('./sol/rescue.js');
    await runSolRelay({
      recipient: strFlag(flags, 'recipient'),
      mintAddress: strFlag(flags, 'mint'),
      amount: strFlag(flags, 'amount') ?? '1',
      closeVictimAta: !boolFlag(flags, 'no-close'),
      useDirectRpc: boolFlag(flags, 'direct-rpc'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'sol' && action === 'lock-ata') {
    const { runSolLockAta } = await import('./sol/rescue.js');
    await runSolLockAta({
      mintAddress: strFlag(flags, 'mint'),
      newOwner: strFlag(flags, 'new-owner'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'sol' && action === 'claim-locked') {
    const { runSolClaimLocked } = await import('./sol/rescue.js');
    await runSolClaimLocked({
      victimAddress: strFlag(flags, 'victim'),
      mintAddress: strFlag(flags, 'mint'),
      recipient: strFlag(flags, 'recipient'),
      closeAfterClaim: boolFlag(flags, 'close'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'trx' && action === 'check') {
    const { checkTrxWallet } = await import('./trx/rescue.js');
    await checkTrxWallet(strFlag(flags, 'address') ?? extraPositional, strFlag(flags, 'token'));
    return;
  }

  if (chain === 'trx' && action === 'rescue') {
    const { runTrxRescue } = await import('./trx/rescue.js');
    await runTrxRescue({
      tokenAddress: strFlag(flags, 'token'),
      recipient: strFlag(flags, 'recipient'),
      amount: strFlag(flags, 'amount') ?? 'max',
      delegateEnergyTrx: Number(strFlag(flags, 'delegate-energy') ?? '0'),
      delegateBandwidthTrx: Number(strFlag(flags, 'delegate-bandwidth') ?? '0'),
      autoReclaimResources: !boolFlag(flags, 'no-reclaim'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'trx' && action === 'relay') {
    const { runTrxRelay } = await import('./trx/rescue.js');
    await runTrxRelay({
      recipient: strFlag(flags, 'recipient'),
      amountTrx: Number(strFlag(flags, 'amount') ?? '4'),
      activateRecipientFirst: boolFlag(flags, 'activate-first'),
      burstIntervalMs: Number(strFlag(flags, 'interval') ?? '150'),
      burstDurationMs: Number(strFlag(flags, 'duration') ?? '9000'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'trx' && action === 'watch') {
    const { runTrxWatcher } = await import('./trx/rescue.js');
    await runTrxWatcher({
      recipient: strFlag(flags, 'recipient'),
      minTrx: Number(strFlag(flags, 'min') ?? '0.5'),
      pollIntervalMs: Number(strFlag(flags, 'interval') ?? '250'),
      stopAfterFirst: boolFlag(flags, 'once'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'trx' && action === 'watch-usdt') {
    const { runTrxWatchUsdt } = await import('./trx/rescue.js');
    await runTrxWatchUsdt({
      recipient: strFlag(flags, 'recipient'),
      tokenAddress: strFlag(flags, 'token'),
      minToken: Number(strFlag(flags, 'min') ?? '1'),
      fundTrxOverride: strFlag(flags, 'fund-trx')
        ? Number(strFlag(flags, 'fund-trx'))
        : undefined,
      pollIntervalMs: Number(strFlag(flags, 'interval') ?? '300'),
      maxAttempts: Number(strFlag(flags, 'max-attempts') ?? '2'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  if (chain === 'trx' && action === 'relay-usdt') {
    const { runTrxRelayUsdt } = await import('./trx/rescue.js');
    await runTrxRelayUsdt({
      recipient: strFlag(flags, 'recipient'),
      tokenAddress: strFlag(flags, 'token'),
      amountToken: Number(strFlag(flags, 'amount') ?? '1.1'),
      forceWithoutEnergy: boolFlag(flags, 'force'),
      dryRun: boolFlag(flags, 'dry-run'),
    });
    return;
  }

  printHelp();
}

main().catch((err) => {
  log.err(err?.message ?? String(err));
  process.exit(1);
});
