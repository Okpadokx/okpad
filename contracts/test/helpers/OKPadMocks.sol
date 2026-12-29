// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {
    INonfungiblePositionManager,
    ISwapRouter02,
    IUniswapV3Factory,
    IUniswapV3Pool,
    IWOKB
} from "../../src/interfaces/uniswap/IUniswapV3.sol";

/// @notice Local WOKB used by offline Foundry suites. Not a mainnet dependency.
contract MockWOKB is ERC20("Wrapped OKB", "WOKB"), IWOKB {
    function deposit() external payable override {
        _mint(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external override {
        _burn(msg.sender, amount);
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        require(ok, "WOKB: withdraw failed");
    }

    function approve(address spender, uint256 amount) public override(ERC20, IWOKB) returns (bool) {
        return super.approve(spender, amount);
    }

    function balanceOf(address account) public view override(ERC20, IWOKB) returns (uint256) {
        return super.balanceOf(account);
    }

    function transfer(address to, uint256 amount) public override(ERC20, IWOKB) returns (bool) {
        return super.transfer(to, amount);
    }

    receive() external payable {
        _mint(msg.sender, msg.value);
    }
}

contract MockQuoteERC20 is ERC20 {
    uint8 private immutable _decimals;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        _decimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockV3Pool is IUniswapV3Pool {
    address public immutable override token0;
    address public immutable override token1;
    uint24 public immutable override fee;
    uint160 public sqrtPriceX96;

    constructor(address token0_, address token1_, uint24 fee_, uint160 sqrtPriceX96_) {
        token0 = token0_;
        token1 = token1_;
        fee = fee_;
        sqrtPriceX96 = sqrtPriceX96_;
    }

    bool public twapEnabled;
    int24 public twapTick;
    uint32 public oldestObservationTimestamp;
    uint16 public observationCardinalityNext = 1;

    function setSqrtPriceX96(uint160 sqrtPriceX96_) external {
        sqrtPriceX96 = sqrtPriceX96_;
    }

    function setTwap(int24 tick_) external {
        twapEnabled = true;
        twapTick = tick_;
        unchecked {
            oldestObservationTimestamp = uint32(block.timestamp) - 300;
        }
    }

    function setTwapWithAge(int24 tick_, uint32 ageSeconds) external {
        twapEnabled = true;
        twapTick = tick_;
        unchecked {
            oldestObservationTimestamp = uint32(block.timestamp) - ageSeconds;
        }
    }

    function increaseObservationCardinalityNext(uint16 next) external override {
        if (next > observationCardinalityNext) {
            observationCardinalityNext = next;
        }
    }

    function slot0() external view override returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (sqrtPriceX96, 0, 0, 1, observationCardinalityNext, 0, true);
    }

    function observations(uint256) external view override returns (uint32, int56, uint160, bool) {
        if (!twapEnabled) return (uint32(block.timestamp), 0, 0, true);
        return (oldestObservationTimestamp, 0, 0, true);
    }

    function observe(uint32[] calldata secondsAgos)
        external
        view
        override
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s)
    {
        require(twapEnabled, "OLD");
        tickCumulatives = new int56[](secondsAgos.length);
        secondsPerLiquidityCumulativeX128s = new uint160[](secondsAgos.length);
        for (uint256 i = 0; i < secondsAgos.length; i++) {
            tickCumulatives[i] = -int56(twapTick) * int56(uint56(secondsAgos[i]));
        }
    }
}

contract MockV3Factory is IUniswapV3Factory {
    mapping(bytes32 => address) internal _pools;

    function getPool(address tokenA, address tokenB, uint24 fee) external view override returns (address) {
        (address t0, address t1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        return _pools[keccak256(abi.encode(t0, t1, fee))];
    }

    function registerPool(address token0, address token1, uint24 fee, address pool) external {
        _pools[keccak256(abi.encode(token0, token1, fee))] = pool;
    }

    function feeAmountTickSpacing(uint24 fee) external pure override returns (int24) {
        if (fee == 10_000) return 200;
        if (fee == 3_000) return 60;
        if (fee == 500) return 10;
        return 0;
    }
}

contract MockPositionManager is INonfungiblePositionManager {
    struct PositionData {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        uint128 owed0;
        uint128 owed1;
    }

    MockV3Factory public immutable v3Factory;
    uint256 public nextTokenId = 1;
    mapping(uint256 => address) internal _owners;
    mapping(uint256 => PositionData) internal _positions;

    constructor(MockV3Factory v3Factory_) {
        v3Factory = v3Factory_;
    }

    function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)
        external
        payable
        override
        returns (address pool)
    {
        pool = v3Factory.getPool(token0, token1, fee);
        if (pool == address(0)) {
            pool = address(new MockV3Pool(token0, token1, fee, sqrtPriceX96));
            v3Factory.registerPool(token0, token1, fee, pool);
        }
    }

    function mint(MintParams calldata params)
        external
        payable
        override
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)
    {
        if (params.amount0Desired > 0) {
            IERC20(params.token0).transferFrom(msg.sender, address(this), params.amount0Desired);
        }
        if (params.amount1Desired > 0) {
            IERC20(params.token1).transferFrom(msg.sender, address(this), params.amount1Desired);
        }
        tokenId = nextTokenId++;
        liquidity = 1_000_000;
        amount0 = params.amount0Desired;
        amount1 = params.amount1Desired;
        _owners[tokenId] = params.recipient;
        _positions[tokenId] = PositionData({
            token0: params.token0,
            token1: params.token1,
            fee: params.fee,
            tickLower: params.tickLower,
            tickUpper: params.tickUpper,
            liquidity: liquidity,
            owed0: 0,
            owed1: 0
        });
    }

    function accrueFees(uint256 tokenId, uint128 fee0, uint128 fee1) external {
        PositionData storage p = _positions[tokenId];
        p.owed0 += fee0;
        p.owed1 += fee1;
    }

    function collect(CollectParams calldata params)
        external
        payable
        override
        returns (uint256 amount0, uint256 amount1)
    {
        require(_owners[params.tokenId] == msg.sender, "MockNPM: not owner");
        PositionData storage p = _positions[params.tokenId];
        amount0 = p.owed0 < params.amount0Max ? p.owed0 : params.amount0Max;
        amount1 = p.owed1 < params.amount1Max ? p.owed1 : params.amount1Max;
        p.owed0 -= uint128(amount0);
        p.owed1 -= uint128(amount1);
        if (amount0 > 0) IERC20(p.token0).transfer(params.recipient, amount0);
        if (amount1 > 0) IERC20(p.token1).transfer(params.recipient, amount1);
    }

    function ownerOf(uint256 tokenId) external view override returns (address) {
        return _owners[tokenId];
    }

    function positions(uint256 tokenId)
        external
        view
        override
        returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128)
    {
        PositionData storage p = _positions[tokenId];
        return (0, address(0), p.token0, p.token1, p.fee, p.tickLower, p.tickUpper, p.liquidity, 0, 0, p.owed0, p.owed1);
    }

    function safeTransferFrom(address from, address to, uint256 tokenId) external override {
        require(_owners[tokenId] == from && msg.sender == from, "MockNPM: unauthorized");
        _owners[tokenId] = to;
        if (to.code.length > 0) {
            bytes4 retval = IERC721Receiver(to).onERC721Received(msg.sender, from, tokenId, "");
            require(retval == IERC721Receiver.onERC721Received.selector, "MockNPM: rejected");
        }
    }

    function burn(uint256) external payable override {
        revert("MockNPM: locked");
    }

    function decreaseLiquidity(DecreaseLiquidityParams calldata) external payable override returns (uint256, uint256) {
        revert("MockNPM: locked");
    }

    function seedRouter(address token, address router, uint256 amount) external {
        IERC20(token).transfer(router, amount);
    }
}

