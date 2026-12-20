/*
  Offline unit tests for P2SH32 payment support in createTransaction().

  A P2SH32 address (cashaddr version byte 11, locking bytecode OP_HASH256
  <32-byte hash256> OP_EQUAL = aa20<hash>87) can not be converted to a legacy
  base58 address. Before the P2SH32 support, paying such an address threw:

    Expected property "0" of type Buffer(Length: 20), got Buffer(Length: 32)

  All tests here are offline: a public BIP39 test vector mnemonic and fixed,
  fake UTXOs are used. No network calls, no real keys, nothing is broadcast.
  The P2SH32 address fixture is the M12Pool32 registry pool contract address.

  Golden transactions were captured from the unpatched code (P2PKH, P2SH20)
  and from the patched code (P2SH32) with the same mnemonic and UTXOs. The
  P2PKH and P2SH20 paths must stay byte-identical after the P2SH32 fix.
*/

// npm libraries
import assert from 'assert'

// Unit under test (uut)
import Wallet from 'minimal-slp-wallet'

// Public BIP39 test vector mnemonic. Never funded, never use for real funds.
const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const TEST_HD_PATH = "m/44'/145'/0'/0/0"

// P2SH32 cashaddr from the pin-service (version byte 11).
const P2SH32_ADDRESS = 'bitcoincash:pwkte358gcgm9rm62pj6m40wvvt06hky5ljzr68rnjxmsjm6u3yw6gy82cs8e'
const P2SH32_HASH = 'acbcc6874611b28f7a5065add5ee6316fd5ec4a7e421e8e39c8db84b7ae448ed'
const P2SH32_LOCKING_SCRIPT = `aa20${P2SH32_HASH}87`

// P2PKH (hash160 76a04053bda0a88bda5177b86a15c3b29f559873).
const P2PKH_ADDRESS = 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a'
const P2PKH_LOCKING_SCRIPT = '76a91476a04053bda0a88bda5177b86a15c3b29f55987388ac'

// P2SH20 (cashaddr version byte 8, same 20-byte hash).
const P2SH20_ADDRESS = 'bitcoincash:ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq'
const P2SH20_LOCKING_SCRIPT = 'a91476a04053bda0a88bda5177b86a15c3b29f55987387'

// Fixed, fake UTXOs. The tx builder spends the smallest UTXO first.
const FAKE_UTXOS = [
  { tx_hash: 'a'.repeat(64), tx_pos: 0, value: 1000000 },
  { tx_hash: 'b'.repeat(64), tx_pos: 1, value: 500000 }
]

const PAYMENT_SAT = 3329

// Serialized P2SH32 output: value (8 bytes LE) + script length 0x23 + script.
const P2SH32_OUTPUT_HEX = `010d00000000000023${P2SH32_LOCKING_SCRIPT}`

// The dust floor of a P2SH32 output: ((35 + 148) * 3) = 549 sats. A P2SH32
// output quoted at 546 sats is padded to the next 100 sat bound (600).
const QUOTE_SAT = 546

// Golden P2SH32 transaction built by the patched payment path.
const P2SH32_TXID = '42668c21ba90511ce9a7baddf496d423df8d16884d3a58eb1972d712b4d9539b'

// Golden transactions captured from the unpatched code. The P2PKH and P2SH20
// paths must stay byte-identical after the P2SH32 fix.
const GOLDEN_P2PKH_TXID = '1acc5ee4c970e08077c48a863977ab06ace290b7675dcef3ed3ba098d9591fb0'
const GOLDEN_P2PKH_HEX = '0200000001bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb010000006b483045022100a7afcaf4404946d476ac93e02fb5c35dfb794d2f7d5b1fe90df7d414a75c2d48022014627795d5417c927365455ca3607db1a97d7af61e37331b44f8c82afdc9ebd4412102bbe7dbcdf8b2261530a867df7180b17a90b482f74f2736b8a30d3f756e42e217ffffffff03010d0000000000001976a91476a04053bda0a88bda5177b86a15c3b29f55987388acd0070000000000001976a914203b64bfbaa9e58333295b621159ddebc591ecb188ac4b8b0700000000001976a914086a977c7dad32a56996af2ce90a727238d4899888ac00000000'
const GOLDEN_P2SH20_TXID = '0facac6fea1be12cef33556dcf21336610969e6ec66f0ac2bf626b595daf3af0'
const GOLDEN_P2SH20_HEX = '0200000001bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb010000006a47304402204e09657afd19fec3a0117de748c9b525b2ac7437b86c2e8f8acaf3c6c6b64526022039da70366efc51147e8de27dda35357bf88ff50d4f7687cb2601d7280c738348412102bbe7dbcdf8b2261530a867df7180b17a90b482f74f2736b8a30d3f756e42e217ffffffff03010d00000000000017a91476a04053bda0a88bda5177b86a15c3b29f55987387d0070000000000001976a914203b64bfbaa9e58333295b621159ddebc591ecb188ac4b8b0700000000001976a914086a977c7dad32a56996af2ce90a727238d4899888ac00000000'

