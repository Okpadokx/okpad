// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// EMULATION, local rehearsal only. X Layer checks ML-DSA-65 signatures in a precompile, which anvil does not have. This
/// contract is placed at the precompile's address and does the same work in Solidity: ML-DSA.Verify of FIPS 204 with
/// parameter set ML-DSA-65 and an empty context. Input: public key (1952) || signature (3309) || message. Output: one
/// 32-byte word, 1 or 0. It really verifies: nothing is recorded or looked up. Its gas use (tens of millions) says
/// nothing about the precompile. Not reviewed for any other use.
contract RehearsalMlDsa65 {
    uint256 private constant Q = 8380417;
    uint256 private constant GAMMA1 = 1 << 19;
    uint256 private constant GAMMA2 = (Q - 1) / 32;
    uint256 private constant BETA = 196;
    uint256 private constant TAU = 49;
    uint256 private constant OMEGA = 55;
    uint256 private constant K = 6;
    uint256 private constant L = 5;
    /// Keccak: how far lane i turns, and where it goes.
    bytes32 private constant ROT_TABLE = 0x00013e1c1b242c063714030a2b1927292d0f150812023d380e00000000000000;
    bytes32 private constant PI_TABLE = 0x000a14050f10010b15060711020c16170812030d0e1809130400000000000000;

    struct Sponge {
        uint256[25] s;
        uint256 at;
        uint256 rate;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        bool ok = input.length >= 5261 && _verify(input[:1952], input[1952:5261], input[5261:]);
        return abi.encode(ok ? 1 : 0);
    }

    function _verify(bytes calldata pk, bytes calldata sig, bytes calldata message) private pure returns (bool) {
        unchecked {
            (bool wellFormed, bool[256][K] memory hint) = _hint(sig[3248:]);
            if (!wellFormed) return false;
            uint256[256] memory zetas = _zetas();

            uint256[256][L] memory z;
            for (uint256 i; i < L; ++i) {
                if (!_unpackZ(sig[48 + 640 * i:48 + 640 * (i + 1)], z[i])) return false;
                _ntt(z[i], zetas);
            }

            // mu = H(H(pk, 64) || 0 || 0 || message, 64): pure ML-DSA with an empty context
            bytes memory mu = _shake256(
                bytes.concat(_shake256(pk, 64), hex"0000", message), 64
            );
            uint256[256] memory c = _challenge(sig[:48]);
            _ntt(c, zetas);

            bytes memory w1 = new bytes(768);
            for (uint256 r; r < K; ++r) {
                uint256[256] memory w;
                for (uint256 s; s < L; ++s) _addSampledProduct(w, pk[:32], s, r, z[s]);
                uint256[256] memory t = _unpackT1(pk[32 + 320 * r:32 + 320 * (r + 1)]);
                _ntt(t, zetas);
                for (uint256 i; i < 256; ++i) w[i] = (w[i] + Q - mulmod(c[i], t[i], Q)) % Q;
                _inverseNtt(w, zetas);
                for (uint256 i; i < 256; ++i) {
                    uint256 v = _useHint(hint[r][i], w[i]);
                    uint256 at = 128 * r + i / 2;
                    w1[at] = bytes1(uint8(w1[at]) | uint8(i % 2 == 0 ? v : v << 4));
                }
            }
            return keccak256(_shake256(bytes.concat(mu, w1), 48)) == keccak256(sig[:48]);
        }
    }

    // ---------------------------------------------------------------- encodings

    function _unpackZ(bytes calldata b, uint256[256] memory z) private pure returns (bool) {
        unchecked {
            for (uint256 i; i < 128; ++i) {
                uint256 v = _le40(b, 5 * i);
                for (uint256 j; j < 2; ++j) {
                    uint256 raw = (v >> (20 * j)) & 0xfffff; // z = GAMMA1 - raw
                    uint256 size = raw > GAMMA1 ? raw - GAMMA1 : GAMMA1 - raw;
                    if (size >= GAMMA1 - BETA) return false;
                    z[2 * i + j] = (Q + GAMMA1 - raw) % Q;
                }
            }
            return true;
        }
    }

    /// t1 * 2^13
    function _unpackT1(bytes calldata b) private pure returns (uint256[256] memory t) {
        unchecked {
            for (uint256 i; i < 64; ++i) {
                uint256 v = _le40(b, 5 * i);
                for (uint256 j; j < 4; ++j) t[4 * i + j] = (((v >> (10 * j)) & 0x3ff) << 13) % Q;
            }
        }
    }

    function _hint(bytes calldata y) private pure returns (bool, bool[256][K] memory h) {
        unchecked {
            uint256 at;
            for (uint256 i; i < K; ++i) {
                uint256 end = uint8(y[OMEGA + i]);
                if (end < at || end > OMEGA) return (false, h);
                for (uint256 first = at; at < end; ++at) {
                    if (at > first && uint8(y[at - 1]) >= uint8(y[at])) return (false, h);
                    h[i][uint8(y[at])] = true;
                }
            }
            for (; at < OMEGA; ++at) if (y[at] != 0) return (false, h);
            return (true, h);
        }
    }

    function _le40(bytes calldata b, uint256 at) private pure returns (uint256) {
        unchecked {
            return uint256(uint8(b[at])) | uint256(uint8(b[at + 1])) << 8 | uint256(uint8(b[at + 2])) << 16
                | uint256(uint8(b[at + 3])) << 24 | uint256(uint8(b[at + 4])) << 32;
        }
    }

    function _useHint(bool h, uint256 r) private pure returns (uint256) {
        unchecked {
            uint256 low = r % (2 * GAMMA2);
            bool positive = low > 0 && low <= GAMMA2;
            uint256 high = low > GAMMA2 ? r / (2 * GAMMA2) + 1 : r / (2 * GAMMA2);
            if (high == 16) high = 0; // r - r0 = q - 1, where r0 becomes r0 - 1 and so stays below 1
            if (!h) return high;
            return (positive ? high + 1 : high + 15) % 16;
        }
    }

    // ---------------------------------------------------------------- polynomials

    function _challenge(bytes calldata seed) private pure returns (uint256[256] memory c) {
        unchecked {
            Sponge memory x = _absorb(seed, 136);
            uint256 signs;
            for (uint256 i; i < 8; ++i) signs |= _next(x) << (8 * i);
            for (uint256 i = 256 - TAU; i < 256; ++i) {
                uint256 j = _next(x);
                while (j > i) j = _next(x);
                c[i] = c[j];
                c[j] = signs & 1 == 1 ? Q - 1 : 1;
                signs >>= 1;
            }
        }
    }

    /// w += A[r][s] * z, with A[r][s] sampled from SHAKE128(rho || s || r)
    function _addSampledProduct(uint256[256] memory w, bytes calldata rho, uint256 s, uint256 r, uint256[256] memory z)
        private
        pure
    {
        unchecked {
            Sponge memory x = _absorb(bytes.concat(rho, bytes1(uint8(s)), bytes1(uint8(r))), 168);
            for (uint256 i; i < 256;) {
                uint256 a = _next(x);
                a |= _next(x) << 8;
                a |= (_next(x) & 0x7f) << 16;
                if (a >= Q) continue;
                w[i] = (w[i] + a * z[i]) % Q;
                ++i;
            }
        }
    }

    /// 1753^bitreverse(i)
    function _zetas() private pure returns (uint256[256] memory zetas) {
        unchecked {
            uint256 power = 1;
            for (uint256 i; i < 256; ++i) {
                uint256 k;
                for (uint256 b; b < 8; ++b) k |= ((i >> b) & 1) << (7 - b);
                zetas[k] = power;
                power = power * 1753 % Q;
            }
        }
    }

    function _ntt(uint256[256] memory p, uint256[256] memory zetas) private pure {
        unchecked {
            uint256 m;
            for (uint256 len = 128; len > 0; len >>= 1) {
                for (uint256 start; start < 256; start += 2 * len) {
                    uint256 zeta = zetas[++m];
                    assembly ("memory-safe") {
                        let gap := shl(5, len)
                        let a := add(p, shl(5, start))
                        for { let end := add(a, gap) } lt(a, end) { a := add(a, 32) } {
                            let t := mulmod(zeta, mload(add(a, gap)), Q)
                            let u := mload(a)
                            mstore(add(a, gap), addmod(u, sub(Q, t), Q))
                            mstore(a, addmod(u, t, Q))
                        }
                    }
                }
            }
        }
    }

    function _inverseNtt(uint256[256] memory p, uint256[256] memory zetas) private pure {
        unchecked {
            uint256 m = 256;
            for (uint256 len = 1; len < 256; len <<= 1) {
                for (uint256 start; start < 256; start += 2 * len) {
                    uint256 zeta = Q - zetas[--m];
                    assembly ("memory-safe") {
                        let gap := shl(5, len)
                        let a := add(p, shl(5, start))
                        for { let end := add(a, gap) } lt(a, end) { a := add(a, 32) } {
                            let t := mload(a)
                            let u := mload(add(a, gap))
                            mstore(a, addmod(t, u, Q))
                            mstore(add(a, gap), mulmod(zeta, add(t, sub(Q, u)), Q))
                        }
                    }
                }
            }
            for (uint256 i; i < 256; ++i) p[i] = p[i] * 8347681 % Q; // 1 / 256
        }
    }

    // ---------------------------------------------------------------- SHAKE

    function _shake256(bytes memory data, uint256 length) private pure returns (bytes memory out) {
        unchecked {
            Sponge memory x = _absorb(data, 136);
            out = new bytes(length);
            for (uint256 i; i < length; ++i) out[i] = bytes1(uint8(_next(x)));
        }
    }

    function _absorb(bytes memory data, uint256 rate) private pure returns (Sponge memory x) {
        unchecked {
            x.rate = rate;
            uint256 at;
            for (uint256 i; i < data.length; ++i) {
                x.s[at / 8] ^= uint256(uint8(data[i])) << (8 * (at % 8));
                if (++at == rate) {
                    _permute(x.s);
                    at = 0;
                }
            }
            x.s[at / 8] ^= 0x1f << (8 * (at % 8));
            x.s[(rate - 1) / 8] ^= 0x80 << 56;
            _permute(x.s);
        }
    }

    function _next(Sponge memory x) private pure returns (uint256 b) {
        unchecked {
            uint256 at = x.at;
            if (at == x.rate) {
                _permute(x.s);
                at = 0;
            }
            b = (x.s[at / 8] >> (8 * (at % 8))) & 0xff;
            x.at = at + 1;
        }
    }

    /// Keccak-f[1600] on 25 lanes, one per word.
    function _permute(uint256[25] memory s) private pure {
        uint256[36] memory room; // 25 lanes, 5 column sums, 6 words of round constants
        assembly ("memory-safe") {
            function turn(v, n) -> r {
                r := and(or(shl(n, v), shr(sub(64, n), v)), 0xffffffffffffffff)
            }
            let sums := add(room, 800)
            let rounds := add(room, 960)
            mstore(rounds, 0x00000000000000010000000000008082800000000000808a8000000080008000)
            mstore(add(rounds, 32), 0x000000000000808b000000008000000180000000800080818000000000008009)
            mstore(add(rounds, 64), 0x000000000000008a00000000000000880000000080008009000000008000000a)
            mstore(add(rounds, 96), 0x000000008000808b800000000000008b80000000000080898000000000008003)
            mstore(add(rounds, 128), 0x80000000000080028000000000000080000000000000800a800000008000000a)
            mstore(add(rounds, 160), 0x8000000080008081800000000000808000000000800000018000000080008008)
            for { let n := 0 } lt(n, 24) { n := add(n, 1) } {
                for { let i := 0 } lt(i, 160) { i := add(i, 32) } {
                    let a := add(s, i)
                    mstore(
                        add(sums, i),
                        xor(
                            xor(xor(mload(a), mload(add(a, 160))), mload(add(a, 320))),
                            xor(mload(add(a, 480)), mload(add(a, 640)))
                        )
                    )
                }
                for { let i := 0 } lt(i, 25) { i := add(i, 1) } {
                    let x := mod(i, 5)
                    let d := xor(
                        mload(add(sums, shl(5, mod(add(x, 4), 5)))), turn(mload(add(sums, shl(5, mod(add(x, 1), 5)))), 1)
                    )
                    let lane := xor(mload(add(s, shl(5, i))), d)
                    let to := byte(i, PI_TABLE)
                    mstore(add(room, shl(5, to)), turn(lane, byte(i, ROT_TABLE)))
                }
                for { let row := 0 } lt(row, 800) { row := add(row, 160) } {
                    let b := add(room, row)
                    let a := add(s, row)
                    let b0 := mload(b)
                    let b1 := mload(add(b, 32))
                    let b2 := mload(add(b, 64))
                    let b3 := mload(add(b, 96))
                    let b4 := mload(add(b, 128))
                    mstore(a, xor(b0, and(not(b1), b2)))
                    mstore(add(a, 32), xor(b1, and(not(b2), b3)))
                    mstore(add(a, 64), xor(b2, and(not(b3), b4)))
                    mstore(add(a, 96), xor(b3, and(not(b4), b0)))
                    mstore(add(a, 128), xor(b4, and(not(b0), b1)))
                }
                let round := shr(mul(64, sub(3, and(n, 3))), mload(add(rounds, shl(5, shr(2, n)))))
                mstore(s, xor(mload(s), and(round, 0xffffffffffffffff)))
            }
        }
    }
}
