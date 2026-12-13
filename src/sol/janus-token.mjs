// $JANUS's fee route. $JANUS launches outside Janus (no Janus split), from the team wallet. Right after, the team
// wallet locks its creator fee with the same fee program every Janus coin uses: 100% to the public rewards wallet,
// which the bot splits daily 40 / 35 / 25 (buyback and burn / pot / treasury, burn-lib JANUS_SPLIT).
// Shared by the lock page and the server, so both agree on what "locked" means.
import { PublicKey } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { PUMP_SDK, canonicalPumpPoolPda } from './pump.mjs';

export const POOL_COIN_CREATOR_OFFSET = 211; // pump-amm Pool: 8 disc, bump u8, index u16, creator, base, quote, lp mint, 2 vaults, lp supply u64, then coin_creator

// A sharing config is $JANUS's route when it is locked and pays everything to the rewards wallet.
export function janusTokenRoute(sc, cfg) {
  if (!sc?.adminRevoked || !cfg?.rewards || sc.shareholders?.length !== 1) return false;
  const [x] = sc.shareholders;
  return String(x.address?.toBase58?.() ?? x.address) === cfg.rewards && Number(x.shareBps) === 10000;
}

// The lock: sweep any creator fees still waiting (they go to the creator, as earned so far), make the coin's sharing
// config, and set its one shareholder, the rewards wallet, which also locks it. curve: the decoded bonding curve;
// poolAcc: the canonical pool's account (only for a graduated coin). SOL-paired coins only.
export async function lockIxs({ owner, mint, rewards, curve, poolAcc = null }) {
  const graduated = !!curve.complete;
  if (graduated && !poolAcc) throw new Error('This coin has graduated, but its pool was not found.');
  const pool = graduated ? canonicalPumpPoolPda(mint) : null;
  const ixs = [await PUMP_SDK.sweepCreatorFeeInstruction({ payer: owner, mint, creator: owner, quoteMint: NATIVE_MINT })];
  if (graduated) {
    const coinCreator = new PublicKey(poolAcc.data.subarray(POOL_COIN_CREATOR_OFFSET, POOL_COIN_CREATOR_OFFSET + 32));
    ixs.push(await PUMP_SDK.sweepPoolCreatorFeeInstruction({ payer: owner, mint, coinCreator, quoteMint: NATIVE_MINT }));
  }
  ixs.push(await PUMP_SDK.createFeeSharingConfig({ creator: owner, mint, pool }));
  ixs.push(await PUMP_SDK.updateFeeShares({ authority: owner, mint, currentShareholders: [owner], newShareholders: [{ address: new PublicKey(rewards), shareBps: 10000 }], bondingCurveComplete: graduated }));
  return ixs;
}
