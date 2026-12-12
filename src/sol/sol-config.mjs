// Network settings for the server functions. Must match site/sol.json (the pages read that one); a test checks.
// Kept in code because Vercel does not ship the static site folder with functions.
export const SOL_CONFIG = {
  "net": "devnet",
  "rpc": "https://api.devnet.solana.com",
  "proxy": "/api/sol/rpc",
  "explorer": "https://explorer.solana.com",
  "upload": "/api/sol/upload",
  "lut": "CTBUek95kdXhHrqtGbDx8WCAr82cau5NTrgGa6ensFoP",
  "janus": "6CJUynQY2AEJ9WsqJKETXNb2pdQcDW1rHSdyBoQ5jqQL",
  "burn": "7UxHbttyfpkqCrwxwFjrV2eyUmt9Nnoy1H8kBKMUaPE5",
  "treasury": "6CJUynQY2AEJ9WsqJKETXNb2pdQcDW1rHSdyBoQ5jqQL",
  "rewards": "4fxzKCGVDAwvTkk4VSDga8xdocPzJFoyfZCpXVGCfRDS",
  "pot": "9zBRdH4b2526KQinWVw6EkYM7Xa6vDfQgSNf3DbPjgHt",
  "janusMint": "7koV7vULm9jY7266T4JWpLNSRuiWJ2T8mKuaiZrV992z"
};
