// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {LaunchpadToken} from "./LaunchpadToken.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";
import {ISwapRouter02, IUniswapV3Factory, IWOKB} from "./interfaces/uniswap/IUniswapV3.sol";

/// @title FeeRouter
/// @notice Splits collected launch fees 70% creator / 10% platform treasury / 20% buyback and burn.
contract FeeRouter is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant CREATOR_BPS = 7000;
    uint256 public constant TREASURY_BPS = 1000;
    uint256 public constant BUYBACK_BPS = 2000;
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint24 public constant POOL_FEE = 10_000;

    address public immutable platformTreasury;
    address public immutable wokb;
    ISwapRouter02 public immutable swapRouter;
    IUniswapV3Factory public immutable v3Factory;

    IDirectLaunchFactory public factory;
    address public locker;
    address public taxRouter;
    bool public wiringLocked;
    bool public taxRouterLocked;

    address public buybackExecutor;
    address public mainToken;
    bool public mainTokenLocked;

    mapping(address => uint256) public creatorFees;
    uint256 public treasuryFees;
    mapping(address => mapping(address => uint256)) public creatorFeesQuote;
    mapping(address => uint256) public treasuryFeesQuote;
    mapping(address => uint256) public pendingBuybackQuote;

    uint256 public totalFeesCollected;
    uint256 public totalCreatorFeesAccrued;
    uint256 public totalTreasuryFeesAccrued;
    uint256 public pendingBuybackOKB;
    uint256 public totalOkbSpentOnBuybacks;
    uint256 public totalMainTokenBurned;

    error ZeroAddress();
    error OnlyFeeSource();
    error OnlyBuybackExecutor();
    error WiringAlreadyLocked();
    error WiringIncomplete();
    error TaxRouterAlreadyLocked();
    error MainTokenAlreadyLocked();
    error MainTokenNotLocked();
    error InvalidMainToken();
    error UnknownToken();
    error RecipientMismatch();
    error NothingToClaim();
    error ClaimFailed();
    error NothingToBuyback();
    error InvalidAmount();
    error InvalidRoute();
    error Slippage();
    error ZeroFee();
    error QuoteMismatch();
    error NoRoute();
    error OnlyWokb();
    error ZeroMinOut();

    event WiringLocked(address indexed factory, address indexed locker);
    event TaxRouterLocked(address indexed taxRouter);
    event BuybackExecutorUpdated(address indexed oldExecutor, address indexed newExecutor);
    event FeeRouted(
        address indexed token,
        address indexed feeRecipient,
        uint256 totalFee,
        uint256 creatorShare,
        uint256 treasuryShare,
        uint256 buybackShare
    );
    event QuoteFeeRouted(
        address indexed token,
        address indexed quote,
        address indexed feeRecipient,
        uint256 totalFee,
        uint256 creatorShare,
        uint256 treasuryShare,
        uint256 buybackShare
    );
    event CreatorFeesClaimed(address indexed recipient, uint256 amount);
    event CreatorQuoteFeesClaimed(address indexed recipient, address indexed quote, uint256 amount);
    event TreasuryFeesClaimed(address indexed treasury, uint256 amount);
    event TreasuryQuoteFeesClaimed(address indexed treasury, address indexed quote, uint256 amount);
    event MainTokenLocked(address indexed token);
    event BuybackAccumulated(uint256 amount, uint256 pendingBuybackOKB);
    event BuybackAndBurn(uint256 okbSpent, uint256 tokensBurned);
    event QuoteBuybackAndBurn(address indexed quote, uint256 quoteSpent, uint256 okbOut, uint256 tokensBurned);

    constructor(address owner_, address platformTreasury_, address wokb_, address swapRouter_, address v3Factory_)
        Ownable(owner_)
    {
        if (platformTreasury_ == address(0) || wokb_ == address(0) || swapRouter_ == address(0) || v3Factory_ == address(0))
        {
            revert ZeroAddress();
        }
        platformTreasury = platformTreasury_;
        wokb = wokb_;
        swapRouter = ISwapRouter02(swapRouter_);
        v3Factory = IUniswapV3Factory(v3Factory_);
        buybackExecutor = owner_;
    }

    function setWiring(address factory_, address locker_) external onlyOwner {
        if (wiringLocked) revert WiringAlreadyLocked();
        if (factory_ == address(0) || locker_ == address(0)) revert ZeroAddress();
        factory = IDirectLaunchFactory(factory_);
        locker = locker_;
        wiringLocked = true;
        emit WiringLocked(factory_, locker_);
    }

    function setTaxRouter(address taxRouter_) external onlyOwner {
        if (taxRouterLocked) revert TaxRouterAlreadyLocked();
        if (taxRouter_ == address(0)) revert ZeroAddress();
        taxRouter = taxRouter_;
        taxRouterLocked = true;
        emit TaxRouterLocked(taxRouter_);
    }

    function setBuybackExecutor(address executor_) external onlyOwner {
        if (executor_ == address(0)) revert ZeroAddress();
        address old = buybackExecutor;
        buybackExecutor = executor_;
        emit BuybackExecutorUpdated(old, executor_);
    }

    /// @notice Accrue a collected native OKB fee. 10% treasury, 20% buyback, remainder to `feeRecipient`.
    function routeFee(address token, address feeRecipient) external payable {
        if (msg.sender != locker && (taxRouter == address(0) || msg.sender != taxRouter)) revert OnlyFeeSource();
        if (msg.value == 0) revert ZeroFee();
        if (!wiringLocked || !factory.isLaunchToken(token)) revert UnknownToken();
        if (feeRecipient == address(0) || factory.feeRecipientOf(token) != feeRecipient) revert RecipientMismatch();

        uint256 treasuryShare = (msg.value * TREASURY_BPS) / BPS_DENOMINATOR;
        uint256 buybackShare = (msg.value * BUYBACK_BPS) / BPS_DENOMINATOR;
        uint256 creatorShare = msg.value - treasuryShare - buybackShare;

        creatorFees[feeRecipient] += creatorShare;
        treasuryFees += treasuryShare;
        pendingBuybackOKB += buybackShare;
        totalFeesCollected += msg.value;
        totalCreatorFeesAccrued += creatorShare;
        totalTreasuryFeesAccrued += treasuryShare;

        emit FeeRouted(token, feeRecipient, msg.value, creatorShare, treasuryShare, buybackShare);
        if (buybackShare > 0) {
            emit BuybackAccumulated(buybackShare, pendingBuybackOKB);
        }
    }

    /// @notice Accrue a collected ERC-20 quote fee with the same 70/10/20 split. Zero units are left unassigned.
    function routeFeeToken(address token, address feeRecipient, address quote, uint256 amount) external {
        if (msg.sender != locker && (taxRouter == address(0) || msg.sender != taxRouter)) revert OnlyFeeSource();
        if (amount == 0) revert ZeroFee();
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        if (!wiringLocked || !factory.isLaunchToken(token)) revert UnknownToken();
        if (feeRecipient == address(0) || factory.feeRecipientOf(token) != feeRecipient) revert RecipientMismatch();
        if (factory.quoteOf(token) != quote) revert QuoteMismatch();

        IERC20(quote).safeTransferFrom(msg.sender, address(this), amount);

        uint256 treasuryShare = (amount * TREASURY_BPS) / BPS_DENOMINATOR;
        uint256 buybackShare = (amount * BUYBACK_BPS) / BPS_DENOMINATOR;
        uint256 creatorShare = amount - treasuryShare - buybackShare;

        creatorFeesQuote[feeRecipient][quote] += creatorShare;
        treasuryFeesQuote[quote] += treasuryShare;
        pendingBuybackQuote[quote] += buybackShare;

        emit QuoteFeeRouted(token, quote, feeRecipient, amount, creatorShare, treasuryShare, buybackShare);
    }

    function claimCreatorFees() external nonReentrant {
        uint256 amount = creatorFees[msg.sender];
        if (amount == 0) revert NothingToClaim();
        creatorFees[msg.sender] = 0;
        emit CreatorFeesClaimed(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    function claimCreatorFeesQuote(address quote) external nonReentrant {
        uint256 amount = creatorFeesQuote[msg.sender][quote];
        if (amount == 0) revert NothingToClaim();
        creatorFeesQuote[msg.sender][quote] = 0;
        emit CreatorQuoteFeesClaimed(msg.sender, quote, amount);
        IERC20(quote).safeTransfer(msg.sender, amount);
    }

    /// @notice Permissionless sweep of accrued native OKB treasury fees strictly to the immutable platformTreasury.
    function claimTreasuryFees() external nonReentrant {
        uint256 amount = treasuryFees;
        if (amount == 0) revert NothingToClaim();
        treasuryFees = 0;
        emit TreasuryFeesClaimed(platformTreasury, amount);
        (bool ok,) = platformTreasury.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    /// @notice Permissionless sweep of accrued ERC-20 quote treasury fees strictly to the immutable platformTreasury.
    function claimTreasuryFeesQuote(address quote) external nonReentrant {
        uint256 amount = treasuryFeesQuote[quote];
        if (amount == 0) revert NothingToClaim();
        treasuryFeesQuote[quote] = 0;
        emit TreasuryQuoteFeesClaimed(platformTreasury, quote, amount);
        IERC20(quote).safeTransfer(platformTreasury, amount);
    }

    function setAndLockMainToken(address _mainToken) external onlyOwner {
        if (mainTokenLocked) revert MainTokenAlreadyLocked();
        if (!wiringLocked) revert WiringIncomplete();
        if (_mainToken == address(0)) revert ZeroAddress();
        if (!factory.isLaunchToken(_mainToken)) revert InvalidMainToken();
        if (factory.quoteOf(_mainToken) != wokb) revert QuoteMismatch();
        mainToken = _mainToken;
        mainTokenLocked = true;
        emit MainTokenLocked(_mainToken);
    }

    /// @notice Executor-only buyback of the locked main token through canonical Uniswap V3, then burn.
    function executeBuybackAndBurn(uint256 amountIn, uint256 minTokensOut)
        external
        nonReentrant
        returns (uint256 tokensBurned)
    {
        if (msg.sender != buybackExecutor) revert OnlyBuybackExecutor();
        if (!mainTokenLocked) revert MainTokenNotLocked();
        if (amountIn == 0) revert InvalidAmount();
        if (minTokensOut == 0) revert ZeroMinOut();
        uint256 pending = pendingBuybackOKB;
        if (pending == 0) revert NothingToBuyback();
        if (amountIn > pending) revert InvalidAmount();
        pendingBuybackOKB = pending - amountIn;
        tokensBurned = _buyMainAndBurn(amountIn, minTokensOut);
    }

    /// @notice Executor-only conversion of a pending ERC-20 buyback balance to WOKB along an explicit V3 path,
    ///         then buy and burn the locked main token with nonzero minimums on both legs.
    function executeBuybackAndBurnQuote(
        address quote,
        uint256 amountIn,
        bytes calldata path,
        uint256 minWokbOut,
        uint256 minTokensOut
    ) external nonReentrant returns (uint256 tokensBurned) {
        if (msg.sender != buybackExecutor) revert OnlyBuybackExecutor();
        if (!mainTokenLocked) revert MainTokenNotLocked();
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        if (amountIn == 0) revert InvalidAmount();
        if (minWokbOut == 0 || minTokensOut == 0) revert ZeroMinOut();
        uint256 pending = pendingBuybackQuote[quote];
        if (pending == 0) revert NothingToBuyback();
        if (amountIn > pending) revert InvalidAmount();

        _validateQuoteToWokbPath(quote, path);

        pendingBuybackQuote[quote] = pending - amountIn;

        uint256 wokbBefore = IERC20(wokb).balanceOf(address(this));
        IERC20(quote).forceApprove(address(swapRouter), amountIn);
        uint256 wokbOut = swapRouter.exactInput(
            ISwapRouter02.ExactInputParams({
                path: path,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: minWokbOut
            })
        );
        IERC20(quote).forceApprove(address(swapRouter), 0);

        uint256 wokbReceived = IERC20(wokb).balanceOf(address(this)) - wokbBefore;
        if (wokbOut < minWokbOut || wokbReceived < minWokbOut) revert Slippage();

        IWOKB(wokb).withdraw(wokbReceived);
        tokensBurned = _buyMainAndBurn(wokbReceived, minTokensOut);
        emit QuoteBuybackAndBurn(quote, amountIn, wokbReceived, tokensBurned);
    }

    function previewSplit(uint256 feeAmount)
        external
        pure
        returns (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)
    {
        treasuryShare = (feeAmount * TREASURY_BPS) / BPS_DENOMINATOR;
        buybackShare = (feeAmount * BUYBACK_BPS) / BPS_DENOMINATOR;
        creatorShare = feeAmount - treasuryShare - buybackShare;
    }

    function _buyMainAndBurn(uint256 amount, uint256 minTokensOut) internal returns (uint256 tokensBurned) {
        IWOKB(wokb).deposit{value: amount}();
        IERC20(wokb).forceApprove(address(swapRouter), amount);

        tokensBurned = swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: wokb,
                tokenOut: mainToken,
                fee: POOL_FEE,
                recipient: address(this),
                amountIn: amount,
                amountOutMinimum: minTokensOut,
                sqrtPriceLimitX96: 0
            })
        );
        IERC20(wokb).forceApprove(address(swapRouter), 0);
        if (tokensBurned < minTokensOut) revert Slippage();

        LaunchpadToken(mainToken).burn(tokensBurned);

        totalOkbSpentOnBuybacks += amount;
        totalMainTokenBurned += tokensBurned;
        emit BuybackAndBurn(amount, tokensBurned);
    }

    function _validateQuoteToWokbPath(address quote, bytes calldata path) internal view {
        uint256 len = path.length;
        // 1 to 3 hops: 20 + 23*1 = 43, 20 + 23*2 = 66, 20 + 23*3 = 89
        if (len < 43 || len > 89 || (len - 20) % 23 != 0) revert InvalidRoute();
        address firstToken = address(bytes20(path[0:20]));
        address lastToken = address(bytes20(path[len - 20:len]));
        if (firstToken != quote || lastToken != wokb) revert InvalidRoute();

        uint256 offset = 0;
        while (offset + 43 <= len) {
            address tokenA = address(bytes20(path[offset:offset + 20]));
            uint24 fee = uint24(bytes3(path[offset + 20:offset + 23]));
            address tokenB = address(bytes20(path[offset + 23:offset + 43]));
            if (tokenA == address(0) || tokenB == address(0) || tokenA == tokenB || fee == 0) {
                revert InvalidRoute();
            }
            if (v3Factory.getPool(tokenA, tokenB, fee) == address(0)) {
                revert NoRoute();
            }
            offset += 23;
        }
    }

    /// @notice Accept native OKB solely from WOKB unwraps during ERC-20 quote buybacks.
    receive() external payable {
        if (msg.sender != wokb) revert OnlyWokb();
    }
}
