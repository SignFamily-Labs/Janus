// The Pump SDK, loaded so it works on any Node version and in the browser bundle. The SDK ships its ESM build as
// .js in a package not marked as ESM: Node 24 detects that and loads it as ESM, older Node loads the CommonJS build,
// where named imports fail. A namespace import works either way.
import * as P from '@pump-fun/pump-sdk';

const M = P.PUMP_SDK ? P : P.default;
export const { PUMP_SDK, PUMP_PROGRAM_ID, PUMP_AMM_PROGRAM_ID, PUMP_FEE_PROGRAM_ID, OnlinePumpSdk, bondingCurvePda, canonicalPumpPoolPda, canonicalPumpPoolPdaWithQuote, feeSharingConfigPda } = M;
