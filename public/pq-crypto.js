/* Parlor Post-Quantum Transport Module
 * Implements NIST FIPS 203 ML-KEM-768 Encaps + HKDF-SHA-256 + AES-256-GCM
 * Zero external dependencies. Uses SubtleCrypto when available with pure-JS
 * SHA-256 / HKDF-SHA-256 / AES-256-GCM fallback for plain-HTTP LAN/Tailscale IPs.
 */
(function (root) {
  'use strict';

  const gCrypto = root.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
  function randBytes(n) {
    const out = new Uint8Array(n);
    gCrypto.getRandomValues(out);
    return out;
  }

  function toB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
  }
  function fromB64(b64) {
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  function concatBytes(...arrs) {
    let total = 0;
    for (const a of arrs) total += a.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrs) { out.set(a, off); off += a.length; }
    return out;
  }
  const textEnc = new TextEncoder();
  const textDec = new TextDecoder();

  // ==================== Keccak-f[1600] (FIPS 202) ====================
  const M64 = 0xffffffffffffffffn;
  const RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
  ];
  const RHO = [
    0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39,
    41, 45, 15, 21, 8, 18, 2, 61, 56, 14,
  ];
  const PI = [
    0, 10, 20, 5, 15, 16, 1, 11, 21, 6, 7, 17, 2, 12, 22,
    23, 8, 18, 3, 13, 14, 24, 9, 19, 4,
  ];
  const rotl64 = (x, s) => s === 0 ? x : ((x << BigInt(s)) | (x >> BigInt(64 - s))) & M64;

  function keccakF(st) {
    const C = new Array(5);
    const D = new Array(5);
    const B = new Array(25);
    for (let round = 0; round < 24; round++) {
      for (let x = 0; x < 5; x++) C[x] = st[x] ^ st[x + 5] ^ st[x + 10] ^ st[x + 15] ^ st[x + 20];
      for (let x = 0; x < 5; x++) D[x] = C[(x + 4) % 5] ^ rotl64(C[(x + 1) % 5], 1);
      for (let i = 0; i < 25; i++) st[i] ^= D[i % 5];
      for (let i = 0; i < 25; i++) B[PI[i]] = rotl64(st[i], RHO[i]);
      for (let y = 0; y < 25; y += 5) {
        for (let x = 0; x < 5; x++) st[y + x] = B[y + x] ^ ((~B[y + ((x + 1) % 5)] & M64) & B[y + ((x + 2) % 5)]);
      }
      st[0] ^= RC[round];
    }
  }

  function sponge(input, rate, padByte, outLen) {
    const st = new Array(25).fill(0n);
    const blk = new Uint8Array(rate);
    let pos = 0;
    for (let i = 0; i < input.length; i++) {
      blk[pos++] = input[i];
      if (pos === rate) {
        for (let w = 0; w < rate; w += 8) {
          let v = 0n;
          for (let b = 0; b < 8; b++) v |= BigInt(blk[w + b]) << BigInt(b * 8);
          st[w >> 3] ^= v;
        }
        keccakF(st);
        pos = 0;
      }
    }
    blk.fill(0, pos);
    blk[pos] ^= padByte;
    blk[rate - 1] ^= 0x80;
    for (let w = 0; w < rate; w += 8) {
      let v = 0n;
      for (let b = 0; b < 8; b++) v |= BigInt(blk[w + b]) << BigInt(b * 8);
      st[w >> 3] ^= v;
    }
    keccakF(st);
    const out = new Uint8Array(outLen);
    let outPos = 0;
    while (outPos < outLen) {
      for (let w = 0; w < rate && outPos < outLen; w += 8) {
        let v = st[w >> 3];
        for (let b = 0; b < 8 && outPos < outLen; b++) {
          out[outPos++] = Number((v >> BigInt(b * 8)) & 0xffn);
        }
      }
      if (outPos < outLen) keccakF(st);
    }
    return out;
  }

  const sha3_256 = (m) => sponge(m, 136, 0x06, 32);
  const sha3_512 = (m) => sponge(m, 72, 0x06, 64);
  const shake128 = (m, len) => sponge(m, 168, 0x1f, len);
  const shake256 = (m, len) => sponge(m, 136, 0x1f, len);

  // ==================== ML-KEM-768 (NIST FIPS 203) ====================
  const Q = 3329;
  const N = 256;
  const K = 3;
  const DU = 10;
  const DV = 4;
  const ETA1 = 2;
  const ETA2 = 2;

  function modQ(x) {
    const r = x % Q;
    return r < 0 ? r + Q : r;
  }
  function bitRev7(x) {
    let r = 0;
    for (let i = 0; i < 7; i++) r = (r << 1) | ((x >> i) & 1);
    return r;
  }
  function modPow(base, exp, mod) {
    let res = 1;
    let b = base % mod;
    let e = exp;
    while (e > 0) {
      if (e & 1) res = (res * b) % mod;
      b = (b * b) % mod;
      e >>= 1;
    }
    return res;
  }
  const ZETAS = new Int32Array(128);
  const GAMMAS = new Int32Array(128);
  for (let i = 0; i < 128; i++) {
    const br = bitRev7(i);
    ZETAS[i] = modPow(17, br, Q);
    GAMMAS[i] = modPow(17, 2 * br + 1, Q);
  }

  function ntt(f) {
    const a = Int32Array.from(f);
    let i = 1;
    for (let len = 128; len >= 2; len >>= 1) {
      for (let start = 0; start < 256; start += 2 * len) {
        const zeta = ZETAS[i++];
        for (let j = start; j < start + len; j++) {
          const t = (zeta * a[j + len]) % Q;
          a[j + len] = modQ(a[j] - t);
          a[j] = modQ(a[j] + t);
        }
      }
    }
    return a;
  }

  function invNtt(f) {
    const a = Int32Array.from(f);
    let i = 127;
    for (let len = 2; len <= 128; len <<= 1) {
      for (let start = 0; start < 256; start += 2 * len) {
        const zeta = ZETAS[i--];
        for (let j = start; j < start + len; j++) {
          const t = a[j];
          a[j] = modQ(t + a[j + len]);
          a[j + len] = (zeta * modQ(a[j + len] - t)) % Q;
        }
      }
    }
    for (let j = 0; j < 256; j++) a[j] = (a[j] * 3303) % Q;
    return a;
  }

  function mulNtts(f, g) {
    const h = new Int32Array(N);
    for (let i = 0; i < 128; i++) {
      const a0 = f[2 * i], a1 = f[2 * i + 1];
      const b0 = g[2 * i], b1 = g[2 * i + 1];
      const gm = GAMMAS[i];
      h[2 * i] = (a0 * b0 + ((a1 * b1) % Q) * gm) % Q;
      h[2 * i + 1] = (a0 * b1 + a1 * b0) % Q;
    }
    return h;
  }

  function addPoly(a, b) {
    const out = new Int32Array(N);
    for (let i = 0; i < N; i++) out[i] = (a[i] + b[i]) % Q;
    return out;
  }

  function sampleNTT(rho, iByte, jByte) {
    // FIPS 203 Alg 7: stream = XOF(rho || j || i) -> note caller passes (rho, col, row)
    const stream = shake128(concatBytes(rho, new Uint8Array([iByte, jByte])), 672);
    const a = new Int32Array(N);
    let idx = 0, pos = 0;
    while (idx < N) {
      if (pos + 3 > stream.length) {
        // Extremely rare fallback: draw more bytes
        const extra = shake128(concatBytes(rho, new Uint8Array([iByte, jByte])), stream.length + 168);
        return sampleNTTFromStream(extra);
      }
      const d1 = stream[pos] | ((stream[pos + 1] & 0x0f) << 8);
      const d2 = (stream[pos + 1] >> 4) | (stream[pos + 2] << 4);
      pos += 3;
      if (d1 < Q) a[idx++] = d1;
      if (d2 < Q && idx < N) a[idx++] = d2;
    }
    return a;
  }
  function sampleNTTFromStream(stream) {
    const a = new Int32Array(N);
    let idx = 0, pos = 0;
    while (idx < N && pos + 3 <= stream.length) {
      const d1 = stream[pos] | ((stream[pos + 1] & 0x0f) << 8);
      const d2 = (stream[pos + 1] >> 4) | (stream[pos + 2] << 4);
      pos += 3;
      if (d1 < Q) a[idx++] = d1;
      if (d2 < Q && idx < N) a[idx++] = d2;
    }
    return a;
  }

  function sampleCBD(bytes, eta) {
    const f = new Int32Array(N);
    for (let i = 0; i < N; i++) {
      let x = 0, y = 0;
      for (let j = 0; j < eta; j++) {
        const bitIdxX = 2 * i * eta + j;
        const bitIdxY = 2 * i * eta + eta + j;
        x += (bytes[bitIdxX >> 3] >> (bitIdxX & 7)) & 1;
        y += (bytes[bitIdxY >> 3] >> (bitIdxY & 7)) & 1;
      }
      f[i] = modQ(x - y);
    }
    return f;
  }

  function prf(eta, s, b) {
    return shake256(concatBytes(s, new Uint8Array([b])), 64 * eta);
  }

  function byteEncode(f, d) {
    const out = new Uint8Array(32 * d);
    let bitPos = 0;
    for (let i = 0; i < N; i++) {
      let a = f[i] & ((1 << d) - 1);
      for (let j = 0; j < d; j++) {
        if ((a >> j) & 1) out[bitPos >> 3] |= (1 << (bitPos & 7));
        bitPos++;
      }
    }
    return out;
  }

  function byteDecode(bytes, d) {
    const f = new Int32Array(N);
    const mask = d === 12 ? 0xfff : ((1 << d) - 1);
    let bitPos = 0;
    for (let i = 0; i < N; i++) {
      let v = 0;
      for (let j = 0; j < d; j++) {
        v |= ((bytes[bitPos >> 3] >> (bitPos & 7)) & 1) << j;
        bitPos++;
      }
      f[i] = d === 12 ? (v % Q) : (v & mask);
    }
    return f;
  }

  function compressPoly(f, d) {
    const out = new Int32Array(N);
    const mask = (1 << d) - 1;
    for (let i = 0; i < N; i++) {
      out[i] = Math.floor(((modQ(f[i]) << d) + 1664) / Q) & mask;
    }
    return out;
  }

  function mlkem768Encaps(ek, mOverride = null) {
    if (ek.length !== 1184) throw new Error('Invalid ML-KEM-768 public key length');
    const m = mOverride ? new Uint8Array(mOverride) : randBytes(32);
    const ekHash = sha3_256(ek);
    const gr = sha3_512(concatBytes(m, ekHash));
    const Kss = gr.subarray(0, 32);
    const rSeed = gr.subarray(32, 64);

    // K-PKE.Encrypt (FIPS 203 Alg 14)
    const tHat = new Array(K);
    for (let i = 0; i < K; i++) tHat[i] = byteDecode(ek.subarray(i * 384, (i + 1) * 384), 12);
    const rho = ek.subarray(1152, 1184);

    let ctr = 0;
    const rHat = new Array(K);
    for (let i = 0; i < K; i++) rHat[i] = ntt(sampleCBD(prf(ETA1, rSeed, ctr++), ETA1));
    const e1 = new Array(K);
    for (let i = 0; i < K; i++) e1[i] = sampleCBD(prf(ETA2, rSeed, ctr++), ETA2);
    const e2 = sampleCBD(prf(ETA2, rSeed, ctr++), ETA2);

    // u[i] = INTT(sum_j A^T[i][j] * rHat[j]) + e1[i]; A[j][i] = SampleNTT(rho, i, j)
    const c1Parts = new Array(K);
    for (let i = 0; i < K; i++) {
      let acc = new Int32Array(N);
      for (let j = 0; j < K; j++) {
        acc = addPoly(acc, mulNtts(sampleNTT(rho, i, j), rHat[j]));
      }
      const u = addPoly(invNtt(acc), e1[i]);
      c1Parts[i] = byteEncode(compressPoly(u, DU), DU);
    }

    // v = INTT(tHat^T * rHat) + e2 + Decompress_1(ByteDecode_1(m))
    let vacc = new Int32Array(N);
    for (let j = 0; j < K; j++) vacc = addPoly(vacc, mulNtts(tHat[j], rHat[j]));
    const mu = byteDecode(m, 1);
    for (let i = 0; i < N; i++) mu[i] = mu[i] ? 1665 : 0;
    const v = addPoly(addPoly(invNtt(vacc), e2), mu);
    const c2 = byteEncode(compressPoly(v, DV), DV);

    return {
      ciphertext: concatBytes(...c1Parts, c2), // 1088 bytes
      sharedSecret: new Uint8Array(Kss),       // 32 bytes
    };
  }

  // ==================== Pure-JS SHA-256 & HMAC & HKDF (HTTP fallback) ====================
  const K256 = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  function sha256(msg) {
    const bitLen = msg.length * 8;
    const padLen = ((55 - (msg.length % 64)) + 64) % 64;
    const buf = new Uint8Array(msg.length + 1 + padLen + 8);
    buf.set(msg);
    buf[msg.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(buf.length - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(buf.length - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    for (let off = 0; off < buf.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => ov.setUint32(idx * 4, val, false));
    return out;
  }

  function hmacSha256(key, data) {
    let k = key.length > 64 ? sha256(key) : key;
    const ipad = new Uint8Array(64);
    const opad = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
      const kb = i < k.length ? k[i] : 0;
      ipad[i] = kb ^ 0x36;
      opad[i] = kb ^ 0x5c;
    }
    return sha256(concatBytes(opad, sha256(concatBytes(ipad, data))));
  }

  function hkdfSha256(ikm, salt, info, outLen = 32) {
    const prk = hmacSha256(salt && salt.length ? salt : new Uint8Array(32), ikm);
    const out = new Uint8Array(outLen);
    let prev = new Uint8Array(0);
    let pos = 0, ctr = 1;
    while (pos < outLen) {
      prev = hmacSha256(prk, concatBytes(prev, info, new Uint8Array([ctr++])));
      const take = Math.min(prev.length, outLen - pos);
      out.set(prev.subarray(0, take), pos);
      pos += take;
    }
    return out;
  }

  // ==================== Pure-JS AES-256-GCM (HTTP fallback) ====================
  const SBOX = new Uint8Array(256);
  const RCON = new Uint8Array([0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36]);
  (function buildSbox() {
    const gmul = (a, b) => {
      let p = 0;
      for (let i = 0; i < 8; i++) { if (b & 1) p ^= a; a = (a << 1) ^ ((a & 0x80) ? 0x11b : 0); a &= 0xff; b >>= 1; }
      return p;
    };
    const ginv = (a) => {
      if (a === 0) return 0;
      let r = 1, b = a, e = 254;
      while (e > 0) { if (e & 1) r = gmul(r, b); b = gmul(b, b); e >>= 1; }
      return r;
    };
    for (let x = 0; x < 256; x++) {
      const s = ginv(x);
      SBOX[x] = s ^ ((s << 1) | (s >>> 7)) ^ ((s << 2) | (s >>> 6)) ^ ((s << 3) | (s >>> 5)) ^ ((s << 4) | (s >>> 4)) ^ 0x63;
    }
  })();

  function aes256KeyExpand(key) {
    const rk = new Uint8Array(240);
    rk.set(key);
    let i = 32, rci = 0;
    const t = new Uint8Array(4);
    while (i < 240) {
      t.set(rk.subarray(i - 4, i));
      if (i % 32 === 0) {
        const tmp = t[0]; t[0] = SBOX[t[1]] ^ RCON[rci++]; t[1] = SBOX[t[2]]; t[2] = SBOX[t[3]]; t[3] = SBOX[tmp];
      } else if (i % 32 === 16) {
        t[0] = SBOX[t[0]]; t[1] = SBOX[t[1]]; t[2] = SBOX[t[2]]; t[3] = SBOX[t[3]];
      }
      for (let j = 0; j < 4; j++) { rk[i] = rk[i - 32] ^ t[j]; i++; }
    }
    return rk;
  }

  function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }

  function aes256EncryptBlock(rk, input) {
    const s = new Uint8Array(input);
    for (let i = 0; i < 16; i++) s[i] ^= rk[i];
    for (let r = 1; r <= 14; r++) {
      for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
      let t;
      t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
      t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
      t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
      if (r < 14) {
        for (let c = 0; c < 16; c += 4) {
          const a0 = s[c], a1 = s[c + 1], a2 = s[c + 2], a3 = s[c + 3];
          const xr = a0 ^ a1 ^ a2 ^ a3;
          s[c]     ^= xr ^ xtime(a0 ^ a1);
          s[c + 1] ^= xr ^ xtime(a1 ^ a2);
          s[c + 2] ^= xr ^ xtime(a2 ^ a3);
          s[c + 3] ^= xr ^ xtime(a3 ^ a0);
        }
      }
      const off = r * 16;
      for (let i = 0; i < 16; i++) s[i] ^= rk[off + i];
    }
    return s;
  }

  function gf128Mul(X, Y) {
    const Z = new Uint8Array(16);
    const V = new Uint8Array(Y);
    for (let i = 0; i < 128; i++) {
      if ((X[i >> 3] >> (7 - (i & 7))) & 1) {
        for (let j = 0; j < 16; j++) Z[j] ^= V[j];
      }
      const lsb = V[15] & 1;
      for (let j = 15; j > 0; j--) V[j] = (V[j] >>> 1) | ((V[j - 1] & 1) << 7);
      V[0] >>>= 1;
      if (lsb) V[0] ^= 0xe1;
    }
    return Z;
  }

  function ghash(H, aad, ct) {
    const y = new Uint8Array(16);
    const absorb = (arr) => {
      for (let off = 0; off < arr.length; off += 16) {
        for (let i = 0; i < 16 && off + i < arr.length; i++) y[i] ^= arr[off + i];
        y.set(gf128Mul(y, H));
      }
    };
    absorb(aad);
    absorb(ct);
    const lenBlk = new Uint8Array(16);
    const lv = new DataView(lenBlk.buffer);
    const aadBits = aad.length * 8;
    const ctBits = ct.length * 8;
    lv.setUint32(0, Math.floor(aadBits / 0x100000000), false);
    lv.setUint32(4, aadBits >>> 0, false);
    lv.setUint32(8, Math.floor(ctBits / 0x100000000), false);
    lv.setUint32(12, ctBits >>> 0, false);
    for (let i = 0; i < 16; i++) y[i] ^= lenBlk[i];
    return gf128Mul(y, H);
  }

  function inc32(ctr) {
    const out = new Uint8Array(ctr);
    for (let i = 15; i >= 12; i--) {
      out[i] = (out[i] + 1) & 0xff;
      if (out[i] !== 0) break;
    }
    return out;
  }

  function aesGcmEncryptJS(key, iv, plaintext, aad) {
    const rk = aes256KeyExpand(key);
    const H = aes256EncryptBlock(rk, new Uint8Array(16));
    const j0 = new Uint8Array(16);
    j0.set(iv.subarray(0, 12));
    j0[15] = 1;
    let ctr = inc32(j0);
    const ct = new Uint8Array(plaintext.length);
    for (let off = 0; off < plaintext.length; off += 16) {
      const ks = aes256EncryptBlock(rk, ctr);
      for (let i = 0; i < 16 && off + i < plaintext.length; i++) ct[off + i] = plaintext[off + i] ^ ks[i];
      ctr = inc32(ctr);
    }
    const s = ghash(H, aad, ct);
    const j0Enc = aes256EncryptBlock(rk, j0);
    const tag = new Uint8Array(16);
    for (let i = 0; i < 16; i++) tag[i] = s[i] ^ j0Enc[i];
    return concatBytes(ct, tag);
  }

  function aesGcmDecryptJS(key, iv, ctWithTag, aad) {
    if (ctWithTag.length < 16) throw new Error('Invalid GCM ciphertext');
    const ct = ctWithTag.subarray(0, ctWithTag.length - 16);
    const tag = ctWithTag.subarray(ctWithTag.length - 16);
    const rk = aes256KeyExpand(key);
    const H = aes256EncryptBlock(rk, new Uint8Array(16));
    const j0 = new Uint8Array(16);
    j0.set(iv.subarray(0, 12));
    j0[15] = 1;
    const s = ghash(H, aad, ct);
    const j0Enc = aes256EncryptBlock(rk, j0);
    let diff = 0;
    for (let i = 0; i < 16; i++) diff |= (s[i] ^ j0Enc[i]) ^ tag[i];
    if (diff !== 0) throw new Error('PQ GCM authentication tag mismatch');
    let ctr = inc32(j0);
    const pt = new Uint8Array(ct.length);
    for (let off = 0; off < ct.length; off += 16) {
      const ks = aes256EncryptBlock(rk, ctr);
      for (let i = 0; i < 16 && off + i < ct.length; i++) pt[off + i] = ct[off + i] ^ ks[i];
      ctr = inc32(ctr);
    }
    return pt;
  }

  // ==================== Unified AES-256-GCM (SubtleCrypto preferred) ====================
  const hasSubtle = Boolean(gCrypto && gCrypto.subtle && typeof gCrypto.subtle.encrypt === 'function');

  async function aesGcmEncrypt(keyBytes, cryptoKey, plaintextBytes, aadStr) {
    const iv = randBytes(12);
    const aad = textEnc.encode(aadStr);
    if (hasSubtle && cryptoKey) {
      const buf = await gCrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, cryptoKey, plaintextBytes);
      return { pq: 1, iv: toB64(iv), ct: toB64(new Uint8Array(buf)) };
    }
    return { pq: 1, iv: toB64(iv), ct: toB64(aesGcmEncryptJS(keyBytes, iv, plaintextBytes, aad)) };
  }

  async function aesGcmDecrypt(keyBytes, cryptoKey, env, aadStr) {
    const iv = fromB64(env.iv);
    const ct = fromB64(env.ct);
    const aad = textEnc.encode(aadStr);
    if (hasSubtle && cryptoKey) {
      const buf = await gCrypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, cryptoKey, ct);
      return new Uint8Array(buf);
    }
    return aesGcmDecryptJS(keyBytes, iv, ct, aad);
  }

  // ==================== Session Manager ====================
  let session = null; // { sessionId, keyBytes, cryptoKey, mode, suite, keyId, engine }
  let handshakePromise = null;

  async function establishSession() {
    const pkRes = await fetch('/api/pq/pubkey', { cache: 'no-store' });
    if (!pkRes.ok) throw new Error('PQ pubkey fetch failed');
    const pk = await pkRes.json();
    const ek = fromB64(pk.mlkem768Pub);
    const salt = randBytes(16);
    const { ciphertext, sharedSecret } = mlkem768Encaps(ek);

    let mode = 'mlkem768';
    let ikm = sharedSecret;
    let clientX25519RawB64 = undefined;

    // Upgrade to Hybrid X25519 + ML-KEM-768 when SubtleCrypto supports X25519
    if (hasSubtle && pk.x25519Spki) {
      try {
        const peerSpki = fromB64(pk.x25519Spki);
        const peerKey = await gCrypto.subtle.importKey('spki', peerSpki, { name: 'X25519' }, false, []);
        const kp = await gCrypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
        const clientSpki = new Uint8Array(await gCrypto.subtle.exportKey('spki', kp.publicKey));
        const clientRaw = clientSpki.subarray(clientSpki.length - 32);
        const bits = new Uint8Array(await gCrypto.subtle.deriveBits({ name: 'X25519', public: peerKey }, kp.privateKey, 256));
        ikm = concatBytes(sharedSecret, bits);
        clientX25519RawB64 = toB64(clientRaw);
        mode = 'hybrid';
      } catch {}
    }

    const info = textEnc.encode(`parlor-pq-v1|${mode}|${pk.keyId}`);
    const keyBytes = hkdfSha256(ikm, salt, info, 32);
    const cryptoKey = hasSubtle
      ? await gCrypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']).catch(() => null)
      : null;

    const hsRes = await fetch('/api/pq/handshake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyId: pk.keyId,
        mode,
        mlkemCt: toB64(ciphertext),
        x25519Pub: clientX25519RawB64,
        salt: toB64(salt),
      }),
    });
    if (!hsRes.ok) throw new Error('PQ handshake rejected');
    const hs = await hsRes.json();

    const check = textDec.decode(await aesGcmDecrypt(keyBytes, cryptoKey, hs.verify, `verify|${hs.sessionId}`));
    if (check !== 'parlor-pq-ok') throw new Error('PQ handshake verification failed');

    session = {
      sessionId: hs.sessionId,
      keyBytes,
      cryptoKey,
      mode: hs.mode,
      suite: hs.suite,
      keyId: pk.keyId,
      engine: cryptoKey ? 'SubtleCrypto' : 'PureJS',
    };
    return session;
  }

  async function ensureSession() {
    if (session) return session;
    if (!handshakePromise) {
      handshakePromise = establishSession().finally(() => { handshakePromise = null; });
    }
    return handshakePromise;
  }

  async function encryptJson(obj, aadStr) {
    const s = await ensureSession();
    return aesGcmEncrypt(s.keyBytes, s.cryptoKey, textEnc.encode(JSON.stringify(obj)), aadStr);
  }

  async function decryptJson(env, aadStr) {
    const s = await ensureSession();
    const bytes = await aesGcmDecrypt(s.keyBytes, s.cryptoKey, env, aadStr);
    return JSON.parse(textDec.decode(bytes));
  }

  function reset() {
    session = null;
  }

  function getInfo() {
    if (!session) return null;
    return {
      sessionId: session.sessionId,
      mode: session.mode,
      suite: session.suite,
      keyId: session.keyId,
      engine: session.engine,
    };
  }

  const api = {
    ensureSession,
    encryptJson,
    decryptJson,
    reset,
    getInfo,
    // Exposed for automated interop verification
    _internal: { mlkem768Encaps, hkdfSha256, aesGcmEncryptJS, aesGcmDecryptJS, sha3_256, sha3_512, sha256 },
  };

  root.ParlorPQ = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
