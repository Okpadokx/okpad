// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {
    MockPositionManager,
    MockQuoteERC20,
    MockSwapRouter,
    MockV3Factory,
    MockWOKB
} from "./helpers/OKPadMocks.sol";

/// @notice Permanent LP NFT custody, fee collection routing, and absence of a withdrawal path.
contract OKPadLpLockerTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal quote;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;

    address internal owner = address(this);
    address internal treasury = address(0xFEE);
    address internal creator = address(0xC0FFEE);
    address internal stranger = address(0xBAD);

    function setUp() public {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));
        quote = new MockQuoteERC20("USD Quote", "USDQ", 6);

        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), address(npm), address(v3Factory), address(swapRouter), address(wokb)
        , address(_tokenDeployer));
        vm.prank(owner);
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        factory.setQuote(address(quote), true, 6, 3_000e6, 9_375e6, 18_750e6);

        vm.deal(creator, 10 ether);
        vm.deal(address(wokb), 1_000 ether);
    }

    function _launch(address quoteAsset, bytes32 salt) internal returns (address token, uint256 positionId) {
        vm.prank(creator);
        (token, positionId,) = factory.launchQuoted{value: 0.01 ether}(
            "Lock Token", "LOCK", "ipfs://lock", creator, 0, salt, 0, quoteAsset, 0, 0
        );
    }

    function test_LaunchLocksLpNftInLockerPermanently() public {
        (address token, uint256 positionId) = _launch(address(wokb), bytes32(uint256(1)));
        assertEq(locker.positionOf(token), positionId);
        assertEq(locker.tokenOfPosition(positionId), token);
        assertEq(npm.ownerOf(positionId), address(locker));

        vm.prank(stranger);
        vm.expectRevert(LpLocker.OnlyFactory.selector);
        locker.lockPosition(token, positionId);

        vm.expectRevert(LpLocker.FactoryAlreadySet.selector);
        locker.setFactory(address(factory));
    }

    function test_NoWithdrawalDecreaseOrTransferPath() public {
        (, uint256 positionId) = _launch(address(wokb), bytes32(uint256(2)));

        string[6] memory sigs = [
            "withdraw(uint256)",
            "withdrawPosition(uint256)",
            "decreaseLiquidity(uint256)",
            "transferPosition(uint256,address)",
            "unlock(uint256)",
            "collectAndWithdraw(uint256)"
        ];
        for (uint256 i = 0; i < sigs.length; i++) {
            (bool ok,) = address(locker).call(abi.encodeWithSignature(sigs[i], positionId));
            assertFalse(ok);
        }

        vm.prank(stranger);
        vm.expectRevert();
        npm.safeTransferFrom(address(locker), stranger, positionId);
        assertEq(npm.ownerOf(positionId), address(locker));
    }

    function test_CollectFeesForTokenRoutesWokbSplit() public {
        (address token, uint256 positionId) = _launch(address(wokb), bytes32(uint256(3)));

        vm.deal(address(this), 1 ether);
        wokb.deposit{value: 1 ether}();
        wokb.transfer(address(npm), 1 ether);
        (,, address token0,,,,,,,,,) = npm.positions(positionId);
        if (token0 == address(wokb)) {
            npm.accrueFees(positionId, 1 ether, 0);
        } else {
            npm.accrueFees(positionId, 0, 1 ether);
        }

        uint256 routed = locker.collectFeesForToken(token);
        assertEq(routed, 1 ether);
        assertEq(feeRouter.creatorFees(creator), 0.7 ether);
        assertEq(feeRouter.treasuryFees(), 0.1 ether);
        assertEq(feeRouter.pendingBuybackOKB(), 0.2 ether);
        assertEq(npm.ownerOf(positionId), address(locker));

        vm.expectRevert(LpLocker.NothingToCollect.selector);
        locker.collectFeesForToken(token);
    }

    function test_CollectFeesForTokenRoutesErc20QuoteSplit() public {
        (address token, uint256 positionId) = _launch(address(quote), bytes32(uint256(4)));
        quote.mint(address(npm), 1_000_000);
        (,, address token0,,,,,,,,,) = npm.positions(positionId);
        if (token0 == address(quote)) {
            npm.accrueFees(positionId, 1_000_000, 0);
        } else {
            npm.accrueFees(positionId, 0, 1_000_000);
        }

        uint256 routedOkb = locker.collectFeesForToken(token);
        assertEq(routedOkb, 0);
        assertEq(feeRouter.creatorFeesQuote(creator, address(quote)), 700_000);
        assertEq(feeRouter.treasuryFeesQuote(address(quote)), 100_000);
        assertEq(feeRouter.pendingBuybackQuote(address(quote)), 200_000);
        assertEq(quote.balanceOf(address(feeRouter)), 1_000_000);
        assertEq(npm.ownerOf(positionId), address(locker));
    }

    function test_CollectUnknownTokenReverts() public {
        vm.expectRevert(LpLocker.UnknownToken.selector);
        locker.collectFeesForToken(address(0xDEAD));
    }

    function test_TokenSideFeesAreSwappedIntoQuoteBeforeRouting() public {
        (address token, uint256 positionId) = _launch(address(wokb), bytes32(uint256(5)));
        uint256 tokenFees = 50_000 ether;
        // Launch supply sits in the mock position manager, which pays token-side fees on collect.
        uint256 npmBal = IERC20(token).balanceOf(address(npm));
        assertGe(npmBal, tokenFees);

        (,, address token0,,,,,,,,,) = npm.positions(positionId);
        if (token0 == token) {
            npm.accrueFees(positionId, uint128(tokenFees), 0);
        } else {
            npm.accrueFees(positionId, 0, uint128(tokenFees));
        }
        wokb.deposit{value: 10 ether}();
        wokb.transfer(address(swapRouter), 10 ether);

        uint256 routed = locker.collectFeesForToken(token, tokenFees / 10_000);
        assertEq(routed, tokenFees / 10_000);
        assertEq(locker.pendingTokenFees(token), 0);
        (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare) = feeRouter.previewSplit(routed);
        assertEq(feeRouter.creatorFees(creator), creatorShare);
        assertEq(feeRouter.treasuryFees(), treasuryShare);
        assertEq(feeRouter.pendingBuybackOKB(), buybackShare);
    }
}
