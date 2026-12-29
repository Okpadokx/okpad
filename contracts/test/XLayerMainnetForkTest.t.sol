// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {INonfungiblePositionManager, ISwapRouter02, IUniswapV3Factory, IUniswapV3Pool, IWOKB} from
    "../src/interfaces/uniswap/IUniswapV3.sol";

contract RevertingPayee {
    receive() external payable {
        revert("nope");
    }
}

contract ReentrantPayee {
    FeeRouter public router;
    uint256 public hits;

    constructor(FeeRouter router_) {
        router = router_;
    }

    receive() external payable {
        hits += 1;
        if (hits == 1) {
            try router.claimCreatorFees() {} catch {}
        }
    }
}

/// @notice Mainnet 196 fork coverage for both token orderings, honeypot sells, fees, and LP lock.
contract XLayerMainnetForkTest is Test {
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address internal constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address internal constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;

    address internal owner = address(this);
    address internal trader = address(0xB0B);
    address internal trader2 = address(0xB0B2);
    address internal feeRecipient = address(0xCA201);
    address internal feeRecipientB = address(0xCA202);
    address internal treasury = address(0xFEE);
    address internal stranger = address(0xBAD);

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;

    function setUp() public {
        vm.createSelectFork("https://rpc.xlayer.tech");
        assertEq(block.chainid, 196);
        vm.deal(owner, 5_000 ether);
        vm.deal(trader, 5_000 ether);
        vm.deal(trader2, 5_000 ether);
        vm.deal(feeRecipient, 1 ether);
        vm.deal(feeRecipientB, 1 ether);
        vm.deal(treasury, 1 ether);
        vm.deal(stranger, 1 ether);

        feeRouter = new FeeRouter(owner, treasury, WOKB, SWAP_ROUTER, V3_FACTORY);
        locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB
        , address(_tokenDeployer));
        vm.prank(owner);
        _tokenDeployer.setFactory(address(factory));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
    }

    function test_Fork_TokenBelowWokb_HoneypotAndFees() public {
        _orderingCase(true);
    }

    function test_Fork_TokenAboveWokb_HoneypotAndFees() public {
        _orderingCase(false);
    }

    function test_Fork_LaunchFeeExactAndOverpay() public {
        bytes32 salt = _salt(true, trader, "Exact", "EXA");
        vm.prank(trader);
        vm.expectRevert(DirectLaunchFactory.LaunchFeeTooLow.selector);
        factory.launch{value: 0.009 ether}("Exact", "EXA", "m", feeRecipient, 0, salt, 0);

        vm.prank(trader);
        (address exactToken,, uint256 exactOut) =
            factory.launch{value: 0.01 ether}("Exact", "EXA", "m", feeRecipient, 0, salt, 0);
        assertEq(exactOut, 0);
        assertEq(LaunchpadToken(exactToken).balanceOf(trader), 0);

        bytes32 saltBuy = _salt(false, trader, "Over", "OVR");
        vm.prank(trader);
        (address buyToken,, uint256 bought) =
            factory.launch{value: 0.06 ether}("Over", "OVR", "m", feeRecipient, 0, saltBuy, 1);
        assertGt(bought, 0);
        assertEq(LaunchpadToken(buyToken).balanceOf(trader), bought);
    }

    function test_Fork_DustWhaleLoopAndFeeIsolation() public {
        (address tokenA, uint256 idA) = _launch(trader, true, "Alpha", "ALP", feeRecipient, 0.01 ether);
        (address tokenB, uint256 idB) = _launch(trader, false, "Beta", "BET", feeRecipientB, 0.01 ether);

        _buyAllowDust(trader2, tokenA, 1);
        _buy(trader2, tokenA, 0.00001 ether);
        assertGt(LaunchpadToken(tokenA).balanceOf(trader2), 0);
        _buy(trader2, tokenA, 1_000 ether);
        assertGt(LaunchpadToken(tokenA).balanceOf(trader2), 0);

        for (uint256 i = 0; i < 4; i++) {
            _buy(trader2, tokenA, 0.05 ether);
            uint256 bal = LaunchpadToken(tokenA).balanceOf(trader2);
            if (bal > 0) _sell(trader2, tokenA, bal / 2);
        }

        _buy(trader2, tokenB, 0.2 ether);
        locker.collectFees(idA);
        assertGt(feeRouter.creatorFees(feeRecipient), 0);
        assertEq(feeRouter.creatorFees(feeRecipientB), 0);

        locker.collectFees(idB);
        assertGt(feeRouter.creatorFees(feeRecipientB), 0);

        uint256 total = feeRouter.totalFeesCollected();
        assertEq(
            total,
            feeRouter.creatorFees(feeRecipient) + feeRouter.creatorFees(feeRecipientB) + feeRouter.treasuryFees()
                + feeRouter.pendingBuybackOKB()
        );
        assertEq(feeRouter.totalTreasuryFeesAccrued(), feeRouter.treasuryFees());
        assertEq(feeRouter.totalCreatorFeesAccrued() + feeRouter.totalTreasuryFeesAccrued() + feeRouter.pendingBuybackOKB(), total);
    }

    function test_Fork_ZeroCollectRepeatClaimsAndBuybackGuard() public {
        (address token, uint256 tokenId) = _launch(trader, true, "Quiet", "QIT", feeRecipient, 0.01 ether);
        vm.expectRevert(LpLocker.NothingToCollect.selector);
        locker.collectFees(tokenId);

        _buy(trader2, token, 0.1 ether);
        _sell(trader2, token, LaunchpadToken(token).balanceOf(trader2));
        locker.collectFees(tokenId);

        vm.prank(feeRecipient);
        feeRouter.claimCreatorFees();
        vm.prank(feeRecipient);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();

        vm.prank(treasury);
        feeRouter.claimTreasuryFees();
        vm.prank(treasury);
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimTreasuryFees();

        assertGt(feeRouter.pendingBuybackOKB(), 0);
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        feeRouter.pokeBuyback();
        assertEq(feeRouter.mainToken(), address(0));
    }

    function test_Fork_MaliciousFeeRecipientCannotBrickOrReenter() public {
        RevertingPayee bad = new RevertingPayee();
        (address token, uint256 tokenId) = _launch(trader, true, "BadPay", "BAD", address(bad), 0.01 ether);
        _buy(trader2, token, 0.15 ether);
        locker.collectFees(tokenId);
        uint256 claimable = feeRouter.creatorFees(address(bad));
        assertGt(claimable, 0);
        vm.prank(address(bad));
        vm.expectRevert(FeeRouter.ClaimFailed.selector);
        feeRouter.claimCreatorFees();
        assertEq(feeRouter.creatorFees(address(bad)), claimable);

        ReentrantPayee attacker = new ReentrantPayee(feeRouter);
        (address tokenB, uint256 tokenIdB) = _launch(trader, false, "Reenter", "RNT", address(attacker), 0.01 ether);
        _buy(trader2, tokenB, 0.15 ether);
        locker.collectFees(tokenIdB);
        uint256 attackClaim = feeRouter.creatorFees(address(attacker));
        assertGt(attackClaim, 0);
        vm.prank(address(attacker));
        feeRouter.claimCreatorFees();
        assertEq(address(attacker).balance, attackClaim);
        assertEq(feeRouter.creatorFees(address(attacker)), 0);
        vm.prank(address(attacker));
        vm.expectRevert(FeeRouter.NothingToClaim.selector);
        feeRouter.claimCreatorFees();
        assertEq(attacker.hits(), 1);
    }

    function test_Fork_UnauthorizedAndLpExtractionVectors() public {
        (address token, uint256 tokenId) = _launch(trader, false, "Lock", "LCK", feeRecipient, 0.01 ether);
        _assertLpLocked(tokenId);

        vm.prank(stranger);
        vm.expectRevert();
        factory.setLaunchFeeOKB(1);
        vm.prank(stranger);
        vm.expectRevert();
        locker.setFactory(address(factory));
        vm.prank(stranger);
        vm.expectRevert();
        feeRouter.setWiring(address(factory), address(locker));
        vm.prank(stranger);
        vm.expectRevert();
        feeRouter.setAndLockMainToken(token);
        vm.prank(stranger);
        vm.expectRevert(FeeRouter.OnlyFeeSource.selector);
        feeRouter.routeFee{value: 0}(token, feeRecipient);
        vm.prank(stranger);
        vm.expectRevert();
        locker.lockPosition(token, tokenId);
        vm.prank(stranger);
        vm.expectRevert();
        factory.transferOwnership(stranger);
        vm.prank(stranger);
        vm.expectRevert();
        factory.renounceOwnership();
        vm.prank(stranger);
        vm.expectRevert();
        locker.transferOwnership(stranger);
        vm.prank(stranger);
        vm.expectRevert();
        locker.renounceOwnership();
        vm.prank(stranger);
        vm.expectRevert();
        feeRouter.transferOwnership(stranger);
        vm.prank(stranger);
        vm.expectRevert();
        feeRouter.renounceOwnership();
        vm.prank(stranger);
        vm.expectRevert();
        feeRouter.claimTreasuryFees();
        vm.prank(stranger);
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        feeRouter.pokeBuyback();
        vm.prank(owner);
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        feeRouter.pokeBuyback();

        vm.prank(owner);
        vm.expectRevert();
        INonfungiblePositionManager(NPM).burn(tokenId);
        vm.prank(trader);
        vm.expectRevert();
        INonfungiblePositionManager(NPM).safeTransferFrom(address(locker), trader, tokenId);
        vm.prank(stranger);
        vm.expectRevert();
        INonfungiblePositionManager(NPM).collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: tokenId,
                recipient: stranger,
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );
    }

    function test_Fork_BuybackAfterMainTokenLockReducesSupply() public {
        (address mainToken,) = _launch(trader, true, "Main", "MAIN", trader, 0.21 ether);
        feeRouter.setAndLockMainToken(mainToken);
        vm.expectRevert(FeeRouter.MainTokenAlreadyLocked.selector);
        feeRouter.setAndLockMainToken(mainToken);

        // Populate live 5m+ TWAP on mainToken/WOKB pool
        vm.warp(block.timestamp + 305);
        vm.roll(block.number + 305);
        _buy(trader2, mainToken, 0.02 ether);

        (address testToken, uint256 tokenId) = _launch(trader, false, "Test", "TEST", feeRecipient, 0.01 ether);
        _buy(trader2, testToken, 0.4 ether);
        _sell(trader2, testToken, LaunchpadToken(testToken).balanceOf(trader2) / 2);
        locker.collectFees(tokenId);

        // Top up buyback reserve above 0.05 OKB minimum clip via locker
        vm.deal(address(locker), 1 ether);
        vm.prank(address(locker));
        feeRouter.routeFee{value: 1 ether}(testToken, feeRecipient);

        uint256 supplyBefore = LaunchpadToken(mainToken).totalSupply();
        uint256 deadBefore = LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS());
        (, uint256 burned,) = feeRouter.pokeBuyback();
        assertGt(burned, 0);
        assertEq(LaunchpadToken(mainToken).totalSupply(), supplyBefore);
        assertEq(LaunchpadToken(mainToken).balanceOf(feeRouter.BURN_ADDRESS()), deadBefore + burned);
        console2.log("mainToken", mainToken);
        console2.log("tokensBurned", burned);
    }

    function _orderingCase(bool tokenBelowWokb) internal {
        (address token, uint256 tokenId) = _launch(trader, tokenBelowWokb, tokenBelowWokb ? "Low" : "High", tokenBelowWokb ? "LOW" : "HIGH", feeRecipient, 0.06 ether);
        if (tokenBelowWokb) assertLt(uint160(token), uint160(WOKB));
        else assertGt(uint160(token), uint160(WOKB));

        DirectLaunchFactory.TokenInfo memory info = factory.getTokenInfo(token);
        assertEq(info.tokenIsToken0, tokenBelowWokb);
        assertEq(info.startingMcOkb, 32 ether);
        assertEq(INonfungiblePositionManager(NPM).ownerOf(tokenId), address(locker));
        assertEq(IUniswapV3Pool(info.pool).fee(), 10_000);
        _assertLpLocked(tokenId);

        uint256 bought = LaunchpadToken(token).balanceOf(trader);
        assertGt(bought, 0);
        uint256 okbBefore = trader.balance;
        _sell(trader, token, bought);
        assertEq(LaunchpadToken(token).balanceOf(trader), 0);
        assertGt(trader.balance, okbBefore);

        _buy(trader2, token, 0.25 ether);
        uint256 sellBack = LaunchpadToken(token).balanceOf(trader2);
        _sell(trader2, token, sellBack);
        assertEq(LaunchpadToken(token).balanceOf(trader2), 0);

        locker.collectFees(tokenId);
        uint256 total = feeRouter.totalFeesCollected();
        uint256 creatorShare = feeRouter.creatorFees(feeRecipient);
        uint256 treasuryShare = feeRouter.treasuryFees();
        uint256 buybackShare = feeRouter.pendingBuybackOKB();
        assertGt(total, 0);
        assertEq(total, creatorShare + treasuryShare + buybackShare);
        assertEq(treasuryShare, (total * 1000) / 10_000);
        assertEq(buybackShare, (total * 2000) / 10_000);

        assertGt(buybackShare, 0);
        vm.expectRevert(FeeRouter.MainTokenNotLocked.selector);
        feeRouter.pokeBuyback();

        vm.prank(feeRecipient);
        feeRouter.claimCreatorFees();
        vm.prank(treasury);
        feeRouter.claimTreasuryFees();
        assertEq(feeRouter.pendingBuybackOKB(), buybackShare);

        console2.log("token", token);
        console2.log("tokenBelowWokb", tokenBelowWokb);
        console2.log("pool", info.pool);
        console2.log("tokenId", tokenId);
        console2.log("totalFeesCollectedWei", total);
        console2.log("creatorShareWei", creatorShare);
        console2.log("treasuryShareWei", treasuryShare);
        console2.log("pendingBuybackOKB", buybackShare);
    }

    function _launch(
        address creator,
        bool tokenBelowWokb,
        string memory name,
        string memory symbol,
        address recipient,
        uint256 value
    ) internal returns (address token, uint256 tokenId) {
        bytes32 salt = _salt(tokenBelowWokb, creator, name, symbol);
        vm.prank(creator);
        (token, tokenId,) = factory.launch{value: value}(name, symbol, "meta", recipient, 0, salt, value > 0.01 ether ? 1 : 0);
    }

    function _salt(bool tokenBelowWokb, address creator, string memory name, string memory symbol)
        internal
        view
        returns (bytes32)
    {
        for (uint256 i = 1; i < 400; i++) {
            bytes32 salt = bytes32(i);
            address predicted = factory.predictToken(creator, name, symbol, salt);
            if (tokenBelowWokb && predicted < WOKB) return salt;
            if (!tokenBelowWokb && predicted > WOKB) return salt;
        }
        revert("salt");
    }

    function _assertLpLocked(uint256 tokenId) internal {
        (,,,,,,, uint128 liquidity,,,,) = INonfungiblePositionManager(NPM).positions(tokenId);
        assertGt(liquidity, 0);

        vm.expectRevert();
        INonfungiblePositionManager(NPM).decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: tokenId,
                liquidity: liquidity,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp
            })
        );
        vm.prank(trader);
        vm.expectRevert();
        INonfungiblePositionManager(NPM).decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: tokenId,
                liquidity: liquidity,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp
            })
        );
        vm.prank(owner);
        vm.expectRevert();
        INonfungiblePositionManager(NPM).safeTransferFrom(address(locker), owner, tokenId);

        (bool withdrawOk,) = address(locker).call(abi.encodeWithSignature("withdraw(uint256)", tokenId));
        (bool decreaseOk,) =
            address(locker).call(abi.encodeWithSignature("decreaseLiquidity(uint256,uint128)", tokenId, liquidity));
        (bool transferOk,) = address(locker).call(
            abi.encodeWithSignature("transferFrom(address,address,uint256)", address(locker), owner, tokenId)
        );
        (bool burnOk,) = address(locker).call(abi.encodeWithSignature("burn(uint256)", tokenId));
        (bool rescueOk,) = address(locker).call(abi.encodeWithSignature("rescue(uint256)", tokenId));
        (bool approveOk,) = address(locker).call(abi.encodeWithSignature("approve(address,uint256)", stranger, tokenId));
        (bool approvalAllOk,) =
            address(locker).call(abi.encodeWithSignature("setApprovalForAll(address,bool)", stranger, true));
        (bool safeTransferOk,) = address(locker).call(
            abi.encodeWithSignature("safeTransferFrom(address,address,uint256)", address(locker), stranger, tokenId)
        );
        assertFalse(withdrawOk || decreaseOk || transferOk || burnOk || rescueOk || approveOk || approvalAllOk || safeTransferOk);
        vm.prank(owner);
        vm.expectRevert();
        INonfungiblePositionManager(NPM).decreaseLiquidity(
            INonfungiblePositionManager.DecreaseLiquidityParams({
                tokenId: tokenId,
                liquidity: liquidity,
                amount0Min: 0,
                amount1Min: 0,
                deadline: block.timestamp
            })
        );
        assertEq(INonfungiblePositionManager(NPM).ownerOf(tokenId), address(locker));
    }

    function _buy(address who, address token, uint256 okbIn) internal {
        vm.startPrank(who);
        IWOKB(WOKB).deposit{value: okbIn}();
        IERC20(WOKB).approve(SWAP_ROUTER, okbIn);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: who,
                amountIn: okbIn,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
    }

    function _buyAllowDust(address who, address token, uint256 okbIn) internal {
        vm.startPrank(who);
        IWOKB(WOKB).deposit{value: okbIn}();
        IERC20(WOKB).approve(SWAP_ROUTER, okbIn);
        try ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: who,
                amountIn: okbIn,
                amountOutMinimum: 0,
                sqrtPriceLimitX96: 0
            })
        ) {} catch {}
        vm.stopPrank();
    }

    function _sell(address who, address token, uint256 amount) internal {
        vm.startPrank(who);
        IERC20(token).approve(SWAP_ROUTER, amount);
        uint256 wokbOut = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: WOKB,
                fee: 10_000,
                recipient: who,
                amountIn: amount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        IWOKB(WOKB).withdraw(wokbOut);
        vm.stopPrank();
    }
}
