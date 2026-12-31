// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {DirectLaunchFactory} from "../../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../../src/FeeRouter.sol";
import {HolderDividendFactory} from "../../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../../src/HolderDividendPool.sol";
import {LpLocker} from "../../src/LpLocker.sol";
import {TaxRouter} from "../../src/TaxRouter.sol";
import {ISwapRouter02} from "../../src/interfaces/uniswap/IUniswapV3.sol";
import {MockWOKB} from "./OKPadMocks.sol";

interface IRealPool {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
    function liquidity() external view returns (uint128);
    function swap(address, bool, int256, uint160, bytes calldata) external returns (int256, int256);
    function mint(address, int24, int24, uint128, bytes calldata) external returns (uint256, uint256);
    function burn(int24, int24, uint128) external returns (uint256, uint256);
    function collect(address, int24, int24, uint128, uint128) external returns (uint128, uint128);
    function token0() external view returns (address);
    function token1() external view returns (address);
}

interface IRealNpm {
    function ownerOf(uint256) external view returns (address);
    function getApproved(uint256) external view returns (address);
    function positions(uint256)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128);
}

contract PlainQuote is ERC20 {
    uint8 private immutable _d;

    constructor(uint8 d_) ERC20("Quote", "Q") {
        _d = d_;
    }

    function decimals() public view override returns (uint8) {
        return _d;
    }

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }
}

/// Talks to a pool directly, paying callbacks from its own balance.
contract PoolTrader {
    function swap(address pool, bool zeroForOne, int256 amount, uint160 limit) external returns (int256 a0, int256 a1) {
        return IRealPool(pool).swap(address(this), zeroForOne, amount, limit, "");
    }

    function add(address pool, int24 lo, int24 hi, uint128 liq) external {
        IRealPool(pool).mint(address(this), lo, hi, liq, "");
    }

    function remove(address pool, int24 lo, int24 hi, uint128 liq) external {
        IRealPool(pool).burn(lo, hi, liq);
        IRealPool(pool).collect(address(this), lo, hi, type(uint128).max, type(uint128).max);
    }

    function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        if (a0 > 0) IERC20(IRealPool(msg.sender).token0()).transfer(msg.sender, uint256(a0));
        if (a1 > 0) IERC20(IRealPool(msg.sender).token1()).transfer(msg.sender, uint256(a1));
    }

    function uniswapV3MintCallback(uint256 a0, uint256 a1, bytes calldata) external {
        if (a0 > 0) IERC20(IRealPool(msg.sender).token0()).transfer(msg.sender, a0);
        if (a1 > 0) IERC20(IRealPool(msg.sender).token1()).transfer(msg.sender, a1);
    }
}

/// OKPad wired to the real Uniswap V3 factory, position manager and SwapRouter02 bytecode.
abstract contract RealV3Base is Test {
    uint160 internal constant MIN_S = 4295128740;
    uint160 internal constant MAX_S = 1461446703485210103287273052203988822378723970341;

    MockWOKB internal wokb;
    address internal v3f;
    address internal npm;
    ISwapRouter02 internal router;
    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    HolderDividendFactory internal divFactory;
    PlainQuote internal usd;
    PlainQuote internal btc;
    address internal creator = address(0xC0FFEE);
    uint256 internal saltSeed;

    function _create(string memory name, bytes memory args) private returns (address a) {
        bytes memory code =
            abi.encodePacked(vm.parseBytes(vm.readFile(string.concat("test/fixtures/", name, ".hex"))), args);
        assembly {
            a := create(0, add(code, 0x20), mload(code))
        }
        require(a != address(0), name);
    }

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        wokb = new MockWOKB();
        v3f = _create("UniswapV3Factory", "");
        npm = _create("NonfungiblePositionManager", abi.encode(v3f, address(wokb), address(1)));
        router = ISwapRouter02(_create("SwapRouter02", abi.encode(address(1), v3f, npm, address(wokb))));
        usd = new PlainQuote(6);
        btc = new PlainQuote(8);
        feeRouter = new FeeRouter(address(this), address(0xFEE), address(wokb), address(router), v3f);
        locker = new LpLocker(address(this), npm, address(wokb), address(router), address(feeRouter));
        LaunchpadTokenDeployer td = new LaunchpadTokenDeployer(address(this));
        factory = new DirectLaunchFactory(
            address(this), address(feeRouter), address(locker), npm, v3f, address(router), address(wokb), address(td)
        );
        td.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(router), address(wokb));
        divFactory = new HolderDividendFactory(
            address(this), address(feeRouter), address(factory), address(locker), address(router), npm, v3f,
            address(wokb)
        );
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));
        divFactory.setTaxRouter(address(taxRouter));
        factory.setDividendFactory(address(divFactory));
        factory.setQuote(address(usd), true, 6, 3_000e6, 9_375e6, 18_750e6);
        factory.setQuote(address(btc), true, 8, 3_000_000, 9_375_000, 18_750_000);
        vm.deal(address(this), 10_000_000 ether);
        vm.deal(creator, 1_000 ether);
        wokb.deposit{value: 5_000_000 ether}();
        usd.mint(address(this), 1e18);
        btc.mint(address(this), 1e18);
    }

    function _launch(address q, bool dividends, bool wantToken0, uint16 tax) internal returns (address tk) {
        uint256 fee = factory.launchFeeOKB();
        while (true) {
            bytes32 salt = bytes32(saltSeed++);
            if ((factory.predictToken(creator, "T", "T", salt) < q) != wantToken0) continue;
            vm.prank(creator);
            (tk,,) = factory.launchQuoted{value: fee}(
                "T", "T", "u", dividends ? address(divFactory) : address(0), 0, salt, 0, q, tax, 0
            );
            return tk;
        }
    }

    function _pool(address tk) internal view returns (address) {
        return factory.getTokenInfo(tk).pool;
    }

    function _swap(address who, address tIn, address tOut, uint256 amt) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(tIn).approve(address(router), amt);
        out = router.exactInputSingle(ISwapRouter02.ExactInputSingleParams(tIn, tOut, 10_000, who, amt, 0, 0));
        vm.stopPrank();
    }

    function _tick(address tk) internal view returns (int24 t) {
        (, t,,,,,) = IRealPool(_pool(tk)).slot0();
    }

    /// Token price in quote, scaled by 1e18 of the ratio.
    function _spot(address tk) internal view returns (uint256) {
        (uint160 s,,,,,,) = IRealPool(_pool(tk)).slot0();
        uint256 p = uint256(s) * s >> 64; // Q128
        return tk < factory.quoteOf(tk) ? p * 1e30 >> 128 : (uint256(1e30) << 128) / p;
    }
}
