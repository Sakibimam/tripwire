// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// @title DrillCurve
/// @notice A 40-bit short-Weierstrass curve y^2 = x^3 + ax + b over F_p, of prime order n.
/// It is deliberately weak: its discrete log falls to a laptop in about a second. Tripwire uses it
/// as the "fire drill" rung, so the whole alarm path can be exercised for real, today.
/// Every constant is derived from a public phrase by tools/gen_drill_curve.py (nothing up my sleeve).
library DrillCurve {
    uint256 internal constant P = 678315428977;
    uint256 internal constant A = 615981375519;
    uint256 internal constant B = 11202779234;
    uint256 internal constant N = 678316288201;
    uint256 internal constant GX = 119330258258;
    uint256 internal constant GY = 474364327582;

    function isOnCurve(uint256 x, uint256 y) internal pure returns (bool) {
        if (x >= P || y >= P) return false;
        return mulmod(y, y, P) == addmod(addmod(mulmod(mulmod(x, x, P), x, P), mulmod(A, x, P), P), B, P);
    }

    /// @dev Modular inverse by Fermat's little theorem. `v` must be non-zero mod P.
    function inv(uint256 v) internal pure returns (uint256 r) {
        r = 1;
        uint256 e = P - 2;
        while (e != 0) {
            if (e & 1 == 1) r = mulmod(r, v, P);
            v = mulmod(v, v, P);
            e >>= 1;
        }
    }

    /// @dev Affine addition. (0, 0) is the point at infinity; it is not on the curve because B != 0.
    function add(uint256 x1, uint256 y1, uint256 x2, uint256 y2) internal pure returns (uint256 x3, uint256 y3) {
        if (x1 == 0 && y1 == 0) return (x2, y2);
        if (x2 == 0 && y2 == 0) return (x1, y1);
        uint256 l;
        if (x1 == x2) {
            if (addmod(y1, y2, P) == 0) return (0, 0);
            l = mulmod(addmod(mulmod(3, mulmod(x1, x1, P), P), A, P), inv(mulmod(2, y1, P)), P);
        } else {
            l = mulmod(addmod(y2, P - y1, P), inv(addmod(x2, P - x1, P)), P);
        }
        x3 = addmod(mulmod(l, l, P), P - addmod(x1, x2, P), P);
        y3 = addmod(mulmod(l, addmod(x1, P - x3, P), P), P - y1, P);
    }

    /// @notice k * G, for 0 < k < N.
    function mulBase(uint256 k) internal pure returns (uint256 x, uint256 y) {
        uint256 bit = 1 << 39;
        while (bit != 0) {
            (x, y) = add(x, y, x, y);
            if (k & bit != 0) (x, y) = add(x, y, GX, GY);
            bit >>= 1;
        }
    }
}
