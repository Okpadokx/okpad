// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReferralVault} from "../src/ReferralVault.sol";

contract InvariantMockERC20 is ERC20 {
    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract ReferralVaultHandler is Test {
    ReferralVault public immutable vault;
    InvariantMockERC20 public immutable tokenA;
    InvariantMockERC20 public immutable tokenB;
    address public immutable owner;
    address public immutable router;

    address[] public actors;

    constructor(
        ReferralVault vault_,
        InvariantMockERC20 tokenA_,
        InvariantMockERC20 tokenB_,
        address owner_,
        address router_
    ) {
        vault = vault_;
        tokenA = tokenA_;
        tokenB = tokenB_;
        owner = owner_;
        router = router_;

        for (uint256 i = 1; i <= 6; i++) {
            actors.push(address(uint160(0xA11CE00 + i)));
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function actorAt(uint256 idx) external view returns (address) {
        return actors[idx];
    }

    function bindDirect(uint256 traderSeed, uint256 refSeed) external {
        address trader = actors[traderSeed % actors.length];
        address ref = actors[refSeed % actors.length];
        vm.prank(trader);
        try vault.bindReferrer(ref) {} catch {}
    }

    function bindViaRouter(uint256 traderSeed, uint256 refSeed) external {
        address trader = actors[traderSeed % actors.length];
        address ref = actors[refSeed % actors.length];
        vm.prank(router);
        try vault.recordReferral(trader, ref) {} catch {}
    }

    function accrueToken(uint256 traderSeed, bool useTokenB, uint256 rawFee) external {
        address trader = actors[traderSeed % actors.length];
        InvariantMockERC20 tok = useTokenB ? tokenB : tokenA;
        uint256 totalFee = bound(rawFee, 1, 1_000_000e18);
        uint256 share = vault.quoteReferralShare(totalFee);
        if (share > 0) {
            tok.mint(router, share);
            vm.startPrank(router);
            tok.approve(address(vault), share);
            try vault.accrueFee(trader, address(tok), totalFee) {} catch {}
            vm.stopPrank();
        }
    }

    function accrueNative(uint256 traderSeed, uint256 rawAmount) external {
        address trader = actors[traderSeed % actors.length];
        uint256 amount = bound(rawAmount, 1, 50 ether);
        vm.deal(router, amount);
        vm.prank(router);
        try vault.accrueNativeFee{value: amount}(trader) {} catch {}
    }

    function claimToken(uint256 actorSeed, bool useTokenB) external {
        address actor = actors[actorSeed % actors.length];
        address tok = useTokenB ? address(tokenB) : address(tokenA);
        vm.prank(actor);
        try vault.claim(tok) {} catch {}
    }

    function claimNative(uint256 actorSeed) external {
        address actor = actors[actorSeed % actors.length];
        vm.prank(actor);
        try vault.claimNative() {} catch {}
    }

    function updateBps(uint256 rawBps) external {
        uint256 nextBps = bound(rawBps, 0, 2_500);
        vm.prank(owner);
        vault.setReferralBps(nextBps);
    }

    function donateTokens(bool useTokenB, uint256 rawAmount) external {
        InvariantMockERC20 tok = useTokenB ? tokenB : tokenA;
        uint256 amount = bound(rawAmount, 1, 10_000e18);
        tok.mint(address(vault), amount);
    }
}

contract OKPadReferralVaultInvariantTest is StdInvariant, Test {
    ReferralVault public vault;
    InvariantMockERC20 public tokenA;
    InvariantMockERC20 public tokenB;
    ReferralVaultHandler public handler;

    address public owner = makeAddr("invOwner");
    address public router = makeAddr("invRouter");

    function setUp() public {
        vault = new ReferralVault(owner, 2_000);
        tokenA = new InvariantMockERC20("TokenA", "TKA");
        tokenB = new InvariantMockERC20("TokenB", "TKB");

        vm.prank(owner);
        vault.setAuthorizedRouter(router, true);

        handler = new ReferralVaultHandler(vault, tokenA, tokenB, owner, router);
        targetContract(address(handler));
    }

    function invariant_solvencyAndAccounting() public view {
        assertLe(vault.totalClaimable(address(tokenA)), tokenA.balanceOf(address(vault)));
        assertLe(vault.totalClaimable(address(tokenB)), tokenB.balanceOf(address(vault)));
        assertLe(vault.totalClaimable(address(0)), address(vault).balance);

        uint256 sumA;
        uint256 sumB;
        uint256 sumNative;
        uint256 n = handler.actorCount();
        for (uint256 i = 0; i < n; i++) {
            address a = handler.actorAt(i);
            uint256 cA = vault.claimable(a, address(tokenA));
            uint256 cB = vault.claimable(a, address(tokenB));
            uint256 cN = vault.claimableNative(a);

            sumA += cA;
            sumB += cB;
            sumNative += cN;

            assertEq(vault.totalEarned(a, address(tokenA)), cA + vault.totalClaimed(a, address(tokenA)));
            assertEq(vault.totalEarned(a, address(tokenB)), cB + vault.totalClaimed(a, address(tokenB)));
            assertEq(vault.totalEarned(a, address(0)), cN + vault.totalClaimed(a, address(0)));
        }

        assertEq(sumA, vault.totalClaimable(address(tokenA)));
        assertEq(sumB, vault.totalClaimable(address(tokenB)));
        assertEq(sumNative, vault.totalClaimable(address(0)));
    }

    function invariant_bpsNeverExceedsCap() public view {
        assertLe(vault.referralBps(), vault.MAX_REFERRAL_BPS());
    }

    function invariant_noSelfOrTwoHopCircularReferrals() public view {
        uint256 n = handler.actorCount();
        for (uint256 i = 0; i < n; i++) {
            address a = handler.actorAt(i);
            address r = vault.referrerOf(a);
            assertTrue(r != a);
            if (r != address(0)) {
                assertTrue(vault.referrerOf(r) != a);
            }
        }
    }
}
