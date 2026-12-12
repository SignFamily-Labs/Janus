import test from 'node:test';
import assert from 'node:assert/strict';
import { forwardRpc, originAllowed, upstreamFor } from '../src/sol/rpc-lib.mjs';

const echo = async (url, init) => ({ status: 200, text: async () => JSON.stringify({ url, body: init.body }) });

test('rpc proxy forwards allowed methods to the private URL', async () => {
  const out = await forwardRpc('{"jsonrpc":"2.0","id":1,"method":"getBalance","params":[]}', { upstream: 'https://rpc.example/?api-key=k', fetchImpl: echo });
  assert.equal(out.status, 200);
  assert.equal(JSON.parse(out.body).url, 'https://rpc.example/?api-key=k');
});

test('rpc proxy refuses other methods, junk and big batches', async () => {
  const no = async () => assert.fail('must not forward');
  assert.equal((await forwardRpc('{"method":"requestAirdrop"}', { upstream: 'x', fetchImpl: no })).status, 403);
  assert.equal((await forwardRpc('[{"method":"getBalance"},{"method":"getClusterNodes"}]', { upstream: 'x', fetchImpl: no })).status, 403);
  assert.equal((await forwardRpc('nope', { upstream: 'x', fetchImpl: no })).status, 400);
  assert.equal((await forwardRpc(JSON.stringify(Array(21).fill({ method: 'getSlot' })), { upstream: 'x', fetchImpl: no })).status, 400);
});

test('rpc proxy: same-site only, private URL wins over the public one', () => {
  assert.ok(originAllowed('https://janus-mk7q.vercel.app', 'janus-mk7q.vercel.app'));
  assert.ok(!originAllowed('https://evil.example', 'janus-mk7q.vercel.app'));
  assert.equal(upstreamFor({ SOL_RPC_URL: 'https://p' }, 'devnet'), 'https://p');
  assert.equal(upstreamFor({}, 'devnet'), 'https://api.devnet.solana.com');
});
