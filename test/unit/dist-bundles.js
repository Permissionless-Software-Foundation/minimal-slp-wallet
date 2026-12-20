/*
  Offline regression tests for the prebuilt dist bundles.

  The published CJS bundle (dist/minimal-slp-wallet.cjs) and the browser IIFE
  bundle (dist/minimal-slp-wallet.min.js) are produced by esbuild. Without
  keepNames, esbuild renames bigi's BigInteger constructor (e.g. BigInteger2).
  typeforce's quacksLike('BigInteger') compares constructor names, so ECDSA
  signing in the bundled artifacts failed with:

    Expected property "1" of type BigInteger, got BigInteger2

  These tests load the CJS bundle, build the same offline transaction as the
  source-build golden in test/unit/p2sh32-payment.js, and assert the txid is
  byte-identical. They also guard the IIFE bundle text for the preserved
  BigInteger constructor name.

  All tests here are offline: a public BIP39 test vector mnemonic and fixed,
  fake UTXOs are used. No network calls, no real keys, nothing is broadcast.
*/

// npm libraries
import assert from 'assert'
import { createRequire } from 'module'
import fs from 'fs'

const require = createRequire(import.meta.url)

// Public BIP39 test vector mnemonic. Never funded, never use for real funds.
const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const TEST_HD_PATH = "m/44'/145'/0'/0/0"

// P2PKH address used by the source-build golden transaction.
const P2PKH_ADDRESS = 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a'

// Fixed, fake UTXOs. The tx builder spends the smallest UTXO first.
const FAKE_UTXOS = [
  { tx_hash: 'a'.repeat(64), tx_pos: 0, value: 1000000 },
  { tx_hash: 'b'.repeat(64), tx_pos: 1, value: 500000 }
]

const PAYMENT_SAT = 3329

// Golden P2PKH txid from test/unit/p2sh32-payment.js (source build).
const GOLDEN_P2PKH_TXID = '1acc5ee4c970e08077c48a863977ab06ace290b7675dcef3ed3ba098d9591fb0'

describe('#dist bundles', () => {
  // Silence the wallet's informational logs while tests run.
  const originalLog = console.log
  console.log = () => {}

  const cjsModule = require('../../dist/minimal-slp-wallet.cjs')
  const Wallet = cjsModule.default || cjsModule

  let wallet

  before(async () => {
    wallet = new Wallet(TEST_MNEMONIC, {
      restURL: 'http://localhost:1/',
      interface: 'rest-api',
      hdPath: TEST_HD_PATH
    })
    await wallet.walletInfoPromise
  })

  after(() => {
    console.log = originalLog
  })

  function buildPaymentTransaction () {
    const walletInfo = {
      mnemonic: TEST_MNEMONIC,
      hdPath: TEST_HD_PATH,
      cashAddress: wallet.walletInfo.cashAddress,
      fee: 1.0
    }

    return wallet.sendBch.createTransaction(
      [{ address: P2PKH_ADDRESS, amountSat: PAYMENT_SAT }],
      walletInfo,
      JSON.parse(JSON.stringify(FAKE_UTXOS))
    )
  }

  it('should sign and build the golden transaction from the CJS bundle', async () => {
    const tx = await buildPaymentTransaction()

    assert.strictEqual(tx.txid, GOLDEN_P2PKH_TXID)
  })

  describe('browser IIFE bundle', () => {
    const minBundle = fs.readFileSync(
      new URL('../../dist/minimal-slp-wallet.min.js', import.meta.url),
      'utf8'
    )

    it('should preserve the BigInteger constructor name', () => {
      // keepNames emits a name assignment like a(Zt,"BigInteger") alongside
      // the mangled identifier. Without it the name is lost entirely.
      assert.ok(
        /,\s*"BigInteger"\s*\)/.test(minBundle),
        'dist/minimal-slp-wallet.min.js is missing the preserved BigInteger constructor name; rebuild with keepNames: true'
      )
    })
  })
})
