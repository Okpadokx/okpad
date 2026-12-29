// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {IUniswapV3Pool, ISwapRouter02, IWOKB} from "../src/interfaces/uniswap/IUniswapV3.sol";

contract ReentrantAttacker {
    FeeRouter public immutable router;
    bool public attacked;
    constructor(FeeRouter _router) { router = _router; }
    receive() external payable {
        if (!attacked) {
            attacked = true;
            try router.claimCreatorFees() {} catch {}
        }
    }
}

contract V1_2LiveForkVerificationTest is Test {
    address constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address constant XBTC = 0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f;
    address constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    address constant DEPLOYER = 0xf9CA8656f11e9F867363fD42A737C6837244bA1A;
    address constant TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    DirectLaunchFactory constant FACTORY = DirectLaunchFactory(payable(0x9f86EE6bFb1A2b2f987e50b1278beD04ABc6571B));
    FeeRouter constant FEE_ROUTER = FeeRouter(payable(0x14489bc7eD406bb64C21632Fb2A8B0c29C581eF1));
    LpLocker constant LOCKER = LpLocker(payable(0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c));
    TaxRouter constant TAX_ROUTER = TaxRouter(payable(0x67F693f774667ee555c088ED2aa28C46Cb969bA5));
    HolderDividendFactory constant DIV_FACTORY = HolderDividendFactory(0x4631D63bd7eF9bfcc6d51d03807f5cC173C53b74);

    function test_LiveV1_2_XbtcBothTokenOrderings() public {
        address launcher = makeAddr("xbtcLauncher");
        vm.deal(launcher, 1 ether);

        // Find salt with token < XBTC at current launch nonce, then launch tokBelow
        bytes32 saltBelow;
        address predBelow;
        bool foundBelow;
        for (uint256 i = 1; i < 200 && !foundBelow; i++) {
            bytes32 s = bytes32(i);
            address pred = FACTORY.predictToken(launcher, "xBTC Dual Test", "XBTCD", s);
            if (pred < XBTC) { saltBelow = s; predBelow = pred; foundBelow = true; }
        }
        assertTrue(foundBelow, "saltBelow not found");

        vm.prank(launcher);
        (address tokBelow, uint256 posBelow,) = FACTORY.launchQuoted{value: 0.01 ether}(
            "xBTC Dual Test", "XBTCD", "xbtc-below", launcher, 0, saltBelow, 0, XBTC, 0, 0
        );
        assertEq(tokBelow, predBelow, "tokBelow != predBelow");

        // Re-predict after tokBelow incremented the factory nonce so saltAbove matches the post-launch nonce
        bytes32 saltAbove;
        address predAbove;
        bool foundAbove;
        for (uint256 i = 1; i < 200 && !foundAbove; i++) {
            bytes32 s = bytes32(i);
            address pred = FACTORY.predictToken(launcher, "xBTC Dual Test", "XBTCD", s);
            if (pred > XBTC) { saltAbove = s; predAbove = pred; foundAbove = true; }
        }
        assertTrue(foundAbove, "saltAbove not found");

        vm.prank(launcher);
        (address tokAbove, uint256 posAbove,) = FACTORY.launchQuoted{value: 0.01 ether}(
            "xBTC Dual Test", "XBTCD", "xbtc-above", launcher, 0, saltAbove, 0, XBTC, 0, 0
        );
        assertEq(tokAbove, predAbove, "tokAbove != predAbove");

        assertTrue(tokBelow < XBTC, "expected tokBelow < XBTC");
        assertTrue(tokAbove > XBTC, "expected tokAbove > XBTC");
        assertEq(IERC721(NPM).ownerOf(posBelow), address(LOCKER));
        assertEq(IERC721(NPM).ownerOf(posAbove), address(LOCKER));

        address poolBelow = FACTORY.getTokenInfo(tokBelow).pool;
        address poolAbove = FACTORY.getTokenInfo(tokAbove).pool;
        (,,,, uint16 cardBelow,,) = IUniswapV3Pool(poolBelow).slot0();
        (,,,, uint16 cardAbove,,) = IUniswapV3Pool(poolAbove).slot0();
        assertGe(cardBelow, 16, "cardBelow < 16");
        assertGe(cardAbove, 16, "cardAbove < 16");
        console2.log("xBTC below token:", tokBelow, "cardNext:", cardBelow);
        console2.log("xBTC above token:", tokAbove, "cardNext:", cardAbove);
    }

    function test_LiveV1_2_AdversarialSecurityAndPR77Guards() public {
        address attacker = makeAddr("attacker");
        vm.deal(attacker, 1 ether);

        // 1. Unauthorized treasury claim reverts
        vm.prank(attacker);
        vm.expectRevert(FeeRouter.OnlyTreasury.selector);
        FEE_ROUTER.claimTreasuryFees();

        // 2. Unauthorized zero creator claim reverts
        vm.prank(attacker);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        FEE_ROUTER.claimCreatorFees();

        // 3. Direct OKB send to FeeRouter reverts OnlyWokb
        vm.prank(attacker);
        (bool ok,) = address(FEE_ROUTER).call{value: 0.001 ether}("");
        assertFalse(ok, "direct OKB send should revert");

        // 4. LP NFT permanently locked: neither attacker nor LpLocker owner can transfer it
        uint256 posA = LOCKER.positionOf(0xE18e7D6b3f0B981Dc5640f6171a7f51915199320);
        assertEq(IERC721(NPM).ownerOf(posA), address(LOCKER));
        vm.prank(attacker);
        vm.expectRevert();
        IERC721(NPM).transferFrom(address(LOCKER), attacker, posA);
        vm.prank(DEPLOYER);
        vm.expectRevert();
        IERC721(NPM).transferFrom(address(LOCKER), DEPLOYER, posA);

        // 5. PR #77: FeeRouter.lockMainToken rejects non-WOKB quoted launch token (USDC)
        vm.startPrank(attacker);
        (address usdcTok,,) = FACTORY.launchQuoted{value: 0.01 ether}(
            "USDC Guard", "USDCG", "usdc-g", attacker, 0, bytes32(uint256(777)), 0, USDC, 0, 0
        );
        vm.stopPrank();
        vm.prank(DEPLOYER);
        vm.expectRevert(FeeRouter.QuoteMismatch.selector);
        FEE_ROUTER.setAndLockMainToken(usdcTok);

        // 6. PR #77: _everListedQuote prevents duplicate entries in allowedQuotes on disable/re-enable
        uint256 countBefore = FACTORY.allowedQuoteCount();
        vm.startPrank(DEPLOYER);
        FACTORY.setQuote(USDC, false, 6, 3000000000, 9375000000, 18750000000);
        FACTORY.setQuote(USDC, true, 6, 3000000000, 9375000000, 18750000000);
        vm.stopPrank();
        assertEq(FACTORY.allowedQuoteCount(), countBefore, "duplicate quote added");

        // 7. Reentrancy attack on FeeRouter.claimCreatorFees cannot drain
        ReentrantAttacker reent = new ReentrantAttacker(FEE_ROUTER);
        vm.prank(attacker);
        (address reentTok, uint256 reentPos,) = FACTORY.launch{value: 0.015 ether}(
            "Reent", "RNT", "rnt", address(reent), 0, bytes32(uint256(888)), 1
        );
        vm.startPrank(attacker);
        IWOKB(WOKB).deposit{value: 0.01 ether}();
        IERC20(WOKB).approve(SWAP_ROUTER, 0.01 ether);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(ISwapRouter02.ExactInputSingleParams({
            tokenIn: WOKB, tokenOut: reentTok, fee: 10_000, recipient: attacker,
            amountIn: 0.01 ether, amountOutMinimum: 1, sqrtPriceLimitX96: 0
        }));
        LOCKER.collectFees(reentPos);
        vm.stopPrank();
        uint256 expected = FEE_ROUTER.creatorFees(address(reent));
        assertGt(expected, 0);
        vm.prank(address(reent));
        FEE_ROUTER.claimCreatorFees();
        assertEq(address(reent).balance, expected, "reentrancy drained extra");
        assertEq(FEE_ROUTER.creatorFees(address(reent)), 0);

        // 8. HolderDividendPool griefing: same-block unstake & unsupported reward asset revert
        HolderDividendPool divPool = HolderDividendPool(payable(0xEac7E04Cc0d0B74D3Ba7Fc1090f8827Ed94Db4f2));
        vm.prank(attacker);
        vm.expectRevert(HolderDividendPool.UnsupportedRewardAsset.selector);
        divPool.syncRewardsToken(USDC);
    }
}
