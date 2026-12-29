// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {INonfungiblePositionManager, ISwapRouter02, IUniswapV3Factory, IWOKB} from
    "../src/interfaces/uniswap/IUniswapV3.sol";

/// @notice Mainnet 196 fork bootstrap E2E: one V3 test token, no main token.
contract VerifyMainnetE2E is Script {
    address public constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address public constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address public constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address public constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;

    function run() external {
        require(block.chainid == 196, "expected X Layer Mainnet 196");

        uint256 ownerPk = vm.envUint("PRIVATE_KEY");
        uint256 feePk = vm.envUint("FEE_RECIPIENT_KEY");
        uint256 traderPk = vm.envUint("TRADER_KEY");
        address owner = vm.addr(ownerPk);
        address feeRecipient = vm.addr(feePk);
        address trader = vm.addr(traderPk);

        vm.startBroadcast(ownerPk);
        FeeRouter feeRouter = new FeeRouter(owner, owner, WOKB, SWAP_ROUTER, V3_FACTORY);
        LpLocker locker = new LpLocker(owner, NPM, WOKB, SWAP_ROUTER, address(feeRouter));
        LaunchpadTokenDeployer tokenDeployer = new LaunchpadTokenDeployer(owner);
        DirectLaunchFactory factory = new DirectLaunchFactory(
            owner, address(feeRouter), address(locker), NPM, V3_FACTORY, SWAP_ROUTER, WOKB, address(tokenDeployer)
        );
        tokenDeployer.setFactory(address(factory));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        vm.stopBroadcast();

        require(feeRouter.mainToken() == address(0), "main unset");
        require(!feeRouter.mainTokenLocked(), "unlocked");

        vm.startBroadcast(traderPk);
        (address token, uint256 tokenId,) =
            factory.launch{value: 0.06 ether}("V3 Fork Test", "V3FT", "v3-fork", feeRecipient, 0, bytes32(uint256(1)), 1);
        vm.stopBroadcast();

        DirectLaunchFactory.TokenInfo memory info = factory.getTokenInfo(token);
        require(INonfungiblePositionManager(NPM).ownerOf(tokenId) == address(locker), "lp locked");
        require(IUniswapV3Factory(V3_FACTORY).getPool(token, WOKB, 10_000) == info.pool, "pool");

        vm.startBroadcast(traderPk);
        _buy(token, 0.2 ether);
        uint256 sellAmt = LaunchpadToken(token).balanceOf(trader) / 4;
        _sell(token, sellAmt);
        locker.collectFees(tokenId);
        vm.stopBroadcast();

        uint256 totalFees = feeRouter.totalFeesCollected();
        uint256 creatorShare = feeRouter.creatorFees(feeRecipient);
        uint256 treasuryShare = feeRouter.treasuryFees();
        uint256 buybackShare = feeRouter.pendingBuybackOKB();
        require(totalFees == creatorShare + treasuryShare + buybackShare, "zero dust");
        require(treasuryShare == (totalFees * 1000) / 10_000, "10pct");
        require(buybackShare == (totalFees * 2000) / 10_000, "20pct");

        vm.prank(owner);
        try feeRouter.executeBuybackAndBurn(1, 1) {
            revert("buyback should revert while main unset");
        } catch {}
        require(feeRouter.pendingBuybackOKB() == buybackShare, "pending kept");

        vm.startBroadcast(ownerPk);
        feeRouter.claimTreasuryFees();
        vm.stopBroadcast();
        vm.startBroadcast(feePk);
        feeRouter.claimCreatorFees();
        vm.stopBroadcast();

        console2.log("FeeRouter", address(feeRouter));
        console2.log("LpLocker", address(locker));
        console2.log("DirectLaunchFactory", address(factory));
        console2.log("token", token);
        console2.log("pool", info.pool);
        console2.log("tokenId", tokenId);
        console2.log("lpOwner", INonfungiblePositionManager(NPM).ownerOf(tokenId));
        console2.log("totalFeesCollectedWei", totalFees);
        console2.log("creatorShareWei", creatorShare);
        console2.log("treasuryShareWei", treasuryShare);
        console2.log("pendingBuybackOKB", buybackShare);
        console2.log("VerifyMainnetE2E passed");
    }

    function _buy(address token, uint256 okbIn) internal {
        IWOKB(WOKB).deposit{value: okbIn}();
        IERC20(WOKB).approve(SWAP_ROUTER, okbIn);
        ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: msg.sender,
                amountIn: okbIn,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
    }

    function _sell(address token, uint256 amount) internal {
        IERC20(token).approve(SWAP_ROUTER, amount);
        uint256 wokbOut = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: WOKB,
                fee: 10_000,
                recipient: msg.sender,
                amountIn: amount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        IWOKB(WOKB).withdraw(wokbOut);
    }
}