// Parse the output list out of a raw transaction hex string.
function parseOutputs (hex) {
  const buf = Buffer.from(hex, 'hex')
  let offset = 4 // version

  const readVarInt = () => {
    const first = buf[offset]
    offset += 1
    if (first < 0xfd) return first
    if (first === 0xfd) {
      const value = buf.readUInt16LE(offset)
      offset += 2
      return value
    }
    throw new Error('unsupported varint in test helper')
  }

  const inputCount = readVarInt()
  for (let i = 0; i < inputCount; i++) {
    offset += 32 // txid
    offset += 4 // vout
    const scriptLen = readVarInt()
    offset += scriptLen
    offset += 4 // sequence
  }

  const outputCount = readVarInt()
  const outputs = []
  for (let i = 0; i < outputCount; i++) {
    const value = Number(buf.readBigUInt64LE(offset))
    offset += 8
    const scriptLen = readVarInt()
    const script = buf.subarray(offset, offset + scriptLen).toString('hex')
    offset += scriptLen
    outputs.push({ value, script })
  }

  return outputs
}

// Sum the input values of a raw transaction using the fake UTXO list.
function sumInputValues (hex, utxos = FAKE_UTXOS) {
  const buf = Buffer.from(hex, 'hex')
  const inputCount = buf[4]
  let offset = 5
  let total = 0
  for (let i = 0; i < inputCount; i++) {
    const txHash = buf.subarray(offset, offset + 32).toString('hex')
    offset += 32
    const vout = buf.readUInt32LE(offset)
    offset += 4
    const scriptLen = buf[offset]
    offset += 1 + scriptLen + 4
    const utxo = utxos.find(u => u.tx_hash === txHash && u.tx_pos === vout)
    if (!utxo) throw new Error('test helper could not map input to a fake UTXO')
    total += utxo.value
  }
  return { inputCount, total }
}

function feeOf (hex) {
  const { total } = sumInputValues(hex)
  const outputTotal = parseOutputs(hex).reduce((sum, o) => sum + o.value, 0)
  return total - outputTotal
}

