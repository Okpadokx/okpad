// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {IUniswapV3Factory, IUniswapV3Pool} from "../src/interfaces/uniswap/IUniswapV3.sol";

/// @notice X Layer Mainnet (196) fork test for OKPad V1.6 owner safety and 300-slot launch gas.
contract V1_6OwnerSafetyForkTest is Test {
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address internal constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address internal constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address internal constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;

    address internal owner = address(this);
    address internal safe = address(0x5AFE0001);
    address internal creator = address(0xC2EA702);
    address internal treasury = 0x3679a78B588e75877017875Da74ea62ea966239A;

    FeeRouter internal feeRouter;
    LpLocker internal locker;
    LaunchpadTokenDeployer internal tokenDeployer;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;

    function setUp() public {
        vm.createSelectFork("https://rpc.xlayer.tech");
        assertEq(block.chainid, 196);
        vm.deal(owner, 100 ether);
        vm.deal(creator, 100 ether);

        feeRouter = new FeeRouter(owner, treasury, WOKB, SWAP_ROUTER, V3_FACTORY);
        locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB, address(tokenDeployer)
        );
        tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), SWAP_ROUTER, WOKB);
        divFactory = new HolderDividendFactory(
            owner, address(feeRouter), address(factory), address(locker), SWAP_ROUTER, NPM, V3_FACTORY, WOKB
        );
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        factory.setQuote(USDC, true, 6, 3_000_000_000, 9_375_000_000, 18_750_000_000);
    }

    function test_Fork_V1_6_LaunchesSet300SlotsAndStayWithinWalletGas() public {
        vm.startPrank(creator);

        uint256 g0 = gasleft();
        (address t1,,) = factory.launch{value: 0.01 ether}("PlainOKB", "POKB", "ipfs://m", creator, 0, bytes32(uint256(1)), 0);
        uint256 plainGas = g0 - gasleft();
        console2.log("Plain OKB launch gas (300 slots):", plainGas);
        (,,,, uint16 card1,,) = IUniswapV3Pool(IUniswapV3Factory(V3_FACTORY).getPool(t1, WOKB, 10_000)).slot0();
        assertEq(card1, 300);
        assertLt(plainGas, 16_000_000);

        g0 = gasleft();
        (address t2,,) = factory.launchQuoted{value: 0.11 ether}(
            "DivOKBBuy", "DOKBB", "ipfs://m", address(divFactory), 0, bytes32(uint256(2)), 1, WOKB, 200, 0
        );
        uint256 divBuyGas = g0 - gasleft();
        console2.log("Dividend OKB + buy + tax gas (300 slots):", divBuyGas);
        (,,,, uint16 card2,,) = IUniswapV3Pool(IUniswapV3Factory(V3_FACTORY).getPool(t2, WOKB, 10_000)).slot0();
        assertEq(card2, 300);
        assertLt(divBuyGas, 16_000_000);

        g0 = gasleft();
        (address t3,,) = factory.launchQuoted{value: 0.01 ether}(
            "DivUSDC", "DUSDC", "ipfs://m", address(divFactory), 0, bytes32(uint256(3)), 0, USDC, 200, 0
        );
        uint256 divUsdcGas = g0 - gasleft();
        console2.log("Dividend USDC + tax gas (300 slots):", divUsdcGas);
        (,,,, uint16 card3,,) = IUniswapV3Pool(IUniswapV3Factory(V3_FACTORY).getPool(t3, USDC, 10_000)).slot0();
        assertEq(card3, 300);
        assertLt(divUsdcGas, 16_000_000);

        vm.stopPrank();
    }

    function test_Fork_V1_6_FeeCapAndTwoStepOwnershipHandoff() public {
        assertEq(factory.MAX_LAUNCH_FEE_OKB(), 1 ether);
        factory.setLaunchFeeOKB(1 ether);
        vm.expectRevert(DirectLaunchFactory.LaunchFeeTooHigh.selector);
        factory.setLaunchFeeOKB(1 ether + 1);
        factory.setLaunchFeeOKB(0.01 ether);

        Ownable2Step[5] memory ownables = [
            Ownable2Step(address(feeRouter)),
            Ownable2Step(address(locker)),
            Ownable2Step(address(tokenDeployer)),
            Ownable2Step(address(factory)),
            Ownable2Step(address(divFactory))
        ];

        for (uint256 i = 0; i < ownables.length; i++) {
            ownables[i].transferOwnership(safe);
            assertEq(ownables[i].owner(), owner);
            assertEq(ownables[i].pendingOwner(), safe);
            vm.prank(safe);
            ownables[i].acceptOwnership();
            assertEq(ownables[i].owner(), safe);
            assertEq(ownables[i].pendingOwner(), address(0));
        }
    }
}
