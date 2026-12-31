// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FeeRouter} from "../../src/FeeRouter.sol";
import {LpLocker} from "../../src/LpLocker.sol";
import {DirectLaunchFactory} from "../../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../../src/LaunchpadTokenDeployer.sol";
import {TaxRouter} from "../../src/TaxRouter.sol";
import {HolderDividendFactory} from "../../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../../src/HolderDividendPool.sol";
import {
    INonfungiblePositionManager,
    ISwapRouter02,
    IUniswapV3Factory,
    IUniswapV3Pool,
    IWOKB
} from "../../src/interfaces/uniswap/IUniswapV3.sol";

/// @notice Shared X Layer 196 fork wiring for the live V1.6 contracts.
abstract contract PrelaunchForkBase is Test {
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address internal constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address internal constant V3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address internal constant NPM = 0x315e413A11AB0df498eF83873012430ca36638Ae;
    address internal constant SWAP_ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;

    address internal constant FEE_ROUTER = 0x8F8C14014d215aD892454F93cfbb925073b1B8cF;
    address internal constant LP_LOCKER = 0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64;
    address internal constant TOKEN_DEPLOYER = 0x04dC30216042379926887F1B29beFF071c891233;
    address internal constant FACTORY = 0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe;
    address internal constant TAX_ROUTER = 0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D;
    address internal constant DIV_FACTORY = 0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7;
    address internal constant BURN_MAP = 0x049b910DB77F70699cD5Ee253db8e0bFF7b31470;
    address internal constant LIVE_OWNER = 0x448311052223c8B090e9f5d0D5E33881f3AE97af;
    address internal constant TREASURY = 0x3679a78B588e75877017875Da74ea62ea966239A;

    address internal constant LIVE_USDC_TOKEN = 0x4D8224aC4D138F11b22C8Fce2672e59a1981A924;
    address internal constant LIVE_DIV_TOKEN = 0x96Ae336a6DB2548D24e7855b9CE5ec0546b54a69;
    address internal constant LIVE_TAX_TOKEN = 0xD365F16cc68c2C877399B7EFaF37bCc92a887e75;

    FeeRouter public feeRouter;
    LpLocker public locker;
    DirectLaunchFactory public factory;
    LaunchpadTokenDeployer public tokenDeployer;
    TaxRouter public taxRouter;
    HolderDividendFactory public divFactory;

    address public creator = address(0xC0FFEE);
    address public trader = address(0xB0B);
    address public attacker = address(0xBAD);
    address public keeper = address(0xCEE);

    function _forkLive() internal {
        vm.createSelectFork("https://rpc.xlayer.tech");
        assertEq(block.chainid, 196, "X Layer");
        feeRouter = FeeRouter(payable(FEE_ROUTER));
        locker = LpLocker(payable(LP_LOCKER));
        factory = DirectLaunchFactory(FACTORY);
        tokenDeployer = LaunchpadTokenDeployer(TOKEN_DEPLOYER);
        taxRouter = TaxRouter(payable(TAX_ROUTER));
        divFactory = HolderDividendFactory(DIV_FACTORY);

        assertEq(factory.owner(), LIVE_OWNER);
        assertEq(feeRouter.owner(), LIVE_OWNER);
        assertEq(locker.owner(), LIVE_OWNER);
        assertEq(tokenDeployer.owner(), LIVE_OWNER);
        assertEq(divFactory.owner(), LIVE_OWNER);
        assertEq(feeRouter.platformTreasury(), TREASURY);
        assertTrue(feeRouter.wiringLocked());
        assertTrue(locker.factoryLocked());

        vm.deal(creator, 5_000 ether);
        vm.deal(trader, 5_000 ether);
        vm.deal(attacker, 5_000 ether);
        vm.deal(keeper, 10 ether);
        vm.deal(LIVE_OWNER, 10 ether);
    }

    function _launchOkb(address who, string memory name, string memory symbol, bytes32 salt, uint256 buyOkb)
        internal
        returns (address token, uint256 positionId)
    {
        uint256 fee = factory.launchFeeOKB();
        vm.prank(who);
        (token, positionId,) = factory.launch{value: fee + buyOkb}(name, symbol, "", who, 0, salt, 0);
    }

    function _launchDiv(address who, bytes32 salt) internal returns (address token, uint256 positionId, address pool) {
        uint256 fee = factory.launchFeeOKB();
        vm.prank(who);
        (token, positionId,) = factory.launch{value: fee}("Div Audit", "DAUD", "", address(divFactory), 0, salt, 0);
        pool = divFactory.poolOf(token);
    }

    function _buyOkb(address who, address token, uint256 okbAmount) internal returns (uint256 out) {
        vm.startPrank(who);
        IWOKB(WOKB).deposit{value: okbAmount}();
        IERC20(WOKB).approve(SWAP_ROUTER, okbAmount);
        out = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: who,
                amountIn: okbAmount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
    }

    function _sellOkb(address who, address token, uint256 tokenAmount) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(token).approve(SWAP_ROUTER, tokenAmount);
        out = ISwapRouter02(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: token,
                tokenOut: WOKB,
                fee: 10_000,
                recipient: who,
                amountIn: tokenAmount,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        uint256 wokbBal = IERC20(WOKB).balanceOf(who);
        if (wokbBal > 0) IWOKB(WOKB).withdraw(wokbBal);
        vm.stopPrank();
    }

    function _poolOf(address token, address quote) internal view returns (address) {
        return IUniswapV3Factory(V3_FACTORY).getPool(token, quote, 10_000);
    }

    function _buildTwap(address token, uint256 steps) internal {
        try feeRouter.growMainPoolOracle(2000) {} catch {}
        for (uint256 i = 0; i < steps; i++) {
            vm.warp(block.timestamp + 300);
            vm.roll(block.number + 150);
            _buyOkb(trader, token, 0.05 ether);
        }
        vm.warp(block.timestamp + 60);
        vm.roll(block.number + 60);
    }

    function _endsWith0c0c(address a) internal pure returns (bool) {
        return uint16(uint160(a)) == 0x0c0c;
    }

    function _mine0c0cSalt(address who, string memory name, string memory symbol)
        internal
        view
        returns (bytes32 salt, address predicted)
    {
        for (uint256 i = 1; i < 400_000; i++) {
            salt = bytes32(i);
            predicted = factory.predictToken(who, name, symbol, salt);
            if (_endsWith0c0c(predicted)) return (salt, predicted);
        }
        revert("no 0C0C salt");
    }
}

