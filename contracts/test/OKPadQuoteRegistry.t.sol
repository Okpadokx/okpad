// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {MockPositionManager, MockQuoteERC20, MockSwapRouter, MockV3Factory, MockWOKB} from "./helpers/OKPadMocks.sol";

/// @notice Quote registry admin guard, preset validation, and enable/disable behavior.
contract OKPadQuoteRegistryTest is Test {
    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    MockQuoteERC20 internal quote;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;

    address internal owner = address(this);
    address internal treasury = address(0xFEE);
    address internal stranger = address(0xBAD);
    address internal creator = address(0xC0FFEE);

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
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        vm.deal(creator, 10 ether);
    }

    function test_ConstructorEnablesWokbPresets() public view {
        assertEq(factory.allowedQuoteCount(), 1);
        assertEq(factory.allowedQuotes(0), address(wokb));
        (bool allowed, uint8 decimals, uint256 p0, uint256 p1, uint256 p2) = factory.quoteConfig(address(wokb));
        assertTrue(allowed);
        assertEq(decimals, 18);
        assertEq(p0, 32 ether);
        assertEq(p1, 100 ether);
        assertEq(p2, 200 ether);
        assertEq(factory.startingMcForPreset(0), 32 ether);
        assertEq(factory.startingMcForPreset(1), 100 ether);
        assertEq(factory.startingMcForPreset(2), 200 ether);
    }

    function test_SetQuoteRejectsNonOwnerAndZeroAddress() public {
        vm.prank(stranger);
        vm.expectRevert();
        factory.setQuote(address(quote), true, 6, 1, 2, 3);

        vm.expectRevert(DirectLaunchFactory.ZeroAddress.selector);
        factory.setQuote(address(0), true, 6, 1, 2, 3);
    }

    function test_EnabledQuoteRequiresNonZeroPresets() public {
        vm.expectRevert(DirectLaunchFactory.InvalidPreset.selector);
        factory.setQuote(address(quote), true, 6, 0, 2, 3);
        vm.expectRevert(DirectLaunchFactory.InvalidPreset.selector);
        factory.setQuote(address(quote), true, 6, 1, 0, 3);
        vm.expectRevert(DirectLaunchFactory.InvalidPreset.selector);
        factory.setQuote(address(quote), true, 6, 1, 2, 0);
        assertEq(factory.allowedQuoteCount(), 1);
    }

    function test_EnableDisableAndReenableDoesNotDuplicateListing() public {
        factory.setQuote(address(quote), true, 6, 3_000e6, 9_375e6, 18_750e6);
        assertEq(factory.allowedQuoteCount(), 2);
        assertEq(factory.startingMcForQuotePreset(address(quote), 0), 3_000e6);
        assertEq(factory.startingMcForQuotePreset(address(quote), 1), 9_375e6);
        assertEq(factory.startingMcForQuotePreset(address(quote), 2), 18_750e6);

        factory.setQuote(address(quote), false, 6, 3_000e6, 9_375e6, 18_750e6);
        (bool allowed,,,,) = factory.quoteConfig(address(quote));
        assertFalse(allowed);
        // Disabling clears permission but does not remove the historical listing.
        assertEq(factory.allowedQuoteCount(), 2);
        vm.expectRevert(DirectLaunchFactory.QuoteNotAllowed.selector);
        factory.startingMcForQuotePreset(address(quote), 0);

        vm.prank(creator);
        vm.expectRevert(DirectLaunchFactory.QuoteNotAllowed.selector);
        factory.launchQuoted{value: 0.01 ether}(
            "Disabled", "OFF", "", creator, 0, bytes32(uint256(1)), 0, address(quote), 0, 0
        );

        factory.setQuote(address(quote), true, 6, 4_000e6, 10_000e6, 20_000e6);
        (bool allowedAgain,, uint256 p0,,) = factory.quoteConfig(address(quote));
        assertTrue(allowedAgain);
        assertEq(p0, 4_000e6);
        assertEq(factory.allowedQuoteCount(), 2);
    }

    function test_InvalidPresetIndexReverts() public {
        vm.expectRevert(DirectLaunchFactory.InvalidPreset.selector);
        factory.startingMcForPreset(3);
    }

    function test_EnabledQuoteCanLaunchAndStoresQuote() public {
        factory.setQuote(address(quote), true, 6, 3_000e6, 9_375e6, 18_750e6);
        vm.prank(creator);
        (address token, uint256 positionId,) = factory.launchQuoted{value: 0.01 ether}(
            "Quoted", "QTD", "", creator, 1, bytes32(uint256(2)), 0, address(quote), 0, 0
        );
        assertTrue(factory.isLaunchToken(token));
        assertEq(factory.quoteOf(token), address(quote));
        assertEq(locker.positionOf(token), positionId);
        assertEq(npm.ownerOf(positionId), address(locker));
    }
}
