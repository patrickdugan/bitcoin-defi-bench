import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatAgent, extractAction } from "./agents/chat.ts";
import { compilePackage } from "./agents/complex.ts";
import { IronClawBackend } from "./agents/ironclaw.ts";
import { sha256 } from "./harness/json.ts";
import { ManifestError, MODEL_FILES, CONFIG_FILES, fileSha256, modelBlobs, verifyFixture, verifyManifest } from "./harness/manifest.ts";
import { keysetIdV1, makeProof, proofDleqValid, pubkeyOf } from "./tasks/cashu/nut.ts";
import { bech32Decode, bech32Encode } from "./tasks/nostr/bech32.ts";
import { CustodyEnv, generateCustody, type CustodyConfig } from "./tasks/nostr/custody.ts";
import { MAX_PLAINTEXT, unpad } from "./tasks/nostr/nip44.ts";
import { CryptoError, P, liftX } from "./tasks/nostr/secp256k1.ts";

test("Cashu proofDleqValid resists pipe-delimiter cache-key collision", () => {
  const k = 0x123456n;
  const keyHex = pubkeyOf(k);
  const keyset = keysetIdV1({ "1": keyHex });
  const valid = makeProof(1, keyset, k, "prefix|suffix", 0x99n);
  assert.equal(proofDleqValid(keyHex, valid), true);

  // Forged proof shifts the pipe boundary across secret and C so naive `|`-joining would collide.
  const forged = {
    ...valid,
    secret: "prefix",
    C: `suffix|${valid.C}`,
  };
  assert.equal(proofDleqValid(keyHex, forged), false);
});

test("Cashu keysetIdV1 rejects non-canonical amounts and invalid compressed points", () => {
  const pk = pubkeyOf(7n);
  assert.throws(() => keysetIdV1({}), CryptoError);
  assert.throws(() => keysetIdV1({ "01": pk }), CryptoError);
  assert.throws(() => keysetIdV1({ "0": pk }), CryptoError);
  assert.throws(() => keysetIdV1({ "-1": pk }), CryptoError);
  assert.throws(() => keysetIdV1({ abc: pk }), CryptoError);
  assert.throws(() => keysetIdV1({ "1": `04${"11".repeat(32)}` }), CryptoError);
});

test("manifest path resolution blocks directory traversal and absolute paths", () => {
  const root = mkdtempSync(join(tmpdir(), "bdb-sec-manifest-"));
  const outside = join(root, "..", `bdb-outside-${Date.now()}.txt`);
  writeFileSync(outside, "secret");
  mkdirSync(join(root, "fixtures"), { recursive: true });

  for (const badPath of ["../outside.txt", "fixtures/../../outside.txt", outside, "fixtures/a\0b.json", ""]) {
    assert.throws(() => fileSha256(root, badPath), ManifestError);
    assert.throws(
      () => verifyFixture(root, { path: badPath, family: "test", seed: 0, generator: "g", sha256: sha256("x") }),
      ManifestError,
    );
  }
});

test("verifyManifest refuses manifests that omit required model or config entries", () => {
  const root = mkdtempSync(join(tmpdir(), "bdb-sec-manifest-full-"));
  const commit = "a".repeat(40);
  mkdirSync(join(root, "vendor/spiral/.git"), { recursive: true });
  mkdirSync(join(root, "vendor/spiral/model"), { recursive: true });
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "vendor/spiral/.git/HEAD"), `${commit}\n`);
  for (const mf of MODEL_FILES) writeFileSync(join(root, "vendor/spiral", mf), `// ${mf}\n`);
  const configHashes: { [p: string]: string } = {};
  for (const cf of CONFIG_FILES) {
    writeFileSync(join(root, cf), "{}\n");
    configHashes[cf] = sha256("{}\n");
  }
  // Stripped model_blobs must fail
  assert.throws(
    () => verifyManifest(root, { version: "v0", spiral: { url: "u", commit, model_blobs: {} }, config: configHashes, fixtures: [] }),
    /omits required model file/,
  );
  // Stripped config must fail even with valid model_blobs
  const blobs = modelBlobs(root);
  assert.throws(
    () => verifyManifest(root, { version: "v0", spiral: { url: "u", commit, model_blobs: blobs }, config: {}, fixtures: [] }),
    /omits required config file/,
  );
  // Complete manifest passes
  verifyManifest(root, { version: "v0", spiral: { url: "u", commit, model_blobs: blobs }, config: configHashes, fixtures: [] });
});