describe('#P2SH32 payments in send-bch', () => {
  // Silence the wallet's informational logs while tests run.
  const originalLog = console.log
  console.log = () => {}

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

  function buildPaymentTransaction (address, amountSat = PAYMENT_SAT) {
    const walletInfo = {
      mnemonic: TEST_MNEMONIC,
      hdPath: TEST_HD_PATH,
      cashAddress: wallet.walletInfo.cashAddress,
      fee: 1.0
    }

    return wallet.sendBch.createTransaction(
      [{ address, amountSat }],
      walletInfo,
      JSON.parse(JSON.stringify(FAKE_UTXOS))
    )
  }

  describe('dependency requirements', () => {
    it('should have P2SH32 support in the bundled @psf/bch-js', () => {
      const hint = 'Missing P2SH32 support. Requires @psf/bch-js >= 7.1.16'
      assert.strictEqual(
        typeof wallet.bchjs.Address.isP2SH32Address,
        'function',
        hint
      )
      assert.strictEqual(
        typeof wallet.bchjs.TransactionBuilder.p2sh32OutputScript,
        'function',
        hint
      )
    })
  })

  describe('address detection', () => {
    it('should decode the P2SH32 test address as version byte 11', () => {
      const decoded = wallet.bchjs.Address._decodeCashAddress(P2SH32_ADDRESS)

      assert.strictEqual(decoded.prefix, 'bitcoincash')
      assert.strictEqual(decoded.type, 'P2SH')
      assert.strictEqual(decoded.hash.length, 32)
      assert.strictEqual(
        Buffer.from(decoded.hash).toString('hex'),
        P2SH32_HASH
      )
    })

    it('should detect P2SH32 addresses only', () => {
      assert.strictEqual(
        wallet.bchjs.Address.isP2SH32Address(P2SH32_ADDRESS),
        true
      )
      assert.strictEqual(
        wallet.bchjs.Address.isP2SH32Address(P2PKH_ADDRESS),
        false
      )
      assert.strictEqual(
        wallet.bchjs.Address.isP2SH32Address(P2SH20_ADDRESS),
        false
      )
      assert.strictEqual(
        wallet.bchjs.Address.isP2SH32Address('not-an-address'),
        false
      )
      assert.strictEqual(
        wallet.bchjs.Address.isP2SH32Address(null),
        false
      )
      assert.strictEqual(
        wallet.bchjs.Address.isP2SH32Address(undefined),
        false
      )
    })

    it('should build the OP_HASH256 <hash256> OP_EQUAL locking script', () => {
      const script = wallet.bchjs.TransactionBuilder.p2sh32OutputScript(
        P2SH32_ADDRESS
      )

      assert.strictEqual(script.toString('hex'), P2SH32_LOCKING_SCRIPT)
      assert.strictEqual(script.length, 35)
      assert.strictEqual(script[0], 0xaa)
      assert.strictEqual(script[1], 0x20)
      assert.strictEqual(script[34], 0x87)

      assert.strictEqual(
        wallet.bchjs.TransactionBuilder.p2sh32OutputScript(P2PKH_ADDRESS),
        null
      )
      assert.strictEqual(
        wallet.bchjs.TransactionBuilder.p2sh32OutputScript(P2SH20_ADDRESS),
        null
      )
      assert.strictEqual(
        wallet.bchjs.TransactionBuilder.p2sh32OutputScript('not-an-address'),
        null
      )
      assert.strictEqual(
        wallet.bchjs.TransactionBuilder.p2sh32OutputScript(null),
        null
      )
    })
  })

  describe('createTransaction()', () => {
    it('should pay a P2SH32 address and match the P2SH32 golden transaction', async () => {
      const tx = await buildPaymentTransaction(P2SH32_ADDRESS)

      assert.strictEqual(tx.txid, P2SH32_TXID)
      assert.ok(tx.hex.includes(P2SH32_OUTPUT_HEX))

      const payout = parseOutputs(tx.hex).find(
        o => o.script === P2SH32_LOCKING_SCRIPT
      )
      assert.ok(payout, 'P2SH32 payout output should be present')
      assert.strictEqual(payout.value, PAYMENT_SAT)
    })

    it('should pad a 546 sat P2SH32 output up to its dust floor', async () => {
      const tx = await buildPaymentTransaction(P2SH32_ADDRESS, QUOTE_SAT)

      const payout = parseOutputs(tx.hex).find(
        o => o.script === P2SH32_LOCKING_SCRIPT
      )
      assert.ok(payout, 'P2SH32 payout output should be present')
      assert.strictEqual(payout.value, 600)
      assert.ok(payout.value - QUOTE_SAT < 100)
    })

    it('should absorb P2SH32 dust padding from change, leaving the fee unchanged', async () => {
      const paddedTx = await buildPaymentTransaction(
        P2SH32_ADDRESS,
        QUOTE_SAT
      )
      const unpaddedTx = await buildPaymentTransaction(
        P2PKH_ADDRESS,
        QUOTE_SAT
      )

      assert.strictEqual(feeOf(paddedTx.hex), feeOf(unpaddedTx.hex))
      assert.ok(feeOf(paddedTx.hex) > 0)
    })

    it('should not pad P2PKH or P2SH20 outputs quoted at 546 sats', async () => {
      const p2pkhTx = await buildPaymentTransaction(P2PKH_ADDRESS, QUOTE_SAT)
      const p2pkhPayout = parseOutputs(p2pkhTx.hex).find(
        o => o.script === P2PKH_LOCKING_SCRIPT
      )
      assert.strictEqual(p2pkhPayout.value, QUOTE_SAT)

      const p2sh20Tx = await buildPaymentTransaction(P2SH20_ADDRESS, QUOTE_SAT)
      const p2sh20Payout = parseOutputs(p2sh20Tx.hex).find(
        o => o.script === P2SH20_LOCKING_SCRIPT
      )
      assert.strictEqual(p2sh20Payout.value, QUOTE_SAT)
    })

    it('should keep P2PKH payments byte-identical to the unpatched code', async () => {
      const tx = await buildPaymentTransaction(P2PKH_ADDRESS)

      assert.strictEqual(tx.txid, GOLDEN_P2PKH_TXID)
      assert.strictEqual(tx.hex, GOLDEN_P2PKH_HEX)
    })

    it('should keep P2SH20 payments byte-identical to the unpatched code', async () => {
      const tx = await buildPaymentTransaction(P2SH20_ADDRESS)

      assert.strictEqual(tx.txid, GOLDEN_P2SH20_TXID)
      assert.strictEqual(tx.hex, GOLDEN_P2SH20_HEX)
    })
  })
})
