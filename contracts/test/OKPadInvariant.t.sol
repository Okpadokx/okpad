// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {TaxRouter} from "../src/TaxRouter.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {
    INonfungiblePositionManager,
    ISwapRouter02,
    IUniswapV3Factory,
    IUniswapV3Pool,
    IWOKB
} from "../src/interfaces/uniswap/IUniswapV3.sol";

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

    uint16 public observationCardinalityNext = 1;

    function increaseObservationCardinalityNext(uint16 next) external override {
        if (next > observationCardinalityNext) {
            observationCardinalityNext = next;
        }
    }

    function slot0()
        external
        view
        override
        returns (uint160, int24, uint16, uint16, uint16, uint8, bool)
    {
        return (sqrtPriceX96, 0, 0, 1, observationCardinalityNext, 0, true);
    }

    function observations(uint256) external view override returns (uint32, int56, uint160, bool) {
        return (uint32(block.timestamp), 0, 0, true);
    }

    function observe(uint32[] calldata)
        external
        pure
        override
        returns (int56[] memory, uint160[] memory)
    {
        revert("OLD");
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

    function collect(CollectParams calldata params) external payable override returns (uint256 amount0, uint256 amount1) {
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
        returns (
            uint96,
            address,
            address,
            address,
            uint24,
            int24,
            int24,
            uint128,
            uint256,
            uint256,
            uint128,
            uint128
        )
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

    /// @dev Transfers pool-held tokens to the mock swap router so buys/sells can settle against real supply.
    function seedRouter(address token, address router, uint256 amount) external {
        IERC20(token).transfer(router, amount);
    }
}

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
        // Deterministic constant-rate quote: 1 WOKB <-> 10,000 tokens, capped by available balance.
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

    function exactInput(ExactInputParams calldata) external payable override returns (uint256) {
        revert("MockRouter: unused");
    }
}

