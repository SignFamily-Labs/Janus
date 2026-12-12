// esbuild injects this wherever a bundled library uses Node's Buffer as a free global (the Pump.fun SDK does so at load).
export { Buffer } from 'buffer';
