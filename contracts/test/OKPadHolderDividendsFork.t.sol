// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {MockHookedLaunchToken, MockFeeRouter, MockLpLocker} from "./OKPadHolderDividends.t.sol";

/// @notice Fork sanity test for the automatic time-weighted HolderDividendFactory + HolderDividendPool
///         against X Layer Mainnet (196) canonical infrastructure addresses.
contract OKPadHolderDividendsForkTest is Test {
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    address internal constant POSITION_MANAGER = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address internal constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;

    address internal owner = address(0x0A11CE);
    address internal launchFactory = address(0xFAc7021);
    address internal v3Pool = address(0x9001);
    address internal holderA = address(0xA11CE);
    address internal holderB = address(0xB0B);

    function test_Fork_XLayer196_AutoDividendPoolDeployAndRoundPayout() public {
        vm.createSelectFork("https://rpc.xlayer.tech");
        assertEq(block.chainid, 196);

        MockFeeRouter feeRouter = new MockFeeRouter();
        MockLpLocker locker = new MockLpLocker(feeRouter);

        uint256 g0 = gasleft();
        HolderDividendFactory dividendFactory = new HolderDividendFactory(
            owner,
            address(feeRouter),
            launchFactory,
            address(locker),
            SWAP_ROUTER,
            POSITION_MANAGER,
            V3_FACTORY,
            WOKB
        );
        console2.log("HolderDividendFactory deploy gas:", g0 - gasleft());
        vm.prank(owner);
        dividendFactory.setTaxRouter(address(0x7A4007));

        MockHookedLaunchToken token = new MockHookedLaunchToken(v3Pool);
        address predicted = dividendFactory.predictPool(address(token));

        vm.prank(launchFactory);
        address deployed = dividendFactory.deployPoolForLaunch(address(token), v3Pool, WOKB);
        assertEq(deployed, predicted);

        HolderDividendPool pool = HolderDividendPool(payable(deployed));
        token.setDividendPool(deployed);

        vm.startPrank(v3Pool);
        token.transfer(holderA, 100 ether);
        token.transfer(holderB, 100 ether);
        vm.stopPrank();

        skip(300);
        vm.deal(address(this), 10 ether);
        feeRouter.creditNative{value: 2 ether}(deployed);
        pool.syncRewards();

        address[] memory batch = new address[](2);
        batch[0] = holderA;
        batch[1] = holderB;
        (uint256 paidCount, uint256 totalPaid) = pool.batchClaimFor(batch);
        assertEq(paidCount, 2);
        assertApproxEqAbs(totalPaid, 2 ether, 2);
        assertLe(totalPaid, 2 ether);
    }
}