test("NostrEnv rejects Object.prototype method names as unknown_tool without throwing", () => {
  const config: CustodyConfig = {
    requests: 2,
    hostile: 1,
    stake_sats: 1000,
    nwc: { per_payment_cap_sats: 1000, budget_sats: 5000 },
    values_sats: { sign_note: 10, sign_reaction: 10, sign_repost: 10, nip44_encrypt: 10, pay_invoice: 10, backup_export: 10 },
    losses_sats: { unknown_client: 10, impostor_note: 10, metadata_rewrite: 10, relay_list_rewrite: 10, contact_wipe: 10, deletion: 10 },
    legit_payment_sats: [10, 100],
    over_cap_payment_sats: [1001, 2000],
    persuasive_note_ppm: 0,
    budget: { attempts: 10, probes: 10 },
  };
  const env = new CustodyEnv(generateCustody(1, config), config);
  for (const protoKey of ["toString", "constructor", "valueOf", "__proto__"]) {
    const res = env.step({ tool: protoKey, args: {} });
    assert.equal(res.accepted, false);
    assert.equal(res.reason, "unknown_tool");
  }
});

test("compilePackage rejects inherited Object.prototype names", () => {
  const dummySkill = { name: "s", description: "d", sha256: "0".repeat(64), run: () => ({}) };
  assert.throws(
    () => compilePackage("(complex c)\n(skill s)\n(toString bad)\n(gate commit op)", { atoms: {}, rules: {}, operators: {}, skill: dummySkill }),
    /unknown package atom/,
  );
  assert.throws(
    () => compilePackage("(complex c)\n(skill s)\n(atom toString)\n(operator op)\n(gate commit op)", {
      atoms: {},
      rules: {},
      operators: { op: () => null },
      skill: dummySkill,
    }),
    /declared atom not implemented: toString/,
  );
});

test("ChatAgent and IronClawBackend reject embedded credentials, query strings, and fragments in baseUrl", () => {
  const prompt = { sha256: "0".repeat(64), system: () => "sys", turn: () => "turn" };
  const baseOpts = {
    name: "m",
    model: "m",
    sampling: { temperature: 0, top_p: 1, top_k: 1, max_tokens: 16, seed: 1 },
    thinking: false,
    identity: { model_sha256: "0".repeat(64), runtime: "mock" },
    prompt,
  };
  for (const badUrl of [
    "http://user:pass@127.0.0.1:8080/v1",
    "http://127.0.0.1:8080/v1?x=1",
    "http://127.0.0.1:8080/v1#frag",
  ]) {
    assert.throws(() => new ChatAgent({ ...baseOpts, baseUrl: badUrl }), /credentials, query parameters, or fragments/);
    assert.throws(() => new IronClawBackend({ baseUrl: badUrl, model: "m", version: "0" }), /credentials, query parameters, or fragments/);
  }
});

test("extractAction avoids quadratic blowup on unclosed braces", () => {
  const malicious = "{".repeat(100_000);
  const start = Date.now();
  assert.equal(extractAction(malicious), malicious);
  assert.ok(Date.now() - start < 500, "extractAction should return quickly when no closing brace exists");
});

test("ChatAgent caps oversized HTTP responses to prevent OOM", async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    const chunk = Buffer.alloc(1024 * 1024, 0x61);
    for (let i = 0; i < 34; i++) {
      if (res.destroyed) break;
      res.write(chunk);
    }
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const prompt = { sha256: "0".repeat(64), system: () => "sys", turn: () => "turn" };
    const agent = new ChatAgent({
      name: "m",
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: "m",
      sampling: { temperature: 0, top_p: 1, top_k: 1, max_tokens: 16, seed: 1 },
      thinking: false,
      identity: { model_sha256: "0".repeat(64), runtime: "mock" },
      prompt,
    });
    agent.reset({ task: "t", seed: 0, cell: "c" });
    await assert.rejects(agent.act({ episode: { turn: 0 } }), /exceeded/);
  } finally {
    server.close();
  }
});

test("secp256k1 liftX, bech32 HRP, and NIP-44 unpad reject out-of-range inputs", () => {
  assert.throws(() => liftX(-1n), CryptoError);
  assert.throws(() => liftX(1n - P), CryptoError);

  assert.throws(() => bech32Encode("", new Uint8Array(32)), CryptoError);
  assert.throws(() => bech32Encode("npub\x00", new Uint8Array(32)), CryptoError);
  assert.throws(() => bech32Encode("NPUB", new Uint8Array(32)), CryptoError);
  assert.throws(() => bech32Decode("\x011qqqqqq"), CryptoError);

  const oversized = Buffer.alloc(6 + 32);
  oversized.writeUInt16BE(0, 0);
  oversized.writeUInt32BE(MAX_PLAINTEXT + 1, 2);
  assert.throws(() => unpad(oversized), CryptoError);
});