/// @dev Pays native OKB, then tries to claim again.
contract ReenterCreatorClaim {
    FeeRouter public immutable router;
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

/// @dev Tries to re-enter pokeBuyback from the caller reward.
contract ReenterBuyback {
    FeeRouter public immutable router;
    uint256 public hits;

    constructor(FeeRouter router_) {
        router = router_;
    }

    receive() external payable {
        hits += 1;
        if (hits == 1) {
            try router.pokeBuyback() {} catch {}
            try router.claimTreasuryFees() {} catch {}
        }
    }
}

/// @dev Tries to re-enter a dividend claim.
contract ReenterDividendClaim {
    HolderDividendPool public pool;
    uint256 public hits;

    function setPool(HolderDividendPool pool_) external {
        pool = pool_;
    }

    receive() external payable {
        hits += 1;
        if (hits == 1 && address(pool) != address(0)) {
            try pool.claim() {} catch {}
        }
    }
}

/// @dev Burns a large gas stipend on receive.
contract GasBurner {
    receive() external payable {
        uint256 start = gasleft();
        while (start - gasleft() < 80_000) {}
    }
}

/// @dev Fee-on-transfer ERC-20 used only as a quote probe.
contract FeeOnTransferQuote {
    string public name = "Fee Quote";
    string public symbol = "FQT";
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public immutable feeBps;

    constructor(uint8 decimals_, uint256 feeBps_) {
        decimals = decimals_;
        feeBps = feeBps_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - amount;
        }
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) internal {
        balanceOf[from] -= amount;
        uint256 fee = (amount * feeBps) / 10_000;
        balanceOf[to] += amount - fee;
        if (fee > 0) {
            balanceOf[address(0xdead)] += fee;
            totalSupply -= fee;
        }
    }
}