/// @notice Deterministic swap router: 1 WOKB buys 10,000 launch tokens, and the reverse divides by 10,000.
///         ERC-20 quote swaps use the same 10,000 rate when the input is not WOKB.
contract MockSwapRouter is ISwapRouter02 {
    address public immutable wokb;

    constructor(address wokb_) {
        wokb = wokb_;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        override
        returns (uint256 amountOut)
    {
        IERC20(params.tokenIn).transferFrom(msg.sender, address(this), params.amountIn);
        if (params.tokenIn == wokb) {
            amountOut = params.amountIn * 10_000;
        } else {
            amountOut = params.amountIn / 10_000;
        }
        uint256 avail = IERC20(params.tokenOut).balanceOf(address(this));
        if (amountOut > avail) amountOut = avail;
        require(amountOut >= params.amountOutMinimum && amountOut > 0, "MockRouter: slippage");
        IERC20(params.tokenOut).transfer(params.recipient, amountOut);
    }

    function exactInput(ExactInputParams calldata params) external payable override returns (uint256 amountOut) {
        require(params.path.length >= 43, "MockRouter: short path");
        address tokenIn = address(bytes20(params.path[0:20]));
        address tokenOut = address(bytes20(params.path[params.path.length - 20:params.path.length]));
        IERC20(tokenIn).transferFrom(msg.sender, address(this), params.amountIn);
        if (tokenIn == wokb) {
            amountOut = params.amountIn * 10_000;
        } else {
            amountOut = params.amountIn / 10_000;
        }
        uint256 avail = IERC20(tokenOut).balanceOf(address(this));
        if (amountOut > avail) amountOut = avail;
        require(amountOut >= params.amountOutMinimum && amountOut > 0, "MockRouter: slippage");
        IERC20(tokenOut).transfer(params.recipient, amountOut);
    }
}