contract OKPadProtocolHandler is Test {
    DirectLaunchFactory public immutable factory;
    FeeRouter public immutable feeRouter;
    LpLocker public immutable locker;
    TaxRouter public immutable taxRouter;
    MockWOKB public immutable wokb;
    MockPositionManager public immutable npm;
    MockSwapRouter public immutable swapRouter;
    address public immutable treasury;

    address[] public actors;
    address[] public launchedTokens;
    uint256 public launchSeq;

    mapping(address => uint256) public ghostCreatorClaimed;
    uint256 public ghostTreasuryClaimed;
    uint256 public ghostTotalRouted;

    constructor(
        DirectLaunchFactory factory_,
        FeeRouter feeRouter_,
        LpLocker locker_,
        TaxRouter taxRouter_,
        MockWOKB wokb_,
        MockPositionManager npm_,
        MockSwapRouter swapRouter_,
        address treasury_
    ) {
        factory = factory_;
        feeRouter = feeRouter_;
        locker = locker_;
        taxRouter = taxRouter_;
        wokb = wokb_;
        npm = npm_;
        swapRouter = swapRouter_;
        treasury = treasury_;

        actors.push(address(0x1001));
        actors.push(address(0x1002));
        actors.push(address(0x1003));
        actors.push(address(0x1004));
    }

    function launchToken(uint256 creatorSeed, uint256 recipientSeed, uint8 presetSeed, uint16 taxSeed) external {
        if (launchedTokens.length >= 16) return;
        address creator = actors[creatorSeed % actors.length];
        address recipient = actors[recipientSeed % actors.length];
        uint8 preset = uint8(presetSeed % 3);
        uint16 taxBps = uint16(bound(taxSeed, 0, factory.MAX_EXTRA_TAX_BPS()));

        uint256 fee = factory.launchFeeOKB();
        vm.deal(creator, creator.balance + fee);
        bytes32 salt = keccak256(abi.encode("okpad-inv", ++launchSeq));

        vm.prank(creator);
        (address token,,) = factory.launchQuoted{value: fee}(
            "Invariant Token",
            "INVT",
            "ipfs://okpad-invariant",
            recipient,
            preset,
            salt,
            0,
            address(wokb),
            taxBps,
            0
        );

        // Seed 10% of the mock pool's token inventory into MockSwapRouter so traders can buy and sell.
        npm.seedRouter(token, address(swapRouter), 100_000_000 ether);
        launchedTokens.push(token);
    }

    function taxedBuy(uint256 tokenSeed, uint256 traderSeed, uint96 rawAmount) external {
        if (launchedTokens.length == 0) return;
        address token = launchedTokens[tokenSeed % launchedTokens.length];
        address trader = actors[traderSeed % actors.length];
        uint256 okbIn = bound(rawAmount, 0.001 ether, 2 ether);

        vm.deal(trader, trader.balance + okbIn);
        uint256 beforeTotal = feeRouter.totalFeesCollected();

        vm.prank(trader);
        try taxRouter.buyWithOkb{value: okbIn}(token, 1) {
            ghostTotalRouted += feeRouter.totalFeesCollected() - beforeTotal;
        } catch {}
    }

    function taxedSell(uint256 tokenSeed, uint256 traderSeed, uint96 rawFraction) external {
        if (launchedTokens.length == 0) return;
        address token = launchedTokens[tokenSeed % launchedTokens.length];
        address trader = actors[traderSeed % actors.length];
        uint256 bal = IERC20(token).balanceOf(trader);
        if (bal < 10_000) return;

        uint256 sellAmount = bound(rawFraction, 10_000, bal);
        uint256 neededWokb = sellAmount / 10_000;
        if (neededWokb == 0) return;

        // Ensure mock swap router has WOKB backing for the swap output.
        vm.deal(address(this), neededWokb);
        wokb.deposit{value: neededWokb}();
        wokb.transfer(address(swapRouter), neededWokb);

        uint256 beforeTotal = feeRouter.totalFeesCollected();
        vm.startPrank(trader);
        IERC20(token).approve(address(taxRouter), sellAmount);
        try taxRouter.sellForQuote(token, sellAmount, 1) {
            ghostTotalRouted += feeRouter.totalFeesCollected() - beforeTotal;
        } catch {}
        vm.stopPrank();
    }

    function collectLpFees(uint256 tokenSeed, uint96 rawFeeOkb) external {
        if (launchedTokens.length == 0) return;
        address token = launchedTokens[tokenSeed % launchedTokens.length];
        DirectLaunchFactory.TokenInfo memory info = factory.getTokenInfo(token);
        uint128 feeOkb = uint128(bound(rawFeeOkb, 1e12, 1 ether));

        vm.deal(address(this), feeOkb);
        wokb.deposit{value: feeOkb}();
        wokb.transfer(address(npm), feeOkb);

        if (info.tokenIsToken0) {
            npm.accrueFees(info.positionId, 0, feeOkb);
        } else {
            npm.accrueFees(info.positionId, feeOkb, 0);
        }

        uint256 beforeTotal = feeRouter.totalFeesCollected();
        locker.collectFeesForToken(token);
        ghostTotalRouted += feeRouter.totalFeesCollected() - beforeTotal;
    }

    function claimCreator(uint256 actorSeed) external {
        address recipient = actors[actorSeed % actors.length];
        uint256 claimable = feeRouter.creatorFees(recipient);
        if (claimable == 0) return;
        vm.prank(recipient);
        feeRouter.claimCreatorFees();
        ghostCreatorClaimed[recipient] += claimable;
    }

    function claimTreasury() external {
        uint256 claimable = feeRouter.treasuryFees();
        if (claimable == 0) return;
        vm.prank(treasury);
        feeRouter.claimTreasuryFees();
        ghostTreasuryClaimed += claimable;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function launchedCount() external view returns (uint256) {
        return launchedTokens.length;
    }

    receive() external payable {}
}

contract OKPadInvariantTest is StdInvariant, Test {
    address internal constant TREASURY = address(0xBEEF);

    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    FeeRouter internal feeRouter;
    LpLocker internal locker;
    DirectLaunchFactory internal factory;
    TaxRouter internal taxRouter;
    OKPadProtocolHandler internal handler;

    function setUp() public {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));

        feeRouter = new FeeRouter(address(this), TREASURY, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(address(this), address(npm), address(wokb), address(swapRouter), address(feeRouter));
        LaunchpadTokenDeployer _tokenDeployer = new LaunchpadTokenDeployer(address(this));
        factory = new DirectLaunchFactory(
            address(this),
            address(feeRouter),
            address(locker),
            address(npm),
            address(v3Factory),
            address(swapRouter),
            address(wokb)
        , address(_tokenDeployer));
        _tokenDeployer.setFactory(address(factory));
        taxRouter = new TaxRouter(address(factory), address(feeRouter), address(swapRouter), address(wokb));

        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        feeRouter.setTaxRouter(address(taxRouter));

        handler = new OKPadProtocolHandler(factory, feeRouter, locker, taxRouter, wokb, npm, swapRouter, TREASURY);
        targetContract(address(handler));
    }

    /// @notice Every wei routed into FeeRouter is conserved across creator, treasury, and buyback buckets.
    function invariant_TotalFeeConservation() public view {
        uint256 totalCreatorOutstanding;
        uint256 totalCreatorClaimed;
        uint256 n = handler.actorCount();
        for (uint256 i = 0; i < n; i++) {
            address actor = handler.actors(i);
            totalCreatorOutstanding += feeRouter.creatorFees(actor);
            totalCreatorClaimed += handler.ghostCreatorClaimed(actor);
        }

        uint256 accounted = totalCreatorOutstanding + totalCreatorClaimed + feeRouter.treasuryFees()
            + handler.ghostTreasuryClaimed() + feeRouter.pendingBuybackOKB();

        assertEq(feeRouter.totalFeesCollected(), accounted, "fee conservation violated");
        assertEq(feeRouter.totalFeesCollected(), handler.ghostTotalRouted(), "ghost routed mismatch");

        uint256 outstanding =
            totalCreatorOutstanding + feeRouter.treasuryFees() + feeRouter.pendingBuybackOKB();
        assertGe(address(feeRouter).balance, outstanding, "router balance below obligations");
    }

    /// @notice LpLocker retains permanent ownership of every launched LP NFT.
    function invariant_LpLockerOwnsEveryLaunchedLpNft() public view {
        uint256 count = factory.tokenCount();
        assertEq(count, handler.launchedCount(), "token count mismatch");
        for (uint256 i = 0; i < count; i++) {
            address token = factory.tokenAt(i);
            DirectLaunchFactory.TokenInfo memory info = factory.getTokenInfo(token);
            assertEq(npm.ownerOf(info.positionId), address(locker), "LP NFT not owned by LpLocker");
        }
    }

    /// @notice Immutable extra tax never exceeds MAX_EXTRA_TAX_BPS (500 bps).
    function invariant_ExtraTaxNeverExceedsCap() public view {
        uint256 count = factory.tokenCount();
        uint16 cap = factory.MAX_EXTRA_TAX_BPS();
        for (uint256 i = 0; i < count; i++) {
            address token = factory.tokenAt(i);
            assertLe(factory.extraTaxBpsOf(token), cap, "extra tax exceeds 500 bps cap");
        }
    }

    /// @notice Every launched LaunchpadToken preserves its fixed 1,000,000,000 supply.
    function invariant_FixedTokenSupply() public view {
        uint256 count = factory.tokenCount();
        for (uint256 i = 0; i < count; i++) {
            address token = factory.tokenAt(i);
            assertEq(LaunchpadToken(token).totalSupply(), 1_000_000_000 ether, "supply drift detected");
        }
    }
}
