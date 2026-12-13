// Network settings for the server functions. Must match site/sol.json (a copy of sol.mainnet.json or sol.devnet.json) (the pages read that one); a test checks.
// Kept in code because Vercel does not ship the static site folder with functions.
export const SOL_CONFIG = {
  "net": "mainnet",
  "rpc": "https://api.mainnet-beta.solana.com",
  "proxy": "/api/sol/rpc",
  "explorer": "https://explorer.solana.com",
  "upload": "/api/sol/upload",
  "lut": "AtWRxiq99Wxx6TjgzNB2pKUXLK2ykPCnVDuAEKtpyHEB",
  "janus": "32Di26YKqGry2XArzvoyAQgXH59cvQdX3d3Q4GGNARP5",
  "burn": "CdPt3RhxmgkMa4apph1i4bzjq5eqEp4btEwuHgE9an6J",
  "treasury": "32Di26YKqGry2XArzvoyAQgXH59cvQdX3d3Q4GGNARP5",
  "rewards": "2BamcYdXZz9P7j7mQaWFaf4pN7bRjA3DpGfhhgJMDwJm",
  "pot": "6D4zTsXTvSTsGdQUwwu5aQSJTtbTjq4GtUkx8CmSWiAT",
  "janusMint": null,
  "team": null,
  "holders": "FU8uUQQSUr12FXL3AXYjVyXAYqGR37pGqBvzTMCqkUn2",
  "sideTreasury": "3RLETxbsLZm1mVHs7629QfREwBAQUos35aoXjaae9Eh3"
};
